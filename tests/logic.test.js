import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normTime, frac, terms, settle, people, raceId, validate, cleanBet, parseRacecard, cardIndex} from '../src/logic.js';

const race = (o) => [raceId(o.time, o.course), {id: raceId(o.time, o.course), settled: true, places: [], sp: {}, nr: [], terms: 'auto', ...o}];
const bet = (o) => ({id: Math.random().toString(36), time: '13:40', course: 'Leopardstown', horse: 7, stake: 10, type: 'win', name: 'Mary', odds: '', ...o});

test('normTime reads afternoon times', () => {
  assert.equal(normTime('1.40'), '13:40');
  assert.equal(normTime('13:40'), '13:40');
  assert.equal(normTime('12 20'), '12:20');
});

test('frac reads fractional, evens and decimal odds', () => {
  assert.equal(frac('8/1'), 8);
  assert.equal(frac('11/2'), 5.5);
  assert.equal(frac('evens'), 1);
  assert.equal(frac('6.0'), 5);
  assert.equal(frac('SP'), null);
  assert.equal(frac(''), null);
});

test('each-way terms follow the standard rules', () => {
  assert.equal(terms({runners: 4}).places, 1);
  assert.deepEqual([terms({runners: 6}).places, terms({runners: 6}).f], [2, 1/4]);
  assert.deepEqual([terms({runners: 10}).places, terms({runners: 10}).f], [3, 1/5]);
  assert.deepEqual([terms({runners: 14, handicap: true}).places, terms({runners: 14, handicap: true}).f], [3, 1/4]);
  assert.equal(terms({runners: 16, handicap: true}).places, 4);
  assert.equal(terms({runners: 16, handicap: true, terms: '3-5'}).places, 3);
});

test('a €10 win bet at 8/1 that wins returns €90', () => {
  const races = new Map([race({time: '13:40', course: 'Leopardstown', runners: 10, places: ['7', '3', '1']})]);
  assert.equal(settle(bet({odds: '8/1'}), races).ret, 90);
});

test('a €20 each-way bet at SP 9/2 that places 2nd (10 runners, 1/5) returns €38', () => {
  const races = new Map([race({time: '13:40', course: 'Leopardstown', runners: 10, places: ['1', '7', '3'], sp: {'7': '9/2'}})]);
  const s = settle(bet({stake: 20, type: 'ew'}), races);
  assert.equal(s.cost, 40);
  assert.equal(s.ret, 20 * (1 + 4.5 / 5)); // 38
});

test('each-way winner pays both halves', () => {
  const races = new Map([race({time: '13:40', course: 'Leopardstown', runners: 10, places: ['7'], sp: {'7': '4/1'}})]);
  assert.equal(settle(bet({type: 'ew'}), races).ret, 10 * 5 + 10 * (1 + 4 / 5)); // 50 + 18
});

test('non-runner is refunded in full', () => {
  const races = new Map([race({time: '13:40', course: 'Leopardstown', places: ['1'], nr: ['7']})]);
  assert.deepEqual(settle(bet({type: 'ew'}), races), {cost: 20, ret: 20, status: 'refund', label: 'Non-runner, refunded'});
});

test('win-only race refunds the place half of an each-way bet', () => {
  const races = new Map([race({time: '13:40', course: 'Leopardstown', runners: 4, places: ['2']})]);
  assert.equal(settle(bet({type: 'ew'}), races).ret, 10);
});

test('placed horse with no SP and no taken price stays open', () => {
  const races = new Map([race({time: '13:40', course: 'Leopardstown', places: ['7']})]);
  assert.equal(settle(bet(), races).status, 'open');
});

test('people() nets out and spots a stale paid mark', () => {
  const races = new Map([race({time: '13:40', course: 'Leopardstown', runners: 10, places: ['7'], sp: {'7': '2/1'}})]);
  const bets = [bet({name: 'Mary'}), bet({name: 'mary ', horse: 3}), bet({name: 'Tom', horse: 3, time: '14:10'})];
  const paid = new Map([['mary', {key: 'mary', net: 0}]]);
  const ps = people(bets, races, paid);
  const mary = ps.find(p => p.key === 'mary'), tom = ps.find(p => p.key === 'tom');
  assert.equal(mary.net, 10); // 30 back - 20 staked
  assert.equal(mary.settled, false); // marked paid at 0, figure has changed
  assert.equal(tom.open, 1);
  assert.equal(tom.net, 0);
});

test('validate and cleanBet', () => {
  assert.deepEqual(validate({time: '1.40', course: 'leopardstown', horse: '7', stake: '20', name: 'Mary', odds: '8/1'}), []);
  assert.ok(validate({time: '', course: '', horse: '', stake: '', name: '', odds: 'abc'}).length === 6);
  const b = cleanBet({time: '1.40', course: ' leopardstown ', horse: '7', stake: '€20', type: 'ew', name: ' Mary  Kelly ', odds: ''});
  assert.equal(b.time, '13:40'); assert.equal(b.course, 'Leopardstown'); assert.equal(b.horse, 7); assert.equal(b.stake, 20); assert.equal(b.name, 'Mary Kelly');
});

test('parseRacecard reads a spreadsheet export', () => {
  const csv = '\uFEFFRace Time;Racecourse;No.;Horse Name;Race\r\n1.00;leopardstown;1;"Fast, Furious";Maiden\r\n13:00;Leopardstown;2;Slow One;Maiden\r\n13:35;Limerick;1;Third;\r\nbad;Limerick;2;X;\r\n';
  const r = parseRacecard(csv);
  assert.equal(r.rows.length, 3);
  assert.equal(r.races, 2);
  assert.equal(r.errors.length, 1);
  assert.equal(r.rows[0].horse, 'Fast, Furious');
  assert.equal(r.rows[0].race_id, raceId('13:00', 'Leopardstown'));
  const idx = cardIndex(r.rows);
  assert.equal(idx.get(raceId('13:00', 'Leopardstown')).runners.get('2'), 'Slow One');
});

test('parseRacecard rejects a file without headings', () => {
  assert.match(parseRacecard('13:00,Leopardstown,1,Horse').errors[0], /Missing column/);
});
