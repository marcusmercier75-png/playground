// Get-a-price form: upload photos first (raw file posts), then submit the JSON.
const form = document.getElementById('req');
if (form) {
  const role = document.getElementById('role');
  const companyRow = document.getElementById('companyRow');
  const syncRole = () => { companyRow.hidden = role.value === 'homeowner'; };
  role.addEventListener('change', syncRole);
  const wanted = new URLSearchParams(location.search).get('role');
  if (wanted && [...role.options].some((o) => o.value === wanted)) role.value = wanted;
  syncRole();

  const msg = document.getElementById('msg');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (!form.reportValidity()) return;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const fd = new FormData(form);
      const data = Object.fromEntries(fd);
      data.consent = fd.get('consent') ? 'yes' : '';
      data.urgency = fd.get('urgency') ? 'same_day' : 'scheduled';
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
      const done = document.createElement('div');
      done.className = 'card';
      done.innerHTML = '<h2 style="font-size:1.6rem">Thanks. We have your details.</h2><p class="muted" style="margin-top:12px">We will match your unit and send your fixed price by text or email. If something in your photos needs a closer look, we will say so first.</p>';
      form.replaceWith(done);
      done.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false; btn.textContent = 'Request my price';
    }
  });
}
