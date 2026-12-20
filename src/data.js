// Data layer. Two back ends with the same shape:
//   * Supabase (when VITE_SUPABASE_URL and a key are set): shared, live data across phones.
//   * Local (no config): saves in this browser only. Handy for trying the app out.
import {createClient} from '@supabase/supabase-js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configured = !!(URL && KEY);
const sb = configured ? createClient(URL, KEY, {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}}) : null;

const toMaps = ({bets = [], races = [], paid = [], racecard = []}) => ({
  racecard: new Map(racecard.map(r => [r.id, r])),
  bets: new Map(bets.map(b => [b.id, {...b, stake: +b.stake}])),
  races: new Map(races.map(r => [r.id, r])),
  paid: new Map(paid.map(p => [p.key, {...p, net: +p.net}]))
});

const fail = (error, what) => { if (error) { const e = new Error(error.message || what); e.code = error.code; throw e; } };

/* ---------------- Supabase ---------------- */
const remote = {
  async session() { const {data} = await sb.auth.getSession(); return data.session; },
  onAuth(cb) { sb.auth.onAuthStateChange((_e, s) => cb(s)); },
  async sendCode(email) {
    const {error} = await sb.auth.signInWithOtp({email, options: {shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname}});
    fail(error, 'Could not send the email');
  },
  async verifyCode(email, token) {
    const {data, error} = await sb.auth.verifyOtp({email, token, type: 'email'});
    fail(error, 'That code did not work'); return data.session;
  },
  async signOut() { await sb.auth.signOut(); },
  async isAdmin() { const {data, error} = await sb.rpc('is_admin'); fail(error, 'Could not check access'); return !!data; },

  async loadAll() {
    const [b, r, p, c] = await Promise.all([sb.from('bets').select('*'), sb.from('races').select('*'), sb.from('paid').select('*'), sb.from('racecard').select('*').limit(5000)]);
    fail(b.error || r.error || p.error || c.error, 'Could not load');
    return toMaps({bets: b.data, races: r.data, paid: p.data, racecard: c.data});
  },
  async viewerLoad(pin) {
    const {data, error} = await sb.rpc('viewer_snapshot', {p_pin: pin});
    fail(error, 'Could not load');
    if (!data.ok) { const e = new Error(data.error); e.code = data.error; throw e; }
    return toMaps(data);
  },

  async saveBet(b) { const {updated_at, ...row} = b; fail((await sb.from('bets').upsert(row)).error, 'Could not save'); },
  async delBet(id) { fail((await sb.from('bets').delete().eq('id', id)).error, 'Could not delete'); },
  async saveRace(r) {
    const {id, time, course, runners, handicap, places, sp, nr, terms, settled} = r;
    fail((await sb.from('races').upsert({id, time, course, runners: String(runners ?? ''), handicap: !!handicap, places, sp, nr, terms, settled})).error, 'Could not save');
  },
  async setPaid(p) { fail((await sb.from('paid').upsert({key: p.key, name: p.name, net: p.net, at: p.at})).error, 'Could not save'); },
  async unPaid(key) { fail((await sb.from('paid').delete().eq('key', key)).error, 'Could not save'); },

  async replaceRacecard(rows) { const {data, error} = await sb.rpc('replace_racecard', {p_rows: rows}); fail(error, 'Could not save the racecard'); return data; },
  async setPin(pin) { fail((await sb.rpc('set_viewer_pin', {p_pin: pin})).error, 'Could not set the PIN'); },
  async pinIsSet() { const {data, error} = await sb.rpc('viewer_pin_is_set'); fail(error, ''); return !!data; },

  // "Something changed" pings from the database. Returns a function that reports whether the channel is live.
  listen(onPing) {
    let live = false;
    sb.channel('each-way').on('broadcast', {event: 'changed'}, () => onPing())
      .subscribe(status => { live = status === 'SUBSCRIBED'; if (live) onPing(); });
    return () => live;
  }
};

/* ---------------- Local (this browser only) ---------------- */
const LS = 'each-way-local-v1';
const readLS = () => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } };
const writeLS = fn => { const d = readLS(); d.bets ||= {}; d.races ||= {}; d.paid ||= {}; d.racecard ||= []; fn(d); localStorage.setItem(LS, JSON.stringify(d)); };
const local = {
  async loadAll() { const d = readLS(); return toMaps({bets: Object.values(d.bets || {}), races: Object.values(d.races || {}), paid: Object.values(d.paid || {}), racecard: d.racecard || []}); },
  async replaceRacecard(rows) { writeLS(d => { d.racecard = rows; }); return rows.length; },
  async saveBet(b) { writeLS(d => { d.bets[b.id] = b; }); },
  async delBet(id) { writeLS(d => { delete d.bets[id]; }); },
  async saveRace(r) { writeLS(d => { d.races[r.id] = r; }); },
  async setPaid(p) { writeLS(d => { d.paid[p.key] = p; }); },
  async unPaid(key) { writeLS(d => { delete d.paid[key]; }); },
  async replaceAll(maps) { const card = readLS().racecard || []; localStorage.setItem(LS, JSON.stringify({bets: Object.fromEntries(maps.bets), races: Object.fromEntries(maps.races), paid: Object.fromEntries(maps.paid), racecard: maps.racecard ? [...maps.racecard.values()] : card})); },
  listen() { return () => false; }
};

export const api = configured ? remote : local;
