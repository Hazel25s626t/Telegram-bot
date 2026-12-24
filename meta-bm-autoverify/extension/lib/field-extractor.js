// Reads business details out of document text (from a text PDF or OCR).
// Values are copied as printed. Nothing is guessed: a field that is not found is left out.
import { checkCin, checkEmail, checkGstin, checkPan, checkPhone, checkUdyam, checkWebsite, stateCode, STATE_NAMES, toIsoDate } from './validators.js';

export const DOC_TYPES = {
  udyam: { label: 'Udyam registration certificate', proves: ['legalName', 'address'], meta: 'Business registration or licence document' },
  gst: { label: 'GST registration certificate', proves: ['legalName', 'address'], meta: 'Government-issued business tax document' },
  incorporation: { label: 'Certificate of incorporation', proves: ['legalName', 'address'], meta: 'Certificate or articles of incorporation' },
  licence: { label: 'Shop licence or firm registration', proves: ['legalName', 'address'], meta: 'Business registration or licence document' },
  pan: { label: 'PAN card', proves: [], meta: null, note: 'Shows a name but no address. Meta does not list PAN cards by name.' },
  bank: { label: 'Business bank statement', proves: ['legalName', 'address'], meta: 'Business bank statement' },
  utility: { label: 'Utility bill', proves: ['address'], meta: 'Utility bill (address and phone only, not the legal name)' },
  other: { label: 'Other document', proves: [], meta: null },
};

export function classify(text) {
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  const score = {
    udyam: (/udyam registration/.test(t) ? 3 : 0) + (/udyam-?\s?[a-z]{2}/.test(t) ? 1 : 0) + (/micro, small|msme/.test(t) ? 1 : 0),
    gst: (/form gst reg|goods and services tax/.test(t) ? 3 : 0) + (/registration certificate/.test(t) ? 1 : 0) + (/principal place of business/.test(t) ? 1 : 0),
    incorporation: (/certificate of incorporation/.test(t) ? 3 : 0) + (/corporate identity number|registrar of companies/.test(t) ? 2 : 0),
    licence: (/shops? (and|&) (commercial )?establishments?|trade licen[cs]e|registrar of firms|municipal (corporation|council)/.test(t) ? 3 : 0),
    pan: (/income tax department|permanent account number/.test(t) ? 3 : 0),
    bank: (/statement of account|account statement|bank statement/.test(t) ? 3 : 0) + (/\bifsc\b/.test(t) ? 1 : 0),
    utility: (/electricity|consumer (no|number)|water bill|broadband|telephone bill|bill (no|number|date)/.test(t) ? 2 : 0) + (/amount (due|payable)|due date/.test(t) ? 1 : 0),
  };
  const [type, best] = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return best >= 3 ? type : 'other';
}

// Printed labels. Several can share a line, so each value runs until the next label starts.
const L = (id, re, only) => ({ id, re, only });
const LABELS = [
  L('udyamNo', /udyam\s+registration\s+(?:number|no\.?)/),
  L('enterprise', /name\s+of\s+(?:the\s+)?enterprise/, ['udyam']),
  L('orgType', /type\s+of\s+organi[sz]ation/),
  L('stop', /type\s+of\s+enterprise|major\s+activity|social\s+category(?:\s+of\s+entrepreneur)?|name\s+of\s+units?(?:\(s\))?|date\s+of\s+commencement[a-z/\s]*|national\s+industry\s+classification|date\s+of\s+(?:issue|liability|validity)[a-z\s]*|period\s+of\s+validity|type\s+of\s+registration|particulars\s+of\s+approving|disclaimer|\bgender\b|\blatitude\b|\blongitude\b/),
  L('udyamDate', /date\s+of\s+udyam\s+registration/),
  L('regDate', /date\s+of\s+incorporation(?:\s*\/\s*registration)?(?:\s+of\s+enterprise)?|date\s+of\s+registration/),
  L('address', /offi?cial\s+address(?:\s+of\s+enterprise)?|address\s+of\s+principal\s+place(?:\s+of(?:\s+business)?)?|(?:registered|business|mailing|billing|full)\s+address|^address\b/),
  L('flat', /flat\s*\/\s*door\s*\/\s*block\s*no\.?|building\s*no\.?\s*\/\s*flat\s*no\.?|flat\s*no\.?\s*\/\s*building\s*no\.?|door\s*no\.?/),
  L('floor', /floor\s*no\.?/),
  L('premises', /name\s+of\s+(?:the\s+)?premises(?:\s*\/\s*building)?/),
  L('village', /village\s*\/\s*town/),
  L('block', /\bblock\b(?!\s*no)/, ['udyam']),
  L('road', /road\s*\/\s*street(?:\s*\/\s*lane)?/),
  L('locality', /locality\s*\/\s*sub\s*-?\s*locality/),
  L('landmark', /nearby\s+landmark|landmark/),
  L('city', /city\s*\/\s*town\s*\/\s*village|\bcity\b/),
  L('state', /\bstate\b(?!ment)/),
  L('district', /\bdistrict\b/),
  L('pin', /\bpin(?:\s*code)?\b|postal\s*code/),
  L('mobile', /\b(?:mobile|phone|telephone|contact)(?:\s*(?:no\.?|number))?\b/),
  L('email', /e-?mail(?:\s*(?:id|address))?/),
  L('website', /\bwebsite\b|web\s*site/),
  L('legalName', /legal\s+name(?:\s+of\s+(?:the\s+)?business)?|name\s+of\s+(?:the\s+)?(?:establishment|shop|firm|business|company)/),
  L('tradeNames2', /additional\s+trade\s+names?(?:\s*,?\s*if\s*any)?/),
  L('tradeName', /trade\s+name(?:\s*,?\s*if\s*any)?/),
  L('constitution', /constitution\s+of\s+(?:the\s+)?business/),
  L('gstin', /\bgstin\b/),
  L('cin', /corporate\s+identi(?:ty|fication)\s+number(?:\s+of\s+the\s+company)?/),
  L('pan', /permanent\s+account\s+number|\bpan\b/),
  L('regNo', /registration\s+(?:number|no\.?)|licen[cs]e\s+(?:number|no\.?)/),
];

/** Splits text into labelled values: [{ id, value, page, line }]. */
export function segment(pages, type) {
  const out = [];
  for (const { n: page, text } of pages) {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const found = lines.map((line) => {
      const hits = [];
      for (const { id, re, only } of LABELS) {
        if (only && !only.includes(type)) continue;
        for (const m of line.matchAll(new RegExp(re.source, 'gi'))) hits.push({ id, start: m.index, end: m.index + m[0].length });
      }
      hits.sort((a, b) => a.start - b.start || b.end - a.end);
      const keep = [];
      for (const h of hits) if (!keep.length || h.start >= keep[keep.length - 1].end) keep.push(h);
      // Words such as "city" also appear in running prose. A label must start the line, or follow a gap, separator or
      // another label. On documents of unknown type it must also be followed by a separator.
      const ok = [];
      for (const h of keep) {
        const lead = ok.length || /^(?:[\d.()\s*]{0,6}|.*(?:\s{2,}|[:;,|)]\s*))$/.test(line.slice(0, h.start));
        if (lead && (type !== 'other' || /^\s*(?:[:=|]|-\s|\s{2,}|$)/.test(line.slice(h.end)))) ok.push(h);
      }
      return ok;
    });
    lines.forEach((line, i) => found[i].forEach((h, j) => {
      const next = found[i][j + 1];
      let value = tidy(line.slice(h.end, next ? next.start : undefined));
      if (!value && !next && lines[i + 1] && !found[i + 1].length) value = tidy(lines[i + 1]);
      if (value) out.push({ id: h.id, value, page, line });
    }));
  }
  return out;
}
const tidy = (s) => s.replace(/^[\s:;,.\-|*=]+/, '').replace(/[\s:;,|]+$/, '').replace(/\s+\d{1,2}\.?$/, (m) => (/^\s+\d{1,2}\.$/.test(m) ? '' : m)).replace(/\s+/g, ' ').trim();
const blank = (v) => !v || /^(n\/?a|nil|none|not applicable|-+|0)$/i.test(v);

const ENTITY = [
  [/propriet/i, 'sole_proprietorship'], [/limited liability partnership|\bllp\b/i, 'llp'], [/partnership/i, 'partnership'], [/one person|\bopc\b/i, 'opc'],
  [/private limited/i, 'private_limited'], [/public limited/i, 'public_limited'], [/hindu undivided|\bhuf\b/i, 'huf'], [/trust|society|section 8/i, 'trust_society'], [/government|statutory/i, 'government'],
];
const entityOf = (v) => ENTITY.find(([re]) => re.test(v))?.[1] || null;

/** OCR often swaps look-alikes in ID numbers. Only the positions that must be digits are repaired. */
const digits = (s) => s.toUpperCase().replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
function findUdyam(text) {
  const out = [];
  for (const m of text.matchAll(/UDYAM\s*[-–—_. ]?\s*([A-Z]{2})\s*[-–—_. ]?\s*([0-9OQDILSBZ|]{2})\s*[-–—_. ]?\s*([0-9OQDILSBZ|]{7})(?![0-9A-Z])/gi)) {
    const r = checkUdyam(`UDYAM${m[1]}${digits(m[2])}${digits(m[3])}`);
    if (r.ok) out.push({ value: r.value, fixed: digits(m[2]) !== m[2] || digits(m[3]) !== m[3] });
  }
  return out;
}
const findAll = (text, re, check) => [...text.matchAll(re)].map((m) => check(m[0])).filter((r) => r.ok);

/**
 * pages: [{ n, text, method: 'text'|'ocr', confidence: 0..1 }]
 * Returns { type, fields: [{ key, value, page, confidence, snippet, method }] }, one entry per distinct value.
 */
export function extractFields(pages) {
  const all = pages.map((p) => p.text).join('\n');
  const type = classify(all);
  const seg = segment(pages, type);
  const fields = [];
  const pageOf = (n) => pages.find((p) => p.n === n);
  const add = (key, value, page, base, snippet) => {
    if (blank(value)) return;
    const pg = pageOf(page);
    const confidence = Math.round(base * (pg?.method === 'ocr' ? Math.max(0.3, pg.confidence ?? 0.7) : 1) * 100) / 100;
    const same = fields.find((f) => f.key === key && f.value.toLowerCase() === value.toLowerCase());
    if (same) { if (confidence > same.confidence) Object.assign(same, { confidence, page }); return; }
    fields.push({ key, value, page, confidence, snippet: String(snippet ?? '').replace(/\s+/g, ' ').slice(0, 160), method: pg?.method || 'text' });
  };
  const first = (id) => seg.find((s) => s.id === id && !blank(s.value));

  // Identifiers have a strict format, so they are searched for everywhere.
  for (const p of pages) {
    for (const u of findUdyam(p.text)) add('udyamNumber', u.value, p.n, u.fixed ? 0.75 : 0.97, u.value);
    for (const g of findAll(p.text.toUpperCase(), /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g, checkGstin)) add('gstin', g.value, p.n, 0.98, g.value);
    for (const c of findAll(p.text.toUpperCase(), /\b[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b/g, checkCin)) add('cin', c.value, p.n, 0.97, c.value);
  }
  if (['pan', 'incorporation'].includes(type) || first('pan')) {
    for (const p of pages) for (const v of findAll(p.text.toUpperCase(), /\b[A-Z]{5}\d{4}[A-Z]\b/g, checkPan)) add('pan', v.value, p.n, type === 'pan' ? 0.9 : 0.8, v.value);
  }

  const name = type === 'udyam' ? first('enterprise') : first('legalName');
  if (name) add('legalName', name.value, name.page, 0.92, name.line);
  if (type === 'incorporation') {
    for (const p of pages) {
      const flat = p.text.replace(/\s+/g, ' ');
      const m = flat.match(/certif(?:y|ied) that\s+(?:the\s+)?(.{3,120}?)\s+(?:is|has been|was)\s+(?:this day\s+)?(?:incorporated|registered)/i);
      if (m) add('legalName', m[1].trim(), p.n, 0.92, m[0]);
      const d = flat.match(/on this\s+(.{4,60}?\b\d{4}\b|.{4,40}? day of .{3,40}?)\s/i);
      const iso = d && toIsoDate(d[1].replace(/\b(the|day|of)\b/gi, ' ').replace(/\s+/g, ' ').trim());
      if (iso) add('incorporationDate', iso, p.n, 0.85, d[0]);
      if (/private limited/i.test(m?.[1] || '')) add('entityType', /\(opc\)|one person/i.test(flat) ? 'opc' : 'private_limited', p.n, 0.9, m[1]);
    }
  }
  const trade = first('tradeName');
  if (trade) add('tradingName', trade.value, trade.page, 0.9, trade.line);
  for (const id of ['constitution', 'orgType']) { const s = first(id); const e = s && entityOf(s.value); if (e) add('entityType', e, s.page, 0.9, s.line); }
  for (const s of seg.filter((x) => x.id === 'regDate')) { const m = s.value.match(/\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9},?\s+\d{4}/i); const iso = m && toIsoDate(m[0]); if (iso) add('incorporationDate', iso, s.page, 0.9, s.line); }
  if (type === 'licence' || type === 'other') { const s = first('regNo'); if (s && /\d/.test(s.value) && s.value.length <= 40) add('registrationNumber', s.value.split(/\s{2,}/)[0], s.page, 0.75, s.line); }

  // Structured address, as printed on Udyam and GST certificates.
  if (type === 'udyam' || type === 'gst') {
    const part = (id) => first(id)?.value;
    const uniq = (xs) => xs.filter((x, i) => x && !blank(x) && xs.findIndex((y) => y && y.toLowerCase() === x.toLowerCase()) === i);
    const l1 = uniq([part('flat'), part('floor') && !blank(part('floor')) && /^\d+$/.test(part('floor')) ? `Floor ${part('floor')}` : part('floor'), part('premises'), part('road')]);
    const l2 = uniq([part('locality'), part('village'), part('block')]).filter((x) => x.toLowerCase() !== (part('city') || '').toLowerCase() && !l1.some((y) => y.toLowerCase() === x.toLowerCase()));
    const at = first('flat') || first('road') || first('premises');
    if (l1.length) add('addressLine1', l1.join(', '), at.page, 0.85, at.line);
    if (l1.length && l2.length) add('addressLine2', l2.join(', '), at.page, 0.8, (first('locality') || first('village') || at).line);
  }
  const city = first('city');
  if (city && /^[a-z .()-]{2,40}$/i.test(city.value)) add('city', city.value, city.page, 0.85, city.line);
  const district = first('district');
  if (district && /^[a-z .()-]{2,40}$/i.test(district.value)) add('district', district.value, district.page, 0.88, district.line);
  for (const s of seg.filter((x) => x.id === 'state')) { const c = stateCode(s.value); if (c) { add('state', STATE_NAMES[c], s.page, 0.95, s.line); break; } }
  for (const s of seg.filter((x) => x.id === 'pin')) { const m = s.value.match(/\b[1-9]\d{2}\s?\d{3}\b/); if (m) { add('pincode', m[0].replace(/\s/g, ''), s.page, 0.93, s.line); break; } }
  const mobile = seg.find((s) => s.id === 'mobile' && checkPhone(s.value.split(/[\s,/]{2,}|\//)[0]).ok);
  if (mobile) add('phone', checkPhone(mobile.value.split(/[\s,/]{2,}|\//)[0]).value, mobile.page, 0.88, mobile.line);
  const mail = seg.find((s) => s.id === 'email' && checkEmail(s.value.split(/\s/)[0]).ok);
  if (mail) add('email', mail.value.split(/\s/)[0], mail.page, 0.88, mail.line);
  const site = seg.find((s) => s.id === 'website' && checkWebsite(s.value.split(/\s/)[0]).ok);
  if (site) add('website', checkWebsite(site.value.split(/\s/)[0]).value, site.page, 0.85, site.line);

  // One-block postal addresses ("..., Patna, Bihar, India - 800001") on other documents.
  if (!fields.some((f) => f.key === 'pincode')) {
    for (const p of pages) {
      const m = p.text.replace(/\s+/g, ' ').match(new RegExp(`(${Object.values(STATE_NAMES).join('|')})[,\\s]*(?:India)?[,\\s:-]*(?:PIN(?: ?code)?)?[\\s:-]*([1-9]\\d{2}\\s?\\d{3})\\b`, 'i'));
      if (m) { add('state', STATE_NAMES[stateCode(m[1])], p.n, 0.7, m[0]); add('pincode', m[2].replace(/\s/g, ''), p.n, 0.7, m[0]); break; }
    }
  }
  return { type, fields };
}
