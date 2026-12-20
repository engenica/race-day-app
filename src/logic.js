// Pure betting logic: no DOM, no database. Shared by the app and the tests.

export const r2 = n => Math.round(n * 100) / 100;

export const eur = n => (n < 0 ? '−' : '') + '€' + Math.abs(n).toLocaleString('en-IE', {
  minimumFractionDigits: Math.abs(n) % 1 ? 2 : 0, maximumFractionDigits: 2
});

// "1.40", "1:40", "13 40" -> "13:40". Racing is in the afternoon, so hours under 10 get +12.
export function normTime(t) {
  const m = String(t ?? '').match(/(\d{1,2})\s*[:.\-h]?\s*(\d{2})/);
  if (!m) return String(t ?? '').trim();
  let h = +m[1]; if (h < 10) h += 12;
  return String(h).padStart(2, '0') + ':' + m[2];
}

export const normCourse = c => String(c ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/\b\w/g, x => x.toUpperCase());

export const raceId = (t, c) => 'r-' + normTime(t).replace(/\D/g, '') + '-' +
  (normCourse(c).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x');

// Odds as a fraction-to-one number: "8/1" -> 8, "11/2" -> 5.5, "evens" -> 1, "6.0" (decimal) -> 5. "SP"/blank -> null.
export function frac(s) {
  s = String(s ?? '').trim().toLowerCase();
  if (!s || s === 'sp') return null;
  if (/^ev(s|ens|en)?$/.test(s)) return 1;
  let m = s.match(/^(\d+(?:\.\d+)?)\s*[\/\-]\s*(\d+(?:\.\d+)?)$/);
  if (m && +m[2] > 0) return +m[1] / +m[2];
  m = s.match(/^\d+(\.\d+)?$/);
  if (m) { const d = +s; return s.includes('.') && d > 1 ? d - 1 : d; }
  return null;
}

// Each-way place terms (standard UK & Irish).
export const OVR = {w: {places: 1, f: 0}, '2-4': {places: 2, f: 1/4}, '3-5': {places: 3, f: 1/5}, '3-4': {places: 3, f: 1/4}, '4-4': {places: 4, f: 1/4}};
export function terms(r) {
  if (r && r.terms && OVR[r.terms]) return {...OVR[r.terms], how: 'set by hand'};
  const n = +(r && r.runners) || 0, h = !!(r && r.handicap);
  if (!n) return {places: 3, f: 1/5, how: 'runners not entered, using 3 places at 1/5'};
  if (n < 5) return {places: 1, f: 0, how: n + ' runners'};
  if (n < 8) return {places: 2, f: 1/4, how: n + ' runners'};
  if (h && n >= 16) return {places: 4, f: 1/4, how: n + ' runners, handicap'};
  if (h && n >= 12) return {places: 3, f: 1/4, how: n + ' runners, handicap'};
  return {places: 3, f: 1/5, how: n + ' runners' + (h ? ', handicap' : '')};
}
export const termsText = t => t.places <= 1 ? 'Win only: each-way place halves are refunded' : t.places + ' places at 1/' + Math.round(1 / t.f) + ' odds';

// Settle one bet against the races map (id -> race result).
export function settle(b, races) {
  const s = +b.stake || 0, cost = b.type === 'ew' ? 2 * s : s;
  const r = races.get(raceId(b.time, b.course));
  const out = {cost, ret: 0, status: 'open', label: 'Awaiting result'};
  if (!r || !r.settled) return out;
  const h = String(b.horse);
  if ((r.nr || []).map(String).includes(h)) return {cost, ret: cost, status: 'refund', label: 'Non-runner, refunded'};
  const pos = (r.places || []).map(String).indexOf(h) + 1;
  const t = terms(r);
  const ew = b.type === 'ew', winOnly = t.places <= 1;
  const wins = pos === 1, places = ew && !winOnly && pos >= 1 && pos <= t.places, refundPlace = ew && winOnly;
  if (!wins && !places) return refundPlace ? {cost, ret: s, status: 'refund', label: 'Lost, place half refunded'} : {cost, ret: 0, status: 'lost', label: 'Lost'};
  const o = frac(b.odds || (r.sp || {})[h]);
  if (o == null) return {cost, ret: 0, status: 'open', label: 'Needs SP for #' + h};
  const ret = r2((wins ? s * (1 + o) : 0) + (places ? s * (1 + o * t.f) : 0) + (refundPlace ? s : 0));
  return {cost, ret, status: pos === 1 ? 'won' : 'placed', label: pos === 1 ? 'Won' : 'Placed ' + ['', '1st', '2nd', '3rd', '4th'][pos]};
}

export function raceList(bets, races) {
  const m = new Map();
  for (const b of bets) {
    const id = raceId(b.time, b.course);
    if (!m.has(id)) m.set(id, {id, time: normTime(b.time), course: normCourse(b.course), bets: []});
    m.get(id).bets.push(b);
  }
  for (const r of races.values()) if (!m.has(r.id)) m.set(r.id, {id: r.id, time: r.time, course: r.course, bets: []});
  return [...m.values()].sort((a, b) => (a.time + a.course).localeCompare(b.time + b.course));
}

export const personKey = name => String(name || '?').trim().toLowerCase();

// Per-person totals. net > 0: bank pays them; net < 0: they pay the bank. Only settled bets count towards net.
export function people(bets, races, paid) {
  const m = new Map();
  for (const b of bets) {
    const k = personKey(b.name);
    if (!m.has(k)) m.set(k, {key: k, name: String(b.name || '?').trim(), bets: [], cost: 0, done: 0, ret: 0, open: 0, riding: 0});
    const p = m.get(k), s = settle(b, races);
    p.bets.push(b); p.cost += s.cost; p.ret += s.ret;
    if (s.status === 'open') { p.open++; p.riding += s.cost; } else p.done += s.cost;
  }
  return [...m.values()].map(p => {
    const net = r2(p.ret - p.done), pd = paid.get(p.key);
    return {...p, net, paid: pd || null, settled: !!pd && r2(+pd.net) === net};
  }).sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));
}

export function validate(d) {
  const miss = [];
  if (!/^\d{2}:\d{2}$/.test(normTime(d.time))) miss.push('race time');
  if (!String(d.course ?? '').trim()) miss.push('course');
  if (!String(d.horse ?? '').replace(/\D/g, '')) miss.push('horse number');
  if (!(+String(d.stake ?? '').replace(/[^\d.]/g, '') > 0)) miss.push('stake');
  if (!String(d.name ?? '').trim()) miss.push('name');
  if (String(d.odds ?? '').trim() && frac(d.odds) == null) miss.push('odds (use 8/1, 11/2 or evens, or leave blank for SP)');
  return miss;
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const cleanBet = (d, id) => ({
  id: id || uid(),
  time: normTime(d.time),
  course: normCourse(d.course),
  horse: +String(d.horse).replace(/\D/g, ''),
  stake: r2(+String(d.stake).replace(/[^\d.]/g, '')),
  type: d.type === 'ew' ? 'ew' : 'win',
  name: String(d.name).trim().replace(/\s+/g, ' '),
  odds: String(d.odds ?? '').trim(),
  at: d.at || Date.now()
});

/* ---------- racecard ---------- */

// Minimal CSV parser: commas or semicolons or tabs, double-quoted fields, "" escapes.
export function parseCsv(text) {
  text = String(text ?? '').replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = [',', ';', '\t'].map(s => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}

const HEAD = {
  time: ['time', 'race time', 'off', 'off time', 'start time'],
  course: ['course', 'racecourse', 'track', 'meeting', 'venue'],
  number: ['number', 'no', 'no.', 'num', 'horse no', 'horse no.', 'horse number', 'cloth', 'saddlecloth', 'saddle cloth'],
  horse: ['horse', 'horse name', 'name', 'runner'],
  race_name: ['race', 'race name', 'title', 'race title']
};

export const RACECARD_TEMPLATE = 'time,course,number,horse,race_name\n13:00,Leopardstown,1,Example Horse,Maiden Hurdle\n13:00,Leopardstown,2,Another Horse,Maiden Hurdle\n';

// Turn CSV text into racecard rows. Returns {rows, errors, races}.
export function parseRacecard(text) {
  const grid = parseCsv(text), errors = [];
  if (!grid.length) return {rows: [], errors: ['The file is empty.'], races: 0};
  const head = grid[0].map(h => h.trim().toLowerCase());
  const col = {};
  for (const [k, names] of Object.entries(HEAD)) col[k] = head.findIndex(h => names.includes(h));
  const missing = ['time', 'course', 'number', 'horse'].filter(k => col[k] < 0);
  if (missing.length) return {rows: [], errors: ['Missing column' + (missing.length > 1 ? 's' : '') + ': ' + missing.join(', ') + '. The first row must be headings: time, course, number, horse.'], races: 0};
  const seen = new Map();
  grid.slice(1).forEach((r, i) => {
    const line = i + 2, get = k => col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '';
    const time = normTime(get('time')), course = normCourse(get('course')), number = +get('number').replace(/\D/g, ''), horse = get('horse').replace(/\s+/g, ' ');
    if (!/^\d{2}:\d{2}$/.test(time)) return errors.push(`Row ${line}: race time "${get('time')}" isn't a time.`);
    if (!course) return errors.push(`Row ${line}: no course.`);
    if (!(number >= 1 && number <= 99)) return errors.push(`Row ${line}: horse number "${get('number')}" isn't 1 to 99.`);
    if (!horse) return errors.push(`Row ${line}: no horse name.`);
    const race_id = raceId(time, course), id = race_id + '-' + number;
    if (seen.has(id)) return errors.push(`Row ${line}: #${number} appears twice in the ${time} ${course}.`);
    seen.set(id, {id, race_id, time, course, race_name: get('race_name').slice(0, 120), number, horse: horse.slice(0, 60)});
  });
  const rows = [...seen.values()];
  return {rows, errors, races: new Set(rows.map(r => r.race_id)).size};
}

// Index the racecard: race id -> {id, time, course, race_name, runners: Map(number -> horse)}
export function cardIndex(racecard) {
  const m = new Map();
  for (const r of racecard.values ? racecard.values() : racecard) {
    if (!m.has(r.race_id)) m.set(r.race_id, {id: r.race_id, time: r.time, course: r.course, race_name: r.race_name || '', runners: new Map()});
    m.get(r.race_id).runners.set(String(r.number), r.horse);
  }
  return m;
}
