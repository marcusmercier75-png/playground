import { h, clear, GET, POST, toast, guard, label, ago, fdt, state, modal, formModal, opts } from './lib.js';

const ICON = { sms: '💬', email: '✉️', call: '📞', portal: '🌐' };

export function bubble(m) {
  if (m.channel === 'call') {
    const dur = m.duration_sec ? ` · ${Math.round(m.duration_sec / 60)} min` : '';
    return h('div', { class: 'bubble call' }, `${ICON.call} ${m.direction === 'in' ? 'Inbound' : 'Outbound'} call${dur} — ${m.status || ''}`,
      m.body && m.body !== 'Click-to-call' && m.body !== 'Inbound call' ? h('div', {}, m.body) : null, h('small', {}, fdt(m.created_at)));
  }
  const bad = /^failed/.test(m.status || '');
  return h('div', { class: 'bubble ' + (m.direction === 'out' ? 'out' : '') },
    m.subject ? h('b', {}, m.subject) : null, m.body,
    h('small', { style: bad ? { color: 'var(--bad)' } : {} }, `${ICON[m.channel] || ''} ${label(m.channel)} · ${fdt(m.created_at)}${m.direction === 'out' ? ' · ' + m.status : ''}`));
}

/** Conversation + composer for a contact. onChange() fires after anything is sent/logged. */
export function conversation(contact, jobId, messages, onChange) {
  const box = h('div', { class: 'thread' }, messages.length ? messages.map(bubble) : h('div', { class: 'empty' }, 'No messages yet.'));
  setTimeout(() => { box.scrollTop = box.scrollHeight; });
  let channel = contact.preferred_channel === 'email' ? 'email' : 'sms';
  const subject = h('input', { placeholder: 'Subject', style: { display: channel === 'email' ? '' : 'none' } });
  const text = h('textarea', { rows: 3, placeholder: 'Type a message…' });
  const status = h('span', { class: 'err' });
  const tmplSel = h('select', { class: 'sel', 'aria-label': 'Template' }, h('option', { value: '' }, 'Template…'));
  GET('/api/templates').then((ts) => {
    ts.forEach((t) => tmplSel.append(h('option', { value: t.id, 'data-ch': t.channel }, t.name.replace(':', ' · '))));
  }).catch(() => {});
  const chSel = h('select', { class: 'sel', 'aria-label': 'Channel', onchange: (e) => { channel = e.target.value; subject.style.display = channel === 'email' ? '' : 'none'; } },
    h('option', { value: 'sms', selected: channel === 'sms' }, '💬 Text'), h('option', { value: 'email', selected: channel === 'email' }, '✉️ Email'));
  const send = h('button', { class: 'primary', onclick: guard(async () => {
    status.textContent = '';
    try {
      await POST('/api/messages', { contact_id: contact.id, job_id: jobId || null, channel, subject: subject.value, body: text.value });
      toast('Sent'); onChange();
    } catch (e) { status.textContent = e.message; onChange(true); }
  }) }, 'Send');
  const call = h('button', { onclick: guard(async () => {
    const m = await POST('/api/calls', { contact_id: contact.id, job_id: jobId || null });
    toast(/dry-run/.test(m.status) ? 'Dry-run: no phone provider configured (call logged only)' : 'Calling your phone first, then connecting…'); onChange();
  }) }, '📞 Call');
  const logCall = h('button', { onclick: () => formModal({
    title: 'Log a call', submit: 'Log call',
    fields: [{ name: 'direction', label: 'Direction', type: 'select', options: [['out', 'I called them'], ['in', 'They called me']] }, { name: 'duration_min', label: 'Minutes', type: 'number', step: '1', min: 0 },
      { name: 'notes', label: 'What was said', type: 'textarea', full: true }],
    onSubmit: async (d) => { await POST('/api/calls/log', { ...d, contact_id: contact.id, job_id: jobId || null }); onChange(); },
  }) }, 'Log call');
  tmplSel.addEventListener('change', async () => {
    if (!tmplSel.value) return;
    const t = (await GET('/api/templates')).find((x) => String(x.id) === tmplSel.value);
    if (!t) return;
    channel = t.channel; chSel.value = channel; subject.style.display = channel === 'email' ? '' : 'none';
    subject.value = t.subject || ''; text.value = t.body;
    status.textContent = 'Placeholders like {{first_name}} are filled in automatically when you send.';
    status.style.color = 'var(--muted)';
  });
  const warn = [];
  if (contact.sms_opt_out) warn.push('This contact opted out of texts.');
  if (!contact.phone) warn.push('No phone number on file.');
  if (!contact.email) warn.push('No email on file.');
  return h('div', {}, box,
    warn.length ? h('div', { class: 'notice' }, warn.join(' ')) : null,
    h('div', { class: 'row', style: { marginBottom: '6px' } }, chSel, tmplSel, h('span', { class: 'right' }), call, logCall),
    subject, text, h('div', { class: 'row', style: { marginTop: '6px' } }, send, status));
}

export async function renderInbox(root) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  let active = Number(params.get('contact')) || null;
  const left = h('div', { class: 'panel threadlist' });
  const right = h('div', { class: 'panel' });
  clear(root, h('div', { class: 'top' }, h('h1', {}, 'Inbox')), h('div', { class: 'inbox' }, left, right));

  async function load() {
    const [threads, unmatched] = await Promise.all([GET('/api/threads'), GET('/api/unmatched')]);
    clear(left, threads.length ? threads.map((t) => h('button', { class: t.contact_id === active ? 'on' : '', onclick: () => { active = t.contact_id; load(); } },
      h('b', {}, t.name, t.unread ? h('span', { class: 'badge' }, t.unread) : null, h('small', { class: 'right' }, ago(t.created_at))),
      h('small', {}, `${t.account_name || ''}`), h('div', {}, `${t.direction === 'out' ? 'You: ' : ''}${(t.body || '').slice(0, 70)}`)))
      : h('div', { class: 'empty' }, 'No conversations yet. Texts, emails and calls will appear here.'),
    unmatched.length ? h('div', { class: 'notice', style: { margin: '10px' } }, `${unmatched.length} message(s) from unknown numbers/addresses: `,
      h('a', { href: '#', onclick: (e) => { e.preventDefault(); showUnmatched(unmatched); } }, 'review')) : null);
    if (!active && threads[0]) active = threads[0].contact_id;
    await show();
  }
  async function show() {
    if (!active) return clear(right, h('div', { class: 'empty' }, 'Select a conversation.'));
    const [contact, msgs] = await Promise.all([GET(`/api/contacts/${active}`), GET(`/api/contacts/${active}/messages`)]);
    clear(right, h('div', { class: 'row', style: { marginBottom: '8px' } }, h('h2', { style: { margin: 0 } }, contact.name),
      h('small', {}, [contact.account_name, contact.phone, contact.email].filter(Boolean).join(' · '))),
    conversation(contact, null, msgs, (failed) => { failed ? show() : load(); }));
  }
  function showUnmatched(rows) {
    modal('Messages from unknown senders', h('div', {}, rows.map(bubble), h('p', { class: 'muted' }, 'Add the sender as a contact (with the same phone/email) and future messages will thread automatically.')), { wide: true });
  }
  await load();
}
