// Imported documents: originals are stored byte for byte and never edited. Drafts are separate, labelled files.
import * as store from './lib/secure-store.js';
import { DOC_TYPES, extractFields } from './lib/field-extractor.js';
import { ENTITY_TYPES, FIELDS, metaRegistrationId, compareSources } from './business-manager.js';
import { writePdf } from './lib/pdf-writer.js';
import { formatAddressLines } from './lib/format.js';

export const MAX_BYTES = 25 * 1024 * 1024;
/** Meta's partner documentation gives 5 MB for PDF, JPG or PNG. Used as a warning, since the live form may differ. */
export const META_MAX_BYTES = 5 * 1024 * 1024;

export async function sha256(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function listDocuments(profileId) {
  const all = (await store.list('documents')).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  return profileId === undefined ? all : all.filter((d) => d.profileId === profileId);
}
export const getDocument = (id) => store.get('documents', id);
export const updateDocument = (doc) => store.put('documents', doc.id, doc).then(() => doc);
export async function deleteDocument(id) { await store.remove('documents', id); await store.remove('blobs', id); }

/** Stores the original file. Returns { doc, duplicate }. */
export async function importFile(name, bytes, mime, profileId) {
  if (!bytes.length) throw new Error(`${name} is empty.`);
  if (bytes.length > MAX_BYTES) throw new Error(`${name} is larger than ${MAX_BYTES / 1048576} MB.`);
  if (!mime) throw new Error(`${name} is not a PDF, JPG or PNG file.`);
  const hash = await sha256(bytes);
  const existing = (await listDocuments()).find((d) => d.sha256 === hash && d.profileId === (profileId || null));
  if (existing) return { doc: existing, duplicate: true };
  const doc = {
    id: crypto.randomUUID(), name, mime, size: bytes.length, sha256: hash, importedAt: new Date().toISOString(),
    profileId: profileId || null, kind: 'original', type: 'other', status: 'unread', pages: [], fields: [],
  };
  await store.putBytes(doc.id, bytes);
  await store.put('documents', doc.id, doc);
  return { doc, duplicate: false };
}

/** Returns the original bytes, after checking they are exactly what was imported. */
export async function originalBytes(id) {
  const doc = await getDocument(id);
  if (!doc) throw new Error('That document no longer exists.');
  const bytes = await store.getBytes(id);
  if ((await sha256(bytes)) !== doc.sha256) throw new Error(`${doc.name} no longer matches the file you imported. Delete it and import it again.`);
  return { doc, bytes };
}

/** Reads text and fields. `extract` is pdf-processor's extractText, passed in so this module also loads in the service worker. */
export async function processDocument(id, extract, options) {
  const { doc, bytes } = await originalBytes(id);
  const result = await extract(bytes, doc.mime, options);
  const found = extractFields(result.pages);
  Object.assign(doc, {
    status: 'read', type: found.type, fields: found.fields, pageCount: result.pageCount, truncated: result.truncated,
    pages: result.pages, readAt: new Date().toISOString(),
  });
  return updateDocument(doc);
}

/** Only untouched originals may ever be attached to Meta's form. */
export const uploadBlock = (doc) => (doc.kind === 'original' ? null : 'This is a draft made by the extension, not an official document.');
export const uploadWarning = (doc) => (doc.size > META_MAX_BYTES ? `${(doc.size / 1048576).toFixed(1)} MB. Meta may refuse files over 5 MB.` : null);

/** What Meta accepts, and whether the imported documents cover it. */
export function buildChecklist(profile, documents) {
  const docs = documents.filter((d) => d.kind === 'original');
  const rows = compareSources(profile, docs);
  const row = (k) => rows.find((r) => r.key === k);
  const shows = (d, k) => d.fields.some((f) => f.key === k);
  const names = (ds) => ds.map((d) => d.name).join(', ');
  const nameDocs = docs.filter((d) => DOC_TYPES[d.type].proves.includes('legalName') && shows(d, 'legalName'));
  const matching = nameDocs.filter((d) => row('legalName').sources.some((s) => s.docId === d.id && s.result === 'same'));
  const addrDocs = docs.filter((d) => DOC_TYPES[d.type].proves.includes('address') && (shows(d, 'pincode') || shows(d, 'addressLine1')));
  const pinOk = row('pincode').status === 'match';
  const items = [
    { id: 'name', label: 'Proof of legal business name', done: matching.length > 0,
      detail: matching.length ? names(matching) : nameDocs.length ? `The name in ${names(nameDocs)} is not identical to the profile.` : 'Add an incorporation, registration, tax or bank document that shows the legal name.' },
    { id: 'address', label: 'Proof of business address', done: addrDocs.length > 0 && pinOk,
      detail: !addrDocs.length ? 'Add a document that shows the business address.' : pinOk ? names(addrDocs) : `The PIN code in ${names(addrDocs)} does not match the profile.` },
    { id: 'number', label: 'Registration number shown on a document', done: ['udyamNumber', 'gstin', 'cin', 'registrationNumber', 'pan'].some((k) => row(k).status === 'match'),
      detail: 'Udyam, GSTIN, CIN or certificate number that matches the profile.' },
    { id: 'size', label: 'File size and type', done: docs.length > 0 && docs.every((d) => !uploadWarning(d)), detail: docs.filter(uploadWarning).map((d) => `${d.name}: ${uploadWarning(d)}`).join(' ') || 'PDF, JPG or PNG, up to 5 MB each.' },
    { id: 'website', label: 'Website loads over https', done: /^https:/.test(profile.website || ''), detail: profile.website ? `${profile.website} (open it to check that it loads)` : 'Add your website to the profile.' },
    { id: 'contact', label: 'Phone or email you can receive a code on', done: !!(profile.phone || profile.email), detail: [profile.phone, profile.email].filter(Boolean).join(', ') || 'Add a phone number or email.' },
  ];
  const manual = ['Documents are current and issued by the authority, not self-filed.', 'Scans are complete, sharp and uncropped.', 'Documents are in English, Hindi or another language Meta accepts, or have a stamped English translation.', 'Personal details Meta does not need (such as an Aadhaar number) are covered.'];
  return { items, manual, complete: items.every((i) => i.done) };
}

const STAMP = 'DRAFT - prepared by you from your saved business profile. This is not an official or government-issued document and must not be submitted as one.';
const today = () => new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

export const DRAFTS = {
  summary: { label: 'Business information summary', about: 'All profile details on one page, to check against your certificates.' },
  checklist: { label: 'Document checklist', about: 'What Meta accepts and what is still missing.' },
  authorisation: { label: 'Authorisation letter', about: 'For your letterhead. Names and signature are left blank to complete by hand.' },
};

/** Creates a labelled draft PDF. Missing details are shown as blanks, never filled in. */
export async function createDraft(kind, profile, documents) {
  const v = (x) => x || '[not provided]';
  const id = metaRegistrationId(profile);
  let blocks;
  if (kind === 'summary') {
    const groups = [...new Set(FIELDS.map((f) => f.group))];
    blocks = [{ h1: 'Business information summary' }, { p: `Prepared on ${today()}.` },
      ...groups.flatMap((g) => [{ h2: g }, ...FIELDS.filter((f) => f.group === g).map((f) => ({ row: [f.label, v(f.key === 'entityType' ? ENTITY_TYPES[profile.entityType] : profile[f.key])] }))]),
      { h2: 'Source documents' },
      ...(documents.filter((d) => d.kind === 'original').map((d) => ({ row: [DOC_TYPES[d.type].label, d.name] }))), ...(documents.length ? [] : [{ p: 'No documents imported.' }])];
  } else if (kind === 'checklist') {
    const c = buildChecklist(profile, documents);
    blocks = [{ h1: 'Document checklist for Meta business verification' }, { p: `${v(profile.legalName)}. Prepared on ${today()}.` }, { h2: 'Checked against your documents' },
      ...c.items.map((i) => ({ check: i.label, done: i.done, note: i.detail })), { h2: 'Check these yourself' }, ...c.manual.map((m) => ({ check: m, done: false }))];
  } else if (kind === 'authorisation') {
    const blank = '______________________________';
    blocks = [{ p: '[Print on your business letterhead]', color: '0.45 0.48 0.52' }, { gap: 6 }, { p: `Date: ${blank}` }, { gap: 6 }, { h1: 'Letter of authorisation' },
      { p: `${v(profile.legalName)}${id.key ? `, ${FIELDS.find((f) => f.key === id.key).label} ${id.value}` : ''}, with its address at ${formatAddressLines(profile).join(', ') || '[address not provided]'}, authorises the person named below to manage its Meta business portfolio and to complete business verification on its behalf.` },
      { gap: 8 }, { p: `Name of authorised person: ${blank}` }, { p: `Position: ${blank}` }, { gap: 10 }, { p: `Business phone: ${v(profile.phone)}` }, { p: `Business email: ${v(profile.email)}` }, { p: `Website: ${v(profile.website)}` },
      { gap: 26 }, { p: `Signature of owner, partner or director: ${blank}` }, { p: `Name: ${blank}` }, { p: `Position: ${blank}` }];
  } else throw new Error(`Unknown draft: ${kind}`);

  const bytes = await writePdf(blocks, { title: `DRAFT ${DRAFTS[kind].label}`, footer: 'DRAFT', stamp: STAMP });
  const doc = {
    id: crypto.randomUUID(), name: `DRAFT - ${DRAFTS[kind].label} - ${(profile.legalName || 'business').replace(/[\\/:*?"<>|]/g, ' ').trim()}.pdf`, mime: 'application/pdf',
    size: bytes.length, sha256: await sha256(bytes), importedAt: new Date().toISOString(), profileId: profile.id || null, kind: 'draft', type: 'other', status: 'draft', pages: [], fields: [],
  };
  return { doc, bytes };
}
export async function saveDraft(kind, profile, documents) {
  const { doc, bytes } = await createDraft(kind, profile, documents);
  await store.putBytes(doc.id, bytes);
  await store.put('documents', doc.id, doc);
  return doc;
}
