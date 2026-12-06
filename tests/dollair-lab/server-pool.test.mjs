/** $DOLLAIR pool through the real HTTP server: shared blocks, test speeds, referral binding and its bonus. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Wallet } from '../../server/node_modules/ethers/lib.esm/index.js';
import { startLabServer } from '../../server/dollair-lab/index.mjs';
import { POOL, emission, shareCap } from '../../src/dollair-lab/pool.js';
import {legacyDomain} from './legacy-fixture.mjs';

const ORIGIN = 'http://127.0.0.1:18948';
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} != ${b}`);
async function pool(run, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-pool-'));
  let time = Date.parse('2026-10-15T09:00:00Z'), serial = 0;
  const runtime = await startLabServer({ domain: legacyDomain, dbPath: join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, now: () => time, rateLimit: 100000, poolTimer: false, ...options });
  const player = async () => {
    const c = { cookie: '', v: null };
    const call = async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`, { method: body ? 'POST' : 'GET',
        headers: { ...(body ? { Origin: ORIGIN, 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) c.cookie = set.split(';')[0];
      const j = await res.json(); if (j.value?.account) c.v = j.value; return j;
    };
    c.call = call;
    c.read = async () => (await call('state')).value;
    c.run = async (type, payload = {}) => { const r = await call('command', { accountId: c.v.account.id, epoch: c.v.epoch, revision: c.v.revision, id: `pool.intent.${++serial}`, type, payload }); assert.equal(r.ok, true, type + ' ' + JSON.stringify(r.error)); return r.value; };
    c.wallet = async () => {
      const w = Wallet.createRandom(), { value: { message } } = await call('wallet/challenge', { address: w.address, chainId: 1 });
      const r = await call('wallet/verify', { message, signature: await w.signMessage(message) }); assert.equal(r.ok, true, JSON.stringify(r.error)); return w;
    };
    c.bind = code => call('referral/bind', { code });
    await call('session'); return c;
  };
  const db = runtime.store.db;
  try { await run({ player, tick: ms => { time += ms; }, db }); } finally { await runtime.close(); await rm(dir, { recursive: true, force: true }); }
}

test('one shared pool: a block pays every working account its AI rate from the same emission and never more', async () => pool(async ({ player, tick, db }) => {
  const a = await player(), b = await player();
  assert.equal(a.v.pool.total, POOL.total); assert.equal(a.v.pool.mined, 0); assert.equal(a.v.pool.mining, true); assert.ok(a.v.pool.hash > 0);
  assert.equal(a.v.pool.referral.code, null, 'guests have no referral code');
  await a.wallet(); await b.wallet();
  tick(30000); await a.read(); assert.equal((await b.read()).pool.blocks, 0, 'no block before blockSeconds');
  tick(31000); const va = await a.read(), vb = await b.read(), E = emission(POOL.total, 61), row = id => db.prepare('SELECT * FROM pool_accounts WHERE account_id=?').get(id);
  assert.equal(va.pool.blocks, 1); assert.equal(va.pool.miners, 2);
  // two starter farms each ask for their AI's rate; far below the stream, both are paid in full
  const ra = row(a.v.account.id), rb = row(b.v.account.id);
  assert.ok(ra.weight > 0 && ra.weight < .05, 'a Script-level starter farm asks for a few hundredths a second');
  near(va.pool.mined, ra.weight * 61); near(vb.pool.mined, rb.weight * 61);
  near(va.pool.paid, va.pool.mined + vb.pool.mined); near(va.pool.remaining + va.pool.paid, POOL.total); assert.ok(va.pool.paid < E);
  near(va.pool.rate, va.pool.hash, 1e-9); assert.equal(ra.ds_mark, ra.hs_mark);
  assert.equal(va.pool.rules.maxShare, POOL.maxShare); near(va.pool.cap, shareCap(va.pool.remaining)); assert.equal(va.pool.atCap, false);
  // the next block counts only the new work
  tick(60000); const again = await a.read(); assert.equal(again.pool.blocks, 2);
  near(again.pool.mined, va.pool.mined + row(a.v.account.id).weight * 60);
}));

test('one account is held at maxShare of a block and the panel says so', async () => pool(async ({ player, tick, db }) => {
  const a = await player(); await a.wallet(); tick(61000); const first = await a.read(), hash = first.pool.hash;
  assert.ok(hash > 0 && first.pool.atCap === false);
  // shrink the pool until one account's cap is half of what this lab asks for
  const remaining = hash / 2 / shareCap(1); db.prepare('UPDATE pool_state SET remaining=?, paid=?').run(remaining, POOL.total - remaining);
  const capped = await a.read(); near(capped.pool.cap, hash / 2); assert.equal(capped.pool.atCap, true); near(capped.pool.rate, capped.pool.cap);
  tick(60000); const next = await a.read(), state = db.prepare('SELECT * FROM pool_state').get();
  near(next.pool.lastReward, POOL.maxShare * emission(remaining, 60), 1e-9);
  assert.ok(next.pool.lastReward < hash * 60 * .55, 'paid about half of the request'); near(state.remaining + state.paid, POOL.total);
}));

test('test speeds ×1 and ×600 do not mine; a progress reset keeps the mined balance', async () => pool(async ({ player, tick }) => {
  const fast = await player(), normal = await player(); await fast.wallet(); await normal.wallet();
  await fast.run('speed.set', { value: 600 }); assert.equal(fast.v.pool.mining, false); assert.equal(fast.v.pool.hash, 0);
  tick(61000); assert.equal((await fast.read()).pool.mined, 0); assert.ok((await normal.read()).pool.mined > 0);
  const before = normal.v.pool.mined; await normal.run('progress.reset', { confirmed: true });
  tick(61000); const after = await normal.read(); assert.ok(after.pool.mined >= before, 'mined balance survives reset'); assert.equal(after.pool.rate, 0, 'empty starter farm does not mine before the first GPU');
}, { testSpeeds: true }));

test('players have ×60 only: test speeds and demo tools are refused and an old test-speed save continues at ×60', async () => pool(async ({ player, tick, db }) => {
  const p = await player(); assert.equal(p.v.testSpeeds, false);
  for (const type of ['demo.usdg', 'demo.unlockArena']) assert.equal((await p.call('command', { accountId: p.v.account.id, epoch: p.v.epoch, revision: p.v.revision, id: 'pool.' + type, type, payload: {} })).error.code, type === 'demo.usdg' ? 'PAYMENT_REQUIRED' : 'TEST_ONLY');
  for (const value of [1, 600]) assert.equal((await p.call('command', { accountId: p.v.account.id, epoch: p.v.epoch, revision: p.v.revision, id: 'pool.speed.' + value, type: 'speed.set', payload: { value } })).error.code, 'SPEED_LOCKED');
  assert.equal((await p.run('speed.set', { value: 60 })).state.speed, 60);
  db.prepare("UPDATE lab_states SET body=json_set(body,'$.speed',600) WHERE account_id=?").run(p.v.account.id);
  tick(1000); const v = await p.read(); assert.equal(v.state.speed, 60); assert.equal(v.pool.mining, true);
}));

test('away from the game the farm keeps mining for 12 real hours, then stops until the player returns', async () => pool(async ({ player, tick, db }) => {
  const away = await player(), other = await player(), row = id => db.prepare('SELECT live,mined FROM pool_accounts WHERE account_id=?').get(id);
  await away.wallet();
  tick(6 * 3600000); await other.read(); const half = row(away.v.account.id);
  assert.equal(half.live, 1, 'still working after 6 h away'); assert.ok(half.mined > 0);
  tick(7 * 3600000); await other.read(); const done = row(away.v.account.id);
  assert.equal(done.live, 0, 'stopped after 12 h away'); near((await away.read()).state.offlineH, 48);
  tick(3600000); await other.read(); near(row(away.v.account.id).mined, done.mined, 1e-12);
}));

test('referrals: a code for wallet accounts, one binding per new account, no self, rings or late binding', async () => pool(async ({ player, tick }) => {
  const a = await player(); await a.wallet(); const code = (await a.read()).pool.referral.code;
  assert.match(code, /^[A-Z2-9]{8}$/); assert.equal((await a.read()).pool.referral.code, code, 'stable code');
  assert.equal((await a.bind(code)).error.code, 'REF_SELF');
  assert.equal((await a.bind('ZZZZZZZZ')).error.code, 'REF_CODE_INVALID');
  assert.equal((await a.call('referral/bind', { code: 'bad' })).error.code, 'REF_CODE_INVALID');
  const b = await player(); const bound = await b.bind(code); assert.equal(bound.ok, true); assert.equal(bound.value.pool.referral.invited, true);
  assert.equal((await b.bind(code)).error.code, 'REF_ALREADY');
  assert.equal((await a.read()).pool.referral.referees, 1);
  await b.wallet(); const codeB = (await b.read()).pool.referral.code;
  assert.equal((await a.bind(codeB)).error.code, 'REF_CYCLE', 'A cannot join under its own referee');
  tick((POOL.refBindHours + 1) * 3600000); const late = await player(); tick(1000);
  const old = await player(); assert.equal((await old.bind(code)).ok, true, 'a fresh account still binds');
  assert.equal(late.v.pool.referral.invited, false);
}));

test('a referral bonus starts once the referee has a wallet and 3 goals, and comes out of the same block', async () => pool(async ({ player, tick, db }) => {
  const a = await player(); await a.wallet(); const code = (await a.read()).pool.referral.code;
  const b = await player(); assert.equal((await b.bind(code)).ok, true);
  // a crowd of wallet miners; set in the database because wallet sign-in is limited to 40 a minute per address
  const others = await Promise.all(Array.from({ length: 60 }, () => player()));
  for (const o of others) db.prepare('UPDATE accounts SET wallet=? WHERE id=?').run(Wallet.createRandom().address.toLowerCase(), o.v.account.id);
  tick(61000); await a.read();
  const row = id => db.prepare('SELECT * FROM pool_accounts WHERE account_id=?').get(id);
  assert.equal(row(a.v.account.id).ref_weight, 0, 'guest referee does not count');
  await b.wallet(); tick(60000); await a.read(); assert.equal(row(a.v.account.id).ref_weight, 0, 'wallet but no goals yet');
  db.prepare("UPDATE lab_states SET body=json_set(body,'$.q',3) WHERE account_id=?").run(b.v.account.id);
  tick(60000); const v = await a.read(), ra = row(a.v.account.id), rb = row(b.v.account.id), state = db.prepare('SELECT * FROM pool_state').get();
  near(ra.ref_weight, POOL.refShare * rb.weight); assert.ok(ra.ref_earned > 0); assert.equal(v.pool.referral.refWeight, ra.ref_weight);
  // the bonus is a share of this block, not extra emission
  const paid = db.prepare('SELECT SUM(last_reward) AS n FROM pool_accounts WHERE last_block=?').get(state.last_block).n;
  assert.ok(paid <= emission(state.remaining + paid, 60) * (1 + 1e-9));
  assert.ok(others.length === 60);
}));

test('guests play but do not mine; a wallet mines from its next block, without cashing in the guest time', async () => pool(async ({ player, tick, db }) => {
  const guest = await player(), miner = await player(); await miner.wallet();
  const row = id => db.prepare('SELECT hs_mark,weight,mined FROM pool_accounts WHERE account_id=?').get(id);
  assert.equal(guest.v.pool.walletRequired, true); assert.equal(guest.v.pool.rate, 0); assert.equal(guest.v.pool.weight, 0);
  assert.ok(guest.v.pool.rateWithWallet > 0, 'the panel can show what a wallet would mine');
  assert.equal((await miner.read()).pool.walletRequired, false);
  for (let i = 0; i < 10; i++) { tick(61000); await guest.read(); await miner.read(); }
  const g = await guest.read(), m = await miner.read();
  assert.equal(g.pool.mined, 0, 'ten blocks as a guest mine nothing'); assert.equal(g.pool.rate, 0);
  assert.ok(m.pool.mined > 0); assert.equal(m.pool.miners, 1, 'a guest is not counted as a miner');
  const before = row(guest.v.account.id); assert.equal(before.weight, 0); assert.ok(before.hs_mark > 0, 'guest work moves the mark');
  await guest.wallet(); tick(61000); await miner.read(); const after = await guest.read(), now = row(guest.v.account.id);
  assert.equal(after.pool.walletRequired, false); assert.ok(after.pool.mined > 0, 'mines once signed in');
  near(now.weight, (now.hs_mark - before.hs_mark) / 61); assert.equal(after.pool.miners, 2);
}));

test('switching to AI rates: a row from before has no ds_mark and starts from its counter, old work is never cashed in', async () => pool(async ({ player, tick, db }) => {
  const m = await player(); await m.wallet(); tick(61000); await m.read();
  const row = () => db.prepare('SELECT * FROM pool_accounts WHERE account_id=?').get(m.v.account.id), first = row();
  // as on the servers before 16.10.2026: no ds_mark, an old hash-seconds counter far above the new units
  db.prepare('UPDATE pool_accounts SET ds_mark=NULL, hs_mark=0 WHERE account_id=?').run(m.v.account.id);
  db.prepare("UPDATE lab_states SET body=json_set(body,'$.hs',json_extract(body,'$.hs')+1e9) WHERE account_id=?").run(m.v.account.id);
  tick(60000); const v = await m.read(), mid = row();
  near(v.pool.mined, first.mined, 1e-12); assert.equal(mid.last_reward, 0, 'the first block after the switch pays nothing for the old counter');
  assert.equal(mid.ds_mark, mid.hs_mark); assert.ok(mid.ds_mark > 1e9);
  tick(60000); const next = await m.read(); assert.ok(next.pool.mined > first.mined, 'then mines at its AI rate again');
  near(next.pool.mined - first.mined, row().weight * 60);
}));
