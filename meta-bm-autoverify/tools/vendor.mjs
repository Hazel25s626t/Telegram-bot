// Copies the pinned PDF and OCR libraries into extension/vendor and records their hashes,
// so the extension never downloads code or language data at run time.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = path.join(root, 'node_modules');
const out = path.join(root, 'extension/vendor');
const files = {
  'pdfjs/pdf.min.mjs': 'pdfjs-dist/legacy/build/pdf.min.mjs',
  'pdfjs/pdf.worker.min.mjs': 'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  'pdfjs/LICENSE': 'pdfjs-dist/LICENSE',
  'pdfjs/wasm/jbig2.wasm': 'pdfjs-dist/wasm/jbig2.wasm',
  'pdfjs/wasm/openjpeg.wasm': 'pdfjs-dist/wasm/openjpeg.wasm',
  'pdfjs/wasm/qcms_bg.wasm': 'pdfjs-dist/wasm/qcms_bg.wasm',
  'pdfjs/wasm/LICENSE_JBIG2': 'pdfjs-dist/wasm/LICENSE_JBIG2',
  'pdfjs/wasm/LICENSE_OPENJPEG': 'pdfjs-dist/wasm/LICENSE_OPENJPEG',
  'pdfjs/wasm/LICENSE_QCMS': 'pdfjs-dist/wasm/LICENSE_QCMS',
  'pdfjs/standard_fonts': 'pdfjs-dist/standard_fonts',
  'tesseract/tesseract.esm.min.js': 'tesseract.js/dist/tesseract.esm.min.js',
  'tesseract/worker.min.js': 'tesseract.js/dist/worker.min.js',
  'tesseract/tesseract-core-simd-lstm.wasm.js': 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract/LICENSE': 'tesseract.js/LICENSE.md',
  'tesseract/lang/eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  'tesseract/lang/hin.traineddata.gz': '@tesseract.js-data/hin/4.0.0_best_int/hin.traineddata.gz',
};
rmSync(out, { recursive: true, force: true });
for (const [to, from] of Object.entries(files)) {
  mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
  cpSync(path.join(nm, from), path.join(out, to), { recursive: true, dereference: true });
}
const walk = (d) => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const version = (p) => JSON.parse(readFileSync(path.join(nm, p, 'package.json'))).version;
const manifest = {
  packages: Object.fromEntries(['pdfjs-dist', 'tesseract.js', 'tesseract.js-core', '@tesseract.js-data/eng', '@tesseract.js-data/hin'].map((p) => [p, version(p)])),
  sha256: Object.fromEntries(walk(out).sort().map((p) => [path.relative(out, p), createHash('sha256').update(readFileSync(p)).digest('hex')])),
};
writeFileSync(path.join(out, 'vendor.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(manifest.packages, Object.keys(manifest.sha256).length, 'files');
