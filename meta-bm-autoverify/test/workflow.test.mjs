import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAction, pickPrimary, portfolioMatches, readVerificationStatus, VerificationWorkflow } from '../extension/verification-workflow.js';
import { PROFILE } from './fixtures.mjs';

test('status is read from Meta wording and not from marketing copy', () => {
  const s = (...l) => readVerificationStatus(l).state;
  assert.equal(s('Verified'), 'verified');
  assert.equal(s('Your business is verified'), 'verified');
  assert.equal(s('Get a Meta Verified badge'), 'unknown');
  assert.equal(s('Once your business is verified, you can access more features'), 'unknown');
  assert.equal(s('Domain verified'), 'unknown');
  assert.equal(s('Unverified'), 'unverified');
  assert.equal(s('Your business is not verified'), 'unverified');
  assert.equal(s('In review'), 'in_review');
  assert.equal(s("We couldn't verify your business"), 'rejected');
  assert.equal(s('More information needed'), 'action_needed');
  assert.equal(s('Verified', 'In review'), 'unknown');                         // contradictory: never report success
  assert.equal(readVerificationStatus(['This business is ineligible for verification']).eligibility, 'ineligible');
  assert.equal(readVerificationStatus(['Not eligible for verification']).eligibility, 'ineligible');
  assert.equal(readVerificationStatus(['Eligible for verification']).eligibility, 'eligible');
});
test('buttons are judged by consequence', () => {
  assert.equal(classifyAction('Start verification'), 'start');
  assert.equal(classifyAction('Next'), 'advance');
  assert.equal(classifyAction('Next', 'By clicking Next, you agree to submit this to Meta'), 'commit');
  assert.equal(classifyAction('Continue', 'Review your information and submit'), 'commit');
  assert.equal(classifyAction('Submit'), 'commit');
  assert.equal(classifyAction('Done'), 'commit');
  assert.equal(classifyAction('Send code'), 'send-code');
  assert.equal(classifyAction('Text me'), 'send-code');
  assert.equal(classifyAction('Cancel'), 'other');
  assert.deepEqual(pickPrimary({ buttons: [{ ref: 1, text: 'Submit' }, { ref: 2, text: 'Finish' }] }).ambiguous, ['Submit', 'Finish']);
  assert.equal(pickPrimary({ buttons: [{ ref: 1, text: 'Next' }, { ref: 2, text: 'Submit' }] }).text, 'Submit');
});
test('portfolio names', () => {
  assert.equal(portfolioMatches('Meera Looms', PROFILE), true);
  assert.equal(portfolioMatches('Kosi Agro', PROFILE), false);
});

// ---- a small model of Meta's screens ----
function harness({ screens: given, start = 'security', profile = PROFILE, compare = [], settings = {}, preflight = [] }) {
  // A read-only Business information page with nothing to fill, unless a test supplies its own.
  const screens = { binfo: { url: 'https://business.facebook.com/latest/settings/business_info', path: '/latest/settings/business_info', onSecurityCenter: false, dialogTitle: '', fields: [], buttons: [] }, ...given };
  const h = { state: null, at: start, clicks: [], fills: [], log: [], statuses: [], t: 0, screens, patch: null };
  const base = { url: 'https://business.facebook.com/latest/settings/security_center', path: '/latest/settings/security_center', ready: true, headings: [], fields: [], files: [], buttons: [], errors: [], text: '', verification: [], dialogLines: [], portfolio: { name: 'Meera Looms', id: '123456' }, onSecurityCenter: true, challenge: null };
  const page = {
    open: async () => 7, navigate: async (_, url) => { if (/business_info/.test(url)) h.at = 'binfo'; else if (/security_center/.test(url)) h.at = 'security'; }, mark: async () => {}, banner: async () => {}, focus: async () => {}, release: async () => {},
    scan: async () => structuredClone({ ...base, ...screens[h.at], ...(h.patch || {}) }),
    fill: async (_, ops) => ops.map((o) => { h.fills.push(o); const f = screens[h.at].fields.find((x) => x.ref === o.ref); if (o.type === 'radio') f.value = f.options.find((x) => x.ref === o.option).label; else if (o.type === 'select') f.value = f.options.find((x) => x.value === o.value).label; else f.value = o.value; return { ref: o.ref, ok: true }; }),
    click: async (_, ref, text) => { h.clicks.push(text); const to = screens[h.at].go?.[text]; if (to) h.at = to; return true; },
  };
  h.wf = new VerificationWorkflow({ load: async () => structuredClone(h.state), save: async (s) => { h.state = structuredClone(s); }, log: async (l, m) => { h.log.push(`${l}: ${m}`); }, now: () => h.t,
    settings: async () => settings, urls: async () => ({ settings: 'https://business.facebook.com/s', security: 'https://business.facebook.com/latest/settings/security_center' }), profile: async () => profile, preflight: async () => preflight, compare: async () => compare, recordStatus: async (r) => { h.statuses.push(r); }, page });
  h.run = async (n = 25) => { for (let i = 0; i < n && h.state.status === 'running'; i++) { h.t += 1000; await h.wf.tick(); } return h.state; };
  return h;
}
const btn = (text, extra) => ({ ref: `b-${text}`, text, ...extra });
const input = (label, value = '', extra = {}) => ({ ref: `f-${label}`, kind: 'text', type: 'text', label, labels: [{ source: 'label', text: label }], value, ...extra });
const BUSINESS_INFO = {
  binfo: { url: 'https://business.facebook.com/latest/settings/business_info', path: '/latest/settings/business_info', onSecurityCenter: false, dialogTitle: '', fields: [], buttons: [btn('Edit')], go: { Edit: 'binfoEdit' } },
  binfoEdit: { url: 'https://business.facebook.com/latest/settings/business_info', path: '/latest/settings/business_info', onSecurityCenter: false, dialogTitle: 'Business portfolio info', buttons: [btn('Save')], go: { Save: 'binfoSaved' }, fields: [input('Business name'), input('Business Tax ID/Registration Number')] },
  binfoSaved: { url: 'https://business.facebook.com/latest/settings/business_info', path: '/latest/settings/business_info', onSecurityCenter: false, dialogTitle: '', fields: [], buttons: [] },
};
// Business information screens are opt-in: most tests only exercise the verification pages.
const happy = ({ info = false } = {}) => ({
  ...(info ? BUSINESS_INFO : {}),
  security: { verification: ['Unverified', 'Eligible for verification'], buttons: [btn('Start verification')], go: { 'Start verification': 'type' } },
  type: { dialogTitle: 'Select your business type', buttons: [btn('Next')], go: { Next: 'details' }, fields: [{ ref: 'rt', kind: 'radio', type: 'radio', label: 'Select your business type', labels: [{ source: 'legend', text: 'Select your business type' }], value: '', options: [{ ref: 'a', label: 'Corporation', value: '1' }, { ref: 'b', label: 'Sole proprietorship', value: '2' }] }] },
  details: { dialogTitle: 'Add business details', buttons: [btn('Next')], go: { Next: 'docs' }, fields: [input('Business Tax ID/Registration Number'), input('Business name')] },
  docs: { dialogTitle: 'Upload documents', buttons: [btn('Submit')], go: { Submit: 'otp' }, files: [{ ref: 'file', label: 'Upload', accept: '.pdf' }] },
  otp: { dialogTitle: 'Enter code', challenge: { type: 'otp', evidence: 'Code' }, buttons: [btn('Next')] },
  done: { dialogTitle: '', verification: ['In review'], buttons: [] },
});

test('full run: business info reviewed and saved, verification started, approval before submit, pause for the code, then track the status', async () => {
  const h = harness({ screens: happy({ info: true }) });
  await h.wf.start({ profileId: 'p1' });
  let s = await h.run();
  assert.equal(s.wait.kind, 'review', 'business information is reviewed before anything is saved');
  assert.equal(s.wait.title, 'Review the business details before saving');
  assert.deepEqual(h.clicks, ['Edit']);
  assert.deepEqual(h.fills.map((f) => f.value).sort(), ['MEERA HANDLOOM TEXTILES', 'UDYAM-BR-26-0012345']);
  assert.ok(!h.clicks.includes('Save'), 'nothing saved before approval');
  await h.wf.approve(s.businessReview.hash); s = await h.run();
  assert.ok(s.infoDone);
  assert.deepEqual(h.clicks, ['Edit', 'Save', 'Start verification', 'Next', 'Next']);
  assert.equal(s.wait.kind, 'documents');
  assert.deepEqual(h.fills.slice(2).map((f) => f.value || f.option), ['b', 'UDYAM-BR-26-0012345', 'MEERA HANDLOOM TEXTILES']);
  s = await h.wf.continue(); s = await h.run();
  assert.equal(s.wait.kind, 'review');
  assert.equal(s.review.final, true);
  assert.deepEqual(s.review.earlier.flatMap((e) => e.items.map((i) => i.value)), ['MEERA HANDLOOM TEXTILES', 'UDYAM-BR-26-0012345', 'Sole proprietorship', 'UDYAM-BR-26-0012345', 'MEERA HANDLOOM TEXTILES']);
  assert.ok(!h.clicks.includes('Submit'), 'nothing submitted before approval');
  await h.wf.continue();                                                    // "continue" is not an approval
  await h.run(); assert.ok(!h.clicks.includes('Submit'));
  await assert.rejects(h.wf.approve('wrong'), /changed/);
  assert.ok(!h.clicks.includes('Submit'));
  await h.wf.approve(s.review.hash); s = await h.run();
  assert.equal(h.clicks.filter((c) => c === 'Submit').length, 1);
  assert.equal(s.wait.kind, 'otp'); assert.equal(s.step, 'user_challenge'); assert.ok(!s.done.includes('track_status'));
  const before = h.fills.length;
  await h.wf.continue(); s = await h.run();
  assert.equal(s.wait.kind, 'otp'); assert.match(s.wait.detail, /still on the page/);
  assert.equal(h.fills.length, before, 'the code is never typed');
  h.at = 'done'; await h.wf.continue(); s = await h.run();
  assert.equal(s.status, 'done'); assert.match(s.message, /In review/);
  assert.deepEqual(h.statuses.map((x) => x.state), ['unverified', 'in_review']);
});

test('business details are not saved unless the reviewed page is approved as shown', async () => {
  const h = harness({ screens: happy({ info: true }) });
  await h.wf.start({ profileId: 'p1' }); const s = await h.run();
  assert.equal(s.businessReview.button, 'Save');
  await assert.rejects(h.wf.approve('wrong'), /changed/);
  assert.ok(!h.clicks.includes('Save'));
});

test('an approval is void if the page changes', async () => {
  const h = harness({ screens: { ...happy({ info: false }), docs: { dialogTitle: 'Confirm', fields: [input('Business name', PROFILE.legalName)], buttons: [btn('Submit')], go: { Submit: 'done' } } } });
  await h.wf.start({ profileId: 'p1' }); let s = await h.run();
  assert.equal(s.wait.kind, 'review');
  h.screens.docs.fields[0].value = 'Someone Else';
  await h.wf.approve(s.review.hash); s = await h.run();
  assert.ok(!h.clicks.includes('Submit')); assert.equal(s.wait.kind, 'fields'); assert.equal(s.wait.items[0].status, 'conflict');
});

test('an unanswered submission is never repeated', async () => {
  const sc = happy({ info: false }); sc.docs = { dialogTitle: 'Confirm', fields: [input('Business name')], buttons: [btn('Submit')] };
  const h = harness({ screens: sc }); await h.wf.start({ profileId: 'p1' }); let s = await h.run();
  await h.wf.approve(s.review.hash); s = await h.run(60);
  assert.equal(s.wait.kind, 'status-unknown');
  await h.wf.continue(); s = await h.run(60);
  assert.equal(h.clicks.filter((c) => c === 'Submit').length, 1); assert.equal(s.wait.kind, 'review');
  assert.equal(h.statuses.some((x) => x.state === 'verified'), false);
});

test('business type is always Sole proprietorship on Meta\'s form, whatever the profile says', async () => {
  const { matchFields } = await import('../extension/lib/field-matcher.js');
  const field = { ref: 'rt', kind: 'radio', type: 'radio', label: 'Select your business type', labels: [{ source: 'legend', text: 'Select your business type' }], value: '',
    options: [{ ref: 'a', label: 'Corporation', value: '1' }, { ref: 'b', label: 'Sole proprietorship', value: '2' }, { ref: 'c', label: 'Private company', value: '3' }] };
  for (const entityType of ['private_limited', 'partnership', 'sole_proprietorship', undefined]) {
    const [r] = matchFields([field], { ...PROFILE, entityType }, {});
    assert.equal(r.key, 'entityType');
    assert.equal(r.op.option, 'b', `profile ${entityType} still picks Sole proprietorship`);
  }
});
test('a chosen portfolio that is not open on Meta stops the run before anything is pressed', async () => {
  const h = harness({ screens: happy({ info: true }), settings: { selectedPortfolio: { id: '999999', name: 'Kosi Agro' } } });
  await h.wf.start({ profileId: 'p1' }); const s = await h.run();
  assert.equal(s.wait.kind, 'portfolio'); assert.match(s.wait.title, /Switch to the portfolio you chose/);
  assert.deepEqual(h.clicks, []);
});
test('ineligible, disabled, verified and in-review portfolios are left alone', async () => {
  for (const [screen, status, re] of [
    [{ verification: ['Unverified', 'Ineligible for verification'], buttons: [btn('Start verification')] }, 'done', /cannot be verified/],
    [{ verification: ['Unverified'], buttons: [btn('Start verification', { disabled: true })] }, 'waiting', /disabled/],
    [{ verification: ['Verified'], buttons: [] }, 'done', /Nothing to submit/],
    [{ verification: ['In review'], buttons: [btn('Start verification')] }, 'done', /already with Meta/],
  ]) {
    const h = harness({ screens: { security: screen } }); await h.wf.start({ profileId: 'p1' }); const s = await h.run();
    assert.equal(s.status, status); assert.match(s.wait?.title || s.message, re); assert.deepEqual(h.clicks, []);
  }
});
test('asks before using a portfolio with another name', async () => {
  const sc = happy({ info: false }); sc.security.portfolio = { name: 'Kosi Agro', id: '9' };
  const h = harness({ screens: sc }); await h.wf.start({ profileId: 'p1' }); const s = await h.run();
  assert.equal(s.wait.kind, 'portfolio'); assert.deepEqual(h.clicks, []);
});
test('will not start with a broken profile, and pauses on document differences', async () => {
  const bad = harness({ screens: happy({ info: false }), preflight: [{ level: 'error', message: 'GSTIN check digit is wrong.' }] });
  await assert.rejects(bad.wf.start({ profileId: 'p1' }), /check digit/);
  const sc = happy({ info: false }); sc.docs = { dialogTitle: 'Confirm', buttons: [btn('Submit')], go: { Submit: 'done' } };
  const h = harness({ screens: sc, compare: [{ level: 'warning', message: 'Name differs' }] }); await h.wf.start({ profileId: 'p1' }); let s = await h.run();
  assert.equal(s.wait.kind, 'consistency'); await h.wf.continue(); s = await h.run(); assert.equal(s.wait.kind, 'review');
});
test('pause stops all activity; resume continues; stop is final', async () => {
  const h = harness({ screens: happy({ info: false }) }); await h.wf.start({ profileId: 'p1' });
  await h.wf.pause(); await h.run(); await h.wf.tick(); assert.deepEqual(h.clicks, []);
  await h.wf.resume(); await h.run(); assert.ok(h.clicks.length);
  await h.wf.stop(); const n = h.clicks.length; await h.wf.continue(); await h.wf.tick(); assert.equal(h.clicks.length, n); assert.equal(h.state.status, 'stopped');
});
test('login, CAPTCHA and send-code screens wait for the user', async () => {
  for (const type of ['login', 'captcha']) { const h = harness({ screens: { security: { challenge: { type } } } }); await h.wf.start({ profileId: 'p1' }); const s = await h.run(); assert.equal(s.wait.kind, type); }
  const sc = happy({ info: false }); sc.type = { dialogTitle: 'Get a code', buttons: [btn('Send code')] };
  const h = harness({ screens: sc }); await h.wf.start({ profileId: 'p1' }); const s = await h.run(); assert.equal(s.wait.kind, 'send-code'); assert.ok(!h.clicks.includes('Send code'));
});
test('status-only mode never presses anything', async () => {
  const h = harness({ screens: happy({ info: false }) }); await h.wf.start({ mode: 'status' }); const s = await h.run(); assert.equal(s.status, 'done'); assert.deepEqual(h.clicks, []); assert.equal(h.statuses[0].state, 'unverified');
});
