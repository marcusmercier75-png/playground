// Tiny UI toolkit: DOM builder (text-only, so data can never inject HTML), API client, modals, forms, formatters.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'for') el.htmlFor = v;
    else if (['value', 'checked', 'disabled', 'selected', 'href', 'src', 'target', 'rel', 'download'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (k) => {
    if (k == null || k === false) return;
    if (Array.isArray(k)) k.forEach(add);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  };
  kids.forEach(add);
  return el;
}
export const clear = (el, ...kids) => { el.replaceChildren(); kids.flat().forEach((k) => k != null && el.append(k)); return el; };

export const state = { meta: null, settings: null, onUnauthed: null };

export async function api(method, url, body) {
  const res = await fetch(url, {
    method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !url.includes('/login')) { state.onUnauthed?.(); throw new Error('Please log in'); }
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(json?.error || `Request failed (${res.status})`);
  return json;
}
export const GET = (u) => api('GET', u);
export const POST = (u, b = {}) => api('POST', u, b);
export const PATCH = (u, b) => api('PATCH', u, b);
export const PUT = (u, b) => api('PUT', u, b);
export const DEL = (u) => api('DELETE', u);

export function toast(msg, bad = false) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), bad ? 6000 : 3000);
}
export const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

/* ---------- formatters ---------- */
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = (n) => (n == null ? '—' : Number.isInteger(Number(n)) ? usd.format(n) : usd2.format(n));
// DB timestamps (datetime('now')) are UTC; event times are local wall-clock strings.
export const utc = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z') : null);
export const fdate = (s) => (s ? utc(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—');
export const fdt = (s) => (s ? utc(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
export const flocal = (s) => (s ? new Date(s).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
export const ago = (s) => {
  const m = Math.round((Date.now() - utc(s)) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return m + 'm ago'; if (m < 1440) return Math.round(m / 60) + 'h ago';
  return Math.round(m / 1440) + 'd ago';
};
export const label = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const stageName = (k) => (state.meta.stages.find((s) => s[0] === k) || [k, k])[1];
export const sysName = (k) => state.meta.system_types[k] || '—';
const STAGE_TONE = { new_request: 'info', needs_info: 'warn', quoted: 'info', approved: 'ok', scheduled: 'ok', in_progress: 'ok', completed: 'ok', paid: 'ok', lost: 'bad' };
export const stagePill = (k) => h('span', { class: 'pill ' + (STAGE_TONE[k] || '') }, stageName(k));
export const pill = (text, tone = '') => h('span', { class: 'pill ' + tone }, text);
export const toLocalInput = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

/* ---------- modal + forms ---------- */
export function modal(title, content, { wide = false } = {}) {
  const prevFocus = document.activeElement;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', esc); prevFocus?.focus?.(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay) close(); }, role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal' + (wide ? ' wide' : '') }, h('h2', {}, title), content));
  document.body.append(overlay);
  document.addEventListener('keydown', esc);
  overlay.querySelector('input:not([type=hidden]),select,textarea,button')?.focus();
  return { close };
}

function fieldEl(f, val) {
  let input;
  if (f.type === 'select') {
    input = h('select', { name: f.name }, (f.options || []).map((o) => h('option', { value: o[0], selected: String(o[0]) === String(val ?? f.default ?? '') }, o[1])));
  } else if (f.type === 'textarea') input = h('textarea', { name: f.name, rows: f.rows || 3 }, val ?? '');
  else if (f.type === 'checkbox') input = h('input', { type: 'checkbox', name: f.name, checked: !!val });
  else input = h('input', { type: f.type || 'text', name: f.name, value: val ?? f.default ?? '', step: f.step, min: f.min, required: f.required, placeholder: f.placeholder, autocomplete: 'off' });
  return h('label', { class: 'f' + (f.full ? ' full' : '') }, f.label + (f.required ? ' *' : ''), input, f.hint ? h('small', {}, f.hint) : null);
}

/** fields: [{name,label,type,options,required,full,hint,step}] — onSubmit(data) may throw to show an error. */
export function formModal({ title, fields, initial = {}, submit = 'Save', onSubmit, wide, extra }) {
  const err = h('div', { class: 'err full', role: 'alert' });
  const btn = h('button', { class: 'primary', type: 'submit' }, submit);
  let m;
  const form = h('form', {
    class: 'grid', novalidate: false,
    onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      const data = {};
      for (const f of fields) {
        const el = form.elements[f.name];
        data[f.name] = f.type === 'checkbox' ? (el.checked ? 1 : 0) : f.type === 'number' ? (el.value === '' ? null : Number(el.value)) : el.value;
      }
      try { await onSubmit(data); m.close(); } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    },
  }, fields.map((f) => fieldEl(f, initial[f.name])), extra || null, err,
  h('div', { class: 'actions full' }, h('button', { type: 'button', onclick: () => m.close() }, 'Cancel'), btn));
  m = modal(title, form, { wide });
  return m;
}

export function confirmBox(title, message, onYes, yes = 'Confirm', danger = false) {
  let m;
  const err = h('div', { class: 'err' });
  m = modal(title, h('div', {}, h('p', {}, message), err, h('div', { class: 'actions' },
    h('button', { onclick: () => m.close() }, 'Cancel'),
    h('button', { class: danger ? 'primary danger' : 'primary', onclick: async () => { try { await onYes(); m.close(); } catch (e) { err.textContent = e.message; } } }, yes))));
}

export const opts = (arr, blank) => [...(blank ? [['', blank]] : []), ...arr];
export const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast('Link copied'); } catch { prompt('Copy this link:', text); } };

export function table(cols, rows, { onRow, empty = 'Nothing here yet.' } = {}) {
  if (!rows.length) return h('div', { class: 'empty' }, empty);
  return h('div', { class: 'tablewrap' }, h('table', {},
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.num ? 'num' : '' }, c.h)))),
    h('tbody', {}, rows.map((r) => h('tr', { class: onRow ? 'click' : '', onclick: onRow ? () => onRow(r) : null },
      cols.map((c) => h('td', { class: c.num ? 'num' : '' }, c.f(r))))))));
}
