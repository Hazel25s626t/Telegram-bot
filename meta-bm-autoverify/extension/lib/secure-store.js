// Encrypted local storage. Profiles, documents and extracted text are AES-256-GCM encrypted in IndexedDB.
//
// A random data key encrypts the records. It is itself wrapped by either
//   - a non-extractable key held by this browser profile (default, no prompt), or
//   - a key derived from your passphrase (PBKDF2-SHA-256), if you set one.
// While unlocked, the data key is kept in chrome.storage.session, which is memory only.

const DB = 'bm-autoverify';
const STORES = ['meta', 'profiles', 'documents', 'blobs'];
const ITERATIONS = 600000;
const enc = new TextEncoder(); const dec = new TextDecoder();

export class LockedError extends Error { constructor() { super('Storage is locked. Enter your passphrase to continue.'); this.name = 'LockedError'; } }

let dbPromise;
function db() {
  dbPromise ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => STORES.forEach((s) => r.result.createObjectStore(s));
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbPromise = null; }; resolve(r.result); };
    r.onerror = () => { dbPromise = null; reject(r.error); };
  });
  return dbPromise;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode); const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error || new Error('Storage is full or unavailable.'));
  });
}
export const getMeta = (k) => tx('meta', 'readonly', (s) => s.get(k));
export const setMeta = (k, v) => tx('meta', 'readwrite', (s) => s.put(v, k));

// ---- keys ----
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const importAes = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(key, bytes, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, ct: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, bytes)) };
}
const open = async (key, box, aad) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv, additionalData: enc.encode(aad) }, key, box.ct));
async function passKey(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const SESSION = 'vaultKey';
const session = {
  get: async () => (await chrome.storage.session.get(SESSION))[SESSION],
  set: (v) => chrome.storage.session.set({ [SESSION]: v }),
  clear: () => chrome.storage.session.remove(SESSION),
};

async function createVault() {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const device = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const vault = { mode: 'device', device, box: await seal(device, raw, 'vault') };
  // add() rather than put(): if another page created the vault first, keep theirs.
  await tx('meta', 'readwrite', (s) => { const r = s.add(vault, 'vault'); r.onerror = (e) => { e.preventDefault(); e.stopPropagation(); }; return r; });
  return getMeta('vault');
}
async function rawKey() {
  const cached = await session.get();
  if (cached) return unb64(cached);
  const v = (await getMeta('vault')) || (await createVault());
  if (v.mode !== 'device') throw new LockedError();
  const raw = await open(v.device, v.box, 'vault');
  await session.set(b64(raw));
  return raw;
}
const dataKey = async () => importAes(await rawKey());

export async function vaultStatus() {
  const v = await getMeta('vault');
  return { mode: v?.mode || 'device', locked: v?.mode === 'passphrase' && !(await session.get()) };
}
export async function unlock(passphrase) {
  const v = await getMeta('vault');
  if (v?.mode !== 'passphrase') return;
  let raw;
  try { raw = await open(await passKey(passphrase, v.salt, v.iterations), v.box, 'vault'); } catch { throw new Error('That passphrase is not correct.'); }
  await session.set(b64(raw));
}
export async function lock() { if ((await getMeta('vault'))?.mode === 'passphrase') await session.clear(); }
export async function setPassphrase(passphrase) {
  if (passphrase.length < 10) throw new Error('Use a passphrase of at least 10 characters.');
  const raw = await rawKey();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await setMeta('vault', { mode: 'passphrase', salt, iterations: ITERATIONS, box: await seal(await passKey(passphrase, salt, ITERATIONS), raw, 'vault') });
}
export async function removePassphrase() {
  const raw = await rawKey();
  const device = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await setMeta('vault', { mode: 'device', device, box: await seal(device, raw, 'vault') });
}

// ---- records: each is bound to its store and id, so encrypted records cannot be swapped ----
export async function put(store, id, value) {
  const box = await seal(await dataKey(), enc.encode(JSON.stringify(value)), `${store}/${id}`);
  await tx(store, 'readwrite', (s) => s.put(box, id));
}
export async function get(store, id) {
  const box = await tx(store, 'readonly', (s) => s.get(id));
  return box ? JSON.parse(dec.decode(await open(await dataKey(), box, `${store}/${id}`))) : null;
}
export async function list(store) {
  const ids = await tx(store, 'readonly', (s) => s.getAllKeys());
  return ids.length ? Promise.all(ids.map((id) => get(store, id))) : (await dataKey(), []);
}
export const remove = (store, id) => tx(store, 'readwrite', (s) => s.delete(id));
export async function putBytes(id, bytes) {
  const box = await seal(await dataKey(), bytes, `blobs/${id}`);
  await tx('blobs', 'readwrite', (s) => s.put(box, id));
}
export async function getBytes(id) {
  const box = await tx('blobs', 'readonly', (s) => s.get(id));
  if (!box) throw new Error('The stored file is missing.');
  return open(await dataKey(), box, `blobs/${id}`);
}

/** Deletes every profile, document and key. */
export async function wipe() {
  const d = await db();
  await new Promise((resolve, reject) => {
    const t = d.transaction(STORES, 'readwrite');
    STORES.forEach((s) => t.objectStore(s).clear());
    t.oncomplete = resolve; t.onerror = () => reject(t.error);
  });
  await chrome.storage.session.clear();
  await chrome.storage.local.clear();
}
export { b64 as bytesToBase64, unb64 as base64ToBytes };
