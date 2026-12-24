import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, matchFields } from '../extension/lib/field-matcher.js';
import { GSTIN, PROFILE } from './fixtures.mjs';

let n = 0;
const field = (label, extra = {}) => ({ ref: `r${++n}`, kind: 'text', type: 'text', label, labels: [{ source: 'label', text: label }], value: '', placeholder: '', options: [], ...extra });
const opts = (...xs) => xs.map((label, i) => ({ ref: `o${i}`, label, value: String(i) }));
const one = (f, profile = PROFILE, o) => matchFields([f], profile, o)[0];

test('matches the labels Meta uses', () => {
  const want = { 'Business Tax ID/Registration Number': 'UDYAM-BR-26-0012345', 'Business name': 'MEERA HANDLOOM TEXTILES', 'Legal business name': 'MEERA HANDLOOM TEXTILES',
    'Alternative business name (optional)': 'Meera Looms', 'Address line 1': PROFILE.addressLine1, 'Street address': PROFILE.addressLine1, 'City': 'Patna', 'City/Town': 'Patna', 'ZIP/Postal code': '800001', 'PIN code': '800001',
    'Business phone number': '+919876543210', 'Business email': PROFILE.email, 'Website URL': PROFILE.website, 'Domain': 'meeralooms.example', 'GSTIN': GSTIN, 'Udyam registration number': PROFILE.udyamNumber, 'Date of incorporation': null };
  for (const [label, value] of Object.entries(want)) {
    const r = one(field(label));
    if (value === null) assert.equal(r.status, 'manual', label); else { assert.equal(r.status, 'fill', `${label}: ${r.reason}`); if (!/^(Address line 1|Street)/.test(label)) assert.equal(r.op.value, value, label); }
  }
});
test('joins address lines only when the form has one address field', () => {
  assert.equal(one(field('Street address')).op.value, `${PROFILE.addressLine1}, ${PROFILE.addressLine2}`);
  assert.deepEqual(matchFields([field('Address line 1'), field('Address line 2 (optional)')], PROFILE).map((r) => r.op.value), [PROFILE.addressLine1, PROFILE.addressLine2]);
});
test('uses the national phone number when the country code is separate', () => {
  const r = matchFields([field('Country code', { kind: 'select', options: opts('US +1', 'India (+91)') }), field('Phone number')], PROFILE);
  assert.deepEqual([r[0].op.value, r[1].op.value], ['1', '9876543210']);
});
test('replaces a preselected calling code only while the phone number is empty', () => {
  const code = (phone) => matchFields([field('Country code', { kind: 'select', value: 'US +1', options: opts('US +1', 'IN +91') }), field('Phone number', { value: phone })], PROFILE)[0].status;
  assert.deepEqual([code(''), code('4155550100')], ['fill', 'conflict']);
});
test('dropdowns and radios pick an exact option, never a near one', () => {
  assert.equal(one(field('State', { kind: 'select', options: opts('Assam', 'BIHAR') })).op.text, 'BIHAR');
  assert.equal(one(field('State', { kind: 'select', options: opts('Assam', 'Goa') })).status, 'manual');
  const types = opts('Corporation', 'Sole proprietorship', 'Partnership', 'Private company', 'Institution');
  assert.equal(one(field('Select your business type', { kind: 'radio', options: types })).op.text, 'Sole proprietorship');
  // Business type is always Sole proprietorship, whatever the profile says (user's instruction).
  assert.equal(one(field('Business type', { kind: 'radio', options: types }), { ...PROFILE, entityType: 'llp' }).op.text, 'Sole proprietorship');
});
test('never fills secrets, payment or personal details', () => {
  for (const l of ['Password', 'Enter the 6-digit code', 'Verification code', 'One-time password', 'Bank account number', 'CVV', 'Aadhaar number', 'Date of birth']) assert.equal(one(field(l)).status, 'forbidden', l);
  assert.equal(one(field('Business name', { type: 'password' })).status, 'forbidden');
  assert.equal(one(field('Password'), PROFILE, { custom: { 'text:password': 'legalName' } }).status, 'forbidden');
  assert.equal(one(field('First name')).status, 'manual');
  assert.equal(one(field('Permanent account number (PAN)'), { ...PROFILE, pan: 'ABCPM1234F' }).status, 'fill');
});
test('never ticks a declaration', () => {
  const r = one(field('I certify that this information is true and correct', { kind: 'checkbox', checked: false }), PROFILE, { decisions: { 'checkbox:i certify that this information is true and correct': 'use-profile' } });
  assert.deepEqual([r.status, r.consent, r.op], ['manual', true, undefined]);
  const w = one(field("My business doesn't have a website", { kind: 'checkbox', checked: false }), { ...PROFILE, website: '' });
  assert.deepEqual(w.op, { type: 'check', checked: true });
});
test('never overwrites a different value without a decision', () => {
  const f = field('Business name', { value: 'Meera Textiles' });
  assert.equal(one(f).status, 'conflict');
  assert.equal(one(f, PROFILE, { decisions: { 'text:business name': 'use-profile' } }).status, 'fill');
  assert.equal(one(f, PROFILE, { decisions: { 'text:business name': 'keep' } }).status, 'kept');
  assert.equal(one(field('Phone', { value: '098765 43210' })).status, 'ok');
});
test('reports missing data instead of guessing', () => {
  assert.equal(one(field('Website'), { ...PROFILE, website: '' }).status, 'missing');
  assert.equal(one(field('Website (optional)', { optional: true }), { ...PROFILE, website: '' }).status, 'optional');
  assert.equal(one(field('Registration number'), { ...PROFILE, metaIdKey: '' }).status, 'manual');
  assert.equal(one(field('Favourite colour')).status, 'manual');
});
test('falls back to placeholder and field name, and honours saved matches', () => {
  assert.equal(one({ ...field(''), labels: [{ source: 'placeholder', text: 'City' }] }).key, 'city');
  assert.equal(one({ ...field(''), labels: [{ source: 'name', text: 'postal code' }] }).key, 'pincode');
  assert.equal(one(field('Vendor ref'), PROFILE, { custom: { 'text:vendor ref': 'legalName' } }).op.value, PROFILE.legalName);
});
test('two fields with one label stay separate', () => {
  const r = matchFields([field('Colour'), field('Colour')], PROFILE);
  assert.notEqual(r[0].id, r[1].id);
});
test('writes dates only in a stated order', () => {
  assert.equal(formatDate('2019-04-01', 'DD/MM/YYYY'), '01/04/2019');
  assert.equal(formatDate('2019-04-01', 'mm-dd-yyyy'), '04-01-2019');
  assert.equal(formatDate('2019-04-01', 'Date'), null);
});
