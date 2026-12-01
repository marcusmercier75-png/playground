// External providers: Twilio (SMS + calls), Resend (email), Stripe (card payments).
// Every sender degrades to a "dry-run" that only logs, so the CRM is fully usable before any keys exist.
import crypto from 'node:crypto';

export const configured = (env) => ({
  sms: !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM),
  calls: !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM && env.STAFF_PHONE),
  email: !!(env.RESEND_API_KEY && env.EMAIL_FROM),
  stripe: !!env.STRIPE_SECRET_KEY,
  stripe_webhook: !!env.STRIPE_WEBHOOK_SECRET,
  login: !!env.APP_PASSWORD,
});

export function toE164(p) {
  if (!p) return null;
  const s = String(p).trim();
  const d = s.replace(/\D/g, '');
  if (s.startsWith('+') && d.length >= 8) return '+' + d;
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d.startsWith('1')) return '+' + d;
  return null;
}

async function twilio(env, pathPart, form) {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/${pathPart}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(form),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message || `Twilio error ${res.status}`);
  return json;
}

export async function sendSms(env, to, body) {
  const e164 = toE164(to);
  if (!e164) throw new Error('Contact has no valid phone number');
  if (!configured(env).sms) return { status: 'dry-run', id: null, from: env.TWILIO_FROM || '' };
  const form = { To: e164, From: env.TWILIO_FROM, Body: body };
  if (env.PUBLIC_URL && /^https:/.test(env.PUBLIC_URL)) form.StatusCallback = `${env.PUBLIC_URL}/webhooks/twilio/sms-status`;
  const j = await twilio(env, 'Messages.json', form);
  return { status: j.status || 'queued', id: j.sid, from: env.TWILIO_FROM };
}

export async function sendEmail(env, { to, subject, text }) {
  if (!to) throw new Error('Contact has no email address');
  if (!configured(env).email) return { status: 'dry-run', id: null, from: env.EMAIL_FROM || '' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.message || `Email provider error ${res.status}`);
  return { status: 'sent', id: j.id, from: env.EMAIL_FROM };
}

/** Click-to-call: Twilio rings the staff phone first, then bridges to the customer. */
export async function startCall(env, { to, logId }) {
  const e164 = toE164(to);
  if (!e164) throw new Error('Contact has no valid phone number');
  if (!configured(env).calls) return { status: 'dry-run', id: null };
  if (!env.PUBLIC_URL || !/^https:/.test(env.PUBLIC_URL)) throw new Error('Calls need PUBLIC_URL set to a public https address so Twilio can reach this server');
  const bridge = `${env.PUBLIC_URL}/webhooks/twilio/bridge?to=${encodeURIComponent(e164)}`;
  const j = await twilio(env, 'Calls.json', {
    To: toE164(env.STAFF_PHONE), From: env.TWILIO_FROM, Url: bridge, Method: 'POST',
    StatusCallback: `${env.PUBLIC_URL}/webhooks/twilio/call-status?log=${logId}`, StatusCallbackEvent: 'completed',
  });
  return { status: j.status || 'queued', id: j.sid };
}

export function verifyTwilioSignature(env, fullUrl, params, signature) {
  if (!env.TWILIO_AUTH_TOKEN || !signature) return false;
  const data = fullUrl + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', env.TWILIO_AUTH_TOKEN).update(data).digest('base64');
  return safeEq(expected, signature);
}

export async function createCheckout(env, { amountCents, description, invoiceId, customerEmail, successUrl, cancelUrl }) {
  const form = new URLSearchParams({
    mode: 'payment',
    success_url: successUrl,
    cancel_url: cancelUrl,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(amountCents),
    'line_items[0][price_data][product_data][name]': description,
    'metadata[invoice_id]': String(invoiceId),
    'payment_intent_data[metadata][invoice_id]': String(invoiceId),
  });
  if (customerEmail) form.set('customer_email', customerEmail);
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error?.message || `Stripe error ${res.status}`);
  return { url: j.url, id: j.id };
}

export function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  if (!parts.t || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest('hex');
  return safeEq(expected, parts.v1);
}

export function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
