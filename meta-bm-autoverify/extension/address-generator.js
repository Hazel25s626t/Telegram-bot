// Offline synthetic address generator plus State / District / City / PIN lookups.
//
// Synthetic addresses are for testing forms. Every one carries a TST-#### unit code, so it can be
// recognised wherever it is pasted; business profiles and the Meta autofill refuse to use it.
import { stateCode } from './lib/validators.js';

export const TEST_BANNER = 'TEST DATA - synthetic address, not a real location. Do not use for verification.';
const TEST_CODE = /\bTST-?\s?\d{4}\b/i;

const BUILDINGS = ['Shanti Niwas', 'Lakshmi Towers', 'Sai Residency', 'Ganga Apartments', 'Krishna Plaza', 'Surya Heights', 'Ashoka Arcade',
  'Tulsi Bhawan', 'Kaveri Complex', 'Himalaya Chambers', 'Anand Vihar Block', 'Sagar Enclave', 'Nandini House', 'Vikas Centre', 'Pragati Court'];
const STREETS = ['Station Road', 'Market Road', 'Gandhi Marg', 'Nehru Road', 'College Road', 'Temple Street', 'Main Bazaar Road', 'Hospital Road',
  'Subhash Marg', 'Lake View Road', 'Canal Road', 'Park Street', 'Civil Lines', 'Ring Road', 'Old Court Road', 'School Lane'];

const key = (s) => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
const CITY_ALIASES = { bangalore: 'bengaluru', bombay: 'mumbai', madras: 'chennai', calcutta: 'kolkata', gurgaon: 'gurugram', allahabad: 'prayagraj',
  trivandrum: 'thiruvananthapuram', cochin: 'kochi', calicut: 'kozhikode', mysore: 'mysuru', mangalore: 'mangaluru', baroda: 'vadodara', poona: 'pune',
  pondicherry: 'puducherry', vizag: 'visakhapatnam', portblair: 'srivijayapuram', aurangabadmaharashtra: 'chhatrapatisambhajinagar' };
const cityKey = (s) => CITY_ALIASES[key(s)] || key(s);

/** Small seedable generator, so a seed always reproduces the same test set. */
function rng(seed) {
  let a = 0;
  for (const ch of String(seed)) a = Math.imul(a ^ ch.charCodeAt(0), 0x5bd1e995) + 0x9e3779b9 | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class AddressBook {
  constructor(data) {
    this.meta = data.meta;
    this.states = data.states;
    this.byPin = new Map();
    for (const s of data.states) for (const d of s.districts) for (const c of d.cities) {
      for (const [pin, localities] of Object.entries(c.pins)) {
        if (!this.byPin.has(pin)) this.byPin.set(pin, []);
        this.byPin.get(pin).push({ state: s.name, stateCode: s.code, district: d.name, aliases: d.aliases || [], city: c.name, localities });
      }
    }
  }

  state(value) { const code = stateCode(value); return this.states.find((s) => s.code === code) || null; }

  district(state, value) {
    const k = key(value).replace(/district$/, '');
    return this.state(state)?.districts.find((d) => [d.name, ...(d.aliases || [])].some((n) => key(n).replace(/district$/, '') === k)) || null;
  }

  lookupPin(pin) { return this.byPin.get(String(pin ?? '').replace(/\s/g, '')) || []; }

  /** Checks that state, district, city and PIN agree. Empty parts are ignored. */
  check({ state, district, city, pincode }) {
    const issues = [];
    const add = (level, field, message) => issues.push({ level, field, message });
    const st = state ? this.state(state) : null;
    if (state && !st) add('error', 'state', `"${state}" is not an Indian state or union territory.`);
    const pin = String(pincode ?? '').replace(/\s/g, '');
    let places = [];
    if (pin) {
      if (!/^[1-9]\d{5}$/.test(pin)) add('error', 'pincode', 'PIN code should have 6 digits and not start with 0.');
      else if (!(places = this.lookupPin(pin)).length) add('warning', 'pincode', `PIN ${pin} is not in the bundled India Post directory.`);
    }
    if (st && places.length && !places.some((p) => p.stateCode === st.code)) {
      add('error', 'pincode', `PIN ${pin} is in ${[...new Set(places.map((p) => p.state))].join(' / ')}, not ${st.name}.`);
      return { ok: false, issues, places };
    }
    const pool = st ? places.filter((p) => p.stateCode === st.code) : places;
    if (district) {
      const dk = key(district).replace(/district$/, '');
      const known = st ? this.district(st.code, district) : null;
      if (st && !known) add('warning', 'district', `"${district}" is not in the ${st.name} district list. Newly created districts may be missing.`);
      const same = (p) => [p.district, ...p.aliases].some((n) => key(n).replace(/district$/, '') === dk);
      if (pool.length && !pool.some(same)) add(known ? 'error' : 'warning', 'district', `PIN ${pin} is in ${[...new Set(pool.map((p) => p.district))].join(' / ')} district, not ${district}.`);
    }
    if (city) {
      const ck = cityKey(city);
      const inPin = pool.some((p) => cityKey(p.city) === ck || cityKey(p.district) === ck || p.localities.some((l) => key(l) === key(city)));
      if (pool.length && !inPin) {
        const inState = st && st.districts.some((d) => cityKey(d.name) === ck || d.cities.some((c) => cityKey(c.name) === ck));
        // The bundled city names are derived, so a mismatch is a prompt to look, not proof of an error.
        add('warning', 'city', `PIN ${pin} is listed under ${[...new Set(pool.map((p) => p.city))].join(' / ')}. ${inState ? `${city} is elsewhere in ${st.name}.` : `Check that "${city}" is right.`}`);
      }
    }
    return { ok: !issues.some((i) => i.level === 'error'), issues, places };
  }

  /** Creates synthetic addresses. Filters are optional; the same seed gives the same result. */
  generate({ count = 1, state, district, city, seed = crypto.randomUUID() } = {}) {
    const n = Math.max(1, Math.min(500, Math.floor(count)));
    const rand = rng(seed);
    const pick = (xs) => xs[Math.floor(rand() * xs.length)];
    const st = state ? this.state(state) : null;
    if (state && !st) throw new Error(`Unknown state: ${state}`);
    const out = [];
    for (let i = 0; i < n; i++) {
      const s = st || pick(this.states);
      const ds = district ? s.districts.filter((d) => d.name === district) : s.districts;
      if (!ds.length) throw new Error(`No district "${district}" in ${s.name}`);
      const d = pick(ds);
      const cs = city ? d.cities.filter((c) => c.name === city) : d.cities;
      if (!cs.length) throw new Error(`No city "${city}" in ${d.name}`);
      const c = pick(cs);
      const pincode = pick(Object.keys(c.pins));
      const unit = `TST-${String(1000 + Math.floor(rand() * 9000))}`;
      const line1 = `${unit}, ${pick(BUILDINGS)}, ${1 + Math.floor(rand() * 400)} ${pick(STREETS)}`;
      const locality = c.pins[pincode].length ? pick(c.pins[pincode]) : '';
      out.push({ synthetic: true, unit, line1, locality, city: c.name, district: d.name, state: s.name, stateCode: s.code, pincode, country: 'India' });
    }
    return { seed: String(seed), addresses: out };
  }
}

export const formatAddress = (a) => [a.line1, a.locality, a.city, a.district !== a.city && `${a.district} District`.replace(/District District$/, 'District'), `${a.state} ${a.pincode}`, a.country].filter(Boolean).join(', ');

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function exportAddresses(list, format) {
  const cols = ['synthetic', 'line1', 'locality', 'city', 'district', 'state', 'stateCode', 'pincode', 'country'];
  if (format === 'json') return JSON.stringify({ notice: TEST_BANNER, addresses: list }, null, 2);
  if (format === 'csv') return `${cols.join(',')}\n${list.map((a) => cols.map((c) => csvCell(a[c])).join(',')).join('\n')}\n`;
  return `${TEST_BANNER}\n\n${list.map(formatAddress).join('\n')}\n`;
}

/** Registry key for a generated address: survives removal of the TST code by hand. */
export const syntheticKey = (a) => `${a.pincode}|${key(a.line1.replace(TEST_CODE, ''))}`;

/** True if a profile's address contains generated test data. */
export function looksSynthetic(profile, registry = []) {
  const text = [profile.addressLine1, profile.addressLine2, profile.city, profile.legalName, profile.tradingName].join(' ');
  if (TEST_CODE.test(text)) return true;
  const pin = String(profile.pincode ?? '').replace(/\s/g, '');
  const mine = key(`${profile.addressLine1 ?? ''}${profile.addressLine2 ?? ''}`);
  return registry.some((r) => { const i = r.indexOf('|'); return r.slice(0, i) === pin && mine.includes(r.slice(i + 1)); });
}

let cached;
/** Loads the bundled dataset inside the extension. */
export async function loadAddressBook() {
  cached ||= fetch(chrome.runtime.getURL('india-addresses.json')).then((r) => r.json()).then((d) => new AddressBook(d));
  return cached;
}
