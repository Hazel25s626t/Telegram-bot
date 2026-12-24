import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkCin, checkGstin, checkPhone, checkUdyam, checkWebsite, stateCode, toIsoDate } from '../extension/lib/validators.js';
import { AddressBook, exportAddresses, looksSynthetic, syntheticKey, TEST_BANNER } from '../extension/address-generator.js';
import { compareSources, comparisonIssues, compareValues, metaRegistrationId, normalizeProfile, validateProfile } from '../extension/business-manager.js';
import { extractFields } from '../extension/lib/field-extractor.js';
import { asText, GST_LINES, GSTIN, PROFILE, UDYAM_LINES } from './fixtures.mjs';

const book = new AddressBook(JSON.parse(readFileSync(new URL('../extension/india-addresses.json', import.meta.url))));

test('identifiers: format, check digit and state', () => {
  assert.equal(checkGstin('27AAPFU0939F1ZV').ok, true);                       // published example with a valid check digit
  assert.match(checkGstin('27AAPFU0939F1ZW').message, /check digit/);
  assert.equal(checkGstin(GSTIN).state, 'BR');
  assert.equal(checkUdyam('udyam br 26 0012345').value, 'UDYAM-BR-26-0012345');
  assert.equal(checkUdyam('UDYAM-XX-26-0012345').ok, false);
  assert.deepEqual([checkCin('U72900BR2020PTC012345').year, checkCin('U72900BR2020PTC012345').state], [2020, 'BR']);
  assert.equal(checkPhone('0612-2234567').value, '+916122234567');
  assert.equal(checkPhone('+91 98765 43210').national, '9876543210');
  assert.equal(checkPhone('+1 415 555 0100').ok, false);
  assert.equal(checkWebsite('example.com').value, 'https://example.com');
  assert.equal(checkWebsite('javascript:alert(1)').ok, false);
  assert.equal(toIsoDate('01/04/2019'), '2019-04-01');
  assert.equal(toIsoDate('31/02/2019'), null);
  assert.equal(toIsoDate('12th day of March 2020'), '2020-03-12');
  assert.equal(stateCode('Orissa'), 'OD');
});

test('dataset covers every state and union territory', () => {
  assert.equal(book.states.length, 36);
  assert.ok(book.byPin.size > 19000);
  for (const s of book.states) for (const d of s.districts) for (const c of d.cities) { assert.ok(c.name.length > 1); assert.ok(Object.keys(c.pins).length); }
});

test('address checks find state, district and PIN mismatches', () => {
  assert.equal(book.check({ state: 'Bihar', district: 'Patna', city: 'Patna', pincode: '800001' }).issues.length, 0);
  assert.match(book.check({ state: 'Kerala', pincode: '800001' }).issues[0].message, /Bihar, not Kerala/);
  assert.equal(book.check({ state: 'Bihar', district: 'Gaya', pincode: '800001' }).ok, false);
  assert.equal(book.check({ state: 'Karnataka', city: 'Bangalore', pincode: '560001' }).issues.length, 0);
  assert.equal(book.check({ state: 'Bihar', pincode: '012345' }).ok, false);
});

test('synthetic addresses are consistent, reproducible and always labelled', () => {
  const a = book.generate({ count: 200, seed: 'x' });
  assert.deepEqual(a, book.generate({ count: 200, seed: 'x' }));
  for (const x of a.addresses) {
    assert.equal(x.synthetic, true); assert.match(x.line1, /^TST-\d{4}, /);
    assert.deepEqual(book.check(x).issues, [], JSON.stringify(x));
  }
  assert.ok(book.generate({ count: 20, state: 'Bihar', district: 'Patna' }).addresses.every((x) => x.district === 'Patna'));
  assert.ok(exportAddresses(a.addresses, 'text').startsWith(TEST_BANNER));
  assert.ok(JSON.parse(exportAddresses(a.addresses, 'json')).addresses.every((x) => x.synthetic));
  assert.equal(exportAddresses(a.addresses, 'csv').split('\n').length, 202);
});

test('synthetic addresses are refused in real profiles, even with the code removed', () => {
  const [a] = book.generate({ seed: 'y' }).addresses;
  const p = { ...PROFILE, addressLine1: a.line1, city: a.city, district: a.district, state: a.state, pincode: a.pincode };
  assert.ok(validateProfile(p, { book }).some((i) => i.code === 'synthetic' && i.level === 'error'));
  const edited = { ...p, addressLine1: a.line1.replace(/^TST-\d{4}, /, '') };
  assert.equal(looksSynthetic(edited, []), false);
  assert.equal(looksSynthetic(edited, [syntheticKey(a)]), true);
  assert.equal(looksSynthetic(PROFILE, [syntheticKey(a)]), false);
});

test('a complete genuine profile has no errors', () => {
  const issues = validateProfile(PROFILE, { book });
  assert.deepEqual(issues.filter((i) => i.level !== 'info'), []);
});
test('profile validation reports real problems', () => {
  const codes = (p) => validateProfile(p, { book }).map((i) => `${i.level}:${i.field}`);
  assert.ok(codes({ ...PROFILE, legalName: '' }).includes('error:legalName'));
  assert.ok(codes({ ...PROFILE, state: 'Kerala' }).includes('error:pincode'));
  assert.ok(codes({ ...PROFILE, state: 'Kerala' }).includes('warning:gstin'));
  assert.ok(codes({ ...PROFILE, pan: 'ABCDE1234F' }).includes('error:pan'));
  assert.ok(codes({ ...PROFILE, website: 'http://meeralooms.example' }).includes('warning:website'));
  assert.ok(codes({ ...PROFILE, metaIdKey: '' }).includes('warning:metaIdKey'));
  assert.equal(metaRegistrationId({ ...PROFILE, metaIdKey: '' }).key, null);
  assert.equal(normalizeProfile({ ...PROFILE, legalName: '  MEERA   HANDLOOM TEXTILES ' }).legalName, 'MEERA HANDLOOM TEXTILES');
});

const pages = (lines, method = 'text', confidence = 1) => [{ n: 1, text: asText(lines), method, confidence }];
const byKey = (r) => Object.fromEntries(r.fields.map((f) => [f.key, f.value]));
test('reads a Udyam certificate', () => {
  const r = extractFields(pages(UDYAM_LINES)); const v = byKey(r);
  assert.equal(r.type, 'udyam');
  assert.deepEqual(v, { udyamNumber: 'UDYAM-BR-26-0012345', legalName: 'MEERA HANDLOOM TEXTILES', entityType: 'sole_proprietorship', incorporationDate: '2019-04-01',
    addressLine1: '12, Shanti Bhawan, Boring Road', addressLine2: 'Sri Krishnapuri, Patna Sadar', city: 'Patna', district: 'PATNA', state: 'Bihar', pincode: '800001', phone: '+919876543210', email: 'accounts@meeralooms.example' });
});
test('reads a GST certificate', () => {
  const r = extractFields(pages(GST_LINES)); const v = byKey(r);
  assert.equal(r.type, 'gst');
  assert.deepEqual([v.gstin, v.legalName, v.tradingName, v.entityType, v.addressLine1, v.addressLine2, v.city, v.pincode, v.state],
    [GSTIN, 'MEERA HANDLOOM TEXTILES', 'Meera Looms', 'sole_proprietorship', '12, Shanti Bhawan, Boring Road', 'Sri Krishnapuri', 'Patna', '800001', 'Bihar']);
  assert.equal(v.registrationNumber, undefined);
});
test('reads a certificate of incorporation', () => {
  const r = extractFields([{ n: 1, method: 'text', confidence: 1, text: 'Ministry of Corporate Affairs\nCertificate of Incorporation\nI hereby certify that KOSI AGRO FOODS PRIVATE LIMITED is incorporated on this Twelfth day of March Two thousand twenty\nThe Corporate Identity Number of the company is U15400BR2020PTC045678.' }]);
  const v = byKey(r);
  assert.deepEqual([r.type, v.legalName, v.cin, v.entityType], ['incorporation', 'KOSI AGRO FOODS PRIVATE LIMITED', 'U15400BR2020PTC045678', 'private_limited']);
});
test('repairs OCR digits only inside the ID format and lowers confidence', () => {
  const r = extractFields([{ n: 1, method: 'ocr', confidence: 0.9, text: 'UDYAM REGISTRATION CERTIFICATE\nUDYAM REGISTRATION NUMBER UDYAM-BR-26-OO12345' }]);
  assert.equal(r.fields[0].value, 'UDYAM-BR-26-0012345');
  assert.ok(r.fields[0].confidence < 0.7);
});
test('prose and empty documents do not produce invented fields', () => {
  assert.deepEqual(extractFields([{ n: 1, method: 'text', confidence: 1, text: 'The state of the city is a matter for the district. Please write your email to us.' }]).fields, []);
  assert.deepEqual(extractFields([{ n: 1, method: 'ocr', confidence: 0, text: '' }]).fields, []);
});

test('comparison separates same, near and different values', () => {
  assert.equal(compareValues('legalName', 'Kosi Agro Pvt Ltd', 'KOSI AGRO PRIVATE LIMITED'), 'near');
  assert.equal(compareValues('legalName', 'Kosi Agro', 'kosi  agro'), 'same');
  assert.equal(compareValues('phone', '+919876543210', '09876543210'), 'same');
  const docs = [{ id: 'd', name: 'udyam.pdf', fields: [{ key: 'legalName', value: 'MEERA HANDLOOM TEXTILE', page: 1 }, { key: 'pincode', value: '800001', page: 1 }] }];
  const rows = compareSources(PROFILE, docs);
  assert.equal(rows.find((r) => r.key === 'legalName').status, 'conflict');
  assert.equal(rows.find((r) => r.key === 'pincode').status, 'match');
  assert.ok(comparisonIssues(rows).some((i) => i.field === 'legalName' && /udyam\.pdf/.test(i.message)));
});
