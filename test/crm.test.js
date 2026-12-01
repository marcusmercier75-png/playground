import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer } from './helpers.js';
import { computeQuote } from '../server/pricing.js';

let S;
test.before(async () => {
  S = await startServer({ STRIPE_WEBHOOK_SECRET: 'whsec_test', TWILIO_AUTH_TOKEN: 'tok', TWILIO_ACCOUNT_SID: '', INBOUND_EMAIL_SECRET: 'es', CALENDAR_TOKEN: 'cal' });
  await S.login();
});
test.after(() => S.close());

test('requires login for the API but not for public pages', async () => {
  const fetchNoCookie = await fetch(S.base + '/api/jobs');
  assert.equal(fetchNoCookie.status, 401);
  assert.equal((await fetch(S.base + '/request')).status, 200);
  assert.equal((await fetch(S.base + '/')).status, 200);
  const bad = await fetch(S.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'nope' }) });
  assert.equal(bad.status, 401);
});

test('pricing: formula adds up and installer gets the first four lines', () => {
  const c = computeQuote(S.app.db, { system_type: 'heat_pump', unit_size_tons: 3, efficiency: 'standard', access_level: 'medium', unit_location: 'closet', urgency: 'scheduled', area_id: 1, year_built: 2004 });
  assert.ok(c.ok, c.warnings.join());
  assert.equal(c.total, c.equipment + c.labor + c.permit + c.parts + c.surcharge + c.set_aside + c.fee);
  assert.equal(c.installer_cost, c.equipment + c.labor + c.permit + c.parts + c.surcharge);
  assert.equal(c.lines.reduce((a, l) => a + l.amount, 0), c.total);
});

test('pricing: roof adds crane fee, older home + hard access raise set-aside, same-day surcharges labor', () => {
  const base = { system_type: 'gas_furnace_ac', unit_size_tons: 3, access_level: 'hard', urgency: 'scheduled', area_id: 1 };
  const flat = computeQuote(S.app.db, { ...base, unit_location: 'attic', year_built: 2010 });
  const roof = computeQuote(S.app.db, { ...base, unit_location: 'roof', year_built: 2010 });
  assert.equal(roof.labor - flat.labor, 600);
  const old = computeQuote(S.app.db, { ...base, unit_location: 'attic', year_built: 1970 });
  assert.ok(old.set_aside_pct > flat.set_aside_pct);
  const sd = computeQuote(S.app.db, { ...base, unit_location: 'attic', urgency: 'same_day' });
  assert.ok(sd.surcharge > 0 && sd.installer_cost > flat.installer_cost);
});

test('pricing: missing facts block the quote; unknown size rounds UP with a warning', () => {
  assert.equal(computeQuote(S.app.db, { system_type: 'heat_pump', area_id: 1 }).ok, false);
  assert.equal(computeQuote(S.app.db, { system_type: 'heat_pump', unit_size_tons: 3, access_level: 'easy' }).ok, false); // no area
  const up = computeQuote(S.app.db, { system_type: 'heat_pump', unit_size_tons: 2.75, access_level: 'easy', area_id: 1 });
  assert.ok(up.ok && up.warnings.some((w) => /used 3 tons/.test(w)));
});

test('full job lifecycle: quote → accept → schedule → complete → invoice → pay', async () => {
  const { call } = S;
  const acct = (await call('POST', '/api/accounts', { name: 'Maple PM', type: 'property_manager' })).json;
  const contact = (await call('POST', '/api/contacts', { account_id: acct.id, name: 'Priya Shah', phone: '(555) 555-0142', email: 'priya@example.com' })).json;
  assert.equal(contact.phone, '+15555550142');
  const prop = (await call('POST', '/api/properties', { account_id: acct.id, address: '214 Oak Lane', city: 'Springfield', area_id: 1, year_built: 1978 })).json;
  const installer = (await call('POST', '/api/installers', { name: 'Mike Torres', company: 'Torres HVAC' })).json;
  const job = (await call('POST', '/api/jobs', { account_id: acct.id, contact_id: contact.id, property_id: prop.id, system_type: 'gas_furnace_ac', unit_size_tons: 3, unit_location: 'attic', unit_age: 17 })).json;
  assert.equal(job.stage, 'new_request');
  assert.equal(job.access_level, 'medium'); // defaulted from attic

  // quote refuses incomplete jobs, accepts complete ones
  const blank = (await call('POST', '/api/jobs', { account_id: acct.id })).json;
  assert.equal((await call('POST', `/api/jobs/${blank.id}/quotes`, {})).status, 422);

  const q = (await call('POST', `/api/jobs/${job.id}/quotes`, {})).json;
  assert.equal(q.status, 'draft');
  const sent = await call('POST', `/api/quotes/${q.id}/send`, { channels: ['sms', 'email'] });
  assert.equal(sent.status, 200);
  assert.ok(sent.json.results.every((r) => r.ok), JSON.stringify(sent.json.results));
  assert.equal(sent.json.quote.status, 'sent');
  let detail = (await call('GET', `/api/jobs/${job.id}`)).json;
  assert.equal(detail.job.stage, 'quoted');
  const msgs = detail.messages.filter((m) => m.direction === 'out');
  assert.equal(msgs.length, 2);
  assert.ok(msgs[0].body.includes('/p/'), 'quote text links to the project page');
  assert.match(msgs[0].status, /dry-run/);

  // customer opens + approves the public link
  const pageHtml = await call('GET', `/q/${q.token}`);
  assert.equal(pageHtml.status, 200);
  assert.ok(!pageHtml.text.includes('set-aside') && !pageHtml.text.includes('Our fee'), 'customer page must not reveal internal margin lines');
  assert.equal((await call('POST', `/q/${q.token}/accept`, 'agree=1', { 'Content-Type': 'application/x-www-form-urlencoded' })).status, 200);
  detail = (await call('GET', `/api/jobs/${job.id}`)).json;
  assert.equal(detail.job.stage, 'approved');
  assert.ok(detail.tasks.some((t) => /Book installer/.test(t.title)));

  // booking an install moves the job to scheduled and assigns the installer
  await call('POST', '/api/events', { job_id: job.id, installer_id: installer.id, kind: 'install', title: 'Install — Oak Lane', start: '2026-12-10T08:00', end: '2026-12-10T14:00' });
  detail = (await call('GET', `/api/jobs/${job.id}`)).json;
  assert.equal(detail.job.stage, 'scheduled');
  assert.equal(detail.job.installer_id, installer.id);

  // add-on quote for ductwork
  const addon = (await call('POST', `/api/jobs/${job.id}/quotes`, { kind: 'addon', lines: [{ label: 'Duct repair', amount: 800, cost: 600 }] })).json;
  assert.equal(addon.total, 800);
  await call('POST', `/api/quotes/${addon.id}/accept`, {});

  await call('PATCH', `/api/jobs/${job.id}`, { stage: 'completed', set_aside_actual: 300 });
  const inv = (await call('POST', `/api/jobs/${job.id}/invoices`, {})).json;
  assert.equal(inv.total, q.total + 800);
  assert.equal((await call('POST', `/api/jobs/${job.id}/invoices`, {})).status, 400); // nothing left to invoice

  const half = 1000;
  assert.equal((await call('POST', `/api/invoices/${inv.id}/payments`, { amount: half, method: 'check' })).json.status, 'partial');
  assert.equal((await call('POST', `/api/invoices/${inv.id}/payments`, { amount: 999999, method: 'check' })).status, 400); // overpay
  const paid = (await call('POST', `/api/invoices/${inv.id}/payments`, { amount: inv.total - half, method: 'ach' })).json;
  assert.equal(paid.status, 'paid');
  detail = (await call('GET', `/api/jobs/${job.id}`)).json;
  assert.equal(detail.job.stage, 'paid');
  const f = detail.financials;
  assert.equal(f.contract, q.total + 800);
  assert.equal(f.balance, 0);
  assert.equal(f.margin, f.contract - (q.installer_cost + 600) - 300);
  assert.equal(f.suggested_payout, q.installer_cost + 600 + 300);

  // deleting a job with accepted quotes is refused
  assert.equal((await call('DELETE', `/api/jobs/${job.id}`)).status, 409);
  const dash = (await call('GET', '/api/dashboard')).json;
  assert.ok(dash.collected_month >= inv.total);
  assert.equal(dash.set_aside.jobs, 1);
});

test('quotes cannot be accepted after expiry or void', async () => {
  const { call } = S;
  const acct = (await call('POST', '/api/accounts', { name: 'Exp Co' })).json;
  const c = (await call('POST', '/api/contacts', { account_id: acct.id, name: 'E E', phone: '5555550199' })).json;
  const p = (await call('POST', '/api/properties', { account_id: acct.id, address: '1 A St', area_id: 2 })).json;
  const job = (await call('POST', '/api/jobs', { account_id: acct.id, contact_id: c.id, property_id: p.id, system_type: 'heat_pump', unit_size_tons: 2, unit_location: 'closet' })).json;
  const q = (await call('POST', `/api/jobs/${job.id}/quotes`, {})).json;
  await call('POST', `/api/quotes/${q.id}/send`, { channels: ['sms'] });
  S.app.db.prepare("UPDATE quotes SET expires_at='2000-01-01 00:00:00' WHERE id=?").run(q.id);
  const r = await call('POST', `/q/${q.token}/accept`, 'agree=1', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(r.status, 409);
  assert.equal((await call('GET', `/api/jobs/${job.id}`)).json.job.stage, 'quoted');
});

test('SMS to an opted-out contact is blocked; inbound STOP opts out (signed webhooks only)', async () => {
  const { call, app } = S;
  const acct = (await call('POST', '/api/accounts', { name: 'SMS Co' })).json;
  const c = (await call('POST', '/api/contacts', { account_id: acct.id, name: 'Sam Text', phone: '+15555550111' })).json;
  const form = { From: '+15555550111', To: '+15555550100', Body: 'STOP', MessageSid: 'SM1' };
  const url = '/webhooks/twilio/sms';
  const sig = (params) => crypto.createHmac('sha1', 'tok').update(app.publicUrl + url + Object.keys(params).sort().map((k) => k + params[k]).join('')).digest('base64');
  const post = (params, signature) => fetch(S.base + url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': signature }, body: new URLSearchParams(params) });
  assert.equal((await post(form, 'forged')).status, 403);
  assert.equal((await post(form, sig(form))).status, 200);
  const threads = (await call('GET', '/api/threads')).json;
  assert.equal(threads.find((t) => t.contact_id === c.id).unread, 1);
  assert.equal((await call('GET', `/api/contacts/${c.id}`)).json.sms_opt_out, 1);
  assert.equal((await call('POST', '/api/messages', { contact_id: c.id, channel: 'sms', body: 'hello' })).status, 409);
  assert.equal((await call('POST', '/api/messages', { contact_id: c.id, channel: 'email', body: 'hello' })).status, 400); // no email on file
});

test('Stripe webhook: rejects bad signatures, records payment once', async () => {
  const { call, app } = S;
  const acct = (await call('POST', '/api/accounts', { name: 'Pay Co' })).json;
  const p = (await call('POST', '/api/properties', { account_id: acct.id, address: '5 B St', area_id: 1 })).json;
  const job = (await call('POST', '/api/jobs', { account_id: acct.id, property_id: p.id, system_type: 'packaged', unit_size_tons: 4, unit_location: 'roof' })).json;
  const q = (await call('POST', `/api/jobs/${job.id}/quotes`, {})).json;
  await call('POST', `/api/quotes/${q.id}/accept`, {});
  const inv = (await call('POST', `/api/jobs/${job.id}/invoices`, {})).json;
  const event = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_intent: 'pi_1', payment_status: 'paid', amount_total: inv.total * 100, metadata: { invoice_id: String(inv.id) } } } });
  const t = Math.floor(Date.now() / 1000);
  const good = `t=${t},v1=${crypto.createHmac('sha256', 'whsec_test').update(`${t}.${event}`).digest('hex')}`;
  const send = (sigHeader) => fetch(S.base + '/webhooks/stripe', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sigHeader }, body: event });
  assert.equal((await send(`t=${t},v1=deadbeef`)).status, 400);
  assert.equal((await send(good)).status, 200);
  assert.equal((await send(good)).status, 200); // replay
  const row = app.db.prepare('SELECT COUNT(*) n, SUM(amount) s FROM payments WHERE invoice_id=?').get(inv.id);
  assert.equal(row.n, 1);
  assert.equal(row.s, inv.total);
  assert.equal((await call('GET', `/api/jobs/${job.id}`)).json.invoices[0].status, 'paid');
});

test('public request form creates a job; honeypot and bad data are rejected; uploads are type-checked', async () => {
  const { call } = S;
  const up = await fetch(S.base + '/public/upload', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  assert.equal(up.status, 200);
  const { url } = await up.json();
  assert.match(url, /^\/uploads\/[a-f0-9]{24}\.jpg$/);
  assert.equal((await fetch(S.base + url)).status, 200);
  const evil = await fetch(S.base + '/public/upload', { method: 'POST', headers: { 'Content-Type': 'text/html' }, body: '<script>alert(1)</script>' });
  assert.equal(evil.status, 415);
  assert.equal((await fetch(S.base + '/uploads/..%2f..%2fsecret.key')).status, 404);

  const form = { name: 'Web Lead', phone: '555-555-0150', email: 'w@example.com', address: '77 Elm', city: 'Springfield', state: 'il', zip: '62704', system_type: 'heat_pump', unit_location: 'attic', unit_age: '14', label_photo: url, space_photo: '/uploads/not-valid' };
  assert.equal((await call('POST', '/public/request', form)).status, 200);
  assert.equal((await call('POST', '/public/request', { ...form, phone: 'abc' })).status, 400);
  const jobs = (await call('GET', '/api/jobs?q=Elm')).json;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].stage, 'new_request');
  assert.equal(jobs[0].source, 'web form');
  const detail = (await call('GET', `/api/jobs/${jobs[0].id}`)).json;
  assert.equal(detail.job.label_photo, url);
  assert.equal(detail.job.space_photo, null); // invalid upload path ignored
  assert.equal(detail.property.state, 'IL');
  // missing label photo => needs_info
  await call('POST', '/public/request', { ...form, name: 'No Photo', address: '9 Pine', label_photo: undefined });
  assert.equal((await call('GET', '/api/jobs?q=Pine')).json[0].stage, 'needs_info');
});

test('calendar feed needs its token and range filter works', async () => {
  const { call } = S;
  assert.equal((await call('GET', '/calendar.ics?token=wrong')).status, 404);
  await call('POST', '/api/events', { kind: 'other', title: 'Supplier call', start: '2027-03-05T09:00' });
  const ics = await call('GET', '/calendar.ics?token=cal');
  assert.equal(ics.status, 200);
  assert.match(ics.text, /SUMMARY:Supplier call/);
  const inRange = (await call('GET', '/api/events?from=2027-03-01&to=2027-04-01')).json;
  const outRange = (await call('GET', '/api/events?from=2027-05-01&to=2027-06-01')).json;
  assert.equal(inRange.length, 1);
  assert.equal(outRange.length, 0);
});

test('inbound email webhook matches contact by address and needs the secret', async () => {
  const { call } = S;
  const acct = (await call('POST', '/api/accounts', { name: 'Mail Co' })).json;
  const c = (await call('POST', '/api/contacts', { account_id: acct.id, name: 'Mia Mail', email: 'mia@example.com' })).json;
  assert.equal((await call('POST', '/webhooks/email?secret=wrong', { from: 'mia@example.com', text: 'hi' })).status, 403);
  assert.equal((await call('POST', '/webhooks/email?secret=es', { from: 'Mia <MIA@example.com>', to: 'quotes@co.com', subject: 'Re: quote', text: 'Looks good' })).status, 200);
  const thread = (await call('GET', `/api/contacts/${c.id}/messages`)).json;
  assert.equal(thread.length, 1);
  assert.equal(thread[0].direction, 'in');
});
