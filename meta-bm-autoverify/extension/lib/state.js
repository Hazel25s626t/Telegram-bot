// Shared settings, activity log and status history. The log may name the business, the portfolio and attached files, never ID numbers or document text.
export const DEFAULT_SETTINGS = {
  theme: 'system', confirmEachPage: false, ocrMode: 'auto', ocrLangs: ['eng'], activeProfile: '', customMatches: {}, settingsUrl: '', securityUrl: '', selectedPortfolio: null,
};
const LOG_LIMIT = 400; const HISTORY_LIMIT = 200;
const local = (k, d) => chrome.storage.local.get(k).then((r) => r[k] ?? d);

export const getSettings = async () => ({ ...DEFAULT_SETTINGS, ...(await local('settings', {})) });
export async function saveSettings(patch) {
  const s = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: s });
  return s;
}
/** Only addresses on business.facebook.com can replace the built-in ones. */
export function metaUrl(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && u.hostname === 'business.facebook.com' && !u.port && !u.username ? u.href : null; } catch { return null; }
}

/** Portfolios listed on the open Meta page, as last read: { list: [{id, name}], readAt }. */
export const getPortfolios = () => local('portfolios', { list: [], readAt: 0 });
export const savePortfolios = (value) => chrome.storage.local.set({ portfolios: value });
/** Business managers read from the open Meta page: { list: [{id, name, statuses}], readAt }. */
export const getBms = () => local('bms', { list: [], readAt: 0 });
export const saveBms = (value) => chrome.storage.local.set({ bms: value });
export const getLog = () => local('log', []);
export async function appendLog(level, message, step = '') {
  const log = await getLog();
  log.push({ at: Date.now(), level, message: String(message).slice(0, 400), step });
  await chrome.storage.local.set({ log: log.slice(-LOG_LIMIT) });
}
export const clearLog = () => chrome.storage.local.set({ log: [] });

export const getHistory = () => local('statusHistory', []);
export async function appendStatus(entry) {
  const h = await getHistory();
  h.push({ at: Date.now(), ...entry });
  await chrome.storage.local.set({ statusHistory: h.slice(-HISTORY_LIMIT) });
}
// The running workflow includes values read from the page, so it stays in memory-only session storage.
export const getWorkflow = () => chrome.storage.session.get('workflow').then((r) => r.workflow || null);
export const setWorkflow = (workflow) => chrome.storage.session.set({ workflow });
