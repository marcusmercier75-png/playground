import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeEq } from './providers.js';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.heic': 'image/heic', '.pdf': 'application/pdf', '.ico': 'image/x-icon',
};
export const mimeFor = (f) => MIME[path.extname(f).toLowerCase()] || 'application/octet-stream';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
};

// Public pages (site, portal, quote/invoice links) may load Google Fonts; the staff app may not.
export const PUBLIC_CSP = "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'";

export function createApp({ db, env, root, dataDir }) {
  const routes = [];
  const webDir = path.join(root, 'web');
  const siteDir = path.join(root, 'site');
  const uploadDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });

  const secret = (() => {
    if (env.SESSION_SECRET) return env.SESSION_SECRET;
    if (dataDir === ':memory:') return crypto.randomBytes(32).toString('hex');
    const f = path.join(dataDir, 'secret.key');
    try { return fs.readFileSync(f, 'utf8'); } catch {
      const s = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(f, s, { mode: 0o600 });
      return s;
    }
  })();
  const sign = (v) => crypto.createHmac('sha256', secret).update(v).digest('hex');
  const makeSession = () => { const exp = Date.now() + 30 * 864e5; return `${exp}.${sign(String(exp))}`; };
  const validSession = (c) => {
    if (!c) return false;
    const [exp, sig] = c.split('.');
    return !!sig && Number(exp) > Date.now() && safeEq(sign(exp), sig);
  };

  const app = {
    db, env, root, dataDir, uploadDir, secret,
    publicUrl: (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
    route(method, pattern, handler, opts = {}) {
      const keys = [];
      const re = new RegExp('^' + pattern.replace(/:([a-z_]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
      routes.push({ method, re, keys, handler, ...opts });
    },
  };

  const html = (body, status = 200) => ({ status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PUBLIC_CSP }, body });
  const redirect = (url, status = 303) => ({ status, headers: { Location: url }, body: '' });
  const text = (body, type = 'text/plain; charset=utf-8', status = 200) => ({ status, headers: { 'Content-Type': type }, body });

  async function readBody(req, limit) {
    const chunks = []; let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > limit) throw new HttpError(413, 'Request too large');
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }

  function serveFile(res, file, extra = {}) {
    const st = fs.statSync(file);
    res.writeHead(200, { 'Content-Type': mimeFor(file), 'Content-Length': st.size, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS, ...extra });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, headers, body) => { res.writeHead(status, { ...SECURITY_HEADERS, ...headers }); res.end(body); };
    try {
      const url = new URL(req.url, 'http://x');
      const pathname = decodeURIComponent(url.pathname);
      const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));
      const authed = !env.APP_PASSWORD || validSession(cookies.crm);

      let match = null, params = {};
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(pathname);
        if (m) { match = r; r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]))); break; }
      }

      if (!match) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(404, 'Not found');
        if (pathname.startsWith('/uploads/')) {
          const f = path.join(uploadDir, path.basename(pathname));
          if (fs.existsSync(f)) return serveFile(res, f, { 'Content-Disposition': 'inline' });
          throw new HttpError(404, 'Not found');
        }
        if (pathname.startsWith('/api/')) throw new HttpError(404, 'Not found');
        // Staff app lives under /app; everything else static is the public site's assets.
        const isApp = pathname === '/app' || pathname.startsWith('/app/');
        const base = isApp ? webDir : siteDir;
        const rel = isApp ? (pathname === '/app' || pathname === '/app/' ? 'index.html' : pathname.slice(5)) : pathname.slice(1);
        const f = path.resolve(base, rel);
        if (rel && !rel.startsWith('_') && f.startsWith(base + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('.html'))
          return serveFile(res, f, isApp ? {} : { 'Content-Security-Policy': PUBLIC_CSP });
        if (isApp && f.startsWith(base + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) return serveFile(res, f);
        throw new HttpError(404, 'Not found');
      }

      if (!match.public && !authed) throw new HttpError(401, 'Login required');

      const raw = await readBody(req, match.maxBody || 1024 * 1024);
      const contentType = (req.headers['content-type'] || '').split(';')[0].trim();
      let body = {};
      if (!match.rawBody && raw.length) {
        if (contentType === 'application/json') {
          try { body = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
        } else if (contentType === 'application/x-www-form-urlencoded') {
          body = Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
        }
      }
      // Authenticated state-changing API calls must be JSON (blocks cross-site form posts).
      if (!match.public && req.method !== 'GET' && !match.rawBody && raw.length && contentType !== 'application/json')
        throw new HttpError(415, 'JSON required');

      const ctx = {
        req, res, params, body, raw, authed, app, db, env, url,
        query: Object.fromEntries(url.searchParams),
        ip: req.socket.remoteAddress,
        html, redirect, text,
        setCookie(v, maxAge) {
          res.setHeader('Set-Cookie', `crm=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${/^https:/.test(app.publicUrl) ? '; Secure' : ''}`);
        },
        makeSession,
      };
      const out = await match.handler(ctx);
      if (out === undefined) return send(204, {}, '');
      if (out && out.status && out.headers) return send(out.status, out.headers, out.body);
      send(200, { 'Content-Type': 'application/json' }, JSON.stringify(out));
    } catch (e) {
      let status = e.status || 500, msg = e.message;
      if (String(e.code || '').startsWith('ERR_SQLITE')) {
        status = /FOREIGN KEY/i.test(msg) ? 409 : 400;
        if (status === 409) msg = 'This record is in use by other records and cannot be deleted.';
        else if (/NOT NULL/i.test(msg)) msg = 'Missing required field: ' + (msg.match(/\.([a-z_]+)$/i)?.[1] || msg);
        else if (/UNIQUE/i.test(msg)) msg = 'That value already exists.';
      }
      if (status === 500) console.error(e);
      const accept = req.headers.accept || '';
      if (!res.headersSent) {
        if (accept.includes('text/html') && !String(req.url).startsWith('/api/'))
          send(status, { 'Content-Type': 'text/html; charset=utf-8' }, `<!doctype html><meta charset=utf-8><title>Error</title><body style="font:16px system-ui;padding:2rem"><h1>${status}</h1><p>${String(msg).replace(/[<&]/g, '')}</p>`);
        else send(status, { 'Content-Type': 'application/json' }, JSON.stringify({ error: status === 500 ? 'Server error' : msg }));
      }
    }
  });

  app.siteDir = siteDir;
  app.server = server;
  return app;
}
