import { busy, button, confirm, field, h, issueList, nextId, put, select, toast } from './dom.js';
import { compareSources, deleteProfile, displayValue, FIELD_LABEL, FIELDS, getProfile, ID_KEYS, listProfiles, metaRegistrationId, saveProfile, syntheticRegistry, validateProfile } from '../business-manager.js';
import { loadAddressBook } from '../address-generator.js';
import { listDocuments, updateDocument } from '../document-manager.js';
import { getWorkflow } from '../lib/state.js';

export async function profiles(ctx, args) {
  if (args.create || args.edit) return editor(ctx, args.edit ? await getProfile(args.edit) : { ...(args.values || {}) }, args);
  const [list, book, reg] = await Promise.all([listProfiles(), loadAddressBook(), syntheticRegistry()]);
  const rows = await Promise.all(list.map(async (p) => {
    const issues = validateProfile(p, { book, syntheticRegistry: reg }); const e = issues.filter((i) => i.level === 'error').length; const w = issues.filter((i) => i.level === 'warning').length;
    const docs = (await listDocuments(p.id)).filter((d) => d.kind === 'original').length; const id = metaRegistrationId(p);
    return h('tr', {}, h('td', {}, h('button', { type: 'button', class: 'link', onclick: () => ctx.go('profiles', { edit: p.id }) }, p.legalName), p.tradingName ? h('div', { class: 'hint' }, p.tradingName) : null),
      h('td', { class: 'num' }, id.value || h('span', { class: 'muted' }, id.choices.length ? 'Not chosen' : 'None')), h('td', {}, [p.city, p.state].filter(Boolean).join(', ')), h('td', { class: 'num' }, String(docs)),
      h('td', {}, h('span', { class: `tag ${e ? 'bad' : w ? 'warn' : 'good'}` }, e ? `${e} to fix` : w ? `${w} to check` : 'Complete')));
  }));
  return { el: h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Business Profiles'), h('p', { class: 'muted' }, 'Stored encrypted on this computer only.')), button('New profile', () => ctx.go('profiles', { create: true }), 'primary')),
    list.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Business', 'Number for Meta', 'Place', 'Documents', 'Check'].map((t) => h('th', {}, t)))), h('tbody', {}, rows)))
      : h('div', { class: 'empty' }, h('p', {}, 'No profiles yet. Start from a certificate to have the details read for you, or enter them by hand.'), h('div', { class: 'row' }, button('Import a certificate', () => (ctx.inTab ? ctx.go('documents') : ctx.openTab('documents')))))) };
}

async function editor(ctx, profile, args) {
  if (!profile) throw new Error('That profile no longer exists.');
  const book = await loadAddressBook(); const reg = await syntheticRegistry();
  const docs = profile.id ? (await listDocuments(profile.id)).filter((d) => d.kind === 'original') : [];
  const p = { metaIdKey: '', ...profile }; let changed = !!args.values;
  const controls = {}; const districts = h('datalist', { id: nextId('dl') }); const cities = h('datalist', { id: nextId('dl') }); const cats = h('datalist', { id: nextId('dl') });
  const summary = h('div', { class: 'section' }); const pinNote = h('div'); const idPick = h('div', { class: 'section' }); const compare = h('div', { class: 'section' });

  const set = (key, value) => { p[key] = value; if (controls[key].value !== value) controls[key].value = value; changed = true; ctx.guard = leave; check(); };
  const leave = async () => { if (await confirm('Leave without saving?', 'Your changes to this profile will be lost.', 'Leave', { danger: true })) { ctx.guard = null; return true; } return false; };

  function make(f) {
    let c;
    if (f.options) c = select([['', 'Choose'], ...Object.entries(f.options)], p[f.key] || '');
    else c = h('input', { type: { date: 'date', tel: 'tel', email: 'email', url: 'url' }[f.type] || 'text', value: p[f.key] || '', autocomplete: 'off', spellcheck: 'false', list: { district: districts.id, city: cities.id, category: cats.id }[f.key], inputmode: f.key === 'pincode' ? 'numeric' : null, maxlength: 250 });
    c.addEventListener(f.options ? 'change' : 'input', () => { p[f.key] = c.value; changed = true; ctx.guard = leave; check(); });
    controls[f.key] = c;
    return field(f.label, c, { hint: f.hint, required: f.required, wide: /^address/.test(f.key) || f.key === 'legalName' });
  }
  cats.append(...FIELDS.find((f) => f.key === 'category').suggestions.map((v) => h('option', { value: v })));

  function check() {
    const issues = validateProfile(p, { book, syntheticRegistry: reg });
    for (const [key, c] of Object.entries(controls)) {
      const i = issues.find((x) => x.field === key && x.level !== 'info' && x.code !== 'missing'); const box = document.getElementById(`${c.id}-e`) || c.parentElement?.querySelector('.field-error');
      if (box) { box.textContent = i?.message || ''; box.className = `field-error ${i?.level || ''}`; }
      c.setAttribute('aria-invalid', String(i?.level === 'error'));
    }
    const missing = issues.filter((i) => i.code === 'missing' && i.level === 'error'); const other = issues.filter((i) => !missing.includes(i));
    const focus = (key) => (controls[key] || idPick.querySelector('input'))?.focus();
    put(summary, h('h2', {}, 'Profile check'), issues.length ? issueList([...missing, ...other], focus) : h('p', {}, h('span', { class: 'tag good' }, 'Complete'), ' No problems found.'));

    const st = book.state(p.state); const d = st && p.district ? book.district(p.state, p.district) : null;
    put(districts, (st?.districts || []).map((x) => h('option', { value: x.name }))); put(cities, (d ? d.cities : st?.districts.flatMap((x) => x.cities) || []).slice(0, 600).map((x) => h('option', { value: x.name })));
    const places = book.lookupPin(p.pincode); const uniq = [...new Map(places.map((x) => [`${x.district}|${x.state}`, x])).values()];
    const same = uniq.some((x) => x.state === p.state && x.district.toLowerCase() === (p.district || '').toLowerCase());
    put(pinNote, (uniq.length && !same ? [h('div', { class: 'row hint' }, `PIN ${p.pincode} is in ${uniq.map((x) => `${x.district}, ${x.state}`).join(' or ')}.`, ...uniq.slice(0, 2).map((x) => button(`Use ${x.district}`, () => { set('state', x.state); set('district', x.district); }, 'small')))] : []));

    const have = ID_KEYS.filter((k) => p[k]);
    put(idPick, (have.length > 1 ? [h('fieldset', { class: 'bare' }, h('legend', {}, 'Which number should Meta get?'), h('p', { class: 'hint' }, 'Use the one printed on the document you will upload.'),
      have.map((k) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'meta-id', checked: p.metaIdKey === k, onchange: () => { p.metaIdKey = k; changed = true; ctx.guard = leave; check(); } }), h('span', { class: 'num' }, `${FIELD_LABEL[k]}: ${p[k]}`))))] : []));
    drawCompare();
  }

  function drawCompare() {
    if (!docs.length) return put(compare);
    const rows = compareSources(p, docs).filter((r) => r.sources.length);
    const LABEL = { match: ['Same', 'good'], near: ['Spelling differs', 'warn'], conflict: ['Different', 'bad'], 'not-in-profile': ['Not in profile', 'warn'] };
    put(compare, h('h2', {}, 'Compared with your documents'), rows.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Detail', 'In documents', 'Result', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.label), h('td', {}, r.sources.map((s) => h('div', {}, displayValue(r.key, s.value), h('span', { class: 'hint' }, ` ${s.doc}`)))), h('td', {}, h('span', { class: `tag ${LABEL[r.status][1]}` }, LABEL[r.status][0])),
        h('td', {}, r.status === 'match' ? null : [...new Set(r.sources.filter((s) => s.result !== 'same' || !r.profile).map((s) => s.value))].slice(0, 2).map((v) => button('Use', () => set(r.key, v), 'small', { 'aria-label': `Use ${displayValue(r.key, v)}` })))))))) : h('p', { class: 'muted' }, 'No details were read from the documents yet.'));
  }

  const save = busy('Save profile', async () => {
    const fresh = !p.id; const saved = await saveProfile(p);
    if (args.linkDoc) { const d = (await listDocuments()).find((x) => x.id === args.linkDoc); if (d && !d.profileId) await updateDocument({ ...d, profileId: saved.id }); }
    if (fresh || !ctx.profileId) await ctx.setProfile(saved.id);
    changed = false; ctx.guard = null; toast('Profile saved'); ctx.go('profiles', { edit: saved.id });
  }, 'primary');
  const remove = profile.id && busy('Delete profile', async () => {
    const wf = await getWorkflow();
    if (wf?.profileId === profile.id && ['running', 'waiting', 'paused'].includes(wf.status)) throw new Error('This profile is in use. Stop the automation first.');
    if (!(await confirm(`Delete ${profile.legalName}?`, docs.length ? `Its ${docs.length} ${docs.length === 1 ? 'document stays' : 'documents stay'} in Document Manager.` : 'This cannot be undone.', 'Delete profile', { danger: true }))) return;
    for (const d of await listDocuments(profile.id)) await updateDocument({ ...d, profileId: null });
    await deleteProfile(profile.id); if (ctx.profileId === profile.id) await ctx.setProfile('');
    ctx.guard = null; ctx.go('profiles');
  }, 'danger');

  const groups = [...new Set(FIELDS.map((f) => f.group))].map((g) => h('section', { class: 'section' }, h('h2', {}, g), h('div', { class: 'fields' }, FIELDS.filter((f) => f.group === g).map(make)), g === 'Address' ? pinNote : g === 'Registration' ? idPick : null));
  const el = h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('button', { type: 'button', class: 'link', onclick: () => ctx.go('profiles') }, 'All profiles'), h('h1', {}, profile.legalName && profile.id ? profile.legalName : 'New business profile'), h('p', { class: 'muted' }, 'Enter details exactly as they are on your registration documents.')), h('div', { class: 'row' }, remove, save)),
    summary, ...groups, compare, districts, cities, cats);
  check(); if (changed) ctx.guard = leave;
  return { el };
}
