// Format checks for Indian business identifiers. These prove a value is well formed,
// never that it is genuine: only the issuing authority can do that.

const STATES = {
  AN: ['Andaman and Nicobar Islands', '35'], AP: ['Andhra Pradesh', '37', '28'], AR: ['Arunachal Pradesh', '12'],
  AS: ['Assam', '18'], BR: ['Bihar', '10'], CH: ['Chandigarh', '04'], CG: ['Chhattisgarh', '22'],
  DH: ['Dadra and Nagar Haveli and Daman and Diu', '26', '25'], DL: ['Delhi', '07'], GA: ['Goa', '30'],
  GJ: ['Gujarat', '24'], HR: ['Haryana', '06'], HP: ['Himachal Pradesh', '02'], JK: ['Jammu and Kashmir', '01'],
  JH: ['Jharkhand', '20'], KA: ['Karnataka', '29'], KL: ['Kerala', '32'], LA: ['Ladakh', '38'], LD: ['Lakshadweep', '31'],
  MP: ['Madhya Pradesh', '23'], MH: ['Maharashtra', '27'], MN: ['Manipur', '14'], ML: ['Meghalaya', '17'],
  MZ: ['Mizoram', '15'], NL: ['Nagaland', '13'], OD: ['Odisha', '21'], PY: ['Puducherry', '34'], PB: ['Punjab', '03'],
  RJ: ['Rajasthan', '08'], SK: ['Sikkim', '11'], TN: ['Tamil Nadu', '33'], TS: ['Telangana', '36'], TR: ['Tripura', '16'],
  UP: ['Uttar Pradesh', '09'], UK: ['Uttarakhand', '05'], WB: ['West Bengal', '19'],
};
const CODE_ALIASES = { OR: 'OD', CT: 'CG', TG: 'TS', UT: 'UK', UA: 'UK', DN: 'DH', DD: 'DH', DNHDD: 'DH' };
const NAME_ALIASES = {
  orissa: 'OD', pondicherry: 'PY', uttaranchal: 'UK', nctofdelhi: 'DL', newdelhi: 'DL', delhinct: 'DL',
  dadraandnagarhaveli: 'DH', damananddiu: 'DH', thedadraandnagarhavelianddamananddiu: 'DH',
  jammukashmir: 'JK', andamannicobar: 'AN', andamannicobarislands: 'AN', chattisgarh: 'CG', tamilnad: 'TN',
};
const squash = (s) => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');

export const STATE_NAMES = Object.fromEntries(Object.entries(STATES).map(([c, v]) => [c, v[0]]));
export const ALL_STATE_ALIASES = CODE_ALIASES;

/** Accepts a state name, old name or code and returns the two-letter code, or null. */
export function stateCode(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const up = raw.toUpperCase();
  if (STATES[up]) return up;
  if (CODE_ALIASES[up]) return CODE_ALIASES[up];
  const k = squash(raw);
  if (NAME_ALIASES[k]) return NAME_ALIASES[k];
  return Object.keys(STATES).find((c) => squash(STATES[c][0]) === k) || null;
}
/** Other spellings a form might list for a state. */
export function stateAliases(code) {
  if (!STATES[code]) return [];
  const extra = { OD: ['Orissa'], PY: ['Pondicherry'], UK: ['Uttaranchal'], DL: ['NCT of Delhi', 'New Delhi', 'Delhi (NCT)'],
    JK: ['Jammu & Kashmir'], AN: ['Andaman & Nicobar Islands', 'Andaman and Nicobar'], DH: ['Dadra & Nagar Haveli and Daman & Diu'] };
  return [STATES[code][0], ...(extra[code] || []), code, ...Object.keys(CODE_ALIASES).filter((a) => CODE_ALIASES[a] === code && a.length === 2)];
}
const gstStateCode = (digits) => Object.keys(STATES).find((c) => STATES[c].slice(1).includes(digits)) || null;

export const compactId = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const PAN_RE = /^[A-Z]{3}[ABCFGHJLPTK][A-Z]\d{4}[A-Z]$/;
export function checkPan(v) {
  const id = compactId(v);
  return PAN_RE.test(id) ? { ok: true, value: id } : { ok: false, message: 'PAN should look like ABCDE1234F.' };
}

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function gstinCheckDigit(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = B36.indexOf(first14[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return B36[(36 - (sum % 36)) % 36];
}
export function checkGstin(v) {
  const id = compactId(v);
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(id)) return { ok: false, message: 'GSTIN should have 15 characters, like 10ABCDE1234F1Z5.' };
  const state = gstStateCode(id.slice(0, 2));
  if (!state) return { ok: false, message: `GSTIN starts with ${id.slice(0, 2)}, which is not a state code.` };
  if (gstinCheckDigit(id) !== id[14]) return { ok: false, message: 'GSTIN check digit does not match. A character was probably misread or mistyped.' };
  return { ok: true, value: id, state, pan: id.slice(2, 12) };
}

export function checkUdyam(v) {
  const m = compactId(v).match(/^UDYAM([A-Z]{2})(\d{2})(\d{7})$/);
  if (!m) return { ok: false, message: 'Udyam number should look like UDYAM-BR-26-0012345.' };
  const state = stateCode(m[1]);
  if (!state) return { ok: false, message: `${m[1]} in the Udyam number is not a state code.` };
  return { ok: true, value: `UDYAM-${m[1]}-${m[2]}-${m[3]}`, state };
}

export function checkCin(v) {
  const id = compactId(v);
  const m = id.match(/^([LU])(\d{5})([A-Z]{2})(\d{4})([A-Z]{3})(\d{6})$/);
  if (!m) return { ok: false, message: 'CIN should have 21 characters, like U72900BR2020PTC012345.' };
  const state = stateCode(m[3]);
  if (!state) return { ok: false, message: `${m[3]} in the CIN is not a state code.` };
  return { ok: true, value: id, state, year: Number(m[4]), listed: m[1] === 'L', kind: m[5] };
}

/** Normalises an Indian phone number to E.164. */
export function checkPhone(v) {
  let d = String(v ?? '').replace(/[^\d+]/g, '');
  if (d.startsWith('+') && !d.startsWith('+91')) return { ok: false, message: 'Only Indian (+91) numbers are supported.' };
  d = d.replace(/^\+91/, '').replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('0')) d = d.replace(/^0+/, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length !== 10 || !/^[1-9]/.test(d)) return { ok: false, message: 'Phone number should have 10 digits, with the STD code for a landline.' };
  return { ok: true, value: `+91${d}`, national: d, mobile: /^[6-9]/.test(d) };
}

const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'outlook.com', 'hotmail.com', 'live.com',
  'rediffmail.com', 'icloud.com', 'aol.com', 'proton.me', 'protonmail.com', 'zoho.com', 'zohomail.in', 'ymail.com']);
export function checkEmail(v) {
  const s = String(v ?? '').trim();
  if (!/^[^\s@<>(),;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s)) return { ok: false, message: 'Email address is not complete.' };
  const domain = s.split('@')[1].toLowerCase();
  return { ok: true, value: s, domain, free: FREE_MAIL.has(domain) };
}

export function checkWebsite(v) {
  const s = String(v ?? '').trim();
  if (!s) return { ok: false, message: 'No website entered.' };
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`); } catch { return { ok: false, message: 'Website address is not valid.' }; }
  if (!/^https?:$/.test(u.protocol) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)) return { ok: false, message: 'Website address is not valid.' };
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname === '/' ? '' : u.pathname;
  return { ok: true, value: `${u.protocol}//${u.hostname}${path}`, host, https: u.protocol === 'https:' };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Reads Indian day-first dates, ISO dates and "12 March 2021" into YYYY-MM-DD, or null. */
export function toIsoDate(v) {
  const s = String(v ?? '').trim().toLowerCase();
  let y; let m; let d; let r;
  if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [, y, m, d] = r;
  else if ((r = s.match(/^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4})$/))) [, d, m, y] = r;
  else if ((r = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-/]*(?:day of\s+)?([a-z]{3,9})[\s,\-/]*(\d{4})$/))) { [, d, m, y] = r; m = MONTHS.indexOf(m.slice(0, 3)) + 1; }
  else if ((r = s.match(/^([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/))) { [, m, d, y] = r; m = MONTHS.indexOf(m.slice(0, 3)) + 1; }
  else return null;
  [y, m, d] = [y, m, d].map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (!m || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 1800) return null;
  return dt.toISOString().slice(0, 10);
}
