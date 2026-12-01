// Public marketing website: static HTML in /site with shared header/footer and a few settings-driven values.
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from './pricing.js';
import { esc } from './public.js';

const PAGES = { '/': 'index', '/how-it-works': 'how-it-works', '/who-its-for': 'who-its-for', '/faq': 'faq', '/get-a-price': 'get-a-price' };
const CUR = { 'how-it-works': 'how', 'who-its-for': 'who', faq: 'faq', 'get-a-price': 'price' };

export function registerSite(app) {
  const read = (f) => fs.readFileSync(path.join(app.siteDir, f), 'utf8');

  function render(name) {
    const s = getSettings(app.db);
    const phoneDigits = String(s.site_phone || '').replace(/[^\d+]/g, '');
    const contact = [
      s.site_phone ? `<a href="tel:${esc(phoneDigits)}">${esc(s.site_phone)}</a>` : '',
      s.site_email ? `<a href="mailto:${esc(s.site_email)}">${esc(s.site_email)}</a>` : '',
    ].filter(Boolean).join(' · ');
    const vars = {
      company: esc(s.company_name), area: esc(s.site_area || 'your area'), year: String(new Date().getFullYear()),
      contact_html: contact || '<span>Contact details coming soon</span>',
      cur_how: '', cur_who: '', cur_faq: '', cur_price: '',
      [`cur_${CUR[name] || 'none'}`]: 'aria-current="page"',
    };
    return read(`${name}.html`)
      .replace(/<!--include (\w+)-->/g, (_, n) => read(`_${n}.html`))
      .replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
  }

  for (const [route, name] of Object.entries(PAGES)) {
    app.route('GET', route, ({ html }) => html(render(name)), { public: true });
  }
  app.route('GET', '/robots.txt', ({ text }) => text('User-agent: *\nAllow: /\nDisallow: /p/\nDisallow: /q/\nDisallow: /i/\nDisallow: /app\n'), { public: true });
}
