import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const STAGES = [
  ['new_request', 'New request'],
  ['needs_info', 'Needs info / check'],
  ['quoted', 'Quoted'],
  ['approved', 'Approved'],
  ['scheduled', 'Installer scheduled'],
  ['in_progress', 'Install in progress'],
  ['completed', 'Completed'],
  ['paid', 'Paid'],
  ['lost', 'Lost'],
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'homeowner', notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS contacts(
  id INTEGER PRIMARY KEY, account_id INTEGER REFERENCES accounts(id), name TEXT NOT NULL,
  phone TEXT, phone_digits TEXT, email TEXT, role TEXT, preferred_channel TEXT DEFAULT 'sms',
  sms_opt_out INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS contacts_digits ON contacts(phone_digits);
CREATE TABLE IF NOT EXISTS areas(id INTEGER PRIMARY KEY, name TEXT NOT NULL, permit_haul REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS properties(
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id), address TEXT NOT NULL,
  city TEXT, state TEXT, zip TEXT, area_id INTEGER REFERENCES areas(id), year_built INTEGER, notes TEXT);
CREATE TABLE IF NOT EXISTS installers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, company TEXT, phone TEXT, email TEXT, license_no TEXT,
  areas TEXT, active INTEGER NOT NULL DEFAULT 1, notes TEXT);
CREATE TABLE IF NOT EXISTS jobs(
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id),
  contact_id INTEGER REFERENCES contacts(id), property_id INTEGER REFERENCES properties(id),
  installer_id INTEGER REFERENCES installers(id), title TEXT, stage TEXT NOT NULL DEFAULT 'new_request',
  system_type TEXT, unit_size_tons REAL, unit_age INTEGER, efficiency TEXT NOT NULL DEFAULT 'standard',
  unit_location TEXT, access_level TEXT NOT NULL DEFAULT 'medium', urgency TEXT NOT NULL DEFAULT 'scheduled',
  label_photo TEXT, space_photo TEXT, check_needed INTEGER NOT NULL DEFAULT 0, set_aside_actual REAL,
  lost_reason TEXT, notes TEXT, source TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS job_history(
  id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id), stage TEXT, note TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS quotes(
  id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id), kind TEXT NOT NULL DEFAULT 'replacement',
  status TEXT NOT NULL DEFAULT 'draft', equipment REAL DEFAULT 0, labor REAL DEFAULT 0, permit REAL DEFAULT 0,
  parts REAL DEFAULT 0, surcharge REAL DEFAULT 0, set_aside REAL DEFAULT 0, fee REAL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0, installer_cost REAL NOT NULL DEFAULT 0, lines TEXT, notes TEXT,
  token TEXT NOT NULL UNIQUE, valid_days INTEGER, sent_at TEXT, expires_at TEXT, accepted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS invoices(
  id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id), number TEXT, status TEXT NOT NULL DEFAULT 'draft',
  total REAL NOT NULL DEFAULT 0, memo TEXT, due_date TEXT, token TEXT NOT NULL UNIQUE, pay_url TEXT,
  quote_ids TEXT, lines TEXT, sent_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS payments(
  id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id), amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'card', reference TEXT, paid_at TEXT NOT NULL DEFAULT (datetime('now')), note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE UNIQUE INDEX IF NOT EXISTS payments_ref ON payments(reference) WHERE reference IS NOT NULL AND method='stripe';
CREATE TABLE IF NOT EXISTS payouts(
  id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id), installer_id INTEGER REFERENCES installers(id),
  amount REAL NOT NULL, status TEXT NOT NULL DEFAULT 'pending', paid_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, channel TEXT NOT NULL, direction TEXT NOT NULL, contact_id INTEGER REFERENCES contacts(id),
  job_id INTEGER REFERENCES jobs(id), from_addr TEXT, to_addr TEXT, subject TEXT, body TEXT, status TEXT,
  provider_id TEXT, duration_sec INTEGER, is_read INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS messages_contact ON messages(contact_id, id);
CREATE INDEX IF NOT EXISTS messages_provider ON messages(provider_id);
CREATE TABLE IF NOT EXISTS templates(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, subject TEXT, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, job_id INTEGER REFERENCES jobs(id), installer_id INTEGER REFERENCES installers(id),
  kind TEXT NOT NULL DEFAULT 'install', title TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT, location TEXT,
  notes TEXT, status TEXT NOT NULL DEFAULT 'scheduled');
CREATE TABLE IF NOT EXISTS tasks(
  id INTEGER PRIMARY KEY, job_id INTEGER REFERENCES jobs(id), title TEXT NOT NULL, due TEXT,
  done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS contract_templates(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS contracts(
  id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id), title TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft', sent_at TEXT, signed_name TEXT, signed_at TEXT, signed_ip TEXT, signed_ua TEXT,
  body_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS automations(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, trigger TEXT NOT NULL, action TEXT NOT NULL, template TEXT,
  channels TEXT NOT NULL DEFAULT 'sms', task_title TEXT, contract_template_id INTEGER, enabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS price_equipment(
  id INTEGER PRIMARY KEY, system_type TEXT NOT NULL, tons REAL NOT NULL, efficiency TEXT NOT NULL DEFAULT 'standard',
  price REAL NOT NULL, UNIQUE(system_type, tons, efficiency));
CREATE TABLE IF NOT EXISTS price_labor(
  id INTEGER PRIMARY KEY, system_type TEXT NOT NULL, access_level TEXT NOT NULL, price REAL NOT NULL,
  UNIQUE(system_type, access_level));
`;

export const DEFAULT_SETTINGS = {
  company_name: 'HVAC Replacement',
  parts_bundle: 750,
  set_aside_pct: 10,
  older_home_year: 1990,
  older_home_extra_pct: 3,
  hard_access_extra_pct: 2,
  fee_pct: 14,
  fee_min: 1000,
  crane_fee: 600,
  same_day_pct: 15,
  peak_pct: 8,
  quote_valid_days: 7,
  invoice_due_days: 7,
  staff_phone: '',
  staff_email: '',
  sample_prices: 1,
  site_phone: '',
  site_email: '',
  site_area: '',
};

const SYSTEM_BASE = {
  gas_furnace_ac: { perTon: 1500, base: 1000, labor: 2400 },
  heat_pump: { perTon: 1400, base: 1200, labor: 2300 },
  electric_ac: { perTon: 1200, base: 900, labor: 2100 },
  packaged: { perTon: 1600, base: 900, labor: 2600 },
};
const EFF_MULT = { standard: 1, high: 1.25, premium: 1.5 };
const ACCESS_MULT = { easy: 0.9, medium: 1, hard: 1.3 };

const TEMPLATES = [
  ['quote_sent', 'sms', null, 'Hi {{first_name}}, your fixed price to replace the system at {{address}} is {{quote_total}}. Review and approve here: {{quote_link}} (valid {{valid_days}} days). — {{company}}'],
  ['quote_sent', 'email', 'Your fixed-price HVAC replacement quote — {{quote_total}}', 'Hi {{first_name}},\n\nHere is your fixed price to replace the system at {{address}}: {{quote_total}}.\n\nThe price covers the new unit, installer labor, permit and haul-away of the old unit, and small parts. It does not change once you approve. Anything outside a like-for-like swap (ductwork, electrical, gas line, size/type change, moving the unit) is quoted separately and needs your approval first.\n\nReview and approve: {{quote_link}}\nThis quote is valid for {{valid_days}} days.\n\nThanks,\n{{company}}'],
  ['need_photos', 'sms', null, 'Hi {{first_name}}, to price your replacement we need a clear photo of the unit label and one of the space around it (attic/closet/roof/crawlspace). You can reply with photos or upload at {{request_link}}. — {{company}}'],
  ['install_confirm', 'sms', null, 'Hi {{first_name}}, your install at {{address}} is booked for {{install_date}}. Reply here if anything changes. — {{company}}'],
  ['install_confirm', 'email', 'Your install is booked — {{install_date}}', 'Hi {{first_name}},\n\nYour HVAC replacement at {{address}} is booked for {{install_date}}.\n\nIf the date needs to change, reply to this email or text us.\n\n{{company}}'],
  ['invoice_sent', 'sms', null, 'Hi {{first_name}}, your invoice {{invoice_number}} for {{invoice_total}} is ready: {{invoice_link}} — {{company}}'],
  ['invoice_sent', 'email', 'Invoice {{invoice_number}} — {{invoice_total}}', 'Hi {{first_name}},\n\nYour invoice {{invoice_number}} for {{invoice_total}} is ready. You can view it and pay here: {{invoice_link}}\n\nThank you,\n{{company}}'],
  ['review_request', 'sms', null, 'Thanks {{first_name}}! Glad your new system is in. If we did well, would you leave a quick review? Anything not right, just reply here. — {{company}}'],
  ['quote_approved', 'sms', null, 'Thanks {{first_name}}, your price is locked in. We are lining up your installer and will confirm a date shortly. Track everything here: {{portal_link}} — {{company}}'],
  ['contract_request', 'sms', null, 'Hi {{first_name}}, your service agreement is ready to review and sign: {{portal_link}} — {{company}}'],
  ['contract_request', 'email', 'Your service agreement is ready to sign', 'Hi {{first_name}},\n\nYour agreement for the system replacement at {{address}} is ready. Please review and sign it here: {{portal_link}}\n\nThanks,\n{{company}}'],
  ['payment_thanks', 'sms', null, 'Thank you {{first_name}}, we received your payment for {{address}}. A receipt is in your project page: {{portal_link}} — {{company}}'],
  ['quote_expiring', 'sms', null, 'Hi {{first_name}}, your fixed price of {{quote_total}} expires soon. Approve it here to lock it in: {{quote_link}} — {{company}}'],
];

export const CONTRACT_BODY = `HVAC SYSTEM REPLACEMENT AGREEMENT

Between {{company}} ("we", "us") and {{client_name}} ("you"). Date: {{date}}.
Property: {{address}}.

1. WHAT WE WILL DO
We will replace your existing {{system}} with a new system of the same size and type, using your existing ductwork and connections. A local installer we have vetted will do the work.

2. WHAT THE PRICE COVERS
The fixed price of {{total}} covers: the new unit, installer labor, the permit and haul-away of the old unit, and small parts including the pad and thermostat. The price for this replacement does not change.

3. WHAT IS NOT COVERED
The following are quoted separately and are only done after you approve them: ductwork repair or replacement, electrical upgrades, gas line changes, changing the size or type of the system, and moving the unit to a new location.

4. IF WE FIND SOMETHING UNEXPECTED
If the installer finds something that was not visible in the photos and falls outside a like-for-like swap, we will stop, tell you, and quote it as an add-on. We will only go ahead with your approval.

5. SCHEDULING AND ACCESS
We will confirm an install date with you. You agree to give the installer safe access to the unit and the space around it.

6. PAYMENT
Payment of {{total}} is due within {{due_days}} days of the invoice. [EDIT: add deposit or payment-method terms if you use them.]

7. WARRANTY
[EDIT: add manufacturer and workmanship warranty terms, and who handles callbacks.]

8. CANCELLATION AND CHANGES
[EDIT: add your cancellation and change terms.]

By typing your name below you agree to this agreement.`;

function ensureColumn(db, table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

export const phoneDigits = (p) => (p ? String(p).replace(/\D/g, '').slice(-10) : null) || null;

export function openDb(file = ':memory:', { demo = false } = {}) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(SCHEMA);
  ensureColumn(db, 'jobs', 'portal_token', 'TEXT');
  ensureColumn(db, 'jobs', 'portal_viewed_at', 'TEXT');
  ensureColumn(db, 'quotes', 'reminder_sent', 'INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS jobs_portal ON jobs(portal_token)');
  seed(db);
  if (demo) seedDemo(db);
  return db;
}

function seed(db) {
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, String(v));
  const n = (t) => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  if (!n('areas')) {
    const a = db.prepare('INSERT INTO areas(name,permit_haul) VALUES(?,?)');
    a.run('Zone A (sample)', 500); a.run('Zone B (sample)', 650); a.run('Zone C (sample)', 800);
  }
  if (!n('price_equipment')) {
    const e = db.prepare('INSERT INTO price_equipment(system_type,tons,efficiency,price) VALUES(?,?,?,?)');
    for (const [type, v] of Object.entries(SYSTEM_BASE))
      for (const tons of [1.5, 2, 2.5, 3, 3.5, 4, 5])
        for (const [eff, m] of Object.entries(EFF_MULT))
          e.run(type, tons, eff, Math.round(((v.base + v.perTon * tons) * m) / 10) * 10);
  }
  if (!n('price_labor')) {
    const l = db.prepare('INSERT INTO price_labor(system_type,access_level,price) VALUES(?,?,?)');
    for (const [type, v] of Object.entries(SYSTEM_BASE))
      for (const [acc, m] of Object.entries(ACCESS_MULT)) l.run(type, acc, Math.round((v.labor * m) / 50) * 50);
  }
  const t = db.prepare('INSERT OR IGNORE INTO templates(name,channel,subject,body) VALUES(?,?,?,?)');
  for (const [name, ch, subj, body] of TEMPLATES) t.run(`${name}:${ch}`, ch, subj, body);
  if (!n('contract_templates')) db.prepare('INSERT INTO contract_templates(name,body) VALUES(?,?)').run('HVAC replacement agreement', CONTRACT_BODY);
  if (!n('automations')) {
    const a = db.prepare('INSERT INTO automations(name,trigger,action,template,channels,task_title,enabled) VALUES(?,?,?,?,?,?,0)');
    a.run('Send agreement when the price is approved', 'quote_accepted', 'contract', null, 'sms', null);
    a.run('Text a confirmation when the price is approved', 'quote_accepted', 'message', 'quote_approved', 'sms', null);
    a.run('Text the install date when an installer is scheduled', 'stage:scheduled', 'message', 'install_confirm', 'sms', null);
    a.run('Remind the customer before a quote expires', 'quote_expiring', 'message', 'quote_expiring', 'sms', null);
    a.run('Thank the customer when an invoice is paid', 'invoice_paid', 'message', 'payment_thanks', 'sms', null);
    a.run('Ask for a review once the job is paid', 'stage:paid', 'message', 'review_request', 'sms', null);
    a.run('Create a follow-up task when a job is marked complete', 'stage:completed', 'task', null, 'sms', 'Check in with the customer and collect any installer notes');
  }
}

function seedDemo(db) {
  if (db.prepare('SELECT COUNT(*) c FROM accounts').get().c) return;
  const acct = db.prepare('INSERT INTO accounts(name,type,notes) VALUES(?,?,?)');
  const a1 = acct.run('Maple Property Management', 'property_manager', '40 rental homes. Pilot customer.').lastInsertRowid;
  const a2 = acct.run('Dana Whitfield', 'homeowner', null).lastInsertRowid;
  const ct = db.prepare('INSERT INTO contacts(account_id,name,phone,phone_digits,email,role) VALUES(?,?,?,?,?,?)');
  const c1 = ct.run(a1, 'Priya Shah', '+15555550142', '5555550142', 'priya@example.com', 'Maintenance coordinator').lastInsertRowid;
  const c2 = ct.run(a2, 'Dana Whitfield', '+15555550177', '5555550177', 'dana@example.com', 'Owner').lastInsertRowid;
  const pr = db.prepare('INSERT INTO properties(account_id,address,city,state,zip,area_id,year_built) VALUES(?,?,?,?,?,?,?)');
  const p1 = pr.run(a1, '214 Oak Lane', 'Springfield', 'IL', '62704', 1, 1978).lastInsertRowid;
  const p2 = pr.run(a2, '9 Birch Court', 'Springfield', 'IL', '62711', 2, 2004).lastInsertRowid;
  const ins = db.prepare('INSERT INTO installers(name,company,phone,email,license_no,areas) VALUES(?,?,?,?,?,?)')
    .run('Mike Torres', 'Torres Heating & Air', '+15555550123', 'mike@example.com', 'IL-123456', 'Zone A, Zone B').lastInsertRowid;
  const job = db.prepare(`INSERT INTO jobs(account_id,contact_id,property_id,title,stage,system_type,unit_size_tons,unit_age,
    unit_location,access_level,urgency,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
  const j1 = job.run(a1, c1, p1, 'AC replacement — 214 Oak Lane', 'new_request', 'gas_furnace_ac', 3, 17, 'attic', 'medium', 'same_day', 'phone').lastInsertRowid;
  job.run(a2, c2, p2, 'Heat pump — 9 Birch Court', 'needs_info', 'heat_pump', 2.5, 12, 'closet', 'easy', 'scheduled', 'web form');
  const hist = db.prepare('INSERT INTO job_history(job_id,stage,note) VALUES(?,?,?)');
  hist.run(j1, 'new_request', 'Job created'); hist.run(2, 'needs_info', 'Job created');
  db.prepare('INSERT INTO tasks(job_id,title,due) VALUES(?,?,date(\'now\'))').run(j1, 'Review label photo and send quote');
  void ins;
}
