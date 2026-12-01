import { h, clear, GET, POST, PATCH, PUT, DEL, toast, guard, money, label, state, formModal, confirmBox, opts, table, pill } from './lib.js';

const pageState = { tab: 'rules' };

export async function renderPricing(root) {
  const settings = await GET('/api/settings');
  state.settings = settings;
  const body = h('div');
  const tabs = [['rules', 'House rules'], ['equipment', 'Equipment prices'], ['labor', 'Installer rates'], ['areas', 'Permit fees by area'], ['templates', 'Message templates'], ['contracts', 'Contract templates'], ['integrations', 'Integrations']];
  const bar = h('div', { class: 'tabs' }, tabs.map(([k, t]) => h('button', { class: pageState.tab === k ? 'on' : '', onclick: () => { pageState.tab = k; renderPricing(root); } }, t)));
  clear(root, h('div', { class: 'top' }, h('h1', {}, 'Price list & settings')),
    settings.sample_prices ? h('div', { class: 'notice' }, 'These prices are SAMPLE numbers so you can try the quote flow. Replace them with your real equipment costs, agreed installer rates and permit fees before quoting customers. ',
      h('button', { class: 'sm', onclick: guard(async () => { await PUT('/api/settings', { sample_prices: 0 }); renderPricing(root); }) }, 'I\'ve replaced them')) : null,
    bar, body);
  await ({ rules, equipment, labor, areas, templates, contracts, integrations }[pageState.tab])(body, settings, () => renderPricing(root));
}

function rules(el, s, reload) {
  const F = [
    ['company_name', 'Company name (shown to customers and in messages)', 'text'],
    ['site_phone', 'Website: phone number', 'tel'],
    ['site_email', 'Website: email address', 'email'],
    ['site_area', 'Website: area you serve (e.g. the Springfield metro)', 'text'],
    ['review_link', 'Link where happy customers can leave a review (used in the review request text)', 'url'],
    ['parts_bundle', 'Standard parts bundle ($) — pad, thermostat, connections', 'number'],
    ['set_aside_pct', 'Surprise set-aside (% of installer cost)', 'number'],
    ['older_home_year', 'Home counts as "older" if built in or before', 'number'],
    ['older_home_extra_pct', 'Extra set-aside for older homes (% points)', 'number'],
    ['hard_access_extra_pct', 'Extra set-aside for hard access (% points)', 'number'],
    ['fee_pct', 'Our fee (% of installer cost + set-aside)', 'number'],
    ['fee_min', 'Minimum fee ($)', 'number'],
    ['crane_fee', 'Crane fee added to roof jobs ($)', 'number'],
    ['same_day_pct', 'Same-day surcharge (% of labor)', 'number'],
    ['peak_pct', 'Peak-season surcharge (% of labor)', 'number'],
    ['quote_valid_days', 'Quotes expire after (days)', 'number'],
    ['invoice_due_days', 'Invoices due after (days)', 'number'],
  ];
  const form = h('form', { class: 'grid', onsubmit: guard(async (e) => {
    e.preventDefault();
    const data = {}; F.forEach(([k]) => (data[k] = form.elements[k].value));
    await PUT('/api/settings', data); toast('Saved'); reload();
  }) }, F.map(([k, t, type]) => h('label', { class: 'f' }, t, h('input', { name: k, type, step: 'any', value: s[k] ?? '' }))),
  h('div', { class: 'full' }, h('p', { class: 'muted' }, 'The surprise set-aside is the number to watch: too low and we absorb the surprises, too high and we lose quotes on price. The dashboard compares quoted vs. actual on finished jobs.')),
  h('div', { class: 'actions full' }, h('button', { class: 'primary', type: 'submit' }, 'Save rules')));
  el.append(h('div', { class: 'panel', style: { maxWidth: '820px' } }, form));
}

async function equipment(el, s, reload) {
  const rows = await GET('/api/price_equipment');
  const types = Object.entries(state.meta.system_types);
  const form = (r) => formModal({ title: r ? 'Edit equipment price' : 'Add equipment price', initial: r || { efficiency: 'standard' },
    fields: [{ name: 'system_type', label: 'System type', type: 'select', options: types }, { name: 'efficiency', label: 'Efficiency tier', type: 'select', options: ['standard', 'high', 'premium'].map((x) => [x, label(x)]) },
      { name: 'tons', label: 'Size (tons)', type: 'number', step: '0.5', required: true }, { name: 'price', label: 'Price ($)', type: 'number', step: '1', required: true }],
    onSubmit: async (v) => { r ? await PATCH(`/api/price_equipment/${r.id}`, v) : await POST('/api/price_equipment', v); toast('Saved'); reload(); },
    extra: r ? h('div', { class: 'full' }, h('button', { type: 'button', class: 'sm danger', onclick: () => confirmBox('Delete this price?', 'Quotes for this size/type will be blocked until you add another.', async () => { await DEL(`/api/price_equipment/${r.id}`); document.querySelector('.overlay')?.remove(); reload(); }, 'Delete', true) }, 'Delete')) : null });
  el.append(h('div', { class: 'panel' }, h('div', { class: 'row' }, h('p', { class: 'muted', style: { margin: 0 } }, 'What each standard replacement unit costs, by type, size and efficiency. Click a row to edit.'), h('span', { class: 'right' }), h('button', { class: 'primary sm', onclick: () => form(null) }, '+ Add price')),
    table([{ h: 'System', f: (r) => state.meta.system_types[r.system_type] || r.system_type }, { h: 'Tier', f: (r) => label(r.efficiency) }, { h: 'Tons', num: true, f: (r) => r.tons }, { h: 'Price', num: true, f: (r) => money(r.price) }], rows, { onRow: form })));
}

async function labor(el, s, reload) {
  const rows = await GET('/api/price_labor');
  const types = Object.entries(state.meta.system_types);
  const form = (r) => formModal({ title: r ? 'Edit installer rate' : 'Add installer rate', initial: r || { access_level: 'medium' },
    fields: [{ name: 'system_type', label: 'System type', type: 'select', options: types }, { name: 'access_level', label: 'Access', type: 'select', options: ['easy', 'medium', 'hard'].map((x) => [x, label(x)]) }, { name: 'price', label: 'Fixed labor price ($)', type: 'number', required: true, full: true }],
    onSubmit: async (v) => { r ? await PATCH(`/api/price_labor/${r.id}`, v) : await POST('/api/price_labor', v); toast('Saved'); reload(); } });
  el.append(h('div', { class: 'panel' }, h('div', { class: 'row' }, h('p', { class: 'muted', style: { margin: 0 } }, 'A fixed labor price agreed with installers in advance, for each job type and access level.'), h('span', { class: 'right' }), h('button', { class: 'primary sm', onclick: () => form(null) }, '+ Add rate')),
    table([{ h: 'System', f: (r) => state.meta.system_types[r.system_type] || r.system_type }, { h: 'Access', f: (r) => label(r.access_level) }, { h: 'Labor', num: true, f: (r) => money(r.price) }], rows, { onRow: form })));
}

async function areas(el, s, reload) {
  const rows = await GET('/api/areas');
  const form = (r) => formModal({ title: r ? 'Edit area' : 'Add service area', initial: r || {},
    fields: [{ name: 'name', label: 'Area (city / county)', required: true, full: true }, { name: 'permit_haul', label: 'Permit + haul-away ($)', type: 'number', required: true, full: true }],
    onSubmit: async (v) => { r ? await PATCH(`/api/areas/${r.id}`, v) : await POST('/api/areas', v); toast('Saved'); reload(); } });
  el.append(h('div', { class: 'panel' }, h('div', { class: 'row' }, h('p', { class: 'muted', style: { margin: 0 } }, 'Local permit and haul-away costs. Each property is assigned to an area.'), h('span', { class: 'right' }), h('button', { class: 'primary sm', onclick: () => form(null) }, '+ Add area')),
    table([{ h: 'Area', f: (r) => r.name }, { h: 'Permit + haul-away', num: true, f: (r) => money(r.permit_haul) }], rows, { onRow: form })));
}

async function templates(el, s, reload) {
  const rows = await GET('/api/templates');
  const form = (r) => formModal({ title: r ? 'Edit template' : 'Add template', wide: true, initial: r || { channel: 'sms' },
    fields: [{ name: 'name', label: 'Name', required: true, hint: 'Format name:channel. quote_sent, invoice_sent, install_confirm are used automatically.' }, { name: 'channel', label: 'Channel', type: 'select', options: [['sms', 'Text'], ['email', 'Email']] },
      { name: 'subject', label: 'Subject (email only)', full: true }, { name: 'body', label: 'Body', type: 'textarea', rows: 8, required: true, full: true,
        hint: 'Placeholders: {{first_name}} {{company}} {{address}} {{quote_total}} {{quote_link}} {{valid_days}} {{invoice_number}} {{invoice_total}} {{invoice_link}} {{install_date}} {{request_link}}' }],
    onSubmit: async (v) => { r ? await PATCH(`/api/templates/${r.id}`, v) : await POST('/api/templates', v); toast('Saved'); reload(); },
    extra: r ? h('div', { class: 'full' }, h('button', { type: 'button', class: 'sm danger', onclick: () => confirmBox('Delete template?', r.name, async () => { await DEL(`/api/templates/${r.id}`); document.querySelector('.overlay')?.remove(); reload(); }, 'Delete', true) }, 'Delete')) : null });
  el.append(h('div', { class: 'panel' }, h('div', { class: 'row' }, h('span', { class: 'right' }), h('button', { class: 'primary sm', onclick: () => form(null) }, '+ Add template')),
    table([{ h: 'Name', f: (r) => h('b', {}, r.name) }, { h: 'Channel', f: (r) => pill(r.channel) }, { h: 'Preview', f: (r) => h('small', {}, r.body.slice(0, 90)) }], rows, { onRow: form })));
}

function integrations(el) {
  const i = state.meta.integrations;
  const row = (name, on, onText, offText) => h('li', {}, pill(on ? 'Live' : 'Not connected', on ? 'ok' : 'warn'), h('b', {}, name), h('span', { class: 'muted' }, on ? onText : offText));
  el.append(h('div', { class: 'panel', style: { maxWidth: '820px' } }, h('h2', {}, 'Connections'),
    h('ul', { class: 'plain' },
      row('Texting (Twilio)', i.sms, 'Texts send for real; replies and STOP are handled via webhook.', 'Texts are logged as dry-run. Set TWILIO_* in .env.'),
      row('Calls (Twilio)', i.calls, 'Click-to-call rings your phone, then connects the customer.', 'Click-to-call is logged only. Needs TWILIO_* and STAFF_PHONE.'),
      row('Email (Resend)', i.email, 'Emails send for real.', 'Emails are logged as dry-run. Set RESEND_API_KEY and EMAIL_FROM.'),
      row('Card payments (Stripe)', i.stripe && i.stripe_webhook, 'Customers can pay invoices by card; payments post automatically.', 'Record payments manually. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.'),
      row('Staff login', i.login, 'Password protected.', 'OPEN — anyone who can reach this server can use it. Set APP_PASSWORD.')),
    h('h3', {}, 'Webhook addresses to paste into each provider'),
    h('ul', { class: 'plain' }, [['Twilio SMS', '/webhooks/twilio/sms'], ['Twilio voice', '/webhooks/twilio/voice'], ['Stripe', '/webhooks/stripe'], ['Inbound email', '/webhooks/email?secret=<INBOUND_EMAIL_SECRET>'], ['Customer request form', '/request']].map(([t, p]) => h('li', {}, h('b', {}, t), h('code', {}, state.meta.public_url + p)))),
    h('p', { class: 'muted' }, 'Webhooks need a public https address. Set PUBLIC_URL in .env to match.')));
}

async function contracts(el, s, reload) {
  const rows = await GET('/api/contract_templates');
  const form = (r) => formModal({ title: r ? 'Edit contract template' : 'Add contract template', wide: true, initial: r || {},
    fields: [{ name: 'name', label: 'Name', required: true, full: true },
      { name: 'body', label: 'Agreement text', type: 'textarea', rows: 22, required: true, full: true,
        hint: 'Placeholders: {{company}} {{client_name}} {{date}} {{address}} {{system}} {{total}} {{due_days}}. Fill in the [EDIT: …] sections.' }],
    onSubmit: async (v) => { r ? await PATCH(`/api/contract_templates/${r.id}`, v) : await POST('/api/contract_templates', v); toast('Saved'); reload(); },
    extra: r ? h('div', { class: 'full' }, h('button', { type: 'button', class: 'sm danger', onclick: () => confirmBox('Delete template?', r.name, async () => { await DEL(`/api/contract_templates/${r.id}`); document.querySelector('.overlay')?.remove(); reload(); }, 'Delete', true) }, 'Delete')) : null });
  el.append(h('div', { class: 'notice' }, 'The starter agreement mirrors your overview: like-for-like scope, what is and is not covered, add-ons need approval. Warranty, payment and cancellation terms are left as [EDIT] placeholders. Have an attorney review it for your state before real use.'),
    h('div', { class: 'panel' }, h('div', { class: 'row' }, h('span', { class: 'right' }), h('button', { class: 'primary sm', onclick: () => form(null) }, '+ Add template')),
      table([{ h: 'Name', f: (r) => h('b', {}, r.name) }, { h: 'Preview', f: (r) => h('small', {}, r.body.slice(0, 100)) }], rows, { onRow: form })));
}
