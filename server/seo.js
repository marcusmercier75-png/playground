// SEO + content data for the public site: one source of truth for page metadata and FAQ text,
// so the visible page, the <title>/<meta>, the sitemap and the structured data can never disagree.

export const PAGES = [
  { path: '/', file: 'index', title: 'HVAC Replacement at One Fixed Price', desc: 'Know the full cost of your new furnace, AC or heat pump before anyone visits. Send three photos, get one fixed price, and approve it online.' },
  { path: '/how-it-works', file: 'how-it-works', crumb: 'How it works', title: 'How Fixed-Price HVAC Replacement Works', desc: 'Send photos of your old unit, get one fixed price, approve it online, and a vetted local installer does the job. Every step explained.' },
  { path: '/hvac-replacement-cost', file: 'hvac-replacement-cost', crumb: 'What it costs', title: 'How Much Does HVAC Replacement Cost?', desc: 'What sets the price of a new furnace, AC or heat pump: system type, size, efficiency, access, area and timing. Plus what a complete price includes.' },
  { path: '/faq', file: 'faq', crumb: 'FAQ', title: 'HVAC Replacement FAQ', desc: 'Answers about fixed-price HVAC replacement: what is included, what costs extra, how we price without a visit, and who installs.' },
  { path: '/get-a-price', file: 'get-a-price', crumb: 'Get your price', title: 'Get Your Fixed HVAC Replacement Price', desc: 'Tell us about your old unit and add three photos: the unit, where it sits and the way to it. We send back one fixed price. No sales visit.' },
  { path: '/who-its-for', file: 'who-its-for', crumb: 'Who it\'s for', title: 'Who We Serve', desc: 'Fixed-price HVAC replacement for property managers, real estate investors, agents, homeowners and HVAC companies.' },
  { path: '/property-managers', file: 'property-managers', crumb: 'Property managers', parent: '/who-its-for', title: 'HVAC Replacement for Property Managers', desc: 'When a tenant\'s system dies, get one fixed price to replace it and a local installer booked. One company to call for every property.' },
  { path: '/real-estate-investors', file: 'real-estate-investors', crumb: 'Real estate investors', parent: '/who-its-for', title: 'HVAC Replacement for Real Estate Investors', desc: 'Replacement costs you can plan around. One fixed price before you approve, and no surprise bills halfway through the job.' },
  { path: '/real-estate-agents', file: 'real-estate-agents', crumb: 'Real estate agents', parent: '/who-its-for', title: 'HVAC Replacement for Real Estate Agents', desc: 'An inspection found an old system? Get a firm replacement price quickly so the sale does not stall.' },
  { path: '/homeowners', file: 'homeowners', crumb: 'Homeowners', parent: '/who-its-for', title: 'Replace Your Furnace or AC at One Fixed Price', desc: 'No salesperson visit, no bidding, no surprise charges. Send three photos and your address and get one price to replace your system.' },
  { path: '/hvac-installers', file: 'hvac-installers', crumb: 'HVAC installers', parent: '/who-its-for', title: 'Install HVAC Replacements With the Price Set', desc: 'HVAC companies: steady replacement jobs with the price already agreed. You install. We handle quoting, scheduling and customer contact.' },
  { path: '/privacy', file: 'privacy', crumb: 'Privacy Policy', title: 'Privacy Policy', desc: 'How we collect, use and protect your information, and how to opt out of texts and email.' },
  { path: '/terms', file: 'terms', crumb: 'Terms of Service', title: 'Terms of Service', desc: 'The terms for using our site and requesting a fixed-price HVAC replacement quote.' },
  { path: '/thanks', file: 'thanks', title: 'Request Received', desc: 'We have your request. Here is what happens next, and how we will send you your fixed HVAC replacement price.', noindex: true },
];

export const FAQ = [
  { group: 'The basics', items: [
    { id: 'repairs', q: 'Do you do repairs?', a: 'No. We replace whole heating and cooling systems and nothing else.' },
    { id: 'no-visit', q: 'How can you price a replacement without visiting?', a: 'We build your price from a short list of facts: a photo of the unit and its label (model, size and age), the type of system and where it sits, photos of the space around it and the way to it, and your address. We look up each piece on a price list and add them up. A quote is a lookup, not a guess.' },
    { id: 'price-change', q: 'Will the price change after I approve it?', a: 'No. The price for the replacement is set before the work starts and does not change. We build a cushion into every price for small surprises on a like-for-like swap. Bigger items, such as ductwork or electrical work, are quoted separately and need your approval before any work.' },
    { id: 'who-installs', q: 'Who installs my new system?', a: 'A local installer we have already checked. We book them, confirm the date and stay your single point of contact from request to finished install.' },
    { id: 'what-to-send', q: 'What do I need to send?', a: 'A photo of the unit and its label, the type of system and where it sits (attic, closet, roof or crawlspace), photos of where it sits and the way to it from the door, and the property address. If the label is unclear, we check it before we quote.' },
  ] },
  { group: 'What is in the price', items: [
    { id: 'included', q: 'What does the price cover?', a: 'A 1:1 replacement: the old system comes out and a new system of the same size and type goes in, using your existing ductwork and connections. That includes the new unit, installer labor, the permit and haul-away of the old unit, and small parts including the pad and thermostat.' },
    { id: 'extra', q: 'What costs extra?', a: 'These are quoted separately and approved by you before any work: ductwork repair or replacement, electrical upgrades, gas line changes, changing the system\'s size or type, and moving the unit to a new location.' },
    { id: 'size-type', q: 'Can I change the size or type of the system?', a: 'Yes, but it is quoted separately. We replace like for like unless you ask for a change, because changing the size needs a proper load calculation first.' },
    { id: 'problem-photos', q: 'What if my photos show a problem?', a: 'If we see damaged ductwork, an electrical problem or an access issue, we tell you before we quote and book a short check. Fixes like these are quoted as add-ons. The price for the replacement itself holds.' },
  ] },
  { group: 'Quotes and timing', items: [
    { id: 'expires', q: 'Does my quote expire?', a: 'Yes. Equipment prices change, so each quote is valid for a set number of days. The date is on your quote and on your project page.' },
    { id: 'same-day', q: 'Do same-day or busy-season jobs cost more?', a: 'Yes. Same-day or peak-season jobs cost more than scheduled ones. Your quote already includes whichever applies.' },
    { id: 'location', q: 'Why does it matter where the unit sits?', a: 'Hard access means more labor, and a roof job may need a crane. That is why we ask for photos of where the unit sits and the way to it.' },
  ] },
  { group: 'Agreement and payment', items: [
    { id: 'approve-sign', q: 'How do I approve and sign?', a: 'You get a private link to your project page. Approve your price, read and sign the service agreement online, and message us there. You do not need an account.' },
    { id: 'pay', q: 'When do I pay?', a: 'You pay once, after the install, using the invoice on your project page.' },
    { id: 'warranty', q: 'What about warranty and cancellation?', a: 'Those terms are written into the agreement you review before you sign, so you can read them first.' },
  ] },
];

export const HOME_FAQ = ['no-visit', 'price-change', 'who-installs', 'extra', 'repairs'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

export function faqHtml(ids) {
  const render = (items) => items.map((i) => `<details><summary>${esc(i.q)}</summary><div class="a"><p>${esc(i.a)}</p></div></details>`).join('');
  if (ids) return render(ids.map((id) => FAQ.flatMap((g) => g.items).find((i) => i.id === id)).filter(Boolean));
  return FAQ.map((g, n) => `<div class="faqgroup"${n === 0 ? ' style="margin-top:0"' : ''}><h2>${esc(g.group)}</h2>${render(g.items)}</div>`).join('');
}
export const faqLd = (items) => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map((i) => ({ '@type': 'Question', name: i.q, acceptedAnswer: { '@type': 'Answer', text: i.a } })) });

/** Everything that goes in <head>: title, description, canonical, social tags, structured data, fonts, CSS. */
export function headHtml(page, { company, baseUrl, phone, email, area }) {
  const full = page.path === '/' ? `${page.title} | ${company}` : `${page.title} | ${company}`;
  const url = baseUrl + (page.path === '/' ? '/' : page.path);
  const ld = [];
  if (!page.noindex) {
    ld.push({ '@context': 'https://schema.org', '@type': 'HVACBusiness', name: company, url: baseUrl + '/', description: 'Fixed-price replacement of whole heating and cooling systems, with a local installer we have already checked.',
      ...(phone ? { telephone: phone } : {}), ...(email ? { email } : {}), ...(area ? { areaServed: area } : {}), image: `${baseUrl}/og.png` });
    if (page.path !== '/') {
      const trail = [{ name: 'Home', url: baseUrl + '/' }];
      if (page.parent) { const p = PAGES.find((x) => x.path === page.parent); trail.push({ name: p.crumb, url: baseUrl + p.path }); }
      trail.push({ name: page.crumb || page.title, url });
      ld.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: trail.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.name, item: t.url })) });
    }
    if (page.path === '/faq') ld.push(faqLd(FAQ.flatMap((g) => g.items)));
    if (page.path === '/') ld.push(faqLd(HOME_FAQ.map((id) => FAQ.flatMap((g) => g.items).find((i) => i.id === id))));
  }
  return `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(page.desc)}">
<link rel="canonical" href="${esc(url)}">
${page.noindex ? '<meta name="robots" content="noindex,follow">' : '<meta name="robots" content="index,follow,max-image-preview:large">'}
<meta name="theme-color" content="#3f4e40">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(company)}"><meta property="og:title" content="${esc(full)}">
<meta property="og:description" content="${esc(page.desc)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(baseUrl)}/og.png">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(full)}"><meta name="twitter:description" content="${esc(page.desc)}"><meta name="twitter:image" content="${esc(baseUrl)}/og.png">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Figtree:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/site.css">
${ld.map((o) => `<script type="application/ld+json">${json(o)}</script>`).join('\n')}`;
}

export const sitemapXml = (baseUrl) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGES.filter((p) => !p.noindex).map((p) => `  <url><loc>${baseUrl}${p.path === '/' ? '/' : p.path}</loc></url>`).join('\n')}\n</urlset>\n`;
