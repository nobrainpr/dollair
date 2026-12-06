import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { connect } from 'node:net';
import { startLabServer } from '../../server/dollair-lab/index.mjs';
import * as domain from '../../src/dollair-lab/domain.js';
import {legacyDomain} from './legacy-fixture.mjs';

const ORIGIN = 'http://127.0.0.1:18948';
const near = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('malformed absolute HTTP request targets return 400 without terminating the API process', { timeout: 10000 }, async t => {
  // Keep the server in a child: the regression otherwise kills the entire test runner.
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { startLabServer } from './server/dollair-lab/index.mjs';
    const runtime = await startLabServer({ port: 0, dbPath: ':memory:', poolTimer: false, payments: null, walletReader: null });
    console.log(runtime.server.address().port);
  `], { cwd: new URL('../../', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  let errors = '';
  child.stderr.on('data', bytes => { errors = (errors + bytes).slice(-8192); });
  const lines = createInterface({ input: child.stdout });
  t.after(async () => { lines.close(); child.kill(); await exited; });
  const [line] = await Promise.race([once(lines, 'line'), exited.then(() => { throw new Error(errors || 'server exited before listening'); })]);
  const port = Number(line);
  assert.ok(Number.isSafeInteger(port) && port > 0);
  for (const target of ['http://[', 'http://%']) {
    const response = await new Promise((resolve, reject) => {
      const socket = connect(port, '127.0.0.1');
      let text = '';
      socket.setEncoding('utf8');
      socket.setTimeout(2000, () => socket.destroy(new Error('HTTP response timed out')));
      socket.on('error', reject);
      socket.on('data', bytes => { text += bytes; });
      socket.on('end', () => resolve(text));
      socket.on('connect', () => socket.end(`GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
    });
    assert.match(response, /^HTTP\/1\.1 400 /, errors);
    assert.match(response, /REQUEST_INVALID/);
    const health = await fetch(`http://127.0.0.1:${port}/api/lab/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).value.status, 'ready');
  }
});

async function withServer(run, override = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'dollair-lab-gameplay-'));
  let time = Date.parse('2026-10-13T03:00:00Z'), serial = 0;
  // these scenarios fast-forward with the ×600 test speed
  const options = { domain: legacyDomain, dbPath: join(directory, 'lab.sqlite'), origin: ORIGIN, port: 0, now: () => time, rateLimit: 10000, testSpeeds: true, ...override };
  let runtime = await startLabServer(options);
  const client = { cookie: '', accountId: '', epoch: '', revision: 0 };
  async function call(path, payload) {
    const response = await fetch(`http://127.0.0.1:${runtime.server.address().port}` + path, {
      method: payload === undefined ? 'GET' : 'POST', headers: { ...(payload === undefined ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }), ...(client.cookie ? { Cookie: client.cookie } : {}) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    const set = response.headers.get('set-cookie'); if (set) client.cookie = set.split(';')[0];
    const body = await response.json();
    if (body.value?.account) { client.accountId = body.value.account.id; client.epoch = body.value.epoch; client.revision = body.value.revision; }
    return { status: response.status, ...body };
  }
  const read = async () => { const result = await call('/api/lab/state'); assert.equal(result.ok, true); return result.value; };
  const envelope = (type, payload = {}, id = `gameplay.intent.${++serial}`) => ({ accountId: client.accountId, epoch: client.epoch, revision: client.revision, id, type, payload });
  const execute = async (type, payload = {}) => { const result = await call('/api/lab/command', envelope(type, payload)); assert.equal(result.ok, true, JSON.stringify(result.error)); return result.value; };
  const presence = async active => { const result = await call('/api/lab/presence', { accountId: client.accountId, epoch: client.epoch, revision: client.revision, id: `gameplay.presence.${++serial}`, active }); assert.equal(result.ok, true); return result.value; };
  try {
    const initial = await call('/api/lab/session'); assert.equal(initial.ok, true);
    await run({ client, call, read, envelope, execute, presence, initial: initial.value,
      time: () => time, advance: milliseconds => { time += milliseconds; }, store: () => runtime.store,
      restart: async () => { await runtime.close(); runtime = await startLabServer(options); },
    });
  } finally { await runtime.close(); await rm(directory, { recursive: true, force: true }); }
}

test('actual lab domain through HTTP: paid GPU upgrade, authoritative movement, timed repair and durable completion', async () => withServer(async api => {
  const { initial, execute, read, presence, advance, call, envelope, restart } = api;
  assert.equal(initial.epoch, domain.LAB_EPOCH); assert.equal(initial.state.cc, 300); assert.equal(initial.state.usdg, 10000);
  near(domain.metrics(initial.state).cp, 5.1);
  const upgraded = await execute('gpu.upgrade', { rackId: 1, index: 0, n: 1 });
  near(upgraded.result.cost, 6.42); near(upgraded.state.cc, 293.58); assert.equal(upgraded.state.objs[0].gpus[0].L, 2);
  await execute('speed.set', { value: 600 }); await presence(true);
  const approach = await execute('technician.approach', { id: 1 }); assert.ok(approach.state.technician.path.length > 0);
  const far = await call('/api/lab/command', envelope('shift.start', {}));
  assert.equal(far.error.code, 'TECHNICIAN_TOO_FAR');
  advance(1000); let state = (await read()).state; assert.equal(state.technician.mode, 'idle'); near(state.technician.z, 15);
  advance(20000); const quote = await execute('repair.quote', { rackId: 1 }); assert.equal(quote.result.available, true); near(quote.result.per, .13 * 10.2);
  await presence(true);
  const before = quote.state.cc, started = await execute('repair.start', { rackId: 1 });
  near(started.state.cc, before); assert.equal(started.result.dueAt - started.result.startAt, 3000);
  const finish = envelope('repair.finish', { jobId: started.result.id }, 'repair.finish.retryable');
  advance(2999); const early = await call('/api/lab/command', finish); assert.equal(early.error.code, 'REPAIR_NOT_READY'); assert.equal(early.error.retryable, true);
  assert.equal(api.store().db.prepare('SELECT COUNT(*) AS n FROM lab_receipts WHERE intent_id=?').get(finish.id).n, 0);
  const readyBefore = (await read()).state.cc; advance(1);
  const expected = domain.execute((await read()).state, { type: 'repair.finish', payload: finish.payload }, { now: api.time(), active: true });
  const attempts = [finish, { ...finish, id: 'repair.finish.concurrent' }];
  const responses = await Promise.all(attempts.map(input => call('/api/lab/command', input)));
  assert.equal(responses.filter(result => result.ok).length, 1);
  assert.equal(responses.find(result => !result.ok).error.code, 'REVISION_CONFLICT');
  const finished = responses.find(result => result.ok).value; near(finished.state.cc, expected.state.cc); near(finished.result.cost, started.result.cost);
  const acceptedFinish = attempts[responses.findIndex(result => result.ok)];
  assert.ok(finished.state.cc < readyBefore); assert.equal(finished.state.repairJob, null); assert.equal(finished.state.repairReceipts.length, 1);
  const replay = await call('/api/lab/command', { ...acceptedFinish, revision: 0 }); assert.equal(replay.ok, true); assert.equal(replay.value.duplicate, true); near(replay.value.state.cc, finished.state.cc);
  const secondReceipt = await execute('repair.finish', { jobId: started.result.id }); assert.equal(secondReceipt.result.replayed, true); near(secondReceipt.state.cc, finished.state.cc);
  await restart(); const restored = await read(); near(restored.state.cc, finished.state.cc); assert.equal(restored.state.repairReceipts.length, 1);
  assert.equal((await call('/api/lab/command', acceptedFinish)).value.duplicate, true);
}));

test('actual lab domain through HTTP: a stored cabled save loads without cables and an unplugged rack works', async () => withServer(async ({ client, store, advance, read }) => {
  const db = store().db, saved = JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(client.accountId).body);
  Object.assign(saved.objs[0], { powerConnected: false, dataConnected: true, unplugged: true, cables: { power: null, data: { sourceId: 4, path: [[21, 9], [33, 9]] } } });
  db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(saved), client.accountId);
  advance(60000); const state = (await read()).state;
  for (const key of ['cables', 'powerConnected', 'dataConnected', 'unplugged']) assert.equal(key in state.objs[0], false, key);
  assert.equal(domain.metrics(state).workingRacks, 1); assert.ok(state.cc > saved.cc);
}));

test('actual lab domain through HTTP: offline cap is durable across polling and restart; presence resets it once', async () => withServer(async ({ execute, advance, read, presence, restart }) => {
  await execute('speed.set', { value: 600 }); advance(10 * 86400000); const capped = (await read()).state;
  near(capped.gameH, 48); near(capped.offlineH, 48); assert.equal(capped.activeSeconds, 0); assert.equal(capped.objs[0].alarm, false);
  advance(86400000); const polled = (await read()).state; near(polled.gameH, 48); near(polled.cc, capped.cc);
  await restart(); advance(86400000); const restored = (await read()).state; near(restored.gameH, 48); near(restored.cc, capped.cc);
  await presence(true); advance(1000); const active = (await read()).state; near(active.offlineH, 0); near(active.activeSeconds, 1); near(active.gameH, 48 + 1 / 6);
}));

test('actual lab domain through HTTP: a started shift ends while away, survives restart and can be restarted on return', async () => withServer(async ({ execute, advance, read, presence, restart }) => {
  await presence(true);await execute('technician.approach',{id:5});advance(10000);await read();
  const started=await execute('shift.start'),length=domain.shiftLength(started.state),duration=length*3600000/started.state.speed;
  await presence(false);advance(duration/2);const half=(await read()).state;
  near(half.shiftUntil-half.gameH,length/2);assert.ok(half.cc>started.state.cc);assert.ok(half.tp>started.state.tp);
  await restart();advance(duration/2);const ended=(await read()).state;
  assert.equal(domain.onShift(ended),false);near(ended.gameH-started.state.gameH,length);near(ended.activeSeconds,started.state.activeSeconds);
  await presence(true);const next=await execute('shift.start');assert.equal(domain.onShift(next.state),true);
}));

test('actual lab domain through HTTP: demo shop receipts remain virtual and idempotent; the arena takes no stakes', async () => withServer(async ({ execute, envelope, call, read, restart }) => {
  const demo = await execute('demo.usdg'); near(demo.state.usdg, 20000); assert.equal(demo.result.demo, true);
  const shopInput = envelope('shop.upgrade', { id: 'accel' }, 'shop.accel.once');
  const shop = await call('/api/lab/command', shopInput); assert.equal(shop.ok, true); assert.equal(shop.value.result.demo, true);
  assert.equal(shop.value.result.currency, 'USDG'); near(shop.value.state.usdg, 20000 - shop.value.result.cost);
  assert.equal((await call('/api/lab/command', shopInput)).value.duplicate, true);
  await execute('demo.unlockArena');
  // a client cannot forge a raid target, and the old stake command is gone: USDG stays where it was
  const forged = await call('/api/lab/command', envelope('raid.start', { target: { id: 'raid-ffffffffffffffff', name: 'forged', seed: 1, lvl: 0, prog: 0, loot: 1e9, revenge: false } }, 'raid.forged'));
  assert.equal(forged.error.code, 'RAID_UNAVAILABLE'); assert.equal(forged.value.state.match, null);
  assert.equal((await call('/api/lab/command', envelope('arena.pvp', { stakeIndex: 0 }, 'arena.pvp.gone'))).error.code, 'UNKNOWN_COMMAND');
  const paid = shop.value.state.usdg; near((await read()).state.usdg, paid); await restart(); near((await read()).state.usdg, paid);
}));

test('First Drop can be bought again, grants warehouse stock exactly once and survives a server restart', async () => withServer(async api => {
  const {execute, envelope, call, read, restart} = api;
  const purchase = envelope('demo.drop.buy', {tier:'garage'});
  const bought = (await call('/api/lab/command', purchase)).value;
  const first = bought.state.firstDrop.packs.garage;
  assert.deepEqual(first, {id:1,version:4,price:1999});
  assert.equal(bought.state.firstDrop.balance, domain.RULES.demoUsdg * 100 - 1999);
  assert.equal(bought.state.usdg, api.initial.state.usdg);
  assert.equal((await call('/api/lab/command', purchase)).value.duplicate, true);
  assert.equal((await call('/api/lab/command', envelope('demo.drop.buy', {tier:'garage'}))).error.code, 'DROP_UNOPENED');
  await restart(); assert.deepEqual((await read()).state.firstDrop.packs.garage, first);
  const command = envelope('demo.drop.open', {tier:'garage',id:first.id});
  const opened = (await call('/api/lab/command', command)).value.state;
  const rewards = opened.firstDrop.packs.garage.rewards;
  assert.equal(rewards.length,8);
  assert.equal(opened.store['repair-all'],1);
  assert.equal(opened.store['shield-6h'],1);
  const kit = rewards[0].items[0][0];
  assert.equal(opened.store[kit],1);
  assert.equal(opened.firstDrop.tgeCents,rewards[2].tgeCents);
  assert.equal((await call('/api/lab/command', command)).value.state.store[kit],1);
  const second = (await execute('demo.drop.buy', {tier:'garage'})).result;
  assert.notEqual(second.id,first.id);
  assert.equal((await call('/api/lab/command', envelope('demo.drop.open', {tier:'garage',id:first.id}))).error.code, 'DROP_ALREADY_OPENED');
  const next = (await execute('demo.drop.open', {tier:'garage',id:second.id})).state;
  assert.equal(next.store['shield-6h'],2);
  assert.equal(next.packProgression,false);
  for(const kind of ['gpu','rack','power','cool'])assert.equal(next.store[`drop-unlock-${kind}-10`],2);
  const unlocked = (await execute('store.use',{item:'drop-unlock-gpu-10'})).state;
  assert.equal(unlocked.lv.gpu,1);
  assert.equal(unlocked.store['drop-unlock-gpu-10'],1);
  assert.equal(unlocked.usdg,next.usdg);
  const again = await call('/api/lab/command',envelope('store.use',{item:'drop-unlock-gpu-10'}));
  assert.equal(again.error.code,'ALREADY_OWNED');
  assert.equal(again.value.state.store['drop-unlock-gpu-10'],1);
  const activated = (await execute('store.use', {item:kit})).state;
  assert.ok(activated.packs[kit.slice(5)]);
  assert.equal(activated.store[kit]??0,next.store[kit]-1);
  const shield = (await execute('store.use', {item:'shield-6h'})).state;
  assert.equal(shield.store['shield-6h'],1);
  assert.equal(shield.consumables.shieldUntil,api.time()+6*3600000);
  const refilled = (await execute('demo.drop.refill')).state;
  assert.equal(refilled.firstDrop.balance,domain.RULES.demoUsdg*100);
  assert.ok(refilled.firstDrop.packs.garage.rewards);
}));

test('Gold, Platinum and Black unlock all upgrades at checkout and keep access after reopening the session', async () => withServer(async ({execute,restart,read}) => {
  for(const tier of ['lab','frost','top']){
    const bought=await execute('demo.drop.buy',{tier});
    assert.equal(bought.state.packProgression,true);
    assert.deepEqual(bought.state.lv,domain.catalogue.progress.kinds);
    assert.equal(bought.state.army.tier.pilot,3);
    const opened=await execute('demo.drop.open',{tier,id:bought.result.id});
    assert.equal(opened.state.firstDrop.packs[tier].rewards[5].progression,true);
    assert.equal(opened.state.store['drop-unlock-gpu-10'],undefined);
  }
  await restart();
  assert.equal((await read()).state.packProgression,true);
}));

test('First Drop test commands are unavailable on the normal island', async () => withServer(async ({call,envelope}) => {
  for (const [type,payload] of [['demo.drop.buy',{tier:'garage'}],['demo.drop.open',{tier:'garage',id:1}],['demo.drop.refill',{}],['demo.super.buy',{kind:'power'}]]) {
    const result = await call('/api/lab/command', envelope(type,payload));
    assert.equal(result.error.code,'PAYMENT_REQUIRED');
    assert.equal(result.value.state.firstDrop,undefined);
  }
}, {testSpeeds:false}));

test('Bronze is free once per account, survives reset and grants only one first utility unlock', async () => withServer(async ({execute,call,envelope,read,restart,initial}) => {
  const bought=await execute('demo.drop.buy',{tier:'bronze'});
  assert.equal(bought.state.usdg,initial.state.usdg);
  assert.equal(bought.state.firstDrop.balance,domain.RULES.demoUsdg*100);
  assert.equal(bought.state.firstDrop.packs.bronze.price,0);
  const opened=await execute('demo.drop.open',{tier:'bronze',id:bought.result.id});
  assert.equal(opened.state.firstDrop.tgeCents,0);
  assert.equal(opened.state.packProgression,false);
  const stock=opened.state.store;
  const unlocks=['drop-unlock-power-10','drop-unlock-cool-10'];
  assert.deepEqual(Object.keys(stock).sort(),['train-1h','shield-6h','repair-all',unlocks.find(key=>stock[key]===1)].sort());
  await execute('progress.reset',{confirmed:true});await restart();
  assert.equal((await read()).state.firstDrop.packs.bronze.rewards.length,4);
  const repeat=await call('/api/lab/command',envelope('demo.drop.buy',{tier:'bronze'}));
  assert.equal(repeat.error.code,'DROP_FREE_CLAIMED');assert.deepEqual(repeat.value.state.store,stock);
}));

test('actual lab domain through HTTP: controlled incident precondition validates lease boundary and completion fee', async () => {
  // Explicit test-only factory supplies an already-completed tutorial. Commands,
  // settlement, validation and wallet balances still use the actual domain.
  const tutorialFinished = { ...domain, createState(now, settings) {
    const state = legacyDomain.createState(now, settings); state.q = 9; state.shiftUntil = 1000; state.nextIncidentAt = 5;
    domain.validateState(state); return state;
  } };
  await withServer(async ({ execute, presence, advance, read, envelope, call, time }) => {
    advance(10000); const offline = (await read()).state; assert.equal(offline.activeSeconds, 0); assert.equal(offline.objs[0].alarm, false);
    await presence(true); await execute('technician.approach', { id: 1 }); advance(5000);
    const incident = await read(); assert.equal(incident.state.activeSeconds, 5); assert.equal(incident.state.objs[0].alarm, true); assert.equal(incident.events.filter(e => e.type === 'rack.incident').length, 1);
    const broken = structuredClone(incident.state); assert.equal(domain.metrics(broken).elec, 0); assert.equal(domain.metrics(broken).net, 0);
    advance(10000); const waiting = (await read()).state; near(waiting.cc, broken.cc); near(waiting.objs[0].cond, broken.objs[0].cond);
    const started = await execute('repair.start', { rackId: 1 }); near(started.result.cost, .663 * (1 + (100 - waiting.objs[0].cond))); near(started.state.cc, waiting.cc);
    advance(3000); const prior = (await read()).state; const expected = domain.execute(prior, { type: 'repair.finish', payload: { jobId: started.result.id } }, { now: time(), active: true });
    const input = envelope('repair.finish', { jobId: started.result.id }, 'emergency.complete.once'), finished = await call('/api/lab/command', input);
    assert.equal(finished.ok, true); near(finished.value.state.cc, expected.state.cc); assert.equal(finished.value.state.objs[0].alarm, false); assert.equal(finished.value.state.objs[0].cond, 100);
    assert.equal((await call('/api/lab/command', input)).value.duplicate, true); near((await read()).state.cc, expected.state.cc);
    // the next clock follows the cooling reserve at the moment of the incident (16.10.2026)
    const m = domain.metrics(incident.state, { shift: true }), R = domain.RULES, k = Math.max(0, Math.min(1, ((m.heat > 0 ? m.cl / m.heat : Infinity) - 1) / (R.incidentReserve - 1)));
    const countdown = finished.value.state.nextIncidentAt; assert.ok(countdown >= 5 + R.incidentMin + (R.incidentCoolMin - R.incidentMin) * k - 1e-6 && countdown <= 5 + R.incidentMax + (R.incidentCoolMax - R.incidentMax) * k + 1e-6, String(countdown));
    // Lease expires at ACTIVE20s; a long inactive read cannot create that next incident.
    advance(86400000); const expired = (await read()).state; near(expired.activeSeconds, 20); assert.equal(expired.objs[0].alarm, false);
  }, { domain: tutorialFinished });
});

test('actual lab domain through HTTP: pending repair survives OFF/restart and same finish intent succeeds only after ON', async () => {
  // Test-only factory starts beside an already-broken rack. No browser or client
  // request can supply this state; the normal domain still validates it.
  const pendingIncident = { ...domain, createState(now, settings) {
    const state = legacyDomain.createState(now, settings); state.q = 9; state.shiftUntil = 1000; state.nextIncidentAt = 80;
    state.objs[0].alarm = true; state.objs[0].alarmAt = 0;
    state.technician.x = 21; state.technician.z = 15; state.pos = [21, 15];
    domain.validateState(state); return state;
  } };
  await withServer(async ({ execute, presence, advance, read, envelope, call, restart, store, client }) => {
    await presence(true); const started = await execute('repair.start', { rackId: 1 });
    await presence(false); advance(3000);
    const input = envelope('repair.finish', { jobId: started.result.id }, 'repair.complete.after-on');
    const rejected = await call('/api/lab/command', input);
    assert.equal(rejected.error.code, 'ACTIVE_REQUIRED'); assert.equal(rejected.error.retryable, true);
    near(rejected.value.state.cc, started.state.cc); assert.equal(rejected.value.state.repairJob.id, started.result.id);
    assert.equal(store().db.prepare('SELECT COUNT(*) AS n FROM lab_receipts WHERE intent_id=?').get(input.id).n, 0);
    await restart(); const restored = await read(); assert.equal(restored.state.repairJob.id, started.result.id); assert.equal(restored.state.settings.musicBps, 2500);
    await presence(true);
    const completed = await call('/api/lab/command', { ...input, revision: client.revision });
    assert.equal(completed.ok, true); near(completed.value.result.cost, .663); near(completed.value.result.bonus, 5);
    near(completed.value.state.cc, started.state.cc - .663 + 5); assert.equal(completed.value.state.repairJob, null);
    assert.equal((await call('/api/lab/command', input)).value.duplicate, true);
  }, { domain: pendingIncident });
});

test('actual lab domain through HTTP: arena seed stays secret until the match is settled and matches its commitment', async () => withServer(async ({ execute }) => {
  const { createHash } = await import('node:crypto');
  await execute('demo.unlockArena'); const found = await execute('arena.find');
  const offer = found.state.arenaOffer;
  assert.equal(offer.seed, 0); assert.match(offer.commit, /^[0-9a-f]{64}$/); assert.equal(found.result.seed, undefined);
  const again = await execute('arena.next'); assert.notEqual(again.state.arenaOffer.commit, offer.commit);
  const chosen = again.state.arenaOffer, queued = await execute('arena.queue', { stakeIndex: 0, offerId: chosen.id });
  assert.equal(queued.state.match.seed, 0); assert.equal(queued.state.match.rng, 0); assert.equal(queued.state.match.commit, chosen.commit);
  assert.ok(queued.state.match.ev.length < 3, 'future overheats are hidden');
  const done = await execute('arena.leave'), last = done.state.pvp.hist[0];
  assert.equal(last.offer, chosen.id); assert.ok(Number.isInteger(last.seed) && last.seed > 0);
  assert.equal(createHash('sha256').update(`${last.offer}:${last.seed}`).digest('hex'), chosen.commit);
}));
