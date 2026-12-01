import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { runScheduled, templateVars } from '../server/services.js';
import { PAGES, FAQ } from '../server/seo.js';

let S;
test.before(async () => {
  S = await startServer({ PUBLIC_URL: 'https://swapped.example' });
  await S.login();
  await S.call('PUT', '/api/settings', { company_name: 'Swapped', site_phone: '(555) 010-2030', site_email: 'hello@swapped.example', site_area: 'the Springfield metro' });
});
test.after(() => S.close());

const get = async (p) => { const r = await fetch(S.base + p); return { status: r.status, text: await r.text(), headers: r.headers }; };
const indexable = PAGES.filter((p) => !p.noindex);

test('SEO: every page has a sound title, description, canonical, one H1, social tags and valid structured data', async () => {
  for (const page of PAGES) {
    const { status, text } = await get(page.path);
    assert.equal(status, 200, page.path);
    const title = text.match(/<title>(.*?)<\/title>/)[1];
    assert.ok(title.length <= 65, `${page.path} title too long (${title.length}): ${title}`);
    assert.ok(title.endsWith('| Swapped'), page.path);
    const desc = text.match(/<meta name="description" content="(.*?)">/)[1];
    assert.ok(desc.length >= 60 && desc.length <= 165, `${page.path} description length ${desc.length}`);
    assert.equal((text.match(/<h1[\s>]/g) || []).length, 1, `${page.path} must have exactly one h1`);
    const expectCanon = 'https://swapped.example' + (page.path === '/' ? '/' : page.path);
    assert.ok(text.includes(`<link rel="canonical" href="${expectCanon}">`), page.path);
    assert.ok(text.includes('property="og:title"') && text.includes('property="og:image"') && text.includes('twitter:card'), page.path);
    assert.ok(text.includes(page.noindex ? 'noindex' : 'index,follow'), page.path);
    assert.ok(!/\{\{\w+\}\}/.test(text), `${page.path} has an unreplaced placeholder`);
    for (const m of text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) JSON.parse(m[1]); // must be valid JSON
  }
});

test('SEO: structured data matches the visible page (FAQ, breadcrumbs, business)', async () => {
  const ld = (text) => [...text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]));
  const faq = await get('/faq');
  const faqLd = ld(faq.text).find((o) => o['@type'] === 'FAQPage');
  const total = FAQ.flatMap((g) => g.items).length;
  assert.equal(faqLd.mainEntity.length, total);
  assert.equal((faq.text.match(/<details>/g) || []).length, total, 'visible FAQ items equal structured-data items');
  const biz = ld((await get('/')).text).find((o) => o['@type'] === 'HVACBusiness');
  assert.equal(biz.telephone, '(555) 010-2030');
  assert.equal(biz.areaServed, 'the Springfield metro');
  const crumb = ld((await get('/property-managers')).text).find((o) => o['@type'] === 'BreadcrumbList');
  assert.deepEqual(crumb.itemListElement.map((i) => i.name), ['Home', 'Who it\'s for', 'Property managers']);
  assert.equal(ld((await get('/thanks')).text).length, 0, 'noindex pages carry no structured data');
});

test('SEO: sitemap and robots', async () => {
  const sm = await get('/sitemap.xml');
  assert.match(sm.headers.get('content-type'), /xml/);
  for (const p of indexable) assert.ok(sm.text.includes(`<loc>https://swapped.example${p.path === '/' ? '/' : p.path}</loc>`), p.path);
  assert.ok(!sm.text.includes('/thanks'));
  const robots = (await get('/robots.txt')).text;
  assert.ok(robots.includes('Sitemap: https://swapped.example/sitemap.xml') && robots.includes('Disallow: /p/') && robots.includes('Disallow: /app'));
  assert.equal((await get('/og.png')).status, 200);
  assert.equal((await get('/favicon.svg')).status, 200);
});

test('site: every internal link and in-page anchor resolves', async () => {
  const seen = new Set();
  for (const page of PAGES) {
    const { text } = await get(page.path);
    for (const m of text.matchAll(/href="([^"]+)"/g)) {
      let h = m[1];
      if (/^(https?:|mailto:|tel:|#)/.test(h)) continue;
      h = h.split('#')[0].split('?')[0];
      if (!h || seen.has(h)) continue;
      seen.add(h);
      assert.equal((await get(h)).status, 200, `${page.path} links to ${h}`);
    }
  }
  for (const p of indexable) if (p.path !== '/') assert.ok(seen.has(p.path), `orphan page: nothing links to ${p.path}`);
});

test('copy guard: no claim the business cannot back up appears on the site or in message templates', async () => {
  // "guaranteed price" is the owner's own wording for the fixed price; any other guarantee (money-back, lifetime, etc.) is still banned.
  const banned = /\b(free|no charge|nothing to pay|guarantee[ds]?(?! (replacement )?price)|insured|5-star|award|best price|lowest price|#1|24\/7|certified|in minutes|\d+,?\d*\+? (happy|projects|reviews))\b/i;
  for (const page of PAGES.filter((p) => !['/privacy', '/terms'].includes(p.path))) {
    const text = (await get(page.path)).text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '');
    const hit = text.match(banned);
    assert.ok(!hit, `${page.path} contains "${hit?.[0]}"`);
  }
  for (const t of (await S.call('GET', '/api/templates')).json) assert.ok(!banned.test(t.body), `template ${t.name}`);
  assert.ok(!/remi/i.test((await get('/')).text), 'no competitor names');
});

test('message templates only use placeholders the system can fill', async () => {
  const { app } = S;
  const acct = (await S.call('POST', '/api/accounts', { name: 'Vars Co' })).json;
  const c = (await S.call('POST', '/api/contacts', { account_id: acct.id, name: 'Val Vars', phone: '5555550111' })).json;
  const p = (await S.call('POST', '/api/properties', { account_id: acct.id, address: '1 Vars St', area_id: 1 })).json;
  const job = (await S.call('POST', '/api/jobs', { account_id: acct.id, contact_id: c.id, property_id: p.id })).json;
  const known = new Set(Object.keys(templateVars(app, { jobId: job.id })));
  for (const t of (await S.call('GET', '/api/templates')).json) {
    for (const m of `${t.subject || ''} ${t.body}`.matchAll(/\{\{(\w+)\}\}/g)) assert.ok(known.has(m[1]), `${t.name} uses unknown {{${m[1]}}}`);
  }
  // first text in a conversation carries opt-out language
  const first = (await S.call('GET', '/api/templates')).json.find((t) => t.name === 'request_received:sms');
  assert.match(first.body, /STOP to opt out/);
  // review line falls back gracefully, and uses the review link when set
  assert.match(templateVars(app, { jobId: job.id }).review_line, /tell us how we did/);
  await S.call('PUT', '/api/settings', { review_link: 'https://g.page/r/example' });
  assert.match(templateVars(app, { jobId: job.id }).review_line, /https:\/\/g\.page\/r\/example/);
});

test('journey: a website request is acknowledged instantly by text and email, with the project link', async () => {
  const { app } = S;
  const before = app.db.prepare("SELECT COUNT(*) n FROM messages").get().n;
  const r = await S.call('POST', '/public/request', { name: 'Quick Quinn', phone: '555-555-0166', email: 'q@example.com', address: '3 Fast Ln', zip: '62704', consent: 'yes' });
  assert.equal(r.status, 200);
  const rows = () => app.db.prepare("SELECT * FROM messages WHERE direction='out' AND to_addr IN ('+15555550166','q@example.com') ORDER BY id").all();
  const ok = async () => { for (let i = 0; i < 60; i++) { if (rows().length >= 2) return true; await new Promise((x) => setTimeout(x, 25)); } return false; };
  assert.ok(await ok(), 'sms + email acknowledgement sent');
  const [sms, email] = rows();
  assert.match(sms.body, /Reply STOP to opt out/);
  assert.match(sms.body, /\/p\//);
  assert.match(email.subject, /We have your request for 3 Fast Ln/);
  assert.ok(app.db.prepare("SELECT COUNT(*) n FROM messages").get().n >= before + 2);
});

test('portal: next-step guidance changes with the stage; customer can add photos themselves', async () => {
  const { app } = S;
  await S.call('POST', '/public/request', { name: 'No Photos Pat', phone: '555-555-0177', address: '4 Blank Rd', zip: '62704', consent: 'yes' });
  const job = (await S.call('GET', '/api/jobs?q=Blank')).json[0];
  assert.equal(job.stage, 'needs_info');
  const tok = (await S.call('GET', `/api/jobs/${job.id}`)).json.portal.link.split('/p/')[1];
  let page = (await get(`/p/${tok}`)).text;
  assert.ok(page.includes('What happens next') && page.includes('Add your photos') && page.includes('data-photo="label"') && page.includes('the way to it'));
  const up = (kind, type = 'image/jpeg') => fetch(`${S.base}/p/${tok}/photo?kind=${kind}`, { method: 'POST', headers: { 'Content-Type': type }, body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  assert.equal((await up('bogus')).status, 400);
  assert.equal((await up('label', 'text/html')).status, 415);
  assert.equal((await up('label')).status, 200);
  let d = (await S.call('GET', `/api/jobs/${job.id}`)).json;
  assert.match(d.job.label_photo, /^\/uploads\/[a-f0-9]{24}\.jpg$/);
  assert.ok(d.tasks.some((t) => /new label photo/.test(t.title)));
  const thread = (await S.call('GET', '/api/threads')).json.find((t) => t.contact_id === d.contact.id);
  assert.ok(thread.unread >= 1, 'staff see it as unread');
  page = (await get(`/p/${tok}`)).text;
  assert.ok(page.includes('✓ Unit and label photo added') && page.includes('data-photo="space"') && page.includes('data-photo="path"'));
  assert.equal((await up('space')).status, 200);
  assert.ok((await get(`/p/${tok}`)).text.includes('Add your photos'), 'card stays until the way-to-the-unit photos are in');
  assert.equal((await up('path')).status, 200);
  assert.equal((await up('path')).status, 200);
  d = (await S.call('GET', `/api/jobs/${job.id}`)).json;
  assert.equal(d.job.path_photo.split(' ').length, 2, 'route photos accumulate');
  assert.ok(!(await get(`/p/${tok}`)).text.includes('Add your photos'));
  assert.equal((await fetch(`${S.base}/p/short/photo?kind=label`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: Buffer.from([1]) })).status, 404);
  void app;
});

test('journey: day-before install reminder sends once, and quiet hours hold messages until morning', async () => {
  const { app, call } = S;
  const rules = (await call('GET', '/api/automations')).json;
  await call('PATCH', `/api/automations/${rules.find((r) => r.trigger === 'install_tomorrow').id}`, { enabled: 1 });
  const acct = (await call('POST', '/api/accounts', { name: 'Remind Rae' })).json;
  const c = (await call('POST', '/api/contacts', { account_id: acct.id, name: 'Rae Remind', phone: '5555550188' })).json;
  const p = (await call('POST', '/api/properties', { account_id: acct.id, address: '8 Soon St', area_id: 1 })).json;
  const job = (await call('POST', '/api/jobs', { account_id: acct.id, contact_id: c.id, property_id: p.id })).json;
  const noon = new Date(); noon.setDate(noon.getDate() + 1); noon.setHours(9, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  const start = `${noon.getFullYear()}-${pad(noon.getMonth() + 1)}-${pad(noon.getDate())}T09:00`;
  await call('POST', '/api/events', { job_id: job.id, kind: 'install', title: 'Install', start });
  const night = new Date(); night.setHours(23, 0, 0, 0);
  assert.equal(runScheduled(app, { quiet: true, now: night }), 0, 'nothing sent at 11pm');
  assert.equal(app.db.prepare('SELECT reminder_sent FROM events WHERE job_id=?').get(job.id).reminder_sent, 0, 'and not marked as sent');
  const day = new Date(); day.setHours(10, 0, 0, 0);
  assert.equal(runScheduled(app, { quiet: true, now: day }), 1);
  const sent = async () => { for (let i = 0; i < 60; i++) { const n = app.db.prepare("SELECT COUNT(*) n FROM messages WHERE job_id=? AND body LIKE '%is tomorrow%'").get(job.id).n; if (n) return n; await new Promise((x) => setTimeout(x, 25)); } return 0; };
  assert.equal(await sent(), 1);
  assert.equal(runScheduled(app, { quiet: true, now: day }), 0, 'only once');
});

test('journey visual: four ordered steps, accessible, on the home and how-it-works pages', async () => {
  for (const path of ['/', '/how-it-works']) {
    const { text } = await get(path);
    assert.equal((text.match(/<ol class="jsteps">/g) || []).length, 1, path);
    const steps = [...text.match(/<ol class="jsteps">([\s\S]*?)<\/ol>/)[1].matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
    assert.deepEqual(steps, ['You need a system replaced', 'Send a picture of the unit', 'Confirm the size and where it sits', 'We send your remote price'], path);
    const svgs = text.match(/<svg class="jicon"[^>]*>/g) || [];
    assert.equal(svgs.length, 4);
    assert.ok(svgs.every((s) => s.includes('aria-hidden="true"')), 'decorative icons are hidden from screen readers');
    assert.ok(text.includes('aria-labelledby="journey-h"') && text.includes('id="journey-h"'));
    assert.match(text, /remote, guaranteed replacement price/);
    assert.ok(text.includes('the whole way to the unit'));
  }
});

test('website form: several photos of the way to the unit are stored; bad ones are dropped; capped at six', async () => {
  const up = async () => (await (await fetch(S.base + '/public/upload', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) })).json()).url;
  const urls = [await up(), await up(), await up()];
  const r = await S.call('POST', '/public/request', { name: 'Route Rita', phone: '555-555-0133', address: '9 Path Way', zip: '62704', consent: 'yes', label_photo: urls[0], space_photo: urls[1], path_photos: [urls[0], '/uploads/evil', urls[2], urls[1], urls[0], urls[1], urls[2], urls[0]] });
  assert.equal(r.status, 200);
  const job = (await S.call('GET', '/api/jobs?q=Path%20Way')).json[0];
  const d = (await S.call('GET', `/api/jobs/${job.id}`)).json;
  const stored = d.job.path_photo.split(' ');
  assert.ok(stored.length <= 6 && stored.every((u) => /^\/uploads\/[a-f0-9]{24}\.jpg$/.test(u)), 'only valid upload paths, max six');
  assert.ok(!d.job.path_photo.includes('evil'));
  assert.equal(d.job.stage, 'needs_info'); // no system type given
});

