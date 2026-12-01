// Customer-facing pages (no login): request form, quote page, invoice page; plus provider webhooks.
import { HttpError } from './app.js';
import { phoneDigits } from './db.js';
import { getSettings, money, SYSTEM_TYPES, LOCATIONS, DEFAULT_ACCESS } from './pricing.js';
import { configured, verifyStripeSignature, verifyTwilioSignature, safeEq, toE164 } from './providers.js';
import { acceptQuote, expireQuotes, recalcInvoice, invoicePaid, logHistory, setStage } from './services.js';
import { saveUpload, UPLOAD_TYPES, stripeCheckoutFor } from './api.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const get = (db, sql, ...p) => db.prepare(sql).get(...p);

const page = (title, company, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<link rel="stylesheet" href="/public.css"></head><body><main class="card">
<p class="brand">${esc(company)}</p>${body}</main><script src="/public.js" defer></script></body></html>`;

function rateLimit(app, ip, key, max, windowMs) {
  const m = (app.rl ||= new Map());
  const k = `${key}:${ip}`, now = Date.now();
  const e = m.get(k) && now - m.get(k).t < windowMs ? m.get(k) : { n: 0, t: now };
  if (++e.n > max) throw new HttpError(429, 'Too many requests. Please try again later.');
  m.set(k, e);
}

export function registerPublic(app) {
  const { db, env } = app;
  const company = () => getSettings(db).company_name;
  const pub = { public: true };

  /* ---------- request-a-quote form ---------- */
  app.route('GET', '/request', ({ html }) => {
    const opt = (o) => Object.entries(o).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
    return html(page('Get your fixed price', company(), `
<h1>Get one fixed price to replace your system</h1>
<p class="muted">Tell us about the old unit. No salesperson visit. We send back a single price, and it does not change once you approve.</p>
<form id="req" data-upload="/public/upload">
 <label>Your name<input name="name" required autocomplete="name"></label>
 <div class="row"><label>Phone<input name="phone" type="tel" required autocomplete="tel"></label>
 <label>Email<input name="email" type="email" autocomplete="email"></label></div>
 <label>Property address<input name="address" required autocomplete="street-address"></label>
 <div class="row"><label>City<input name="city" required></label><label>State<input name="state" maxlength="2" required></label><label>ZIP<input name="zip" required></label></div>
 <div class="row"><label>System type<select name="system_type"><option value="">Not sure</option>${opt(SYSTEM_TYPES)}</select></label>
 <label>Where does it sit?<select name="unit_location"><option value="">Not sure</option>${opt(Object.fromEntries(LOCATIONS.map((l) => [l, l])))}</select></label></div>
 <div class="row"><label>Unit age (years)<input name="unit_age" type="number" min="0" max="60"></label>
 <label>Size (tons), if known<input name="unit_size_tons" type="number" step="0.5" min="1" max="10"></label></div>
 <label>Photo of the unit's label (model / size / age)<input type="file" name="label_photo" accept="image/*" capture="environment"></label>
 <label>Photo of the unit and the space around it<input type="file" name="space_photo" accept="image/*" capture="environment"></label>
 <label>Anything we should know? <textarea name="notes" rows="3"></textarea></label>
 <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
 <p id="msg" class="muted" role="status"></p>
 <button type="submit">Request my price</button>
</form>`));
  }, pub);

  app.route('POST', '/public/upload', (ctx) => {
    rateLimit(app, ctx.ip, 'upload', 20, 3600e3);
    return saveUpload(app, ctx);
  }, { ...pub, maxBody: 12 * 1024 * 1024, rawBody: true });

  app.route('POST', '/public/request', ({ body, ip }) => {
    rateLimit(app, ip, 'request', 6, 3600e3);
    if (body.website) return { ok: true }; // honeypot
    const need = (k, m) => { if (!String(body[k] || '').trim()) throw new HttpError(400, m); return String(body[k]).trim(); };
    const name = need('name', 'Please enter your name.'), address = need('address', 'Please enter the property address.');
    const phone = toE164(body.phone);
    if (!phone) throw new HttpError(400, 'Please enter a valid phone number.');
    const okPhoto = (u) => (typeof u === 'string' && /^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp|heic|pdf)$/.test(u) ? u : null);
    const num = (v, max) => (v !== '' && v != null && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Number(v) : null);
    const text = (v, n) => (v ? String(v).slice(0, n) : null);

    const acct = db.prepare("INSERT INTO accounts(name,type,notes) VALUES(?, 'homeowner', 'Created from web request form')").run(text(name, 120)).lastInsertRowid;
    const contact = db.prepare('INSERT INTO contacts(account_id,name,phone,phone_digits,email,role) VALUES(?,?,?,?,?,?)')
      .run(acct, text(name, 120), phone, phoneDigits(phone), text(body.email, 200), 'Requester').lastInsertRowid;
    const prop = db.prepare('INSERT INTO properties(account_id,address,city,state,zip,area_id) VALUES(?,?,?,?,?,?)')
      .run(acct, text(address, 200), text(body.city, 80), text(body.state, 2)?.toUpperCase(), text(body.zip, 10), null).lastInsertRowid;
    const type = SYSTEM_TYPES[body.system_type] ? body.system_type : null;
    const loc = LOCATIONS.includes(body.unit_location) ? body.unit_location : null;
    const label = okPhoto(body.label_photo), space = okPhoto(body.space_photo);
    const stage = label && type ? 'new_request' : 'needs_info';
    const job = db.prepare(`INSERT INTO jobs(account_id,contact_id,property_id,title,stage,system_type,unit_size_tons,unit_age,unit_location,access_level,label_photo,space_photo,notes,source)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'web form')`).run(
      acct, contact, prop, `System replacement — ${text(address, 80)}`, stage, type, num(body.unit_size_tons, 10), num(body.unit_age, 60), loc,
      DEFAULT_ACCESS[loc] || 'medium', label, space, text(body.notes, 2000)).lastInsertRowid;
    logHistory(db, job, stage, 'Submitted via web request form');
    db.prepare("INSERT INTO tasks(job_id,title,due) VALUES(?,?,date('now'))").run(job, stage === 'needs_info' ? 'Missing label photo or system type — ask customer' : 'Review label photo and send quote');
    return { ok: true };
  }, pub);

  /* ---------- quote page ---------- */
  const quoteBody = (q, job, prop, msg) => {
    const co = company();
    const expired = q.status === 'expired';
    const lines = JSON.parse(q.lines || '[]');
    const base = q.kind === 'addon'
      ? `<h1>Additional work quote</h1><table>${lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}<tr class="total"><td>Total</td><td class="num">${money(q.total)}</td></tr></table>
         <p class="muted">This work is outside the original fixed price and is only done with your approval.</p>`
      : `<h1>Your fixed price</h1><p class="big">${money(q.total)}</p>
         <p class="muted">Replacement at ${esc([prop?.address, prop?.city].filter(Boolean).join(', '))}${job.system_type ? ` — ${esc(SYSTEM_TYPES[job.system_type] || '')}` : ''}${job.unit_size_tons ? `, ${esc(job.unit_size_tons)} ton` : ''}.</p>
         <h2>Included</h2><ul><li>The new unit (same size and type)</li><li>Installer labor</li><li>Permit and haul-away of the old unit</li><li>Small parts, including pad and thermostat</li></ul>
         <h2>Quoted separately, only with your OK</h2><ul><li>Ductwork repair or replacement</li><li>Electrical upgrades</li><li>Gas line changes</li><li>Changing the system size or type</li><li>Moving the unit</li></ul>`;
    let action;
    if (q.status === 'accepted') action = `<p class="ok">✓ Approved${q.accepted_at ? ' on ' + esc(q.accepted_at.slice(0, 10)) : ''}. We'll be in touch to confirm your install date.</p>`;
    else if (expired) action = `<p class="warn">This quote has expired. Contact ${esc(co)} for an updated price.</p>`;
    else if (q.status === 'void') action = `<p class="warn">This quote is no longer available.</p>`;
    else action = `<form method="post" action="/q/${esc(q.token)}/accept"><label class="check"><input type="checkbox" name="agree" value="1" required> I approve this work at the price above.</label><button type="submit">Approve this price</button></form>${q.expires_at ? `<p class="muted">Valid until ${esc(q.expires_at.slice(0, 10))}.</p>` : ''}`;
    return page('Your quote', co, `${msg ? `<p class="ok">${esc(msg)}</p>` : ''}${base}${action}`);
  };
  const findQuote = (token) => {
    expireQuotes(db);
    const q = get(db, 'SELECT * FROM quotes WHERE token=?', token);
    if (!q || q.status === 'draft') throw new HttpError(404, 'This link is not valid.');
    const job = get(db, 'SELECT * FROM jobs WHERE id=?', q.job_id);
    const prop = job.property_id ? get(db, 'SELECT * FROM properties WHERE id=?', job.property_id) : null;
    return { q, job, prop };
  };
  app.route('GET', '/q/:token', ({ params, html }) => { const { q, job, prop } = findQuote(params.token); return html(quoteBody(q, job, prop)); }, pub);
  app.route('POST', '/q/:token/accept', ({ params, body, html, ip }) => {
    rateLimit(app, ip, 'accept', 20, 3600e3);
    const { q, job, prop } = findQuote(params.token);
    if (!body.agree) throw new HttpError(400, 'Please tick the approval box.');
    const updated = acceptQuote(db, q, 'customer (web link)');
    return html(quoteBody(updated, job, prop, 'Thank you — your approval has been recorded.'));
  }, pub);

  /* ---------- invoice page ---------- */
  const invoiceBody = (inv, job, msg) => {
    const co = company();
    const lines = JSON.parse(inv.lines || '[]');
    const paid = invoicePaid(db, inv.id), bal = inv.total - paid;
    const prop = job.property_id ? get(db, 'SELECT * FROM properties WHERE id=?', job.property_id) : null;
    let action = '';
    if (inv.status === 'void') action = '<p class="warn">This invoice has been voided.</p>';
    else if (bal <= 0.005) action = '<p class="ok">✓ Paid in full. Thank you!</p>';
    else if (configured(env).stripe) action = `<form method="post" action="/i/${esc(inv.token)}/pay"><button type="submit">Pay ${money(bal)} by card</button></form>`;
    else action = `<p class="muted">To pay, reply to the message we sent or contact ${esc(co)}.</p>`;
    return page(`Invoice ${inv.number}`, co, `${msg ? `<p class="ok">${esc(msg)}</p>` : ''}<h1>Invoice ${esc(inv.number)}</h1>
<p class="muted">${esc([prop?.address, prop?.city].filter(Boolean).join(', '))}${inv.due_date ? ` · Due ${esc(inv.due_date)}` : ''}</p>
<table>${lines.map((l) => `<tr><td>${esc(l.label)}${l.detail ? `<br><small class="muted">${esc(l.detail)}</small>` : ''}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}
<tr><td>Paid</td><td class="num">${money(paid)}</td></tr><tr class="total"><td>Balance due</td><td class="num">${money(Math.max(bal, 0))}</td></tr></table>${action}`);
  };
  const findInvoice = (token) => {
    const inv = get(db, 'SELECT * FROM invoices WHERE token=?', token);
    if (!inv) throw new HttpError(404, 'This link is not valid.');
    return { inv, job: get(db, 'SELECT * FROM jobs WHERE id=?', inv.job_id) };
  };
  app.route('GET', '/i/:token', ({ params, query, html }) => {
    const { inv, job } = findInvoice(params.token);
    return html(invoiceBody(inv, job, query.paid ? 'Thanks! Your payment is being processed and will show here shortly.' : ''));
  }, pub);
  app.route('POST', '/i/:token/pay', async ({ params, redirect, ip }) => {
    rateLimit(app, ip, 'pay', 20, 3600e3);
    const { inv } = findInvoice(params.token);
    if (inv.status === 'void') throw new HttpError(409, 'Invoice is void.');
    if (!configured(env).stripe) throw new HttpError(409, 'Card payments are not available.');
    return redirect(await stripeCheckoutFor(app, inv));
  }, pub);

  /* ---------- webhooks ---------- */
  const twiml = (inner = '') => ({ status: 200, headers: { 'Content-Type': 'text/xml' }, body: `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>` });
  const twilioOk = ({ req, body }) => {
    if (!env.TWILIO_AUTH_TOKEN) throw new HttpError(503, 'Twilio is not configured');
    const ok = verifyTwilioSignature(env, app.publicUrl + req.url, body, req.headers['x-twilio-signature']);
    if (!ok) throw new HttpError(403, 'Bad signature');
  };
  const contactByPhone = (p) => { const d = phoneDigits(p); return d ? get(db, 'SELECT * FROM contacts WHERE phone_digits=? ORDER BY id LIMIT 1', d) : null; };
  const latestJob = (contactId) => get(db, "SELECT id FROM jobs WHERE contact_id=? AND stage NOT IN ('paid','lost') ORDER BY updated_at DESC LIMIT 1", contactId)?.id ?? null;

  app.route('POST', '/webhooks/twilio/sms', (ctx) => {
    twilioOk(ctx);
    const { From, To, Body, MessageSid, NumMedia } = ctx.body;
    const c = contactByPhone(From);
    const media = Number(NumMedia) > 0 ? ` [${NumMedia} photo(s) attached — view in Twilio console]` : '';
    db.prepare(`INSERT INTO messages(channel,direction,contact_id,job_id,from_addr,to_addr,body,status,provider_id,is_read) VALUES('sms','in',?,?,?,?,?,'received',?,0)`)
      .run(c?.id ?? null, c ? latestJob(c.id) : null, From, To, (Body || '') + media, MessageSid || null);
    if (c && /^\s*(stop|stopall|unsubscribe|cancel|end|quit)\s*$/i.test(Body || '')) db.prepare('UPDATE contacts SET sms_opt_out=1 WHERE id=?').run(c.id);
    if (c && /^\s*(start|unstop|yes)\s*$/i.test(Body || '') && c.sms_opt_out) db.prepare('UPDATE contacts SET sms_opt_out=0 WHERE id=?').run(c.id);
    return twiml();
  }, pub);

  app.route('POST', '/webhooks/twilio/sms-status', (ctx) => {
    twilioOk(ctx);
    const { MessageSid, MessageStatus } = ctx.body;
    if (MessageSid) db.prepare("UPDATE messages SET status=? WHERE provider_id=? AND direction='out'").run(MessageStatus, MessageSid);
    return twiml();
  }, pub);

  // Inbound call: log it and ring the staff phone.
  app.route('POST', '/webhooks/twilio/voice', (ctx) => {
    twilioOk(ctx);
    const { From, To, CallSid } = ctx.body;
    const c = contactByPhone(From);
    db.prepare(`INSERT INTO messages(channel,direction,contact_id,job_id,from_addr,to_addr,body,status,provider_id,is_read) VALUES('call','in',?,?,?,?,'Inbound call','ringing',?,0)`)
      .run(c?.id ?? null, c ? latestJob(c.id) : null, From, To, CallSid || null);
    const staff = toE164(env.STAFF_PHONE);
    return twiml(staff ? `<Dial timeout="25" action="/webhooks/twilio/voice-done"${To ? ` callerId="${esc(To)}"` : ''}>${esc(staff)}</Dial>` : '<Say>Thanks for calling. Please leave a message after the tone.</Say><Record maxLength="120"/>');
  }, pub);
  app.route('POST', '/webhooks/twilio/voice-done', (ctx) => {
    twilioOk(ctx);
    const { CallSid, DialCallStatus, DialCallDuration } = ctx.body;
    if (CallSid) db.prepare("UPDATE messages SET status=?, duration_sec=? WHERE provider_id=? AND channel='call'").run(DialCallStatus || 'completed', Number(DialCallDuration) || null, CallSid);
    return twiml(DialCallStatus === 'completed' ? '' : '<Say>Sorry we missed you. Please text this number and we will get right back to you.</Say>');
  }, pub);
  // Click-to-call bridge: Twilio calls staff first, then this TwiML dials the customer.
  app.route('POST', '/webhooks/twilio/bridge', (ctx) => {
    twilioOk(ctx);
    const to = toE164(ctx.query.to);
    if (!to) throw new HttpError(400, 'Bad number');
    return twiml(`<Say>Connecting you now.</Say><Dial callerId="${esc(env.TWILIO_FROM)}">${esc(to)}</Dial>`);
  }, pub);
  app.route('POST', '/webhooks/twilio/call-status', (ctx) => {
    twilioOk(ctx);
    const log = Number(ctx.query.log);
    if (log) db.prepare("UPDATE messages SET status=?, duration_sec=? WHERE id=? AND channel='call'").run(ctx.body.CallStatus || 'completed', Number(ctx.body.CallDuration) || null, log);
    return twiml();
  }, pub);

  // Stripe: record card payments only from correctly signed events.
  app.route('POST', '/webhooks/stripe', ({ req, raw }) => {
    if (!env.STRIPE_WEBHOOK_SECRET) throw new HttpError(503, 'Stripe webhook is not configured');
    const body = raw.toString('utf8');
    if (!verifyStripeSignature(body, req.headers['stripe-signature'], env.STRIPE_WEBHOOK_SECRET)) throw new HttpError(400, 'Bad signature');
    const evt = JSON.parse(body);
    const obj = evt.data?.object;
    if (evt.type === 'checkout.session.completed' && obj?.payment_status === 'paid' && obj.metadata?.invoice_id) {
      const inv = get(db, 'SELECT * FROM invoices WHERE id=?', obj.metadata.invoice_id);
      if (inv && inv.status !== 'void') {
        const ref = obj.payment_intent || obj.id;
        const dup = get(db, "SELECT 1 x FROM payments WHERE method='stripe' AND reference=?", ref);
        if (!dup) {
          const amount = obj.amount_total / 100;
          db.prepare("INSERT INTO payments(invoice_id,amount,method,reference,note) VALUES(?,?,'stripe',?,'Card payment via Stripe Checkout')").run(inv.id, amount, ref);
          logHistory(db, inv.job_id, null, `Card payment of ${money(amount)} received on ${inv.number}`);
          recalcInvoice(db, inv.id);
        }
      }
    }
    return { received: true };
  }, { public: true, maxBody: 1024 * 1024, rawBody: true });

  // Inbound email (point Resend/Postmark/etc. inbound routing here): JSON {from, to, subject, text}
  app.route('POST', '/webhooks/email', ({ query, body }) => {
    if (!env.INBOUND_EMAIL_SECRET) throw new HttpError(503, 'Inbound email is not configured');
    if (!safeEq(query.secret || '', env.INBOUND_EMAIL_SECRET)) throw new HttpError(403, 'Bad secret');
    const from = String(body.from || '').match(/[^\s<>"]+@[^\s<>"]+/)?.[0]?.toLowerCase();
    const c = from ? get(db, 'SELECT * FROM contacts WHERE lower(email)=? ORDER BY id LIMIT 1', from) : null;
    db.prepare(`INSERT INTO messages(channel,direction,contact_id,job_id,from_addr,to_addr,subject,body,status,is_read) VALUES('email','in',?,?,?,?,?,?,'received',0)`)
      .run(c?.id ?? null, c ? latestJob(c.id) : null, from || String(body.from || '').slice(0, 200), String(body.to || '').slice(0, 200), String(body.subject || '').slice(0, 300), String(body.text || '').slice(0, 20000));
    return { ok: true };
  }, pub);

  void setStage;
}
