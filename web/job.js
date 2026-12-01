import {
  h, clear, GET, POST, PATCH, DEL, toast, guard, money, fdt, flocal, fdate, label, state, stagePill, pill, sysName, stageName,
  formModal, confirmBox, modal, opts, copy, table, toLocalInput, ago,
} from './lib.js';
import { conversation } from './comms.js';

const LOCATIONS = ['closet', 'garage', 'attic', 'crawlspace', 'roof', 'ground / pad'];
const sysOpts = () => Object.entries(state.meta.system_types);
const QSTATUS = { draft: '', sent: 'info', accepted: 'ok', expired: 'warn', declined: 'bad', void: 'bad' };
const tab = { name: 'overview' };

export async function renderJob(root, id) {
  const d = await GET(`/api/jobs/${id}`);
  const reload = () => renderJob(root, id);
  const { job, contact, property, account } = d;

  const stageSel = h('select', { class: 'sel', 'aria-label': 'Stage', onchange: guard(async (e) => {
    const stage = e.target.value;
    if (stage === 'lost') {
      e.target.value = job.stage;
      return formModal({ title: 'Mark job as lost', submit: 'Mark lost', fields: [{ name: 'lost_reason', label: 'Why was it lost?', type: 'select', full: true,
        options: opts(['Price too high', 'Went with another company', 'Customer unresponsive', 'Repaired instead', 'Other'].map((x) => [x, x])) }],
      onSubmit: async (v) => { await PATCH(`/api/jobs/${id}`, { stage: 'lost', lost_reason: v.lost_reason }); reload(); } });
    }
    await PATCH(`/api/jobs/${id}`, { stage }); toast('Stage updated'); reload();
  }) }, state.meta.stages.map(([k, v]) => h('option', { value: k, selected: k === job.stage }, v)));

  const head = h('div', { class: 'top' },
    h('a', { href: '#/pipeline' }, '← Pipeline'),
    h('h1', {}, job.title || `Job #${job.id}`), stagePill(job.stage), job.check_needed ? pill('Check needed', 'warn') : null,
    h('span', { class: 'right' }), stageSel,
    h('button', { onclick: () => editJob(d, reload) }, 'Edit job'));

  const tabs = [['overview', 'Overview'], ['quote', 'Quote'], ['portal', 'Portal & agreement'], ['messages', `Messages (${d.messages.length})`], ['billing', 'Billing'], ['schedule', 'Schedule & tasks']];
  const body = h('div');
  const tabBar = h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, t]) => h('button', { class: tab.name === k ? 'on' : '', role: 'tab', onclick: () => { tab.name = k; renderJob(root, id); } }, t)));
  clear(root, head, tabBar, body);
  const views = { overview, quote, portal, messages, billing, schedule };
  await views[tab.name](body, d, reload);
}

/* ---------- Overview ---------- */
function overview(el, d, reload) {
  const { job, contact, property, account } = d;
  const photo = (url, name) => url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, h('img', { src: url, alt: name })) : h('div', { class: 'muted' }, `No ${name} yet`);
  const upload = (field, text) => h('label', { class: 'btn sm' }, text, h('input', { type: 'file', accept: 'image/*,application/pdf', style: { display: 'none' }, onchange: guard(async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': f.type }, body: f });
    const j = await r.json(); if (!r.ok) throw new Error(j.error);
    await PATCH(`/api/jobs/${job.id}`, { [field]: j.url }); toast('Photo saved'); reload();
  }) }));
  const uploadRoute = () => h('label', { class: 'btn sm' }, 'Add route photo', h('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, onchange: guard(async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': f.type }, body: f });
    const j = await r.json(); if (!r.ok) throw new Error(j.error);
    await PATCH(`/api/jobs/${job.id}`, { path_photo: [...(job.path_photo ? job.path_photo.split(' ') : []), j.url].join(' ') }); toast('Photo saved'); reload();
  }) }));
  el.append(h('div', { class: 'cols2' },
    h('div', {},
      h('div', { class: 'panel' }, h('h2', {}, 'Old unit & access'),
        h('dl', { class: 'kv' },
          h('dt', {}, 'System type'), h('dd', {}, sysName(job.system_type)),
          h('dt', {}, 'Size'), h('dd', {}, job.unit_size_tons ? `${job.unit_size_tons} ton` : '—'),
          h('dt', {}, 'Age'), h('dd', {}, job.unit_age != null ? `${job.unit_age} years` : '—'),
          h('dt', {}, 'Efficiency tier'), h('dd', {}, label(job.efficiency)),
          h('dt', {}, 'Sits in'), h('dd', {}, job.unit_location ? label(job.unit_location) : '—'),
          h('dt', {}, 'Access difficulty'), h('dd', {}, label(job.access_level)),
          h('dt', {}, 'Timing'), h('dd', {}, label(job.urgency)),
          h('dt', {}, 'Source'), h('dd', {}, job.source || '—'),
          h('dt', {}, 'Notes'), h('dd', {}, job.notes || '—')),
        h('h3', {}, 'Photos'),
        h('div', { class: 'photos' }, photo(job.label_photo, 'unit and label photo'), photo(job.space_photo, 'location photo'), ...(job.path_photo ? job.path_photo.split(' ').map((u, i) => photo(u, `route photo ${i + 1}`)) : [photo(null, 'route photos')])),
        h('div', { class: 'row', style: { marginTop: '8px' } }, upload('label_photo', 'Upload unit photo'), upload('space_photo', 'Upload location photo'), uploadRoute()),
        !job.label_photo || !job.system_type || !job.unit_size_tons ? h('div', { class: 'notice', style: { marginTop: '10px' } }, 'Missing facts needed for a remote quote: ' + [!job.label_photo && 'label photo', !job.system_type && 'system type', !job.unit_size_tons && 'unit size'].filter(Boolean).join(', ') + '.') : (!job.path_photo ? h('div', { class: 'notice info', style: { marginTop: '10px' } }, 'No photos of the way to the unit yet. They help you set the access difficulty.') : null)),
      h('div', { class: 'panel', style: { marginTop: '16px' } }, h('h2', {}, 'History'),
        h('ul', { class: 'plain' }, d.history.map((x) => h('li', {}, h('small', { class: 'nowrap' }, fdt(x.at)), x.note || stageName(x.stage)))))),
    h('div', {},
      h('div', { class: 'panel' }, h('h2', {}, 'Customer'),
        h('dl', { class: 'kv' },
          h('dt', {}, 'Account'), h('dd', {}, h('a', { href: `#/accounts/${account.id}` }, account.name), ' ', pill(label(account.type))),
          h('dt', {}, 'Contact'), h('dd', {}, contact ? [contact.name, h('br'), h('small', {}, [contact.phone, contact.email].filter(Boolean).join(' · '))] : h('span', { class: 'muted' }, 'None — add one in Edit job')),
          h('dt', {}, 'Property'), h('dd', {}, property ? [property.address, h('br'), h('small', {}, [property.city, property.state, property.zip].filter(Boolean).join(', ') + (property.year_built ? ` · built ${property.year_built}` : '') + (property.area_name ? ` · ${property.area_name}` : ' · no service area'))] : '—'),
          h('dt', {}, 'Installer'), h('dd', {}, job.installer_name || '—'))),
      h('div', { class: 'panel', style: { marginTop: '16px' } }, h('h2', {}, 'Open tasks'), tasksList(d, reload, true)))));
}

async function editJob(d, reload) {
  const { job } = d;
  const [contacts, props, installers] = await Promise.all([GET(`/api/contacts?account_id=${job.account_id}`), GET(`/api/properties?account_id=${job.account_id}`), GET('/api/installers')]);
  formModal({
    title: 'Edit job', wide: true, initial: job,
    fields: [
      { name: 'title', label: 'Title', full: true },
      { name: 'contact_id', label: 'Contact', type: 'select', options: opts(contacts.map((c) => [c.id, c.name]), '— none —') },
      { name: 'property_id', label: 'Property', type: 'select', options: opts(props.map((p) => [p.id, p.address]), '— none —') },
      { name: 'system_type', label: 'System type', type: 'select', options: opts(sysOpts(), '— unknown —') },
      { name: 'unit_size_tons', label: 'Size (tons)', type: 'number', step: '0.5' },
      { name: 'unit_age', label: 'Age (years)', type: 'number' },
      { name: 'efficiency', label: 'Efficiency tier', type: 'select', options: ['standard', 'high', 'premium'].map((x) => [x, label(x)]) },
      { name: 'unit_location', label: 'Unit sits in', type: 'select', options: opts(LOCATIONS.map((x) => [x, label(x)]), '— unknown —') },
      { name: 'access_level', label: 'Access difficulty', type: 'select', options: ['easy', 'medium', 'hard'].map((x) => [x, label(x)]) },
      { name: 'urgency', label: 'Timing', type: 'select', options: [['scheduled', 'Scheduled'], ['same_day', 'Same-day'], ['peak_season', 'Peak season']] },
      { name: 'installer_id', label: 'Installer', type: 'select', options: opts(installers.filter((i) => i.active).map((i) => [i.id, i.name]), '— none —') },
      { name: 'check_needed', label: 'Short check needed (damaged ducts, electrical, access…)', type: 'checkbox' },
      { name: 'notes', label: 'Notes', type: 'textarea', full: true },
    ],
    onSubmit: async (v) => { await PATCH(`/api/jobs/${job.id}`, v); toast('Saved'); reload(); },
  });
}

/* ---------- Tasks (shared) ---------- */
function tasksList(d, reload, openOnly) {
  const rows = d.tasks.filter((t) => !openOnly || !t.done);
  return h('div', {},
    rows.length ? h('ul', { class: 'plain' }, rows.map((t) => h('li', {},
      h('input', { type: 'checkbox', checked: !!t.done, 'aria-label': 'Done', onchange: guard(async (e) => { await PATCH(`/api/tasks/${t.id}`, { done: e.target.checked }); reload(); }) }),
      h('span', { style: { textDecoration: t.done ? 'line-through' : '' } }, t.title), t.due ? h('small', { class: 'right' }, 'due ' + t.due) : null,
      h('button', { class: 'sm', 'aria-label': 'Delete task', onclick: guard(async () => { await DEL(`/api/tasks/${t.id}`); reload(); }) }, '✕')))) : h('div', { class: 'muted' }, 'No tasks.'),
    h('button', { class: 'sm', style: { marginTop: '8px' }, onclick: () => formModal({ title: 'Add task', fields: [{ name: 'title', label: 'Task', required: true, full: true }, { name: 'due', label: 'Due', type: 'date' }],
      onSubmit: async (v) => { await POST('/api/tasks', { ...v, job_id: d.job.id }); reload(); } }) }, '+ Add task'));
}

/* ---------- Quote ---------- */
async function quote(el, d, reload) {
  const { job } = d;
  const ctl = { efficiency: job.efficiency, access_level: job.access_level, urgency: job.urgency, manual: {} };
  const preview = h('div', { class: 'panel' });
  const MAN = [['equipment', 'Equipment'], ['labor', 'Installer labor'], ['permit', 'Permit & haul-away'], ['parts', 'Small parts'], ['surcharge', 'Timing surcharge'], ['set_aside', 'Surprise set-aside'], ['fee', 'Our fee']];

  async function refresh() {
    const inputs = { efficiency: ctl.efficiency, access_level: ctl.access_level, urgency: ctl.urgency };
    const [base, fin] = await Promise.all([POST(`/api/jobs/${job.id}/quote-preview`, { inputs }), POST(`/api/jobs/${job.id}/quote-preview`, { inputs, manual: ctl.manual })]);
    const sel = (key, options) => h('select', { class: 'sel', onchange: (e) => { ctl[key] = e.target.value; ctl.manual = {}; refresh(); } }, options.map(([v, t]) => h('option', { value: v, selected: v === ctl[key] }, t)));
    clear(preview,
      h('h2', {}, 'Build a fixed-price quote'),
      h('p', { class: 'muted' }, 'Equipment + installer labor + permit/haul-away + parts + surprise set-aside + our fee. Looked up from the price list — nothing is guessed.'),
      h('div', { class: 'row' }, h('label', {}, 'Efficiency ', sel('efficiency', ['standard', 'high', 'premium'].map((x) => [x, label(x)]))),
        h('label', {}, 'Access ', sel('access_level', ['easy', 'medium', 'hard'].map((x) => [x, label(x)]))),
        h('label', {}, 'Timing ', sel('urgency', [['scheduled', 'Scheduled'], ['same_day', 'Same-day'], ['peak_season', 'Peak season']]))),
      fin.warnings.length ? h('div', { class: fin.ok ? 'notice' : 'notice', style: { marginTop: '10px', ...(fin.ok ? {} : { background: 'var(--badbg)', color: 'var(--bad)' }) } }, fin.warnings.map((w) => h('div', {}, w))) : null,
      h('div', { class: 'tablewrap' }, h('table', { style: { marginTop: '10px' } },
        h('thead', {}, h('tr', {}, h('th', {}, 'Piece'), h('th', { class: 'num' }, 'Auto'), h('th', { class: 'num' }, 'Adjust (optional)'), h('th', { class: 'num' }, 'Quote'))),
        h('tbody', {}, MAN.map(([k, t]) => h('tr', {}, h('td', {}, t + (k === 'set_aside' ? ` (${fin.set_aside_pct}%)` : '')), h('td', { class: 'num muted' }, money(base[k])),
          h('td', { class: 'num' }, h('input', { type: 'number', value: ctl.manual[k] ?? '', placeholder: String(base[k]), style: { width: '110px', textAlign: 'right' }, 'aria-label': 'Adjust ' + t,
            onchange: (e) => { if (e.target.value === '') delete ctl.manual[k]; else ctl.manual[k] = Number(e.target.value); refresh(); } })),
          h('td', { class: 'num' }, money(fin[k])))),
        h('tr', { class: 'total' }, h('td', {}, 'Total fixed price'), h('td'), h('td'), h('td', { class: 'num' }, money(fin.total))),
        h('tr', {}, h('td', { class: 'muted' }, 'Goes to installer (first four lines + surcharge)'), h('td'), h('td'), h('td', { class: 'num muted' }, money(fin.installer_cost))),
        h('tr', {}, h('td', { class: 'muted' }, 'Our share if no surprises'), h('td'), h('td'), h('td', { class: 'num muted' }, money(fin.total - fin.installer_cost)))))),
      h('div', { class: 'row', style: { marginTop: '12px' } },
        h('button', { class: 'primary', disabled: !fin.ok, onclick: guard(async () => { await POST(`/api/jobs/${job.id}/quotes`, { inputs, manual: ctl.manual }); toast('Draft quote created'); reload(); }) }, 'Create draft quote'),
        h('button', { onclick: () => addonModal(job, reload) }, '+ Add-on quote (ductwork, electrical…)')));
  }
  el.append(preview, h('div', { class: 'panel', style: { marginTop: '16px' } }, h('h2', {}, 'Quotes on this job'), quoteList(d, reload)));
  await refresh().catch((e) => clear(preview, h('div', { class: 'err' }, e.message)));
}

function quoteList(d, reload) {
  if (!d.quotes.length) return h('div', { class: 'empty' }, 'No quotes yet.');
  return h('div', {}, d.quotes.map((q) => h('div', { style: { borderBottom: '1px solid var(--line)', padding: '10px 0' } },
    h('div', { class: 'row' }, h('b', {}, `Q-${q.id}`), pill(q.kind === 'addon' ? 'Add-on' : 'Replacement'), pill(label(q.status), QSTATUS[q.status]),
      h('b', { class: 'right' }, money(q.total)), h('small', {}, q.sent_at ? `sent ${fdt(q.sent_at)}${q.status === 'sent' ? ` · expires ${fdate(q.expires_at)}` : ''}` : 'not sent')),
    h('small', { class: 'muted' }, q.lines.map((l) => `${l.label} ${money(l.amount)}`).join(' · ')),
    h('div', { class: 'row', style: { marginTop: '6px' } },
      !['accepted', 'void'].includes(q.status) ? h('button', { class: 'sm primary', onclick: () => sendQuote(q, d, reload) }, q.status === 'sent' ? 'Resend' : 'Send to customer') : null,
      h('button', { class: 'sm', onclick: () => copy(q.link) }, 'Copy link'),
      ['draft', 'sent', 'expired'].includes(q.status) ? h('button', { class: 'sm', onclick: () => confirmBox('Mark as accepted?', 'Use this when the customer approved by phone or text. The job moves to Approved.', async () => { await POST(`/api/quotes/${q.id}/accept`); reload(); }, 'Mark accepted') }, 'Mark accepted') : null,
      q.status !== 'void' && q.status !== 'accepted' ? h('button', { class: 'sm danger', onclick: () => confirmBox('Void this quote?', 'The customer link will stop working.', async () => { await POST(`/api/quotes/${q.id}/void`); reload(); }, 'Void', true) }, 'Void') : null))));
}

function sendQuote(q, d, reload) {
  const c = d.contact;
  if (!c) return toast('Add a contact to this job first (Edit job).', true);
  const sms = h('input', { type: 'checkbox', checked: !!c.phone && !c.sms_opt_out, disabled: !c.phone || !!c.sms_opt_out });
  const em = h('input', { type: 'checkbox', checked: !!c.email, disabled: !c.email });
  const mark = h('input', { type: 'checkbox' });
  const err = h('div', { class: 'err' });
  const m = modal(`Send quote Q-${q.id} (${money(q.total)})`, h('div', {},
    h('p', {}, `To ${c.name}. The message includes a link where they can review and approve.`),
    h('label', { class: 'row' }, sms, `Text ${c.phone || '(no phone)'}${c.sms_opt_out ? ' — opted out' : ''}`),
    h('label', { class: 'row' }, em, `Email ${c.email || '(no email)'}`),
    h('label', { class: 'row muted' }, mark, 'Just mark as sent (I sent it myself)'), err,
    h('div', { class: 'actions' }, h('button', { onclick: () => m.close() }, 'Cancel'), h('button', { class: 'primary', onclick: async (e) => {
      e.target.disabled = true; err.textContent = '';
      try {
        const channels = [sms.checked && 'sms', em.checked && 'email'].filter(Boolean);
        if (!channels.length && !mark.checked) throw new Error('Choose at least one way to send.');
        const r = await POST(`/api/quotes/${q.id}/send`, { channels, mark_sent: mark.checked });
        const bad = r.results.filter((x) => !x.ok);
        if (bad.length) toast(bad.map((x) => `${x.channel}: ${x.error}`).join('; '), true); else toast('Quote sent');
        m.close(); reload();
      } catch (ex) { err.textContent = ex.message; e.target.disabled = false; }
    } }, 'Send'))));
}

function addonModal(job, reload) {
  const lines = h('div');
  const addLine = () => lines.append(h('div', { class: 'row', style: { marginBottom: '6px' } },
    h('input', { placeholder: 'Description (e.g. Replace 20 ft of duct)', style: { flex: '3' }, 'data-k': 'label' }),
    h('input', { type: 'number', placeholder: 'Price', style: { flex: '1' }, 'data-k': 'amount' }),
    h('input', { type: 'number', placeholder: 'Installer cost', style: { flex: '1' }, 'data-k': 'cost' })));
  addLine();
  const err = h('div', { class: 'err' });
  const m = modal('Add-on quote', h('div', {}, h('p', { class: 'muted' }, 'Work outside the like-for-like swap is quoted separately and needs the owner’s approval before any work.'), lines,
    h('button', { class: 'sm', onclick: addLine }, '+ Line'), err,
    h('div', { class: 'actions' }, h('button', { onclick: () => m.close() }, 'Cancel'), h('button', { class: 'primary', onclick: async () => {
      const rows = [...lines.children].map((r) => Object.fromEntries([...r.querySelectorAll('input')].map((i) => [i.dataset.k, i.value])));
      try { await POST(`/api/jobs/${job.id}/quotes`, { kind: 'addon', lines: rows }); m.close(); toast('Add-on drafted'); reload(); } catch (e) { err.textContent = e.message; }
    } }, 'Create draft'))), { wide: true });
}

/* ---------- Messages ---------- */
function messages(el, d, reload) {
  if (!d.contact) return el.append(h('div', { class: 'panel empty' }, 'Add a contact to this job to text, email or call.'));
  el.append(h('div', { class: 'panel' }, h('div', { class: 'row', style: { marginBottom: '8px' } }, h('h2', { style: { margin: 0 } }, d.contact.name),
    h('small', {}, [d.contact.phone, d.contact.email].filter(Boolean).join(' · '))), conversation(d.contact, d.job.id, d.messages, reload)));
}

/* ---------- Billing ---------- */
function billing(el, d, reload) {
  const f = d.financials, job = d.job;
  const saInput = h('input', { type: 'number', step: '1', value: f.set_aside_actual ?? '', placeholder: '0', style: { width: '120px' }, 'aria-label': 'Actual surprise cost',
    onchange: guard(async (e) => { await PATCH(`/api/jobs/${job.id}`, { set_aside_actual: e.target.value === '' ? null : Number(e.target.value) }); reload(); }) });
  const kv = (k, v, cls) => [h('dt', {}, k), h('dd', { class: cls }, v)];
  el.append(h('div', { class: 'cols' },
    h('div', { class: 'panel' }, h('h2', {}, 'Job economics'),
      h('dl', { class: 'kv' },
        kv('Contract (accepted)', money(f.contract)), kv('To installer', money(f.installer_cost)),
        kv('Set-aside quoted', money(f.set_aside_quoted)),
        h('dt', {}, 'Surprises actually cost'), h('dd', {}, saInput, h('br'), h('small', {}, 'What installers found beyond the plan. Feeds the set-aside report on the dashboard.')),
        kv('Our margin', money(f.margin), f.margin < 0 ? 'err' : ''), kv('Invoiced', money(f.invoiced)), kv('Paid', money(f.paid)), kv('Balance', money(f.balance)))),
    h('div', { class: 'panel' }, h('h2', {}, 'Installer payout'),
      h('p', { class: 'muted' }, `Suggested: ${money(f.suggested_payout)} (installer share + surprises actually spent).`),
      d.payouts.length ? table([{ h: 'Installer', f: (p) => p.installer_name || '—' }, { h: 'Amount', num: true, f: (p) => money(p.amount) }, { h: 'Status', f: (p) => pill(p.status, p.status === 'paid' ? 'ok' : 'warn') },
        { h: '', f: (p) => p.status === 'pending' ? h('button', { class: 'sm', onclick: guard(async () => { await PATCH(`/api/payouts/${p.id}`, { status: 'paid', paid_at: new Date().toISOString().slice(0, 10) }); reload(); }) }, 'Mark paid') : fdate(p.paid_at) }], d.payouts) : null,
      h('button', { class: 'sm', style: { marginTop: '8px' }, onclick: guard(async () => {
        const ins = await GET('/api/installers');
        formModal({ title: 'Create installer payout', initial: { amount: f.suggested_payout, installer_id: job.installer_id },
          fields: [{ name: 'installer_id', label: 'Installer', type: 'select', options: opts(ins.map((i) => [i.id, i.name]), '— none —'), full: true }, { name: 'amount', label: 'Amount', type: 'number', step: '0.01', required: true }, { name: 'note', label: 'Note', full: true }],
          onSubmit: async (v) => { await POST('/api/payouts', { ...v, job_id: job.id, status: 'pending' }); reload(); } });
      }) }, '+ Create payout'))),
  h('div', { class: 'panel', style: { marginTop: '16px' } },
    h('div', { class: 'row' }, h('h2', { style: { margin: 0 } }, 'Invoices'), h('span', { class: 'right' }),
      h('button', { class: 'primary sm', onclick: guard(async () => { const i = await POST(`/api/jobs/${job.id}/invoices`, {}); toast(`${i.number} created`); reload(); }) }, '+ Invoice accepted quotes')),
    d.invoices.length ? d.invoices.map((i) => invoiceCard(i, d, reload)) : h('div', { class: 'empty' }, 'No invoices yet. Accept a quote first, then invoice it.')));
}
function invoiceCard(i, d, reload) {
  const tone = { paid: 'ok', partial: 'warn', sent: 'info', void: 'bad', draft: '' }[i.status];
  const bal = i.total - i.paid;
  return h('div', { style: { borderTop: '1px solid var(--line)', padding: '12px 0' } },
    h('div', { class: 'row' }, h('b', {}, i.number), pill(label(i.status), tone), h('small', {}, `due ${i.due_date || '—'}`), h('b', { class: 'right' }, money(i.total)), h('small', {}, `paid ${money(i.paid)}`)),
    h('div', { class: 'row', style: { marginTop: '6px' } },
      i.status !== 'void' && bal > 0 ? [
        h('button', { class: 'sm primary', onclick: () => sendInvoice(i, d, reload) }, i.sent_at ? 'Resend' : 'Send'),
        h('button', { class: 'sm', onclick: () => formModal({ title: `Record payment on ${i.number}`, initial: { amount: bal, method: 'check' },
          fields: [{ name: 'amount', label: `Amount (balance ${money(bal)})`, type: 'number', step: '0.01', required: true }, { name: 'method', label: 'Method', type: 'select', options: [['check', 'Check'], ['ach', 'ACH / bank transfer'], ['card', 'Card (outside CRM)'], ['cash', 'Cash']] },
            { name: 'reference', label: 'Reference / check #' }, { name: 'paid_at', label: 'Date received', type: 'date' }],
          onSubmit: async (v) => { await POST(`/api/invoices/${i.id}/payments`, v); toast('Payment recorded'); reload(); } }) }, 'Record payment'),
        state.meta.integrations.stripe ? h('button', { class: 'sm', onclick: guard(async () => { const r = await POST(`/api/invoices/${i.id}/payment-link`); copy(r.url); }) }, 'Copy card-payment link') : null] : null,
      h('button', { class: 'sm', onclick: () => copy(i.link) }, 'Copy invoice link'),
      i.status !== 'void' && i.status !== 'paid' ? h('button', { class: 'sm danger', onclick: () => confirmBox('Void invoice?', `${i.number} will be voided and its quotes can be invoiced again.`, async () => { await POST(`/api/invoices/${i.id}/void`); reload(); }, 'Void', true) }, 'Void') : null),
    d.payments.filter((p) => p.number === i.number).length ? h('ul', { class: 'plain' }, d.payments.filter((p) => p.number === i.number).map((p) => h('li', {}, h('small', {}, fdate(p.paid_at)), `${money(p.amount)} · ${label(p.method)}${p.reference ? ' · ' + p.reference : ''}`,
      h('button', { class: 'sm right danger', 'aria-label': 'Remove payment', onclick: () => confirmBox('Remove this payment?', 'The invoice balance will go back up.', async () => { await DEL(`/api/payments/${p.id}`); reload(); }, 'Remove', true) }, '✕')))) : null);
}

function sendInvoice(i, d, reload) {
  const c = d.contact;
  if (!c) return toast('Add a contact to this job first.', true);
  const sms = h('input', { type: 'checkbox', checked: !!c.phone && !c.sms_opt_out, disabled: !c.phone || !!c.sms_opt_out });
  const em = h('input', { type: 'checkbox', checked: !!c.email, disabled: !c.email });
  const err = h('div', { class: 'err' });
  const m = modal(`Send ${i.number}`, h('div', {}, h('label', { class: 'row' }, sms, `Text ${c.phone || '(no phone)'}`), h('label', { class: 'row' }, em, `Email ${c.email || '(no email)'}`), err,
    h('div', { class: 'actions' }, h('button', { onclick: () => m.close() }, 'Cancel'), h('button', { class: 'primary', onclick: async (e) => {
      e.target.disabled = true;
      try {
        const r = await POST(`/api/invoices/${i.id}/send`, { channels: [sms.checked && 'sms', em.checked && 'email'].filter(Boolean) });
        const bad = r.results.filter((x) => !x.ok); if (bad.length) toast(bad.map((x) => `${x.channel}: ${x.error}`).join('; '), true); else toast('Invoice sent');
        m.close(); reload();
      } catch (ex) { err.textContent = ex.message; e.target.disabled = false; }
    } }, 'Send'))));
}

/* ---------- Schedule & tasks ---------- */
async function schedule(el, d, reload) {
  const installers = await GET('/api/installers');
  const book = (kind) => formModal({
    title: kind === 'install' ? 'Book install' : 'Book short check', submit: 'Book',
    initial: { kind, title: `${kind === 'install' ? 'Install' : 'Check'} — ${d.property?.address || d.job.title}`, installer_id: d.job.installer_id, location: d.property ? [d.property.address, d.property.city].filter(Boolean).join(', ') : '', start: toLocalInput(new Date(Date.now() + 864e5)).slice(0, 11) + '08:00' },
    fields: [{ name: 'kind', label: 'Type', type: 'select', options: [['install', 'Install'], ['check', 'Short check'], ['other', 'Other']] }, { name: 'installer_id', label: 'Installer', type: 'select', options: opts(installers.filter((i) => i.active).map((i) => [i.id, i.name]), '— none —') },
      { name: 'title', label: 'Title', required: true, full: true }, { name: 'start', label: 'Start', type: 'datetime-local', required: true }, { name: 'end', label: 'End', type: 'datetime-local' }, { name: 'location', label: 'Location', full: true }, { name: 'notes', label: 'Notes', type: 'textarea', full: true }],
    onSubmit: async (v) => {
      await POST('/api/events', { ...v, job_id: d.job.id });
      toast(kind === 'install' ? 'Booked — job moved to Installer scheduled' : 'Booked'); reload();
      if (v.kind === 'install' && d.contact && !d.contact.sms_opt_out && d.contact.phone) {
        confirmBox('Text the customer the date?', 'Send the install confirmation text now?', async () => {
          const ts = await GET('/api/templates'); const t = ts.find((x) => x.name === 'install_confirm:sms');
          if (t) await POST('/api/messages', { contact_id: d.contact.id, job_id: d.job.id, channel: 'sms', body: t.body });
          toast('Confirmation sent');
        }, 'Send text');
      }
    },
  });
  el.append(h('div', { class: 'cols' },
    h('div', { class: 'panel' }, h('div', { class: 'row' }, h('h2', { style: { margin: 0 } }, 'Appointments'), h('span', { class: 'right' }),
      h('button', { class: 'sm primary', onclick: () => book('install') }, '+ Book install'), h('button', { class: 'sm', onclick: () => book('check') }, '+ Short check')),
    d.events.length ? h('ul', { class: 'plain' }, d.events.map((e) => h('li', {}, h('div', {}, h('b', {}, e.title), h('br'), h('small', {}, `${flocal(e.start)}${e.installer_name ? ' · ' + e.installer_name : ''}`)), h('span', { class: 'right' }), pill(label(e.status), e.status === 'done' ? 'ok' : e.status === 'cancelled' ? 'bad' : 'info'),
      e.status === 'scheduled' ? h('button', { class: 'sm', onclick: guard(async () => { await PATCH(`/api/events/${e.id}`, { status: 'done' }); reload(); }) }, 'Done') : null))) : h('div', { class: 'empty' }, 'Nothing booked.')),
    h('div', { class: 'panel' }, h('h2', {}, 'Tasks'), tasksList(d, reload, false))));
}


/* ---------- Client portal + agreements ---------- */
const CSTATUS = { draft: '', sent: 'info', signed: 'ok', void: 'bad' };

function channelPicker(contact, title, send) {
  const sms = h('input', { type: 'checkbox', checked: !!contact.phone && !contact.sms_opt_out, disabled: !contact.phone || !!contact.sms_opt_out });
  const em = h('input', { type: 'checkbox', checked: !!contact.email, disabled: !contact.email });
  const err = h('div', { class: 'err' });
  const m = modal(title, h('div', {},
    h('p', {}, `To ${contact.name}. The message links to their private project page.`),
    h('label', { class: 'row' }, sms, `Text ${contact.phone || '(no phone)'}${contact.sms_opt_out ? ' — opted out' : ''}`),
    h('label', { class: 'row' }, em, `Email ${contact.email || '(no email)'}`), err,
    h('div', { class: 'actions' }, h('button', { onclick: () => m.close() }, 'Cancel'), h('button', { class: 'primary', onclick: async (e) => {
      e.target.disabled = true; err.textContent = '';
      try {
        const channels = [sms.checked && 'sms', em.checked && 'email'].filter(Boolean);
        if (!channels.length) throw new Error('Choose at least one way to send.');
        const r = await send(channels);
        const bad = (r?.results || []).filter((x) => !x.ok);
        if (bad.length) toast(bad.map((x) => `${x.channel}: ${x.error}`).join('; '), true); else toast('Sent');
        m.close();
      } catch (ex) { err.textContent = ex.message; e.target.disabled = false; }
    } }, 'Send'))));
}

function editContract(c, reload) {
  formModal({ title: `Edit agreement`, wide: true, initial: c,
    fields: [{ name: 'title', label: 'Title', required: true, full: true },
      { name: 'body', label: 'Agreement text', type: 'textarea', rows: 20, required: true, full: true, hint: 'Replace anything in [EDIT: …] brackets before sending. Once sent, the wording is locked.' }],
    onSubmit: async (v) => { await PATCH(`/api/contracts/${c.id}`, v); toast('Saved'); reload(); } });
}

function portal(el, d, reload) {
  const { job, contact } = d;
  const link = h('input', { value: d.portal.link, readonly: true, 'aria-label': 'Portal link', onclick: (e) => e.target.select() });
  const readyTemplate = 'Hi {{first_name}}, here is your private project page where you can follow progress, approve your price and message us: {{portal_link}} — {{company}}';
  el.append(h('div', { class: 'cols' },
    h('div', { class: 'panel' }, h('h2', {}, 'Client portal'),
      h('p', { class: 'muted' }, 'One private link per project. The customer follows progress, approves the price, signs the agreement, pays the invoice, sees the install date and messages you. No account needed.'),
      link,
      h('div', { class: 'row', style: { marginTop: '8px' } },
        h('button', { class: 'sm', onclick: () => copy(d.portal.link) }, 'Copy link'),
        h('a', { class: 'btn sm', href: d.portal.link + '?preview=1', target: '_blank', rel: 'noopener' }, 'Preview as customer'),
        contact ? h('button', { class: 'sm primary', onclick: () => channelPicker(contact, 'Send the project page link', async (channels) => {
          for (const ch of channels) await POST('/api/messages', { contact_id: contact.id, job_id: job.id, channel: ch, subject: 'Your project page', body: readyTemplate });
          reload();
        }) }, 'Send link to customer') : null),
      h('p', { class: d.portal.viewed_at ? 'muted small' : 'muted small', style: { marginTop: '10px' } }, d.portal.viewed_at ? `Customer last opened it ${ago(d.portal.viewed_at)}.` : 'The customer has not opened it yet.')),
    h('div', { class: 'panel' }, h('div', { class: 'row' }, h('h2', { style: { margin: 0 } }, 'Agreements'), h('span', { class: 'right' }),
      h('button', { class: 'sm primary', onclick: guard(async () => {
        const ts = await GET('/api/contract_templates');
        if (!ts.length) return toast('Add a contract template under Price list & settings first.', true);
        formModal({ title: 'New agreement', submit: 'Create draft', fields: [{ name: 'template_id', label: 'Template', type: 'select', options: ts.map((t) => [t.id, t.name]), full: true }],
          onSubmit: async (v) => { const c = await POST(`/api/jobs/${job.id}/contracts`, { template_id: v.template_id }); reload(); setTimeout(() => editContract(c, reload), 50); } });
      }) }, '+ New agreement')),
    h('div', { class: 'notice', style: { margin: '10px 0' } }, 'Templates are a starting point, not legal advice. Have your wording reviewed for your state before using it with customers.'),
    d.contracts.length ? d.contracts.map((c) => h('div', { style: { borderTop: '1px solid var(--line)', padding: '10px 0' } },
      h('div', { class: 'row' }, h('b', {}, c.title), pill(label(c.status), CSTATUS[c.status]), h('small', { class: 'right' }, c.status === 'signed' ? `signed ${fdt(c.signed_at)}` : c.sent_at ? `sent ${fdt(c.sent_at)}` : 'not sent')),
      c.status === 'signed' ? h('small', { class: 'muted' }, `Signed by ${c.signed_name} · IP ${c.signed_ip} · record ${c.body_hash.slice(0, 12)}`) : null,
      h('div', { class: 'row', style: { marginTop: '6px' } },
        c.status === 'draft' ? h('button', { class: 'sm', onclick: () => editContract(c, reload) }, 'Edit') : h('button', { class: 'sm', onclick: () => modal(c.title, h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', maxHeight: '60vh', overflow: 'auto' } }, c.body), { wide: true }) }, 'View'),
        ['draft', 'sent'].includes(c.status) && contact ? h('button', { class: 'sm primary', onclick: () => channelPicker(contact, `Send "${c.title}" for signing`, async (channels) => { const r = await POST(`/api/contracts/${c.id}/send`, { channels }); reload(); return r; }) }, c.status === 'sent' ? 'Resend' : 'Send to sign') : null,
        c.status === 'draft' ? h('button', { class: 'sm danger', onclick: guard(async () => { await DEL(`/api/contracts/${c.id}`); reload(); }) }, 'Delete') : null,
        c.status === 'sent' ? h('button', { class: 'sm danger', onclick: () => confirmBox('Void this agreement?', 'The customer will no longer be able to sign it.', async () => { await POST(`/api/contracts/${c.id}/void`); reload(); }, 'Void', true) }, 'Void') : null))) : h('div', { class: 'empty' }, 'No agreements yet.'))));
}
