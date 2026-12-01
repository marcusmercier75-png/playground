import { h, clear, GET, POST, PATCH, DEL, toast, guard, state, formModal, confirmBox, opts, table, pill, label } from './lib.js';

const TRIGGER_NAMES = {
  request_received: 'A request comes in from the website', install_tomorrow: 'An install is scheduled for tomorrow',
  quote_accepted: 'The customer approves the price', contract_signed: 'The customer signs the agreement', invoice_paid: 'An invoice is paid in full',
  quote_expiring: 'A sent quote is about a day from expiring',
};
const triggerName = (t) => TRIGGER_NAMES[t] || (t.startsWith('stage:') ? `A job moves to "${(state.meta.stages.find((s) => s[0] === t.slice(6)) || [0, t])[1]}"` : t);
const CHANNELS = [['sms', 'Text'], ['email', 'Email'], ['sms,email', 'Text and email']];

export async function renderAutomations(root) {
  const [rules, templates, contracts] = await Promise.all([GET('/api/automations'), GET('/api/templates'), GET('/api/contract_templates')]);
  const names = [...new Set(templates.map((t) => t.name.split(':')[0]))];
  const reload = () => renderAutomations(root);

  const form = (r) => formModal({
    title: r ? 'Edit automation' : 'New automation', wide: true, initial: r || { action: 'message', channels: 'sms', trigger: 'quote_accepted', enabled: 1 },
    fields: [
      { name: 'name', label: 'Name', required: true, full: true },
      { name: 'trigger', label: 'When…', type: 'select', options: state.meta.triggers.map((t) => [t, triggerName(t)]), full: true },
      { name: 'action', label: 'Do this', type: 'select', options: [['message', 'Send a message'], ['contract', 'Send the agreement for signing'], ['task', 'Create a task for me']], full: true },
      { name: 'template', label: 'Message template (for "Send a message")', type: 'select', options: opts(names.map((n) => [n, n.replace(/_/g, ' ')]), '—') },
      { name: 'channels', label: 'Send by', type: 'select', options: CHANNELS },
      { name: 'contract_template_id', label: 'Agreement template (for "Send the agreement")', type: 'select', options: opts(contracts.map((c) => [c.id, c.name]), 'First template') },
      { name: 'task_title', label: 'Task title (for "Create a task")' },
      { name: 'enabled', label: 'Turn on', type: 'checkbox' },
    ],
    onSubmit: async (v) => { r ? await PATCH(`/api/automations/${r.id}`, v) : await POST('/api/automations', v); toast('Saved'); reload(); },
    extra: r ? h('div', { class: 'full' }, h('button', { type: 'button', class: 'sm danger', onclick: () => confirmBox('Delete this automation?', r.name, async () => { await DEL(`/api/automations/${r.id}`); document.querySelector('.overlay')?.remove(); reload(); }, 'Delete', true) }, 'Delete')) : null,
  });

  const describe = (r) => r.action === 'message' ? `Send "${(r.template || '').replace(/_/g, ' ')}" by ${r.channels.replace(',', ' + ')}` : r.action === 'contract' ? `Send the agreement by ${r.channels.replace(',', ' + ')}` : `Create task: ${r.task_title || r.name}`;
  clear(root, h('div', { class: 'top' }, h('h1', {}, 'Automations'), h('span', { class: 'right' }), h('button', { class: 'primary', onclick: () => form(null) }, '+ New automation')),
    h('div', { class: 'notice' }, 'Automations message customers for you when something happens. Only the instant acknowledgement to a new website request starts on, because the customer just asked and agreed to be contacted. Everything else starts off. Every run is written to the job history. While texting and email are in dry-run mode, nothing leaves the CRM.'),
    h('div', { class: 'panel' }, table([
      { h: 'On', f: (r) => h('input', { type: 'checkbox', checked: !!r.enabled, 'aria-label': `Turn ${r.enabled ? 'off' : 'on'}: ${r.name}`, onclick: (e) => e.stopPropagation(), onchange: guard(async (e) => { await PATCH(`/api/automations/${r.id}`, { enabled: e.target.checked ? 1 : 0 }); toast(e.target.checked ? 'Turned on' : 'Turned off'); reload(); }) }) },
      { h: 'Automation', f: (r) => h('b', {}, r.name) }, { h: 'When', f: (r) => triggerName(r.trigger) }, { h: 'Then', f: (r) => describe(r) },
      { h: '', f: (r) => (r.enabled ? pill('live', 'ok') : pill('off')) }], rules, { onRow: form })));
}
