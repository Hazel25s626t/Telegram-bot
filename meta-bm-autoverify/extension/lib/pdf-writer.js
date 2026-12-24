// Minimal PDF 1.4 writer for text drafts (A4, built-in Helvetica). No external library needed.
// Text that Helvetica cannot show (for example Devanagari) is drawn by the browser and embedded as an image.

const W = 595.28; const H = 841.89; const M = 56;
// Helvetica advance widths for ASCII 32-126, from the Adobe font metrics.
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const isLatin = (s) => /^[\x20-\x7e\xa0-\xff]*$/.test(s);
const plain = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/\s+/g, ' ');

function measure(text, size, bold) {
  if (!isLatin(text)) return measureCanvas(text, size, bold);
  let w = 0;
  for (const ch of text) w += (bold ? BOLD : HELV)[ch.charCodeAt(0) - 32] ?? 556;
  return (w * size) / 1000;
}
const FONT = (size, bold) => `${bold ? '700' : '400'} ${size}px "Noto Sans", "Nirmala UI", "Kohinoor Devanagari", Arial, sans-serif`;
let ctx;
function measureCanvas(text, size, bold) {
  ctx ||= new OffscreenCanvas(8, 8).getContext('2d');
  ctx.font = FONT(size, bold);
  return ctx.measureText(text).width;
}
function wrap(text, size, bold, width) {
  const lines = []; let line = '';
  for (let word of plain(text).split(' ')) {
    while (measure(word, size, bold) > width) {                  // hard-break very long tokens
      let i = word.length - 1;
      while (i > 1 && measure(word.slice(0, i), size, bold) > width) i--;
      if (line) { lines.push(line); line = ''; }
      lines.push(word.slice(0, i)); word = word.slice(i);
    }
    const next = line ? `${line} ${word}` : word;
    if (measure(next, size, bold) > width && line) { lines.push(line); line = word; } else line = next;
  }
  lines.push(line);
  return lines;
}

/**
 * blocks: { h1 } | { h2 } | { p, bold?, color? } | { row: [label, value] } | { check: text, done: bool, note? } | { gap: n } | { rule: true }
 * options: { title, footer, stamp }: the stamp is printed at the top of every page.
 */
export async function writePdf(blocks, { title = 'Document', footer = '', stamp = '' } = {}) {
  const pages = []; let ops; let y;
  const newPage = () => {
    ops = []; pages.push(ops); y = H - M;
    if (stamp) {
      const lines = wrap(stamp, 9, true, W - 2 * M - 16);
      const h = lines.length * 12 + 10;
      ops.push({ box: [M, y - h + 8, W - 2 * M, h] });
      lines.forEach((t, i) => ops.push({ t, x: M + 8, y: y - 4 - i * 12, size: 9, bold: true, color: '0.70 0.16 0.10' }));
      y -= h + 18;
    }
  };
  const need = (h) => { if (y - h < M + 24) newPage(); };
  const text = (t, { x = M, size = 10.5, bold = false, color, width = W - M - x, lead = size * 1.42 } = {}) => {
    for (const line of wrap(t, size, bold, width)) { need(lead); ops.push({ t: line, x, y: y - size, size, bold, color }); y -= lead; }
  };
  newPage();
  for (const b of blocks) {
    if (b.h1) { text(b.h1, { size: 18, bold: true }); y -= 6; }
    else if (b.h2) { y -= 10; need(40); text(b.h2, { size: 12.5, bold: true }); y -= 2; }
    else if (b.p !== undefined) { text(b.p, b); y -= 5; }
    else if (b.gap) y -= b.gap;
    else if (b.rule) { need(12); ops.push({ line: [M, y - 4, W - M, y - 4] }); y -= 12; }
    else if (b.row) {
      const [k, v] = b.row; const vx = M + 170;
      const kl = wrap(k, 10, false, 160); const vl = wrap(v, 10.5, true, W - M - vx);
      const n = Math.max(kl.length, vl.length); need(n * 15 + 4);
      kl.forEach((t, i) => ops.push({ t, x: M, y: y - 10 - i * 15, size: 10, color: '0.35 0.38 0.42' }));
      vl.forEach((t, i) => ops.push({ t, x: vx, y: y - 10 - i * 15, size: 10.5, bold: true }));
      y -= n * 15 + 4;
    } else if (b.check) {
      need(30);
      ops.push({ rect: [M, y - 11, 9, 9] });
      if (b.done) ops.push({ line: [M + 1.5, y - 6.5, M + 4, y - 9.5] }, { line: [M + 4, y - 9.5, M + 8, y - 3.5] });
      text(b.check, { x: M + 18, bold: true });
      if (b.note) text(b.note, { x: M + 18, size: 9.5, color: '0.35 0.38 0.42' });
      y -= 4;
    }
  }
  pages.forEach((p, i) => p.push({ t: plain(`${footer}${footer ? '   ' : ''}Page ${i + 1} of ${pages.length}`), x: M, y: M - 20, size: 8, color: '0.45 0.48 0.52' }));
  return assemble(await Promise.all(pages.map(render)), title);
}

const latin1 = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const esc = (s) => s.replace(/[\\()]/g, '\\$&');
const n2 = (n) => Number(n.toFixed(2));

/** Turns drawing operations into a PDF content stream, with an image layer for non-Latin text. */
async function render(ops) {
  let s = ''; const images = [];
  for (const o of ops) {
    if (o.box) s += `0.99 0.94 0.92 rg 0.80 0.35 0.28 RG 0.8 w ${o.box.map(n2).join(' ')} re B\n`;
    else if (o.rect) s += `0.3 G 0.9 w ${o.rect.map(n2).join(' ')} re S\n`;
    else if (o.line) s += `0.3 G 0.9 w ${n2(o.line[0])} ${n2(o.line[1])} m ${n2(o.line[2])} ${n2(o.line[3])} l S\n`;
    else if (isLatin(o.t)) s += `${o.color || '0.1 0.12 0.15'} rg BT /${o.bold ? 'F2' : 'F1'} ${o.size} Tf ${n2(o.x)} ${n2(o.y)} Td (${esc(o.t)}) Tj ET\n`;
    else {
      const k = 3; const w = Math.ceil(measureCanvas(o.t, o.size, o.bold)) + 2; const h = Math.ceil(o.size * 1.6);
      const cv = new OffscreenCanvas(w * k, h * k); const c = cv.getContext('2d');
      c.fillStyle = '#fff'; c.fillRect(0, 0, w * k, h * k); c.scale(k, k); c.font = FONT(o.size, o.bold); c.fillStyle = '#1a1f26'; c.textBaseline = 'alphabetic';
      c.fillText(o.t, 0, o.size * 1.15);
      images.push({ w: w * k, h: h * k, bytes: new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer()) });
      s += `q ${w} 0 0 ${h} ${n2(o.x)} ${n2(o.y - (h - o.size * 1.15))} cm /I${images.length} Do Q\n`;
    }
  }
  return { content: latin1(s), images };
}

function assemble(pages, title) {
  const objs = []; const add = (...parts) => { objs.push(parts); return objs.length; };
  const catalog = add(); const tree = add();
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = pages.map(({ content, images }) => {
    const xo = images.map((im, i) => `/I${i + 1} ${add(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`, im.bytes, '\nendstream')} 0 R`);
    const c = add(`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream');
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${c} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> ${xo.length ? `/XObject << ${xo.join(' ')} >>` : ''} >> >>`);
  });
  objs[tree - 1] = [`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`];
  objs[catalog - 1] = [`<< /Type /Catalog /Pages ${tree} 0 R >>`];
  const info = add(`<< /Title (${esc(plain(title).replace(/[^\x20-\x7e]/g, '?'))}) /Producer (Meta BM AutoVerify draft writer) >>`);
  const chunks = []; let pos = 0; const offsets = [];
  const push = (x) => { const b = typeof x === 'string' ? latin1(x) : x; chunks.push(b); pos += b.length; };
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  objs.forEach((parts, i) => { offsets.push(pos); push(`${i + 1} 0 obj\n`); parts.forEach(push); push('\nendobj\n'); });
  const xref = pos;
  push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(pos); let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
