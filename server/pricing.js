// Remote-quote engine. A quote is a lookup, not an estimate:
//   equipment + installer labor + permit/haul-away + parts + surprise set-aside + our fee
// The first four lines (plus any timing surcharge / crane fee, which are labor) go to the installer.

export const SYSTEM_TYPES = {
  gas_furnace_ac: 'Gas furnace + AC',
  electric_ac: 'Electric furnace + AC',
  heat_pump: 'Heat pump',
  packaged: 'Packaged unit',
};
export const EFFICIENCIES = ['standard', 'high', 'premium'];
export const ACCESS_LEVELS = ['easy', 'medium', 'hard'];
export const LOCATIONS = ['closet', 'garage', 'attic', 'crawlspace', 'roof', 'ground / pad'];
export const URGENCIES = ['scheduled', 'same_day', 'peak_season'];

// Sensible default access level when the photo reviewer has not set one.
export const DEFAULT_ACCESS = { closet: 'easy', garage: 'easy', 'ground / pad': 'easy', attic: 'medium', crawlspace: 'medium', roof: 'hard' };

export function getSettings(db) {
  const out = {};
  for (const { key, value } of db.prepare('SELECT key,value FROM settings').all()) {
    out[key] = value !== '' && value !== null && !isNaN(Number(value)) ? Number(value) : value;
  }
  return out;
}

const r = (n) => Math.round(n);

/**
 * @param db        sqlite db
 * @param input     { system_type, unit_size_tons, efficiency, access_level, unit_location, urgency, area_id, year_built }
 * @param manual    optional hand-tuned overrides for any of equipment|labor|permit|parts|surcharge|set_aside|fee
 * @returns {ok, warnings, equipment, labor, permit, parts, surcharge, set_aside, fee, total, installer_cost, lines}
 */
export function computeQuote(db, input, manual = {}) {
  const s = getSettings(db);
  const warnings = [];
  let missing = false;
  const need = (msg) => { warnings.push(msg); missing = true; };

  const type = input.system_type;
  const eff = input.efficiency || 'standard';
  const access = input.access_level || DEFAULT_ACCESS[input.unit_location] || 'medium';
  const tons = Number(input.unit_size_tons);

  // Equipment: exact size, else the next size up (never quote a smaller unit), else the largest.
  let equipment = 0;
  if (!type) need('System type is missing.');
  else if (!tons) need('Unit size (tons) is missing.');
  else {
    const rows = db.prepare('SELECT tons,price FROM price_equipment WHERE system_type=? AND efficiency=? ORDER BY tons').all(type, eff);
    const exact = rows.find((x) => x.tons === tons);
    const up = rows.find((x) => x.tons > tons);
    const pick = exact || up || rows[rows.length - 1];
    if (!pick) need(`No equipment price for ${SYSTEM_TYPES[type] || type} / ${eff}.`);
    else {
      equipment = pick.price;
      if (!exact) warnings.push(`No ${tons}-ton price; used ${pick.tons} tons. Confirm size before sending.`);
    }
  }

  let labor = 0;
  if (type) {
    const row = db.prepare('SELECT price FROM price_labor WHERE system_type=? AND access_level=?').get(type, access);
    if (!row) need(`No installer rate for ${SYSTEM_TYPES[type] || type} / ${access} access.`);
    else labor = row.price;
  }
  if (input.unit_location === 'roof' && s.crane_fee) {
    labor += s.crane_fee;
    warnings.push(`Roof job: crane fee $${s.crane_fee} added to labor.`);
  }

  let permit = 0;
  if (!input.area_id) need('Property has no service area (needed for permit fee).');
  else {
    const row = db.prepare('SELECT permit_haul FROM areas WHERE id=?').get(input.area_id);
    if (!row) need('Service area not found.');
    else permit = row.permit_haul;
  }

  const parts = Number(s.parts_bundle) || 0;

  let surcharge = 0;
  if (input.urgency === 'same_day') surcharge = (labor * s.same_day_pct) / 100;
  else if (input.urgency === 'peak_season') surcharge = (labor * s.peak_pct) / 100;

  const num = (k, v) => (manual[k] !== undefined && manual[k] !== null && manual[k] !== '' ? Number(manual[k]) : v);
  const q = {
    equipment: r(num('equipment', equipment)),
    labor: r(num('labor', labor)),
    permit: r(num('permit', permit)),
    parts: r(num('parts', parts)),
    surcharge: r(num('surcharge', surcharge)),
  };
  const installer_cost = q.equipment + q.labor + q.permit + q.parts + q.surcharge;

  // Surprise set-aside: a cushion that grows for older homes and hard access.
  let pct = s.set_aside_pct;
  if (input.year_built && input.year_built <= s.older_home_year) pct += s.older_home_extra_pct;
  if (access === 'hard') pct += s.hard_access_extra_pct;
  q.set_aside = r(num('set_aside', (installer_cost * pct) / 100));
  q.fee = r(num('fee', Math.max(s.fee_min, ((installer_cost + q.set_aside) * s.fee_pct) / 100)));
  q.total = installer_cost + q.set_aside + q.fee;
  q.installer_cost = installer_cost;
  q.set_aside_pct = pct;
  q.lines = [
    ['Equipment', q.equipment], ['Installer labor', q.labor + q.surcharge], ['Permit & haul-away', q.permit],
    ['Small parts', q.parts], ['Surprise set-aside', q.set_aside], ['Our fee', q.fee],
  ].map(([label, amount]) => ({ label, amount }));
  return { ok: !missing, warnings, access_level: access, ...q };
}

export const money = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
