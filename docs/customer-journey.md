# Customer journey, messaging and SEO plan

Everything customers read is written from the business overview. **If it is not in the overview, it is not claimed.**
There are no review counts, project totals, warranties, "guaranteed" or "free" claims. Add them only once they are true
(see "Proof to earn" below). A test (`copy guard` in `test/journey.test.js`) fails the build if banned claims appear.

## Who we write for

| Persona | Moment | What they need to hear | Landing page |
|---|---|---|---|
| Homeowner / tenant / buyer, system down | Urgent, stressed, searching on a phone | "A price that won't change, without waiting for a visit." | `/homeowners`, `/get-a-price?urgent=1` |
| Property manager | Tenant complaint, repeat buyer | "One company to call. A known price before you approve." | `/property-managers` |
| Investor | Budgeting a capex line | "Costs you can plan around. No surprise bills." | `/real-estate-investors` |
| Agent | Inspection found an old system, deal at risk | "A firm price quickly so the sale doesn't stall." | `/real-estate-agents` |
| HVAC company | Wants steady work | "Jobs with the price already agreed. You install." | `/hvac-installers` |

## The journey visual

Home page and `/how-it-works` open with a four-step illustrated path (`site/_journey.html`): **You need a system replaced → Send a picture of the unit → Confirm the size and where it sits (photos of the whole way to the unit and its location) → We send your remote, guaranteed price**, then approve, install, pay once. Icons are inline SVG (no image files, aria-hidden), the dotted line turns vertical on phones, and a test checks the four steps stay in order.

"Guaranteed" is the owner's wording for the fixed price. It is only used as "guaranteed price", always next to "like-for-like replacement", because extras (ductwork, electrical, gas line, size/type change, moving the unit) are quoted separately. Any other guarantee is still blocked by the copy-guard test.

## Journey stages

| Stage | Customer's question | Touchpoint | Key message | Automated? | Measure |
|---|---|---|---|---|---|
| **Aware** | "My system died. What now?" | Search, referral, property manager / agent link | Fixed price, no visit | Site SEO | Organic visits to cost + audience pages |
| **Consider** | "Can I trust this? What's the catch?" | Home, How it works, What it costs, FAQ | Mechanism proof: price list lookup, agreed installer rates, built-in cushion, extras quoted separately | Static | Scroll to CTA, FAQ opens |
| **Request** | "How much work is this?" | `/get-a-price` (3 required blocks, photos optional) | "Three photos and your address are all we need" | Form | Form starts → submits |
| **Acknowledge** | "Did it go through?" | `/thanks`, instant text + email | What happens next, project link, STOP language | **On by default** | Time to first reply |
| **Quote** | "Is the price fair? Will it change?" | Text/email → project page | One price, what's included, what's separate, expiry date | Manual send, reminder rule | Quote approval rate |
| **Decide** | "What if I wait?" | Expiry reminder (day before) | Prices can change after the date | Rule (off) | Approvals after reminder |
| **Commit** | "What am I signing?" | Agreement on project page | Plain-language scope and exclusions | Rule (off) | Time quote→signature |
| **Deliver** | "When are they coming?" | Install confirmation, day-before reminder, project page | Date, access reminder | Rules (off), quiet hours 8pm–8am | No-shows, reschedules |
| **Pay** | "Is this what I approved?" | Invoice on project page | "The price is the one you approved" | Rule (off) | Days to pay |
| **Advocate** | "Anything not right?" | Install-done text, thank-you, review request | Invite problems first, then reviews | Rules (off) | Reviews collected, referrals |

Only the instant acknowledgement is on by default, because the customer just asked and agreed to be contacted.
Turn the rest on under **Automations** once you have read the wording.

## Copy principles used

- **Lead with the outcome and the objection.** "HVAC replacement. One price that won't change." beats a description of the service.
- **Plain words, short sentences, active voice.** No jargon (no "load calculation" without saying why it matters).
- **One job per page, one primary action.** "Get my fixed price" everywhere; secondary actions are quiet.
- **Prove it with the mechanism, not adjectives.** We have no stats yet, so we show *how* the price is built.
  True numbers we can use: 3 photos, 1 price, 0 sales visits, 1 point of contact.
- **Answer the scary question early.** "Will the price change?" is on the home page and in the first text.
- **Reduce friction.** Required: address, ZIP, name, phone, consent. Everything else optional. Photos can be added later from the project page.
- **Reassure at the moment of doubt.** Micro-copy under the CTA and the submit button; "Just text us back."
- **Urgency without pressure.** A clear "system down" path, and honest note that same-day jobs cost more.
- **Style reference.** Structure and tone patterns were learned from a competing category site (short calm headline, label + title + sentence
  feature triplets, number strips, minimal form with SMS consent wording, cost/FAQ/contractor pages).
  Words and proof points were not copied.

## SEO plan

**Implemented**

- One topic per URL, one `<h1>` per page, unique `<title>` (<=65 chars) and meta description (<=165 chars). Tests enforce all of it.
- Keyword map:

  | Page | Primary intent |
  |---|---|
  | `/` | fixed-price HVAC replacement |
  | `/hvac-replacement-cost` | how much does HVAC replacement cost |
  | `/how-it-works` | how to replace HVAC without a sales visit |
  | `/faq` | HVAC replacement questions (FAQ rich results) |
  | `/property-managers`, `/real-estate-investors`, `/real-estate-agents`, `/homeowners` | HVAC replacement for [audience] |
  | `/hvac-installers` | recruiting installers |

- Canonical URLs, Open Graph + Twitter cards, `og.png` share image, favicon, theme colour.
- Structured data: `HVACBusiness` (phone, email, area from settings), `FAQPage` generated from the same data as the visible FAQ,
  `BreadcrumbList` on inner pages. Test asserts the schema matches what is on the page.
- `sitemap.xml` generated from the page list; `robots.txt` blocks the app, API, portal, quote and invoice links.
  Private pages carry `noindex`.
- Internal linking: every indexable page is linked from at least one other page (orphan test). Breadcrumbs on inner pages.
- Mobile-first layout, no horizontal overflow, font `display=swap`, no third-party trackers or scripts.
- `/thanks` is its own URL (noindex) so conversions can be counted.

**Set before launch** (Price list & settings): company name, phone, email, service area, and `PUBLIC_URL` in the environment so canonical URLs,
sitemap and share cards point at the real domain.

**Next, in order of impact**

1. Claim and complete a Google Business Profile for the service area; keep name/phone identical to the site.
2. Add real service-area pages (one per city/county you actually serve), each with the local permit and labor context.
3. Earn proof, then publish it (below).
4. Add privacy-friendly analytics and count `/get-a-price` → `/thanks`.
5. Ask partners (property managers, agents, installers) to link to their audience page.
6. Regenerate `site/og.png` if the company name changes.

## Proof to earn (then add to the site)

Collect these from real jobs. The "review request" automation and `review_link` setting are ready for the first one.

- Customer reviews and short quotes, with permission.
- Real counts ("replacements completed") once there are enough to mean something.
- Warranty terms, once written into the agreement.
- Licensing and insurance statements, once verified for your state.
- A "set-aside covered surprises on X of Y jobs" statistic, from the dashboard, once the sample is meaningful.

## Legal and compliance notes

- Privacy Policy and Terms are **templates**, not legal advice. Have them reviewed.
- Business texting needs carrier registration (A2P 10DLC) and recorded consent. The form records consent; first text includes STOP language; STOP/START are honoured.
- State rules on who may sell and install HVAC vary. Confirm before launch.
