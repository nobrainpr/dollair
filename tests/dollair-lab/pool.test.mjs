/** $DOLLAIR pool math: the lab's AI asks for a rate, a finite pool pays it, referrals never add emission. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { POOL, LAMBDA, emission, emissionRate, shareCap, distribute, estimate } from '../../src/dollair-lab/pool.js';
import { aiRate, hwBonus, metrics, RULES } from '../../src/dollair-lab/domain.js';
import { catalogue as C } from '../../src/dollair-lab/catalog.js';
import { legacyState } from './legacy-fixture.mjs';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const DAY = 86400, B = POOL.blockSeconds;
/** Runs `days` of hourly blocks with fixed requested rates. */
function simulate(days, miners, { remaining = POOL.total, step = 3600 } = {}) {
  const mined = new Map(miners.map(m => [m.id, 0])); let paid = 0;
  for (let t = 0; t < days * DAY; t += step) {
    const out = distribute({ remaining, seconds: step, miners: miners.map(m => ({ ...m, work: m.rate * step })) });
    assert.ok(out.paid <= out.emitted * (1 + 1e-12) && out.emitted < remaining);
    for (const [id, r] of out.rows) mined.set(id, mined.get(id) + r.total);
    remaining -= out.paid; paid += out.paid;
  }
  return { mined, remaining, paid };
}
/** A state at AI level L (progress p inside it) with the given current CP. */
function lab(L, p = 0, cp = 1000) {
  const s = legacyState(Date.now()), lo = C.ai[L].tp, hi = L < 9 ? C.ai[L + 1].tp : lo;
  s.tp = L >= 9 ? lo : L === 0 ? hi * p : lo * Math.pow(hi / lo, p); s.ic = true;
  return { s, cp };
}

test('emission comes only out of what is left and halves every halfLifeDays', () => {
  near(LAMBDA * POOL.halfLifeDays * DAY, Math.LN2);
  near(emission(POOL.total, POOL.halfLifeDays * DAY), POOL.total / 2);
  assert.equal(emission(0, B), 0); assert.equal(emission(POOL.total, 0), 0);
  // a crowd asking for far more than the stream takes every block: any split of a span releases the same
  const many = Array.from({ length: 1000 }, (_, i) => ({ id: i, rate: 1e4 }));
  const hourly = simulate(30, many), daily = simulate(30, many, { step: DAY });
  near(hourly.remaining, daily.remaining, 1e-9); near(hourly.remaining, POOL.total * Math.exp(-LAMBDA * 30 * DAY), 1e-9);
});

test('every request is paid in full while the stream allows; what nobody asks for stays in the pool', () => {
  const out = distribute({ remaining: POOL.total, seconds: B, miners: [{ id: 'a', work: .15 * B }, { id: 'b', work: .01 * B }, { id: 'idle', work: 0 }] });
  near(out.rows.get('a').total, .15 * B); near(out.rows.get('b').total, .01 * B); assert.equal(out.rows.get('idle').total, 0);
  assert.equal(out.fraction, 1); assert.ok(!out.rows.get('a').capped);
  near(out.paid, .16 * B); assert.ok(out.paid < out.emitted);
  near(out.rows.get('a').w, .15); near(out.weightTotal, .16);
});

test('when requests exceed a block, everyone gets the same fraction and never more than the emission', () => {
  const miners = Array.from({ length: 50 }, (_, i) => ({ id: 'p' + i, work: (1 + i) * B }));
  const out = distribute({ remaining: POOL.total, seconds: B, miners });
  near(out.paid, out.emitted, 1e-12); assert.ok(out.fraction < 1);
  for (const m of miners) near(out.rows.get(m.id).total, m.work * out.fraction, 1e-9);
  assert.ok(out.rows.get('p49').capped); assert.ok(!out.rows.get('p49').atCap, 'the biggest share here is under the cap');
});

test('no account receives more than maxShare of a block; the rest goes to the others or stays in the pool', () => {
  const E = emission(POOL.total, B), cap = POOL.maxShare * E;
  // alone, a lab asking for the whole stream is held at the cap and the rest of the block stays in the pool
  const solo = distribute({ remaining: POOL.total, seconds: B, miners: [{ id: 'whale', work: 10 * E }] });
  near(solo.cap, cap); near(solo.rows.get('whale').total, cap); near(solo.paid, cap);
  assert.ok(solo.rows.get('whale').atCap && solo.rows.get('whale').capped);
  // small players next to it are still paid in full
  const few = distribute({ remaining: POOL.total, seconds: B, miners: [{ id: 'whale', work: 10 * E }, { id: 'a', work: .1 * E }, { id: 'b', work: .05 * E }] });
  near(few.rows.get('whale').total, cap); near(few.rows.get('a').total, .1 * E); near(few.rows.get('b').total, .05 * E);
  assert.equal(few.fraction, 1); assert.ok(!few.rows.get('a').capped); near(few.paid, cap + .15 * E);
  // in a full block what the whale cannot take is shared by the others at one fraction of their requests
  const crowd = [{ id: 'whale', work: 10 * E }, ...Array.from({ length: 20 }, (_, i) => ({ id: 'p' + i, work: (i + 1) * .01 * E }))];
  const full = distribute({ remaining: POOL.total, seconds: B, miners: crowd });
  near(full.paid, E, 1e-12); near(full.rows.get('whale').total, cap); assert.ok(full.fraction < 1);
  for (const m of crowd.slice(1)) near(full.rows.get(m.id).total, m.work * full.fraction, 1e-9);
  near(full.fraction, (E - cap) / crowd.slice(1).reduce((n, m) => n + m.work, 0), 1e-12);
  // two big labs and a crowd: both held at the cap, never above it, the block never overpaid
  const two = distribute({ remaining: POOL.total, seconds: B, miners: [{ id: 'x', work: 3 * E }, { id: 'y', work: E }, ...crowd.slice(1)] });
  near(two.rows.get('x').total, cap); near(two.rows.get('y').total, cap); near(two.paid, E, 1e-12);
  for (const r of two.rows.values()) assert.ok(r.total <= cap * (1 + 1e-12));
  // a referral bonus counts towards the cap: own + ref together stay at it
  const refs = distribute({ remaining: POOL.total, seconds: B, miners: [{ id: 'boss', work: .15 * E }, { id: 'f', work: E, referrer: 'boss', refActive: true }] });
  const boss = refs.rows.get('boss');
  near(boss.refW, POOL.refShare * refs.rows.get('f').w); near(boss.total, cap); near(boss.own + boss.ref, cap);
  near(boss.own / boss.ref, boss.w / boss.refW, 1e-9); near(refs.rows.get('f').total, cap);
});

test('referrals come out of the same block: total payout unchanged, bonus capped, inactive or idle accounts get nothing', () => {
  const base = Array.from({ length: 100 }, (_, i) => ({ id: 'p' + i, work: 400 * B }));
  const plain = distribute({ remaining: POOL.total, seconds: B, miners: base });
  const withRefs = distribute({ remaining: POOL.total, seconds: B, miners: base.map((m, i) => i >= 1 && i <= 20 ? { ...m, referrer: 'p0', refActive: true } : m) });
  near(withRefs.paid, plain.paid, 1e-12); near(withRefs.paid, withRefs.emitted, 1e-12);
  const boss = withRefs.rows.get('p0');
  near(boss.refW, Math.min(POOL.refCap * boss.w, 20 * POOL.refShare * boss.w)); assert.ok(boss.refW <= POOL.refCap * boss.w + 1e-12);
  near(boss.total, 2 * withRefs.rows.get('p50').total, 1e-9);
  near(withRefs.rows.get('p1').total, withRefs.rows.get('p50').total);
  const none = distribute({ remaining: POOL.total, seconds: B, miners: [
    { id: 'a', work: 100 * B }, { id: 'b', work: 100 * B, referrer: 'a', refActive: false },
    { id: 'idle', work: 0 }, { id: 'c', work: 100 * B, referrer: 'idle', refActive: true },
    { id: 'd', work: 100 * B, referrer: 'd', refActive: true }, { id: 'e', work: 100 * B, referrer: 'ghost', refActive: true }] });
  for (const id of ['a', 'idle', 'd']) assert.equal(none.rows.get(id).refW, 0, id);
  assert.equal(none.rows.get('idle').total, 0);
});

test('referral farming cannot beat playing: the bonus is at most the referrer\'s own rate', () => {
  const miners = [{ id: 'boss', work: .01 * B }, ...Array.from({ length: 50 }, (_, i) => ({ id: 'r' + i, work: 1 * B, referrer: 'boss', refActive: true }))];
  const out = distribute({ remaining: POOL.total, seconds: B, miners });
  near(out.rows.get('boss').refW, out.rows.get('boss').w, 1e-12);
  near(out.rows.get('boss').total, .02 * B * out.fraction, 1e-9);
  assert.ok(out.rows.get('boss').total < out.rows.get('r0').total / 40);
});

test('the AI level sets the rate, smoothly inside a level; hardware adds most near the top', () => {
  const R = C.mining.rates;
  for (let L = 0; L <= 9; L++) { const { s } = lab(L); near(aiRate(s), R[L], 1e-9); }
  const { s: mid } = lab(3, .5); near(aiRate(mid), Math.sqrt(R[3] * R[4]), 1e-9);
  assert.ok(hwBonus(lab(0).s, 1e9) < .01, 'a Script lab gets almost no hardware bonus');
  near(hwBonus(lab(9).s, C.mining.hwCp), C.mining.hwMax, 1e-9);
  near(hwBonus(lab(9).s, 1e12), C.mining.hwMax, 1e-9);
  assert.equal(hwBonus(lab(9).s, 0), 0);
  // the account this was tuned for: a language model halfway with ~471k CP mines ≈ 0.16/s on a shift
  const { s: llm } = lab(3, .45); const r = aiRate(llm) * (1 + hwBonus(llm, 471320));
  assert.ok(r > .15 && r < .17, String(r));
});

test('a working farm mines its AI rate on a shift and RULES.off of it otherwise; no farm mines nothing', () => {
  const s = legacyState(Date.now()); s.shiftUntil = s.gameH + 1;
  const on = metrics(s, { shift: true }), off = metrics(s, { shift: false });
  assert.ok(on.cp > 0); near(on.hash, aiRate(s) * (1 + hwBonus(s, on.cp)));
  near(off.hash, on.hash * RULES.off, 1e-12);
  const empty = legacyState(Date.now()); for (const o of empty.objs) if (o.k === 'rack') o.gpus = [];
  assert.equal(metrics(empty, { shift: true }).hash, 0);
});

test('scenario table over 30 days: a solo ASI lab, ASI in a crowd, and fresh alt accounts', () => {
  const R = C.mining.rates, top = R[9] * (1 + C.mining.hwMax), crowd = Array.from({ length: 500 }, (_, i) => ({ id: 'p' + i, rate: R[i % 6] * .4 }));
  const solo = simulate(30, [{ id: 'whale', rate: top }]);
  const mixed = simulate(30, [{ id: 'whale', rate: top }, ...crowd]);
  const alts = simulate(30, [...Array.from({ length: 100 }, (_, i) => ({ id: 'alt' + i, rate: R[0] })), ...crowd]);
  const pct = x => x / POOL.total * 100;
  assert.ok(top > shareCap(POOL.total), 'a full ASI lab asks for more than one account may take');
  assert.ok(solo.mined.get('whale') < top * 30 * DAY * .6, 'alone, it is held at the cap');
  assert.ok(pct(solo.mined.get('whale')) < 3.5, 'a round-the-clock ASI lab alone takes under 3.5% in 30 days');
  assert.ok(mixed.paid <= POOL.total - mixed.remaining + 1e-6);
  const altShare = [...alts.mined].filter(([id]) => id.startsWith('alt')).reduce((n, [, v]) => n + v, 0);
  const player = [...alts.mined].filter(([id]) => id.startsWith('p')).reduce((n, [, v]) => n + v, 0) / crowd.length;
  assert.ok(altShare / alts.paid < .05, '100 fresh accounts take under 5% of what was paid');
  assert.ok(altShare / 100 < player / 4, 'a fresh account earns under a quarter of an average player');
});

test('over a year a lone ASI lab takes about a third of the pool, not three quarters; today\'s top miner is untouched', () => {
  const R = C.mining.rates, top = R[9] * (1 + C.mining.hwMax);
  const year = simulate(365, [{ id: 'whale', rate: top }]), share = year.mined.get('whale') / POOL.total;
  assert.ok(share > .3 && share < POOL.maxShare * 1.75, String(share));
  // MAIN on 16.10.2026: one wallet miner at 0.607/s (Autonomous researcher) is far below the cap
  assert.ok(.607 < shareCap(POOL.total) / 2);
  const today = simulate(1, [{ id: 'a', rate: .607 }]); near(today.mined.get('a'), .607 * DAY, 1e-9);
  // in a crowd the cap rarely matters: the whale's share there is set by the crowd
  const crowd = Array.from({ length: 500 }, (_, i) => ({ id: 'p' + i, rate: R[i % 6] * .4 }));
  const mixed = simulate(30, [{ id: 'whale', rate: top }, ...crowd]);
  assert.ok(mixed.mined.get('whale') / mixed.paid < .12);
});

test('live estimate is the requested rate, shared down only when the stream is short', () => {
  const stream = emissionRate(POOL.total);
  assert.equal(estimate({ remaining: POOL.total, rate: 0 }), 0);
  near(estimate({ remaining: POOL.total, rate: .15 }), .15);
  near(estimate({ remaining: POOL.total, rate: .15, refW: .015 }), .165);
  near(estimate({ remaining: POOL.total, rate: stream * .1, othersWeight: stream }), stream * .1 / 1.1);
  near(estimate({ remaining: POOL.total, rate: stream, othersWeight: stream }), shareCap(POOL.total), 1e-9, 'never above one account\'s cap');
  near(estimate({ remaining: POOL.total, rate: 10 * stream }), POOL.maxShare * stream);
  near(shareCap(POOL.total / 2), shareCap(POOL.total) / 2);
});
