// Client portal: one private link per project where the customer follows progress, approves the price,
// signs the agreement, pays the invoice, sees the install date and messages us. Server-rendered forms (no JS needed).
import { HttpError } from './app.js';
import { getSettings, money, SYSTEM_TYPES } from './pricing.js';
import { configured } from './providers.js';
import { acceptQuote, signContract, expireQuotes, invoicePaid, stageLabel, logHistory } from './services.js';
import { stripeCheckoutFor, saveUpload } from './api.js';
import { esc, page, rateLimit } from './public.js';

const STEPS = [
  ['Request received', ['new_request', 'needs_info']],
  ['Price sent', ['quoted']],
  ['Price approved', ['approved']],
  ['Install scheduled', ['scheduled', 'in_progress']],
  ['Installed', ['completed']],
  ['Paid', ['paid']],
];
const FLASH = {
  approved: 'Thank you. Your price is approved and locked in.',
  signed: 'Thank you. Your agreement is signed. A copy is saved on this page.',
  messaged: 'Message sent. We will reply here and by text.',
  photo: 'Thanks, your photo was added. We will take it from here.',
};
const dtf = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const evt = (s) => new Date(s).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const get = (db, sql, ...p) => db.prepare(sql).get(...p);
const all = (db, sql, ...p) => db.prepare(sql).all(...p);

export function registerPortal(app) {
  const { db, env } = app;
  const pub = { public: true };

  function load(token) {
    if (!/^[\w-]{10,64}$/.test(token)) throw new HttpError(404, 'This link is not valid.');
    const job = get(db, 'SELECT * FROM jobs WHERE portal_token=?', token);
    if (!job) throw new HttpError(404, 'This link is not valid.');
    return job;
  }

  function view(job, flash) {
    expireQuotes(db);
    const s = getSettings(db);
    const contact = job.contact_id ? get(db, 'SELECT * FROM contacts WHERE id=?', job.contact_id) : null;
    const prop = job.property_id ? get(db, 'SELECT * FROM properties WHERE id=?', job.property_id) : null;
    const quotes = all(db, "SELECT * FROM quotes WHERE job_id=? AND status IN ('sent','accepted','expired') ORDER BY id", job.id);
    const contracts = all(db, "SELECT * FROM contracts WHERE job_id=? AND status IN ('sent','signed') ORDER BY id", job.id);
    const invoices = all(db, "SELECT * FROM invoices WHERE job_id=? AND status IN ('sent','partial','paid') ORDER BY id", job.id);
    const installs = all(db, "SELECT e.*, i.name AS installer_name, i.company FROM events e LEFT JOIN installers i ON i.id=e.installer_id WHERE e.job_id=? AND e.kind IN ('install','check') AND e.status='scheduled' ORDER BY e.start", job.id);
    const msgs = job.contact_id ? all(db, "SELECT * FROM messages WHERE contact_id=? AND channel IN ('sms','email','portal') AND (job_id=? OR job_id IS NULL) ORDER BY id DESC LIMIT 25", job.contact_id, job.id).reverse() : [];
    const base = `/p/${esc(job.portal_token)}`;
    const lost = job.stage === 'lost';
    const cur = Math.max(0, STEPS.findIndex(([, st]) => st.includes(job.stage)));
    const address = prop ? [prop.address, prop.city].filter(Boolean).join(', ') : job.title;
    const sys = `${SYSTEM_TYPES[job.system_type] || 'HVAC system'}${job.unit_size_tons ? `, about ${esc(job.unit_size_tons)} ton` : ''}`;

    const progress = lost
      ? '<p class="note">This project is closed. If that is a mistake, reply below and we will pick it back up.</p>'
      : `<ol class="steps" aria-label="Project progress">${STEPS.map(([t], i) => `<li class="${i < cur ? 'done' : i === cur ? 'now' : ''}"${i === cur ? ' aria-current="step"' : ''}><span>${i < cur ? '✓' : i + 1}</span>${esc(t)}</li>`).join('')}</ol>`;

    const signedOrNone = !contracts.some((c) => c.status === 'sent');
    const hasUnpaid = invoices.some((i) => i.status !== 'paid');
    const NEXT = {
      new_request: 'We are matching your unit to a standard replacement. Your fixed price is next, and we will message you when it is ready.',
      needs_info: 'We need a little more information before we can send your price. Add the photos below, or reply in the message box.',
      quoted: 'Review your price below. When you approve it, we move on to your agreement and booking your installer.',
      approved: signedOrNone ? 'We are booking your installer and will confirm your date right here.' : 'Please sign your agreement below. Then we will confirm your install date.',
      scheduled: 'Your install is booked. Please make sure the unit and the space around it are easy to reach.',
      in_progress: 'Your installer is on the job. If anything comes up, message us below.',
      completed: hasUnpaid ? 'Your new system is in. Your invoice is below.' : 'Your new system is in. Your invoice is next.',
      paid: 'All done. Thank you for choosing us.',
    };
    const next = !lost && NEXT[job.stage] ? `<div class="next"><b>What happens next</b>${esc(NEXT[job.stage])}</div>` : '';
    const pathUrls = job.path_photo ? job.path_photo.split(' ') : [];
    const needPhotos = ['new_request', 'needs_info'].includes(job.stage) && (!job.label_photo || !job.space_photo || pathUrls.length === 0);
    const up = (kind, text, hint) => `<label>${text}<small class="hint">${hint}</small><input type="file" accept="image/*" data-photo="${kind}" data-url="${base}/photo" data-next="${base}?done=photo#photos"><span class="st" role="status"></span></label>`;
    const photoCard = needPhotos ? `<section class="card" id="photos"><h2>Add your photos</h2><p class="muted">Three photos confirm your price: the unit, where it sits, and the way to it. Choose a photo and it uploads right away.</p><div class="photoup">
      ${job.label_photo ? '<p class="ok">✓ Unit and label photo added</p>' : up('label', "Photo of the unit and its label", 'The sticker with the model, size and age.')}
      ${job.space_photo ? '<p class="ok">✓ Location photo added</p>' : up('space', 'Photo of where the unit sits', 'Step back so we can see the unit and the space around it.')}
      ${pathUrls.length ? `<p class="ok">✓ ${pathUrls.length} photo${pathUrls.length > 1 ? 's' : ''} of the way to the unit added</p>` : ''}${up('path', pathUrls.length ? 'Add another photo of the way to the unit' : 'Photos of the way to the unit', 'Start at the door and show the route: stairs, hallways, hatches or tight spots. You can add several.')}</div></section>` : '';

    const needsInfo = job.stage === 'needs_info'
      ? '' : '';

    const priceCards = quotes.map((q) => {
      const lines = JSON.parse(q.lines || '[]');
      const isAddon = q.kind === 'addon';
      const head = isAddon ? '<h2>Additional work</h2>' : '<h2>Your fixed price</h2>';
      const body = isAddon
        ? `<table>${lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}<tr class="total"><td>Total</td><td class="num">${money(q.total)}</td></tr></table>
           <p class="muted">This work is outside the original fixed price. It only goes ahead with your approval.</p>`
        : `<p class="price">${money(q.total)}</p><p class="muted">Replace the ${sys} at ${esc(address)}. The price for this replacement does not change.</p>
           <div class="two"><div><h3>Included</h3><ul class="ticks"><li>The new unit, same size and type</li><li>Installer labor</li><li>Permit and haul-away of the old unit</li><li>Small parts, including pad and thermostat</li></ul></div>
           <div><h3>Quoted separately, only with your OK</h3><ul class="crosses"><li>Ductwork repair or replacement</li><li>Electrical upgrades</li><li>Gas line changes</li><li>Changing the size or type</li><li>Moving the unit</li></ul></div></div>`;
      let action;
      if (q.status === 'accepted') action = `<p class="ok">✓ Approved on ${esc(dtf(q.accepted_at))}</p>`;
      else if (q.status === 'expired') action = `<p class="warn">This price expired on ${esc(dtf(q.expires_at))}. Message us below and we will refresh it.</p>`;
      else action = `<form method="post" action="${base}/quotes/${q.id}/accept"><label class="check"><input type="checkbox" name="agree" value="1" required> I approve this ${isAddon ? 'additional work' : 'price'}${isAddon ? '' : ` of ${money(q.total)}`}.</label><button class="btn" type="submit">Approve${isAddon ? ' additional work' : ' this price'}</button></form>${q.expires_at ? `<p class="muted small">Valid until ${esc(dtf(q.expires_at))}.</p>` : ''}`;
      return `<section class="card" id="${isAddon ? 'addon-' + q.id : 'price'}">${head}${body}${action}</section>`;
    }).join('');

    const contractCards = contracts.map((c) => {
      const signed = c.status === 'signed';
      return `<section class="card" id="agreement-${c.id}"><h2>${esc(c.title)}</h2>
        <details${signed ? '' : ' open'}><summary>${signed ? 'Read the signed agreement' : 'Read the agreement'}</summary><pre class="contract">${esc(c.body)}</pre></details>
        ${signed
    ? `<p class="ok">✓ Signed by ${esc(c.signed_name)} on ${esc(dtf(c.signed_at))}</p><p class="muted small">Record ${esc(c.body_hash.slice(0, 12))} · signed from IP ${esc(c.signed_ip)}</p>`
    : `<form method="post" action="${base}/contracts/${c.id}/sign"><label>Type your full name to sign<input name="name" required minlength="2" maxlength="120" autocomplete="name"></label>
       <label class="check"><input type="checkbox" name="agree" value="1" required> I have read this agreement and agree to it. Typing my name is my electronic signature.</label><button class="btn" type="submit">Sign agreement</button></form>`}</section>`;
    }).join('');

    const invoiceCards = invoices.map((i) => {
      const paid = invoicePaid(db, i.id), bal = Math.max(i.total - paid, 0);
      const lines = JSON.parse(i.lines || '[]');
      const act = bal <= 0.005 ? '<p class="ok">✓ Paid in full. Thank you!</p>'
        : configured(env).stripe ? `<form method="post" action="${base}/invoices/${i.id}/pay"><button class="btn" type="submit">Pay ${money(bal)} by card</button></form>`
          : `<p class="muted">To pay, reply below or contact ${esc(s.company_name)}${s.site_phone ? ' on ' + esc(s.site_phone) : ''}.</p>`;
      return `<section class="card" id="invoice-${i.id}"><h2>Invoice ${esc(i.number)}</h2><p class="muted">${i.due_date ? 'Due ' + esc(i.due_date) : ''}</p>
        <table>${lines.map((l) => `<tr><td>${esc(l.label)}${l.detail ? `<br><small class="muted">${esc(l.detail)}</small>` : ''}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}
        <tr><td>Paid</td><td class="num">${money(paid)}</td></tr><tr class="total"><td>Balance due</td><td class="num">${money(bal)}</td></tr></table>${act}</section>`;
    }).join('');

    const scheduleCard = installs.length ? `<section class="card" id="schedule"><h2>Your appointments</h2><ul class="plain">${installs.map((e) => `<li><b>${esc(e.kind === 'install' ? 'Install' : 'Short check')}</b><br>${esc(evt(e.start))}${e.installer_name ? `<br><span class="muted">${esc(e.company || e.installer_name)}</span>` : ''}</li>`).join('')}</ul></section>` : '';

    const thread = msgs.map((m) => `<div class="msg ${m.direction === 'out' ? 'out' : ''}">${m.subject ? `<b>${esc(m.subject)}</b><br>` : ''}${esc(m.body)}<small>${esc(m.direction === 'out' ? s.company_name : 'You')} · ${esc(dtf(m.created_at))}</small></div>`).join('');
    const messageCard = `<section class="card" id="messages"><h2>Messages</h2>${thread ? `<div class="thread">${thread}</div>` : '<p class="muted">No messages yet. Questions? Ask here.</p>'}
      <form method="post" action="${base}/messages"><label>Send us a message<textarea name="body" rows="3" required maxlength="2000"></textarea></label><button class="btn ghost" type="submit">Send message</button></form></section>`;

    return page(`Your project — ${address}`, s.company_name, `
<header class="doc-head"><p class="eyebrow">Your project</p><h1>${esc(address)}</h1><p class="muted">${sys}${contact ? ` · for ${esc(contact.name)}` : ''} · ${esc(stageLabel(job.stage))}</p></header>
${flash && FLASH[flash] ? `<p class="note ok" role="status">${esc(FLASH[flash])}</p>` : ''}${progress}${next}${needsInfo}${photoCard}${priceCards}${contractCards}${invoiceCards}${scheduleCard}${messageCard}`, { wide: true });
  }

  app.route('GET', '/p/:token', ({ params, query, html }) => {
    const job = load(params.token);
    if (!query.preview) db.prepare("UPDATE jobs SET portal_viewed_at=datetime('now') WHERE id=?").run(job.id);
    return html(view(job, query.done));
  }, pub);

  const back = (job, done, hash = '') => ({ status: 303, headers: { Location: `/p/${job.portal_token}?done=${done}${hash}` }, body: '' });

  app.route('POST', '/p/:token/quotes/:id/accept', ({ params, body, ip }) => {
    rateLimit(app, ip, 'portal', 40, 3600e3);
    const job = load(params.token);
    const q = get(db, 'SELECT * FROM quotes WHERE id=? AND job_id=?', params.id, job.id);
    if (!q) throw new HttpError(404, 'Quote not found');
    expireQuotes(db);
    const fresh = get(db, 'SELECT * FROM quotes WHERE id=?', q.id);
    if (!body.agree) throw new HttpError(400, 'Please tick the approval box.');
    if (fresh.status !== 'sent' && fresh.status !== 'accepted') throw new HttpError(409, `This price is ${fresh.status} and can no longer be approved here.`);
    acceptQuote(db, fresh, 'customer (client portal)');
    return back(job, 'approved');
  }, pub);

  app.route('POST', '/p/:token/contracts/:id/sign', ({ params, body, ip, req }) => {
    rateLimit(app, ip, 'portal', 40, 3600e3);
    const job = load(params.token);
    const c = get(db, 'SELECT * FROM contracts WHERE id=? AND job_id=?', params.id, job.id);
    if (!c) throw new HttpError(404, 'Agreement not found');
    if (!body.agree) throw new HttpError(400, 'Please tick the box to confirm you agree.');
    signContract(db, c, { name: body.name, ip, ua: req.headers['user-agent'] });
    return back(job, 'signed');
  }, pub);

  app.route('POST', '/p/:token/invoices/:id/pay', async ({ params, redirect, ip }) => {
    rateLimit(app, ip, 'portal-pay', 20, 3600e3);
    const job = load(params.token);
    const inv = get(db, "SELECT * FROM invoices WHERE id=? AND job_id=? AND status IN ('sent','partial')", params.id, job.id);
    if (!inv) throw new HttpError(404, 'Invoice not found');
    if (!configured(env).stripe) throw new HttpError(409, 'Card payments are not available.');
    return redirect(await stripeCheckoutFor(app, inv));
  }, pub);

  app.route('POST', '/p/:token/messages', ({ params, body, ip }) => {
    rateLimit(app, ip, 'portal-msg', 20, 3600e3);
    const job = load(params.token);
    const text = String(body.body || '').trim().slice(0, 2000);
    if (!text) throw new HttpError(400, 'Please type a message.');
    db.prepare(`INSERT INTO messages(channel,direction,contact_id,job_id,from_addr,body,status,is_read) VALUES('portal','in',?,?,?,?,'received',0)`)
      .run(job.contact_id, job.id, 'client portal', text);
    return back(job, 'messaged', '#messages');
  }, pub);

  app.route('POST', '/p/:token/photo', (ctx) => {
    rateLimit(app, ctx.ip, 'portal-photo', 20, 3600e3);
    const job = load(ctx.params.token);
    const kind = ['space', 'label', 'path'].includes(ctx.query.kind) ? ctx.query.kind : null;
    if (!kind) throw new HttpError(400, 'Unknown photo type');
    const { url } = saveUpload(app, ctx);
    if (kind === 'path') {
      const have = job.path_photo ? job.path_photo.split(' ') : [];
      if (have.length >= 6) throw new HttpError(400, 'That is plenty of photos of the way. Message us if you need to add more.');
      db.prepare("UPDATE jobs SET path_photo=?, updated_at=datetime('now') WHERE id=?").run([...have, url].join(' '), job.id);
    } else db.prepare(`UPDATE jobs SET ${kind}_photo=?, updated_at=datetime('now') WHERE id=?`).run(url, job.id);
    logHistory(db, job.id, job.stage, `Customer added a ${kind === 'path' ? 'photo of the way to the unit' : kind + ' photo'} from the portal`);
    db.prepare("INSERT INTO tasks(job_id,title,due) VALUES(?,?,date('now'))").run(job.id, `Review new ${kind === 'path' ? 'route' : kind} photo from the customer`);
    if (job.contact_id) db.prepare(`INSERT INTO messages(channel,direction,contact_id,job_id,from_addr,body,status,is_read) VALUES('portal','in',?,?,?,?,'received',0)`)
      .run(job.contact_id, job.id, 'client portal', `[Added a ${kind === 'path' ? 'photo of the way to the unit' : kind + ' photo'}]`);
    return { ok: true, url };
  }, { ...pub, maxBody: 12 * 1024 * 1024, rawBody: true });
}
