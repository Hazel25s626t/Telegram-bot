// Business profiles: schema, validation, comparison against imported documents, and storage.
import { checkCin, checkEmail, checkGstin, checkPan, checkPhone, checkUdyam, checkWebsite, compactId, stateCode, STATE_NAMES, toIsoDate } from './lib/validators.js';
import { looksSynthetic } from './address-generator.js';
import * as store from './lib/secure-store.js';

export const ENTITY_TYPES = {
  sole_proprietorship: 'Sole proprietorship',
  partnership: 'Partnership firm',
  llp: 'Limited liability partnership (LLP)',
  private_limited: 'Private limited company',
  opc: 'One person company (OPC)',
  public_limited: 'Public limited company',
  trust_society: 'Trust, society or non-profit',
  government: 'Government body',
  huf: 'Hindu undivided family (HUF)',
};
export const CATEGORIES = ['Advertising and marketing', 'Agriculture', 'Automotive', 'Beauty and personal care', 'Construction and real estate', 'Education',
  'Entertainment and media', 'Finance and insurance', 'Food and beverage', 'Healthcare', 'Hotels and travel', 'IT and software', 'Logistics and transport',
  'Manufacturing', 'Non-profit', 'Professional services', 'Retail and e-commerce', 'Textiles and apparel', 'Other'];

/** Profile fields in display order. `id` marks a registration identifier. */
export const FIELDS = [
  { key: 'legalName', label: 'Legal business name', group: 'Identity', required: true, hint: 'Exactly as printed on your registration certificate.' },
  { key: 'tradingName', label: 'Trading name', group: 'Identity' },
  { key: 'entityType', label: 'Business type', group: 'Identity', options: ENTITY_TYPES },
  { key: 'category', label: 'Business category', group: 'Identity', suggestions: CATEGORIES },
  { key: 'incorporationDate', label: 'Registration date', group: 'Identity', type: 'date' },
  { key: 'registrationNumber', label: 'Business registration number', group: 'Registration', id: true, hint: 'Shop licence, firm registration or other certificate number.' },
  { key: 'udyamNumber', label: 'Udyam registration number', group: 'Registration', id: true },
  { key: 'gstin', label: 'GSTIN', group: 'Registration', id: true },
  { key: 'cin', label: 'Company CIN', group: 'Registration', id: true },
  { key: 'pan', label: 'Business PAN', group: 'Registration', id: true },
  { key: 'addressLine1', label: 'Address line 1', group: 'Address', required: true },
  { key: 'addressLine2', label: 'Address line 2', group: 'Address' },
  { key: 'city', label: 'City', group: 'Address', required: true },
  { key: 'district', label: 'District', group: 'Address' },
  { key: 'state', label: 'State', group: 'Address', required: true, options: Object.fromEntries(Object.values(STATE_NAMES).map((n) => [n, n])) },
  { key: 'pincode', label: 'PIN code', group: 'Address', required: true },
  { key: 'phone', label: 'Business phone', group: 'Contact', required: true, type: 'tel' },
  { key: 'email', label: 'Business email', group: 'Contact', type: 'email' },
  { key: 'website', label: 'Website', group: 'Contact', type: 'url' },
];
export const FIELD_LABEL = Object.fromEntries(FIELDS.map((f) => [f.key, f.label]));
export const ID_KEYS = FIELDS.filter((f) => f.id).map((f) => f.key);

const clean = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const CHECKS = { udyamNumber: checkUdyam, gstin: checkGstin, cin: checkCin, pan: checkPan, phone: checkPhone, email: checkEmail, website: checkWebsite };

/** Tidies spacing and standard formats. Names and addresses are otherwise left exactly as given. */
export function normalizeProfile(input) {
  const p = { ...input };
  for (const { key } of FIELDS) {
    p[key] = clean(p[key]);
    const r = p[key] && CHECKS[key]?.(p[key]);
    if (r?.ok) p[key] = r.value;
  }
  if (stateCode(p.state)) p.state = STATE_NAMES[stateCode(p.state)];
  if (p.incorporationDate) p.incorporationDate = toIsoDate(p.incorporationDate) || p.incorporationDate;
  p.pincode = p.pincode.replace(/\s/g, '');
  p.country = 'India';
  p.entityType ||= 'sole_proprietorship';   // default business type, as instructed
  if (!ID_KEYS.includes(p.metaIdKey) || !p[p.metaIdKey]) p.metaIdKey = '';
  return p;
}

/** The registration identifier to give Meta when a form asks for "registration number / tax ID". */
export function metaRegistrationId(profile) {
  const have = ID_KEYS.filter((k) => profile[k]);
  const key = have.includes(profile.metaIdKey) ? profile.metaIdKey : have.length === 1 ? have[0] : null;
  return { key, value: key ? profile[key] : '', choices: have };
}

/** Returns issues as { level: error|warning|info, code, field, message }. Errors block automation. */
export function validateProfile(profile, { book, syntheticRegistry = [], today = new Date() } = {}) {
  const p = normalizeProfile(profile);
  const issues = [];
  const add = (level, code, field, message) => issues.push({ level, code, field, message });

  if (looksSynthetic(p, syntheticRegistry)) add('error', 'synthetic', 'addressLine1', 'This address came from the test address generator. Enter your real registered address.');
  for (const f of FIELDS) if (f.required && !p[f.key]) add('error', 'missing', f.key, `${f.label} is missing.`);
  const id = metaRegistrationId(p);
  if (!id.choices.length) add('error', 'missing', 'registrationNumber', 'Add at least one registration number (Udyam, GSTIN, CIN or certificate number).');
  else if (!id.key) add('warning', 'choose-id', 'metaIdKey', 'You have several registration numbers. Choose which one to give Meta.');
  if (!p.entityType) add('warning', 'missing', 'entityType', 'Business type is missing. Meta asks for it on the first page.');

  const checked = {};
  for (const [key, fn] of Object.entries(CHECKS)) {
    if (!p[key]) continue;
    checked[key] = fn(p[key]);
    if (!checked[key].ok) add('error', 'format', key, checked[key].message);
  }
  const st = stateCode(p.state);
  for (const [key, name] of [['gstin', 'GSTIN'], ['udyamNumber', 'Udyam number'], ['cin', 'CIN']]) {
    if (checked[key]?.ok && st && checked[key].state !== st) {
      add('warning', 'state-mismatch', key, `${name} is registered in ${STATE_NAMES[checked[key].state]}, but the address is in ${p.state}.`);
    }
  }
  if (checked.gstin?.ok && checked.pan?.ok && checked.gstin.pan !== checked.pan.value) add('error', 'pan-mismatch', 'pan', `PAN does not match the PAN inside the GSTIN (${checked.gstin.pan}).`);
  if (checked.cin?.ok && p.incorporationDate && !p.incorporationDate.startsWith(String(checked.cin.year))) {
    add('warning', 'date-mismatch', 'incorporationDate', `CIN says the company was registered in ${checked.cin.year}.`);
  }
  if (p.incorporationDate) {
    const iso = toIsoDate(p.incorporationDate);
    if (!iso) add('error', 'format', 'incorporationDate', 'Registration date is not a valid date.');
    else if (new Date(iso) > today) add('error', 'format', 'incorporationDate', 'Registration date is in the future.');
  }
  if (book && (p.state || p.pincode)) for (const i of book.check(p).issues) add(i.level, 'address', i.field, i.message);
  if (!p.website) add('warning', 'missing', 'website', 'Website is missing. Meta asks for one and says it must load over https.');
  else if (checked.website?.ok && !checked.website.https) add('warning', 'https', 'website', 'Website does not use https. Meta requires a secure address.');
  if (!p.email) add('warning', 'missing', 'email', 'Business email is missing.');
  else if (checked.email?.ok) {
    if (checked.email.free) add('info', 'free-mail', 'email', 'This is a free email address. It cannot prove that you own your website domain.');
    else if (checked.website?.ok && checked.website.host !== checked.email.domain && !checked.website.host.endsWith(`.${checked.email.domain}`)) {
      add('info', 'domain', 'email', `Email domain (${checked.email.domain}) and website domain (${checked.website.host}) are different.`);
    }
  }
  return issues;
}

const words = (s) => clean(s).toLowerCase().replace(/[.,'"()\-/]/g, ' ').replace(/\s+/g, ' ').trim();
const looseName = (s) => words(s).replace(/&/g, ' and ').replace(/^m s /, '').replace(/\bpvt\b/g, 'private').replace(/\bltd\b/g, 'limited').replace(/\s+/g, ' ').trim();
const CANON = {
  legalName: (v) => clean(v).toLowerCase(), tradingName: (v) => clean(v).toLowerCase(),
  registrationNumber: compactId, udyamNumber: compactId, gstin: compactId, cin: compactId, pan: compactId,
  phone: (v) => (checkPhone(v).ok ? checkPhone(v).national : compactId(v)),
  website: (v) => (checkWebsite(v).ok ? checkWebsite(v).host : words(v)),
  state: (v) => stateCode(v) || words(v), pincode: (v) => clean(v).replace(/\D/g, ''),
  incorporationDate: (v) => toIsoDate(v) || words(v), email: (v) => clean(v).toLowerCase(),
};
export const canonical = (key, value) => (CANON[key] || words)(value);

/** Compares two values of one field: 'same', 'near' (Ltd / Limited, punctuation) or 'different'. */
export function compareValues(key, a, b) {
  if (canonical(key, a) === canonical(key, b)) return 'same';
  if (/Name$/.test(key) && looseName(a) === looseName(b)) return 'near';
  if (/^address/.test(key) || key === 'city' || key === 'district') {
    const x = words(a).replace(/ /g, ''); const y = words(b).replace(/ /g, '');
    if (x === y) return 'same';
    if (x && y && (x.includes(y) || y.includes(x))) return 'near';
  }
  return 'different';
}

/**
 * Compares the profile with values read from its documents.
 * documents: [{ id, name, fields: [{ key, value, page }] }]
 */
export function compareSources(profile, documents) {
  const rows = [];
  for (const { key, label } of FIELDS) {
    const sources = documents.flatMap((d) => (d.fields || []).filter((f) => f.key === key && f.value).map((f) => ({ docId: d.id, doc: d.name, value: f.value, page: f.page, manual: !!f.edited })));
    const mine = profile[key] || '';
    if (!sources.length) { rows.push({ key, label, profile: mine, sources, status: mine ? 'unsupported' : 'empty' }); continue; }
    const base = mine || sources[0].value;
    const cmp = sources.map((s) => ({ ...s, result: compareValues(key, base, s.value) }));
    let status = 'match';
    if (!mine) status = cmp.every((s) => s.result === 'same') ? 'not-in-profile' : 'conflict';
    else if (cmp.some((s) => s.result === 'different')) status = 'conflict';
    else if (cmp.some((s) => s.result === 'near')) status = 'near';
    rows.push({ key, label, profile: mine, sources: cmp, status });
  }
  return rows;
}

/** A value as people read it: stored codes such as business type become their names. */
export const displayValue = (key, value) => (key === 'entityType' && ENTITY_TYPES[value]) || value;

/** Turns comparison rows into issues for the consistency step. */
export function comparisonIssues(rows) {
  const out = [];
  for (const r of rows) {
    const list = r.sources.filter((s) => s.result !== 'same').map((s) => `"${displayValue(r.key, s.value)}" in ${s.doc}${s.page ? ` (page ${s.page})` : ''}`).join('; ');
    if (r.status === 'conflict') out.push({ level: 'warning', code: 'conflict', field: r.key, message: `${r.label} is "${displayValue(r.key, r.profile) || 'empty'}" in the profile but ${list}.` });
    if (r.status === 'near') out.push({ level: 'warning', code: 'near', field: r.key, message: `${r.label} is written differently: ${list}. Meta may treat small spelling differences as a mismatch.` });
  }
  const supported = (k) => rows.find((r) => r.key === k)?.sources.length;
  if (!supported('legalName')) out.push({ level: 'warning', code: 'unsupported', field: 'legalName', message: 'No imported document shows your legal business name.' });
  return out;
}

// ---- storage ----
export async function listProfiles() {
  return (await store.list('profiles')).sort((a, b) => a.legalName.localeCompare(b.legalName));
}
export const getProfile = (id) => store.get('profiles', id);
export async function saveProfile(input) {
  const p = normalizeProfile(input);
  if (!p.legalName) throw new Error('Enter the legal business name first.');
  if (looksSynthetic(p, await syntheticRegistry())) throw new Error('This address came from the test address generator, so it cannot be saved in a business profile. Enter your real registered address.');
  const now = new Date().toISOString();
  p.id ||= crypto.randomUUID();
  p.createdAt ||= now; p.updatedAt = now;
  await store.put('profiles', p.id, p);
  return p;
}
export const deleteProfile = (id) => store.remove('profiles', id);

const REGISTRY_LIMIT = 20000;
export const syntheticRegistry = async () => (await store.getMeta('syntheticRegistry')) || [];
export async function rememberSynthetic(keys) {
  const all = [...(await syntheticRegistry()), ...keys];
  await store.setMeta('syntheticRegistry', all.slice(-REGISTRY_LIMIT));
}
