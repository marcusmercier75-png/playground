import crypto from 'node:crypto';
import { HttpError } from './app.js';
import { sendSms, sendEmail, toE164 } from './providers.js';
import { money, getSettings } from './pricing.js';
import { STAGES } from './db.js';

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
    request_link: `${app.publicUrl}/request`,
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
