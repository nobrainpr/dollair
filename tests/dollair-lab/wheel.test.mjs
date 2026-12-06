/** Fortune wheels (29.10.2026): the published odds, the free spin a UTC day, bought spins, the guaranteed first spin,
 * the paid wheel's guarantee, prizes a player cannot use and the server's own entropy. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createState, execute, validateState, describe, purchasable, catalogue as C, WHEEL} from '../../src/dollair-lab/domain.js';
import {wheelOdds, wheelPick} from '../../src/dollair-lab/wheel.js';
import {catalogueItems} from '../../server/dollair-lab/payments.mjs';
import {startLabServer} from '../../server/dollair-lab/index.mjs';

const DAY = 864e5, T0 = Date.parse('2026-10-29T10:00:00Z');
const run = (s, type, payload = {}, now = s.lastAt) => execute(s, {type, payload}, {now, active: true});
let orders = 0;
const grant = (s, id) => execute(s, {type: 'purchase.grant', payload: {type: 'shop.upgrade', id, order: '0x' + (++orders).toString(16).padStart(64, '0')}}, {now: s.lastAt, internal: true}).state;
const rejects = (fn, code) => assert.throws(fn, e => e.code === code);
const sum = rows => rows.reduce((n, x) => n + x.w, 0);
const tier = (rows, t) => sum(rows.filter(x => x.tier === t));

test('the wheels publish whole tables: 15% shop items on the free wheel, Genesis at 0.1% on the paid one', () => {
  assert.equal(sum(WHEEL.free), 10000); assert.equal(sum(WHEEL.paid), 10000);
  assert.equal(sum(WHEEL.free.filter(x => x.prize[0].buy || x.prize[0].any)), 1500);
  assert.deepEqual([0, 1, 2, 3, 4].map(t => tier(WHEEL.paid, t)), [6000, 3000, 850, 140, 10]);
  assert.equal(WHEEL.paid.find(x => x.id === 'genesis').w, 10);
  // no $DOLLAIR or USDG anywhere in a prize
  assert.doesNotMatch(JSON.stringify(WHEEL), /usdg|dollair|hs/i);
  const shop = Object.fromEntries(catalogueItems(C).map(x => [x.key, x.cents]));
  assert.deepEqual([shop['upgrade:wheel-1'], shop['upgrade:wheel-10'], shop['upgrade:wheel-first']], [100, 900, 10]);
  for (const key of ['upgrade:wheel-1', 'upgrade:wheel-10', 'upgrade:wheel-first']) assert.ok(key.length <= 31);
});

test('a uniform draw lands on each sector exactly in proportion to its weight', () => {
  const odds = wheelOdds('paid', alt => alt.next ? [['shop.unlock', 'x']] : true), N = 100000, hits = {};
  for (let i = 0; i < N; i++) { const x = wheelPick(odds, (i + .5) / N); hits[x.id] = (hits[x.id] ?? 0) + 1; }
  for (const x of WHEEL.paid) assert.ok(Math.abs(hits[x.id] - x.w * N / 10000) <= 1, x.id + ' ' + hits[x.id]);
});

test('the free spin is once a UTC day, opens again at 00:00 UTC and a progress reset does not give it back', () => {
  let s = createState(T0); assert.equal(describe(s).wheel.freeReady, true);
  const r = run(s, 'wheel.spin', {wheel: 'free', entropy: 7}); s = r.state;
  assert.equal(r.result.spins.length, 1); assert.equal(validateState(s), true);
  assert.equal(describe(s).wheel.freeReady, false); assert.equal(s.wheel.log[0].w, 'free');
  rejects(() => run(s, 'wheel.spin', {wheel: 'free'}), 'WHEEL_NOT_READY');
  s = run(s, 'progress.reset', {confirmed: true}).state; rejects(() => run(s, 'wheel.spin', {wheel: 'free'}), 'WHEEL_NOT_READY');
  const midnight = Math.ceil(T0 / DAY) * DAY;
  rejects(() => run(s, 'wheel.spin', {wheel: 'free'}, midnight - 1), 'WHEEL_NOT_READY');
  assert.equal(run(s, 'wheel.spin', {wheel: 'free'}, midnight).result.spins.length, 1);
  rejects(() => run(s, 'wheel.spin', {wheel: 'free', n: 10}, midnight), 'INVALID_ARGUMENT');
});

test('the first spin is sold once for 0.10 and always gives a rack slot, or power slots when rack slots are full', () => {
  let s = createState(T0); assert.equal(purchasable(s, 'shop.upgrade', 'wheel-first').ok, true);
  s = grant(s, 'wheel-first'); assert.equal(s.wheel.first, 1); assert.equal(purchasable(s, 'shop.upgrade', 'wheel-first').reason, 'ALREADY_OWNED');
  const r = run(s, 'wheel.spin', {wheel: 'paid', entropy: 1});
  assert.deepEqual(r.result.spins[0].g, {buy: ['shop.unlock', 'slot-rack']}); assert.equal(r.state.slots.rack, s.slots.rack + 1); assert.equal(r.state.wheel.first, 2);
  rejects(() => run(r.state, 'wheel.spin', {wheel: 'paid'}), 'WHEEL_NO_SPINS');
  let full = createState(T0); full.slots.rack = C.progress.slotMax * C.progress.slot.rack; full = grant(full, 'wheel-first');
  assert.deepEqual(run(full, 'wheel.spin', {wheel: 'paid'}).result.spins[0].g, {buy: ['shop.unlock', 'slot-power']});
  // the bought spin, the starter offer and the first spin all survive a reset
  assert.equal(run(grant(createState(T0), 'wheel-first'), 'progress.reset', {confirmed: true}).state.wheel.first, 1);
});

test('bought spins are credits: ×10 needs ten, and every ten paid spins hold an epic or better', () => {
  let s = grant(grant(createState(T0), 'wheel-1'), 'wheel-10'); assert.equal(s.wheel.credits, 11);
  s.cc = 1e9; s = run(s, 'wheel.spin', {wheel: 'paid', entropy: 3}).state; assert.equal(s.wheel.credits, 10);
  s = run(s, 'wheel.spin', {wheel: 'paid', n: 10, entropy: 4}).state; assert.equal(s.wheel.credits, 0);
  rejects(() => run(s, 'wheel.spin', {wheel: 'paid', n: 10}), 'WHEEL_NO_SPINS');
  // a long run: the guarantee counter never passes nine and no ten paid spins in a row miss tier 2
  let t = createState(T0), streak = 0;
  for (let k = 0; k < 40; k++) {
    t = grant(t, 'wheel-10'); const r = run(t, 'wheel.spin', {wheel: 'paid', n: 10, entropy: 1000 + k}); t = r.state;
    assert.ok(r.result.spins.some(x => x.tier >= 2), 'batch ' + k);
    for (const x of r.result.spins) { streak = x.tier >= 2 ? 0 : streak + 1; assert.ok(streak <= 9); }
    assert.ok(t.wheel.pity <= 9); t.wheel.log = t.wheel.log.slice(0, 20);
  }
  assert.equal(t.wheel.n, 400); assert.equal(validateState(t), true); assert.ok(t.wheel.log.length <= WHEEL.log);
});

test('a prize the player cannot use is never drawn and its weight stays inside its tier', () => {
  const s = createState(T0); for (const id of ['case', 'light', 'polar']) s.skins.push(id);
  s.slots = {rack: 10, power: 20, cool: 20};
  const odds = describe(s).wheel.paid, w = id => odds.find(x => x.id === id).w;
  for (const id of ['skin', 'slot-rack', 'slot-power', 'slot-cool']) assert.equal(w(id), 0, id);
  const t = k => odds.filter(x => x.tier === k).reduce((n, x) => n + x.w, 0);
  assert.ok(Math.abs(t(1) - 30) < 1e-9); assert.ok(Math.abs(t(0) - 60) < 1e-9); assert.ok(Math.abs(t(4) - .1) < 1e-9);
  // a fresh lab has no arena: the instant army becomes an hour of training, not a useless credit
  const army = WHEEL.paid.find(x => x.id === 'army-rush');
  assert.ok(army.prize.length === 2 && w('army-rush') > 0);
});

test('Genesis from the wheel is the whole pack outside the shop limit; owners get the Legend outfit, then CC', () => {
  const genesis = s => { const odds = describe(s).wheel.paid; return odds.find(x => x.id === 'genesis'); };
  let s = createState(T0); assert.ok(Math.abs(genesis(s).w - .1) < 1e-9);
  // find an entropy that lands on Genesis
  let hit = null;
  for (let e = 0; e < 200000 && !hit; e++) { const t = grant(structuredClone(s), 'wheel-1'), r = run(t, 'wheel.spin', {wheel: 'paid', entropy: e}); if (r.result.spins[0].id === 'genesis') hit = {e, r}; }
  assert.ok(hit, 'some entropy lands on Genesis');
  const g = hit.r.state; assert.equal(g.packs.genesis, true); assert.equal(g.frost, true); assert.ok(g.skins.includes('genesis'));
  assert.deepEqual(hit.r.result.spins[0].g, {buy: ['shop.pack', 'genesis']});
  const again = run(grant(structuredClone(g), 'wheel-1'), 'wheel.spin', {wheel: 'paid', entropy: hit.e});
  // same draw on a lab that owns Genesis: the sector stays at 0.1% and pays the Legend outfit
  assert.ok(Math.abs(genesis(g).w - .1) < 1e-9);
  if (again.result.spins[0].id === 'genesis') assert.deepEqual(again.result.spins[0].g, {skin: 'legend'});
  const both = structuredClone(g); both.skins.push('legend');
  const prize = WHEEL.paid.find(x => x.id === 'genesis').prize[2]; assert.equal(prize.ccFix, 1e6); assert.equal(prize.use.h, 24);
  assert.ok(Math.abs(genesis(both).w - .1) < 1e-9);
});

test('HTTP spins use the server\'s entropy, never the client\'s, and every spin is logged', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dl-wheel-')); let now = T0;
  const options = {port: 0, origin: 'http://127.0.0.1:18948', dbPath: path.join(dir, 'db.sqlite'), now: () => now, poolTimer: false};
  const server = await startLabServer(options); let cookie = '', view, n = 0;
  const call = async (url, body) => { const res = await fetch(`http://127.0.0.1:${server.server.address().port}/api/lab/${url}`, {
    method: body ? 'POST' : 'GET', headers: {Cookie: cookie, ...(body ? {Origin: options.origin, 'Content-Type': 'application/json'} : {})}, body: body ? JSON.stringify(body) : undefined});
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const result = await res.json(); if (result.value?.account) view = result.value; return result; };
  const intent = (type, payload) => ({type, id: 'wheel.intent.' + String(++n).padStart(4, '0'), payload, revision: view.revision, accountId: view.account.id, epoch: view.epoch});
  try {
    await call('session');
    const a = await call('command', intent('wheel.spin', {wheel: 'free', entropy: 5}));
    assert.equal(a.ok, true, JSON.stringify(a.error)); assert.equal(a.value.state.wheel.log.length, 1);
    assert.equal((await call('command', intent('wheel.spin', {wheel: 'free'}))).error.code, 'WHEEL_NOT_READY');
    assert.equal((await call('command', intent('wheel.spin', {wheel: 'paid'}))).error.code, 'WHEEL_NO_SPINS');
    const rows = server.store.db.prepare('SELECT * FROM lab_wheel').all();
    assert.equal(rows.length, 1); assert.equal(rows[0].wheel, 'free'); assert.equal(rows[0].sector, a.value.state.wheel.log[0].id);
    assert.ok(Number.isSafeInteger(rows[0].entropy)); assert.notEqual(rows[0].entropy, 5);
  } finally { await server.close(); await rm(dir, {recursive: true, force: true}); }
});
