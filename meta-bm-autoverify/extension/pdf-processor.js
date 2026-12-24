// Text extraction and OCR. Everything runs in this page with bundled libraries: no file leaves the computer.
import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
import Tesseract from './vendor/tesseract/tesseract.esm.min.js';

const url = (p) => chrome.runtime.getURL(p);
pdfjs.GlobalWorkerOptions.workerSrc = url('vendor/pdfjs/pdf.worker.min.mjs');

const MAX_PAGES = 30;
const OCR_WIDTH = 2200;           // about 265 dpi on A4: enough for certificate-sized print
const OCR_MAX_PIXELS = 12e6;

export class PasswordError extends Error {
  constructor(wrong) { super(wrong ? 'That password is not correct.' : 'This PDF is password protected.'); this.name = 'PasswordError'; this.wrong = wrong; }
}

export function sniffType(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  if (head.includes('%PDF-')) return 'application/pdf';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  return null;
}

/** Rebuilds reading order from positioned text. Wide gaps become three spaces, so columns stay apart. */
export function itemsToText(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const x = it.transform[4]; const y = it.transform[5]; const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
    const row = rows.find((r) => Math.abs(r.y - y) < Math.min(r.size, size) * 0.45);
    if (row) row.items.push({ x, w: it.width, str: it.str, size }); else rows.push({ y, size, items: [{ x, w: it.width, str: it.str, size }] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.items.sort((a, b) => a.x - b.x);
    let s = ''; let end = null;
    for (const it of r.items) {
      if (end !== null) { const gap = it.x - end; s += gap > it.size * 1.2 ? '   ' : gap > it.size * 0.15 && !/\s$/.test(s) && !/^\s/.test(it.str) ? ' ' : ''; }
      s += it.str; end = it.x + it.w;
    }
    return s.trim();
  }).join('\n');
}

/** True if a page has enough real text to skip OCR. Scans often carry only a header or a signature note. */
const hasText = (t) => (t.match(/[\p{L}\p{N}]/gu) || []).length >= 60;

let ocr = null;                    // { langs, worker }
async function ocrWorker(langs, onProgress) {
  const id = langs.join('+');
  if (ocr?.id !== id) {
    await ocr?.worker.terminate();
    ocr = null;
    const worker = await Tesseract.createWorker(langs, Tesseract.OEM.LSTM_ONLY, {
      workerPath: url('vendor/tesseract/worker.min.js'),
      corePath: url('vendor/tesseract/tesseract-core-simd-lstm.wasm.js'),
      langPath: url('vendor/tesseract/lang'),
      workerBlobURL: false, cacheMethod: 'none', gzip: true,
      logger: (m) => { if (m.status === 'recognizing text') ocr?.report?.(m.progress); },
      errorHandler: (e) => console.error('OCR', e),
    });
    await worker.setParameters({ preserve_interword_spaces: '1' });
    ocr = { id, worker };
  }
  ocr.report = onProgress;
  return ocr.worker;
}
export async function releaseOcr() { await ocr?.worker.terminate(); ocr = null; }

async function recognise(canvas, langs, onProgress) {
  const worker = await ocrWorker(langs, onProgress);
  const { data } = await worker.recognize(canvas);
  return { text: data.text.trim(), confidence: (data.confidence ?? 0) / 100 };
}

async function renderPage(page) {
  const base = page.getViewport({ scale: 1 });
  let scale = OCR_WIDTH / Math.min(base.width, base.height);
  scale = Math.min(scale, Math.sqrt(OCR_MAX_PIXELS / (base.width * base.height)));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
  // pdf.js switches smoothing off when it enlarges an image. That turns a scan into hard blocks that OCR cannot read.
  const c = canvas.getContext('2d', { alpha: false });
  c.imageSmoothingQuality = 'high';
  Object.defineProperty(c, 'imageSmoothingEnabled', { get: () => true, set() {} });
  await page.render({ canvas, viewport, background: '#fff' }).promise;
  return canvas;
}

async function imageCanvas(bytes, type) {
  const bmp = await createImageBitmap(new Blob([bytes], { type }));
  const scale = Math.min(3, Math.max(1, OCR_WIDTH / Math.min(bmp.width, bmp.height)), Math.sqrt(OCR_MAX_PIXELS / (bmp.width * bmp.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
  const c = canvas.getContext('2d');
  c.imageSmoothingQuality = 'high'; c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); c.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas;
}

/**
 * Reads a PDF or image. The input bytes are never modified.
 * mode: 'auto' (OCR only pages without text), 'always' or 'never'.
 * Returns { pageCount, truncated, pages: [{ n, text, method, confidence }] }.
 */
export async function extractText(bytes, type, { mode = 'auto', langs = ['eng'], password, onProgress = () => {}, signal } = {}) {
  const stop = () => { if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); };
  if (type !== 'application/pdf') {
    if (mode === 'never') return { pageCount: 1, truncated: false, pages: [{ n: 1, text: '', method: 'none', confidence: 0 }] };
    onProgress({ page: 1, of: 1, stage: 'ocr', fraction: 0 });
    const r = await recognise(await imageCanvas(bytes, type), langs, (f) => onProgress({ page: 1, of: 1, stage: 'ocr', fraction: f }));
    return { pageCount: 1, truncated: false, pages: [{ n: 1, ...r, method: 'ocr' }] };
  }
  const task = pdfjs.getDocument({
    data: bytes.slice(),           // pdf.js takes ownership of its buffer, so it gets a copy
    password, wasmUrl: url('vendor/pdfjs/wasm/'), standardFontDataUrl: url('vendor/pdfjs/standard_fonts/'),
    isEvalSupported: false, enableXfa: false, stopAtErrors: false,
  });
  let doc;
  try { doc = await task.promise; } catch (e) {
    if (e?.name === 'PasswordException') throw new PasswordError(e.code === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    throw new Error(`This PDF could not be opened: ${e?.message || e}`);
  }
  try {
    const of = Math.min(doc.numPages, MAX_PAGES); const pages = [];
    for (let n = 1; n <= of; n++) {
      stop();
      onProgress({ page: n, of, stage: 'text', fraction: 0 });
      const page = await doc.getPage(n);
      const text = itemsToText((await page.getTextContent()).items);
      if (mode === 'never' || (mode === 'auto' && hasText(text))) pages.push({ n, text, method: 'text', confidence: 1 });
      else {
        const canvas = await renderPage(page);
        stop();
        const r = await recognise(canvas, langs, (f) => onProgress({ page: n, of, stage: 'ocr', fraction: f }));
        canvas.width = 0;
        pages.push({ n, text: [text, r.text].filter(Boolean).join('\n'), method: 'ocr', confidence: r.confidence });
      }
      page.cleanup();
    }
    return { pageCount: doc.numPages, truncated: doc.numPages > of, pages };
  } finally { await task.destroy(); }
}
