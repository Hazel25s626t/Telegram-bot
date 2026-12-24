// Service worker: the only place that talks to the Meta tab and holds the workflow together.
import { comparisonIssues, compareSources, getProfile, syntheticRegistry, validateProfile } from './business-manager.js';
import { loadAddressBook } from './address-generator.js';
import { listDocuments, originalBytes, uploadBlock } from './document-manager.js';
import { matchFields } from './lib/field-matcher.js';
import { bytesToBase64 } from './lib/secure-store.js';
import { appendLog, appendStatus, clearLog, getPortfolios, getSettings, getWorkflow, metaUrl, saveBms, savePortfolios, saveSettings, setWorkflow } from './lib/state.js';
import { classifyBm } from './lib/bm-status.js';
import { DEFAULT_URLS, VerificationWorkflow } from './verification-workflow.js';

const META = 'https://business.facebook.com/';
const EXTENSION = chrome.runtime.getURL('');
const onMeta = (tab) => !!tab?.url?.startsWith(META);

// Content scripts must not be able to read stored data.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});

// Everything that touches the workflow runs one at a time.
let chain = Promise.resolve();
const serial = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };

// ---- calling the content script ----
const run = async (target, method, args = []) => chrome.scripting.executeScript({
  target, args: [method, args],
  func: (m, a) => (globalThis.__bmav ? globalThis.__bmav[m](...a) : { missing: true }),
});
async function ensureInjected(tabId) {
  const [probe] = await run({ tabId }, 'setActive', [false]);
  if (probe?.result?.missing) await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
}
const splitRef = (ref) => { const i = ref.indexOf(':'); return { frameId: Number(ref.slice(0, i)), local: ref.slice(i + 1) }; };
const byFrame = (items, pick) => {
  const m = new Map();
  for (const it of items) { const { frameId, local } = splitRef(it.ref); if (!m.has(frameId)) m.set(frameId, []); m.get(frameId).push(pick(it, local)); }
  return m;
};

async function scanTab(tabId) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return { closed: true }; }
  if (tab.status === 'loading') return { loading: true };
  if (!onMeta(tab)) return { unavailable: true };
  let frames;
  try {
    frames = await run({ tabId, allFrames: true }, 'scan');
    if (frames.some((f) => f.result?.missing)) {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
      frames = await run({ tabId, allFrames: true }, 'scan');
    }
  } catch (e) {
    if (/no frame|frame .*removed|cannot access|navigat/i.test(e.message)) return { loading: true };
    throw e;
  }
  const main = frames.find((f) => f.frameId === 0)?.result;
  if (!main || main.missing) return { loading: true };
  const tag = (id, xs) => (xs || []).map((x) => ({ ...x, ref: `${id}:${x.ref}`, ...(x.options ? { options: x.options.map((o) => (o.ref ? { ...o, ref: `${id}:${o.ref}` } : o)) } : {}) }));
  const out = { ...main, fields: tag(0, main.fields), files: tag(0, main.files), buttons: tag(0, main.buttons), securityLink: main.securityLink && { ...main.securityLink, ref: `0:${main.securityLink.ref}` } };
  for (const { frameId, result: r } of frames) {
    if (frameId === 0 || !r || r.missing) continue;
    out.challenge ||= r.challenge;
    if (!r.fields.length && !r.files.length && !r.verification.length) continue;
    out.fields.push(...tag(frameId, r.fields)); out.files.push(...tag(frameId, r.files)); out.buttons.push(...tag(frameId, r.buttons));
    out.verification = out.verification.length ? out.verification : r.verification;
    out.errors = [...out.errors, ...r.errors]; out.text += ` ${r.text}`; out.headings = [...out.headings, ...r.headings];
  }
  return out;
}

const page = {
  async open(preferred, url) {
    let tab = preferred ? await chrome.tabs.get(preferred).catch(() => null) : null;
    if (!onMeta(tab)) tab = await findMetaTab();
    if (tab) {
      // Keep the portfolio you already have open: only its own settings page is requested.
      const id = new URL(tab.url).searchParams.get('business_id');
      const target = new URL(url); if (id) target.searchParams.set('business_id', id);
      if (!/\/settings/.test(new URL(tab.url).pathname)) await chrome.tabs.update(tab.id, { url: target.href, active: true });
      else await chrome.tabs.update(tab.id, { active: true });
      return tab.id;
    }
    return (await chrome.tabs.create({ url, active: true })).id;
  },
  navigate: (tabId, url) => { if (!metaUrl(url)) throw new Error('That address is not on business.facebook.com.'); return chrome.tabs.update(tabId, { url }); },
  scan: scanTab,
  async fill(tabId, ops) {
    const out = [];
    for (const [frameId, list] of byFrame(ops, (o, local) => ({ ...o, ref: local, ...(o.option ? { option: splitRef(o.option).local } : {}) }))) {
      const [r] = await run({ tabId, frameIds: [frameId] }, 'fill', [list]);
      out.push(...(Array.isArray(r?.result) ? r.result : []).map((x) => ({ ...x, ref: `${frameId}:${x.ref}` })));
    }
    return out;
  },
  async click(tabId, ref, text) { const { frameId, local } = splitRef(ref); const [r] = await run({ tabId, frameIds: [frameId] }, 'click', [local, text]); return r?.result === true; },
  async attach(tabId, ref, file) { const { frameId, local } = splitRef(ref); const [r] = await run({ tabId, frameIds: [frameId] }, 'attach', [local, file]); return r?.result || { ok: false, error: 'The page did not respond.' }; },
  async mark(tabId, items) { for (const [frameId, list] of byFrame(items, (i, local) => ({ ref: local, status: i.status }))) await run({ tabId, frameIds: [frameId] }, 'mark', [list]); },
  async banner(tabId, info) { if (onMeta(await chrome.tabs.get(tabId).catch(() => null))) await run({ tabId }, 'banner', [info]); },
  async focus(tabId) { await chrome.tabs.update(tabId, { active: true }).catch(() => {}); },
  async release(tabId) { if (tabId && onMeta(await chrome.tabs.get(tabId).catch(() => null))) await run({ tabId, allFrames: true }, 'release').catch(() => {}); },
};

/** The Meta tab you are most likely looking at. */
async function findMetaTab() {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (onMeta(active)) return active;
  return (await chrome.tabs.query({ url: `${META}*` })).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
}

const preflight = async (profile) => validateProfile(profile, { book: await loadAddressBook(), syntheticRegistry: await syntheticRegistry() });
const compare = async (profile) => {
  const docs = (await listDocuments(profile.id)).filter((d) => d.kind === 'original');
  return [...(await preflight(profile)).filter((i) => i.level === 'warning'), ...comparisonIssues(compareSources(profile, docs))];
};

const workflow = new VerificationWorkflow({
  load: getWorkflow, save: setWorkflow, log: appendLog, now: () => Date.now(), settings: getSettings, page, preflight, compare,
  profile: getProfile, recordStatus: appendStatus,
  urls: async () => { const s = await getSettings(); return { settings: metaUrl(s.settingsUrl) || DEFAULT_URLS.settings, businessInfo: DEFAULT_URLS.businessInfo, security: metaUrl(s.securityUrl) || DEFAULT_URLS.security }; },
});

/** After every change: keep page watching, the page banner and the toolbar badge in step with the state. */
async function sync() {
  const s = await getWorkflow();
  const waiting = s?.status === 'waiting'; const running = s?.status === 'running';
  await chrome.action.setBadgeText({ text: waiting ? '!' : running ? '...' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: waiting ? '#b86a00' : '#0f5c6e' });
  if (!s?.tabId) return;
  const tab = await chrome.tabs.get(s.tabId).catch(() => null);
  if (!onMeta(tab) || tab.status === 'loading' || !(running || waiting || s.status === 'paused')) return;
  await ensureInjected(s.tabId).catch(() => {});
  await run({ tabId: s.tabId, allFrames: true }, 'setActive', [running]).catch(() => {});
  if (running) await page.banner(s.tabId, { tone: 'run', step: 'working', text: 'Automation is running. Avoid editing the form for a moment.' }).catch(() => {});
}
const act = (fn) => serial(async () => { try { return await fn(); } finally { await sync().catch(() => {}); } });
let tickQueued = false;
function tick() {
  if (tickQueued) return;
  tickQueued = true;
  act(async () => { tickQueued = false; await workflow.tick(); }).catch((e) => appendLog('error', e.message));
}

// ---- autofill outside the workflow ----
async function autofillTarget(tabId) {
  const tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : await findMetaTab();
  if (!onMeta(tab)) throw new Error('Open the Meta form on business.facebook.com first.');
  return tab;
}
async function autofillScan({ profileId, decisions = {}, tabId }) {
  const tab = await autofillTarget(tabId);
  const profile = await getProfile(profileId);
  if (!profile) throw new Error('Choose a business profile first.');
  const scan = await scanTab(tab.id);
  if (scan.loading) throw new Error('The Meta page is still loading. Try again in a moment.');
  const { customMatches } = await getSettings();
  const results = scan.challenge ? [] : matchFields(scan.fields, profile, { custom: customMatches, decisions });
  return { tabId: tab.id, title: scan.dialogTitle || scan.headings[0] || tab.title || '', url: scan.url, challenge: scan.challenge, lang: scan.lang, files: scan.files.length, results };
}
async function autofillFill(args) {
  const profile = await getProfile(args.profileId);
  const bad = profile ? (await preflight(profile)).filter((i) => i.level === 'error' && i.code !== 'missing') : [];
  if (bad.length) throw Object.assign(new Error(`Fix the business profile first: ${bad.map((i) => i.message).join(' ')}`), { issues: bad });
  const failures = {}; let filled = 0; let view;
  for (let round = 0; round < 4; round++) {
    view = await autofillScan(args);
    if (view.challenge) throw new Error('A security check is on the page. Complete it yourself first.');
    const todo = view.results.filter((r) => r.status === 'fill' && !failures[r.id] && (!args.only || args.only.includes(r.id)));
    if (!todo.length) break;
    const country = todo.find((r) => r.key === 'country'); const batch = country && todo.length > 1 ? [country] : todo;
    const res = await page.fill(view.tabId, batch.map((r) => ({ ref: r.ref, ...r.op })));
    for (const r of batch) { const x = res.find((y) => y.ref === r.ref); if (x?.ok) filled++; else failures[r.id] = x?.error || 'no response from the page'; }
  }
  view = await autofillScan(args);
  for (const r of view.results) if (failures[r.id] && r.status === 'fill') Object.assign(r, { status: 'manual', reason: `Could not be filled: ${failures[r.id]}.` });
  await page.mark(view.tabId, view.results.filter((r) => r.status !== 'optional').map((r) => ({ ref: r.ref, status: r.status === 'fill' ? 'manual' : r.status })));
  await appendLog('info', `Autofill filled ${filled} field${filled === 1 ? '' : 's'} on "${view.title}".`);
  return { ...view, filled };
}

const COMMANDS = {
  // Reads the portfolios named on the Meta tab the user has open. Only the page is read: no cookies, tokens or network calls.
  'portfolios:refresh': () => act(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!onMeta(tab)) throw new Error('Open Business settings in a Meta tab first, then read the list.');
    const scan = await scanTab(tab.id);
    if (scan.loading) throw new Error('The Meta page is still loading. Try again in a moment.');
    if (scan.unavailable || scan.closed) throw new Error('Open Business settings in a Meta tab first, then read the list.');
    const seen = new Map();
    for (const p of [...(scan.portfolioOptions || []), ...(scan.portfolio?.id ? [{ id: scan.portfolio.id, name: scan.portfolio.name || '' }] : [])]) {
      if (p.id && !seen.has(p.id)) seen.set(p.id, p.name || `Portfolio ${p.id}`);
    }
    const list = [...seen].map(([id, name]) => ({ id, name }));
    await savePortfolios({ list, readAt: Date.now() });
    await appendLog('info', list.length ? `Read ${list.length} portfolio${list.length === 1 ? '' : 's'} from the Meta page.` : 'No portfolio links were found on the Meta page.');
    return { list };
  }),
  // Scans the business cards on the Meta tab the user has open. Read only: no cookies, tokens or network calls.
  'bms:scan': () => act(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!onMeta(tab)) throw new Error('Open Business settings in a Meta tab first, then scan.');
    const scan = await scanTab(tab.id);
    if (scan.loading) throw new Error('The Meta page is still loading. Try again in a moment.');
    if (scan.unavailable || scan.closed) throw new Error('Open Business settings in a Meta tab first, then scan.');
    const byId = new Map();
    for (const c of scan.bmCards || []) if (c.id && !byId.has(c.id)) byId.set(c.id, { id: c.id, name: c.name || `Business ${c.id}`, ...classifyBm(c.text) });
    if (scan.portfolio?.id && !byId.has(scan.portfolio.id)) byId.set(scan.portfolio.id, { id: scan.portfolio.id, name: scan.portfolio.name || `Business ${scan.portfolio.id}`, statuses: [] });
    const list = [...byId.values()];
    const readAt = Date.now();
    await saveBms({ list, readAt });
    await savePortfolios({ list: list.map(({ id, name }) => ({ id, name })), readAt });
    await appendLog('info', list.length ? `Scanned ${list.length} business${list.length === 1 ? '' : 'es'} on the Meta page.` : 'No business links were found on the Meta page.');
    return { list };
  }),
  // Opens one of a business's own pages in a new tab. Only fixed Meta pages with the business ID are used.
  'bms:open': (a) => act(async () => {
    if (!/^\d{5,}$/.test(String(a.id || ''))) throw new Error('That business has no valid ID.');
    const pages = {
      settings: 'https://business.facebook.com/latest/settings/',
      info: 'https://business.facebook.com/latest/settings/business_info',
      quality: 'https://business.facebook.com/accountquality/',
    };
    const base = pages[a.page];
    if (!base) throw new Error('Unknown page.');
    await chrome.tabs.create({ url: `${base}?business_id=${a.id}` });
    return { ok: true };
  }),
  'portfolio:select': (a) => act(async () => {
    if (!/^\d{5,}$/.test(String(a.id || ''))) throw new Error('That portfolio has no valid ID.');
    await saveSettings({ selectedPortfolio: { id: String(a.id), name: String(a.name || '').slice(0, 100) } });
    await appendLog('info', `Selected portfolio "${String(a.name || '').slice(0, 100) || 'unnamed'}".`);
    return { ok: true };
  }),
  'portfolio:clear': () => act(async () => { await saveSettings({ selectedPortfolio: null }); return { ok: true }; }),
  'wf:start': (a) => act(async () => {
    const cur = await getWorkflow();
    if (['running', 'waiting', 'paused'].includes(cur?.status)) throw new Error('Automation is already in progress. Stop it first.');
    await workflow.start(a); return workflow.tick();
  }),
  'wf:pause': () => act(() => workflow.pause()),
  'wf:resume': () => act(() => workflow.resume()),
  'wf:stop': () => act(() => workflow.stop()),
  'wf:continue': () => act(() => workflow.continue()),
  'wf:decide': (a) => act(() => workflow.decide(a.id, a.decision)),
  'wf:approve': (a) => act(() => workflow.approve(a.hash)),
  'wf:focus': async () => { const s = await getWorkflow(); if (s?.tabId) await page.focus(s.tabId); },
  'wf:attach': (a) => act(async () => {
    const s = await getWorkflow();
    if (s?.status !== 'waiting' || s.wait.kind !== 'documents') throw new Error('Meta is not asking for documents right now.');
    const { doc, bytes } = await originalBytes(a.docId);
    const block = uploadBlock(doc);
    if (block) throw new Error(block);
    if (doc.profileId && doc.profileId !== s.profileId) throw new Error('This document belongs to a different business profile.');
    const r = await page.attach(s.tabId, a.ref, { name: doc.name, type: doc.mime, base64: bytesToBase64(bytes) });
    if (!r.ok) throw new Error(r.error || 'Meta did not accept the file.');
    return workflow.attached({ docId: doc.id, name: doc.name, sha256: doc.sha256, at: Date.now() });
  }),
  'af:scan': (a) => serial(() => autofillScan(a)),
  'af:fill': (a) => serial(() => autofillFill(a)),
  'af:clear': (a) => serial(() => page.release(a.tabId)),
  'log:add': (a) => serial(() => appendLog(a.level || 'info', a.message)),
  'log:clear': () => serial(clearLog),
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (msg?.from === 'content') {
    // From the Meta page's content script: it may only say "something changed" or ask to open the dashboard.
    if (msg.type === 'page') tick();
    if (msg.type === 'open') openDashboard();
    return false;
  }
  if (!sender.url?.startsWith(EXTENSION) || !Object.hasOwn(COMMANDS, msg?.cmd)) return false;
  COMMANDS[msg.cmd](msg).then((data) => reply({ ok: true, data }), (e) => {
    // Profile problems can quote ID numbers, so the log only says that there were some.
    appendLog('error', e.issues ? 'Not started: the business profile has problems to fix.' : e.message);
    reply({ ok: false, error: e.message, issues: e.issues }); });
  return true;
});

async function openDashboard() {
  try { await chrome.action.openPopup(); } catch { await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?view=tab') }); }
}

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const s = await getWorkflow();
  if (s?.tabId === tabId && s.status === 'running') tick();
  else if (s?.tabId === tabId && s.status === 'waiting') act(async () => { await ensureInjected(tabId).catch(() => {}); await page.banner(tabId, { tone: 'wait', step: 'waiting for you', text: s.wait.title }).catch(() => {}); }).catch(() => {});
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const s = await getWorkflow();
  if (s?.tabId === tabId) act(() => workflow.stop('The Meta tab was closed, so automation stopped.')).catch(() => {});
});
