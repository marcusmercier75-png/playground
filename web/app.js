import {
  h, clear, GET, POST, PATCH, PUT, toast, guard, money, fdate, flocal, label, state, stagePill, pill, sysName, stageName, formModal, opts, table, ago, api,
} from './lib.js';
import { renderJob } from './job.js';
import { renderInbox } from './comms.js';
import { renderAccounts, renderAccount, renderInstallers, accountForm, newJobForm } from './people.js';
import { renderCalendar } from './calendar.js';
import { renderPricing } from './pricing.js';
import { renderAutomations } from './automations.js';

const root = document.getElementById('app');
let main;

state.onUnauthed = () => showLogin();

function showLogin(msg) {
  const pw = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password', 'aria-label': 'Password', required: true });
  const err = h('div', { class: 'err', role: 'alert' }, msg || '');
  clear(root, h('form', { class: 'panel login', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try { await api('POST', '/api/login', { password: pw.value }); boot(); } catch (ex) { err.textContent = ex.message; }
  } }, h('h1', {}, 'Swapped'), pw, err, h('button', { class: 'primary', style: { width: '100%' }, type: 'submit' }, 'Log in')));
  pw.focus();
}

const NAV = [['dashboard', '📊', 'Dashboard'], ['pipeline', '🗂️', 'Pipeline'], ['jobs', '🔧', 'All jobs'], ['inbox', '💬', 'Inbox'], ['calendar', '📅', 'Calendar'],
  ['accounts', '🏢', 'Accounts'], ['installers', '👷', 'Installers'], ['automations', '⚡', 'Automations'], ['pricing', '⚙️', 'Price list & settings']];

function shell() {
  main = h('main', { id: 'main', tabindex: '-1' });
  const nav = h('nav', { class: 'side', 'aria-label': 'Main' }, h('div', { class: 'logo' }, h('i', { class: 'mark' }), 'Swapped'),
    NAV.map(([k, ico, t]) => h('a', { href: '#/' + k, 'data-k': k }, ico, ' ', t, k === 'inbox' ? h('span', { id: 'unread', class: 'badge', style: { display: 'none' } }) : null)),
    h('div', { class: 'spacer' }),
    h('a', { href: '/', target: '_blank', rel: 'noopener' }, '🌐 Public website'),
    state.meta.integrations.login ? h('a', { href: '#', onclick: async (e) => { e.preventDefault(); await api('POST', '/api/logout', {}); showLogin(); } }, 'Log out') : null);
  clear(root, h('div', { class: 'shell' }, nav, main));
}

async function boot() {
  try {
    const sess = await GET('/api/session');
    if (!sess.authed) return showLogin();
    state.meta = await GET('/api/meta');
    state.settings = await GET('/api/settings');
  } catch (e) { return showLogin(e.message); }
  shell();
  window.addEventListener('hashchange', route);
  route();
  refreshBadge();
  setInterval(refreshBadge, 30000);
}

async function refreshBadge() {
  try {
    const d = await GET('/api/dashboard');
    const b = document.getElementById('unread'); if (!b) return;
    b.textContent = d.unread; b.style.display = d.unread ? '' : 'none';
  } catch { /* ignore */ }
}

async function route() {
  const [path] = location.hash.slice(2).split('?');
  const [name = 'dashboard', id] = path.split('/');
  document.querySelectorAll('nav.side a[data-k]').forEach((a) => a.classList.toggle('on', a.dataset.k === name || (name === 'job' && a.dataset.k === 'jobs')));
  clear(main, h('div', { class: 'muted' }, 'Loading…'));
  try {
    const views = { dashboard: renderDashboard, pipeline: renderPipeline, jobs: id ? (r) => renderJob(r, id) : renderJobs, inbox: renderInbox, calendar: renderCalendar,
      accounts: id ? (r) => renderAccount(r, id) : renderAccounts, installers: renderInstallers, automations: renderAutomations, pricing: renderPricing };
    await (views[name] || renderDashboard)(main);
    main.focus({ preventScroll: true });
  } catch (e) { clear(main, h('div', { class: 'notice', style: { background: 'var(--badbg)', color: 'var(--bad)' } }, e.message)); }
}

/* ---------- New job (pick an account first) ---------- */
async function startNewJob() {
  const accounts = await GET('/api/accounts');
  formModal({
    title: 'New job — which customer?', submit: 'Continue',
    fields: [{ name: 'account_id', label: 'Existing account', type: 'select', options: opts(accounts.map((a) => [a.id, a.name]), '— choose —'), full: true }],
    onSubmit: async (v) => { if (!v.account_id) throw new Error('Choose an account, or create a new one.'); setTimeout(() => newJobForm(v.account_id), 0); },
    extra: h('div', { class: 'full' }, h('button', { type: 'button', class: 'sm', onclick: () => { document.querySelector('.overlay')?.remove(); accountForm(null, (a) => newJobForm(a.id)); } }, '+ New customer instead')),
  });
}

/* ---------- Dashboard ---------- */
async function renderDashboard(el) {
  const d = await GET('/api/dashboard');
  const stat = (v, t, href) => h(href ? 'a' : 'div', { class: 'stat', href, style: href ? { color: 'inherit', textDecoration: 'none', display: 'block' } : {} }, h('b', {}, v), h('span', {}, t));
  const open = state.meta.stages.filter(([k]) => !['paid', 'lost'].includes(k));
  const sa = d.set_aside;
  const saDiff = sa.actual - sa.quoted;
  clear(el, h('div', { class: 'top' }, h('h1', {}, 'Dashboard'), h('span', { class: 'right' }), h('button', { class: 'primary', onclick: startNewJob }, '+ New job')),
    h('div', { class: 'stats' },
      stat(money(d.pipeline_value), 'Quoted, awaiting approval', '#/pipeline'), stat(money(d.booked_month), `Booked this month (${d.booked_count} jobs)`),
      stat(money(d.collected_month), 'Cash collected this month'), stat(money(d.receivable), 'Invoices outstanding'), stat(d.unread, 'Unread messages', '#/inbox')),
    h('div', { class: 'panel', style: { marginBottom: '16px' } }, h('h2', {}, 'Jobs by stage'),
      h('div', { class: 'row' }, open.map(([k, t]) => h('a', { href: `#/jobs?stage=${k}`, onclick: (e) => { e.preventDefault(); sessionStorage.setItem('jobStage', k); location.hash = '#/jobs'; }, style: { textDecoration: 'none' } }, h('span', { class: 'pill', style: { fontSize: '.85rem', padding: '4px 12px' } }, `${t}: `, h('b', {}, d.stages[k] || 0)))))),
    h('div', { class: 'cols' },
      h('div', { class: 'panel' }, h('h2', {}, 'Needs attention'),
        d.stale.length + d.expiring.length + d.overdue_invoices.length === 0 ? h('div', { class: 'muted' }, 'All clear.') : h('ul', { class: 'plain' },
          d.stale.map((j) => h('li', {}, pill('stale', 'warn'), h('a', { href: `#/jobs/${j.id}` }, j.title), h('small', { class: 'right' }, `${stageName(j.stage)} · ${ago(j.updated_at)}`))),
          d.expiring.map((q) => h('li', {}, pill('quote expiring', 'warn'), h('a', { href: `#/jobs/${q.job_id}` }, q.title), h('small', { class: 'right' }, `${money(q.total)} · ${fdate(q.expires_at)}`))),
          d.overdue_invoices.map((i) => h('li', {}, pill('overdue', 'bad'), h('a', { href: `#/jobs/${i.job_id}` }, i.number), h('small', { class: 'right' }, `${money(i.total)} · due ${i.due_date}`))))),
      h('div', { class: 'panel' }, h('h2', {}, 'Coming up'),
        d.upcoming.length ? h('ul', { class: 'plain' }, d.upcoming.map((e) => h('li', {}, h('div', {}, h('b', {}, e.title), h('br'), h('small', {}, flocal(e.start) + (e.installer_name ? ' · ' + e.installer_name : ''))), e.job_id ? h('a', { class: 'right', href: `#/jobs/${e.job_id}` }, 'Open') : null))) : h('div', { class: 'muted' }, 'Nothing scheduled.')),
      h('div', { class: 'panel' }, h('h2', {}, 'Tasks'),
        d.tasks.length ? h('ul', { class: 'plain' }, d.tasks.map((t) => h('li', {}, h('input', { type: 'checkbox', 'aria-label': 'Done', onchange: guard(async () => { await PATCH(`/api/tasks/${t.id}`, { done: 1 }); route(); }) }),
          h('div', {}, t.title, h('br'), t.job_id ? h('a', { href: `#/jobs/${t.job_id}` }, t.job_title) : null), t.due ? h('small', { class: 'right' }, t.due) : null))) : h('div', { class: 'muted' }, 'No open tasks.')),
      h('div', { class: 'panel' }, h('h2', {}, 'Surprise set-aside — the number to watch'),
        sa.jobs ? h('div', {}, h('p', {}, `Across ${sa.jobs} finished job${sa.jobs > 1 ? 's' : ''}: quoted ${money(sa.quoted)}, surprises actually cost ${money(sa.actual)}.`),
          h('p', { class: saDiff > 0 ? 'err' : '', style: { fontWeight: 600 } }, saDiff > 0 ? `We absorbed ${money(saDiff)} more than we set aside — consider raising the set-aside.` : `Set-aside covered surprises with ${money(-saDiff)} to spare${-saDiff > sa.quoted * 0.5 ? ' — you may be quoting too high.' : '.'}`))
          : h('div', { class: 'muted' }, 'Enter "Surprises actually cost" on each finished job (Billing tab). Real jobs tell you where to set it.'))));
}

/* ---------- Pipeline (drag cards between stages) ---------- */
async function renderPipeline(el) {
  const jobs = await GET('/api/jobs?open=1');
  const showLost = sessionStorage.getItem('showLost') === '1';
  const lost = showLost ? await GET('/api/jobs?stage=lost') : [];
  const all = [...jobs, ...lost];
  const stages = state.meta.stages.filter(([k]) => k !== 'paid' && (k !== 'lost' || showLost));
  const move = guard(async (jobId, stage) => {
    if (stage === 'lost') return formModal({ title: 'Mark job as lost', submit: 'Mark lost', fields: [{ name: 'lost_reason', label: 'Why was it lost?', full: true, type: 'select', options: ['Price too high', 'Went with another company', 'Customer unresponsive', 'Repaired instead', 'Other'].map((x) => [x, x]) }],
      onSubmit: async (v) => { await PATCH(`/api/jobs/${jobId}`, { stage, lost_reason: v.lost_reason }); renderPipeline(el); } });
    await PATCH(`/api/jobs/${jobId}`, { stage }); renderPipeline(el);
  });
  const lanes = stages.map(([k, t]) => {
    const list = all.filter((j) => j.stage === k);
    const lane = h('div', { class: 'lane',
      ondragover: (e) => { e.preventDefault(); lane.classList.add('over'); }, ondragleave: () => lane.classList.remove('over'),
      ondrop: (e) => { e.preventDefault(); lane.classList.remove('over'); const id = e.dataTransfer.getData('text/plain'); if (id) move(id, k); } },
    h('h4', {}, t, h('span', {}, list.length)),
    list.map((j) => h('div', { class: 'card', draggable: 'true', ondragstart: (e) => e.dataTransfer.setData('text/plain', String(j.id)), onclick: () => (location.hash = `#/jobs/${j.id}`) },
      h('b', {}, j.address || j.title), h('small', {}, `${j.account_name}${j.contact_name ? ' · ' + j.contact_name : ''}`),
      h('div', { class: 'row', style: { marginTop: '6px' } }, j.system_type ? pill(sysName(j.system_type), 'info') : null, j.urgency !== 'scheduled' ? pill(label(j.urgency), 'warn') : null, j.check_needed ? pill('check', 'warn') : null,
        j.quote_total ? h('b', { class: 'right' }, money(j.quote_total)) : null))));
    return lane;
  });
  clear(el, h('div', { class: 'top' }, h('h1', {}, 'Pipeline'), h('small', {}, 'Drag a card to change its stage.'), h('span', { class: 'right' }),
    h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: showLost, onchange: (e) => { sessionStorage.setItem('showLost', e.target.checked ? '1' : '0'); renderPipeline(el); } }), 'Show lost'),
    h('button', { class: 'primary', onclick: startNewJob }, '+ New job')), h('div', { class: 'board' }, lanes));
}

/* ---------- All jobs ---------- */
async function renderJobs(el) {
  const q = h('input', { placeholder: 'Search address, customer…', 'aria-label': 'Search jobs', style: { maxWidth: '280px' } });
  const stage = h('select', { class: 'sel', 'aria-label': 'Stage' }, h('option', { value: '' }, 'All stages'), state.meta.stages.map(([k, t]) => h('option', { value: k }, t)));
  stage.value = sessionStorage.getItem('jobStage') || ''; sessionStorage.removeItem('jobStage');
  const out = h('div', { class: 'panel' });
  let timer;
  const load = async () => {
    const jobs = await GET(`/api/jobs?${new URLSearchParams({ q: q.value, stage: stage.value })}`);
    clear(out, table([{ h: 'Job', f: (j) => [h('b', {}, j.title), h('br'), h('small', {}, j.account_name)] }, { h: 'Stage', f: (j) => stagePill(j.stage) }, { h: 'System', f: (j) => sysName(j.system_type) },
      { h: 'Installer', f: (j) => j.installer_name || '—' }, { h: 'Quote', num: true, f: (j) => (j.quote_total ? [money(j.quote_total), h('br'), h('small', {}, label(j.quote_status))] : '—') }, { h: 'Updated', f: (j) => ago(j.updated_at) }],
    jobs, { onRow: (j) => (location.hash = `#/jobs/${j.id}`), empty: 'No jobs match.' }));
  };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 200); });
  stage.addEventListener('change', load);
  clear(el, h('div', { class: 'top' }, h('h1', {}, 'All jobs'), q, stage, h('span', { class: 'right' }), h('button', { class: 'primary', onclick: startNewJob }, '+ New job')), out);
  await load();
}

boot();
