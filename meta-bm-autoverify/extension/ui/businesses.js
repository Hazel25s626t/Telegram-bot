// Business Managers: the businesses on the open Meta page, read by a scan. Read only.
import { busy, button, command, copy, download, h, put } from './dom.js';
import { getBms, getSettings } from '../lib/state.js';

const FILTERS = [['all', 'All'], ['Active', 'Active'], ['Restricted', 'Restricted'], ['Verified', 'Verified'], ['Unverified', 'Unverified'], ['Disabled', 'Disabled']];

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
function toCsv(list) {
  const rows = [['Name', 'Business ID', 'Statuses as shown on Meta'], ...list.map((b) => [b.name, b.id, (b.statuses || []).join('; ')])];
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export async function businesses(ctx) {
  let filter = 'all'; let query = '';
  const stats = h('div', { class: 'grid4' });
  const results = h('div', { class: 'bm-list' });
  const hint = h('p', { class: 'hint' });

  async function draw() {
    const { list, readAt } = await getBms(); const { selectedPortfolio: sel } = await getSettings();
    const has = (b, k) => (b.statuses || []).includes(k);
    const count = (k) => list.filter((b) => has(b, k)).length;
    put(stats,
      [['Businesses', list.length], ['Active', count('Active')], ['Verified', count('Verified')], ['Restricted', count('Restricted')]].map(([label, n]) =>
        h('div', { class: 'stat' }, h('div', { class: 'num' }, String(n)), h('div', { class: 'muted' }, label))));
    hint.textContent = readAt
      ? `Last scan: ${new Date(readAt).toLocaleString()}. Statuses are the words Meta shows on each card.`
      : 'Not scanned yet. Open Business settings in a Meta tab, then press Scan BMs.';
    const shown = list.filter((b) => (filter === 'all' || has(b, filter)) && (!query || `${b.name} ${b.id}`.toLowerCase().includes(query.toLowerCase())));
    put(results, shown.length ? shown.map((b) => h('div', { class: 'panel bm' },
      h('div', { class: 'row between' }, h('h2', { class: 'grow' }, b.name), sel?.id === b.id ? h('span', { class: 'tag good' }, 'Selected') : null),
      h('p', { class: 'hint mono' }, `ID ${b.id}`),
      h('div', { class: 'row' }, (b.statuses || []).length ? b.statuses.map((s) => h('span', { class: `tag ${/Restricted|Disabled|Unverified/.test(s) ? 'warn' : /Verified|Active/.test(s) ? 'good' : ''}` }, s)) : h('span', { class: 'hint' }, 'No status shown')),
      h('div', { class: 'row' },
        sel?.id === b.id ? null : busy('Use this', async () => { await command('portfolio:select', { id: b.id, name: b.name }); await draw(); }, 'small'),
        button('Settings', () => command('bms:open', { id: b.id, page: 'settings' }), 'small'),
        button('Info', () => command('bms:open', { id: b.id, page: 'info' }), 'small'),
        button('Account Quality', () => command('bms:open', { id: b.id, page: 'quality' }), 'small'),
        button('Copy ID', () => copy(b.id, 'Business ID copied'), 'small'))))
      : h('div', { class: 'empty' }, h('p', {}, list.length ? 'No business matches this filter or search.' : 'No businesses yet.')));
  }

  const search = h('input', { type: 'search', placeholder: 'Search by business name or ID', 'aria-label': 'Search businesses', oninput: (e) => { query = e.target.value.trim(); draw(); } });
  const filterSel = h('select', { 'aria-label': 'Filter by status', onchange: (e) => { filter = e.target.value; draw(); } },
    FILTERS.map(([v, l]) => h('option', { value: v, selected: v === filter }, l)));

  const box = h('div', { class: 'section' },
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Business Managers'), h('p', { class: 'muted' }, 'Businesses on the Meta page you have open. Scanning reads the page only; no cookies, tokens or network calls.'))),
    h('div', { class: 'row' },
      busy('Scan BMs', async () => { await command('bms:scan'); await draw(); }, 'primary'),
      busy('Copy BM IDs', async () => { const { list } = await getBms(); if (!list.length) throw new Error('Scan first.'); await copy(list.map((b) => b.id).join('\n'), 'Business IDs copied'); }),
      busy('Export BM CSV', async () => { const { list } = await getBms(); if (!list.length) throw new Error('Scan first.'); download('business-managers.csv', toCsv(list), 'text/csv'); })),
    hint, stats,
    h('div', { class: 'row' }, search, filterSel),
    results);
  await draw();
  return { el: h('div', { class: 'page' }, box) };
}
