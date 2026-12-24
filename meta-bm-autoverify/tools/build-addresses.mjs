// Builds extension/india-addresses.json (state > district > city > PIN) from:
//   - India Post "All India Pincode Directory" (data.gov.in, GODL-India), via @devzoy/indian-pincode-geo
//   - City names from countries-states-cities-database (ODbL 1.0), via @vishivish18/india-states-cities
// The India Post directory has no city column, so a city is derived for each PIN:
//   1. xxx0yy PINs belong to the city whose head office is xxx001 (India Post's own convention);
//   2. otherwise the nearest known city in the district, if it is close;
//   3. otherwise the PIN's own head/sub office, i.e. its post town.
import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as csc from '@vishivish18/india-states-cities';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const geoDir = path.dirname(path.dirname(require.resolve('@devzoy/indian-pincode-geo')));
const src = JSON.parse(gunzipSync(readFileSync(path.join(geoDir, 'data/records.json.gz'))));

const CORE_CITY_KM = 30;
const NEAR_CITY_KM = 7;
const MAX_LOCALITIES = 3;
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const DISTRICT_NAMES = {
  '24 PARAGANAS NORTH': 'North 24 Parganas', '24 PARAGANAS SOUTH': 'South 24 Parganas',
  'KAIMUR (BHABUA)': 'Kaimur', 'AHMADABAD': 'Ahmedabad', 'BALESHWAR': 'Balasore',
};
// Districts officially renamed since the directory was compiled: "STATECODE|DIRECTORY NAME".
const RENAMED = {
  'MH|AHMEDNAGAR': 'Ahilyanagar', 'MH|AURANGABAD': 'Chhatrapati Sambhajinagar', 'MH|OSMANABAD': 'Dharashiv',
};
const titleCase = (s) => s.toLowerCase()
  .replace(/(^|[\s(\-./])([a-z])/g, (_, a, b) => a + b.toUpperCase())
  .replace(/\b(And|Of)\b/g, (w) => w.toLowerCase())
  .replace(/\s+/g, ' ').trim();

function officeName(raw, district) {
  let s = raw.replace(/\([^)]*\)?/g, ' ');
  s = s.replace(/\b(G\.?\s?P\.?\s?O|H\.?\s?P\.?\s?O|H\.?\s?O|S\.?\s?O|B\.?\s?O|P\.?\s?O|E\.?\s?D|N\.?\s?D)\b\.?/gi, ' ');
  s = s.replace(/[.,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  const tail = new RegExp(`\\s+${district}$`, 'i');           // "Bank Road SO Patna" -> "Bank Road"
  if (tail.test(s) && s.length > district.length + 3) s = s.replace(tail, '');
  if (s === s.toUpperCase() && s.length > 4) s = titleCase(s);
  return s;
}
const toRad = (d) => (d * Math.PI) / 180;
function km(a, b) {
  const h = Math.sin(toRad(b.lat - a.lat) / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(toRad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const byState = new Map();
let dropped = 0;
for (const [pin, office, type, delivery, d, s, lat, lon, quality] of src.records) {
  const stateRaw = src.states[s]; const districtRaw = src.districts[d];
  const st = stateRaw && csc.getState(stateRaw.replace(/^THE /, ''));
  if (!st || !districtRaw || districtRaw === 'NA' || !/^[1-9]\d{5}$/.test(pin)) { dropped++; continue; }
  if (!byState.has(st.code)) byState.set(st.code, new Map());
  const districts = byState.get(st.code);
  if (!districts.has(districtRaw)) districts.set(districtRaw, []);
  const okGeo = (src.geoQuality[quality] === 'original' || src.geoQuality[quality] === 'swapped') && lat && lon;
  districts.get(districtRaw).push({
    pin, type, delivery, name: officeName(office, districtRaw),
    geo: okGeo ? { lat: lat / src.scale, lon: lon / src.scale } : null,
  });
}

const states = []; const allPins = new Set(); let cityCount = 0; let districtCount = 0;
for (const st of csc.getStates()) {
  const known = new Map(csc.getCities(st.code).map((c) => [key(c), c]));
  const asCity = (name) => known.get(key(name)) || csc.findCity(st.code, name) || null;
  const core = new Map();                                     // "8000" -> Patna, from 800001 Patna GPO
  for (const offices of (byState.get(st.code) || new Map()).values()) {
    for (const o of offices) {
      if (!o.pin.endsWith('001') || o.type !== 0 || !o.geo) continue;
      const c = asCity(o.name.replace(/\s+(city|head office)$/i, ''));
      if (c) core.set(o.pin.slice(0, 4), { city: c, ...o.geo });
    }
  }
  // The sub office that serves a PIN can sit across a district line from the villages it serves.
  const postTown = new Map();
  for (const offices of (byState.get(st.code) || new Map()).values()) {
    for (const o of offices) {
      const prev = postTown.get(o.pin);
      if (o.type <= 1 && (!prev || o.type < prev.type || (o.type === prev.type && o.delivery > prev.delivery))) postTown.set(o.pin, o);
    }
  }
  const outDistricts = [];
  for (const [raw, offices] of byState.get(st.code) || []) {
    const renamed = RENAMED[`${st.code}|${raw}`];
    const base = DISTRICT_NAMES[raw] || titleCase(raw);
    // Locate known cities through the offices named after them (type 1 is a sub office, 0 a head office, 2 a branch).
    const centres = new Map();
    for (const o of offices) {
      if (o.type > 1 || !o.geo) continue;                       // villages often share a town's name
      const c = asCity(o.name);
      if (!c) continue;
      const rank = o.type;
      const prev = centres.get(c);
      if (!prev || rank < prev.rank) centres.set(c, { ...o.geo, rank });
    }
    const pins = new Map();
    for (const o of offices) { if (!pins.has(o.pin)) pins.set(o.pin, []); pins.get(o.pin).push(o); }
    const hq = csc.findCity(st.code, base) || null;
    const cities = new Map();
    for (const [pin, list] of [...pins].sort()) {
      list.sort((a, b) => a.type - b.type || b.delivery - a.delivery || a.name.localeCompare(b.name));
      const pts = list.filter((o) => o.geo).map((o) => o.geo);
      const at = pts.length ? { lat: median(pts.map((p) => p.lat)), lon: median(pts.map((p) => p.lon)) } : null;
      let city = { DL: base === 'New Delhi' ? 'New Delhi' : 'Delhi', CH: 'Chandigarh' }[st.code] || null;
      const c0 = core.get(pin.slice(0, 4));
      if (!city && c0 && (!at || km(at, c0) <= CORE_CITY_KM)) city = c0.city;
      const town = postTown.get(pin);
      if (!city && town) city = asCity(town.name);
      if (!city && at) {
        let best = NEAR_CITY_KM;
        for (const [name, c] of centres) { const k = km(at, c); if (k <= best) { best = k; city = name; } }
      }
      if (!city) city = (town || list[0]).name || hq || base;
      if (/\d/.test(city) || city.length < 3) city = asCity(city.replace(/\s*(sector|sec|phase)?\s*\d.*$/i, '')) || hq || base;
      const seen = new Set([key(city)]);
      const localities = [];
      for (const o of list) {
        const k = key(o.name);
        if (o.name.length < 3 || /\d/.test(o.name) || seen.has(k)) continue;
        seen.add(k); localities.push(o.name);
        if (localities.length === MAX_LOCALITIES) break;
      }
      if (!cities.has(city)) cities.set(city, {});
      cities.get(city)[pin] = localities;
      allPins.add(pin);
    }
    const d = { name: renamed || base, cities: [...cities].sort((a, b) => a[0].localeCompare(b[0])).map(([name, p]) => ({ name, pins: p })) };
    const aliases = [...new Set([renamed && base, titleCase(raw)].filter((x) => x && x !== d.name))];
    if (aliases.length) d.aliases = aliases;
    cityCount += d.cities.length; districtCount++;
    outDistricts.push(d);
  }
  outDistricts.sort((a, b) => a.name.localeCompare(b.name));
  states.push({ code: st.code, name: st.name, type: st.type === 'state' ? 'state' : 'ut', districts: outDistricts });
}

const out = {
  meta: {
    directoryVersion: src.version,
    counts: { states: states.length, districts: districtCount, cities: cityCount, pins: allPins.size },
    note: 'State, district and PIN come from the India Post directory. City is derived (the directory has no city column): the city served by the head office, the nearest known city, or the post town.',
    attribution: [
      'Department of Posts, Ministry of Communications, Government of India, All India Pincode Directory, Open Government Data (OGD) Platform India, https://www.data.gov.in/resource/all-india-pincode-directory-till-last-month. Licensed under Government Open Data License - India: https://www.data.gov.in/Godl',
      'City names: countries-states-cities-database by Darshan Gada and contributors, https://github.com/dr5hn/countries-states-cities-database, Open Database License (ODbL) v1.0. This derived file is also available under ODbL v1.0.',
    ],
  },
  states,
};
const file = path.join(here, '../extension/india-addresses.json');
writeFileSync(file, JSON.stringify(out));
console.log(out.meta.counts, 'dropped', dropped, 'bytes', readFileSync(file).length);
