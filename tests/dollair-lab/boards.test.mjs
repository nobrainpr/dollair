/** Leaderboards (M4): farm power board, weekly USDG deposits, the purchase feed, nicknames, hiding and the place history. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLabServer } from '../../server/dollair-lab/index.mjs';
import { openLabStore } from '../../server/dollair-lab/store.mjs';
import { farmPower } from '../../src/dollair-lab/domain.js';
import { legacyDomain } from './legacy-fixture.mjs';

const ORIGIN = 'http://127.0.0.1:18951';
async function boards(run) {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-boards-'));
  let time = Date.parse('2026-10-21T09:00:00Z'), serial = 0;
  const runtime = await startLabServer({ domain: legacyDomain, dbPath: join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, now: () => time, rateLimit: 100000, poolTimer: false });
  const player = async () => {
    const c = { cookie: '', v: null };
    const call = async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`, { method: body ? 'POST' : 'GET',
        headers: { ...(body ? { Origin: ORIGIN, 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) c.cookie = set.split(';')[0];
      const j = await res.json(); if (j.value?.account) c.v = j.value; return j;
    };
    c.call = call;
    c.run = async (type, payload = {}) => { const r = await call('command', { accountId: c.v.account.id, epoch: c.v.epoch, revision: c.v.revision, id: `boards.intent.${++serial}`, type, payload }); assert.equal(r.ok, true, type + ' ' + JSON.stringify(r.error)); return r.value; };
    c.boards = async () => { const r = await call('boards'); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; };
    c.profile = (nick, hidden = false) => call('profile', { nick, hidden });
    await call('session'); return c;
  };
  let order = 0;
  /** A verified on-chain payment, straight through the store as payments.mjs would grant it. */
  const buy = (c, type, id, cents) => {
    const orderId = '0x' + (++order).toString(16).padStart(64, '0'), amount = String(cents * 10000);
    assert.equal(runtime.store.openOrder(c.v.account.id, { orderId, type, id, item: '0x' + '0'.repeat(64), amount, chainId: 46630, store: '0x' + '1'.repeat(40), fromBlock: 1, ttl: 600000 }).ok, true);
    const r = runtime.store.grantOrder(c.v.account.id, orderId, { txHash: '0x' + 'a'.repeat(64), buyer: '0x' + '2'.repeat(40), amount }); assert.equal(r.ok, true, JSON.stringify(r.error));
  };
  try { await run({ player, buy, tick: ms => { time += ms; }, store: runtime.store, db: runtime.store.db }); } finally { await runtime.close(); await rm(dir, { recursive: true, force: true }); }
}

test('verified store price decides the upgrade bonus for packs over 50 USDG, including old purchases', async () => boards(async ({ player, buy, store, db }) => {
  const atThreshold = await player(), above = await player();
  buy(atThreshold, 'shop.pack', 'dc', 5000);
  buy(above, 'shop.pack', 'dc', 5001);
  const stateOf = c => store.view(c.v.account.id).state;
  assert.equal(stateOf(atThreshold).packProgression, false);
  assert.equal(stateOf(above).packProgression, true);
  const old = stateOf(above);
  delete old.packProgression;
  old.lv = {gpu:0,rack:0,power:0,cool:0};
  old.army.tier.printer = 0;
  db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(old), above.v.account.id);
  await above.boards();
  assert.equal(stateOf(above).packProgression, true);
  assert.equal(stateOf(above).lv.gpu, 5);
  assert.equal(stateOf(above).army.tier.printer, 3);
}));

test('farm power ranks every player; equal farms share a place, an empty farm is not ranked', async () => boards(async ({ player }) => {
  const a = await player(), b = await player(), c = await player();
  await b.run('gpu.install', { rackId: 1, t: 0 });
  const seen = await a.boards(), f = seen.farmers;
  assert.equal(f.players, 3); assert.equal(f.size, 500);
  assert.deepEqual(f.top.map(r => r.rank), [1, 2, 2]);
  assert.equal(f.top[0].num, (await b.boards()).profile.num);
  assert.ok(f.top[0].power > f.top[1].power);
  assert.equal(f.top.filter(r => r.me).length, 1); assert.equal(f.me.rank, 2);
  assert.ok(!JSON.stringify(seen).includes('0x'), 'no wallet address on a board');
  await c.run('progress.reset', { confirmed: true });
  const after = await c.boards();
  assert.equal(after.farmers.players, 2); assert.equal(after.farmers.me, null);
  assert.deepEqual(after.profile, { num: 3, nick: null, hidden: false });
}));

test('farm power counts racks and warehouse GPUs, never the shift or a breakdown', () => {
  const s = legacyDomain.createState(0), base = farmPower(s);
  assert.ok(base > 0);
  s.objs[0].alarm = true; s.shiftUntil = 99; assert.equal(farmPower(s), base);
  s.inv.push({ t: 0, L: 1 }); assert.ok(farmPower(s) > base);
});

test('a nickname is one alphabet, unique and never a link or an address; a hidden player keeps the place without a name', async () => boards(async ({ player }) => {
  const a = await player(), b = await player();
  for (const bad of ['ab', 'a'.repeat(17), 'site.com', 'P\u0430vel', '0xAbC123', 'admin_1', 'Player421', 'two words'])
    assert.equal((await a.profile(bad)).error.code, 'NICK_INVALID', bad);
  assert.equal((await a.profile('Farmer_7')).ok, true);
  assert.equal((await b.profile('farmer_7')).error.code, 'NICK_TAKEN');
  assert.equal((await b.profile('Miner42')).value.nick, 'Miner42');
  assert.equal((await a.call('profile', { nick: 'Ok_name' })).error.code, 'REQUEST_INVALID');
  let row = (await b.boards()).farmers.top.find(r => !r.me);
  assert.equal(row.nick, 'Farmer_7'); assert.equal(row.hidden, false);
  assert.deepEqual((await a.profile('Farmer_7', true)).value, { num: 1, nick: 'Farmer_7', hidden: true });
  row = (await b.boards()).farmers.top.find(r => !r.me);
  assert.deepEqual(Object.keys(row).sort(), ['hidden', 'power', 'rank']);
  const own = (await a.boards()).farmers.top.find(r => r.me);
  assert.equal(own.nick, 'Farmer_7'); assert.equal(own.hidden, true);
  assert.equal((await a.profile(null)).value.nick, null);
}));

test('the feed shows the place before and after a purchase; weekly deposits restart on Monday UTC', async () => boards(async ({ player, buy, tick }) => {
  const a = await player(), b = await player();
  await a.run('gpu.install', { rackId: 1, t: 0 });
  assert.equal((await b.boards()).farmers.me.rank, 2);
  buy(b, 'shop.pack', 'dc', 4999);
  let seen = await a.boards();
  assert.deepEqual(seen.feed.map(e => [e.type, e.itemId, e.usdg, e.before, e.after, e.num]), [['shop.pack', 'dc', 49.99, 2, 1, 2]]);
  assert.equal(seen.farmers.top[0].num, 2);
  assert.deepEqual(seen.deposits.top.map(r => [r.rank, r.usdg, r.num]), [[1, 49.99, 2]]);
  assert.equal(seen.deposits.me, null);
  assert.equal(new Date(seen.deposits.from).toISOString(), '2026-10-19T00:00:00.000Z');
  buy(a, 'shop.upgrade', 'accel', 99); buy(a, 'shop.upgrade', 'auto', 499);
  seen = await a.boards();
  assert.deepEqual(seen.deposits.me, { rank: 2, usdg: 5.98 });
  assert.equal(seen.feed[0].itemId, 'auto'); assert.equal(seen.feed[0].before, seen.feed[0].after);
  tick(6 * 86400000);
  seen = await a.boards();
  assert.equal(seen.deposits.top.length, 0, 'a new week starts empty'); assert.equal(seen.feed.length, 3, 'the feed keeps the last purchases');
}));

test('places are logged at most hourly and only when they change; a guest that moved into another account leaves', async () => boards(async ({ player, tick, store, db }) => {
  const a = await player(), b = await player();
  const log = () => db.prepare("SELECT account_id,rank FROM board_ranks WHERE board='farmers' ORDER BY at,account_id").all().map(r => ({ ...r }));
  store.poolSweep(); assert.equal(log().length, 2);
  await b.run('gpu.install', { rackId: 1, t: 0 });
  tick(60000); store.poolSweep(); assert.equal(log().length, 2, 'not within the hour');
  tick(3600000); store.poolSweep();
  assert.deepEqual(log().slice(2), [{ account_id: a.v.account.id, rank: 2 }]);
  const g = await player(), guest = g.v.account.id; assert.equal((await g.boards()).farmers.players, 3);
  tick(3600000); store.poolSweep();
  const { value: { code } } = await a.call('link/create', {});
  assert.equal((await g.call('link/claim', { code })).ok, true);
  assert.equal((await g.boards()).farmers.players, 2);
  tick(3600000); store.poolSweep();
  assert.deepEqual(db.prepare('SELECT rank FROM board_ranks WHERE account_id=? ORDER BY at').all(guest).map(r => r.rank), [2, null]);
}));

test('players from before the boards get numbers in join order and their farm power', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-boards-old-')), dbPath = join(dir, 'lab.sqlite');
  let time = Date.parse('2026-10-20T09:00:00Z');
  try {
    let store = openLabStore({ dbPath, domain: legacyDomain, epoch: legacyDomain.LAB_EPOCH, now: () => time });
    const ids = [];
    for (let i = 0; i < 3; i++) { const s = store.authenticate(null, true); store.session(s); ids.push(s.accountId); time += 1000; }
    store.db.exec('DELETE FROM board_power; DELETE FROM lab_players; DELETE FROM board_state;');
    store.close();
    store = openLabStore({ dbPath, domain: legacyDomain, epoch: legacyDomain.LAB_EPOCH, now: () => time });
    assert.deepEqual(store.db.prepare('SELECT account_id FROM lab_players ORDER BY num').all().map(r => r.account_id), ids);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM board_power WHERE power>0').get().n, 3);
    store.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('M12: Genesis Lab sells to 30 accounts, an open order holds a slot for 15 min, a late payment is still granted', async () => boards(async ({ player, buy, tick, store }) => {
  const ps = []; for (let i = 0; i < 31; i++) ps.push(await player());
  const open = (c, n) => store.openOrder(c.v.account.id, { orderId: '0x' + ('f' + n).padStart(64, '0'), type: 'shop.pack', id: 'genesis', item: '0x' + '0'.repeat(64), amount: '199990000', chainId: 46630, store: '0x' + '1'.repeat(40), fromBlock: 1, ttl: 7200000 });
  for (const c of ps.slice(0, 29)) buy(c, 'shop.pack', 'genesis', 19999);
  assert.deepEqual((await ps[0].call('session')).value.limited.genesis, { limit: 30, sold: 29, left: 1 });
  const held = open(ps[29], 1); assert.equal(held.ok, true); assert.equal(held.value.order.expiresAt - held.value.order.createdAt, 15 * 60000);
  assert.equal(open(ps[30], 2).error.code, 'SOLD_OUT');
  assert.equal(open(ps[29], 3).value.reused, true, 'the holder keeps its own order');
  tick(15 * 60000 + 1);
  assert.equal(open(ps[30], 4).ok, true, 'an expired hold frees the slot');
  const late = store.grantOrder(ps[29].v.account.id, held.value.order.id, { txHash: '0x' + 'b'.repeat(64), buyer: '0x' + '2'.repeat(40), amount: '199990000' });
  assert.equal(late.value.result.status, 'granted'); assert.equal(late.value.limited.genesis.sold, 30);
  assert.equal(late.value.state.frost, true); assert.ok(['founder', 'genesis'].every(k => late.value.state.skins.includes(k)));
}));

test('M12: earlier Hyperscaler buyers are founders; the Founder Wall, founder farms, Genesis board and badges', async () => boards(async ({ player, buy, store }) => {
  const a = await player(), b = await player(), c = await player();
  buy(a, 'shop.pack', 'hyper', 9999); buy(b, 'shop.pack', 'genesis', 19999); await c.profile('Kit', true);
  buy(c, 'shop.pack', 'hyper', 9999);
  const seen = await a.boards(), F = seen.founders;
  assert.deepEqual(F.wall.map(r => [r.n, r.genesis, r.num ?? null]), [[1, false, seen.profile.num], [2, true, (await b.boards()).profile.num], [3, false, null]]);
  assert.equal(F.wall[2].hidden, true); assert.equal(F.farms.length, 3); assert.equal(F.genesis.length, 1); assert.equal(F.genesis[0].badge, 'genesis');
  assert.deepEqual(F.stock.hyper, { limit: 250, sold: 2, left: 248 });
  assert.equal(seen.profile.badge, 'founder'); assert.equal(seen.feed[0].hidden, true); assert.equal(seen.feed[1].badge, 'genesis');
  assert.equal(store.openOrder(a.v.account.id, { orderId: '0x' + 'e'.repeat(64), type: 'shop.pack', id: 'hyper', item: '0x' + '0'.repeat(64), amount: '99990000', chainId: 46630, store: '0x' + '1'.repeat(40), fromBlock: 1, ttl: 600000 }).error.code, 'ALREADY_OWNED');
}));

test('M14: series S1 counts units, holds one for an open order, numbers GPUs in sale order and caps an account at 3', async () => boards(async ({ player, buy, tick, store, db }) => {
  const [a, b] = [await player(), await player()];
  const open = (c, n) => store.openOrder(c.v.account.id, { orderId: '0x' + ('e' + n).padStart(64, '0'), type: 'shop.upgrade', id: 'gpu-s1', item: '0x' + '0'.repeat(64), amount: '9990000', chainId: 46630, store: '0x' + '1'.repeat(40), fromBlock: 1, ttl: 7200000 });
  for (let n = 0; n < 3; n++) buy(a, 'shop.upgrade', 'gpu-s1', 999);
  const v = (await a.call('session')).value;
  assert.deepEqual(v.limited['gpu-s1'], { limit: 500, sold: 3, left: 497 });
  assert.deepEqual(v.state.inv.filter(g => g.ser).map(g => g.no), [1, 2, 3]);
  assert.equal(open(a, 1).error.code, 'SERIES_LIMIT');
  const held = open(b, 2); assert.equal(held.ok, true); assert.equal(held.value.order.expiresAt - held.value.order.createdAt, 15 * 60000);
  assert.equal((await a.call('session')).value.limited['gpu-s1'].left, 496, 'an open order holds a unit');
  tick(15 * 60000 + 1); assert.equal((await a.call('session')).value.limited['gpu-s1'].left, 497);
  const late = store.grantOrder(b.v.account.id, held.value.order.id, { txHash: '0x' + 'c'.repeat(64), buyer: '0x' + '2'.repeat(40), amount: '9990000' });
  assert.equal(late.value.result.status, 'granted'); assert.equal(late.value.state.inv.find(g => g.ser).no, 4);
  const add = db.prepare("INSERT INTO lab_payments(order_id,account_id,epoch,type,item_id,item,amount,chain_id,store,from_block,status,created_at,expires_at) VALUES(?,?,?,'shop.upgrade','gpu-s1','x','1',1,'s',1,'granted',0,0)");
  for (let n = 0; n < 496; n++) add.run('0x' + ('d' + n).padStart(64, '0'), a.v.account.id, a.v.epoch);
  const c = await player(); assert.equal((await c.call('session')).value.limited['gpu-s1'].left, 0); assert.equal(open(c, 3).error.code, 'SOLD_OUT');
}));

test('E05 (26.10.2026): a client tx hash alone never holds a limited slot; a payment seen on chain renews the hold, at most 24 h', async () => boards(async ({ player, buy, tick, store }) => {
  const ps = []; for (let i = 0; i < 32; i++) ps.push(await player());
  const open = (c, n) => store.openOrder(c.v.account.id, { orderId: '0x' + ('a' + n).padStart(64, '0'), type: 'shop.pack', id: 'genesis', item: '0x' + '0'.repeat(64), amount: '199990000', chainId: 46630, store: '0x' + '1'.repeat(40), fromBlock: 1, ttl: 7200000 });
  for (const c of ps.slice(0, 29)) buy(c, 'shop.pack', 'genesis', 19999);
  const fake = open(ps[29], 1); assert.equal(fake.ok, true);
  store.attachTx(ps[29].v.account.id, fake.value.order.id, '0x' + 'f'.repeat(64));
  assert.equal(open(ps[30], 2).error.code, 'SOLD_OUT');
  tick(15 * 60000 + 1);
  const next = open(ps[30], 3); assert.equal(next.ok, true, 'a hash nobody paid with no longer holds the slot past 15 min');
  assert.equal(open(ps[29], 4).value.reused, true, 'the hash still keeps its own order open for the buyer');
  store.attachTx(ps[30].v.account.id, next.value.order.id, '0x' + 'e'.repeat(64));
  for (let n = 0; n < 6; n++) { tick(10 * 60000); store.holdOrder(ps[30].v.account.id, next.value.order.id); }
  assert.equal(open(ps[31], 5).error.code, 'SOLD_OUT', 'a payment confirming on chain keeps its slot');
  for (let n = 0; n < 150; n++) { tick(10 * 60000); store.holdOrder(ps[30].v.account.id, next.value.order.id); }
  assert.equal(open(ps[31], 6).ok, true, 'never past 24 h from the order');
}));
