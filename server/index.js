import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { registerApi } from './api.js';
import { registerPublic } from './public.js';
import { registerSite } from './site.js';
import { registerPortal } from './portal.js';
import { runScheduled } from './services.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (no dependency).
try {
  for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env */ }

// Render (and similar hosts) expose the public address automatically.
process.env.PUBLIC_URL ||= process.env.RENDER_EXTERNAL_URL || '';

export function build(env = process.env, { dbFile, demo } = {}) {
  const dataDir = env.DATA_DIR || path.join(root, 'data');
  const db = openDb(dbFile ?? path.join(dataDir, 'crm.db'), { demo: demo ?? env.DEMO === '1' });
  const app = createApp({ db, env, root, dataDir });
  registerApi(app);
  registerPublic(app);
  registerPortal(app);
  registerSite(app);
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = build();
  const port = Number(process.env.PORT || 3000), host = process.env.HOST || '127.0.0.1';
  setInterval(() => { try { runScheduled(app, { quiet: true }); } catch (e) { console.error('scheduled job failed', e.message); } }, 60 * 60 * 1000).unref();
  app.server.listen(port, host, () => {
    console.log(`Swapped running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    if (!process.env.APP_PASSWORD) console.warn('WARNING: APP_PASSWORD is not set, so anyone who can reach this server can use the CRM. Set it before exposing the app.');
    if (!process.env.TWILIO_ACCOUNT_SID) console.log('Texts/calls: dry-run mode (set TWILIO_* to send for real).');
    if (!process.env.RESEND_API_KEY) console.log('Email: dry-run mode (set RESEND_API_KEY + EMAIL_FROM to send for real).');
    if (!process.env.STRIPE_SECRET_KEY) console.log('Card payments: off (set STRIPE_SECRET_KEY). You can still record payments manually.');
  });
}
