import { h, clear, GET, POST, PATCH, DEL, toast, guard, money, label, state, formModal, confirmBox, opts, table, pill, stagePill, sysName } from './lib.js';

const ACCOUNT_TYPES = [['property_manager', 'Property management company'], ['investor', 'Real estate investor'], ['agent', 'Real estate agent'], ['hvac_company', 'HVAC company'], ['homeowner', 'Homeowner / tenant / buyer']];

export function accountForm(initial, onSaved) {
  return formModal({
    title: initial?.id ? 'Edit account' : 'New account', initial: initial || { type: 'property_manager' },
    fields: [{ name: 'name', label: 'Name', required: true, full: true }, { name: 'type', label: 'Type', type: 'select', options: ACCOUNT_TYPES, full: true }, { name: 'notes', label: 'Notes', type: 'textarea', full: true }],
    onSubmit: async (v) => { const r = initial?.id ? await PATCH(`/api/accounts/${initial.id}`, v) : await POST('/api/accounts', v); toast('Saved'); onSaved(r); },
  });
}

export function contactForm(accountId, initial, onSaved) {
  return formModal({
    title: initial?.id ? 'Edit contact' : 'New contact', initial: initial || { preferred_channel: 'sms' },
    fields: [{ name: 'name', label: 'Name', required: true }, { name: 'role', label: 'Role' }, { name: 'phone', label: 'Mobile phone', type: 'tel', hint: 'Used for texts and calls' }, { name: 'email', label: 'Email', type: 'email' },
      { name: 'preferred_channel', label: 'Prefers', type: 'select', options: [['sms', 'Text'], ['email', 'Email']] }, { name: 'sms_opt_out', label: 'Opted out of texts', type: 'checkbox' }],
    onSubmit: async (v) => { const r = initial?.id ? await PATCH(`/api/contacts/${initial.id}`, v) : await POST('/api/contacts', { ...v, account_id: accountId }); toast('Saved'); onSaved(r); },
  });
}

export async function propertyForm(accountId, initial, onSaved) {
  const areas = await GET('/api/areas');
  return formModal({
    title: initial?.id ? 'Edit property' : 'New property', initial: initial || {},
    fields: [{ name: 'address', label: 'Address', required: true, full: true }, { name: 'city', label: 'City' }, { name: 'state', label: 'State' }, { name: 'zip', label: 'ZIP' },
      { name: 'year_built', label: 'Year built', type: 'number', hint: 'Older homes get a larger set-aside' },
      { name: 'area_id', label: 'Service area', type: 'select', options: opts(areas.map((a) => [a.id, a.name]), '— choose —'), hint: 'Sets the permit fee' }, { name: 'notes', label: 'Notes', type: 'textarea', full: true }],
    onSubmit: async (v) => { const r = initial?.id ? await PATCH(`/api/properties/${initial.id}`, v) : await POST('/api/properties', { ...v, account_id: accountId }); toast('Saved'); onSaved(r); },
  });
}

export async function newJobForm(accountId) {
  const [contacts, props] = await Promise.all([GET(`/api/contacts?account_id=${accountId}`), GET(`/api/properties?account_id=${accountId}`)]);
  formModal({
    title: 'New job', wide: true, initial: { urgency: 'scheduled', efficiency: 'standard' },
    fields: [{ name: 'contact_id', label: 'Contact', type: 'select', options: opts(contacts.map((c) => [c.id, c.name]), '— none —') }, { name: 'property_id', label: 'Property', type: 'select', options: opts(props.map((p) => [p.id, p.address]), '— choose —') },
      { name: 'system_type', label: 'System type', type: 'select', options: opts(Object.entries(state.meta.system_types), '— unknown —') }, { name: 'unit_size_tons', label: 'Size (tons)', type: 'number', step: '0.5' },
      { name: 'unit_age', label: 'Age (years)', type: 'number' }, { name: 'unit_location', label: 'Unit sits in', type: 'select', options: opts(['closet', 'garage', 'attic', 'crawlspace', 'roof', 'ground / pad'].map((x) => [x, label(x)]), '— unknown —') },
      { name: 'urgency', label: 'Timing', type: 'select', options: [['scheduled', 'Scheduled'], ['same_day', 'Same-day'], ['peak_season', 'Peak season']] }, { name: 'source', label: 'Source', placeholder: 'phone, referral, web form…' },
      { name: 'notes', label: 'Notes', type: 'textarea', full: true }],
    onSubmit: async (v) => { const j = await POST('/api/jobs', { ...v, account_id: accountId }); location.hash = `#/jobs/${j.id}`; },
  });
}

export async function renderAccounts(root) {
  const accounts = await GET('/api/accounts');
  const jobs = await GET('/api/jobs?open=1');
  const counts = {}; jobs.forEach((j) => (counts[j.account_id] = (counts[j.account_id] || 0) + 1));
  const search = h('input', { placeholder: 'Search accounts…', 'aria-label': 'Search accounts', style: { maxWidth: '260px' } });
  const list = h('div', { class: 'panel' });
  const draw = () => {
    const q = search.value.toLowerCase();
    clear(list, table([{ h: 'Account', f: (a) => h('b', {}, a.name) }, { h: 'Type', f: (a) => pill(label(a.type)) }, { h: 'Open jobs', num: true, f: (a) => counts[a.id] || 0 }],
      accounts.filter((a) => a.name.toLowerCase().includes(q)), { onRow: (a) => (location.hash = `#/accounts/${a.id}`), empty: 'No accounts yet — add your first customer.' }));
  };
  search.addEventListener('input', draw);
  clear(root, h('div', { class: 'top' }, h('h1', {}, 'Accounts'), search, h('span', { class: 'right' }), h('button', { class: 'primary', onclick: () => accountForm(null, (a) => (location.hash = `#/accounts/${a.id}`)) }, '+ New account')), list);
  draw();
}

export async function renderAccount(root, id) {
  const [account, contacts, props, jobs] = await Promise.all([GET(`/api/accounts/${id}`), GET(`/api/contacts?account_id=${id}`), GET(`/api/properties?account_id=${id}`), GET(`/api/jobs?account_id=${id}`)]);
  const reload = () => renderAccount(root, id);
  clear(root,
    h('div', { class: 'top' }, h('a', { href: '#/accounts' }, '← Accounts'), h('h1', {}, account.name), pill(label(account.type)), h('span', { class: 'right' }),
      h('button', { onclick: () => accountForm(account, reload) }, 'Edit'), h('button', { class: 'primary', onclick: () => newJobForm(id) }, '+ New job')),
    account.notes ? h('div', { class: 'notice info' }, account.notes) : null,
    h('div', { class: 'cols' },
      h('div', { class: 'panel' }, h('div', { class: 'row' }, h('h2', { style: { margin: 0 } }, 'Contacts'), h('span', { class: 'right' }), h('button', { class: 'sm', onclick: () => contactForm(id, null, reload) }, '+ Add')),
        table([{ h: 'Name', f: (c) => [h('b', {}, c.name), c.role ? h('small', {}, ' · ' + c.role) : null] }, { h: 'Phone', f: (c) => c.phone || '—' }, { h: 'Email', f: (c) => c.email || '—' },
          { h: '', f: (c) => c.sms_opt_out ? pill('no texts', 'warn') : '' }], contacts, { onRow: (c) => contactForm(id, c, reload), empty: 'No contacts yet.' })),
      h('div', { class: 'panel' }, h('div', { class: 'row' }, h('h2', { style: { margin: 0 } }, 'Properties'), h('span', { class: 'right' }), h('button', { class: 'sm', onclick: () => propertyForm(id, null, reload) }, '+ Add')),
        table([{ h: 'Address', f: (p) => [p.address, h('br'), h('small', {}, [p.city, p.state].filter(Boolean).join(', '))] }, { h: 'Built', f: (p) => p.year_built || '—' }, { h: 'Area', f: (p) => p.area_id ? '✓' : pill('none', 'warn') }],
          props, { onRow: (p) => propertyForm(id, p, reload), empty: 'No properties yet.' }))),
    h('div', { class: 'panel', style: { marginTop: '16px' } }, h('h2', {}, 'Jobs'),
      table([{ h: 'Job', f: (j) => h('b', {}, j.title) }, { h: 'Stage', f: (j) => stagePill(j.stage) }, { h: 'System', f: (j) => sysName(j.system_type) }, { h: 'Quote', num: true, f: (j) => j.quote_total ? money(j.quote_total) : '—' }],
        jobs, { onRow: (j) => (location.hash = `#/jobs/${j.id}`), empty: 'No jobs yet.' })));
}

export async function renderInstallers(root) {
  const list = await GET('/api/installers');
  const form = (i) => formModal({
    title: i ? 'Edit installer' : 'New installer', initial: i || { active: 1 },
    fields: [{ name: 'name', label: 'Contact name', required: true }, { name: 'company', label: 'Company' }, { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' },
      { name: 'license_no', label: 'License #', hint: 'Check licensing rules for your state before you start' }, { name: 'areas', label: 'Service areas', hint: 'e.g. Zone A, Zone B' }, { name: 'active', label: 'Active', type: 'checkbox' }, { name: 'notes', label: 'Notes', type: 'textarea', full: true }],
    onSubmit: async (v) => { i ? await PATCH(`/api/installers/${i.id}`, v) : await POST('/api/installers', v); toast('Saved'); renderInstallers(root); },
  });
  clear(root, h('div', { class: 'top' }, h('h1', {}, 'Installers'), h('span', { class: 'right' }), h('button', { class: 'primary', onclick: () => form(null) }, '+ New installer')),
    h('p', { class: 'muted' }, 'Line up more than one installer per market. Agree on fixed rates before you quote anyone.'),
    h('div', { class: 'panel' }, table([{ h: 'Installer', f: (i) => [h('b', {}, i.name), i.company ? h('small', {}, ' · ' + i.company) : null] }, { h: 'Phone', f: (i) => i.phone || '—' }, { h: 'License', f: (i) => i.license_no || pill('none on file', 'warn') },
      { h: 'Areas', f: (i) => i.areas || '—' }, { h: '', f: (i) => i.active ? '' : pill('inactive') }], list, { onRow: form, empty: 'No installers yet.' })));
}
