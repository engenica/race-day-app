import './style.css';
import {api, configured} from './data.js';
import {
  eur, r2, normTime, normCourse, raceId, terms, termsText, settle as settleWith, raceList as raceListOf,
  people as peopleOf, validate, cleanBet, uid, parseRacecard, cardIndex, RACECARD_TEMPLATE
} from './logic.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const PIN_KEY = 'each-way-viewer-pin';

/* ---------- state ---------- */
// role: loading | gate | notadmin | admin | viewer | local
const S = {role: 'loading', bets: new Map(), races: new Map(), paid: new Map(), racecard: new Map(), email: '', pin: '', updated: null, offline: false, pinSet: null, live: () => false};
const gate = {step: 'pin', email: '', msg: '', err: false, busy: false};
let view = 'add', query = '';
const blankForm = keep => ({time: keep?.time || '', course: keep?.course || '', horse: '', stake: '', type: 'win', name: '', odds: ''});
const forms = {add: blankForm(), edit: null};

const isAdmin = () => S.role === 'admin' || S.role === 'local';
const settle = b => settleWith(b, S.races);
const allBets = () => [...S.bets.values()];
const raceList = () => raceListOf(allBets(), S.races);
const people = () => peopleOf(allBets(), S.races, S.paid);
const knownCourses = () => [...new Set(allBets().map(b => normCourse(b.course)).filter(Boolean))].sort();
const knownNames = () => [...new Set(allBets().map(b => String(b.name || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
let cardMemo = {src: null, idx: new Map()};
const card = () => { if (cardMemo.src !== S.racecard) cardMemo = {src: S.racecard, idx: cardIndex(S.racecard)}; return cardMemo.idx; };
const horseName = (time, course, n) => card().get(raceId(time, course))?.runners.get(String(n)) || '';
const cardRaces = () => [...card().values()].sort((a, b) => (a.time + a.course).localeCompare(b.time + b.course));
const hhmm = d => d.toLocaleTimeString('en-IE', {hour: '2-digit', minute: '2-digit', second: '2-digit'});

/* ---------- icons ---------- */
const ICON = {
  add: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>',
  bets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>',
  races: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M5 21V4M5 4h13l-3 4 3 4H5"/></svg>',
  settle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></svg>',
  gear: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>'
};
const tabsFor = () => isAdmin() ? [['add', 'Add bet'], ['bets', 'Bets'], ['races', 'Races'], ['settle', 'Settle']]
  : S.role === 'viewer' ? [['bets', 'Bets'], ['races', 'Races'], ['settle', 'Standings']] : [];

/* ---------- rendering ---------- */
function render() {
  renderHeader();
  const tabs = tabsFor();
  if (tabs.length && !tabs.some(t => t[0] === view)) view = tabs[0][0];
  $('tabs').innerHTML = tabs.map(([k, l]) => `<button data-tab="${k}" ${view === k ? 'aria-current="page"' : ''}>${ICON[k]}${l}</button>`).join('');
  document.querySelector('nav.tabs').hidden = !tabs.length;
  $('banner').innerHTML = S.role === 'local' ? '<div class="banner"><span>Not connected to a database: bets are saved on this device only.</span></div>'
    : S.offline ? '<div class="banner"><span>Can\'t reach the server. Showing the last figures we had.</span><button data-act="refresh">Retry</button></div>' : '';

  // Don't wipe a field the organiser is typing in when a live update lands.
  const a = document.activeElement;
  if (a && a.id && $('main').contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== 'search' && view === 'add') { renderRecent(); return; }
  const focus = a && a.id, sel = a && a.selectionStart != null ? [a.selectionStart, a.selectionEnd] : null;
  $('main').innerHTML = S.role === 'loading' ? '<div class="status"><div class="spin"></div>Opening Each Way…</div>'
    : S.role === 'gate' ? vGate() : S.role === 'notadmin' ? vNotAdmin()
    : ({add: vAdd, bets: vBets, races: vRaces, settle: vSettle}[view])();
  if (focus && $(focus) && $('main').contains($(focus))) { const el = $(focus); el.focus(); if (sel) try { el.setSelectionRange(...sel); } catch {} }
  if (view === 'add') renderRecent();
}

function renderHeader() {
  const inApp = isAdmin() || S.role === 'viewer';
  const bets = allBets(), rl = raceList();
  const right = isAdmin() ? `<button class="hbtn" data-act="settings" aria-label="Settings">${ICON.gear}</button>`
    : S.role === 'viewer' ? `<button class="hbtn" data-act="viewermenu" aria-label="Viewer options">${ICON.gear}</button>` : '';
  const sub = S.role === 'viewer' ? `<span class="livepill ${S.offline ? 'off' : ''}"><i></i>${S.offline ? 'Offline' : 'Live'}${S.updated ? ' · ' + hhmm(S.updated) : ''}</span>`
    : S.role === 'admin' ? '<span class="livepill org">Organiser</span>' : '';
  $('hdr').innerHTML = `<div class="brand"><img class="logo" src="/logo.svg" alt="Each Way logo: a horseshoe in a Celtic key-pattern ring" width="64" height="64">
    <div class="htitle"><h1>Each Way</h1><p>The Stephen's Day race book ${sub}</p></div>${right}</div>
    ${inApp ? `<div class="stats"><div><b>${bets.length}</b><span>bets taken</span></div>
    <div><b>${rl.filter(r => S.races.get(r.id)?.settled).length}${rl.length ? '/' + rl.length : ''}</b><span>races settled</span></div>
    <div><b>${eur(r2(bets.reduce((t, b) => t + settle(b).cost, 0)))}</b><span>staked</span></div></div>` : ''}`;
}

/* ---------- gate: PIN for viewers, email sign-in for the organiser ---------- */
function vGate() {
  const msg = gate.msg ? `<p class="${gate.err ? 'err' : 'note'}" role="status">${esc(gate.msg)}</p>` : '';
  if (gate.step === 'pin') return `<section class="view"><h2>Watch the race book</h2>
    <p class="lead">Enter the PIN the organiser gave you to follow the bets, results and standings live.</p>
    <form class="card" data-form="pin"><label>PIN<input id="gPin" class="pin" inputmode="numeric" autocomplete="off" pattern="[0-9]*" maxlength="8" placeholder="••••" aria-describedby="gMsg"></label>
    <div id="gMsg">${msg}</div>
    <button class="btn gold wide" style="margin-top:12px" ${gate.busy ? 'disabled' : ''}>${gate.busy ? 'Checking…' : 'Watch live'}</button></form>
    <button class="link" data-act="gate-email">I'm the organiser: sign in</button></section>`;
  if (gate.step === 'email') return `<section class="view"><h2>Organiser sign in</h2>
    <p class="lead">We'll email you a sign-in link. Only the organiser's email works.</p>
    <form class="card" data-form="email"><label>Email<input id="gEmail" type="email" autocomplete="email" value="${esc(gate.email)}" placeholder="you@example.com" required></label>
    ${msg}<button class="btn gold wide" style="margin-top:12px" ${gate.busy ? 'disabled' : ''}>${gate.busy ? 'Sending…' : 'Email me a sign-in link'}</button></form>
    <button class="link" data-act="gate-pin">Back to PIN</button></section>`;
  return `<section class="view"><h2>Check your email</h2>
    <p class="lead">We sent a sign-in email to <b>${esc(gate.email)}</b>. Open it on this phone and tap the link. If the email also shows a 6-digit code, you can type it below instead (useful if you opened Each Way from a home-screen shortcut).</p>
    <form class="card" data-form="code"><label>6-digit code (only if your email has one)<input id="gCode" class="pin" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="10" placeholder="123456"></label>
    ${msg}<button class="btn gold wide" style="margin-top:12px" ${gate.busy ? 'disabled' : ''}>${gate.busy ? 'Checking…' : 'Sign in with the code'}</button></form>
    <button class="link" data-act="gate-email">Use a different email or send again</button></section>`;
}
function vNotAdmin() {
  return `<section class="view"><h2>Not the organiser's account</h2><p class="lead"><b>${esc(S.email)}</b> is signed in, but it isn't on the organiser list, so it can't open the race book.</p>
    <p class="note">Friends watching along should use the PIN instead.</p><button class="btn wide" data-act="signout">Sign out</button></section>`;
}

/* ---------- add a bet (organiser) ---------- */
function betFields(d, form) {
  const p = form[0], races = cardRaces(), cur = raceId(d.time, d.course);
  return `${races.length ? `<label class="racepick">Race from the racecard<select id="${p}race" data-form="${form}" data-pick="race">
      <option value="">Pick a race…</option>${races.map(r => `<option value="${esc(r.id)}" ${r.id === cur ? 'selected' : ''}>${esc(r.time + ' ' + r.course)}${r.race_name ? ' · ' + esc(r.race_name) : ''} (${r.runners.size})</option>`).join('')}</select></label>` : ''}
    <div class="grid">
      <label>Race time<input id="${p}time" data-form="${form}" data-f="time" value="${esc(d.time)}" placeholder="1340" inputmode="numeric" autocomplete="off"></label>
      <label>Racecourse<input id="${p}course" data-form="${form}" data-f="course" value="${esc(d.course)}" list="dlc" placeholder="Leopardstown" autocomplete="off"></label>
      <label>Horse no.<input id="${p}horse" data-form="${form}" data-f="horse" value="${esc(d.horse)}" inputmode="numeric" placeholder="7" autocomplete="off"></label>
      <label>Stake (€)<input id="${p}stake" data-form="${form}" data-f="stake" value="${esc(d.stake)}" inputmode="decimal" placeholder="20" autocomplete="off"></label>
      <div class="lbl" role="group" aria-labelledby="${p}typel"><span id="${p}typel">Bet</span><div class="seg"><button type="button" data-act="type" data-form="${form}" data-v="win" aria-pressed="${d.type !== 'ew'}">Win</button><button type="button" data-act="type" data-form="${form}" data-v="ew" aria-pressed="${d.type === 'ew'}">Each way</button></div></div>
      <label>Punter's name<input id="${p}name" data-form="${form}" data-f="name" value="${esc(d.name)}" list="dln" placeholder="Mary" autocomplete="off"></label>
      <label style="grid-column:1/-1">Odds taken (leave blank for SP)<input id="${p}odds" data-form="${form}" data-f="odds" value="${esc(d.odds)}" placeholder="SP, or e.g. 8/1, 11/2, evens" autocomplete="off"></label>
    </div>
    <div id="${p}runners">${runnerChips(d, form)}</div>
    <p class="note" id="${p}cost">${costText(d)}</p>
    <datalist id="dlc">${knownCourses().map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <datalist id="dln">${knownNames().map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
}
function runnerChips(d, form) {
  const r = card().get(raceId(d.time, d.course)), n = String(d.horse || '').replace(/\D/g, '');
  const hint = n ? (horseName(d.time, d.course, n) ? `<p class="hint"><b>#${esc(n)} ${esc(horseName(d.time, d.course, n))}</b></p>` : r ? `<p class="err">#${esc(n)} isn't on the racecard for this race.</p>` : '') : '';
  if (!r) return hint;
  return hint + `<div class="runners" role="group" aria-label="Runners in the ${esc(r.time + ' ' + r.course)}">${[...r.runners].sort((a, b) => a[0] - b[0]).map(([num, name]) =>
    `<button type="button" data-act="pickhorse" data-form="${form}" data-n="${esc(num)}" aria-pressed="${num === n}"><b>${esc(num)}</b> ${esc(name)}</button>`).join('')}</div>`;
}
const updRunners = form => { const el = $(form[0] + 'runners'); if (el && forms[form]) el.innerHTML = runnerChips(forms[form], form); };
const costText = d => d.type === 'ew' ? `Each way: ${eur(+d.stake || 0)} win + ${eur(+d.stake || 0)} place, costs ${eur(2 * (+d.stake || 0))} in total.` : `Win: costs ${eur(+d.stake || 0)}.`;

function vAdd() {
  const recentRaces = [];
  for (const b of allBets().sort((x, y) => (y.at || 0) - (x.at || 0))) {
    const k = normTime(b.time) + ' ' + normCourse(b.course);
    if (!recentRaces.includes(k)) recentRaces.push(k);
    if (recentRaces.length >= 6) break;
  }
  return `<section class="view"><h2>Add a bet</h2><p class="lead">Type it in from the docket slip, then save.</p>
    ${recentRaces.length ? `<div class="quick"><span class="note">Same race as:</span><div class="chips">${recentRaces.map(k => `<button type="button" data-act="pickrace" data-k="${esc(k)}">${esc(k)}</button>`).join('')}</div></div>` : ''}
    <form class="card" data-form="add">${betFields(forms.add, 'add')}
    <div class="row"><button class="btn gold" style="flex:1">Save bet</button><button type="button" class="btn ghost" data-act="clearform">Clear</button></div></form>
    <div id="recent"></div></section>`;
}
function renderRecent() {
  const el = $('recent'); if (!el) return;
  const last = allBets().sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, 5);
  el.innerHTML = last.length ? `<div class="subhead"><h3>Just added</h3><span class="note">tap to fix</span></div><ul class="list">${last.map(b => betRow(b, true)).join('')}</ul>`
    : '<p class="empty">No bets yet. The first one you save shows up here.</p>';
}

/* ---------- bets ---------- */
function betRow(b, withRace) {
  const s = settle(b);
  const inner = `<span class="horse" aria-label="Horse number ${esc(b.horse)}"><small>No.</small>${esc(b.horse)}</span>
    <span class="grow"><b>${esc(b.name)}</b><span>${withRace ? esc(normTime(b.time) + ' ' + normCourse(b.course)) + ' · ' : ''}${horseName(b.time, b.course, b.horse) ? esc(horseName(b.time, b.course, b.horse)) + ' · ' : ''}${eur(+b.stake || 0)} ${b.type === 'ew' ? 'each way' : 'win'} · ${esc(b.odds || 'SP')}</span></span>
    <span class="tag ${s.status}">${esc(s.label)}</span>`;
  return isAdmin() ? `<li><button data-act="editbet" data-id="${esc(b.id)}">${inner}</button></li>` : `<li><div class="rowbox">${inner}</div></li>`;
}
function vBets() {
  const q = query.trim().toLowerCase();
  const rl = raceList().map(r => ({...r, bets: r.bets.filter(b => !q || [b.name, b.course, b.horse, b.time].join(' ').toLowerCase().includes(q)).sort((x, y) => (x.at || 0) - (y.at || 0))})).filter(r => r.bets.length);
  let h = `<section class="view"><h2>All bets</h2><p class="lead">${isAdmin() ? 'Tap a bet to fix or delete it.' : 'Every bet taken so far, race by race.'}</p><input class="search" id="q" type="search" placeholder="Search name, course or horse" value="${esc(query)}" aria-label="Search bets">`;
  if (!rl.length) return h + `<p class="empty">${S.bets.size ? 'No bets match.' : 'No bets yet.'}</p></section>`;
  return h + rl.map(r => `<div class="race"><div class="racehead"><h3>${esc(r.time)} ${esc(r.course)}</h3><span class="note">${r.bets.length} bet${r.bets.length > 1 ? 's' : ''}</span></div><ul class="list">${r.bets.map(b => betRow(b)).join('')}</ul></div>`).join('') + '</section>';
}

/* ---------- races ---------- */
function resultLine(rd) {
  if (!rd?.settled) return '';
  const pl = (rd.places || []).filter(Boolean).map((h, i) => `${['1st', '2nd', '3rd', '4th'][i]} #${esc(h)}${horseName(rd.time, rd.course, h) ? ' ' + esc(horseName(rd.time, rd.course, h)) : ''}${(rd.sp || {})[h] ? ' (' + esc(rd.sp[h]) + ')' : ''}`);
  return pl.join(' · ') + ((rd.nr || []).length ? ' · NR ' + rd.nr.map(x => '#' + esc(x)).join(', ') : '');
}
function vRaces() {
  const rl = raceList();
  let h = `<section class="view"><h2>Races</h2><p class="lead">${isAdmin() ? 'After each race, tap it and enter the result. Every bet on it settles at once.' : 'Results as the organiser enters them.'}</p>`;
  if (!rl.length) return h + '<p class="empty">Races appear here as bets come in.</p></section>';
  return h + '<ul class="list">' + rl.map(r => {
    const rd = S.races.get(r.id), pays = r2(r.bets.reduce((t, b) => t + settle(b).ret, 0)), open = r.bets.filter(b => settle(b).status === 'open').length;
    const inner = `<span class="grow"><b>${esc(r.time)} ${esc(r.course)}</b><span>${r.bets.length} bet${r.bets.length === 1 ? '' : 's'}${rd?.settled ? ' · pays ' + eur(pays) : ''}${rd?.settled && open ? ' · ' + open + ' need SP' : ''}</span>${rd?.settled ? `<span class="result">${resultLine(rd)}</span>` : ''}</span>
      <span class="tag ${rd?.settled ? (open ? 'placed' : 'won') : ''}">${rd?.settled ? (open ? 'Needs SP' : 'Settled') : isAdmin() ? 'Enter result' : 'Awaiting result'}</span>`;
    return isAdmin() ? `<li><button data-act="race" data-id="${esc(r.id)}">${inner}</button></li>` : `<li><div class="rowbox">${inner}</div></li>`;
  }).join('') + '</ul></section>';
}

/* ---------- settle up / standings ---------- */
function vSettle() {
  const admin = isAdmin();
  const ps = people(), staked = r2(ps.reduce((t, p) => t + p.cost, 0)), done = r2(ps.reduce((t, p) => t + p.done, 0)), back = r2(ps.reduce((t, p) => t + p.ret, 0)), open = ps.reduce((t, p) => t + p.open, 0);
  let h = `<section class="view"><h2>${admin ? 'Settle up' : 'Standings'}</h2><p class="lead">${open ? open + ' bet' + (open > 1 ? 's are' : ' is') + ' still waiting on a result. Figures below cover settled races only.' : ps.length ? 'All results are in.' : ''}</p>
    <div class="bank"><div><b>${eur(staked)}</b><span>Bank took</span></div><div><b>${eur(back)}</b><span>Bank pays out</span></div><div><b>${eur(Math.abs(r2(done - back)))}</b><span>Bank ${done - back >= 0 ? 'up' : 'down'} so far</span></div></div>`;
  if (!ps.length) return h + '<p class="empty">No bets yet.</p></section>';
  const openR = raceList().filter(r => r.bets.length).map(r => ({...r, rd: S.races.get(r.id)})).filter(r => !r.rd?.settled || r.bets.some(b => settle(b).status === 'open'));
  if (openR.length) h += `<div class="openraces"><b>${openR.length} race${openR.length > 1 ? 's' : ''} still open: figures aren't final yet</b><div class="chips">${openR.map(r => admin
    ? `<button data-act="race" data-id="${esc(r.id)}" class="${r.rd?.settled ? 'sp' : ''}">${esc(r.time)} ${esc(r.course)}${r.rd?.settled ? ' · needs SP' : ''}</button>`
    : `<span class="chip ${r.rd?.settled ? 'sp' : ''}">${esc(r.time)} ${esc(r.course)}${r.rd?.settled ? ' · needs SP' : ''}</span>`).join('')}</div></div>`;
  else h += '<div class="openraces"><b>Every race is settled: these are the final figures.</b></div>';
  const row = (p, i) => {
    const money = p.net > 0 ? eur(p.net) + '<small>bank pays them</small>' : p.net < 0 ? eur(-p.net) + '<small>pays the bank</small>' : '€0<small>square</small>';
    const was = admin && p.paid && !p.settled ? ` · <b style="display:inline;color:var(--hi)">paid ${eur(Math.abs(+p.paid.net))} earlier, figure has changed</b>` : '';
    const btn = !admin ? (p.settled ? '<span class="tag won">Paid</span>' : '')
      : p.settled ? `<button class="paidbtn on" data-act="unpaid" data-key="${esc(p.key)}" aria-label="Undo: mark ${esc(p.name)} as not paid">✓ Paid</button>`
      : `<button class="paidbtn" data-act="paid" data-key="${esc(p.key)}" aria-label="Mark ${esc(p.name)} as paid"${p.open ? ' title="Still has bets running"' : ''}>Mark paid</button>`;
    return `<li class="split"><button data-act="person" data-key="${esc(p.key)}"><span class="rank">${i + 1}</span><span class="grow"><b>${esc(p.name)}</b><span>${p.bets.length} bet${p.bets.length > 1 ? 's' : ''} · staked ${eur(r2(p.cost))}${p.open ? ' · ' + eur(r2(p.riding)) + ' still running' : ''}${was}</span></span>
    <span class="money ${p.net > 0 ? 'pay' : ''}">${money}</span></button>${btn}</li>`;
  };
  if (!admin) return h + '<ul class="list">' + ps.map(row).join('') + '</ul></section>';
  const owed = ps.filter(p => !p.settled), settled = ps.filter(p => p.settled);
  const rank = new Map(ps.map((p, i) => [p.key, i]));
  h += `<div class="subhead"><h3>Still to settle</h3><span class="note">${owed.length} of ${ps.length}</span></div>`;
  h += owed.length ? '<ul class="list">' + owed.map(p => row(p, rank.get(p.key))).join('') + '</ul>' : '<p class="empty">Everyone is settled up.</p>';
  if (settled.length) h += `<div class="subhead"><h3>Settled</h3><span class="note">${settled.length}</span></div><ul class="list settled">` + settled.map(p => row(p, rank.get(p.key))).join('') + '</ul>';
  return h + `<button class="btn ghost wide" style="margin-top:16px" data-act="copy">Copy the settle-up list</button><p class="note">This assumes nobody has paid their stakes yet. If people paid as they bet, give each person their "back" amount instead: tap a name to see it. Tap "Mark paid" once someone has settled with you; if their figure changes later (another race comes in), they move back up.</p></section>`;
}

/* ---------- sheets (dialogs) ---------- */
let sheetCtx = null, lastFocus = null;
function openSheet(html, ctx) {
  if (!$('layer').firstChild) lastFocus = document.activeElement;
  sheetCtx = ctx || null;
  $('layer').innerHTML = `<div class="overlay" data-act="close"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">${html}</div></div>`;
  const f = $('layer').querySelector('input,select,button'); f && f.focus();
}
function closeSheet() { $('layer').innerHTML = ''; sheetCtx = null; forms.edit = null; lastFocus?.isConnected && lastFocus.focus(); }

function editBet(id) {
  const b = S.bets.get(id); if (!b) return;
  forms.edit ||= {...b, horse: String(b.horse), stake: String(b.stake)};
  openSheet(`<h2 id="sheetTitle">Edit bet</h2><form data-form="edit">${betFields(forms.edit, 'edit')}
    <div class="row"><button class="btn gold" style="flex:1">Save changes</button><button type="button" class="btn ghost" data-act="delbet">Delete</button><button type="button" class="btn ghost" data-act="close">Cancel</button></div></form>`, {kind: 'edit', id});
}
function askDelete(id) {
  const b = S.bets.get(id);
  openSheet(`<h2 id="sheetTitle">Delete this bet?</h2><p>${esc(b.name)}: ${eur(+b.stake)} ${b.type === 'ew' ? 'each way' : 'win'} on #${esc(b.horse)}, ${esc(b.time)} ${esc(b.course)}.</p><div class="row"><button class="btn" data-act="confirmdel">Delete bet</button><button class="btn ghost" data-act="close">Keep it</button></div>`, {kind: 'del', id});
}

function raceSheet(id) {
  const r = raceList().find(x => x.id === id); if (!r) return;
  const rd = S.races.get(id) || {id, time: r.time, course: r.course, runners: card().get(id) ? String(card().get(id).runners.size) : '', handicap: false, places: ['', '', '', ''], sp: {}, nr: [], terms: 'auto'};
  sheetCtx = {kind: 'race', id, r: JSON.parse(JSON.stringify(rd))};
  drawRace();
}
const inputCss = 'min-height:44px;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--bg);width:100%';
function drawRace() {
  const c = sheetCtx, rd = c.r, base = raceList().find(x => x.id === c.id), t = terms(rd);
  const placed = (rd.places || []).slice(0, Math.max(3, t.places));
  while (placed.length < Math.max(3, t.places)) placed.push('');
  c.slots = placed.length;
  const P = ['1st', '2nd', '3rd', '4th'];
  const html = `<h2 id="sheetTitle">${esc(rd.time)} ${esc(rd.course)}</h2><p class="note">${base.bets.length} bet${base.bets.length === 1 ? '' : 's'} on this race</p>
    <div class="grid" style="margin-top:10px"><label>Runners<input id="rRunners" inputmode="numeric" value="${esc(rd.runners)}" placeholder="e.g. 14"></label>
    <label>Place terms<select id="rTerms"><option value="auto">Standard (auto)</option><option value="w">Win only</option><option value="2-4">2 places at 1/4</option><option value="3-5">3 places at 1/5</option><option value="3-4">3 places at 1/4</option><option value="4-4">4 places at 1/4</option></select></label></div>
    <label class="check"><input type="checkbox" id="rHcp" ${rd.handicap ? 'checked' : ''}> It's a handicap</label>
    <div class="terms" id="rTermsTxt"></div>
    <div class="places"><span></span><span class="lbl">Horse no.</span><span class="lbl">SP</span>
    ${placed.map((h, i) => `<span class="pl">${P[i]}</span><input id="rP${i}" aria-label="${P[i]} place horse number" inputmode="numeric" value="${esc(h)}" style="${inputCss}"><input id="rS${i}" aria-label="SP for ${P[i]} place" value="${esc((rd.sp || {})[h] || '')}" placeholder="e.g. 9/2" style="${inputCss}">`).join('')}</div>
    <label>Non-runners (horse numbers, comma separated)<input id="rNr" value="${esc((rd.nr || []).join(', '))}" placeholder="e.g. 5, 9"></label>
    <div class="card" style="margin-top:14px" id="rSum"></div>
    <div class="row"><button class="btn gold" style="flex:1" data-act="saverace">Save result</button>${S.races.get(c.id)?.settled ? '<button class="btn ghost" data-act="unsettle">Clear result</button>' : ''}<button class="btn ghost" data-act="close">Cancel</button></div>`;
  const had = document.activeElement && document.activeElement.id;
  if (!$('layer').firstChild) openSheet(html, sheetCtx); else $('layer').querySelector('.sheet').innerHTML = html;
  $('rTerms').value = rd.terms || 'auto';
  if (had && $(had)) $(had).focus();
  updRace();
}
function updRace() {
  const c = sheetCtx, rd = c.r, base = raceList().find(x => x.id === c.id), t = terms(rd);
  const trial = new Map(S.races); trial.set(c.id, {...rd, settled: true});
  const res = base.bets.map(b => settleWith(b, trial));
  const pays = r2(res.reduce((x, s) => x + s.ret, 0)), winners = res.filter(s => s.ret > 0).length, open = res.filter(s => s.status === 'open').length;
  $('rTermsTxt').innerHTML = esc(termsText(t)) + '<div class="note" style="font-weight:400">' + esc(t.how) + '</div>';
  $('rSum').innerHTML = rd.places && rd.places[0] ? `<b>${winners} bet${winners === 1 ? '' : 's'} paying out · ${eur(pays)} in total</b>` + (open ? `<div class="err">${open} bet${open > 1 ? 's' : ''} on a placed horse need${open > 1 ? '' : 's'} an SP.</div>` : '') : '<span class="note">Enter the placings to see what this race pays.</span>';
}
function readRace() {
  const rd = sheetCtx.r;
  rd.runners = $('rRunners').value.replace(/\D/g, '');
  rd.handicap = $('rHcp').checked; rd.terms = $('rTerms').value;
  rd.places = []; rd.sp = {};
  for (let i = 0; i < 4; i++) { const p = $('rP' + i); if (!p) continue; const h = p.value.replace(/\D/g, ''); rd.places.push(h); const sp = $('rS' + i).value.trim(); if (h && sp) rd.sp[h] = sp; }
  rd.nr = $('rNr').value.split(/[,\s]+/).map(x => x.replace(/\D/g, '')).filter(Boolean);
}

function personSheet(key) {
  const p = people().find(x => x.key === key); if (!p) return;
  const admin = isAdmin();
  openSheet(`<h2 id="sheetTitle">${esc(p.name)}</h2><p class="note">Staked ${eur(r2(p.cost))} · back ${eur(r2(p.ret))} · ${p.net > 0 ? 'bank pays them ' + eur(p.net) : p.net < 0 ? 'pays the bank ' + eur(-p.net) : 'square'}</p>
    <ul class="list">${p.bets.sort((a, b) => normTime(a.time).localeCompare(normTime(b.time))).map(b => {
      const s = settle(b);
      const inner = `<span class="horse" aria-label="Horse number ${esc(b.horse)}"><small>No.</small>${esc(b.horse)}</span><span class="grow"><b>${esc(normTime(b.time))} ${esc(normCourse(b.course))}</b><span>${horseName(b.time, b.course, b.horse) ? esc(horseName(b.time, b.course, b.horse)) + ' · ' : ''}${eur(+b.stake)} ${b.type === 'ew' ? 'each way' : 'win'} · ${esc(b.odds || 'SP')} · ${esc(s.label)}</span></span><span class="money">${eur(s.ret)}<small>back</small></span>`;
      return admin ? `<li><button data-act="editbet" data-id="${esc(b.id)}">${inner}</button></li>` : `<li><div class="rowbox">${inner}</div></li>`;
    }).join('')}</ul>
    <button class="btn ghost wide" style="margin-top:14px" data-act="close">Close</button>`);
}

function racecardCard() {
  const races = cardRaces();
  return `<div class="card"><h3>Racecard</h3>
    <p class="note">${races.length ? `${races.length} race${races.length > 1 ? 's' : ''} and ${S.racecard.size} runners loaded, so you can pick races and horses from a list.` : 'No racecard yet. Load one the day before so you can tap races and horses instead of typing them.'}</p>
    <p class="note">Upload a CSV with the headings <b>time, course, number, horse</b> (race_name is optional). Uploading replaces the whole racecard. Bets already taken are kept.</p>
    <label>CSV file<input type="file" id="cFile" accept=".csv,text/csv,text/plain"></label>
    <label style="margin-top:8px">…or paste it here<textarea id="cText" rows="4" placeholder="time,course,number,horse"></textarea></label>
    <div id="cPrev"></div>
    <div class="row" style="margin-top:10px"><button type="button" class="btn gold" style="flex:1" data-act="cardimport">Load racecard</button><button type="button" class="btn ghost" data-act="cardtemplate">Template</button>${races.length ? '<button type="button" class="btn ghost" data-act="cardclear">Clear</button>' : ''}</div></div>`;
}
function previewCard() {
  const r = parseRacecard($('cText').value);
  $('cPrev').innerHTML = !$('cText').value.trim() ? '' : `<p class="${r.rows.length ? 'note' : 'err'}">Found ${r.races} race${r.races === 1 ? '' : 's'} and ${r.rows.length} runner${r.rows.length === 1 ? '' : 's'}.</p>` +
    (r.errors.length ? `<div class="err"><b>${r.errors.length} row${r.errors.length > 1 ? 's' : ''} skipped:</b><ul>${r.errors.slice(0, 6).map(x => `<li>${esc(x)}</li>`).join('')}</ul>${r.errors.length > 6 ? `…and ${r.errors.length - 6} more.` : ''}</div>` : '');
  return r;
}
async function importCard(btn) {
  const r = previewCard();
  if (!r.rows.length) return toast('Nothing to load: choose or paste a CSV first');
  btn.disabled = true;
  try { await api.replaceRacecard(r.rows); S.racecard = new Map(r.rows.map(x => [x.id, x])); toast(`Racecard loaded: ${r.races} races, ${r.rows.length} runners`); await settingsSheet(); render(); }
  catch (err) { btn.disabled = false; toast(why(err)); }
}

async function settingsSheet() {
  const link = location.origin + '/';
  if (S.role === 'local') {
    openSheet(`<h2 id="sheetTitle">Settings</h2><p class="note">This copy isn't connected to Supabase, so everything is saved in this browser only. Once the Supabase details are added, bets are shared live and friends can watch with a PIN.</p>
      <div class="row" style="margin-top:12px"><button class="btn ghost" data-act="example">Load example data</button><button class="btn ghost" data-act="wipe">Clear all data</button></div>
      ${racecardCard()}
      <button class="btn wide" style="margin-top:14px" data-act="close">Done</button>`);
    return;
  }
  openSheet(`<h2 id="sheetTitle">Settings</h2>
    <div class="card"><h3>Viewer PIN</h3><p class="note" id="pinState">Checking…</p>
      <form data-form="setpin"><label>New PIN (4 to 8 digits)<input id="sPin" class="pin" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off" placeholder="e.g. 2612"></label>
      <div class="row" style="margin-top:10px"><button class="btn gold" style="flex:1">Save PIN</button><button type="button" class="btn ghost" data-act="clearpin">Turn off</button></div></form></div>
    ${racecardCard()}
    <div class="card"><h3>Share with the founding team</h3><p class="note">Send them this link and the PIN. They see bets, results and standings live, but can't change anything.</p>
      <p class="linkbox">${esc(link)}</p><button class="btn ghost wide" data-act="copylink">Copy link</button></div>
    <div class="card"><h3>You</h3><p class="note">Signed in as <b>${esc(S.email)}</b></p><button class="btn ghost wide" data-act="signout">Sign out</button></div>
    <button class="btn wide" data-act="close">Done</button>`, {kind: 'settings'});
  try { S.pinSet = await api.pinIsSet(); } catch { S.pinSet = null; }
  if ($('pinState')) $('pinState').textContent = S.pinSet == null ? 'Couldn\'t check the PIN.' : S.pinSet ? 'A PIN is set: friends with it can watch live. Saving a new one signs everyone out until they enter it.' : 'No PIN yet, so nobody can watch. Set one to let the founding team in.';
}
function viewerMenu() {
  openSheet(`<h2 id="sheetTitle">Watching live</h2><p class="note">You're following the race book with the viewer PIN. It updates by itself${S.updated ? ', last at ' + hhmm(S.updated) : ''}.</p>
    <div class="row" style="margin-top:12px"><button class="btn" data-act="refresh">Refresh now</button><button class="btn ghost" data-act="leave">Forget PIN</button></div>
    <button class="btn ghost wide" style="margin-top:12px" data-act="close">Close</button>`);
}

/* ---------- example data (local mode only) ---------- */
function exampleData() {
  const bets = new Map(), races = new Map();
  let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const names = ['Mary', 'Seán', 'Aoife', 'Dec', 'Niamh', 'Paddy', 'Ciara', 'Tom', 'Gráinne', 'Mick'];
  const rs = [['12:20', 'Leopardstown'], ['12:40', 'Limerick'], ['12:55', 'Leopardstown'], ['13:15', 'Limerick'], ['13:30', 'Leopardstown'], ['13:50', 'Limerick']];
  const odds = ['', '', '5/1', '8/1', '3/1', '11/2', 'evens', '10/1', '7/2', ''];
  let at = Date.now() - 3600e3;
  rs.forEach(([t, c]) => {
    for (let i = 0; i < 6 + Math.floor(rnd() * 5); i++) {
      const id = uid() + i;
      bets.set(id, {id, time: t, course: c, horse: 1 + Math.floor(rnd() * 12), stake: [5, 10, 10, 20, 5][Math.floor(rnd() * 5)], type: rnd() < .45 ? 'ew' : 'win', name: names[Math.floor(rnd() * names.length)], odds: odds[Math.floor(rnd() * odds.length)], at: at += 30e3});
    }
  });
  rs.slice(0, 3).forEach(([t, c], k) => {
    const inRace = [...bets.values()].filter(b => b.time === t && b.course === c).map(b => String(b.horse));
    const pl = [inRace[0], inRace[2] === inRace[0] ? '13' : inRace[2], '14'];
    races.set(raceId(t, c), {id: raceId(t, c), time: t, course: c, runners: String([9, 14, 6][k]), handicap: k === 1, places: pl, sp: Object.fromEntries(pl.map((h, i) => [h, ['9/2', '6/1', '12/1'][i]])), nr: k === 2 ? [inRace[4]] : [], terms: 'auto', settled: true});
  });
  const horses = ['Galway Girl', 'Kilkenny Cat', 'Sleepy Seán', 'Bold Brigid', 'Turf Tavern', 'Lucky Liffey', 'Mighty Mick', 'Cosy Corner', 'Hazel Hill', 'Dancing Dec', 'Rosin Dubh', 'Wren Boy', 'Holly Jolly', 'Last Orders'];
  const racecard = new Map();
  rs.forEach(([t, c], k) => horses.forEach((h, i) => { const rid = raceId(t, c), id = rid + '-' + (i + 1); racecard.set(id, {id, race_id: rid, time: t, course: c, race_name: ['Maiden Hurdle', 'Novice Chase', 'Handicap Hurdle'][k % 3], number: i + 1, horse: h + (k ? ' ' + 'IVXLC'[k - 1] : '')}); }));
  return {bets, races, paid: new Map(), racecard};
}

/* ---------- loading and live updates ---------- */
let loading = null, again = false;
async function refresh() {
  if (!['admin', 'viewer', 'local'].includes(S.role)) return;
  if (loading) { again = true; return loading; }
  loading = (async () => {
    try {
      const m = S.role === 'viewer' ? await api.viewerLoad(S.pin) : await api.loadAll();
      S.bets = m.bets; S.races = m.races; S.paid = m.paid; S.racecard = m.racecard; S.updated = new Date(); S.offline = false;
    } catch (e) {
      if (S.role === 'viewer' && ['bad_pin', 'no_pin', 'locked'].includes(e.code)) {
        localStorage.removeItem(PIN_KEY); S.pin = '';
        toGate(e.code === 'no_pin' ? 'The organiser has turned off viewer access.' : e.code === 'locked' ? 'Too many wrong PINs. Wait 15 minutes and try again.' : 'The PIN has changed. Ask the organiser for the new one.', true);
        return;
      }
      S.offline = true;
    }
    render();
  })();
  await loading; loading = null;
  if (again) { again = false; return refresh(); }
}
let pingT; const onPing = () => { clearTimeout(pingT); pingT = setTimeout(refresh, 300); };
setInterval(() => {
  if (document.hidden) return;
  if (S.role === 'viewer' || (S.role === 'admin' && !S.live())) refresh();
}, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

function toGate(msg, err) { S.role = 'gate'; Object.assign(gate, {step: 'pin', msg: msg || '', err: !!err, busy: false}); S.bets = new Map(); S.races = new Map(); S.paid = new Map(); S.racecard = new Map(); render(); }

async function enterAs(session) {
  S.email = session.user.email || '';
  let admin = false;
  try { admin = await api.isAdmin(); } catch { S.offline = true; }
  S.role = admin ? 'admin' : 'notadmin';
  if (admin && !S.listening) { S.live = api.listen(onPing); S.listening = true; }
  view = 'add'; render();
  if (admin) refresh();
}

async function enterViewer(pin, saved) {
  gate.busy = true; gate.msg = ''; render();
  try {
    const m = await api.viewerLoad(pin);
    localStorage.setItem(PIN_KEY, pin);
    Object.assign(S, {role: 'viewer', pin, bets: m.bets, races: m.races, paid: m.paid, racecard: m.racecard, updated: new Date(), offline: false});
    if (!S.listening) { S.live = api.listen(onPing); S.listening = true; }
    view = 'settle'; gate.busy = false; render(); return true;
  } catch (e) {
    gate.busy = false; gate.err = true;
    if (saved && ['bad_pin', 'no_pin'].includes(e.code)) localStorage.removeItem(PIN_KEY);
    gate.msg = e.code === 'bad_pin' ? (saved ? 'The PIN has changed. Ask the organiser for the new one.' : 'That PIN isn\'t right.') : e.code === 'no_pin' ? 'Viewer access isn\'t switched on yet. Ask the organiser.' : e.code === 'locked' ? 'Too many wrong PINs. Wait 15 minutes and try again.' : 'Couldn\'t reach the server. Check your signal and try again.';
    render(); $('gPin')?.focus(); return false;
  }
}

/* ---------- events ---------- */
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { query = t.value; render(); return; }
  if (t.id === 'cText') { previewCard(); return; }
  const f = t.dataset.f, form = t.dataset.form;
  if (f && forms[form]) {
    // iPhone number pads have no colon: type 1340 (or 140) and the colon goes in for you.
    if (f === 'time') { const dg = t.value.replace(/\D/g, '').slice(0, 4); t.value = dg.length > 2 ? dg.slice(0, -2) + ':' + dg.slice(-2) : dg; }
    forms[form][f] = t.value;
    if (f === 'stake') { const n = $(form[0] + 'cost'); if (n) n.textContent = costText(forms[form]); }
    if (f === 'time' || f === 'course' || f === 'horse') updRunners(form);
  }
  if (sheetCtx?.kind === 'race' && /^r/.test(t.id) && t.id !== 'rTerms' && t.id !== 'rHcp') { readRace(); const t2 = terms(sheetCtx.r); if (Math.max(3, t2.places) !== sheetCtx.slots) drawRace(); else updRace(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.f === 'time' && forms[t.dataset.form]) { const n = normTime(t.value); t.value = n; forms[t.dataset.form].time = n; updRunners(t.dataset.form); return; }
  if (t.dataset.pick === 'race' && forms[t.dataset.form]) {
    const f = forms[t.dataset.form], r = card().get(t.value), p = t.dataset.form[0];
    if (r) { f.time = r.time; f.course = r.course; $(p + 'time').value = r.time; $(p + 'course').value = r.course; updRunners(t.dataset.form); }
    return;
  }
  if (t.id === 'cFile' && t.files[0]) { const rd = new FileReader(); rd.onload = () => { $('cText').value = rd.result; previewCard(); }; rd.readAsText(t.files[0]); return; }
  if (sheetCtx?.kind === 'race' && (e.target.id === 'rTerms' || e.target.id === 'rHcp')) { readRace(); drawRace(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('layer').firstChild) closeSheet(); });

const why = err => err?.code === '42501' || /row-level security|permission/i.test(err?.message || '') ? 'You\'re not allowed to change this. Are you still signed in?' : 'Couldn\'t save. Check your signal and try again.';

document.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target.dataset.form, btn = e.target.querySelector('button:not([type=button])');
  if (form === 'pin') { const pin = $('gPin').value.replace(/\D/g, ''); if (pin.length < 4) { gate.msg = 'The PIN is at least 4 digits.'; gate.err = true; render(); return; } enterViewer(pin); return; }
  if (form === 'email') {
    gate.email = $('gEmail').value.trim().toLowerCase(); gate.busy = true; gate.msg = ''; render();
    try { await api.sendCode(gate.email); Object.assign(gate, {step: 'code', busy: false, msg: '', err: false}); }
    catch (err) { Object.assign(gate, {busy: false, err: true, msg: /signups not allowed|not found|otp_disabled/i.test(err.message) ? 'That email isn\'t set up as the organiser.' : /rate|seconds/i.test(err.message) ? 'Too many emails just now. Wait a minute and try again.' : 'Couldn\'t send the email: ' + err.message}); }
    render(); (gate.step === 'code' ? $('gCode') : $('gEmail'))?.focus(); return;
  }
  if (form === 'code') {
    const code = $('gCode').value.replace(/\D/g, ''); gate.busy = true; gate.msg = ''; render();
    try { const s = await api.verifyCode(gate.email, code); gate.busy = false; await enterAs(s); }
    catch (err) { Object.assign(gate, {busy: false, err: true, msg: 'That code didn\'t work. Check it, or send a new email.'}); render(); $('gCode')?.focus(); }
    return;
  }
  if (form === 'add') {
    const miss = validate(forms.add); if (miss.length) return toast('Check ' + miss.join(', '));
    const b = cleanBet(forms.add);
    btn.disabled = true;
    try {
      await api.saveBet(b); S.bets.set(b.id, b);
      toast(`Saved: ${b.name}, ${eur(b.stake)} ${b.type === 'ew' ? 'each way' : 'win'} on #${b.horse}`);
      forms.add = blankForm(b); document.activeElement?.blur(); render(); $('ahorse')?.focus();
    } catch (err) { btn.disabled = false; toast(why(err)); }
    return;
  }
  if (form === 'edit') {
    const miss = validate(forms.edit); if (miss.length) return toast('Check ' + miss.join(', '));
    const b = cleanBet(forms.edit, sheetCtx.id);
    btn.disabled = true;
    try { await api.saveBet(b); S.bets.set(b.id, b); closeSheet(); toast('Bet updated'); render(); } catch (err) { btn.disabled = false; toast(why(err)); }
    return;
  }
  if (form === 'setpin') {
    const pin = $('sPin').value.replace(/\D/g, '');
    if (!/^\d{4,8}$/.test(pin)) return toast('The PIN must be 4 to 8 digits');
    btn.disabled = true;
    try { await api.setPin(pin); S.pinSet = true; $('sPin').value = ''; toast('Viewer PIN saved'); $('pinState').textContent = 'A PIN is set: friends with it can watch live. Saving a new one signs everyone out until they enter it.'; }
    catch (err) { toast(why(err)); }
    btn.disabled = false;
  }
});

document.addEventListener('click', async e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { view = tab.dataset.tab; render(); scrollTo(0, 0); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act;
  if (a === 'close') { if (el.classList.contains('overlay') && e.target !== el) return; closeSheet(); return; }
  if (a === 'gate-email') { Object.assign(gate, {step: 'email', msg: '', err: false}); render(); $('gEmail')?.focus(); return; }
  if (a === 'gate-pin') { Object.assign(gate, {step: 'pin', msg: '', err: false}); render(); $('gPin')?.focus(); return; }
  if (a === 'refresh') { closeSheet(); await refresh(); toast(S.offline ? 'Still can\'t reach the server' : 'Up to date'); return; }
  if (a === 'leave') { localStorage.removeItem(PIN_KEY); S.pin = ''; closeSheet(); toGate(); return; }
  if (a === 'viewermenu') return viewerMenu();
  if (a === 'settings') return settingsSheet();
  if (a === 'signout') { closeSheet(); await api.signOut(); S.email = ''; toGate(); return; }
  if (a === 'copylink') { try { await navigator.clipboard.writeText(location.origin + '/'); toast('Link copied'); } catch { toast('Copy isn\'t allowed here'); } return; }
  if (a === 'clearpin') { try { await api.setPin(''); S.pinSet = false; $('pinState').textContent = 'Viewer access is off. Set a PIN to let the founding team in.'; toast('Viewer access turned off'); } catch (err) { toast(why(err)); } return; }
  if (a === 'example') { const m = exampleData(); await api.replaceAll(m); closeSheet(); await refresh(); view = 'settle'; render(); toast('Example data loaded'); return; }
  if (a === 'wipe') { await api.replaceAll({bets: new Map(), races: new Map(), paid: new Map(), racecard: new Map()}); closeSheet(); await refresh(); toast('All data cleared'); return; }
  if (a === 'type') { const f = forms[el.dataset.form]; if (!f) return; f.type = el.dataset.v; el.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === el))); const n = $(el.dataset.form[0] + 'cost'); if (n) n.textContent = costText(f); return; }
  if (a === 'pickhorse') { const f = forms[el.dataset.form]; if (!f) return; f.horse = el.dataset.n; const p = el.dataset.form[0]; $(p + 'horse').value = f.horse; updRunners(el.dataset.form); $(p + 'stake')?.focus(); return; }
  if (a === 'cardpreview') return previewCard();
  if (a === 'cardimport') return importCard(el);
  if (a === 'cardclear') { try { await api.replaceRacecard([]); S.racecard = new Map(); toast('Racecard cleared'); settingsSheet(); render(); } catch (err) { toast(why(err)); } return; }
  if (a === 'cardtemplate') { const u = URL.createObjectURL(new Blob([RACECARD_TEMPLATE], {type: 'text/csv'})); const l = document.createElement('a'); l.href = u; l.download = 'each-way-racecard-template.csv'; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); return; }
  if (a === 'pickrace') { const [t, ...c] = el.dataset.k.split(' '); forms.add.time = t; forms.add.course = c.join(' '); forms.add.horse = ''; render(); $('ahorse')?.focus(); return; }
  if (a === 'clearform') { forms.add = blankForm(); render(); $('atime')?.focus(); return; }
  if (a === 'editbet') { forms.edit = null; return editBet(el.dataset.id); }
  if (a === 'delbet') return askDelete(sheetCtx.id);
  if (a === 'confirmdel') { try { await api.delBet(sheetCtx.id); S.bets.delete(sheetCtx.id); closeSheet(); toast('Bet deleted'); render(); } catch (err) { toast(why(err)); } return; }
  if (a === 'race') return raceSheet(el.dataset.id);
  if (a === 'saverace' || a === 'unsettle') {
    readRace(); const rd = {...sheetCtx.r, id: sheetCtx.id, settled: a === 'saverace'};
    if (a === 'saverace' && !rd.places[0]) return toast('Enter at least the winner');
    if (a === 'unsettle') { rd.places = []; rd.sp = {}; }
    el.disabled = true;
    try { await api.saveRace(rd); S.races.set(rd.id, rd); closeSheet(); toast(a === 'saverace' ? 'Result saved' : 'Result cleared'); render(); } catch (err) { el.disabled = false; toast(why(err)); }
    return;
  }
  if (a === 'person') return personSheet(el.dataset.key);
  if (a === 'paid' || a === 'unpaid') {
    const p = people().find(x => x.key === el.dataset.key); if (!p) return;
    el.disabled = true;
    try {
      if (a === 'paid') { const rec = {key: p.key, name: p.name, net: p.net, at: Date.now()}; await api.setPaid(rec); S.paid.set(p.key, rec); toast(p.name + ' marked as paid' + (p.open ? ' (bets still running)' : '')); }
      else { await api.unPaid(p.key); S.paid.delete(p.key); toast(p.name + ' moved back to still to settle'); }
      render();
    } catch (err) { el.disabled = false; toast(why(err)); }
    return;
  }
  if (a === 'copy') {
    const txt = 'Each Way: Stephen\'s Day settle-up\n' + people().map(p => `${p.settled ? '✓ ' : ''}${p.name}: ${p.net > 0 ? 'bank pays ' + eur(p.net) : p.net < 0 ? 'pays bank ' + eur(-p.net) : 'square'}${p.open ? ' (' + p.open + ' open)' : ''}${p.settled ? ' (settled)' : ''}`).join('\n');
    try { await navigator.clipboard.writeText(txt); toast('Copied'); } catch { toast('Copy isn\'t allowed here'); }
  }
});

let tt;
function toast(m) {
  clearTimeout(tt);
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = m; tt = setTimeout(() => t.remove(), 2800);
}

/* ---------- start ---------- */
(async function start() {
  render();
  if (!configured) { S.role = 'local'; view = 'add'; await refresh(); return; }
  api.onAuth(s => { if (s && (S.role === 'gate' || S.role === 'loading') && !S.entering) { S.entering = true; enterAs(s).finally(() => { S.entering = false; }); } });
  const session = await api.session().catch(() => null);
  if (session) { if (!S.entering) { S.entering = true; await enterAs(session); S.entering = false; } return; }
  const pin = localStorage.getItem(PIN_KEY);
  if (pin) { S.role = 'gate'; if (await enterViewer(pin, true)) return; }
  if (S.role !== 'admin') toGate(gate.msg, gate.err);
})();
