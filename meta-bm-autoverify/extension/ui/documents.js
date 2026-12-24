import { busy, button, confirm, dialog, download, fail, field, fileSize, h, put, select, toast, when } from './dom.js';
import { compareValues, displayValue, ENTITY_TYPES, FIELD_LABEL, FIELDS, getProfile, listProfiles, normalizeProfile, saveProfile } from '../business-manager.js';
import { buildChecklist, deleteDocument, DRAFTS, getDocument, importFile, listDocuments, originalBytes, processDocument, saveDraft, updateDocument, uploadWarning } from '../document-manager.js';
import { DOC_TYPES } from '../lib/field-extractor.js';

const confidence = (f) => (f.edited ? ['Corrected by you', 'info'] : f.confidence >= 0.8 ? ['Clear', 'good'] : f.confidence >= 0.6 ? ['Check', 'warn'] : ['Unsure', 'bad']);

async function openOriginal(doc) {
  const { bytes } = await originalBytes(doc.id);
  const url = URL.createObjectURL(new Blob([bytes], { type: doc.mime }));
  await chrome.tabs.create({ url }); setTimeout(() => URL.revokeObjectURL(url), 120000);
}
const saveCopy = async (doc) => { const { bytes } = await originalBytes(doc.id); download(doc.name, bytes, doc.mime); };

export async function documents(ctx, args) {
  if (args.doc) return detail(ctx, args.doc);
  const profiles = await listProfiles();
  let profile = profiles.find((p) => p.id === ctx.profileId) || null;
  const list = h('div', { class: 'section' }); const check = h('div', { class: 'section' }); const work = h('div', { 'aria-live': 'polite' }); let stop = null;

  const picker = select([...profiles.map((p) => [p.id, p.legalName]), ['', 'Not linked to a profile']], profile?.id || '', { 'aria-label': 'Business profile', onchange: async () => { await ctx.setProfile(picker.value); profile = profiles.find((p) => p.id === picker.value) || null; draw().catch(fail); } });

  async function read(doc, options = {}) {
    const { extractText, PasswordError } = await import('../pdf-processor.js');
    const bar = h('progress', { max: 1, value: 0 }); const text = h('p', {}, `Reading ${doc.name}`); stop = new AbortController();
    put(work, h('div', { class: 'panel' }, text, bar, h('div', { class: 'row' }, button('Cancel', () => stop?.abort(), 'small'))));
    const onProgress = (p) => { bar.value = (p.page - 1 + p.fraction) / p.of; text.textContent = `Reading ${doc.name}, page ${p.page} of ${p.of}${p.stage === 'ocr' ? ' (scan, reading with OCR)' : ''}`; };
    try {
      for (let password; ;) {
        try { return await processDocument(doc.id, extractText, { mode: ctx.settings.ocrMode, langs: ctx.settings.ocrLangs, password, onProgress, signal: stop.signal, ...options }); } catch (e) {
          if (!(e instanceof PasswordError)) throw e;
          const input = h('input', { type: 'password', autocomplete: 'off' });
          if (!(await dialog({ title: `${doc.name} is protected`, body: [h('p', {}, `${e.wrong ? `${e.message} ` : ''}Enter its password to read it. The password is used once and not saved.`), field('PDF password', input)], actions: [{ label: 'Cancel', value: null }, { label: 'Open', value: true, kind: 'primary' }] }))) throw new DOMException('Cancelled', 'AbortError');
          password = input.value;
        }
      }
    } finally { put(work); stop = null; }
  }
  async function add(files) {
    const { sniffType, releaseOcr } = await import('../pdf-processor.js'); let last = null; const done = [];
    for (const f of files) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const { doc, duplicate } = await importFile(f.name, bytes, sniffType(bytes), profile?.id);
        if (duplicate) toast(`${f.name} is already imported`);
        last = doc.status === 'read' ? doc : await read(doc); done.push(last);
      } catch (e) { if (e.name === 'AbortError') toast(`${f.name} was saved but not read`); else fail(e); }
    }
    await releaseOcr();
    if (done.length === 1) ctx.go('documents', { doc: last.id }); else await draw();
  }
  const input = h('input', { type: 'file', accept: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png', multiple: true, hidden: true, onchange: () => { add([...input.files]).catch(fail); input.value = ''; } });
  const drop = h('div', { class: 'drop' }, button('Choose files', () => (ctx.inTab ? input.click() : ctx.openTab('documents')), 'primary'), h('div', {}, h('p', {}, ctx.inTab ? 'or drop PDF, JPG or PNG files here' : 'Opens in a tab, so the window stays open while you choose.'), h('p', { class: 'hint' }, 'Files are read on this computer. Scans are read with OCR. Originals are never changed.')), input);
  for (const t of ['dragover', 'dragleave', 'drop']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.toggle('over', t === 'dragover'); if (t === 'drop') add([...e.dataTransfer.files]).catch(fail); });

  async function draw() {
    const docs = await listDocuments(profile?.id ?? null);
    const originals = docs.filter((d) => d.kind === 'original'); const drafts = docs.filter((d) => d.kind === 'draft');
    put(list, h('h2', {}, 'Original documents'), originals.length ? h('ul', { class: 'items' }, originals.map((d) => h('li', {}, h('div', { class: 'row between' }, h('button', { type: 'button', class: 'link grow', onclick: () => ctx.go('documents', { doc: d.id }) }, d.name), h('span', { class: `tag ${d.status === 'read' ? '' : 'warn'}` }, d.status === 'read' ? DOC_TYPES[d.type].label : 'Not read yet')),
      h('div', { class: 'row between hint' }, h('span', {}, `${fileSize(d.size)}, added ${when(d.importedAt)}. ${d.status === 'read' ? `${d.fields.length} details found.` : ''} ${uploadWarning(d) || ''}`), h('span', { class: 'row' }, d.status === 'read' ? null : busy('Read now', async () => { await read(d); (await import('../pdf-processor.js')).releaseOcr(); await draw(); }, 'small'), busy('Open', () => openOriginal(d), 'small'), busy('Delete', async () => { if (await confirm(`Delete ${d.name}?`, 'This removes the copy stored in the extension. The file on your computer is not touched.', 'Delete document', { danger: true })) { await deleteDocument(d.id); await draw(); } }, 'small')))))) : h('p', { class: 'muted' }, 'No documents here yet.'));

    if (!profile) return put(check, h('p', { class: 'muted' }, 'Choose a business profile to see its checklist and make drafts.'));
    const c = buildChecklist(profile, docs);
    put(check, h('h2', {}, 'What Meta asks for'), h('ul', { class: 'items' }, c.items.map((i) => h('li', {}, h('div', { class: 'row between' }, h('span', {}, i.label), h('span', { class: `tag ${i.done ? 'good' : 'warn'}` }, i.done ? 'Covered' : 'Missing')), h('p', { class: 'hint' }, i.detail)))),
      h('h3', {}, 'Check these yourself'), h('ul', { class: 'hint' }, c.manual.map((m) => h('li', {}, m))),
      h('div', { class: 'section rule' }, h('h2', {}, 'Drafts'), h('p', { class: 'hint' }, 'Working papers made from your profile. Every page is marked as a draft, and drafts can never be attached to Meta\'s form.'),
        h('ul', { class: 'items' }, Object.entries(DRAFTS).map(([k, d]) => h('li', {}, h('div', { class: 'row between' }, h('div', { class: 'grow' }, d.label, h('p', { class: 'hint' }, d.about)), busy('Create draft', async () => { const x = await saveDraft(k, profile, docs); toast('Draft created'); await draw(); await openOriginal(x); }, 'small'))))),
        drafts.length ? h('ul', { class: 'items' }, drafts.map((d) => h('li', {}, h('div', { class: 'row between' }, h('span', { class: 'grow' }, h('span', { class: 'tag warn' }, 'Draft'), ` ${d.name.replace(/^DRAFT - /, '')}`), busy('Open', () => openOriginal(d), 'small'), busy('Save a copy', () => saveCopy(d), 'small'), busy('Delete', async () => { await deleteDocument(d.id); await draw(); }, 'small')), h('p', { class: 'hint' }, `Made ${when(d.importedAt)}`)))) : null));
  }
  await draw();
  return { el: h('div', { class: 'page' }, h('h1', {}, 'Document Manager'), picker, drop, work, list, h('div', { class: 'section rule' }, check)), leave: () => stop?.abort() };
}

async function detail(ctx, id) {
  let doc = await getDocument(id);
  if (!doc) throw new Error('That document no longer exists.');
  const profiles = await listProfiles(); const profile = doc.profileId ? await getProfile(doc.profileId) : null;
  const picks = new Map(); const table = h('div', { class: 'section' });
  const refresh = () => ctx.go('documents', { doc: id });
  const type = select(Object.entries(DOC_TYPES).map(([k, t]) => [k, t.label]), doc.type, { onchange: async () => { doc = await updateDocument({ ...doc, type: type.value }); refresh(); } });
  const owner = select([['', 'Not linked'], ...profiles.map((p) => [p.id, p.legalName])], doc.profileId || '', { onchange: async () => { doc = await updateDocument({ ...doc, profileId: owner.value || null }); refresh(); } });

  const rows = doc.fields.map((f, n) => {
    const mine = profile?.[f.key] || ''; const cmp = mine ? compareValues(f.key, mine, f.value) : 'empty';
    const box = h('input', { type: 'checkbox', checked: cmp === 'empty' && !doc.fields.slice(0, n).some((x) => x.key === f.key), disabled: cmp === 'same', 'aria-label': `Use ${FIELD_LABEL[f.key]}` }); picks.set(box, f);
    const props = { 'aria-label': `${FIELD_LABEL[f.key]} as printed`, onchange: async () => { const v = value.value.trim(); if (!v || v === f.value) return; doc.fields = doc.fields.map((x) => (x === f ? Object.assign(f, { value: v, edited: true }) : x)); doc = await updateDocument(doc); toast('Correction saved. The original file is unchanged.'); refresh(); } };
    const value = f.key === 'entityType' ? select(Object.entries(ENTITY_TYPES), f.value, props) : h('input', { value: f.value, ...props });
    const [label, kind] = confidence(f);
    return h('tr', {}, h('td', {}, box), h('td', {}, FIELD_LABEL[f.key], h('div', { class: 'hint' }, `Page ${f.page}`)), h('td', {}, value), h('td', {}, h('span', { class: `tag ${kind}` }, label)),
      h('td', {}, profile ? (cmp === 'empty' ? h('span', { class: 'muted' }, 'Empty') : cmp === 'same' ? h('span', { class: 'tag good' }, 'Same') : h('span', {}, displayValue(f.key, mine), ' ', h('span', { class: `tag ${cmp === 'near' ? 'warn' : 'bad'}` }, cmp === 'near' ? 'Spelling differs' : 'Different'))) : h('span', { class: 'muted' }, 'No profile')));
  });
  const chosen = () => { const v = {}; for (const [b, f] of picks) if (b.checked && !b.disabled) { if (v[f.key]) throw new Error(`Choose only one value for ${FIELD_LABEL[f.key]}.`); v[f.key] = f.value; } return v; };
  const missing = FIELDS.filter((f) => f.required && !doc.fields.some((x) => x.key === f.key)).map((f) => f.label.toLowerCase());
  put(table, h('h2', {}, 'Details found'), rows.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Use', 'Detail', 'As printed', 'Reading', 'Your profile'].map((t) => h('th', {}, t)))), h('tbody', {}, rows))) : h('p', { class: 'muted' }, doc.status === 'read' ? 'No business details were recognised. You can still keep the document and enter details by hand.' : 'This document has not been read yet.'),
    rows.length && missing.length ? h('p', { class: 'hint' }, `Not found in this document: ${missing.join(', ')}.`) : null,
    rows.length ? h('div', { class: 'row' }, profile
      ? busy('Save to profile', async () => { const v = chosen(); const n = Object.keys(v).length; if (!n) throw new Error('Tick at least one detail first.'); const over = Object.keys(v).filter((k) => profile[k] && profile[k] !== v[k]); if (over.length && !(await confirm('Replace profile details?', `This changes: ${over.map((k) => FIELD_LABEL[k].toLowerCase()).join(', ')}.`, 'Replace'))) return; await saveProfile(normalizeProfile({ ...profile, ...v })); toast(`${n} ${n === 1 ? 'detail' : 'details'} saved`); refresh(); }, 'primary')
      : busy('Create profile from this', async () => ctx.go('profiles', { create: true, values: chosen(), linkDoc: id }), 'primary')) : null,
    h('p', { class: 'hint' }, 'Check every value against the document. If one was misread, correct it here. Only the saved reading changes, never the file.'));

  const text = doc.pages.map((p) => `Page ${p.n}${p.method === 'ocr' ? ` (OCR, ${Math.round(p.confidence * 100)}% confidence)` : ''}\n${p.text || '[no text]'}`).join('\n\n');
  const meta = DOC_TYPES[doc.type];
  return { el: h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('button', { type: 'button', class: 'link', onclick: () => ctx.go('documents') }, 'All documents'), h('h1', {}, doc.name), h('p', { class: 'muted' }, `${fileSize(doc.size)}, ${doc.pageCount || '?'} ${doc.pageCount === 1 ? 'page' : 'pages'}. ${doc.truncated ? 'Only the first 30 pages were read.' : ''}`)), h('div', { class: 'row' }, busy('Open original', () => openOriginal(doc)), busy('Save a copy', () => saveCopy(doc)))),
    h('div', { class: 'fields' }, field('Document type', type, { hint: meta.note || (meta.meta ? `Meta calls this: ${meta.meta}.` : '') }), field('Business profile', owner)), table,
    doc.pages.length ? h('details', { class: 'section' }, h('summary', {}, 'Text read from the document'), h('pre', {}, text)) : null,
    h('p', { class: 'hint num' }, `Original file fingerprint (SHA-256): ${doc.sha256}`)) };
}
