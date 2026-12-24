// Matches the fields found on a page to the saved business profile.
// Works from what a person would read (labels), then falls back to placeholders, nearby text and field names.
import { canonical, compareValues, ENTITY_TYPES, FIELD_LABEL, metaRegistrationId } from '../business-manager.js';
import { checkPhone, checkWebsite, stateAliases, stateCode } from './validators.js';

export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKC').replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
/** A stable name for a field, used to remember your decisions and custom matches. */
export const fieldKey = (f) => `${f.kind}:${norm(f.label).replace(/[*:]|\((optional|required)\)/g, '').trim()}`;

// Never filled, whatever a profile contains.
const FORBIDDEN = [
  [/pass(word|code|phrase)|\bpin\b(?! ?code)/, 'Passwords and PINs are never filled.'],
  [/one[- ]?time|\botp\b|(verification|confirmation|security|login|authentication|\d-digit) code|enter (the )?code|\bcaptcha\b/, 'Codes are yours to enter.'],
  [/\bcvv\b|card number|(?<!permanent )account number|\bupi\b|routing/, 'Payment details are never filled.'],
  [/aadha?ar|social security|\bssn\b|passport|driv(er|ing)'?s? licen[cs]e|date of birth|birth ?da(y|te)/, 'Personal identity details are never filled.'],
];
const PERSONAL = /\b(first|last|middle|family|given|full|your|contact|owner'?s?|representative'?s?|person'?s?) name\b|job title|your (role|position)/;
const CONSENT = /\bi (agree|certify|confirm|declare|acknowledge|consent|understand|accept|have read|am authori[sz]ed)|terms (of|and)|true and (correct|accurate|complete)|on behalf of|privacy policy/;
const ID_WORDS = { gstin: /\bgst(in)?\b/, udyamNumber: /\budyam\b|\bmsme\b/, cin: /\bcin\b|corporate identi/, pan: /\bpan\b/ };

// [profile key, wanted, strength, unwanted]
const RULES = [
  ['legalName', /\b(legal|registered|official)\b.{0,20}\bname\b|name of (the |your )?(legal |registered )?(business|company|enterprise|organi[sz]ation|entity)/, 1, /alternative|trading|trade name|\bdba\b|brand|display|page name|portfolio|address/],
  ['legalName', /^(your )?(business|company|organi[sz]ation|enterprise|entity) name\b/, 0.95, /alternative|trading|\bdba\b|brand|display|portfolio/],
  ['tradingName', /\b(alternative|alternate|trading|trade|other|operating|known)\b.{0,16}\bnames?\b|doing business as|\bdba\b|brand name/, 1, /legal|registered/],
  ['registrationId', /registration (number|no\b|id)|\btax (id|identification|number)|company (registration|number)|corporate identi|licen[cs]e (number|no\b)|\b(gstin|gst number|vat number|ein|udyam|cin)\b|\bpan\b(?! ?code)/, 1, /phone|date/],
  ['addressLine2', /address (line )?2|line 2|apartment|suite\b|floor\b|landmark|address \(cont/, 1, /e-?mail|web/],
  ['addressLine1', /address (line )?1|line 1|street( address)?\b|(business|registered|company|postal|mailing|legal) address|^address\b/, 0.95, /e-?mail|web|site|\burl\b|\bip\b|line 2|address 2/],
  ['city', /\b(city|town|village)\b/, 0.95, /electricity|capacity/],
  ['district', /\bdistrict\b/, 0.95, null],
  ['state', /\b(state|province|union territory)\b/, 0.95, /united states|statement|estate/],
  ['state', /\bregion\b/, 0.7, null],
  ['pincode', /\b(pin ?code|postal ?code|post ?code|zip( ?code)?|postcode)\b/, 1, null],
  ['phoneCode', /country (calling )?code|dial(l?ing)? code|phone code|^\+?code$/, 1, null],
  ['country', /\bcountry\b/, 0.95, /code/],
  ['phone', /\b(phone|telephone|mobile|whatsapp) ?(number|no\b)?|contact number/, 0.95, /country code|message me|e-?mail/],
  ['email', /\be-?mail\b/, 0.95, null],
  ['website', /\b(website|web ?site|web address|\burl\b|domain)\b/, 0.95, /e-?mail/],
  ['entityType', /\b(business|organi[sz]ation|entity|company|legal|ownership) (type|structure|form)\b|type of (business|organi[sz]ation|entity|company)|constitution of/, 1, null],
  ['category', /\b(category|industry|vertical|nature of business|business activity)\b/, 0.95, null],
  ['incorporationDate', /date of (incorporation|registration|establishment|formation)|(incorporation|registration|formation|established|founded) (date|on)|date (founded|established|registered)/, 1, null],
];
const AUTOCOMPLETE = { organization: 'legalName', 'street-address': 'addressLine1', 'address-line1': 'addressLine1', 'address-line2': 'addressLine2', 'address-level2': 'city',
  'address-level1': 'state', 'postal-code': 'pincode', country: 'country', 'country-name': 'country', tel: 'phone', 'tel-national': 'phone', 'tel-country-code': 'phoneCode', email: 'email', url: 'website' };
const TRUST = { 'aria-labelledby': 1, 'aria-label': 1, label: 1, legend: 0.95, placeholder: 0.85, nearby: 0.8, title: 0.8, name: 0.7 };
const SOURCE_TEXT = { 'aria-labelledby': 'its label', 'aria-label': 'its label', label: 'its label', legend: 'its group heading', placeholder: 'its placeholder', nearby: 'the text beside it', title: 'its tooltip',
  name: 'its field name', autocomplete: 'its field type', type: 'its field type' };
export const MATCHABLE = { ...FIELD_LABEL, registrationId: 'Registration number for Meta', country: 'Country', phoneCode: 'Phone country code' };

/** Scores every profile key against one field. Returns [{ key, score, source, text }] best first. */
export function scoreField(field) {
  const best = new Map();
  const put = (key, score, source, text) => { if (score > (best.get(key)?.score ?? 0)) best.set(key, { key, score, source, text }); };
  const ac = String(field.autocomplete || '').toLowerCase().split(/\s+/).pop();
  if (AUTOCOMPLETE[ac]) put(AUTOCOMPLETE[ac], 0.9, 'autocomplete', ac);
  for (const { source, text } of field.labels || []) {
    const t = norm(text).replace(/[_-]+/g, (m) => (source === 'name' ? ' ' : m));
    if (!t || t.length > 160) continue;
    for (const [key, re, strength, not] of RULES) if (re.test(t) && !(not && not.test(t))) put(key, strength * (TRUST[source] ?? 0.7), source, text);
  }
  if (field.type === 'email') put('email', 0.8, 'type', 'email');
  if (field.type === 'url') put('website', 0.8, 'type', 'url');
  if (field.type === 'tel' && ![...best.keys()].some((k) => k !== 'phone')) put('phone', 0.75, 'type', 'tel');
  return [...best.values()].sort((a, b) => b.score - a.score);
}

const ENTITY_CHOICES = {
  sole_proprietorship: ['Sole proprietorship', 'Sole proprietor', 'Proprietorship', 'Individual / Sole proprietorship'],
  partnership: ['Partnership', 'Partnership firm', 'General partnership'],
  llp: ['Limited liability partnership', 'LLP', 'Limited liability partnership (LLP)'],
  private_limited: ['Private company', 'Private limited company', 'Private limited', 'Limited liability company'],
  opc: ['One person company', 'Private company', 'Private limited company'],
  public_limited: ['Public limited company', 'Public company', 'Public limited'],
  trust_society: ['Institution', 'Trust', 'Society', 'Non-profit', 'Nonprofit', 'Non-profit organisation', 'Non-profit organization'],
  government: ['Institution', 'Government', 'Government body'],
  huf: ['Hindu undivided family', 'HUF'],
};

/** Writes an ISO date the way a text field asks for it, or null when the order is not stated. */
export function formatDate(iso, hint) {
  const [y, m, d] = iso.split('-');
  const f = norm(hint).match(/(dd|mm|yyyy|d|m|yy)([\s/.-]+)(dd|mm|yyyy|d|m)([\s/.-]+)(yyyy|dd|yy|d)/);
  if (!f) return null;
  const v = { d, dd: d, m, mm: m, yyyy: y, yy: y.slice(2) };
  return `${v[f[1]]}${f[2]}${v[f[3]]}${f[4]}${v[f[5]]}`;
}

/** The value(s) a profile offers for one key: { text, candidates } or { missing } or { choose }. */
function valueFor(key, profile, field, all) {
  const one = (text) => ({ text, candidates: [text] });
  switch (key) {
    case 'registrationId': {
      const labels = norm(field.label);
      const named = Object.keys(ID_WORDS).filter((k) => ID_WORDS[k].test(labels));
      if (named.length === 1 && !/tax id|registration number/.test(labels.replace(ID_WORDS[named[0]], '')) ) return profile[named[0]] ? { ...one(profile[named[0]]), via: named[0] } : { missing: named[0] };
      const id = metaRegistrationId(profile);
      if (id.key) return { ...one(id.value), via: id.key };
      return id.choices.length ? { choose: 'Choose which registration number to give Meta in your business profile.' } : { missing: 'registrationNumber' };
    }
    case 'country': return { text: 'India', candidates: ['India', 'IN', 'IND', 'India (IN)'] };
    case 'phoneCode': return { text: '+91', candidates: ['+91', '91', 'India (+91)', 'IN +91', 'India +91', '+91 India', 'IN'] };
    case 'state': { const c = stateCode(profile.state); return c ? { text: profile.state, candidates: stateAliases(c) } : { missing: 'state' }; }
    // The user's instruction: Meta's business type is always Sole proprietorship.
    case 'entityType': return { text: ENTITY_TYPES.sole_proprietorship, candidates: ENTITY_CHOICES.sole_proprietorship };
    case 'phone': {
      const p = checkPhone(profile.phone);
      if (!p.ok) return { missing: 'phone' };
      const split = all.some((f) => f !== field && scoreField(f)[0]?.key === 'phoneCode');
      return { text: split ? p.national : p.value, candidates: [p.value] };
    }
    case 'website': {
      const w = checkWebsite(profile.website);
      if (!w.ok) return { missing: 'website' };
      return one(/\bdomain\b/.test(norm(field.label)) && !/\burl\b|website/.test(norm(field.label)) ? w.host : w.value);
    }
    case 'addressLine1': {
      if (!profile.addressLine1) return { missing: 'addressLine1' };
      const hasLine2 = all.some((f) => f !== field && scoreField(f)[0]?.key === 'addressLine2');
      return one(!hasLine2 && profile.addressLine2 ? `${profile.addressLine1}, ${profile.addressLine2}` : profile.addressLine1);
    }
    case 'incorporationDate': {
      if (!profile.incorporationDate) return { missing: key };
      if (field.type === 'date') return one(profile.incorporationDate);
      const text = formatDate(profile.incorporationDate, [field.placeholder, field.label, field.hint].join(' '));
      return text ? { ...one(text), iso: profile.incorporationDate } : { manual: 'The date format this field expects is not stated.' };
    }
    default: return profile[key] ? one(profile[key]) : { missing: key };
  }
}

export const optionMatch = (options, candidates) => {
  const want = candidates.map(norm);
  const flat = (s) => norm(s).replace(/&/g, 'and').replace(/\([^)]*\)/g, '').replace(/[^a-z0-9+]/g, '');
  return options.find((o) => want.includes(norm(o.label)) || want.includes(norm(o.value)))
    || options.find((o) => want.some((w) => w.length > 2 && flat(w) === flat(o.label)))
    || only(options.filter((o) => want.some((w) => w.length > 4 && norm(o.label).startsWith(`${w} `)))) || null;   // "Partnership  Two or more owners"
};
const only = (xs) => (xs.length === 1 ? xs[0] : null);
const sameValue = (key, current, wanted, candidates) => {
  if (norm(current) === norm(wanted) || candidates.some((c) => norm(c) === norm(current))) return true;
  if (key === 'phone' || key === 'website' || key === 'pincode' || key === 'state') return canonical(key, current) === canonical(key, wanted);
  if (key === 'incorporationDate') return compareValues(key, current, wanted) === 'same';
  return false;
};

const CHOICE_KINDS = new Set(['select', 'combobox', 'radio']);
const FILL_AT = 0.6;

/**
 * Decides what to do with each field on a page.
 * custom:    { [fieldKey]: profileKey | 'ignore' } remembered matches
 * decisions: { [fieldKey]: 'use-profile' | 'keep' | 'skip' } choices for this run
 * Result status: fill | ok | kept | conflict | missing | manual | optional | forbidden
 */
export function matchFields(fields, profile, { custom = {}, decisions = {} } = {}) {
  const seen = new Map();
  return fields.map((field) => {
    const n = (seen.get(fieldKey(field)) || 0) + 1; seen.set(fieldKey(field), n);
    const id = n > 1 ? `${fieldKey(field)}#${n}` : fieldKey(field);   // two fields can share a label
    const current = field.kind === 'checkbox' ? (field.checked ? 'Ticked' : '') : field.value || '';
    const base = { ref: field.ref, id, label: field.label || '(unlabelled field)', kind: field.kind, current, required: !!field.required, optional: !!field.optional, decision: decisions[id] || null };
    const is = (status, reason, extra) => ({ ...base, status, reason, ...extra });
    const text = norm([field.label, field.placeholder, ...(field.labels || []).filter((l) => l.source !== 'name').map((l) => l.text)].join(' | '));

    for (const [re, why] of FORBIDDEN) if (re.test(text) || field.type === 'password') return is('forbidden', field.type === 'password' ? 'Passwords are never filled.' : why);

    if (field.kind === 'checkbox') {
      if (CONSENT.test(text)) return field.checked ? is('kept', 'You ticked this declaration.') : is('manual', 'Read this declaration and tick it yourself.', { consent: true });
      const none = text.match(/(don'?t|do not|doesn'?t|no|without)\b.{0,30}\b(website|web site|alternative|trading|trade|registration)/);
      if (none) {
        const key = /web/.test(none[2]) ? 'website' : none[2] === 'registration' ? null : 'tradingName';
        if (key) {
          const want = !profile[key];
          return want === !!field.checked ? is('ok', `Matches your profile (${FIELD_LABEL[key].toLowerCase()} ${want ? 'is empty' : 'is set'}).`, { key })
            : is('fill', `${FIELD_LABEL[key]} is ${want ? 'empty' : 'set'} in your profile.`, { key, value: want ? 'Ticked' : 'Not ticked', op: { type: 'check', checked: want } });
        }
      }
      return field.checked || field.optional || decisions[id] ? is('kept', 'Left as it is.') : is('manual', 'Decide whether this applies to your business.');
    }

    if (custom[id] === 'ignore') return is('optional', 'You chose to ignore this field.');
    let key = custom[id]; let confidence = 1; let source = 'your saved match';
    if (!key) {
      if (PERSONAL.test(text) && !/business|company/.test(norm(field.label))) return current || decisions[id] ? is('kept', 'Filled in by you.') : is(field.optional ? 'optional' : 'manual', 'This asks about a person, not the business.');
      const [a, b] = scoreField(field);
      if (!a || a.score < FILL_AT) {
        if (current) return is('kept', 'Already has a value. Not compared with your profile.');
        if (field.optional || decisions[id]) return is('optional', 'Optional, and not in your profile.');
        return is('manual', field.kind === 'radio' ? 'Choose the right option yourself.' : 'This field does not match anything in your profile.');
      }
      if (b && a.score - b.score < 0.04 && !current) return is('manual', `Could be ${MATCHABLE[a.key]} or ${MATCHABLE[b.key]}. Choose the match below.`, { confidence: a.score });
      key = a.key; confidence = a.score; source = a.source;
    }

    const v = valueFor(key, profile, field, fields);
    const label = MATCHABLE[v.via || key];
    const info = { key: v.via || key, keyLabel: label, confidence: Math.round(confidence * 100) / 100, source };
    if (v.choose || v.manual) return current ? is('kept', v.choose || v.manual, info) : is('manual', v.choose || v.manual, info);
    if (v.missing) {
      if (current) return is('kept', `${label} is not in your profile, so this was not compared.`, info);
      return field.optional || decisions[id] ? is('optional', `${label} is not in your profile.`, info) : is('missing', `${MATCHABLE[v.missing] || label} is missing from your profile.`, info);
    }
    info.value = v.text;
    if (current && sameValue(key, current, v.text, v.candidates)) return is('ok', 'Matches your profile.', info);

    let op;
    if (field.kind === 'radio') {
      const o = optionMatch(field.options || [], v.candidates);
      if (!o) return current ? is('kept', 'Chosen by you.', info) : is('manual', `No option matches "${v.text}". Choose one yourself.`, info);
      op = { type: 'radio', option: o.ref, text: o.label };
    } else if (field.kind === 'select') {
      const o = optionMatch(field.options || [], v.candidates);
      if (!o) return current ? is('conflict', `The list has no option for "${v.text}".`, { ...info, value: '' }) : is('manual', `The list has no option for "${v.text}". Choose one yourself.`, info);
      if (current && norm(o.label) === norm(current)) return is('ok', 'Matches your profile.', info);
      op = { type: 'select', value: o.value, text: o.label };
    } else if (field.kind === 'combobox') op = { type: 'combobox', candidates: v.candidates, typeable: !!field.typeable };
    else op = { type: field.type === 'date' ? 'date' : 'text', value: v.text };

    if (field.disabled) return is(current ? 'conflict' : 'manual', 'Meta has locked this field.', { ...info, value: '' });
    // A preselected calling code is only the page's default while the phone number beside it is empty.
    const codeDefault = key === 'phoneCode' && CHOICE_KINDS.has(field.kind) && fields.some((f) => f !== field && !f.value && scoreField(f)[0]?.key === 'phone');
    if (current && !codeDefault && !(CHOICE_KINDS.has(field.kind) && /^(select|choose|please|--|-$)/.test(norm(current)))) {
      if (decisions[id] === 'keep') return is('kept', 'You chose to keep the value on the page.', info);
      if (decisions[id] !== 'use-profile') return is('conflict', 'The value on the page is different from your profile.', { ...info, op });
    }
    return is('fill', `Matched by ${SOURCE_TEXT[source] || source}.`, { ...info, op });
  });
}

export const NEEDS_YOU = new Set(['conflict', 'missing', 'manual']);
