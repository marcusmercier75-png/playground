// Get-a-price form: upload photos first (raw file posts), then submit the JSON.
const form = document.getElementById('req');
if (form) {
  const role = document.getElementById('role');
  const companyRow = document.getElementById('companyRow');
  const syncRole = () => { companyRow.hidden = role.value === 'homeowner'; companyRow.querySelector('input').disabled = role.value === 'homeowner'; };
  role.addEventListener('change', syncRole);
  const wanted = new URLSearchParams(location.search).get('role');
  if (wanted && [...role.options].some((o) => o.value === wanted)) role.value = wanted;
  syncRole();
  if (new URLSearchParams(location.search).get('urgent') === '1') { const u = document.getElementById('urgent'); if (u) u.checked = true; }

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
      const upload = async (f) => {
        if (f.size > 10 * 1024 * 1024) throw new Error('Photos must be under 10 MB.');
        const r = await fetch(form.dataset.upload, { method: 'POST', headers: { 'Content-Type': f.type || 'image/jpeg' }, body: f });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Photo upload failed');
        return j.url;
      };
      for (const name of ['label_photo', 'space_photo']) {
        const f = form.elements[name].files[0];
        delete data[name];
        if (f) data[name] = await upload(f);
      }
      delete data.path_photos;
      const route = [...form.elements.path_photos.files].slice(0, 6);
      if (route.length) data.path_photos = [];
      for (const f of route) data.path_photos.push(await upload(f));
      const r = await fetch('/public/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Something went wrong');
      location.href = '/thanks';
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false; btn.textContent = 'Request my price';
    }
  });
}

// Portal: upload a photo as soon as it is chosen, then reload the page.
document.querySelectorAll('input[data-photo]').forEach((input) => {
  input.addEventListener('change', async () => {
    const f = input.files[0];
    const st = input.closest('label').querySelector('.st');
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { st.style.color = 'var(--bad)'; st.textContent = 'Photos must be under 10 MB.'; return; }
    st.style.color = 'var(--muted)'; st.textContent = 'Uploading…';
    try {
      const r = await fetch(input.dataset.url + '?kind=' + encodeURIComponent(input.dataset.photo), { method: 'POST', headers: { 'Content-Type': f.type || 'image/jpeg' }, body: f });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Upload failed');
      location.href = input.dataset.next;
    } catch (e) { st.style.color = 'var(--bad)'; st.textContent = e.message; }
  });
});
