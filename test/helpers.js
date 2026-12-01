import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from '../server/index.js';

export async function startServer(extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-test-'));
  const env = { APP_PASSWORD: 'pw', PUBLIC_URL: 'http://localhost:0', DATA_DIR: dir, ...extraEnv };
  const app = build(env, { dbFile: ':memory:', demo: false });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let cookie = '';
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method, redirect: 'manual',
      headers: { ...(body !== undefined && !(body instanceof Uint8Array) && typeof body !== 'string' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : body instanceof Uint8Array || typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = null; }
    return { status: res.status, json, text, headers: res.headers };
  };
  const login = async () => {
    const res = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
    cookie = res.headers.get('set-cookie').split(';')[0];
  };
  return { app, base, call, login, close: () => { app.server.close(); app.server.closeAllConnections?.(); fs.rmSync(dir, { recursive: true, force: true }); }, env };
}
