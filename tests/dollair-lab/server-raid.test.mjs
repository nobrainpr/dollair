/** Raids (M7, M7.1 breach) through the real HTTP server: targets, a won raid moving mined CC once, shield, revenge, the sweep. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { startLabServer } from '../../server/dollair-lab/index.mjs';
import { legacyDomain } from './legacy-fixture.mjs';
import { deployable } from '../../src/dollair-lab/breach.js';
import { execute } from '../../src/dollair-lab/domain.js';

const ORIGIN = 'http://127.0.0.1:18952', DAY = 864e5, HOUR = 36e5;
const near = (a, b, e = 1e-8) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
async function raids(run) {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-raid-'));
  let time = Date.parse('2026-10-21T09:00:00Z'), serial = 0;
  const runtime = await startLabServer({ domain: legacyDomain, dbPath: join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, now: () => time, rateLimit: 100000, poolTimer: false, testSpeeds: true });
  const db = runtime.store.db;
  const player = async () => {
    const c = { cookie: '', v: null };
    const call = async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`, { method: body ? 'POST' : 'GET',
        headers: { ...(body ? { Origin: ORIGIN, 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) c.cookie = set.split(';')[0];
      const j = await res.json(); if (j.value?.account) c.v = j.value; return j;
    };
    c.read = async () => (await call('state')).value;
    c.try = (type, payload = {}) => call('command', { accountId: c.v.account.id, epoch: c.v.epoch, revision: c.v.revision, id: `raid.intent.${++serial}`, type, payload });
    c.run = async (type, payload = {}) => { const r = await c.try(type, payload); assert.equal(r.ok, true, type + ' ' + JSON.stringify(r.error)); return r.value; };
    c.boards = async () => call('boards');
    c.raids = async () => { const r = await call('raids'); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; };
    await call('session'); await c.run('demo.unlockArena'); c.num = (await call('boards')).value.profile.num; return c;
  };
  // test-only: a farm's saved state written straight into the database, as if it had played that far
  const edit = (c, fn) => { const id = c.v.account.id, s = JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(id).body); fn(s); db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(s), id); };
  const row = id => db.prepare('SELECT * FROM lab_raids WHERE id=?').get(id);
  try { await run({ player, edit, row, db, store:runtime.store, now: () => time, tick: ms => { time += ms; } }); } finally { await runtime.close(); await rm(dir, { recursive: true, force: true }); }
}
const cells = m => { const out = []; for (let j = 0; j < m.D; j++) for (let i = 0; i < m.W; i++) if (deployable(m, i, j)) out.push([i, j]); return out; };
// lands the whole camp (the bulldozer, drone and radio operator first, then mini-bots round the edge) and lets the breach run to its end
async function attack(p, tick) {
  let v = await p.read(), m = v.state.match; const at = cells(m); let n = 0;
  for (const unit of ['loader', 'drone', 'radio']) while (m.army.camp[unit] > 0) { const [i, j] = at[n++ % at.length]; m = (await p.run('raid.deploy', { unit, i, j })).state.match; tick(300); }
  while (m.army.camp.scrap > 0) { const [i, j] = at[n++ % at.length]; m = (await p.run('raid.deploy', { unit: 'scrap', i, j, n: Math.min(5, m.army.camp.scrap) })).state.match; tick(300); }
  for (let k = 0; k < 400; k++) { tick(500); v = await p.read(); if (!v.state.match || v.state.match.settled) return v; }
  throw new Error('breach did not finish');
}

test('raid army selection persists over HTTP and the server takes only selected robots',async()=>raids(async({player})=>{
 const a=await player(),before=structuredClone(a.v.state.army.camp);
 await a.run('army.loadout',{camp:{scrap:2}});assert.equal((await a.read()).state.army.loadout.scrap,2);
 assert.equal((await a.try('army.loadout',{camp:{scrap:999}})).error.code,'INVALID_ARGUMENT');
 assert.equal((await a.try('raid.start',{find:true,camp:{scrap:999}})).error.code,'RAID_UNAVAILABLE');
 const raid=await a.run('raid.start',{find:true});assert.equal(raid.state.match.army.camp.scrap,2);assert.equal(raid.state.match.army.camp.loader,0);assert.equal(raid.state.army.camp.scrap,before.scrap-2);assert.equal(raid.state.army.camp.loader,before.loader);
 await a.run('raid.next');assert.equal(a.v.state.match.army.camp.scrap,2);await a.run('raid.surrender');assert.deepEqual(a.v.state.army.camp,before);
 await a.run('arena.end');await a.run('army.loadout',{camp:{}});assert.equal((await a.try('raid.start',{find:true})).error.code,'ARMY_EMPTY');
}));

test('deck over HTTP instantly refits ready places, saves future stock and guards changes during a raid',async()=>raids(async({player,tick})=>{
 const a=await player(),before=a.v.state.army.camp,places=before.scrap+before.loader*5;
 await a.run('army.deck',{camp:{loader:Math.floor(places/5),scrap:places%5}});
 assert.equal(a.v.state.army.camp.loader,Math.floor(places/5));assert.equal(a.v.state.army.q.length,0);assert.equal(a.v.state.army.auto,true);
 await a.run('army.deck',{camp:{loader:Math.floor(places/5)+1,scrap:places%5}});
 assert.deepEqual((await a.read()).state.army.q,['loader']);
 tick(201000);await a.read();assert.equal(a.v.state.army.camp.loader,Math.floor(places/5)+1);assert.equal(a.v.state.army.q.length,0);
 await a.run('raid.start',{find:true});assert.equal((await a.try('army.deck',{camp:{scrap:1}})).error.code,'ARENA_BUSY');
 await a.run('raid.surrender');await a.run('arena.end');assert.ok(a.v.state.army.deck.loader>0);
 assert.equal((await a.try('army.deck',{camp:{printer:1}})).error.code,'ROBOT_LOCKED');
}));

test('raids over HTTP: a won raid moves mined CC from the defender to the raider once, then shield, once a day and revenge', async () => raids(async ({ player, edit, row, tick }) => {
  const a = await player(), b = await player(), c = await player();
  assert.deepEqual((await a.raids()).targets, [], 'newcomers are safe');
  assert.equal((await a.try('raid.start', { target: b.num })).error.code, 'RAID_PROTECTED');
  tick(3 * DAY + HOUR); for (const p of [a, b, c]) await p.read();
  // a sharper raider (its model almost at the next level) against a farm holding 1000 mined CC
  edit(a, s => { s.tp = 18000; s.raid.mined = 600; }); edit(b, s => { s.cc = 1000; s.raid.mined = 1000; });
  assert.equal((await a.try('raid.start', { target: a.num })).error.code, 'RAID_SELF');
  const board = await a.raids(), t = board.targets.find(x => x.num === b.num);
  assert.deepEqual(Object.keys(t).sort(), ['cups', 'held', 'loot', 'lvl', 'name', 'num', 'power', 'win']); assert.deepEqual([t.cups, t.win], [0, 30]); assert.equal(t.held, 1000); assert.equal(t.loot, 50); assert.equal(t.name, '#' + b.num); assert.equal(board.today, 0);
  assert.ok(board.targets.length <= 3 && board.targets.every(x => x.num !== a.num));

  // M7.1: the raid is played on b's own lab, snapshotted at the start; scouting spends nothing
  const started = await a.run('raid.start', { target: b.num }), m = started.state.match, lab = (await b.read()).state.objs;
  assert.equal(m.mode, 'breach'); assert.equal(m.phase, 'scout'); assert.equal(m.op.name, '#' + b.num); assert.equal(m.raid.plan, 50); assert.equal(m.seed, 0); assert.match(m.commit, /^[0-9a-f]{64}$/);
  assert.deepEqual(m.ms.map(o => [o.id, o.k, o.i, o.j]), lab.map(o => [o.id, o.k, o.i, o.j]));
  assert.equal(started.state.raid.n, 0); near(started.state.usdg, 10000); assert.equal(m.raid.held, 1000);
  assert.equal((await c.try('raid.start', { target: b.num })).error.code, 'RAID_BUSY', 'one raid on a farm at a time');
  const done = await attack(a, tick), last = done.state.pvp.hist[0], res = done.state.match.res;
  assert.equal(done.state.raid.n, 1, 'the first robot spent the attempt');
  assert.equal(res.stars, 3); assert.equal(res.share, 1); assert.equal(done.state.match.winner, 'me'); assert.equal(done.state.match.raid.loot, 50); assert.equal(last.loot, 50);
  // the league bonus is new CC on top of the loot: Rusty, 3★, the first win of a streak
  const bonus = done.state.match.raid.bonus; assert.ok(bonus >= 5); assert.equal(last.bonus, bonus);
  near(done.state.cc, started.state.cc + 50 + bonus, 1e-6);
  assert.equal(createHash('sha256').update(`${last.offer}:${last.seed}`).digest('hex'), m.commit, 'revealed seed matches the commitment');
  const r = row(last.offer); assert.equal(r.status, 'won'); assert.equal(r.loot, 50); assert.deepEqual([r.stars, r.pct], [3, 100]);
  // M7.2 cups: three stars win the whole offer; the defender cannot go below zero
  assert.equal(done.state.pvp.cups, 30); assert.equal(last.cups, 30); assert.equal(r.cups, 30);
  const robbed = await b.read(); assert.deepEqual({ ...robbed.state.raid.log[0], at: 0 }, { id: last.offer, by: '#' + a.num, cc: 50, at: 0, stars: 3, pct: 100, cups: 0 });
  assert.ok(robbed.state.cc < 1000 - 40 && robbed.state.raid.mined < 1000 - 40);
  await a.read(); near((await a.read()).state.cc, done.state.cc, 1e-6); // paid once

  // the defender is shielded, sees the raid and may take revenge once, outside the daily five
  assert.equal((await c.try('raid.start', { target: b.num })).error.code, 'RAID_SHIELD');
  const bb = await b.raids();
  assert.equal(bb.shieldUntil, r.settled_at + 4 * HOUR); assert.equal(bb.lost, 50); assert.equal(bb.defense[0].status, 'won'); assert.equal(bb.defense[0].name, '#' + a.num); assert.equal(bb.defense[0].stars, 3);
  assert.equal(bb.revenge.length, 1); assert.equal(bb.revenge[0].took, 50); assert.equal(bb.revenge[0].blocked, null); assert.ok(bb.revenge[0].loot >= 1);
  await a.run('arena.end');
  // leaving in scouting keeps the revenge; one robot uses it
  await b.run('raid.start', { revenge: bb.revenge[0].raid }); await b.run('raid.surrender'); await b.run('arena.end');
  assert.equal((await b.raids()).revenge.length, 1);
  const rv = await b.run('raid.start', { revenge: bb.revenge[0].raid }), door = cells(rv.state.match)[0];
  assert.equal(rv.state.match.raid.revenge, true); assert.equal(rv.state.raid.n, 0);
  await b.run('raid.deploy', { unit: 'scrap', i: door[0], j: door[1] }); assert.equal((await b.read()).state.raid.n, 0, 'revenge is on top of the day');
  await b.run('raid.surrender'); await b.run('arena.end');
  assert.equal((await b.try('raid.start', { revenge: bb.revenge[0].raid })).error.code, 'RAID_REVENGE_USED'); assert.equal((await b.raids()).revenge.length, 0);

  // after the shield another farm may raid it; the same raider waits a day
  tick(4 * HOUR + 60000);
  assert.ok((await c.raids()).targets.some(x => x.num === b.num));
  await a.read(); assert.equal((await a.try('raid.start', { target: b.num })).error.code, 'RAID_AGAIN');
}));

test('a raid nobody finished is settled by the sweep; forged, unknown and out-of-range targets are refused', async () => raids(async ({ player, edit, row, tick }) => {
  const a = await player(), b = await player(), c = await player();
  tick(3 * DAY + HOUR); for (const p of [a, b, c]) await p.read();
  edit(b, s => { s.cc = 1000; s.raid.mined = 1000; }); edit(c, s => { for (let i = 0; i < 20; i++) s.inv.push({ t: 1, L: 10 }); });
  const forged = await a.try('raid.start', { target: { id: 'raid-ffffffffffffffff', name: 'x', seed: 1, lvl: 0, prog: 0, loot: 1e9, revenge: false } });
  assert.equal(forged.error.code, 'RAID_UNAVAILABLE'); assert.equal(forged.value.state.match, null);
  assert.equal((await a.try('raid.start', { target: 99999 })).error.code, 'RAID_TARGET_GONE');
  assert.equal((await a.try('raid.start', { target: c.num })).error.code, 'RAID_RANGE');
  assert.equal((await a.try('raid.start', { revenge: 'raid-' + '0'.repeat(32) })).error.code, 'RAID_REVENGE_OVER');
  // a closed tab: the robots already in play the breach out, the defender hears of it
  const started = await a.run('raid.start', { target: b.num }), id = started.state.match.offer, door = cells(started.state.match)[0];
  await a.run('raid.deploy', { unit: 'loader', i: door[0], j: door[1] }); await a.run('raid.deploy', { unit: 'scrap', i: door[0], j: door[1], n: 5 });
  tick(5 * 60000); await b.raids();
  const r = row(id); assert.ok(['won', 'lost'].includes(r.status)); assert.equal(r.loot, (await b.read()).state.raid.log[0].cc);
  const robbed = await b.read(); assert.equal(robbed.state.raid.log.length, 1); assert.equal(robbed.state.raid.log[0].stars, r.stars);
  // left in scouting: void, nothing spent, the defender is not told
  tick(DAY); await a.read(); edit(b, s => { s.cc = 1000; s.raid.mined = 1000; });
  await a.run('arena.end'); const idle = await a.run('raid.start', { target: b.num }); tick(5 * 60000); await b.raids();
  assert.equal(row(idle.state.match.offer).status, 'void'); assert.equal((await b.read()).state.raid.log.length, 1); assert.equal((await a.raids()).today, 0);
}));

test('a breach with no stars still takes what it broke, without a shield; the defender may take revenge', async () => raids(async ({ player, edit, row, tick }) => {
  const a = await player(), b = await player(), c = await player();
  tick(3 * DAY + HOUR); for (const p of [a, b, c]) await p.read();
  edit(b, s => { s.cc = 1000; s.raid.mined = 1000; });
  const started = await a.run('raid.start', { target: b.num }), m = started.state.match;
  // one scrapbot from the doorway chips the rack, then the raider gives up
  await a.run('raid.deploy', { unit: 'scrap', i: 8, j: 0 }); tick(8000); await a.read();
  const done = (await a.run('raid.surrender')).state, res = done.match.res, r = row(m.offer);
  assert.equal(res.stars, 0); assert.ok(res.share > 0); assert.equal(r.status, 'lost'); assert.equal(r.loot, Math.floor(50 * res.share)); assert.ok(r.loot >= 1);
  near(done.cc, started.state.cc + r.loot + done.raid.mined - started.state.raid.mined, 1e-6); assert.equal(done.pvp.l, 1);
  const bb = await b.raids(); assert.equal(bb.shieldUntil, 0, 'no star, no shield'); assert.equal(bb.lost, r.loot); assert.equal(bb.revenge.length, 1); assert.equal(bb.defense[0].stars, 0);
  assert.notEqual((await c.try('raid.start', { target: b.num })).error?.code, 'RAID_SHIELD');
}));

test('the first raids of the search are bot farms with a random simple lab; a bot cannot be picked by hand', async () => raids(async ({ player, edit, row, tick }) => {
  const a = await player(), board = await a.raids();
  assert.equal(board.bots, undefined); assert.equal(board.botsLeft, 3);
  assert.equal((await a.try('raid.start', { bot: 0 })).error.code, 'RAID_UNAVAILABLE');
  edit(a, s => { s.tp = 18000; });
  const started = await a.run('raid.start', { find: true }), m = started.state.match;
  assert.equal(m.raid.bot, true); assert.equal(m.op.name, 'bot:rust'); assert.ok(m.raid.plan >= 10); assert.equal(started.state.raid.n, 0);
  assert.equal(m.dc, 1); assert.equal(m.ms.length, 10, 'the rusty farm lab: core, terminal, 4 racks, 2 power, 2 cooling');
  assert.equal(row(m.offer), undefined, 'no raid row: nobody is robbed');
  const done = await attack(a, tick), loot = Math.floor(m.raid.plan * done.state.match.res.share);
  assert.equal(done.state.match.winner, 'me'); assert.equal(done.state.raid.n, 1); near(done.state.cc, started.state.cc + loot + (done.state.match.raid.bonus ?? 0) + done.state.raid.mined - started.state.raid.mined, 1e-6); assert.ok(done.state.match.raid.bonus >= 5, 'a bot raid has the league bonus too'); assert.equal(done.state.pvp.hist[0].loot, loot);
  const after = await a.raids(); assert.ok(after.newUntil > 0, 'a bot raid keeps newcomer protection'); assert.equal(after.today, 1); assert.equal(after.botsLeft, 2);
}));

test('bot search stops at Silver, including the first raids and empty higher leagues', async () => raids(async ({ player, edit }) => {
  const a = await player();
  for (const cups of [400, 1000, 2000, 3200]) for (const n of [0, 3]) {
    edit(a, s => { s.pvp.cups = s.pvp.cupsBest = cups; s.pvp.n = n; });
    assert.equal((await a.raids()).botsLeft, 0);
    const before = await a.read();
    assert.equal((await a.try('raid.start', { find: true })).error.code, 'RAID_NO_TARGETS');
    const after = await a.read(); assert.equal(after.state.match, null);
    near(after.state.cc, before.state.cc + after.state.raid.mined - before.state.raid.mined, 1e-6);
    assert.deepEqual(after.state.army.camp, before.state.army.camp);
  }
  // At 399 cups the no-player fallback still supplies a bot after the introduction.
  edit(a, s => { s.pvp.cups = s.pvp.cupsBest = 399; s.pvp.n = 3; });
  assert.equal((await a.run('raid.start', { find: true })).state.match.raid.bot, true);
}));

test('Silver skips introductory bots; an empty Next search preserves scouting, army and CC', async () => raids(async ({ player, edit, row, tick }) => {
  const a = await player(), b = await player();
  tick(3 * DAY + HOUR); for (const p of [a, b]) await p.read();
  edit(a, s => { s.cc = 1000; s.pvp.cups = s.pvp.cupsBest = 400; });
  edit(b, s => { s.cc = 1000; s.raid.mined = 1000; });
  const first = await a.run('raid.start', { find: true });
  assert.equal(first.state.match.op.name, '#' + b.num); assert.equal(first.state.match.raid.bot, undefined);
  assert.equal(first.state.pvp.n, 0);
  assert.equal((await a.try('raid.next')).error.code, 'RAID_NO_TARGETS');
  const after = await a.read();
  assert.deepEqual(after.state.match, first.state.match);
  assert.deepEqual(after.state.army.camp, first.state.army.camp);
  near(after.state.cc, first.state.cc + after.state.raid.mined - first.state.raid.mined, 1e-6);
  assert.equal(row(first.state.match.offer).status, 'playing');
}));

test('a raid started before M7.1 (the old match) is still settled the old way', async () => raids(async ({ player, edit, row, db, now, tick }) => {
  const a = await player(), b = await player();
  tick(3 * DAY + HOUR); for (const p of [a, b]) await p.read();
  edit(b, s => { s.cc = 1000; s.raid.mined = 1000; });
  // the saved raider of an M7 match that was running when M7.1 came out: a target without a lab
  const id = 'raid-' + 'a'.repeat(32);
  edit(a, s => { const r = execute(s, { type: 'raid.start', payload: { target: { id, name: '#' + b.num, seed: 77, lvl: 2, prog: .5, loot: 50, revenge: false } } }, { now: s.lastAt, active: true }); Object.assign(s, r.state); });
  db.prepare("INSERT INTO lab_raids(id,epoch,attacker,defender,revenge_of,plan,status,created_at) VALUES(?,?,?,?,?,?,'playing',?)").run(id, a.v.epoch, a.v.account.id, b.v.account.id, null, 50, now());
  assert.equal((await a.read()).state.match.mode, 'raid');
  tick(5 * 60000); await b.raids();
  const r = row(id); assert.ok(['won', 'lost', 'draw'].includes(r.status), r.status); assert.equal(r.stars, null);
  assert.equal(r.loot, r.status === 'won' ? 50 : 0, 'the whole plan on a win, nothing otherwise');
  const log = (await b.read()).state.raid.log; assert.equal(log.length, r.status === 'won' ? 1 : 0); if (log.length) assert.equal(log[0].stars, undefined);
}));

// M8 adds settlement paths: opening the rating or a pass order must deliver an ending raid too.
for(const entry of ['board','pass-order'])test('M8 '+entry+' settlement preserves raid loot',async()=>raids(async({player,edit,row,store,db,now,tick})=>{
 const a=await player(),b=await player();tick(3*DAY+HOUR);await a.read();await b.read();edit(a,s=>{s.tp=18000;s.raid.mined=600;});edit(b,s=>{s.cc=1000;s.raid.mined=1000;});
 const id='raid-'+(entry==='board'?'c':'d').repeat(32),seen={};
 edit(a,s=>{Object.assign(s,execute(s,{type:'raid.start',payload:{target:{id,name:'#'+b.num,seed:77,lvl:2,prog:0,loot:50,revenge:false}}},{now:s.lastAt,active:true}).state);});
 db.prepare("INSERT INTO lab_raids(id,epoch,attacker,defender,revenge_of,plan,status,created_at) VALUES(?,?,?,?,?,?,'playing',?)").run(id,a.v.epoch,a.v.account.id,b.v.account.id,null,50,now());await a.read();
 for(let n=0;n<200;n++){tick(500);const v=await a.read(),m=v.state.match;if(m.t>=59)break;for(const[i,r]of m.me.racks.entries())if(r.hot&&m.t-r.at>=.7&&seen[i]!==r.at){seen[i]=r.at;await a.run('arena.repair',{index:i});}}
 assert.equal(row(id).status,'playing');tick(1500);
 if(entry==='board')assert.equal((await a.boards()).ok,true);else assert.equal(store.openOrder(a.v.account.id,{orderId:'0x'+'f'.repeat(64),type:'shop.upgrade',id:'season',item:'0x'+'a'.repeat(64),amount:'9990000',chainId:4663,store:'0x'+'1'.repeat(40),fromBlock:0,ttl:7200000}).ok,true);
 const done=await a.read();assert.equal(done.state.match.winner,'me');assert.equal(row(id).status,'won');assert.equal(done.state.match.raid.loot,50);
}));

test('M9 paid protection is authoritative for targets and revenge; a late shield does not erase an already scouted raid',async()=>raids(async({player,edit,tick,now})=>{
 const a=await player(),b=await player(),c=await player();tick(3*DAY+HOUR);for(const p of[a,b,c])await p.read();
 for(const p of[a,b,c])edit(p,s=>{s.cc=2000;s.raid.mined=2000;});
 await b.read();await b.run('shop.upgrade',{id:'shield-6h'});await b.run('store.use',{item:'shield-6h'});
 assert.equal((await a.try('raid.start',{target:b.num})).error.code,'RAID_PAID_SHIELD');
 edit(b,s=>{s.consumables.shieldUntil=0;});await b.read();const raid=await a.run('raid.start',{target:b.num});
 await b.run('shop.upgrade',{id:'shield-6h'});await b.run('store.use',{item:'shield-6h'});assert.equal((await a.read()).state.match.offer,raid.state.match.offer,'already reserved attack survives shield activation');
 await a.run('raid.deploy',{unit:'scrap',...(()=>{const x=cells(a.v.state.match)[0];return{i:x[0],j:x[1]};})()});await attack(a,tick);await a.run('arena.end');
 await a.read();await a.run('shop.upgrade',{id:'shield-6h'});await a.run('store.use',{item:'shield-6h'});const board=await b.raids(),revenge=board.revenge[0];assert.ok(revenge);assert.equal(revenge.blocked,'RAID_PAID_SHIELD');
 await b.read();assert.equal((await b.try('raid.start',{revenge:revenge.raid,breakShield:true})).error.code,'RAID_PAID_SHIELD');
 assert.equal((await b.raids()).paidShieldUntil,b.v.state.consumables.shieldUntil);
 tick(6*HOUR);await b.read();assert.equal((await b.raids()).revenge[0].blocked,null,'paid protection ends by real server time, including offline');
}));

test('M7.2 "Attack" and "Next base" go through the farms by cups (after the first bot raids), then the bots; cups move both ways and make a board', async () => raids(async ({ player, edit, row, tick }) => {
  const a = await player(), b = await player(), c = await player();
  tick(3 * DAY + HOUR); for (const p of [a, b, c]) await p.read();
  for (const p of [b, c]) edit(p, s => { s.cc = 1000; s.raid.mined = 1000; });
  edit(a, s => { s.cc = 1000; s.pvp.n = 3; s.pvp.cups = s.pvp.cupsBest = 100; }); edit(b, s => { s.pvp.cups = s.pvp.cupsBest = 300; }); edit(c, s => { s.pvp.cups = s.pvp.cupsBest = 120; });
  const board = await a.raids(); assert.deepEqual(board.targets.map(t => t.num), [c.num, b.num], 'closest cups first'); assert.equal(board.cups, 100); assert.ok(board.next > 0);
  // the search starts with the closest farm, the next one costs a few CC, then the bots take turns
  const first = await a.run('raid.start', { find: true }); assert.equal(first.state.match.op.name, '#' + c.num); assert.deepEqual(first.state.match.raid.cups, { win: 31, lose: 19 });
  const cc = first.state.cc, second = await a.run('raid.next'); assert.equal(second.state.match.op.name, '#' + b.num); near(second.state.cc, cc - board.next, 1e-6);
  assert.equal(row(first.state.match.offer).status, 'void', 'the swapped raid is void');
  const third = await a.run('raid.next'); assert.equal(third.state.match.raid.bot, true); assert.equal(third.state.match.op.name, 'bot:rust');
  const fourth = await a.run('raid.next'); assert.equal(fourth.state.match.op.name, 'bot:garage');
  await a.run('raid.surrender'); await a.run('arena.end');
  // a 0★ raid loses the lose cups and gives them to the defender
  const go = await a.run('raid.start', { target: b.num }), door = cells(go.state.match)[0], offer = go.state.match.raid.cups;
  await a.run('raid.deploy', { unit: 'loader', i: door[0], j: door[1] }); const lost = (await a.run('raid.surrender')).state;
  assert.equal(lost.match.res.stars, 0); assert.equal(lost.pvp.cups, 100 - offer.lose); assert.equal((await b.read()).state.pvp.cups, 300 + offer.lose);
  tick(1000); await c.read(); const cups = (await a.boards()).value.cups; assert.deepEqual(cups.top.map(x => x.cups), [300 + offer.lose, 120, 100 - offer.lose]); assert.equal(cups.me.rank, 3);
  // the own league's top: everyone here is below 400 cups, so all three are Rusty
  assert.deepEqual([cups.own.i, cups.own.players, cups.own.top.length], [0, 3, 3]); assert.ok((await a.boards()).value.chess.own);
  assert.equal((await b.raids()).defense[0].cups, offer.lose);
}));

test('rivals are matched by cups: the closest cups come first, power only keeps them within raidPowerX', async () => raids(async ({ player, edit, tick }) => {
  const a = await player(), b = await player(), c = await player(), d = await player();
  tick(3 * DAY + HOUR);
  const cups = { a: 600, b: 0, c: 640, d: 590 };
  for (const [k, p] of Object.entries({ a, b, c, d })) { await p.read(); edit(p, s => { s.cc = 1000; s.raid.mined = 1000; s.pvp.cups = cups[k]; s.pvp.cupsBest = cups[k]; }); await p.read(); }
  const order = (await a.raids()).targets.map(x => x.num);
  assert.deepEqual(order, [d.num, c.num, b.num]);
}));

// Two reusable support slots are server-owned; casting and reloading never replenish them.
test('FPV slots over HTTP: selection persists, invalid taps spend nothing, two casts exhaust both charges',async()=>raids(async({player,tick})=>{
 const a=await player();await a.run('army.spells',{slots:['fpv','fpv']});assert.deepEqual((await a.read()).state.army.spells,['fpv','fpv']);
 await a.run('raid.start',{find:true});let m=a.v.state.match;assert.equal(m.army.fpv,2);assert.equal(m.army.emp,0);
 assert.equal((await a.try('army.spells',{slots:['emp','emp']})).error.code,'ARENA_BUSY');
 assert.equal((await a.try('raid.fpv',{i:-1,j:0})).error.code,'RAID_CELL');assert.equal((await a.read()).state.match.army.fpv,2);
 const core=m.ms.find(o=>o.k==='holo'),hp=core.hp;await a.run('raid.fpv',{i:core.i,j:core.j});await a.run('raid.fpv',{i:core.i,j:core.j});
 assert.equal((await a.try('raid.fpv',{i:core.i,j:core.j})).error.code,'RAID_FPV_USED');
 tick(5000);m=(await a.read()).state.match;assert.equal(m.army.fpv,0);assert.ok(m.ms.find(o=>o.id===core.id).hp<hp);assert.equal(m.used,true);
}));
