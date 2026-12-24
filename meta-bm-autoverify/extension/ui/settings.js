import { busy, confirm, dialog, fail, field, h, select, toast } from './dom.js';
import { lock, removePassphrase, setPassphrase, vaultStatus, wipe } from '../lib/secure-store.js';
import { getWorkflow, metaUrl } from '../lib/state.js';
import { DEFAULT_URLS } from '../verification-workflow.js';
import { MATCHABLE } from '../lib/field-matcher.js';

export async function settings(ctx) {
  const vault = await vaultStatus(); const s = ctx.settings; const reload = () => ctx.go('settings');
  const set = (patch) => ctx.save(patch).then(() => toast('Saved')).catch(fail);
  const tick = (label, hint, on, fn) => { const b = h('input', { type: 'checkbox', checked: on, onchange: () => fn(b.checked, b) }); return h('label', { class: 'check' }, b, h('span', {}, label, h('span', { class: 'hint', style: 'display:block' }, hint))); };
  const theme = select([['system', 'Same as system'], ['light', 'Light'], ['dark', 'Dark']], s.theme, { onchange: () => { setTheme(theme.value); set({ theme: theme.value }); } });
  const ocr = select([['auto', 'Only when a page has no text'], ['always', 'Always'], ['never', 'Never']], s.ocrMode, { onchange: () => set({ ocrMode: ocr.value }) });
  const langs = select([['eng', 'English'], ['eng+hin', 'English and Hindi (slower)'], ['hin', 'Hindi']], s.ocrLangs.join('+'), { onchange: () => set({ ocrLangs: langs.value.split('+') }) });

  async function passphrase() {
    const a = h('input', { type: 'password', autocomplete: 'new-password' }); const b = h('input', { type: 'password', autocomplete: 'new-password' }); const msg = h('p', { class: 'field-error', role: 'alert' });
    const check = async () => { if (a.value !== b.value) { msg.textContent = 'The two entries are different.'; return false; } try { await setPassphrase(a.value); return true; } catch (e) { msg.textContent = e.message; return false; } };
    if (await dialog({ title: 'Set a passphrase', body: [h('p', {}, 'You will enter it each time the browser starts. It cannot be recovered: if you forget it, your saved profiles and documents are lost.'), field('Passphrase', a, { hint: 'At least 10 characters.' }), field('Repeat passphrase', b), msg], actions: [{ label: 'Cancel', value: null }, { label: 'Set passphrase', value: true, kind: 'primary', check }] })) { toast('Passphrase set'); reload(); }
  }
  const url = (key, fallback) => { const i = h('input', { type: 'url', value: s[key] || '', placeholder: fallback, spellcheck: 'false', onchange: () => { const v = i.value.trim(); if (v && !metaUrl(v)) { fail(new Error('Use an https://business.facebook.com address.')); i.value = s[key] || ''; return; } set({ [key]: v }); } }); return i; };
  const matches = Object.entries(s.customMatches);
  return { el: h('div', { class: 'page' }, h('h1', {}, 'Settings'),
    h('section', { class: 'section' }, h('h2', {}, 'Appearance'), h('div', { class: 'fields' }, field('Theme', theme))),
    h('section', { class: 'section' }, h('h2', {}, 'Automation'), tick('Ask before every step', 'Shows a review before each Next button too. Submitting always needs your approval, whatever you choose here.', s.confirmEachPage, (v) => set({ confirmEachPage: v }))),
    h('section', { class: 'section' }, h('h2', {}, 'Reading documents'), h('div', { class: 'fields' }, field('Use OCR on scans', ocr), field('Document language', langs))),
    h('section', { class: 'section' }, h('h2', {}, 'Privacy'), h('p', {}, vault.mode === 'passphrase' ? 'Profiles and documents are encrypted with your passphrase.' : 'Profiles and documents are encrypted with a key kept in this browser profile. Set a passphrase to protect them from other people who use this computer account.'),
      h('div', { class: 'row' }, vault.mode === 'passphrase' ? [vault.locked ? null : busy('Lock now', async () => { await lock(); toast('Locked'); reload(); }), vault.locked ? h('span', { class: 'hint' }, 'Locked. Unlock from the Dashboard to change this.') : busy('Remove passphrase', async () => { if (await confirm('Remove the passphrase?', 'Anyone who can use this browser profile will be able to open your saved data.', 'Remove passphrase', { danger: true })) { await removePassphrase(); reload(); } })] : busy('Set a passphrase', passphrase))),
    matches.length ? h('section', { class: 'section' }, h('h2', {}, 'Saved field matches'), h('ul', { class: 'items' }, matches.map(([id, key]) => h('li', {}, h('div', { class: 'row between' }, h('span', { class: 'grow' }, `"${id.replace(/^\w+:/, '')}" uses ${key === 'ignore' ? 'nothing (ignored)' : MATCHABLE[key]}`), busy('Remove', async () => { const m = { ...ctx.settings.customMatches }; delete m[id]; await ctx.save({ customMatches: m }); reload(); }, 'small')))))) : null,
    h('section', { class: 'section' }, h('h2', {}, 'Meta page addresses'), h('p', { class: 'hint' }, 'Change these only if Meta moves the pages. Leave empty to use the built-in address.'), h('div', { class: 'fields' }, field('Business settings', url('settingsUrl', DEFAULT_URLS.settings), { wide: true }), field('Security Center', url('securityUrl', DEFAULT_URLS.security), { wide: true }))),
    h('section', { class: 'section' }, h('h2', {}, 'Delete everything'), h('p', {}, 'Removes all profiles, imported documents, drafts, logs and settings from this extension.'), h('div', { class: 'row' }, busy('Delete all data', async () => {
      if (['running', 'waiting', 'paused'].includes((await getWorkflow())?.status)) throw new Error('Stop the automation first.');
      if (await confirm('Delete all data?', 'Every profile and document saved here will be gone. Files on your computer are not touched. This cannot be undone.', 'Delete all data', { danger: true })) { await wipe(); localStorage.clear(); location.reload(); }
    }, 'danger')))) };
}
