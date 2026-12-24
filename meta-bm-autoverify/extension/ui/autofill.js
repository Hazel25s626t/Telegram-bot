import { busy, button, command, confirm, fail, h, put, select, toast } from './dom.js';
import { listProfiles } from '../business-manager.js';
import { MATCHABLE, NEEDS_YOU } from '../lib/field-matcher.js';
import { getWorkflow } from '../lib/state.js';

const STATUS = { fill: ['Will be filled', 'info'], ok: ['Matches', 'good'], kept: ['Left as is', ''], conflict: ['Different', 'bad'], missing: ['Missing', 'warn'], manual: ['Yours to fill', 'warn'], optional: ['Optional', ''], forbidden: ['Never filled', ''] };

export async function autofill(ctx) {
  const profiles = await listProfiles(); const out = h('div', { class: 'section', 'aria-live': 'polite' }); const decisions = {}; let view = null;
  const picker = select(profiles.length ? profiles.map((p) => [p.id, p.legalName]) : [['', 'No profiles yet']], ctx.profileId, { 'aria-label': 'Business profile', disabled: !profiles.length, onchange: () => ctx.setProfile(picker.value).then(() => { view = null; draw(); }) });
  const scan = async () => { view = await command('af:scan', { profileId: picker.value, decisions, tabId: view?.tabId }); draw(); };
  const fill = async (only) => {
    const n = only ? 1 : view.results.filter((r) => r.status === 'fill').length;
    if (!only && !(await confirm(`Fill ${n} ${n === 1 ? 'field' : 'fields'} on the Meta page?`, 'Values come from your business profile. Nothing is submitted, and you can change anything on the page afterwards.', 'Fill fields'))) return;
    view = await command('af:fill', { profileId: picker.value, decisions, tabId: view.tabId, only }); toast(`${view.filled} ${view.filled === 1 ? 'field' : 'fields'} filled`); draw();
  };
  const match = async (id, key) => { const m = { ...ctx.settings.customMatches }; if (key) m[id] = key; else delete m[id]; await ctx.save({ customMatches: m }); await scan(); };

  function draw() {
    if (!view) return put(out, h('div', { class: 'empty' }, h('p', {}, 'Open a verification form on business.facebook.com, then read it here. You see what would be filled before anything changes.')));
    if (view.challenge) return put(out, h('div', { class: 'panel wait' }, h('h2', {}, 'A security check is on the page'), h('p', {}, 'Complete the login, code or CAPTCHA yourself in the Meta tab, then read the form again.')));
    const rs = view.results; const todo = rs.filter((r) => r.status === 'fill').length; const attention = rs.filter((r) => NEEDS_YOU.has(r.status)).length;
    put(out, h('div', { class: 'row between' }, h('div', { class: 'grow' }, h('h2', {}, view.title || 'Form'), h('p', { class: 'hint' }, rs.length ? `${rs.length} ${rs.length === 1 ? 'field' : 'fields'} found, ${todo} to fill, ${attention} need you.` : 'No form fields are visible on this page.')),
      h('div', { class: 'row' }, busy('Clear highlights', () => command('af:clear', { tabId: view.tabId }), 'small quiet'), busy('Fill matched fields', () => fill(), 'primary', { disabled: !todo }))),
    rs.length ? h('ul', { class: 'items' }, rs.map((r) => {
      const [label, kind] = STATUS[r.status];
      const custom = ctx.settings.customMatches[r.id]; const canMatch = r.kind !== 'checkbox' && r.status !== 'forbidden' && r.label !== '(unlabelled field)';
      const sel = canMatch && select([['', custom ? 'Match automatically' : r.keyLabel ? `Automatic: ${r.keyLabel}` : 'No match'], ...Object.entries(MATCHABLE), ['ignore', 'Ignore this field']], custom || '', { 'aria-label': `Match for ${r.label}`, onchange: () => match(r.id, sel.value).catch(fail) });
      const decide = (text, d) => busy(text, async () => { decisions[r.id] = d; await scan(); if (d === 'use-profile') await fill([r.id]); }, 'small');
      return h('li', {}, h('div', { class: 'row between' }, h('strong', { class: 'grow' }, r.label), h('span', { class: `tag ${kind}` }, label)),
        r.value || r.current ? h('p', {}, r.status === 'conflict' ? `On the page: ${r.current}. In your profile: ${r.value || 'no match'}.` : r.status === 'fill' ? `${r.value}${r.current ? ` (replaces ${r.current})` : ''}` : r.current || r.value) : null,
        h('div', { class: 'row between' }, h('span', { class: 'hint grow' }, r.reason), r.status === 'conflict' && r.op ? decide('Use profile value', 'use-profile') : null, r.status === 'conflict' ? decide('Keep page value', 'keep') : null, canMatch ? h('span', { class: 'match' }, sel) : null));
    })) : null, view.files ? h('p', { class: 'hint' }, 'This page has an upload field. Attach documents through the workflow on the Dashboard, or on the page itself.') : null);
  }
  const wf = await getWorkflow(); const busyNow = ['running', 'waiting', 'paused'].includes(wf?.status); draw();
  return { el: h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'BM Autofill'), h('p', { class: 'muted' }, 'Fill one Meta form at a time. This never submits.'))),
    busyNow ? h('div', { class: 'panel' }, h('p', {}, 'The verification workflow is in progress and fills forms itself. Use Autofill after it finishes or is stopped.'), h('div', { class: 'row' }, button('Go to Dashboard', () => ctx.go('dashboard')))) : [h('div', { class: 'row' }, h('div', { class: 'grow' }, picker), busy('Read the open form', scan, 'primary', { disabled: !profiles.length })), out]) };
}
