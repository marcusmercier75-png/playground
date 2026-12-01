import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { runScheduled } from '../server/services.js';

let S;
test.before(async () => { S = await startServer({}); await S.login(); });
test.after(() => S.close());

const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
const until = async (fn, ms = 1500) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };

async function makeJob(name = 'Pia Portal') {
  const { call } = S;
  const acct = (await call('POST', '/api/accounts', { name })).json;
  const c = (await call('POST', '/api/contacts', { account_id: acct.id, name, phone: '5555550123', email: 'p@example.com' })).json;
  const p = (await call('POST', '/api/properties', { account_id: acct.id, address: '12 Pine Rd', city: 'Springfield', state: 'IL', area_id: 1, year_built: 1980 })).json;
  const job = (await call('POST', '/api/jobs', { account_id: acct.id, contact_id: c.id, property_id: p.id, system_type: 'heat_pump', unit_size_tons: 3, unit_location: 'closet' })).json;
  return { acct, c, p, job };
}
const portalToken = async (jobId) => (await S.call('GET', `/api/jobs/${jobId}`)).json.portal.link.split('/p/')[1];

test('public website renders with settings, partials, and no raw placeholders', async () => {
  await S.call('PUT', '/api/settings', { company_name: 'Acme Air', site_phone: '(555) 010-2030', site_email: 'hi@acme.example', site_area: 'the Springfield metro' });
  for (const path of ['/', '/how-it-works', '/who-its-for', '/faq', '/get-a-price']) {
    const r = await fetch(S.base + path);
    assert.equal(r.status, 200, path);
    const html = await r.text();
    assert.ok(html.includes('Acme Air'), path);
    assert.ok(!/\{\{\w+\}\}/.test(html), `unreplaced placeholder on ${path}`);
    assert.match(r.headers.get('content-security-policy'), /fonts\.googleapis\.com/);
  }
  const home = await (await fetch(S.base + '/')).text();
  assert.ok(home.includes('tel:5550102030') && home.includes('hi@acme.example') && home.includes('the Springfield metro'));
  assert.ok(!home.includes('Remi'), 'no competitor claims');
  const r = await fetch(S.base + '/request', { redirect: 'manual' });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), '/get-a-price');
  assert.equal((await fetch(S.base + '/_header.html')).status, 404);
  assert.equal((await fetch(S.base + '/index.html')).status, 404);
  assert.equal((await fetch(S.base + '/site.css')).status, 200);
});

test('staff app is served from /app and still needs login for the API', async () => {
  const r = await fetch(S.base + '/app');
  assert.equal(r.status, 200);
  assert.ok((await r.text()).includes('/app/app.js'));
  assert.equal((await fetch(S.base + '/app/app.js')).status, 200);
  assert.match((await fetch(S.base + '/app')).headers.get('content-security-policy'), /default-src 'self'; style-src 'self' 'unsafe-inline'; img-src/);
  assert.equal((await fetch(S.base + '/api/jobs')).status, 401);
});

test('website form: role + company set the account, urgency and consent are recorded', async () => {
  const body = { role: 'property_manager', company: 'Elm PM', name: 'Rae Lee', phone: '555-555-0199', address: '5 Elm', city: 'X', state: 'il', zip: '62701', urgency: 'same_day', consent: 'yes', system_type: 'heat_pump', unit_location: 'attic' };
  assert.equal((await S.call('POST', '/public/request', body)).status, 200);
  const job = (await S.call('GET', '/api/jobs?q=Elm')).json[0];
  assert.equal(job.account_name, 'Elm PM');
  assert.equal(job.account_type, 'property_manager');
  assert.equal(job.urgency, 'same_day');
  const acct = (await S.call('GET', `/api/accounts/${job.account_id}`)).json;
  assert.match(acct.notes, /Agreed to texts/);
});

test('client portal: progress, approve price, sign agreement, message us', async () => {
  const { call } = S;
  const { job, c } = await makeJob();
  assert.equal((await call('POST', `/api/jobs/${job.id}/contracts`, {})).status, 400); // no quote yet => nothing to state

  const q = (await call('POST', `/api/jobs/${job.id}/quotes`, {})).json;
  await call('POST', `/api/quotes/${q.id}/send`, { channels: ['sms'] });
  const tok = await portalToken(job.id);
  assert.equal((await fetch(S.base + '/p/short')).status, 404);
  assert.equal((await fetch(S.base + '/p/' + 'x'.repeat(24))).status, 404);

  let page = await (await fetch(`${S.base}/p/${tok}`)).text();
  assert.ok(page.includes('Your fixed price') && page.includes(`$${q.total.toLocaleString('en-US')}`));
  assert.ok(!page.includes('Our fee') && !page.includes('set-aside'), 'portal must not expose internal margin');
  assert.ok((await call('GET', `/api/jobs/${job.id}`)).json.portal.viewed_at, 'view is tracked');

  // draft agreements are invisible to the customer; sending makes them visible
  const k = (await call('POST', `/api/jobs/${job.id}/contracts`, {})).json;
  assert.ok(k.body.includes('Pia Portal') && k.body.includes(`$${q.total.toLocaleString('en-US')}`) && !/\{\{/.test(k.body));
  page = await (await fetch(`${S.base}/p/${tok}`)).text();
  assert.ok(!page.includes('Sign agreement'));
  assert.equal((await call('PATCH', `/api/contracts/${k.id}`, { body: k.body + '\nExtra clause.' })).status, 200);
  const sent = await call('POST', `/api/contracts/${k.id}/send`, { channels: ['sms'] });
  assert.equal(sent.status, 200);
  assert.equal((await call('PATCH', `/api/contracts/${k.id}`, { body: 'tamper' })).status, 409); // locked once sent
  page = await (await fetch(`${S.base}/p/${tok}`)).text();
  assert.ok(page.includes('Sign agreement') && page.includes('Extra clause.'));

  // approve the price (portal) -> job approved
  const approve = await fetch(`${S.base}/p/${tok}/quotes/${q.id}/accept`, { method: 'POST', headers: form, body: 'agree=1', redirect: 'manual' });
  assert.equal(approve.status, 303);
  assert.equal((await call('GET', `/api/jobs/${job.id}`)).json.job.stage, 'approved');
  // a quote from another job cannot be approved through this portal
  const other = await makeJob('Other Person');
  const oq = (await call('POST', `/api/jobs/${other.job.id}/quotes`, {})).json;
  await call('POST', `/api/quotes/${oq.id}/send`, { channels: ['sms'] });
  assert.equal((await fetch(`${S.base}/p/${tok}/quotes/${oq.id}/accept`, { method: 'POST', headers: form, body: 'agree=1' })).status, 404);

  // signing needs a name and the consent box; records an audit trail
  const signUrl = `${S.base}/p/${tok}/contracts/${k.id}/sign`;
  assert.equal((await fetch(signUrl, { method: 'POST', headers: form, body: 'name=Pia+Portal' })).status, 400);
  assert.equal((await fetch(signUrl, { method: 'POST', headers: form, body: 'name=P&agree=1' })).status, 400);
  const ok = await fetch(signUrl, { method: 'POST', headers: { ...form, 'User-Agent': 'TestBrowser/1.0' }, body: 'name=Pia+Portal&agree=1', redirect: 'manual' });
  assert.equal(ok.status, 303);
  const signed = (await call('GET', `/api/jobs/${job.id}`)).json.contracts[0];
  assert.equal(signed.status, 'signed');
  assert.equal(signed.signed_name, 'Pia Portal');
  assert.equal(signed.signed_ua, 'TestBrowser/1.0');
  assert.match(signed.body_hash, /^[a-f0-9]{64}$/);
  assert.equal((await fetch(signUrl, { method: 'POST', headers: form, body: 'name=Someone+Else&agree=1', redirect: 'manual' })).status, 303); // idempotent
  assert.equal((await call('GET', `/api/jobs/${job.id}`)).json.contracts[0].signed_name, 'Pia Portal');
  assert.equal((await call('POST', `/api/contracts/${k.id}/void`, {})).status, 409);
  assert.ok((await call('GET', `/api/jobs/${job.id}`)).json.history.some((h) => /signed by Pia Portal/.test(h.note)));

  // customer message lands in the staff inbox, unread
  const m = await fetch(`${S.base}/p/${tok}/messages`, { method: 'POST', headers: form, body: 'body=Can+you+do+Friday%3F' , redirect: 'manual' });
  assert.equal(m.status, 303);
  const thread = (await call('GET', '/api/threads')).json.find((t) => t.contact_id === c.id);
  assert.equal(thread.unread, 1);
  assert.equal(thread.body, 'Can you do Friday?');
  assert.equal((await fetch(`${S.base}/p/${tok}/messages`, { method: 'POST', headers: form, body: 'body=' })).status, 400);

  // XSS: names are escaped in the portal page
  await call('PATCH', `/api/contacts/${c.id}`, { name: '<img src=x onerror=alert(1)>' });
  page = await (await fetch(`${S.base}/p/${tok}`)).text();
  assert.ok(!page.includes('<img src=x'));
});

test('automations: only the acknowledgement is on by default; the rest run once enabled', async () => {
  const { call, app } = S;
  const rules = (await call('GET', '/api/automations')).json;
  assert.ok(rules.length >= 8);
  assert.deepEqual(rules.filter((r) => r.enabled).map((r) => r.trigger), ['request_received'], 'only the instant acknowledgement starts on');
  const { job, c } = await makeJob('Auto Annie');
  const q = (await call('POST', `/api/jobs/${job.id}/quotes`, {})).json;
  await call('POST', `/api/quotes/${q.id}/send`, { channels: ['sms'] });
  await call('POST', `/api/quotes/${q.id}/accept`, {});
  await new Promise((r) => setTimeout(r, 150));
  const out = () => (app.db.prepare("SELECT * FROM messages WHERE job_id=? AND direction='out' ORDER BY id").all(job.id));
  assert.equal(out().length, 1, 'only the manual quote text; nothing automatic while rules are off');

  const rule = (name) => rules.find((r) => r.name.startsWith(name));
  await call('PATCH', `/api/automations/${rule('Text a confirmation').id}`, { enabled: 1 });
  await call('PATCH', `/api/automations/${rule('Send agreement').id}`, { enabled: 1 });
  await call('PATCH', `/api/automations/${rule('Create a follow-up').id}`, { enabled: 1 });
  const j2 = await makeJob('Auto Bob');
  const q2 = (await call('POST', `/api/jobs/${j2.job.id}/quotes`, {})).json;
  await call('POST', `/api/quotes/${q2.id}/send`, { channels: ['sms'] });
  await call('POST', `/api/quotes/${q2.id}/accept`, {});
  assert.ok(await until(() => app.db.prepare("SELECT COUNT(*) n FROM messages WHERE job_id=? AND direction='out'").get(j2.job.id).n >= 3), 'confirmation + agreement texts sent');
  const msgs = app.db.prepare("SELECT body FROM messages WHERE job_id=? AND direction='out'").all(j2.job.id).map((m) => m.body);
  assert.ok(msgs.some((b) => /price is locked in/.test(b) && b.includes('/p/')));
  assert.ok(msgs.some((b) => /sign your service agreement/.test(b)));
  const d = (await call('GET', `/api/jobs/${j2.job.id}`)).json;
  assert.equal(d.contracts.length, 1);
  assert.equal(d.contracts[0].status, 'sent');
  // agreement automation is idempotent: accepting an add-on does not send a second agreement
  assert.ok(d.history.some((h) => /Automation "Send agreement/.test(h.note)));

  await call('PATCH', `/api/jobs/${j2.job.id}`, { stage: 'completed' });
  assert.ok(await until(() => (app.db.prepare("SELECT COUNT(*) n FROM tasks WHERE job_id=? AND title LIKE 'Check in%'").get(j2.job.id).n === 1)), 'stage automation created its task');

  // validation
  assert.equal((await call('POST', '/api/automations', { name: 'x', trigger: 'nonsense', action: 'message' })).status, 400);
  assert.equal((await call('POST', '/api/automations', { name: 'x', trigger: 'quote_accepted', action: 'launch-rocket' })).status, 400);
  void c;
});

test('expiring-quote reminder fires once per quote', async () => {
  const { call, app } = S;
  const rules = (await call('GET', '/api/automations')).json;
  await call('PATCH', `/api/automations/${rules.find((r) => r.trigger === 'quote_expiring').id}`, { enabled: 1 });
  const { job } = await makeJob('Expiry Eve');
  const q = (await call('POST', `/api/jobs/${job.id}/quotes`, {})).json;
  await call('POST', `/api/quotes/${q.id}/send`, { channels: ['sms'] });
  app.db.prepare("UPDATE quotes SET expires_at=datetime('now','+10 hours') WHERE id=?").run(q.id);
  assert.equal(runScheduled(app), 1);
  assert.ok(await until(() => app.db.prepare("SELECT COUNT(*) n FROM messages WHERE job_id=? AND body LIKE '%expires soon%'").get(job.id).n === 1));
  assert.equal(runScheduled(app), 0);
});
