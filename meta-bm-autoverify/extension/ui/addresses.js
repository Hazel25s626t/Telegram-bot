import { busy, button, copy, download, field, h, issueList, put, select, toast } from './dom.js';
import { exportAddresses, formatAddress, loadAddressBook, syntheticKey } from '../address-generator.js';
import { rememberSynthetic } from '../business-manager.js';

let last = [];                       // kept while the window is open, never written to a profile
export async function addresses() {
  const book = await loadAddressBook();
  const any = (l) => [['', l]];
  const state = select([...any('Any state'), ...book.states.map((s) => [s.name, s.name])], ''); const district = select(any('Any district'), ''); const city = select(any('Any city'), '');
  const count = h('input', { type: 'number', min: 1, max: 500, value: 5 }); const out = h('div', { class: 'section', 'aria-live': 'polite' });
  const fill = (el, first, xs) => put(el, [...any(first), ...xs.map((x) => [x.name, x.name])].map(([v, l]) => h('option', { value: v }, l)));
  state.addEventListener('change', () => { fill(district, 'Any district', book.state(state.value)?.districts || []); fill(city, 'Any city', []); });
  district.addEventListener('change', () => fill(city, 'Any city', book.district(state.value, district.value)?.cities || []));

  const draw = () => put(out, (last.length ? [h('div', { class: 'row between' }, h('h2', {}, `${last.length} test ${last.length === 1 ? 'address' : 'addresses'}`), h('div', { class: 'row' },
    busy('Copy all', () => copy(exportAddresses(last, 'text'), 'Copied with the test data notice'), 'small'), ...['json', 'csv'].map((f) => button(`Export ${f.toUpperCase()}`, () => download(`test-addresses.${f}`, exportAddresses(last, f), f === 'json' ? 'application/json' : 'text/csv'), 'small')))),
  h('div', {}, last.slice(0, 100).map((a) => h('div', { class: 'addr' }, h('div', {}, h('div', {}, formatAddress(a)), h('div', { class: 'hint' }, book.check(a).issues.length ? 'Does not agree with the PIN directory' : `State, district and PIN ${a.pincode} agree`)), busy('Copy', () => copy(formatAddress(a), 'Test address copied'), 'small')))),
  last.length > 100 ? h('p', { class: 'hint' }, 'Showing the first 100. Export to get them all.') : null].filter(Boolean) : []));
  const generate = busy('Generate addresses', async () => {
    const r = book.generate({ count: Number(count.value) || 1, state: state.value, district: district.value, city: city.value });
    await rememberSynthetic(r.addresses.map(syntheticKey));       // so they can be refused in a business profile later
    last = r.addresses; draw();
  }, 'primary');
  draw();

  const pin = h('input', { inputmode: 'numeric', maxlength: 7 }); const cState = select([['', 'Not given'], ...book.states.map((s) => [s.name, s.name])], ''); const cCity = h('input', { type: 'text' }); const result = h('div', { 'aria-live': 'polite' });
  const checkIt = busy('Check', async () => {
    const r = book.check({ pincode: pin.value, state: cState.value, city: cCity.value.trim() });
    if (!pin.value.trim()) { toast('Enter a PIN code first'); return; }
    const by = new Map(); for (const p of r.places) { const k = `${p.district}, ${p.state}`; by.set(k, [...(by.get(k) || []), p.city]); }
    put(result, h('div', { class: 'section' }, r.issues.length ? issueList(r.issues) : h('p', {}, h('span', { class: 'tag good' }, 'Agrees'), ' These details fit together.'), ...[...by].map(([k, cs]) => h('p', {}, `${k}: ${[...new Set(cs)].slice(0, 8).join(', ')}`))));
  });
  const onEnter = (b) => (e) => { e.preventDefault(); b.click(); };
  const c = book.meta.counts;
  return { el: h('div', { class: 'page' }, h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Address Generator'), h('p', { class: 'muted' }, 'Invented Indian addresses for testing your own forms. Works offline.'))),
    h('div', { class: 'test-data' }, h('div', {}, h('h2', {}, 'Test data only'), h('p', {}, 'The building and street are made up, and only the city, district, state and PIN are real. Business profiles refuse these addresses, so they cannot reach a verification form.')),
      h('form', { class: 'section', onsubmit: (e) => onEnter(generate)(e) }, h('div', { class: 'fields' }, field('State or union territory', state), field('District', district), field('City', city), field('How many', count)), h('div', { class: 'row' }, generate)), out),
    h('form', { class: 'section rule', onsubmit: (e) => onEnter(checkIt)(e) }, h('h2', {}, 'Check a real address'), h('p', { class: 'muted' }, 'See whether a PIN code belongs to the state and city you have.'), h('div', { class: 'fields three' }, field('PIN code', pin), field('State', cState), field('City', cCity)), h('div', { class: 'row' }, checkIt), result),
    h('p', { class: 'hint' }, `Bundled data: ${c.states ?? book.states.length} states and union territories, ${c.districts} districts, ${c.cities} cities and ${c.pins ?? c.pincodes ?? book.byPin.size} PIN codes. City names are derived from post office data and are not official.`)) };
}
