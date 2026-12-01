// Public marketing website: HTML in /site, assembled with shared header/footer, SEO head, FAQ and settings values.
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from './pricing.js';
import { esc } from './public.js';
import { PAGES, HOME_FAQ, faqHtml, headHtml, sitemapXml } from './seo.js';

export function registerSite(app) {
  const read = (f) => fs.readFileSync(path.join(app.siteDir, f), 'utf8');

  function render(page) {
    const s = getSettings(app.db);
    const phone = String(s.site_phone || '').trim(), email = String(s.site_email || '').trim();
    const phoneTel = phone.replace(/[^\d+]/g, '');
    const contact = [phone ? `<a href="tel:${esc(phoneTel)}">${esc(phone)}</a>` : '', email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : ''].filter(Boolean).join(' · ');
    const crumbs = page.path === '/' || page.noindex ? '' : `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${page.parent ? ` <span aria-hidden="true">/</span> <a href="${page.parent}">${esc(PAGES.find((p) => p.path === page.parent).crumb)}</a>` : ''} <span aria-hidden="true">/</span> <span aria-current="page">${esc(page.crumb || page.title)}</span></nav>`;
    const vars = {
      company: esc(s.company_name), year: String(new Date().getFullYear()),
      area: esc(s.site_area || ''), serving: s.site_area ? ` Serving ${esc(s.site_area)}.` : '',
      contact_html: contact || '<span>Contact details coming soon</span>',
      call_html: phone ? `<a class="btn ghost" href="tel:${esc(phoneTel)}">Call ${esc(phone)}</a>` : '',
      crumbs_html: crumbs,
    };
    const head = headHtml(page, { company: s.company_name, baseUrl: app.publicUrl, phone, email, area: s.site_area });
    return read(`${page.file}.html`)
      .replace('<!--head-->', head)
      .replace(/<!--include (\w+)-->/g, (_, n) => read(`_${n}.html`))
      .replace('<!--faq all-->', faqHtml())
      .replace('<!--faq home-->', faqHtml(HOME_FAQ))
      .replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
  }

  for (const page of PAGES) app.route('GET', page.path, ({ html }) => html(render(page)), { public: true });
  app.route('GET', '/sitemap.xml', ({ text }) => text(sitemapXml(app.publicUrl), 'application/xml; charset=utf-8'), { public: true });
  app.route('GET', '/robots.txt', ({ text }) => text(`User-agent: *\nAllow: /\nDisallow: /p/\nDisallow: /q/\nDisallow: /i/\nDisallow: /app\nDisallow: /api/\nDisallow: /thanks\n\nSitemap: ${app.publicUrl}/sitemap.xml\n`), { public: true });
}
