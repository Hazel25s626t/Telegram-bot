import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyBm } from '../extension/lib/bm-status.js';

test('business card statuses are read from the words Meta shows', () => {
  assert.deepEqual(classifyBm('Lokesh Agency\nActive\nUnverified\nBM1\nAdmin').statuses, ['Unverified', 'Active', 'Admin']);
  assert.deepEqual(classifyBm('Hazel Agency\nActive\nVerified\nAdmin').statuses, ['Verified', 'Active', 'Admin']);
});
test('unverified and not verified are never counted as verified', () => {
  assert.ok(!classifyBm('Unverified').statuses.includes('Verified'));
  assert.ok(!classifyBm('Not verified yet').statuses.includes('Verified'));
  assert.ok(!classifyBm('Get verified today').statuses.includes('Verified'));
  assert.ok(!classifyBm('To be verified').statuses.includes('Verified'));
});
test('restricted, disabled and in review are reported; inactive is not active', () => {
  assert.deepEqual(classifyBm('Restricted access').statuses, ['Restricted']);
  assert.deepEqual(classifyBm('Disabled').statuses, ['Disabled']);
  assert.deepEqual(classifyBm('Verification in review').statuses, ['In review']);
  assert.deepEqual(classifyBm('Inactive').statuses, []);
});
test('empty or unrelated text gives no statuses', () => {
  assert.deepEqual(classifyBm('').statuses, []);
  assert.deepEqual(classifyBm(undefined).statuses, []);
});
