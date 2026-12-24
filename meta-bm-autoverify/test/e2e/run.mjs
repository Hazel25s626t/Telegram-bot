// End-to-end test in a real Chromium with the real extension.
// business.facebook.com is mapped to a local HTTPS server, so nothing reaches Meta.
//   CHROME_PATH=/path/to/chrome npm run test:e2e
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';
import { GSTIN } from '../fixtures.mjs';

const root = resolve(import.meta.dirname, '../..'); const need = createRequire(import.meta.url);
const shots = process.env.SHOTS || join(root, 'test/e2e/output'); mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- local stand-in for business.facebook.com ----
const tls = mkdtempSync(join(tmpdir(), 'bmav-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=business.facebook.com', '-keyout', join(tls, 'k.pem'), '-out', join(tls, 'c.pem')], { stdio: 'ignore' });
const umd = (p, f) => readFileSync(join(need.resolve(`${p}/package.json`), '..', 'umd', f));
const files = { '/react.js': umd('react', 'react.development.js'), '/react-dom.js': umd('react-dom', 'react-dom.development.js'), '/mock.js': readFileSync(join(import.meta.dirname, 'mock-meta.js')) };
const seen = [];
const server = https.createServer({ key: readFileSync(join(tls, 'k.pem')), cert: readFileSync(join(tls, 'c.pem')) }, (req, res) => {
  const p = new URL(req.url, 'https://x').pathname; seen.push(`${req.headers.host}${p}`);
  if (files[p]) { res.setHeader('content-type', 'text/javascript'); return res.end(files[p]); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  // Meta serves a strict CSP; the extension has to work under one.
  res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'");
  return res.end('<!doctype html><html lang="en"><title>Meta mock</title><div id="root"></div><script src="/react.js"></script><script src="/react-dom.js"></script><script src="/mock.js"></script>');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, pipe: true, protocolTimeout: 25000, enableExtensions: [join(root, 'extension')], defaultViewport: { width: 1280, height: 900 },
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--ignore-certificate-errors', '--allow-insecure-localhost', `--host-resolver-rules=MAP business.facebook.com 127.0.0.1:${server.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] });
const problems = []; const requests = [];
let failed = 0; let passed = 0;
const only = process.env.ONLY && new RegExp(process.env.ONLY); const step = async (name, fn) => { if (only && !only.test(name)) return; const t = Date.now(); try { await fn(); passed++; console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 40).join('\n     ')}`); await ui?.bringToFront(); console.log('     toast:', await ui?.evaluate(() => document.getElementById('toast')?.innerText)); await ui?.screenshot({ path: join(shots, `fail-${failed}.png`) }).catch(() => {}); } };

const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('/background.js'), { timeout: 15000 });
const id = new URL(sw.url()).host; const worker = await sw.worker(); worker.on('console', (m) => { if (m.type() === 'error') problems.push(`worker: ${m.text()}`); });
const watch = (page, name) => { page.on('console', (m) => { if (m.type() === 'error') problems.push(`${name}: ${m.text()}`); }); page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`)); page.on('request', (r) => requests.push(r.url())); };
const ui = await browser.newPage(); watch(ui, 'dashboard');
await ui.goto(`chrome-extension://${id}/popup.html?view=tab`); await ui.waitForSelector('main h1');

const text = () => ui.$eval('main', (m) => m.innerText);
const press = async (label, scope = 'body') => { const ok = await ui.evaluate((l, s) => { const xs = [...document.querySelectorAll(`${s} button`)].filter((x) => x.innerText.trim() === l && !x.disabled && x.checkVisibility()); const b = xs[0]; b?.click(); return !!b; }, label, scope); if (!ok) throw new Error(`No enabled button "${label}" in:\n${await ui.evaluate(() => document.body.innerText.slice(0, 1500))}`); };
const until = async (fn, what, ms = 30000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(150); } throw new Error(`Timed out: ${what}. Last: ${JSON.stringify(last)}\n${(await text()).slice(0, 1200)}`); };
const tab = async (name, head = name) => { await ui.bringToFront(); await press(name, '#tabs'); await until(async () => (await ui.$eval('main h1', (x) => x.innerText)) === head, `tab ${name}`); };
const upload = async (file) => { const i = await ui.$('input[type=file]'); await i.uploadFile(join(root, 'test/fixtures', file)); };
const wf = () => ui.evaluate(async () => (await chrome.storage.session.get('workflow')).workflow || null);
const waitFor = (kind) => until(async () => { const s = await wf(); return s && (s.wait?.kind === kind || s.status === kind) ? s : (s && `${s.status}/${s.step}/${s.wait?.title || s.message}`) && false; }, `workflow ${kind}`).catch(async (e) => { const s = await wf(); throw new Error(`${e.message.slice(0, 200)}\nworkflow: ${JSON.stringify({ status: s?.status, step: s?.step, wait: s?.wait, message: s?.message, scanErrors: s?.errors })}`); });
const setField = (label, value) => ui.evaluate((l, v) => { const lab = [...document.querySelectorAll('main label')].find((x) => x.firstChild.textContent.trim() === l); const c = document.getElementById(lab.htmlFor); c.value = v; c.dispatchEvent(new Event(c.matches('select') ? 'change' : 'input', { bubbles: true })); }, label, value);
const values = () => ui.evaluate(() => Object.fromEntries([...document.querySelectorAll('main .field')].map((f) => [f.querySelector('label').firstChild.textContent.trim(), f.querySelector('input,select').value])));
const shot = async (name) => { await ui.bringToFront(); await ui.screenshot({ path: join(shots, `${name}.png`) }); };
const metaPage = async () => { const t = await browser.waitForTarget((x) => x.type() === 'page' && x.url().startsWith('https://business.facebook.com/')); return t.page(); };

await step('every section opens', async () => {
  for (const n of ['Business Profiles', 'Document Manager', 'Address Generator', 'BM Autofill', 'Verification Status', 'Settings', 'Dashboard']) { await tab(n); await sleep(80); await shot(`empty-${n.toLowerCase().replace(/ /g, '-')}`); }
});

await step('imports a text PDF and creates a profile from it', async () => {
  await tab('Document Manager'); await upload('specimen-udyam.pdf');
  await until(async () => /Details found/.test(await text()), 'document detail');
  const t = await ui.evaluate(() => [...document.querySelectorAll('main tbody tr')].map((r) => `${r.cells[1].innerText.split('\n')[0]}=${r.cells[2].querySelector('input,select').value}`));
  assert.ok(t.includes('Udyam registration number=UDYAM-BR-26-0012345') && t.includes('Legal business name=MEERA HANDLOOM TEXTILES') && t.includes('PIN code=800001') && t.includes('Address line 1=12, Shanti Bhawan, Boring Road'), t.join('; '));
  await shot('document-detail');
  await press('Create profile from this'); await until(async () => /New business profile/.test(await text()), 'editor');
  await setField('Trading name', 'Meera Looms'); await setField('Website', 'meeralooms.example'); await setField('Business category', 'Textiles and apparel');
  await press('Save profile'); await until(async () => (await ui.$eval('main h1', (x) => x.innerText)) === 'MEERA HANDLOOM TEXTILES', 'saved profile');
  const v = await values(); assert.equal(v.Website, 'https://meeralooms.example'); assert.equal(v['Business type'], 'sole_proprietorship');
  assert.match(await text(), /Compared with your documents/); await sleep(200); await shot('profile-editor');
});

await step('reads a scan with OCR and flags differences', async () => {
  await tab('Document Manager'); await upload('specimen-gst-scan.jpg');
  await until(async () => /GST registration certificate/.test(await ui.evaluate(() => document.querySelector('main select')?.selectedOptions[0]?.innerText || '')), 'OCR result', 90000);
  const got = await ui.evaluate(() => Object.fromEntries([...document.querySelectorAll('main tbody tr')].map((r) => [r.cells[1].innerText.split('\n')[0], r.cells[2].querySelector('input,select').value])));
  console.log('     OCR:', JSON.stringify(got));
  assert.equal(got.GSTIN, GSTIN); assert.equal(got['Legal business name'], 'MEERA HANDLOOM TEXTILES'); assert.equal(got['PIN code'], '800001'); await shot('ocr-detail');
});
await step('reads a scanned PDF and a protected PDF', async () => {
  await tab('Settings'); await setField('Document language', 'eng+hin'); await until(async () => (await ui.evaluate(async () => (await chrome.storage.local.get('settings')).settings.ocrLangs.length)) === 2, 'Hindi and English set');
  await tab('Document Manager'); await upload('specimen-gst-scan.pdf');
  await until(async () => /specimen-gst-scan\.pdf/.test(await ui.$eval('main h1', (x) => x.innerText)), 'scanned pdf', 90000); assert.match(await text(), /OCR|Clear|Check/); assert.ok((await ui.$$('main tbody tr')).length >= 6);
  await tab('Document Manager'); await upload('specimen-protected.pdf');
  await until(() => ui.$('dialog input[type=password]'), 'password prompt'); await ui.type('dialog input', 'wrong'); await press('Open', 'dialog');
  await until(async () => /not correct/.test(await ui.$eval('dialog', (d) => d.innerText)), 'wrong password'); await ui.type('dialog input', 'test-1234'); await press('Open', 'dialog');
  await until(async () => /specimen-protected\.pdf/.test(await ui.$eval('main h1', (x) => x.innerText)), 'protected pdf'); assert.ok((await ui.$$('main tbody tr')).length >= 6);
});
await step('checklist and drafts: labelled, stored separately', async () => {
  await tab('Document Manager'); assert.match(await text(), /Proof of legal business name\s+Covered/); await shot('documents');
  await press('Create draft'); await until(async () => /Business information summary - MEERA/.test(await text()), 'draft listed');
  const opened = await browser.waitForTarget((t) => t.url().startsWith(`blob:chrome-extension://${id}`)); assert.ok(opened); await (await opened.page())?.close(); await ui.bringToFront();
  const d = await ui.evaluate(async () => { const m = await import('/document-manager.js'); const { extractText } = await import('/pdf-processor.js'); const x = (await m.listDocuments()).find((y) => y.kind === 'draft'); const { bytes } = await m.originalBytes(x.id); const r = await extractText(bytes, 'application/pdf', { mode: 'never' }); return { block: m.uploadBlock(x), text: r.pages.map((p) => p.text).join('\n') }; });
  assert.ok(d.block); assert.match(d.text, /DRAFT - prepared by you/); assert.match(d.text, /not an official or government-issued\s+document/); assert.match(d.text, /UDYAM-BR-26-0012345/);
});

await step('synthetic addresses are labelled and refused by profiles', async () => {
  await tab('Address Generator'); await setField('State or union territory', 'Bihar'); await setField('District', 'Patna'); await press('Generate addresses');
  await until(async () => (await ui.$$('.addr')).length === 5, 'addresses'); await shot('addresses');
  const line = await ui.$eval('.addr div div', (x) => x.innerText); assert.match(line, /^TST-\d{4}, .*Bihar 80\d{4}, India$/);
  const pin = line.match(/\b\d{6}\b/)[0]; const parts = line.split(', ');
  await tab('Business Profiles'); await press('MEERA HANDLOOM TEXTILES'); await until(() => ui.$('main .fields'), 'editor');
  await setField('Address line 1', parts.slice(1, 3).join(', ')); await setField('PIN code', pin); await press('Save profile');
  await until(async () => /test address generator/.test(await ui.evaluate(() => document.getElementById('toast')?.innerText || '')), 'refusal');
  await press('Dashboard', '#tabs'); await until(() => ui.$('dialog'), 'unsaved prompt'); await press('Leave', 'dialog'); await sleep(200);
});

await step('autofill previews first, then fills a React form', async () => {
  const p = await browser.newPage(); watch(p, 'meta'); await p.goto('https://business.facebook.com/latest/settings/security_center?business_id=102938475610&scenario=conflict');
  await p.waitForFunction(() => /Start verification/.test(document.body.innerText)); const click = (t) => p.evaluate((x) => [...document.querySelectorAll('[role=button]')].find((b) => b.innerText === x).click(), t);
  await click('Start verification'); await p.waitForSelector('[role=radio]'); await p.evaluate(() => document.querySelectorAll('[role=radio]')[1].click()); await sleep(100); await click('Next'); await p.waitForFunction(() => /Add business details/.test(document.body.innerText));
  await ui.bringToFront(); await tab('BM Autofill'); await press('Read the open form'); await until(async () => /3 fields found, 2 to fill, 1 need you/.test(await text()), 'preview'); await shot('autofill');
  assert.equal(await p.$eval('input[aria-labelledby=tax-l]', (x) => x.value), '');
  await press('Fill matched fields'); await until(() => ui.$('dialog'), 'confirm'); await press('Fill fields', 'dialog');
  await until(async () => (await p.$eval('input[aria-labelledby=tax-l]', (x) => x.value)) === 'UDYAM-BR-26-0012345', 'filled');
  assert.equal(await p.$eval('input[aria-labelledby=nm-l]', (x) => x.value), 'Meera Textiles Old'); await until(() => p.$('[data-bmav-mark=conflict]'), 'highlight');
  await until(async () => /Keep page value/.test(await text()), 'conflict choices'); await press('Use profile value'); await until(async () => (await p.$eval('input[aria-labelledby=nm-l]', (x) => x.value)) === 'MEERA HANDLOOM TEXTILES', 'conflict resolved'); await p.close();
});

let meta;
const asUser = async (fn) => { await meta.bringToFront(); await fn(); await ui.bringToFront(); };   // a person works in the visible tab
await step('workflow: business information, verification start, pause for documents', async () => {
  await tab('Dashboard'); await sleep(200); await shot('dashboard-ready'); await press('Start Automation'); await until(() => ui.$('dialog'), 'start dialog'); await shot('start-dialog'); await press('Start Automation', 'dialog');
  await waitFor('running'); meta = await metaPage(); watch(meta, 'meta');
  // Business information comes first: it is reviewed, and saved only after approval.
  const bi = await waitFor('review'); assert.match(bi.wait.title, /Review the business details before saving/); assert.equal(bi.step, 'fill_business_info');
  await sleep(300); await shot('dashboard-business-review');
  await press('Review and approve'); await until(() => ui.$('dialog'), 'business review dialog'); const biShown = await ui.$eval('dialog', (d) => d.innerText);
  for (const v of ['MEERA HANDLOOM TEXTILES', 'UDYAM-BR-26-0012345']) assert.ok(biShown.includes(v), `business review lacks ${v}`);
  await ui.click('dialog input[type=checkbox]'); await press('Approve and press "Save"', 'dialog');
  const s = await waitFor('documents');
  assert.match(s.wait.title, /documents/); assert.equal(s.portfolio.id, '102938475610'); assert.equal(s.portfolio.name, 'Meera Looms'); assert.equal((await meta.evaluate(() => __server.submits)), 0);
  console.log(await ui.evaluate(async () => { const { log } = await chrome.storage.local.get('log'); const i = log.findLastIndex((e) => /^Started/.test(e.message)); return log.slice(i).map((e) => `     ${((e.at - log[i].at) / 1000).toFixed(1)}s ${e.message}`).join('\n'); })); await sleep(300); await shot('dashboard-documents'); await meta.bringToFront(); await meta.screenshot({ path: join(shots, 'meta-documents.png') }); await ui.bringToFront();
});
await step('attaches the unchanged original, after Chrome stops the background worker', async () => {
  await worker.close(); await sleep(500); assert.equal(browser.targets().some((t) => t.type() === 'service_worker' && t.url().endsWith('/background.js')), false);
  await press('Attach to form'); await until(() => ui.$('dialog'), 'attach dialog'); await press('Attach document', 'dialog');
  const f = await until(() => meta.evaluate(() => __server.file), 'upload'); assert.equal(f.sha, createHash('sha256').update(readFileSync(join(root, 'test/fixtures', f.name))).digest('hex'));
  await until(async () => /Attached/.test(await text()), 'attached'); await press('Documents are attached');
});
await step('declaration is left to the user', async () => {
  const s = await waitFor('fields'); assert.match(s.wait.items[0].reason, /tick it yourself/); assert.equal(await meta.$eval('input[type=checkbox]', (x) => x.checked), false);
  await asUser(() => meta.click('input[type=checkbox]')); await press('Continue');
});
await step('submits once, only after approval', async () => {
  let s = await until(async () => { const x = await wf(); return ['review', 'consistency'].includes(x.wait?.kind) && x; }, 'review or consistency');
  if (s.wait?.kind === 'consistency') { await press('Continue anyway'); s = await waitFor('review'); }
  assert.equal(await meta.evaluate(() => __server.submits), 0); await sleep(300); await shot('dashboard-review');
  await press('Review and approve'); await until(() => ui.$('dialog'), 'review dialog'); await shot('review-dialog'); const shown = await ui.$eval('dialog', (d) => d.innerText); assert.equal(await ui.$eval('dialog', (d) => d.scrollTop), 0);
  for (const v of ['Sole proprietorship', 'UDYAM-BR-26-0012345', 'MEERA HANDLOOM TEXTILES', '800001', '9876543210', 'https://meeralooms.example', 'Ticked']) assert.ok(shown.includes(v), `review lacks ${v}`);
  assert.equal(await ui.$eval('dialog .primary', (b) => b.disabled), true); await ui.click('dialog input[type=checkbox]'); await press('Approve and press "Submit"', 'dialog');
  s = await waitFor('fields'); assert.match(s.wait.items[0].reason, /Choose the right option/); const v = await meta.evaluate(() => __server); assert.equal(v.submits, 1);
  assert.deepEqual([v.values.type, v.values.tax, v.values.name, v.values.alt, v.values.country, v.values.street, v.values.city, v.values.state, v.values.zip, v.values.phoneCode, v.values.phone, v.values.web],
    ['Sole proprietorship', 'UDYAM-BR-26-0012345', 'MEERA HANDLOOM TEXTILES', 'Meera Looms', 'India', '12, Shanti Bhawan, Boring Road, Sri Krishnapuri, Patna Sadar', 'Patna', 'Bihar', '800001', '91', '9876543210', 'https://meeralooms.example']);
});
await step('pauses for the code and never types it', async () => {
  await meta.evaluate(() => document.querySelector('[role=radio]').click()); await sleep(200); await press('Continue'); await waitFor('send-code'); assert.equal(await meta.evaluate(() => __server.codes), 0);
  await meta.evaluate(() => [...document.querySelectorAll('[role=button]')].find((b) => b.innerText === 'Send code').click()); await sleep(500); await press('Continue');
  assert.equal((await waitFor('otp')).step, 'user_challenge'); await sleep(300); await shot('dashboard-otp'); assert.equal(await meta.evaluate(() => __server.code), '');
  await press('I have completed it'); await sleep(1200); assert.match((await waitFor('otp')).wait.detail, /still on the page/);
  await asUser(() => meta.type('input[aria-labelledby=otp-l]', '246810')); 
  const kept = await ui.evaluate(async () => JSON.stringify([await chrome.storage.local.get(), await chrome.storage.session.get('workflow')])); assert.ok(!kept.includes('246810'));
  assert.ok(!JSON.stringify(await ui.evaluate(async () => (await chrome.storage.local.get('log')).log)).includes('0012345'), 'the log holds no registration number');
  await meta.evaluate(() => [...document.querySelectorAll('[role=button]')].find((b) => b.innerText === 'Next').click()); await sleep(400); await press('I have completed it');
});
await step('reports only what Meta displays', async () => {
  const s = await waitFor('done'); assert.match(s.message, /In review/); await sleep(300); await shot('dashboard-done');
  await tab('Verification Status'); await sleep(200); assert.match(await text(), /Meta displays: "In review"/); assert.doesNotMatch(await text(), /Verified\n/); await shot('status');
  assert.equal(await meta.evaluate(() => [document.querySelectorAll('[data-bmav-mark],[data-bmav-banner]').length, __server.wrong || 0].join()), '0,0');
});
await step('ineligible, other portfolio and CAPTCHA pages are respected', async () => {
  if (!meta) { meta = await browser.newPage(); watch(meta, 'meta'); }
  const start = async (sc) => { await meta.goto(`https://business.facebook.com/latest/settings/?business_id=102938475610&scenario=${sc}`); await ui.bringToFront(); await tab('Dashboard'); await press('Start Automation'); await until(() => ui.$('dialog'), 'dialog'); const was = (await wf())?.runId; await press('Start Automation', 'dialog'); await until(async () => (await wf())?.runId !== was, 'new run'); };
  await start('ineligible'); assert.match((await waitFor('done')).message, /cannot be verified here: "Ineligible/);
  await start('other'); assert.match((await waitFor('portfolio')).wait.detail, /Kosi Agro Foods/); await press('Stop Automation'); await until(() => ui.$('dialog'), 'stop'); await press('Stop Automation', 'dialog'); await waitFor('stopped');
  await start('captcha'); await waitFor('captcha'); await press('Pause Automation'); await waitFor('paused'); await press('Resume Automation'); await waitFor('captcha'); await asUser(() => meta.click('#solve')); await press('I have completed it'); await waitFor('fields').catch(() => waitFor('documents'));
  await meta.close(); await waitFor('stopped'); assert.match((await wf()).message, /closed/);
});
await step('passphrase lock hides and restores data', async () => {
  await tab('Settings'); await press('Set a passphrase'); await until(() => ui.$('dialog'), 'dialog'); const [a, b] = await ui.$$('dialog input'); await a.type('correct horse battery'); await b.type('correct horse battery'); await press('Set passphrase', 'dialog');
  await until(async () => /Lock now/.test(await text()), 'set', 20000); await press('Lock now'); await sleep(300); await press('Business Profiles', '#tabs'); await until(async () => /Storage is locked/.test(await text()), 'locked'); await shot('locked');
  await ui.type('main input', 'not the passphrase'); await press('Unlock'); await until(async () => /not correct/.test(await ui.evaluate(() => document.getElementById('toast')?.innerText || '')), 'wrong', 20000);
  await ui.$eval('main input', (x) => { x.value = ''; }); await ui.type('main input', 'correct horse battery'); await press('Unlock'); await until(async () => /MEERA HANDLOOM/.test(await text()), 'unlocked', 20000);
  const raw = await ui.evaluate(async () => { const d = await new Promise((r) => { const q = indexedDB.open('bm-autoverify'); q.onsuccess = () => r(q.result); }); const out = []; for (const s of d.objectStoreNames) out.push(...await new Promise((r) => { const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); })); return out.map((x) => JSON.stringify(x, (k, v) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : v instanceof ArrayBuffer ? new TextDecoder().decode(new Uint8Array(v)) : v))).join('\n'); });
  assert.doesNotMatch(raw, /MEERA|0012345/);
});
await step('popup size, dark theme and options page', async () => {
  await ui.setViewport({ width: 790, height: 590 }); await ui.goto(`chrome-extension://${id}/popup.html`); await until(() => ui.$('main h1'), 'popup'); await sleep(300);
  for (const n of ['Dashboard', 'Business Profiles', 'Document Manager', 'Address Generator', 'BM Autofill', 'Verification Status', 'Settings']) { await tab(n); await sleep(150); await shot(`popup-${n.toLowerCase().replace(/ /g, '-')}`); const over = await ui.$eval('main', (m) => m.scrollWidth - m.clientWidth); assert.ok(over <= 0, `${n} overflows by ${over}px`); }
  await ui.evaluate(() => { const s = [...document.querySelectorAll('main select')].find((x) => x.value === 'system'); s.value = 'dark'; s.dispatchEvent(new Event('change')); }); await sleep(200); await tab('Dashboard'); await sleep(200); await shot('popup-dark'); await tab('Business Profiles'); await press('MEERA HANDLOOM TEXTILES'); await sleep(300); await shot('popup-dark-editor');
  await ui.setViewport({ width: 1100, height: 900 }); await ui.goto(`chrome-extension://${id}/options.html`); await until(async () => /Bundled libraries/.test(await ui.evaluate(() => document.body.innerText)), 'options'); await ui.screenshot({ path: join(shots, 'options.png'), fullPage: true });
});
await step('nothing left the computer and no page errors', async () => {
  const outside = requests.filter((u) => !/^(chrome-extension:|blob:|data:|https:\/\/business\.facebook\.com\/)/.test(u)); assert.deepEqual([...new Set(outside)], []);
  assert.ok(seen.every((x) => /^business\.facebook\.com\/(latest\/settings|react|mock|favicon)/.test(x)), [...new Set(seen)].join(' ')); 
  // The Hindi model prints two harmless notices about settings this OCR build does not have.
  assert.deepEqual([...new Set(problems)].filter((p) => !/Warning: Parameter not found/.test(p)), []);
});
await browser.close().catch(() => {}); server.close();
console.log(`\n${passed} passed, ${failed} failed. Screenshots: ${shots}`); process.exit(failed ? 1 : 0);
