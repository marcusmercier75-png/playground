# HVAC Replacement CRM

A CRM built around the fixed-price HVAC replacement model in *HVAC Replacement Platform: Overview*:
a customer sends the old unit's details and photos, you send back **one price**, a vetted local installer does the job, the customer pays once.

Zero npm dependencies. Node 22.13+ and SQLite (built in). One process, one database file (`data/crm.db`).

```bash
npm run demo        # starts on http://127.0.0.1:3000 with sample data, no login, dry-run messaging
npm test            # 11 end-to-end tests (pricing, full job lifecycle, webhooks, security)
```

For real use: `cp .env.example .env`, set `APP_PASSWORD`, then `npm start`.

## What's in it

| You asked for | Where it lives |
|---|---|
| **Quotes** | *Job → Quote*. Remote-quote engine: equipment + installer labor + permit/haul-away + parts + surprise set-aside + our fee, all looked up from your price list (`server/pricing.js`). Manual adjust per line, add-on quotes for ductwork/electrical/gas/size changes, expiry, customer approval page (`/q/<token>`) that hides your fee and set-aside. |
| **Invoices & payments** | *Job → Billing*. Invoice accepted quotes, send by text/email, customer page (`/i/<token>`), record checks/ACH/cash, optional Stripe card payments with signed webhook, partial payments, job auto-moves to **Paid**. Installer payouts and per-job margin. |
| **Text** | Two-way SMS via Twilio. Threaded per contact, inbound replies, STOP/START opt-out honoured, templates with `{{placeholders}}`. |
| **Email** | Send via Resend; inbound via webhook (`/webhooks/email`). Same threads as texts. |
| **Calls** | Click-to-call (rings your phone, then bridges to the customer), inbound calls forwarded and logged, manual call log with notes. |
| **Calendar** | Month view, installs / short checks / other, installer assignment. Booking an install moves the job to *Installer scheduled*. Optional `.ics` feed for Google/Apple Calendar. |
| **Project stages** | Pipeline board (drag cards): New request → Needs info/check → Quoted → Approved → Installer scheduled → In progress → Completed → Paid (+ Lost with reason). Full history per job, auto-created tasks. |
| **Intake** | Public form at `/request`: customer uploads the label photo and the space photo. Missing label photo or system type lands in *Needs info*. |
| **The number to watch** | Dashboard compares the surprise set-aside you quoted vs. what jobs actually cost, so you can tune it with real data. |

Also: accounts (property managers, investors, agents, HVAC companies, homeowners) with contacts and properties, installers with license numbers and areas, tasks, search, dark mode, mobile layout.

## Works before you connect anything

Without provider keys every channel runs in **dry-run**: messages are recorded in the thread (marked `dry-run`) but nothing leaves the machine. Add keys to `.env` when ready (`Price list & settings → Integrations` shows what's live):

- **Twilio** (`TWILIO_*`, `STAFF_PHONE`): point the number's SMS webhook at `<PUBLIC_URL>/webhooks/twilio/sms` and voice at `/webhooks/twilio/voice`.
- **Resend** (`RESEND_API_KEY`, `EMAIL_FROM`): inbound routing → `<PUBLIC_URL>/webhooks/email?secret=<INBOUND_EMAIL_SECRET>` (JSON `{from,to,subject,text}`).
- **Stripe** (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`): webhook `/webhooks/stripe`, event `checkout.session.completed`.

## Before you run real customers through it

1. **Replace the sample prices** (Price list & settings). The seeded equipment, labor and permit numbers are placeholders.
2. **Set `APP_PASSWORD`** and host it behind HTTPS (`HOST=0.0.0.0`, `PUBLIC_URL=https://…`). With no password it only listens on localhost and warns on start.
3. **Texting compliance:** US carriers require A2P 10DLC registration for business texting, and you need customer consent. The CRM stores opt-outs, but consent records are on you.
4. **Licensing:** the overview flags that rules on who may sell/install HVAC differ by state. The installer record has a license field; the CRM doesn't enforce it.
5. **Back up `data/crm.db`** (and `data/uploads/`). It's a single SQLite file.

## Known limits (v1)

- Single shared login (no per-user roles or audit trail by person).
- Customer photos sent by MMS reply are noted in the message but not downloaded; the `/request` form is the supported photo path.
- Reading the label photo is manual (a person enters size/type/age), as the overview suggests starting. The quote itself is automatic once the facts are entered.
- No automated follow-up sequences (e.g. nudge before a quote expires) yet. Dashboard flags expiring quotes and stale jobs instead.
- Calendar is month view only; the `.ics` feed is read-only.

## Layout

```
server/  app.js (router/auth/static) · api.js (staff API) · public.js (customer pages + webhooks)
         pricing.js (quote engine) · services.js (messaging, invoices, stage logic) · providers.js · db.js
web/     index.html · app.js (shell, dashboard, pipeline) · job.js · comms.js · people.js · calendar.js · pricing.js · lib.js
test/    crm.test.js
```
