// Options page: the same settings as the dashboard tab, plus data sources and licences.
import { button, h } from './ui/dom.js';
import { settings } from './ui/settings.js';
import { getSettings, saveSettings } from './lib/state.js';
import { loadAddressBook } from './address-generator.js';

const main = document.getElementById('view');
const ctx = { inTab: true, settings: await getSettings(), async save(patch) { this.settings = await saveSettings(patch); }, go: () => draw() };
async function draw() {
  const { el } = await settings(ctx); const { meta } = await loadAddressBook(); const v = await (await fetch('vendor/vendor.json')).json();
  el.querySelector('h1').replaceWith(h('div', { class: 'head' }, h('h1', {}, 'BM AutoVerify settings'), button('Open dashboard', () => { location.href = 'popup.html?view=tab'; })));
  el.append(h('section', { class: 'section' }, h('h2', {}, 'About'), h('p', {}, `Version ${chrome.runtime.getManifest().version}. Not made by, connected to or approved by Meta.`),
    h('h3', {}, 'Address data'), ...meta.attribution.map((a) => h('p', { class: 'hint' }, typeof a === 'string' ? a : Object.values(a).join('. '))),
    h('h3', {}, 'Bundled libraries'), h('p', { class: 'hint' }, Object.entries(v.packages || v).filter(([, x]) => typeof x === 'string' || x?.version).map(([k, x]) => `${k} ${x.version || x}`).join(', ')), h('p', { class: 'hint' }, 'Licence texts are in the vendor folder of the extension.')));
  main.replaceChildren(el);
}
chrome.storage.onChanged.addListener(async (c) => { if (c.settings) ctx.settings = await getSettings(); });
setTheme(ctx.settings.theme);
await draw();
