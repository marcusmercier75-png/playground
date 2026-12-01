import { h, clear, GET, POST, PATCH, DEL, toast, label, state, formModal, confirmBox, opts, toLocalInput, flocal, copy } from './lib.js';

const view = { y: new Date().getFullYear(), m: new Date().getMonth() };
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export async function renderCalendar(root) {
  const first = new Date(view.y, view.m, 1);
  const start = new Date(first); start.setDate(1 - first.getDay());
  const end = new Date(start); end.setDate(start.getDate() + 42);
  const [events, installers, jobs] = await Promise.all([GET(`/api/events?from=${ymd(start)}&to=${ymd(end)}`), GET('/api/installers'), GET('/api/jobs?open=1')]);
  const byDay = {};
  for (const e of events) (byDay[e.start.slice(0, 10)] ||= []).push(e);

  const editor = (ev, day) => formModal({
    title: ev?.id ? 'Edit appointment' : 'New appointment', initial: ev || { kind: 'other', start: `${day}T09:00` },
    fields: [{ name: 'kind', label: 'Type', type: 'select', options: [['install', 'Install'], ['check', 'Short check'], ['other', 'Other']] },
      { name: 'status', label: 'Status', type: 'select', options: [['scheduled', 'Scheduled'], ['done', 'Done'], ['cancelled', 'Cancelled']] },
      { name: 'title', label: 'Title', required: true, full: true }, { name: 'start', label: 'Start', type: 'datetime-local', required: true }, { name: 'end', label: 'End', type: 'datetime-local' },
      { name: 'job_id', label: 'Job', type: 'select', options: opts(jobs.map((j) => [j.id, j.title]), '— none —') }, { name: 'installer_id', label: 'Installer', type: 'select', options: opts(installers.filter((i) => i.active).map((i) => [i.id, i.name]), '— none —') },
      { name: 'location', label: 'Location', full: true }, { name: 'notes', label: 'Notes', type: 'textarea', full: true }],
    onSubmit: async (v) => { ev?.id ? await PATCH(`/api/events/${ev.id}`, v) : await POST('/api/events', v); toast('Saved'); renderCalendar(root); },
    extra: ev?.id ? h('div', { class: 'full row' }, ev.job_id ? h('a', { href: `#/jobs/${ev.job_id}` }, 'Open job') : null,
      h('button', { type: 'button', class: 'sm danger right', onclick: () => confirmBox('Delete appointment?', ev.title, async () => { await DEL(`/api/events/${ev.id}`); document.querySelector('.overlay')?.remove(); renderCalendar(root); }, 'Delete', true) }, 'Delete')) : null,
  });

  const today = ymd(new Date());
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = ymd(d);
    cells.push(h('div', { class: 'day' + (d.getMonth() !== view.m ? ' off' : '') + (key === today ? ' today' : ''), onclick: () => editor(null, key) },
      h('span', { class: 'd' }, d.getDate()),
      (byDay[key] || []).map((e) => h('span', { class: `ev ${e.kind} ${e.status}`, title: `${e.title}\n${flocal(e.start)}${e.installer_name ? '\n' + e.installer_name : ''}`,
        onclick: (x) => { x.stopPropagation(); editor(e, key); } }, `${e.start.slice(11, 16)} ${e.title}`))));
  }
  const nav = (dm) => { const d = new Date(view.y, view.m + dm, 1); view.y = d.getFullYear(); view.m = d.getMonth(); renderCalendar(root); };
  clear(root, h('div', { class: 'top' }, h('h1', {}, first.toLocaleString('en-US', { month: 'long', year: 'numeric' })),
    h('button', { onclick: () => nav(-1), 'aria-label': 'Previous month' }, '‹'), h('button', { onclick: () => { view.y = new Date().getFullYear(); view.m = new Date().getMonth(); renderCalendar(root); } }, 'Today'), h('button', { onclick: () => nav(1), 'aria-label': 'Next month' }, '›'),
    h('span', { class: 'right' }), state.meta.calendar_feed ? h('button', { onclick: () => toast('Subscribe in Google/Apple Calendar to: ' + state.meta.public_url + '/calendar.ics?token=<CALENDAR_TOKEN from .env>') }, 'Calendar feed…') : null,
    h('button', { class: 'primary', onclick: () => editor(null, today) }, '+ New appointment')),
  h('div', { class: 'cal' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => h('div', { class: 'dow' }, d)), cells));
}
