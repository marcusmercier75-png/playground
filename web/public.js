// Request form: upload photos first (raw file posts), then submit the JSON.
const form = document.getElementById('req');
if (form) {
  const msg = document.getElementById('msg');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; msg.textContent = 'Sending…';
    try {
      const data = Object.fromEntries(new FormData(form));
      for (const name of ['label_photo', 'space_photo']) {
        const f = form.elements[name].files[0];
        delete data[name];
        if (!f) continue;
        if (f.size > 10 * 1024 * 1024) throw new Error('Photos must be under 10 MB.');
        const r = await fetch(form.dataset.upload, { method: 'POST', headers: { 'Content-Type': f.type || 'image/jpeg' }, body: f });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Photo upload failed');
        data[name] = j.url;
      }
      const r = await fetch('/public/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Something went wrong');
      form.replaceWith(Object.assign(document.createElement('p'), { className: 'ok', textContent: "Thanks — we've got your details. We'll text you your fixed price shortly." }));
    } catch (err) {
      msg.textContent = err.message; btn.disabled = false;
    }
  });
}
