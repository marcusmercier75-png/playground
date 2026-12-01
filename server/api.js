import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './app.js';
import { STAGES, phoneDigits } from './db.js';
import { computeQuote, getSettings, DEFAULT_ACCESS, SYSTEM_TYPES, money } from './pricing.js';
import { configured, startCall, createCheckout, safeEq, toE164 } from './providers.js';
import {
  token, setStage, logHistory, expireQuotes, sendMessage, sendTemplate, templateVars, renderTemplate,
  acceptQuote, recalcInvoice, jobFinancials, addInvoiceFromQuotes, invoicePaid,
  ensurePortalToken, createContract, sendContract, installAutomations, TRIGGERS,
} from './services.js';

const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v === '' ? null : v);
const must = (v, msg) => { if (v === undefined || v === null || v === '') throw new HttpError(400, msg); return v; };
const get = (db, sql, ...p) => db.prepare(sql).get(...p);
const all = (db, sql, ...p) => db.prepare(sql).all(...p);

export const UPLOAD_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'application/pdf': '.pdf' };

export function saveUpload(app, ctx) {
  const type = (ctx.req.headers['content-type'] || '').split(';')[0].trim();
  const ext = UPLOAD_TYPES[type];
  if (!ext) throw new HttpError(415, 'Upload a JPG, PNG, WebP, HEIC or PDF file.');
  if (!ctx.raw.length) throw new HttpError(400, 'Empty file');
  const name = crypto.randomBytes(12).toString('hex') + ext;
  fs.writeFileSync(path.join(app.uploadDir, name), ctx.raw);
  return { url: `/uploads/${name}` };
}

/** Generic CRUD for simple tables. */
function crud(app, name, table, cfg) {
  const { db } = app;
  const { cols, filters = [], select, alias = '', order = `${alias ? alias + '.' : ''}id DESC`, derive, extra, afterCreate, noDelete } = cfg;
  const pre = alias ? alias + '.' : '';
  app.route('GET', `/api/${name}`, ({ query }) => {
    const where = [], params = [];
    for (const f of filters) if (query[f] !== undefined && query[f] !== '') { where.push(`${pre}${f} = ?`); params.push(query[f]); }
    if (extra) { const x = extra(query); if (x) { where.push(x.sql); params.push(...x.params); } }
    const sql = `${select || `SELECT * FROM ${table}`}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT 1000`;
    return all(db, sql, ...params);
  });
  app.route('GET', `/api/${name}/:id`, ({ params }) => {
    const row = get(db, `${select || `SELECT * FROM ${table}`}${select ? ` WHERE ${pre}id=?` : ' WHERE id=?'}`, params.id);
    if (!row) throw new HttpError(404, 'Not found');
    return row;
  });
  app.route('POST', `/api/${name}`, ({ body }) => {
    const data = {};
    for (const c of cols) if (body[c] !== undefined) data[c] = clean(body[c]);
    if (derive) derive(data, body);
    const keys = Object.keys(data);
    const q = keys.length
      ? `INSERT INTO ${table}(${keys.map((k) => `"${k}"`).join(',')}) VALUES(${keys.map(() => '?').join(',')})`
      : `INSERT INTO ${table} DEFAULT VALUES`;
    const id = db.prepare(q).run(...keys.map((k) => data[k])).lastInsertRowid;
    const row = get(db, `SELECT * FROM ${table} WHERE id=?`, id);
    if (afterCreate) afterCreate(row);
    return row;
  });
  app.route('PATCH', `/api/${name}/:id`, ({ params, body }) => {
    const data = {};
    for (const c of cols) if (body[c] !== undefined) data[c] = clean(body[c]);
    if (derive) derive(data, body);
    const keys = Object.keys(data);
    if (keys.length) db.prepare(`UPDATE ${table} SET ${keys.map((k) => `"${k}"=?`).join(',')} WHERE id=?`).run(...keys.map((k) => data[k]), params.id);
    const row = get(db, `SELECT * FROM ${table} WHERE id=?`, params.id);
    if (!row) throw new HttpError(404, 'Not found');
    return row;
  });
  if (!noDelete) app.route('DELETE', `/api/${name}/:id`, ({ params }) => {
    db.prepare(`DELETE FROM ${table} WHERE id=?`).run(params.id);
  });
}

export function registerApi(app) {
  const { db, env } = app;
  installAutomations(app);

  /* ---------- auth / meta ---------- */
  app.route('POST', '/api/login', ({ body, setCookie, makeSession, ip }) => {
    if (!env.APP_PASSWORD) return { ok: true, open: true };
    const now = Date.now();
    const f = (app.loginFails ||= new Map()).get(ip) || { n: 0, t: now };
    if (f.n >= 8 && now - f.t < 15 * 60e3) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
    if (!safeEq(String(body.password || ''), env.APP_PASSWORD)) {
      app.loginFails.set(ip, { n: now - f.t < 15 * 60e3 ? f.n + 1 : 1, t: f.t });
      throw new HttpError(401, 'Wrong password');
    }
    app.loginFails.delete(ip);
    setCookie(makeSession(), 30 * 86400);
    return { ok: true };
  }, { public: true });
  app.route('POST', '/api/logout', ({ setCookie }) => { setCookie('', 0); return { ok: true }; }, { public: true });
  app.route('GET', '/api/session', ({ authed }) => ({ authed, login_required: !!env.APP_PASSWORD }), { public: true });
  app.route('GET', '/api/meta', () => ({
    stages: STAGES, system_types: SYSTEM_TYPES, default_access: DEFAULT_ACCESS, integrations: configured(env),
    public_url: app.publicUrl, calendar_feed: !!env.CALENDAR_TOKEN, triggers: TRIGGERS,
  }));

  app.route('POST', '/api/upload', (ctx) => saveUpload(app, ctx), { maxBody: 12 * 1024 * 1024, rawBody: true });

  /* ---------- settings ---------- */
  app.route('GET', '/api/settings', () => getSettings(db));
  app.route('PUT', '/api/settings', ({ body }) => {
    const known = getSettings(db);
    const up = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    for (const [k, v] of Object.entries(body)) if (k in known) up.run(k, String(v ?? ''));
    return getSettings(db);
  });

  /* ---------- simple tables ---------- */
  crud(app, 'accounts', 'accounts', { cols: ['name', 'type', 'notes'], order: 'name COLLATE NOCASE' });
  crud(app, 'properties', 'properties', {
    cols: ['account_id', 'address', 'city', 'state', 'zip', 'area_id', 'year_built', 'notes'],
    filters: ['account_id'], order: 'address',
  });
  crud(app, 'contacts', 'contacts', {
    cols: ['account_id', 'name', 'phone', 'email', 'role', 'preferred_channel', 'sms_opt_out'],
    select: 'SELECT c.*, a.name AS account_name FROM contacts c LEFT JOIN accounts a ON a.id=c.account_id',
    alias: 'c', filters: ['account_id'], order: 'c.name COLLATE NOCASE',
    derive(d, body) {
      if ('phone' in d) {
        if (d.phone && !toE164(d.phone)) throw new HttpError(400, 'Phone number looks invalid. Use 10 digits or +country format.');
        d.phone = d.phone ? toE164(d.phone) : null;
        d.phone_digits = phoneDigits(d.phone);
      }
      if (body.email && !/^\S+@\S+\.\S+$/.test(body.email)) throw new HttpError(400, 'Email address looks invalid.');
    },
  });
  crud(app, 'installers', 'installers', { cols: ['name', 'company', 'phone', 'email', 'license_no', 'areas', 'active', 'notes'], order: 'name COLLATE NOCASE' });
  crud(app, 'areas', 'areas', { cols: ['name', 'permit_haul'], order: 'name' });
  crud(app, 'price_equipment', 'price_equipment', { cols: ['system_type', 'tons', 'efficiency', 'price'], filters: ['system_type', 'efficiency'], order: 'system_type, efficiency, tons' });
  crud(app, 'price_labor', 'price_labor', { cols: ['system_type', 'access_level', 'price'], filters: ['system_type'], order: 'system_type, access_level' });
  crud(app, 'templates', 'templates', { cols: ['name', 'channel', 'subject', 'body'], order: 'name' });
  crud(app, 'contract_templates', 'contract_templates', { cols: ['name', 'body'], order: 'name' });
  crud(app, 'automations', 'automations', { cols: ['name', 'trigger', 'action', 'template', 'channels', 'task_title', 'contract_template_id', 'enabled'], order: 'id',
    derive(d) {
      if ('trigger' in d && !TRIGGERS.includes(d.trigger)) throw new HttpError(400, 'Unknown trigger');
      if ('action' in d && !['message', 'task', 'contract'].includes(d.action)) throw new HttpError(400, 'Action must be message, task or contract');
    } });
  crud(app, 'tasks', 'tasks', {
    cols: ['job_id', 'title', 'due', 'done'],
    select: 'SELECT t.*, j.title AS job_title FROM tasks t LEFT JOIN jobs j ON j.id=t.job_id',
    alias: 't', filters: ['job_id', 'done'], order: 't.done, COALESCE(t.due,\'9999\'), t.id',
  });
  crud(app, 'payouts', 'payouts', { cols: ['job_id', 'installer_id', 'amount', 'status', 'paid_at', 'note'], filters: ['job_id', 'installer_id', 'status'] });
  crud(app, 'events', 'events', {
    cols: ['job_id', 'installer_id', 'kind', 'title', 'start', 'end', 'location', 'notes', 'status'],
    select: `SELECT e.*, j.title AS job_title, i.name AS installer_name FROM events e
             LEFT JOIN jobs j ON j.id=e.job_id LEFT JOIN installers i ON i.id=e.installer_id`,
    alias: 'e', filters: ['job_id', 'installer_id', 'kind'], order: 'e.start',
    extra: (q) => (q.from && q.to ? { sql: 'e.start < ? AND COALESCE(e."end", e.start) >= ?', params: [q.to, q.from] } : null),
    afterCreate(ev) {
      if (ev.kind === 'install' && ev.job_id) {
        const job = get(db, 'SELECT * FROM jobs WHERE id=?', ev.job_id);
        if (ev.installer_id && job.installer_id !== ev.installer_id) db.prepare('UPDATE jobs SET installer_id=? WHERE id=?').run(ev.installer_id, job.id);
        if (job.stage === 'approved') setStage(db, job.id, 'scheduled', `Install booked for ${ev.start.replace('T', ' ')}`);
        else logHistory(db, job.id, job.stage, `Install booked for ${ev.start.replace('T', ' ')}`);
      }
    },
  });

  /* ---------- jobs ---------- */
  const JOB_SELECT = `SELECT j.*, a.name AS account_name, a.type AS account_type, c.name AS contact_name, p.address, p.city,
    i.name AS installer_name,
    (SELECT total FROM quotes q WHERE q.job_id=j.id AND q.kind='replacement' AND q.status IN ('sent','accepted','draft') ORDER BY q.id DESC LIMIT 1) AS quote_total,
    (SELECT status FROM quotes q WHERE q.job_id=j.id AND q.kind='replacement' AND q.status!='void' ORDER BY q.id DESC LIMIT 1) AS quote_status
    FROM jobs j JOIN accounts a ON a.id=j.account_id LEFT JOIN contacts c ON c.id=j.contact_id
    LEFT JOIN properties p ON p.id=j.property_id LEFT JOIN installers i ON i.id=j.installer_id`;
  const JOB_COLS = ['account_id', 'contact_id', 'property_id', 'installer_id', 'title', 'system_type', 'unit_size_tons', 'unit_age', 'efficiency',
    'unit_location', 'access_level', 'urgency', 'label_photo', 'space_photo', 'path_photo', 'check_needed', 'set_aside_actual', 'lost_reason', 'notes', 'source'];

  app.route('GET', '/api/jobs', ({ query }) => {
    expireQuotes(db);
    const where = [], params = [];
    if (query.stage) { where.push('j.stage=?'); params.push(query.stage); }
    if (query.account_id) { where.push('j.account_id=?'); params.push(query.account_id); }
    if (query.open === '1') where.push("j.stage NOT IN ('paid','lost')");
    if (query.q) { where.push('(j.title LIKE ? OR a.name LIKE ? OR p.address LIKE ? OR c.name LIKE ?)'); const l = `%${query.q}%`; params.push(l, l, l, l); }
    return all(db, `${JOB_SELECT}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY j.updated_at DESC LIMIT 500`, ...params);
  });

  app.route('POST', '/api/jobs', ({ body }) => {
    must(body.account_id, 'Choose an account');
    const d = {};
    for (const c of JOB_COLS) if (body[c] !== undefined) d[c] = clean(body[c]);
    if (!d.access_level) d.access_level = DEFAULT_ACCESS[d.unit_location] || 'medium';
    if (!d.title) {
      const p = d.property_id ? get(db, 'SELECT address FROM properties WHERE id=?', d.property_id) : null;
      d.title = `System replacement${p ? ' — ' + p.address : ''}`;
    }
    const keys = Object.keys(d);
    const id = db.prepare(`INSERT INTO jobs(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`).run(...keys.map((k) => d[k])).lastInsertRowid;
    logHistory(db, id, 'new_request', 'Job created');
    return get(db, `${JOB_SELECT} WHERE j.id=?`, id);
  });

  app.route('PATCH', '/api/jobs/:id', ({ params, body }) => {
    const job = get(db, 'SELECT * FROM jobs WHERE id=?', params.id);
    if (!job) throw new HttpError(404, 'Job not found');
    const d = {};
    for (const c of JOB_COLS) if (body[c] !== undefined) d[c] = clean(body[c]);
    const keys = Object.keys(d);
    if (keys.length) db.prepare(`UPDATE jobs SET ${keys.map((k) => `${k}=?`).join(',')}, updated_at=datetime('now') WHERE id=?`).run(...keys.map((k) => d[k]), params.id);
    if (body.stage && body.stage !== job.stage) {
      setStage(db, job.id, body.stage, body.stage === 'lost' && d.lost_reason ? `Marked lost: ${d.lost_reason}` : undefined);
      if (body.stage === 'completed' && !get(db, "SELECT 1 x FROM invoices WHERE job_id=? AND status!='void'", job.id))
        db.prepare('INSERT INTO tasks(job_id,title,due) VALUES(?,?,date(\'now\'))').run(job.id, 'Create and send the invoice');
    }
    return get(db, `${JOB_SELECT} WHERE j.id=?`, params.id);
  });

  app.route('GET', '/api/jobs/:id', ({ params }) => {
    expireQuotes(db);
    const id = params.id;
    const job = get(db, `${JOB_SELECT} WHERE j.id=?`, id);
    if (!job) throw new HttpError(404, 'Job not found');
    const invoices = all(db, 'SELECT * FROM invoices WHERE job_id=? ORDER BY id DESC', id).map((i) => ({ ...i, lines: JSON.parse(i.lines || '[]'), paid: invoicePaid(db, i.id) }));
    return {
      job,
      account: get(db, 'SELECT * FROM accounts WHERE id=?', job.account_id),
      contact: job.contact_id ? get(db, 'SELECT * FROM contacts WHERE id=?', job.contact_id) : null,
      property: job.property_id ? get(db, 'SELECT p.*, a.name AS area_name FROM properties p LEFT JOIN areas a ON a.id=p.area_id WHERE p.id=?', job.property_id) : null,
      quotes: all(db, 'SELECT * FROM quotes WHERE job_id=? ORDER BY id DESC', id).map((q) => ({ ...q, lines: JSON.parse(q.lines || '[]'), link: `${app.publicUrl}/q/${q.token}` })),
      invoices: invoices.map((i) => ({ ...i, link: `${app.publicUrl}/i/${i.token}` })),
      payments: all(db, 'SELECT p.*, i.number FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.job_id=? ORDER BY p.paid_at DESC, p.id DESC', id),
      payouts: all(db, 'SELECT po.*, i.name AS installer_name FROM payouts po LEFT JOIN installers i ON i.id=po.installer_id WHERE po.job_id=? ORDER BY po.id DESC', id),
      messages: all(db, 'SELECT * FROM messages WHERE job_id=? OR (contact_id=? AND job_id IS NULL) ORDER BY id', id, job.contact_id || -1),
      events: all(db, 'SELECT e.*, i.name AS installer_name FROM events e LEFT JOIN installers i ON i.id=e.installer_id WHERE e.job_id=? ORDER BY e.start', id),
      tasks: all(db, 'SELECT * FROM tasks WHERE job_id=? ORDER BY done, COALESCE(due,\'9999\'), id', id),
      history: all(db, 'SELECT * FROM job_history WHERE job_id=? ORDER BY id DESC', id),
      financials: jobFinancials(db, id),
      contracts: all(db, 'SELECT * FROM contracts WHERE job_id=? ORDER BY id DESC', id),
      portal: { link: `${app.publicUrl}/p/${ensurePortalToken(db, id)}`, viewed_at: get(db, 'SELECT portal_viewed_at v FROM jobs WHERE id=?', id).v },
    };
  });

  app.route('DELETE', '/api/jobs/:id', ({ params }) => {
    const j = get(db, 'SELECT stage FROM jobs WHERE id=?', params.id);
    if (!j) throw new HttpError(404, 'Job not found');
    if (get(db, "SELECT 1 x FROM quotes WHERE job_id=? AND status IN ('sent','accepted')", params.id) || get(db, 'SELECT 1 x FROM invoices WHERE job_id=?', params.id))
      throw new HttpError(409, 'This job has sent/accepted quotes or invoices. Mark it Lost instead of deleting.');
    for (const t of ['job_history', 'tasks', 'events', 'quotes', 'messages']) db.prepare(`DELETE FROM ${t} WHERE job_id=?`).run(params.id);
    db.prepare('DELETE FROM jobs WHERE id=?').run(params.id);
  });

  /* ---------- quotes ---------- */
  function quoteInput(jobId, overrides = {}) {
    const job = get(db, 'SELECT * FROM jobs WHERE id=?', jobId);
    if (!job) throw new HttpError(404, 'Job not found');
    const prop = job.property_id ? get(db, 'SELECT * FROM properties WHERE id=?', job.property_id) : null;
    return { ...job, area_id: prop?.area_id, year_built: prop?.year_built, ...overrides };
  }
  app.route('POST', '/api/jobs/:id/quote-preview', ({ params, body }) => computeQuote(db, quoteInput(params.id, body.inputs), body.manual));

  app.route('POST', '/api/jobs/:id/quotes', ({ params, body }) => {
    const jobId = params.id;
    const s = getSettings(db);
    const kind = body.kind === 'addon' ? 'addon' : 'replacement';
    let row;
    if (kind === 'replacement') {
      const c = computeQuote(db, quoteInput(jobId, body.inputs), body.manual);
      if (!c.ok) throw new HttpError(422, c.warnings.join(' '));
      row = { ...c, lines: JSON.stringify(c.lines) };
    } else {
      const lines = (body.lines || []).filter((l) => l.label && Number(l.amount));
      if (!lines.length) throw new HttpError(400, 'Add at least one line with a description and amount.');
      const total = lines.reduce((a, l) => a + Number(l.amount), 0);
      const cost = lines.reduce((a, l) => a + Number(l.cost || 0), 0);
      row = { total, installer_cost: cost, lines: JSON.stringify(lines.map((l) => ({ label: l.label, amount: Number(l.amount), cost: Number(l.cost || 0) }))) };
    }
    const info = db.prepare(`INSERT INTO quotes(job_id,kind,status,equipment,labor,permit,parts,surcharge,set_aside,fee,total,installer_cost,lines,notes,token,valid_days)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      jobId, kind, 'draft', row.equipment || 0, row.labor || 0, row.permit || 0, row.parts || 0, row.surcharge || 0, row.set_aside || 0, row.fee || 0,
      row.total, row.installer_cost, row.lines, body.notes || null, token(), body.valid_days || s.quote_valid_days);
    logHistory(db, jobId, null, `${kind === 'addon' ? 'Add-on quote' : 'Quote'} Q-${info.lastInsertRowid} drafted for ${money(row.total)}`);
    return get(db, 'SELECT * FROM quotes WHERE id=?', info.lastInsertRowid);
  });

  app.route('POST', '/api/quotes/:id/send', async ({ params, body }) => {
    const q = get(db, 'SELECT * FROM quotes WHERE id=?', params.id);
    if (!q) throw new HttpError(404, 'Quote not found');
    if (['accepted', 'void'].includes(q.status)) throw new HttpError(409, `Quote is already ${q.status}.`);
    const job = get(db, 'SELECT * FROM jobs WHERE id=?', q.job_id);
    const contact = job.contact_id ? get(db, 'SELECT * FROM contacts WHERE id=?', job.contact_id) : null;
    if (!contact) throw new HttpError(400, 'Add a contact to this job before sending a quote.');
    const channels = body.channels?.length ? body.channels : [contact.preferred_channel === 'email' ? 'email' : 'sms'];
    const results = await sendTemplate(app, 'quote_sent', channels, templateVars(app, { jobId: job.id, quote: { ...q, valid_days: q.valid_days } }), { contactId: contact.id, jobId: job.id });
    if (results.some((r) => r.ok) || body.mark_sent) {
      db.prepare("UPDATE quotes SET status='sent', sent_at=datetime('now'), expires_at=datetime('now', ?) WHERE id=?").run(`+${q.valid_days || 7} days`, q.id);
      if (q.kind === 'replacement' && ['new_request', 'needs_info'].includes(job.stage)) setStage(db, job.id, 'quoted', `Quote Q-${q.id} sent`);
      else logHistory(db, job.id, job.stage, `Quote Q-${q.id} sent`);
    }
    return { quote: get(db, 'SELECT * FROM quotes WHERE id=?', q.id), results };
  });
  app.route('POST', '/api/quotes/:id/accept', ({ params }) => {
    const q = get(db, 'SELECT * FROM quotes WHERE id=?', params.id);
    if (!q) throw new HttpError(404, 'Quote not found');
    return acceptQuote(db, q, 'staff');
  });
  app.route('POST', '/api/quotes/:id/void', ({ params }) => {
    const q = get(db, 'SELECT * FROM quotes WHERE id=?', params.id);
    if (!q) throw new HttpError(404, 'Quote not found');
    if (get(db, "SELECT 1 x FROM invoices, json_each(invoices.quote_ids) WHERE invoices.status!='void' AND value=?", q.id)) throw new HttpError(409, 'Void the invoice first.');
    db.prepare("UPDATE quotes SET status='void' WHERE id=?").run(q.id);
    logHistory(db, q.job_id, null, `Quote Q-${q.id} voided`);
    return get(db, 'SELECT * FROM quotes WHERE id=?', q.id);
  });

  /* ---------- invoices & payments ---------- */
  app.route('POST', '/api/jobs/:id/invoices', ({ params, body }) => addInvoiceFromQuotes(db, params.id, body.quote_ids, { memo: body.memo, dueDays: body.due_days }));
  app.route('POST', '/api/invoices/:id/send', async ({ params, body }) => {
    const inv = get(db, 'SELECT * FROM invoices WHERE id=?', params.id);
    if (!inv) throw new HttpError(404, 'Invoice not found');
    if (inv.status === 'void') throw new HttpError(409, 'Invoice is void.');
    const job = get(db, 'SELECT * FROM jobs WHERE id=?', inv.job_id);
    const contact = job.contact_id ? get(db, 'SELECT * FROM contacts WHERE id=?', job.contact_id) : null;
    if (!contact) throw new HttpError(400, 'Add a contact to this job before sending.');
    const channels = body.channels?.length ? body.channels : [contact.preferred_channel === 'email' ? 'email' : 'sms'];
    const results = await sendTemplate(app, 'invoice_sent', channels, templateVars(app, { jobId: job.id, invoice: inv }), { contactId: contact.id, jobId: job.id });
    if (results.some((r) => r.ok) || body.mark_sent) {
      db.prepare("UPDATE invoices SET sent_at=COALESCE(sent_at, datetime('now')) WHERE id=?").run(inv.id);
      recalcInvoice(db, inv.id);
      logHistory(db, job.id, job.stage, `Invoice ${inv.number} sent`);
    }
    return { invoice: get(db, 'SELECT * FROM invoices WHERE id=?', inv.id), results };
  });
  app.route('POST', '/api/invoices/:id/void', ({ params }) => {
    const inv = get(db, 'SELECT * FROM invoices WHERE id=?', params.id);
    if (!inv) throw new HttpError(404, 'Invoice not found');
    if (invoicePaid(db, inv.id) > 0) throw new HttpError(409, 'This invoice has payments. Remove them first.');
    db.prepare("UPDATE invoices SET status='void' WHERE id=?").run(inv.id);
    logHistory(db, inv.job_id, null, `Invoice ${inv.number} voided`);
    return get(db, 'SELECT * FROM invoices WHERE id=?', inv.id);
  });
  app.route('POST', '/api/invoices/:id/payments', ({ params, body }) => {
    const inv = get(db, 'SELECT * FROM invoices WHERE id=?', params.id);
    if (!inv) throw new HttpError(404, 'Invoice not found');
    if (inv.status === 'void') throw new HttpError(409, 'Invoice is void.');
    const amount = Number(body.amount);
    if (!(amount > 0)) throw new HttpError(400, 'Enter an amount greater than zero.');
    const bal = inv.total - invoicePaid(db, inv.id);
    if (amount > bal + 0.005) throw new HttpError(400, `Amount is more than the balance (${money(bal)}).`);
    db.prepare('INSERT INTO payments(invoice_id,amount,method,reference,paid_at,note) VALUES(?,?,?,?,COALESCE(?,datetime(\'now\')),?)')
      .run(inv.id, amount, body.method || 'check', clean(body.reference), clean(body.paid_at), clean(body.note));
    logHistory(db, inv.job_id, null, `Payment of ${money(amount)} recorded on ${inv.number} (${body.method || 'check'})`);
    return recalcInvoice(db, inv.id);
  });
  app.route('DELETE', '/api/payments/:id', ({ params }) => {
    const p = get(db, 'SELECT * FROM payments WHERE id=?', params.id);
    if (!p) throw new HttpError(404, 'Payment not found');
    db.prepare('DELETE FROM payments WHERE id=?').run(p.id);
    const inv = recalcInvoice(db, p.invoice_id);
    logHistory(db, inv.job_id, null, `Payment of ${money(p.amount)} removed from ${inv.number}`);
  });
  app.route('POST', '/api/invoices/:id/payment-link', async ({ params }) => {
    const inv = get(db, 'SELECT * FROM invoices WHERE id=?', params.id);
    if (!inv) throw new HttpError(404, 'Invoice not found');
    if (!configured(env).stripe) throw new HttpError(409, 'Card payments are not set up (STRIPE_SECRET_KEY). Record payments manually instead.');
    const url = await stripeCheckoutFor(app, inv);
    return { url };
  });

  /* ---------- messaging ---------- */
  app.route('GET', '/api/threads', () => all(db, `
    SELECT c.id AS contact_id, c.name, c.phone, c.email, a.name AS account_name, m.channel, m.direction, m.body, m.created_at, m.status,
      (SELECT COUNT(*) FROM messages x WHERE x.contact_id=c.id AND x.is_read=0) AS unread
    FROM messages m JOIN contacts c ON c.id=m.contact_id LEFT JOIN accounts a ON a.id=c.account_id
    WHERE m.id=(SELECT MAX(id) FROM messages WHERE contact_id=c.id) ORDER BY unread DESC, m.id DESC LIMIT 200`));
  app.route('GET', '/api/contacts/:id/messages', ({ params }) => {
    db.prepare('UPDATE messages SET is_read=1 WHERE contact_id=? AND is_read=0').run(params.id);
    return all(db, 'SELECT * FROM messages WHERE contact_id=? ORDER BY id', params.id);
  });
  app.route('GET', '/api/unmatched', () => all(db, 'SELECT * FROM messages WHERE contact_id IS NULL ORDER BY id DESC LIMIT 100'));
  app.route('POST', '/api/messages', async ({ body }) => {
    must(body.contact_id, 'Choose a contact');
    // Placeholders like {{first_name}} / {{quote_link}} are filled in from the job + contact at send time.
    const vars = templateVars(app, { jobId: body.job_id || null, contactId: body.contact_id });
    return sendMessage(app, {
      channel: body.channel, contactId: body.contact_id, jobId: body.job_id || null,
      subject: renderTemplate(body.subject, vars), body: renderTemplate(body.body, vars),
    });
  });
  app.route('POST', '/api/calls', async ({ body }) => {
    const contact = get(db, 'SELECT * FROM contacts WHERE id=?', must(body.contact_id, 'Choose a contact'));
    if (!contact) throw new HttpError(404, 'Contact not found');
    if (!toE164(contact.phone)) throw new HttpError(400, `${contact.name} has no valid phone number.`);
    const id = db.prepare(`INSERT INTO messages(channel,direction,contact_id,job_id,from_addr,to_addr,body,status,is_read) VALUES('call','out',?,?,?,?,?,?,1)`)
      .run(contact.id, clean(body.job_id), env.TWILIO_FROM || '', contact.phone, 'Click-to-call', 'starting').lastInsertRowid;
    try {
      const r = await startCall(env, { to: contact.phone, logId: id });
      db.prepare('UPDATE messages SET status=?, provider_id=? WHERE id=?').run(r.status === 'dry-run' ? 'dry-run (no phone provider configured)' : r.status, r.id, id);
    } catch (e) {
      db.prepare('UPDATE messages SET status=? WHERE id=?').run(`failed: ${e.message}`, id);
      throw new HttpError(502, e.message);
    }
    return get(db, 'SELECT * FROM messages WHERE id=?', id);
  });
  // Log a call that happened outside the CRM (or a voicemail), with notes.
  app.route('POST', '/api/calls/log', ({ body }) => {
    must(body.contact_id, 'Choose a contact');
    const id = db.prepare(`INSERT INTO messages(channel,direction,contact_id,job_id,body,status,duration_sec,is_read) VALUES('call',?,?,?,?,'logged',?,1)`)
      .run(body.direction === 'in' ? 'in' : 'out', body.contact_id, clean(body.job_id), body.notes || '', clean(body.duration_min ? Number(body.duration_min) * 60 : null)).lastInsertRowid;
    return get(db, 'SELECT * FROM messages WHERE id=?', id);
  });

  /* ---------- contracts ---------- */
  app.route('POST', '/api/jobs/:id/contracts', ({ params, body }) => createContract(app, params.id, body.template_id, body.title));
  app.route('PATCH', '/api/contracts/:id', ({ params, body }) => {
    const c = get(db, 'SELECT * FROM contracts WHERE id=?', params.id);
    if (!c) throw new HttpError(404, 'Agreement not found');
    if (c.status !== 'draft') throw new HttpError(409, 'Only drafts can be edited. Void it and create a new one to change the wording.');
    if (body.body !== undefined && !String(body.body).trim()) throw new HttpError(400, 'Agreement text cannot be empty.');
    db.prepare('UPDATE contracts SET title=COALESCE(?,title), body=COALESCE(?,body) WHERE id=?').run(clean(body.title), clean(body.body), c.id);
    return get(db, 'SELECT * FROM contracts WHERE id=?', c.id);
  });
  app.route('POST', '/api/contracts/:id/send', ({ params, body }) => sendContract(app, params.id, body.channels));
  app.route('POST', '/api/contracts/:id/void', ({ params }) => {
    const c = get(db, 'SELECT * FROM contracts WHERE id=?', params.id);
    if (!c) throw new HttpError(404, 'Agreement not found');
    if (c.status === 'signed') throw new HttpError(409, 'A signed agreement cannot be voided here. Contact your attorney about amendments.');
    db.prepare("UPDATE contracts SET status='void' WHERE id=?").run(c.id);
    logHistory(db, c.job_id, null, `Agreement "${c.title}" voided`);
    return get(db, 'SELECT * FROM contracts WHERE id=?', c.id);
  });
  app.route('DELETE', '/api/contracts/:id', ({ params }) => {
    const c = get(db, 'SELECT status FROM contracts WHERE id=?', params.id);
    if (c && c.status !== 'draft') throw new HttpError(409, 'Only drafts can be deleted. Void it instead.');
    db.prepare('DELETE FROM contracts WHERE id=?').run(params.id);
  });

  /* ---------- dashboard ---------- */
  app.route('GET', '/api/dashboard', () => {
    expireQuotes(db);
    const stages = Object.fromEntries(all(db, 'SELECT stage, COUNT(*) n FROM jobs GROUP BY stage').map((r) => [r.stage, r.n]));
    const month = "strftime('%Y-%m', 'now')";
    const pipelineValue = get(db, "SELECT COALESCE(SUM(total),0) s FROM quotes WHERE kind='replacement' AND status='sent'").s;
    const booked = get(db, `SELECT COALESCE(SUM(total),0) s, COUNT(*) n FROM quotes WHERE status='accepted' AND strftime('%Y-%m', accepted_at)=${month}`);
    const collected = get(db, `SELECT COALESCE(SUM(amount),0) s FROM payments WHERE strftime('%Y-%m', paid_at)=${month}`).s;
    const ar = get(db, `SELECT COALESCE(SUM(i.total - COALESCE((SELECT SUM(amount) FROM payments p WHERE p.invoice_id=i.id),0)),0) s FROM invoices i WHERE i.status IN ('sent','partial')`).s;
    const sa = get(db, `SELECT COUNT(*) n, COALESCE(SUM(q.set_aside),0) quoted, COALESCE(SUM(j.set_aside_actual),0) actual
      FROM jobs j JOIN quotes q ON q.job_id=j.id AND q.kind='replacement' AND q.status='accepted'
      WHERE j.set_aside_actual IS NOT NULL`);
    return {
      stages, pipeline_value: pipelineValue, booked_month: booked.s, booked_count: booked.n, collected_month: collected, receivable: ar,
      unread: get(db, 'SELECT COUNT(*) n FROM messages WHERE is_read=0').n,
      set_aside: { jobs: sa.n, quoted: sa.quoted, actual: sa.actual },
      expiring: all(db, `SELECT q.id, q.total, q.expires_at, j.id AS job_id, j.title FROM quotes q JOIN jobs j ON j.id=q.job_id
        WHERE q.status='sent' AND q.expires_at <= datetime('now','+3 days') ORDER BY q.expires_at LIMIT 10`),
      stale: all(db, `SELECT j.id, j.title, j.stage, j.updated_at FROM jobs j WHERE j.stage IN ('new_request','needs_info') AND j.updated_at < datetime('now','-1 day') ORDER BY j.updated_at LIMIT 10`),
      upcoming: all(db, `SELECT e.*, j.title AS job_title, i.name AS installer_name FROM events e LEFT JOIN jobs j ON j.id=e.job_id LEFT JOIN installers i ON i.id=e.installer_id
        WHERE e.status='scheduled' AND e.start >= date('now') ORDER BY e.start LIMIT 8`),
      tasks: all(db, `SELECT t.*, j.title AS job_title FROM tasks t LEFT JOIN jobs j ON j.id=t.job_id WHERE t.done=0 ORDER BY COALESCE(t.due,'9999'), t.id LIMIT 8`),
      overdue_invoices: all(db, `SELECT i.id, i.number, i.total, i.due_date, i.job_id FROM invoices i WHERE i.status IN ('sent','partial') AND i.due_date < date('now') ORDER BY i.due_date LIMIT 10`),
    };
  });

  /* ---------- calendar feed (subscribe from Google/Apple Calendar) ---------- */
  app.route('GET', '/calendar.ics', ({ query, text }) => {
    if (!env.CALENDAR_TOKEN || !safeEq(query.token || '', env.CALENDAR_TOKEN)) throw new HttpError(404, 'Not found');
    const esc = (s) => String(s || '').replace(/[\\;,]/g, (m) => '\\' + m).replace(/\n/g, '\\n');
    const fmt = (s) => s.replace(/[-:]/g, '').replace(' ', 'T').slice(0, 15).padEnd(15, '0');
    const evs = all(db, "SELECT e.*, j.title AS job_title FROM events e LEFT JOIN jobs j ON j.id=e.job_id WHERE e.status!='cancelled' ORDER BY e.start");
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Swapped//EN', 'CALSCALE:GREGORIAN'];
    for (const e of evs) {
      const start = new Date(e.start); const end = e.end ? new Date(e.end) : new Date(start.getTime() + 3600e3);
      const z = (d) => d.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
      lines.push('BEGIN:VEVENT', `UID:event-${e.id}@swapped`, `DTSTAMP:${z(new Date())}`, `DTSTART:${z(start)}`, `DTEND:${z(end)}`,
        `SUMMARY:${esc(e.title)}`, `LOCATION:${esc(e.location)}`, `DESCRIPTION:${esc([e.job_title, e.notes].filter(Boolean).join(' — '))}`, 'END:VEVENT');
    }
    void fmt;
    lines.push('END:VCALENDAR');
    return text(lines.join('\r\n'), 'text/calendar; charset=utf-8');
  }, { public: true });
}

/** Create (or reuse) a Stripe Checkout session for an invoice's remaining balance. */
export async function stripeCheckoutFor(app, inv) {
  const { db, env } = app;
  const balance = inv.total - invoicePaid(db, inv.id);
  if (balance <= 0) throw new HttpError(409, 'Nothing left to pay on this invoice.');
  const job = get(db, 'SELECT contact_id FROM jobs WHERE id=?', inv.job_id);
  const contact = job.contact_id ? get(db, 'SELECT email FROM contacts WHERE id=?', job.contact_id) : null;
  const s = getSettings(db);
  const r = await createCheckout(env, {
    amountCents: Math.round(balance * 100), description: `${s.company_name} — invoice ${inv.number}`, invoiceId: inv.id,
    customerEmail: contact?.email, successUrl: `${app.publicUrl}/i/${inv.token}?paid=1`, cancelUrl: `${app.publicUrl}/i/${inv.token}`,
  });
  db.prepare('UPDATE invoices SET pay_url=? WHERE id=?').run(r.url, inv.id);
  return r.url;
}
