import crypto from 'node:crypto';
import { HttpError } from './app.js';
import { sendSms, sendEmail, toE164 } from './providers.js';
import { money, getSettings, SYSTEM_TYPES } from './pricing.js';
import { STAGES } from './db.js';

// Late-bound so automations (which need the whole app) can listen to low-level events.
export const hooks = { fire: null };

export const token = () => crypto.randomBytes(18).toString('base64url');
export const nowIso = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
export const stageLabel = (s) => (STAGES.find((x) => x[0] === s) || [s, s])[1];

export function logHistory(db, jobId, stage, note) {
  db.prepare('INSERT INTO job_history(job_id,stage,note) VALUES(?,?,?)').run(jobId, stage, note || null);
}

export function setStage(db, jobId, stage, note) {
  const job = db.prepare('SELECT stage FROM jobs WHERE id=?').get(jobId);
  if (!job) throw new HttpError(404, 'Job not found');
  if (!STAGES.some((s) => s[0] === stage)) throw new HttpError(400, 'Unknown stage');
  if (job.stage === stage) return;
  db.prepare("UPDATE jobs SET stage=?, updated_at=datetime('now') WHERE id=?").run(stage, jobId);
  logHistory(db, jobId, stage, note || `Moved from ${stageLabel(job.stage)} to ${stageLabel(stage)}`);
  hooks.fire?.(`stage:${stage}`, jobId);
}

/** Quotes that were sent and have passed their expiry become 'expired'. */
export function expireQuotes(db) {
  db.prepare("UPDATE quotes SET status='expired' WHERE status='sent' AND expires_at IS NOT NULL AND expires_at < datetime('now')").run();
}

export function renderTemplate(text, vars) {
  return String(text || '').replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] !== undefined && vars[k] !== null ? vars[k] : ''));
}

/** Variables available in message templates, built from a job (and optionally a specific quote/invoice). */
export function templateVars(app, { jobId, contactId, quote, invoice }) {
  const { db } = app;
  const s = getSettings(db);
  const job = jobId ? db.prepare('SELECT * FROM jobs WHERE id=?').get(jobId) : null;
  const contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId || job?.contact_id);
  const prop = job?.property_id ? db.prepare('SELECT * FROM properties WHERE id=?').get(job.property_id) : null;
  if (job && !quote) quote = db.prepare("SELECT * FROM quotes WHERE job_id=? AND kind='replacement' AND status!='void' ORDER BY id DESC").get(job.id);
  if (job && !invoice) invoice = db.prepare("SELECT * FROM invoices WHERE job_id=? AND status!='void' ORDER BY id DESC").get(job.id);
  const ev = job ? db.prepare("SELECT start FROM events WHERE job_id=? AND kind='install' AND status='scheduled' ORDER BY start LIMIT 1").get(job.id) : null;
  return {
    first_name: (contact?.name || 'there').split(' ')[0],
    name: contact?.name || '',
    company: s.company_name,
    address: prop ? [prop.address, prop.city].filter(Boolean).join(', ') : '',
    quote_total: quote ? money(quote.total) : '',
    quote_link: quote ? `${app.publicUrl}/q/${quote.token}` : '',
    valid_days: quote?.valid_days || s.quote_valid_days,
    invoice_number: invoice?.number || '',
    invoice_total: invoice ? money(invoice.total) : '',
    invoice_link: invoice ? `${app.publicUrl}/i/${invoice.token}` : '',
    install_date: ev ? new Date(ev.start).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'a date to be confirmed',
    request_link: `${app.publicUrl}/get-a-price`,
    portal_link: job ? `${app.publicUrl}/p/${ensurePortalToken(db, job.id)}` : '',
    review_line: s.review_link ? `A short review helps other people find us: ${s.review_link}` : 'If you have a minute, reply and tell us how we did.',
  };
}

/** Send an SMS or email to a contact and record it. Throws (after recording) if the provider fails. */
export async function sendMessage(app, { channel, contactId, jobId, subject, body }) {
  const { db, env } = app;
  const contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId);
  if (!contact) throw new HttpError(404, 'Contact not found');
  if (!body || !String(body).trim()) throw new HttpError(400, 'Message is empty');
  if (channel === 'sms') {
    if (contact.sms_opt_out) throw new HttpError(409, `${contact.name} has opted out of texts.`);
    if (!toE164(contact.phone)) throw new HttpError(400, `${contact.name} has no valid phone number.`);
  } else if (channel === 'email') {
    if (!contact.email) throw new HttpError(400, `${contact.name} has no email address.`);
  } else throw new HttpError(400, 'Channel must be sms or email');

  let result, error = null;
  try {
    result = channel === 'sms' ? await sendSms(env, contact.phone, body) : await sendEmail(env, { to: contact.email, subject, text: body });
  } catch (e) { error = e.message; }
  const info = db.prepare(`INSERT INTO messages(channel,direction,contact_id,job_id,from_addr,to_addr,subject,body,status,provider_id,is_read)
    VALUES(?,?,?,?,?,?,?,?,?,?,1)`).run(
    channel, 'out', contactId, jobId || null, result?.from || '', channel === 'sms' ? contact.phone : contact.email,
    subject || null, body, error ? `failed: ${error}` : result.status, result?.id || null);
  if (error) throw new HttpError(502, `Could not send ${channel}: ${error}`);
  return db.prepare('SELECT * FROM messages WHERE id=?').get(info.lastInsertRowid);
}

/** Send a named template ("name:channel") through the given channels. Returns per-channel results. */
export async function sendTemplate(app, templateName, channels, vars, { contactId, jobId }) {
  const out = [];
  for (const ch of channels) {
    const t = app.db.prepare('SELECT * FROM templates WHERE name=?').get(`${templateName}:${ch}`);
    if (!t) { out.push({ channel: ch, ok: false, error: `No ${ch} template "${templateName}"` }); continue; }
    try {
      await sendMessage(app, { channel: ch, contactId, jobId, subject: renderTemplate(t.subject, vars), body: renderTemplate(t.body, vars) });
      out.push({ channel: ch, ok: true });
    } catch (e) { out.push({ channel: ch, ok: false, error: e.message }); }
  }
  return out;
}

export function acceptQuote(db, quote, how = 'customer') {
  if (quote.status === 'accepted') return quote;
  if (!['sent', 'draft'].includes(quote.status)) throw new HttpError(409, `This quote is ${quote.status} and can no longer be accepted.`);
  db.prepare("UPDATE quotes SET status='accepted', accepted_at=datetime('now') WHERE id=?").run(quote.id);
  const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(quote.job_id);
  logHistory(db, job.id, job.stage, `${quote.kind === 'addon' ? 'Add-on' : 'Quote'} Q-${quote.id} (${money(quote.total)}) accepted by ${how}`);
  if (quote.kind === 'replacement') {
    if (['new_request', 'needs_info', 'quoted'].includes(job.stage)) setStage(db, job.id, 'approved', `Quote Q-${quote.id} approved`);
    db.prepare('INSERT INTO tasks(job_id,title,due) VALUES(?,?,date(\'now\',\'+1 day\'))').run(job.id, 'Book installer and confirm a date');
    hooks.fire?.('quote_accepted', job.id);
  }
  return db.prepare('SELECT * FROM quotes WHERE id=?').get(quote.id);
}

export function invoicePaid(db, invoiceId) {
  return db.prepare('SELECT COALESCE(SUM(amount),0) s FROM payments WHERE invoice_id=?').get(invoiceId).s;
}

/** Update invoice status from its payments; mark the job Paid when everything invoiced is settled. */
export function recalcInvoice(db, invoiceId) {
  const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(invoiceId);
  if (!inv || inv.status === 'void') return inv;
  const paid = invoicePaid(db, invoiceId);
  const status = paid >= inv.total - 0.005 && inv.total > 0 ? 'paid' : paid > 0 ? 'partial' : inv.sent_at ? 'sent' : 'draft';
  db.prepare('UPDATE invoices SET status=? WHERE id=?').run(status, invoiceId);
  if (status === 'paid' && inv.status !== 'paid') hooks.fire?.('invoice_paid', inv.job_id);
  const open = db.prepare("SELECT COUNT(*) c FROM invoices WHERE job_id=? AND status NOT IN ('paid','void')").get(inv.job_id).c;
  const job = db.prepare('SELECT stage FROM jobs WHERE id=?').get(inv.job_id);
  if (status === 'paid' && open === 0 && ['completed', 'in_progress', 'scheduled', 'approved'].includes(job.stage)) {
    setStage(db, inv.job_id, 'paid', `Invoice ${inv.number} paid in full`);
  }
  return db.prepare('SELECT * FROM invoices WHERE id=?').get(invoiceId);
}

export function jobFinancials(db, jobId) {
  const job = db.prepare('SELECT set_aside_actual FROM jobs WHERE id=?').get(jobId);
  const q = db.prepare("SELECT COALESCE(SUM(total),0) contract, COALESCE(SUM(installer_cost),0) installer_cost FROM quotes WHERE job_id=? AND status='accepted'").get(jobId);
  const sa = db.prepare("SELECT COALESCE(SUM(set_aside),0) s FROM quotes WHERE job_id=? AND status='accepted' AND kind='replacement'").get(jobId).s;
  const invoiced = db.prepare("SELECT COALESCE(SUM(total),0) s FROM invoices WHERE job_id=? AND status!='void'").get(jobId).s;
  const paid = db.prepare("SELECT COALESCE(SUM(p.amount),0) s FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.job_id=? AND i.status!='void'").get(jobId).s;
  const po = db.prepare("SELECT COALESCE(SUM(CASE WHEN status='paid' THEN amount END),0) paid, COALESCE(SUM(CASE WHEN status='pending' THEN amount END),0) pending FROM payouts WHERE job_id=?").get(jobId);
  const spent = job?.set_aside_actual || 0;
  return {
    contract: q.contract, installer_cost: q.installer_cost, set_aside_quoted: sa, set_aside_actual: job?.set_aside_actual ?? null,
    margin: q.contract - q.installer_cost - spent, invoiced, paid, balance: invoiced - paid,
    payouts_paid: po.paid, payouts_pending: po.pending, suggested_payout: q.installer_cost + spent,
  };
}

export function addInvoiceFromQuotes(db, jobId, quoteIds, { memo, dueDays } = {}) {
  const s = getSettings(db);
  let quotes;
  if (quoteIds?.length) {
    quotes = quoteIds.map((id) => db.prepare("SELECT * FROM quotes WHERE id=? AND job_id=? AND status='accepted'").get(id, jobId));
    if (quotes.some((q) => !q)) throw new HttpError(400, 'Only accepted quotes on this job can be invoiced.');
  } else {
    quotes = db.prepare(`SELECT * FROM quotes WHERE job_id=? AND status='accepted'
      AND id NOT IN (SELECT value FROM invoices, json_each(invoices.quote_ids) WHERE invoices.status!='void' AND invoices.job_id=?)`).all(jobId, jobId);
  }
  if (!quotes.length) throw new HttpError(400, 'No accepted quotes are waiting to be invoiced.');
  const already = db.prepare(`SELECT 1 FROM invoices, json_each(invoices.quote_ids) WHERE invoices.status!='void' AND value IN (${quotes.map(() => '?').join(',')}) LIMIT 1`).get(...quotes.map((q) => q.id));
  if (already) throw new HttpError(409, 'One of those quotes is already on an invoice.');
  const lines = quotes.map((q) => ({
    label: q.kind === 'addon' ? `Add-on work (Q-${q.id})` : 'HVAC system replacement — fixed price',
    amount: q.total,
    detail: q.kind === 'addon' ? JSON.parse(q.lines || '[]').map((l) => l.label).join('; ') : 'New unit, installer labor, permit and haul-away, small parts',
  }));
  const total = quotes.reduce((a, q) => a + q.total, 0);
  const due = new Date(Date.now() + (dueDays ?? s.invoice_due_days) * 864e5).toISOString().slice(0, 10);
  const info = db.prepare('INSERT INTO invoices(job_id,status,total,memo,due_date,token,quote_ids,lines) VALUES(?,?,?,?,?,?,?,?)')
    .run(jobId, 'draft', total, memo || null, due, token(), JSON.stringify(quotes.map((q) => q.id)), JSON.stringify(lines));
  const number = 'INV-' + String(info.lastInsertRowid).padStart(4, '0');
  db.prepare('UPDATE invoices SET number=? WHERE id=?').run(number, info.lastInsertRowid);
  logHistory(db, jobId, null, `Invoice ${number} created for ${money(total)}`);
  return db.prepare('SELECT * FROM invoices WHERE id=?').get(info.lastInsertRowid);
}


/* ---------- client portal ---------- */
export function ensurePortalToken(db, jobId) {
  const row = db.prepare('SELECT portal_token FROM jobs WHERE id=?').get(jobId);
  if (!row) throw new HttpError(404, 'Job not found');
  if (row.portal_token) return row.portal_token;
  const t = token();
  db.prepare('UPDATE jobs SET portal_token=? WHERE id=?').run(t, jobId);
  return t;
}

/* ---------- contracts & e-signature ---------- */
export function contractVars(app, jobId) {
  const { db } = app;
  const s = getSettings(db);
  const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  const contact = db.prepare('SELECT * FROM contacts WHERE id=?').get(job.contact_id);
  const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(job.account_id);
  const quote = db.prepare("SELECT * FROM quotes WHERE job_id=? AND kind='replacement' AND status IN ('accepted','sent','draft') ORDER BY (status='accepted') DESC, id DESC").get(jobId);
  if (!quote) throw new HttpError(400, 'Create a quote first. The agreement states the fixed price.');
  const prop = job.property_id ? db.prepare('SELECT * FROM properties WHERE id=?').get(job.property_id) : null;
  return {
    company: s.company_name,
    client_name: contact?.name || account.name,
    date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
    address: prop ? [prop.address, prop.city, prop.state, prop.zip].filter(Boolean).join(', ') : '(address)',
    system: `${SYSTEM_TYPES[job.system_type] || 'HVAC system'}${job.unit_size_tons ? ` (about ${job.unit_size_tons} ton)` : ''}`,
    total: money(quote.total),
    due_days: s.invoice_due_days,
  };
}

export function createContract(app, jobId, templateId, title) {
  const { db } = app;
  const t = templateId
    ? db.prepare('SELECT * FROM contract_templates WHERE id=?').get(templateId)
    : db.prepare('SELECT * FROM contract_templates ORDER BY id LIMIT 1').get();
  if (!t) throw new HttpError(404, 'No contract template found. Add one under Price list & settings.');
  const body = renderTemplate(t.body, contractVars(app, jobId));
  const id = db.prepare('INSERT INTO contracts(job_id,title,body) VALUES(?,?,?)').run(jobId, title || t.name, body).lastInsertRowid;
  logHistory(db, jobId, null, `Agreement "${title || t.name}" drafted`);
  return db.prepare('SELECT * FROM contracts WHERE id=?').get(id);
}

export async function sendContract(app, contractId, channels) {
  const { db } = app;
  const c = db.prepare('SELECT * FROM contracts WHERE id=?').get(contractId);
  if (!c) throw new HttpError(404, 'Agreement not found');
  if (['signed', 'void'].includes(c.status)) throw new HttpError(409, `This agreement is already ${c.status}.`);
  const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(c.job_id);
  const contact = job.contact_id ? db.prepare('SELECT * FROM contacts WHERE id=?').get(job.contact_id) : null;
  if (!contact) throw new HttpError(400, 'Add a contact to this job before sending an agreement.');
  const ch = channels?.length ? channels : [contact.preferred_channel === 'email' ? 'email' : 'sms'];
  const results = await sendTemplate(app, 'contract_request', ch, templateVars(app, { jobId: job.id }), { contactId: contact.id, jobId: job.id });
  db.prepare("UPDATE contracts SET status='sent', sent_at=datetime('now') WHERE id=?").run(c.id);
  logHistory(db, job.id, job.stage, `Agreement "${c.title}" sent`);
  return { contract: db.prepare('SELECT * FROM contracts WHERE id=?').get(c.id), results };
}

/** Record a typed-name signature with an audit trail. The body is hashed so later edits are detectable. */
export function signContract(db, contract, { name, ip, ua }) {
  if (contract.status === 'signed') return contract;
  if (contract.status !== 'sent') throw new HttpError(409, 'This agreement is not open for signing.');
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 2 || clean.length > 120) throw new HttpError(400, 'Please type your full name to sign.');
  const hash = crypto.createHash('sha256').update(contract.body).digest('hex');
  db.prepare("UPDATE contracts SET status='signed', signed_name=?, signed_at=datetime('now'), signed_ip=?, signed_ua=?, body_hash=? WHERE id=?")
    .run(clean, String(ip || '').slice(0, 64), String(ua || '').slice(0, 300), hash, contract.id);
  logHistory(db, contract.job_id, null, `Agreement "${contract.title}" signed by ${clean}`);
  hooks.fire?.('contract_signed', contract.job_id);
  return db.prepare('SELECT * FROM contracts WHERE id=?').get(contract.id);
}

/* ---------- automations ---------- */
export const TRIGGERS = ['request_received', 'install_tomorrow', 'quote_accepted', 'contract_signed', 'invoice_paid', 'quote_expiring', ...STAGES.map((s) => `stage:${s[0]}`)];

async function runAutomation(app, a, jobId) {
  const { db } = app;
  const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  if (!job) return;
  const note = (t) => logHistory(db, jobId, job.stage, `Automation "${a.name}": ${t}`);
  if (a.action === 'task') {
    db.prepare("INSERT INTO tasks(job_id,title,due) VALUES(?,?,date('now','+1 day'))").run(jobId, a.task_title || a.name);
    return note('task created');
  }
  if (!job.contact_id) return note('skipped (no contact on the job)');
  const channels = String(a.channels || 'sms').split(',').map((x) => x.trim()).filter(Boolean);
  if (a.action === 'message') {
    const r = await sendTemplate(app, a.template, channels, templateVars(app, { jobId }), { contactId: job.contact_id, jobId });
    return note(r.map((x) => `${x.channel} ${x.ok ? 'sent' : 'failed (' + x.error + ')'}`).join(', '));
  }
  if (a.action === 'contract') {
    const open = db.prepare("SELECT 1 x FROM contracts WHERE job_id=? AND status IN ('sent','signed')").get(jobId);
    if (open) return note('skipped (an agreement was already sent)');
    const c = createContract(app, jobId, a.contract_template_id || null);
    await sendContract(app, c.id, channels);
    return note('agreement sent');
  }
}

export function installAutomations(app) {
  hooks.fire = (trigger, jobId) => {
    let rows;
    try { rows = app.db.prepare('SELECT * FROM automations WHERE enabled=1 AND trigger=?').all(trigger); } catch { return; }
    for (const a of rows) runAutomation(app, a, jobId).catch((e) => { try { logHistory(app.db, jobId, null, `Automation "${a.name}" failed: ${e.message}`); } catch { /* db closed */ } });
  };
}

/**
 * Called on a timer: nudge customers whose sent quote expires within a day, and remind them the day before an install
 * (once each). With { quiet: true } nothing is sent between 8pm and 8am server time.
 */
export function runScheduled(app, { quiet = false, now = new Date() } = {}) {
  const { db } = app;
  expireQuotes(db);
  if (quiet && (now.getHours() < 8 || now.getHours() >= 20)) return 0;
  let n = 0;
  for (const q of db.prepare("SELECT id, job_id FROM quotes WHERE kind='replacement' AND status='sent' AND reminder_sent=0 AND expires_at <= datetime('now','+1 day')").all()) {
    db.prepare('UPDATE quotes SET reminder_sent=1 WHERE id=?').run(q.id);
    hooks.fire?.('quote_expiring', q.job_id); n++;
  }
  const t = new Date(now.getTime() + 864e5);
  const tomorrow = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  for (const e of db.prepare("SELECT id, job_id FROM events WHERE kind='install' AND status='scheduled' AND reminder_sent=0 AND job_id IS NOT NULL AND substr(start,1,10)=?").all(tomorrow)) {
    db.prepare('UPDATE events SET reminder_sent=1 WHERE id=?').run(e.id);
    hooks.fire?.('install_tomorrow', e.job_id); n++;
  }
  return n;
}
