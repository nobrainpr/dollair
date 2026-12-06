import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,advance,validateState,quote,onShift,canMove,LabError} from '../../src/dollair-lab/domain.js';
import {legacyState as createState} from './legacy-fixture.mjs';
import {RULES as K} from '../../src/dollair-lab/catalog.js';
const rack=(s,id=1)=>s.objs.find(o=>o.id===id);
const run=(s,type,payload={},now=s.lastAt,active=true)=>execute(s,{type,payload},{now,active});
const apply=(s,type,payload={},now=s.lastAt,active=true)=>run(s,type,payload,now,active).state;
const near=(a,b,e=1e-8)=>assert(Math.abs(a-b)<=e,`${a} vs ${b} (tol ${e})`);
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const later=(s,ms,active=true)=>advance(s,{now:s.lastAt+ms,active}).state;
const withBot=()=>apply(createState(0),'shop.upgrade',{id:'bot'});

test('robot costs exactly 20 USDG, is bought once and opens a shift on the spot',()=>{
  const fresh=createState(0),q=quote(fresh,'shop.upgrade',{id:'bot'});
  assert.equal(q.available,true);assert.equal(q.currency,'USDG');near(q.cost,20);
  assert.equal(onShift(fresh),false);
  const s=withBot();near(s.usdg,5);assert.equal(s.bot.on,true);assert.equal(onShift(s),true);assert.equal(s.bot.n.shift,1);
  error(()=>apply(s,'shop.upgrade',{id:'bot'}),'ALREADY_OWNED');
  error(()=>apply(createState(0),'bot.set',{on:false}),'BOT_NOT_OWNED');
  const poor=createState(0);poor.usdg=19.99;assert.equal(quote(poor,'shop.upgrade',{id:'bot'}).reason,'INSUFFICIENT_FUNDS');
});

test('offline the robot keeps every shift running, so the farm earns at full output',()=>{
  // Beep renews shifts at the normal clock: 150 real minutes = 150 game hours at ×60.
  const idle=later(createState(0),9000000,false),farm=later(withBot(),9000000,false);
  near(farm.gameH,150,1e-6);assert.equal(onShift(farm),true);assert.equal(farm.bot.n.shift,38);
  assert(farm.cc-280>(idle.cc-300)*4,`robot ${farm.cc} vs idle ${idle.cc}`);
  const paused=later(apply(withBot(),'bot.set',{on:false}),9000000,false);assert.equal(onShift(paused),false);assert.equal(paused.bot.n.shift,1);
});

test('Beep keeps normal shift speed for twelve hours away and then waits for presence',()=>{
  const s=withBot(),cap=later(s,12*3600000,false);near(cap.gameH,720);near(cap.offlineH,48);
  const laterCap=later(JSON.parse(JSON.stringify(cap)),3600000,false);near(laterCap.gameH,cap.gameH);near(laterCap.cc,cap.cc);near(laterCap.tp,cap.tp);
});

test('the robot fixes an overheat after a short wait for the normal fee and skips the tutorial alarm',()=>{
  let s=withBot();const o=rack(s);o.alarm=true;o.alarmAt=s.activeSeconds;const cc=s.cc;
  s=later(s,(K.botFixSeconds-1)*1000);assert.equal(rack(s).alarm,true);
  s=later(s,2000);assert.equal(rack(s).alarm,false);assert.equal(s.bot.n.fix,1);near(s.bot.spent,.13*5.1);assert(s.cc<cc+5);
  let t=withBot();Object.assign(rack(t),{alarm:true,alarmAt:0,tutorialAlarm:true});t=later(t,30000);assert.equal(rack(t).alarm,true);
  let away=withBot();Object.assign(rack(away),{alarm:true,alarmAt:0});away=later(away,1000,false);assert.equal(rack(away).alarm,false);
});

test('the robot restores a worn rack while fixing its overheat',()=>{
  let s=withBot();const o=rack(s);Object.assign(o,{alarm:true,alarmAt:0,cond:70});s.cc=1e6;
  s=later(s,1000,false);assert.equal(rack(s).alarm,false);assert(rack(s).cond>99.9);near(s.bot.spent,.13*5.1*31,1e-6);
});

test('the robot services worn racks',()=>{
  let s=withBot();rack(s).cond=40;s=later(s,1000);assert(rack(s).cond>99.9);assert.equal(s.bot.n.service,1);assert.deepEqual(Object.keys(s.bot.n),['shift','fix','service']);
  assert.equal(validateState(s),true);
});

test('any lab object can be moved to a free cell; occupied cells, the doorway and the outer row refuse',()=>{
  let s=createState(0);assert.equal(canMove(s,2,1,5),true);assert.equal(canMove(s,2,0,5),false,'outer row');assert.equal(canMove(s,2,0,3),false);
  const r=run(s,'object.move',{id:2,i:1,j:5});s=r.state;assert.deepEqual([rack(s,2).i,rack(s,2).j],[1,5]);assert.deepEqual(r.result.from,[0,1]);
  error(()=>apply(s,'object.move',{id:2,i:0,j:3}),'SPACE_OCCUPIED');error(()=>apply(s,'object.move',{id:1,i:8,j:0}),'SPACE_OCCUPIED');
  error(()=>apply(s,'object.move',{id:2,i:0,j:5}),'EDGE_RESERVED');error(()=>apply(s,'object.move',{id:2,i:4,j:6}),'EDGE_RESERVED');
  s=apply(s,'object.move',{id:4,i:5,j:1,r:2});assert.equal(rack(s,4).r,2);
  error(()=>apply(s,'object.move',{id:4,i:7,j:3}),'EDGE_RESERVED','a 2×2 core touching the far wall');
  s=apply(s,'object.move',{id:5,i:4,j:5});assert.equal(validateState(s),true);
  s.repairJob={id:'repair-x',rackId:1,kind:'wear',cost:1,pct:1,startAt:s.lastAt,dueAt:s.lastAt+3000,alarmAt:null};
  error(()=>apply(s,'object.move',{id:1,i:2,j:2}),'REPAIR_BUSY');
});

test('v1 demo-ETH saves become USDG at 1 ETH = 1000 USDG with no robot',()=>{
  const old=createState(0);delete old.usdg;delete old.bot;old.eth=.12;old.pvp.net=.009;old.pvp.hist=[{r:'w',st:.01,a:2,b:1,op:'neo_rack'}];
  const s=later(old,1000);near(s.usdg,120);assert.equal(s.eth,undefined);assert.equal(s.bot,null);near(s.pvp.net,9);near(s.pvp.hist[0].st,10);
});

test('purchase.grant is server-only, grants a paid item once and refuses what is owned',async()=>{
  const {INTERNAL_TYPES,purchasable,COMMAND_TYPES}=await import('../../src/dollair-lab/domain.js');
  // M7.3: the server seats a chess lobby and hands out its rounds and places
  assert.deepEqual(INTERNAL_TYPES,['purchase.grant','raid.loot','raid.robbed','chess.lobby','chess.round','chess.place']);assert.equal(COMMAND_TYPES.includes('purchase.grant'),false);
  for(const t of ['chess.lobby','chess.round','chess.place'])assert.equal(COMMAND_TYPES.includes(t),false,t+' is server-only');
  const order='0x'+'ab'.repeat(32),grant=(s,payload)=>execute(s,{type:'purchase.grant',payload},{now:s.lastAt,active:false,internal:true});
  let s=createState(0);error(()=>run(s,'purchase.grant',{type:'shop.upgrade',id:'bot',order}),'UNKNOWN_COMMAND');
  assert.deepEqual(purchasable(s,'shop.upgrade','bot').ok,true);
  const r=grant(s,{type:'shop.upgrade',id:'bot',order});s=r.state;
  assert.deepEqual(r.result,{granted:true,type:'shop.upgrade',id:'bot'});assert.equal(s.bot.on,true);assert.equal(onShift(s),true);
  near(s.usdg,25);assert.deepEqual(s.orders,[order]);
  const again=grant(s,{type:'shop.upgrade',id:'bot',order});assert.deepEqual(again.result,{duplicate:true});assert.deepEqual(again.state.bot,s.bot);
  error(()=>grant(s,{type:'shop.upgrade',id:'bot',order:'0x'+'cd'.repeat(32)}),'ALREADY_OWNED');
  assert.deepEqual(purchasable(s,'shop.upgrade','bot'),{ok:false,reason:'ALREADY_OWNED'});
  error(()=>grant(s,{type:'shop.pack',id:'garage',order:'not-an-order'}),'INVALID_ARGUMENT');
  const pack=grant(s,{type:'shop.pack',id:'garage',order:'0x'+'ef'.repeat(32)}).state;assert.equal(pack.packs.garage,true);assert.equal(pack.inv.length,2);
});
