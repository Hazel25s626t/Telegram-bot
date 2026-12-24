// Dashboard shell: tabs, the selected profile, the storage lock, and live updates from the background worker.
import { button, busy, fail, field, h } from './ui/dom.js';
import { getSettings, saveSettings } from './lib/state.js';
import { unlock, vaultStatus } from './lib/secure-store.js';
import { dashboard } from './ui/dashboard.js';
import { profiles } from './ui/profiles.js';
import { documents } from './ui/documents.js';
import { addresses } from './ui/addresses.js';
import { autofill } from './ui/autofill.js';
import { status } from './ui/status.js';
import { businesses } from './ui/businesses.js';
import { settings } from './ui/settings.js';

const VIEWS = [['dashboard', 'Dashboard', dashboard], ['businesses', 'Business Managers', businesses], ['profiles', 'Business Profiles', profiles], ['documents', 'Document Manager', documents], ['addresses', 'Address Generator', addresses],
  ['autofill', 'BM Autofill', autofill], ['status', 'Verification Status', status], ['settings', 'Settings', settings]];
const NEEDS_VAULT = new Set(['dashboard', 'profiles', 'documents', 'autofill']);
const inTab = document.documentElement.classList.contains('in-tab');
const main = document.getElementById('view');
const tabs = document.getElementById('tabs');
let current = null; let live = null; let dirty = null; let turn = 0;

const ctx = {
  inTab, settings: await getSettings(),
  get profileId() { return this.settings.activeProfile; },
  async setProfile(id) { this.settings = await saveSettings({ activeProfile: id || '' }); },
  async save(patch) { this.settings = await saveSettings(patch); },
  go: (id, args) => show(id, args),
  openTab: (hash = '') => { chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?view=tab#${hash}`) }); if (!inTab) window.close(); },
  /** A view with unsaved edits sets this to a function that asks before leaving. */
  set guard(fn) { dirty = fn; },
};

function lockScreen(id) {
  const input = h('input', { type: 'password', autocomplete: 'current-password' });
  const go = busy('Unlock', async () => { await unlock(input.value); await show(id); }, 'primary');
  return h('form', { class: 'page narrow', onsubmit: (e) => { e.preventDefault(); go.click(); } }, h('h1', {}, 'Storage is locked'),
    h('p', {}, 'Your profiles and documents are encrypted with your passphrase.'), field('Passphrase', input), h('div', { class: 'row' }, go));
}

async function show(id, args = {}) {
  if (!VIEWS.some(([v]) => v === id)) id = 'dashboard';
  if (dirty && !(await dirty())) return;
  dirty = null; live?.leave?.(); live = null;
  const mine = ++turn; current = id;
  for (const t of tabs.children) { const on = t.dataset.id === id; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; }
  main.setAttribute('aria-labelledby', `tab-${id}`);
  history.replaceState(null, '', `#${id}`);
  try {
    if (NEEDS_VAULT.has(id) && (await vaultStatus()).locked) { if (mine === turn) main.replaceChildren(lockScreen(id)); return; }
    const view = await VIEWS.find(([v]) => v === id)[2](ctx, args);
    if (mine !== turn) { view.leave?.(); return; }
    live = view; main.replaceChildren(view.el); main.scrollTop = 0;
  } catch (e) {
    if (mine !== turn) return;
    main.replaceChildren(h('div', { class: 'page' }, h('h1', {}, 'This section could not be opened'), h('p', {}, e.message), button('Try again', () => show(id))));
    fail(e);
  }
}

tabs.append(...VIEWS.map(([id, label]) => h('button', { type: 'button', role: 'tab', id: `tab-${id}`, 'data-id': id, 'aria-controls': 'view', onclick: () => show(id) }, label)));
tabs.addEventListener('keydown', (e) => {
  const i = VIEWS.findIndex(([v]) => v === current); const n = VIEWS.length;
  const to = { ArrowDown: (i + 1) % n, ArrowUp: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault(); show(VIEWS[to][0]).then(() => tabs.children[VIEWS.findIndex(([v]) => v === current)].focus());
});
const openTab = document.getElementById('open-tab');
if (inTab) openTab.remove(); else openTab.addEventListener('click', () => ctx.openTab(current));

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (changes.settings) ctx.settings = await getSettings();
  live?.update?.(changes, area);
});
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
setTheme(ctx.settings.theme);
await show(location.hash.slice(1) || 'dashboard');
