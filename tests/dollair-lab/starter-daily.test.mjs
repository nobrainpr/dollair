import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createState, execute, advance, describe, metrics, quote, edgeCell, validateState, catalogue} from '../../src/dollair-lab/domain.js';
import {RULES} from '../../src/dollair-lab/catalog.js';
import {legacyState} from './legacy-fixture.mjs';
import {startLabServer} from '../../server/dollair-lab/index.mjs';

const run = (s, type, payload = {}, now = s.lastAt) => execute(s, {type, payload}, {now, active:true}).state;
const rejects = (fn, code) => assert.throws(fn, e => e.code === code);

test('new player builds the first empty rack, buys a first GPU and then starts earning', () => {
  const fresh = createState(1000);
  assert.equal(fresh.cc, 300); assert.equal(fresh.usdg, 0);
  assert.equal(fresh.objs.some(o => o.k === 'rack'), false);
  assert.equal(fresh.inv.length, 0); assert.equal(metrics(fresh).net, 0); assert.equal(fresh.q, 0);
  assert.equal(describe(fresh).setup.step, 0);
  let s = run(fresh, 'object.place', {kind:'rack', i:3, j:1});
  const rack = s.objs.find(o => o.k === 'rack');
  assert.equal(rack.gpus.length, 0); assert.equal(s.cc, 180);
  assert.equal(describe(s).setup.step, 1); assert.equal(s.q, 0);
  s = run(s, 'gpu.install', {rackId:rack.id, t:0});
  assert.equal(s.cc, 150); assert.equal(s.setupStep, 2); assert.equal(describe(s).setup, null);
  assert.ok(metrics(s).net > 0); assert.equal(s.q, 0);
  assert.equal(fresh.objs.some(o => o.k === 'rack'), false, 'input remains untouched');
});

test('starter budget cannot be spent on unrelated upgrades or skip the first GPU', () => {
  let s = createState(0);
  rejects(() => run(s, 'shift.start'), 'STARTER_SETUP_REQUIRED');
  for (const [type,payload] of [['object.place',{kind:'power',i:4,j:1}],['room.expand',{}],['object.upgrade',{id:2}]]) {
    assert.equal(quote(s,type,payload).reason, 'STARTER_SETUP_REQUIRED');
    rejects(() => run(s,type,payload),'STARTER_SETUP_REQUIRED');
  }
  s = run(s,'object.place',{kind:'rack',i:3,j:1});
  const id = s.objs.find(o=>o.k==='rack').id;
  for(const sold of [id,2,3])rejects(()=>run(s,'object.sell',{id:sold}),'STARTER_SETUP_REQUIRED');
  s = run(s,'gpu.install',{rackId:s.objs.find(o=>o.k==='rack').id,t:0});
  assert.equal(s.setupStep,2);
});

test('migration marks an existing laboratory as already set up and preserves all progress', () => {
  const old = legacyState(1000); delete old.setupStep; delete old.daily; old.cc = 4321; old.q = 3;
  const migrated = advance(old,{now:1000}).state;
  assert.deepEqual(migrated.objs,old.objs); assert.equal(migrated.cc,4321); assert.equal(migrated.q,3);
  assert.equal(migrated.setupStep,2); assert.deepEqual(migrated.daily,{lastClaimAt:null,streak:0,total:0});
  assert.equal('daily' in old,false);
});

test('daily reward uses real server time and cannot be claimed twice or reset for another reward', () => {
  const start=Date.parse('2026-10-15T21:00:00Z'); let s=createState(start);
  s=run(s,'daily.claim',{amount:1e12,now:1e20});
  assert.equal(s.cc,350); assert.equal(s.daily.total,1); assert.equal(s.daily.lastClaimAt,start);
  rejects(()=>run(s,'daily.claim'),'DAILY_NOT_READY');
  s=run(s,'progress.reset',{confirmed:true});
  assert.equal(s.cc,300); rejects(()=>run(s,'daily.claim'),'DAILY_NOT_READY');
  rejects(()=>run(s,'daily.claim',{},start+RULES.dailyCooldownMs-1),'DAILY_NOT_READY');
  s=run(s,'daily.claim',{},start+RULES.dailyCooldownMs);
  assert.equal(s.cc,350); assert.equal(s.daily.streak,2); assert.equal(s.daily.total,2);
  s=run(s,'daily.claim',{},s.lastAt+2*RULES.dailyCooldownMs);
  assert.equal(s.daily.streak,1); assert.equal(s.daily.total,3);
});

test('seven consecutive rewards wrap the visual row and grant the day-seven streak bonus', () => {
  let s=createState(0);
  for(let n=0;n<8;n++)s=run(s,'daily.claim',{},n*RULES.dailyCooldownMs);
  assert.equal(s.cc,300+8*50+200); assert.equal(s.daily.streak,1); assert.equal(s.daily.total,8);
});

test('HTTP daily claim is durable, idempotent across two tabs and survives resetting progress', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'dl-daily-'));let now=Date.parse('2026-10-15T21:00:00Z');
  const options={port:0,origin:'http://127.0.0.1:18948',dbPath:path.join(dir,'db.sqlite'),now:()=>now,poolTimer:false};
  let server=await startLabServer(options); let cookie='',view;
  const call=async(url,body)=>{const res=await fetch(`http://127.0.0.1:${server.server.address().port}/api/lab/${url}`,{
    method:body?'POST':'GET',headers:{Cookie:cookie,...(body?{Origin:options.origin,'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    const result=await res.json();if(result.value?.account)view=result.value;return result;};
  const intent=(type,id,revision=view.revision,payload={})=>({type,id,payload,revision,accountId:view.account.id,epoch:view.epoch});
  try {
    await call('session');assert.equal(view.state.usdg,0);assert.equal(view.state.setupStep,0);
    const claim=intent('daily.claim','daily.claim.000001');
    const a=await call('command',claim);assert.equal(a.ok,true);assert.equal(a.value.state.cc,350);
    const replay=await call('command',claim);assert.equal(replay.ok,true);assert.equal(replay.value.state.daily.total,1);
    const second=await call('command',intent('daily.claim','daily.claim.000002'));assert.equal(second.error.code,'DAILY_NOT_READY');
    await server.close();server=await startLabServer(options);await call('state');
    assert.equal(view.state.daily.total,1);assert.equal(view.state.cc,350);
    assert.equal((await call('command',intent('progress.reset','daily.reset.000003',view.revision,{confirmed:true}))).ok,true);
    assert.equal((await call('command',intent('daily.claim','daily.claim.000004'))).error.code,'DAILY_NOT_READY');
    now+=RULES.dailyCooldownMs;await call('state');
    assert.equal((await call('command',intent('daily.claim','daily.claim.000005'))).ok,true);
    assert.equal(view.state.daily.total,2);assert.equal(view.state.cc,350);
  } finally {await server.close();await rm(dir,{recursive:true,force:true});}
});

test('a new lab keeps every starter machine off the outer row, the raiders\' landing strip', () => {
  const s = createState(0), [W, D] = catalogue.grid[s.dc];
  for (const o of s.objs) assert.equal(edgeCell(s, o.i, o.j, o.k), false, o.k + ' at ' + o.i + ',' + o.j);
  assert.equal(validateState(s), true);
  // the whole outer row but the doorway is free floor
  const taken = new Set(s.objs.flatMap(o => { const n = o.k === 'holo' ? 2 : 1, c = []; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) c.push((o.i + a) + ',' + (o.j + b)); return c; }));
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) if (i === 0 || j === 0 || i === W - 1 || j === D - 1) assert.equal(taken.has(i + ',' + j), false, i + ',' + j);
});
