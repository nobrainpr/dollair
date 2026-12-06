import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execute,advance,validateState,metrics,quote,describe,purchasePrices,rackBase,LabError,COMMAND_TYPES,LAB_EPOCH,offlinePace,incidentDelay,RULES,canPlace} from '../../src/dollair-lab/domain.js';
// The overheat window that a farm's cooling reserve allows (decided 16.10.2026).
const incidentWindow=s=>{const m=metrics(s,{shift:true}),r=m.heat>0?m.cl/m.heat:Infinity,k=Math.max(0,Math.min(1,(r-1)/(RULES.incidentReserve-1)));
  return [RULES.incidentMin+(RULES.incidentCoolMin-RULES.incidentMin)*k,RULES.incidentMax+(RULES.incidentCoolMax-RULES.incidentMax)*k];};
import {legacyState as createState} from './legacy-fixture.mjs';
import {catalogue as C,capacity,powerCapacity,sleds,stageOf,usdgOf,tierKw} from '../../src/dollair-lab/catalog.js';
import {travelSpeed,MOTION_RULES} from '../../src/dollair-lab/motion.js';
const clone=s=>structuredClone(s),rack=s=>s.objs.find(o=>o.k==='rack');
const run=(s,type,payload={},now=s.lastAt,active=true)=>execute(s,{type,payload},{now,active});
const apply=(s,type,payload={},now=s.lastAt,active=true)=>run(s,type,payload,now,active).state;
const near=(a,b,e=1e-8)=>assert(Math.abs(a-b)<=e,`${a} vs ${b} (tol ${e})`);
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const approach=(s,id,at=s.lastAt+10000)=>advance(apply(s,'technician.approach',{id}),{now:at,active:true}).state;
// Unit/model fixtures only: not API seeding or real-user QA.
const shiftFixture=()=>{const s=createState(0);s.shiftUntil=4;return s;};
const brokenFixture=()=>{const s=createState(0);rack(s).alarm=true;rack(s).alarmAt=0;return s;};
const rich=()=>{const s=createState(0);s.cc=1e15;s.usdg=1e6;return s;};

test('fresh source PC state, settings and new epoch are JSON serializable',()=>{
  const s=createState(1000,{locale:'en',musicBps:0,effectsBps:0,reducedMotion:true,ignored:'discard'});
  assert.equal(s.cc,300);assert.equal(s.usdg,25);assert.equal(s.bot,null);assert.equal(s.speed,60);assert.equal(s.epoch,LAB_EPOCH);
  assert.deepEqual(s.settings,{locale:'en',musicBps:0,effectsBps:0,reducedMotion:true});assert.equal(validateState(JSON.parse(JSON.stringify(s))),true);
  assert.equal('cables' in rack(s),false);assert.equal('powerConnected' in rack(s),false);
});
test('catalog and source visual capacity transitions are preserved',()=>{
  assert.deepEqual(C.gpu.map(x=>[x.c0,x.cp,x.eff]),[[3,5,8],[75,50,9.5],[2000,500,11],[50000,5000,12.5],[1200000,50000,14],[50000000,500000,16]]);
  assert.deepEqual([1,6,12,18,25].map(sleds),[3,5,6,7,8]);assert.equal(stageOf(50),10);assert.equal(stageOf(6),2);
  assert.deepEqual(C.dc.map(x=>x.cap),[15,25,35,45,50,50]);near(capacity(2),9.6);near(capacity(45),powerCapacity(45));near(powerCapacity(2),9.6);near(powerCapacity(45),8*Math.pow(1.2,44));near(tierKw(0,5),3.175);
});
test('healthy source hourly metrics match independently recorded PC audit',()=>{
  const s=shiftFixture(),m=metrics(s);near(m.base,5.1);near(m.cp,5.1);near(m.kw,.625);near(m.gross,9.282);near(m.elec,2.1);near(m.net,7.182);near(m.tp,6.12);near(m.wear,1);
  const off=metrics(createState(0));near(off.net,1.4364);assert.equal(off.tp,0);near(off.wear,.2);
});
test('all six GPU tiers use source CP/efficiency formulas',()=>{for(let t=0;t<6;t++){const s=rich();s.dc=5;s.objs[1].L=100;rack(s).gpus=[{t,L:10}];near(rackBase(s,rack(s)),10*C.gpu[t].cp*1.02);near(metrics(s).kw,C.gpu[t].cp/C.gpu[t].eff*10.36);}});
test('damaged condition retains source discontinuity and thermal power reduction',()=>{
  const s=shiftFixture();rack(s).cond=20;near(metrics(s).cp,2.55);rack(s).cond=19.9;near(metrics(s).cp,1.275);
  rack(s).cond=100;rack(s).gpus=[{t:0,L:15}];s.objs=s.objs.filter(o=>o.k!=='cool');assert.equal(metrics(s).over,true);assert.equal(metrics(s).cp,0);assert(metrics(s).net>0);
});
test('broken or empty rack has zero output, energy and wear',()=>{
  for(const flag of ['alarm','empty']){const s=createState(0);if(flag==='alarm'){rack(s).alarm=true;rack(s).alarmAt=0;}else{s.inv.push(...rack(s).gpus);rack(s).gpus=[];}
    const m=metrics(s);for(const key of ['cp','base','kw','heat','elec','net','tp','hash'])assert.equal(m[key],0,key);
    const a=advance(s,{now:3600000,active:false}).state;assert.equal(a.cc,300);assert.equal(a.tp,0);assert.equal(a.hs,0);assert.equal(rack(a).cond,100);
  }
});
test('one broken rack cannot subsidize floor or wear another healthy rack',()=>{
  let s=apply(rich(),'object.place',{kind:'rack',i:5,j:1});const id=s.objs.at(-1).id;s=apply(s,'gpu.install',{rackId:id,t:0});const b=s.objs.find(o=>o.id===id);b.alarm=true;b.alarmAt=s.activeSeconds;
  near(metrics(s).base,5.1);near(metrics(s).net,1.4364);const a=advance(s,{now:60000,active:false}).state;assert.equal(a.objs.find(o=>o.id===b.id).cond,100);assert(rack(a).cond<100);
});
test('offline: 48 game hours spread over 12 real hours at ×60, durable across polling, reset only by presence',()=>{
  near(offlinePace(createState(0)),4);
  let s=advance(createState(0),{now:6*3600000,active:false}).state;near(s.gameH,24);near(s.offlineH,24);
  s=advance(s,{now:12*3600000,active:false}).state;near(s.gameH,48);near(s.offlineH,48);
  const cc=s.cc;s=advance(s,{now:20*3600000,active:false}).state;near(s.gameH,48);near(s.cc,cc);
  s=advance(s,{now:20*3600000,active:true}).state;assert.equal(s.offlineH,0);s=advance(s,{now:20*3600000+900000,active:false}).state;near(s.gameH,49);
  // $DOLLAIR work stays real-time while away: hash × real seconds
  const t=shiftFixture();t.train=0;const h=metrics(t).hash;t.speed=60;near(advance(t,{now:60000,active:false}).state.hs,h*60,1e-9);
});
test('speeds 1/60/600 and server timestamp monotonicity',()=>{
  // an hour away: test speeds keep the same 15× slower offline ratio
  for(const speed of [1,60,600]){let s=apply(createState(0),'speed.set',{value:speed});s=advance(s,{now:3600000,active:false}).state;near(s.gameH,Math.min(speed/15,48));}
  error(()=>advance(createState(1000),{now:999,active:true}),'INVALID_TIME');error(()=>apply(createState(0),'speed.set',{value:200}),'INVALID_ARGUMENT');
});
test('shift boundary splits: four full hours then 20% with no TP outside shift',()=>{
  const s=advance(shiftFixture(),{now:75*60000,active:false}).state;const offHours=(75-4)/15;
  near(s.gameH,4+offHours);near(s.cc,300+4*7.182+offHours*1.4364);near(s.tp,4*6.12);near(rack(s).cond,100-4-offHours*.2);
});
test('a started shift finishes on the same real clock away at every speed and can be started again on return',()=>{
  for(const speed of [1,60,600]){
    const s=shiftFixture();s.speed=speed;s.q=9;s.nextIncidentAt=null;
    const end=4*3600000/speed,off=advance(s,{now:end,active:false}).state,on=advance(s,{now:end,active:true}).state;
    for(const key of ['gameH','cc','tp','hs'])near(off[key],on[key],1e-6);
    near(rack(off).cond,rack(on).cond);assert.equal(describe(off).shift.active,false);assert.equal(off.activeSeconds,0);
    const resumed=approach(off,5);const next=apply(resumed,'shift.start');assert.equal(describe(next).shift.active,true);
  }
});
test('away shift expiry and the twelve-hour budget survive polling and saved-state reloads',()=>{
  const s=shiftFixture(),once=advance(s,{now:13*3600000,active:false}).state;
  let split=clone(s);for(const now of [60000,240000,300000,3600000,12*3600000,13*3600000])split=advance(JSON.parse(JSON.stringify(split)),{now,active:false}).state;
  for(const key of ['gameH','cc','tp','hs','offlineH'])near(once[key],split[key],1e-6);
  near(once.offlineH,48);near(once.gameH,4+(720-4)/15);assert.equal(describe(once).shift.active,false);
  assert.equal(advance(once,{now:14*3600000,active:false}).state.cc,once.cc);
});
test('AGI cap, interconnect, boost expiry and AI automatic condition floor',()=>{
  const s=rich();s.tp=C.ai[7].tp;s.shiftUntil=10;assert.equal(metrics(s).tr,0);assert.equal(metrics(s).tp,0);
  let a=apply(s,'shop.upgrade',{id:'ic'});assert(metrics(a).tp>0);a=apply(apply(a,'shop.upgrade',{id:'accel'}),'store.use',{item:'accel-24'});near(metrics(a).tp,metrics(s,{shift:true}).cp*.3*4*1.5);
  const b=clone(a);b.tp=C.ai[5].tp;rack(b).cond=40;const c=advance(b,{now:1000,active:false}).state;assert.equal(rack(c).cond,80);
});
test('GPU purchase prices count inventory as well as installed cards',()=>{
  let s=createState(0);near(purchasePrices(s).gpu[0].cost,36.6);s=apply(s,'gpu.extract',{rackId:1,index:0});assert.equal(purchasePrices(s).gpu[0].cost,0);
  s=apply(s,'gpu.install',{rackId:1,t:0});near(s.cc,300);assert.equal(s.inv.length,0);near(purchasePrices(s).gpu[0].cost,36.6);
});
test('GPU upgrade cost and source level cap are enforced server-side',()=>{
  const s=createState(0),q=quote(s,'gpu.upgrade',{rackId:1,index:0,n:4});near(q.cost,28.50443406);
  const a=apply(s,'gpu.upgrade',{rackId:1,index:0,n:4});assert.equal(rack(a).gpus[0].L,5);near(a.cc,271.49556594);
  error(()=>apply(a,'gpu.upgrade',{rackId:1,index:0,n:11}),'INVALID_ARGUMENT');const b=rich();rack(b).gpus[0].L=15;error(()=>apply(b,'gpu.upgrade',{rackId:1,index:0,n:1}),'GPU_LEVEL_CAP');
});
test('GPU installation enforces room, rack slots, power and affordability atomically',()=>{
  let s=createState(0);error(()=>apply(s,'gpu.install',{rackId:1,t:1}),'ROOM_LOCKED');s=apply(s,'gpu.install',{rackId:1,t:0});s=apply(s,'gpu.install',{rackId:1,t:0});error(()=>apply(s,'gpu.install',{rackId:1,t:0}),'RACK_FULL');
  const b=rich();rack(b).gpus[0].L=12;error(()=>apply(b,'gpu.install',{rackId:1,t:0}),'POWER_CAPACITY');
  const up=rich();up.objs.find(o=>o.k==='power').L=3;near(metrics(up).pc,powerCapacity(3));near(metrics(up).cl,capacity(1));
  const pq=quote(b,'gpu.install',{rackId:1,t:0});assert.equal(pq.reason,'POWER_CAPACITY');near(pq.details.need,tierKw(0,1));near(pq.details.free,8-tierKw(0,12));
  const c=createState(0);c.cc=0;error(()=>apply(c,'gpu.install',{rackId:1,t:0}),'INSUFFICIENT_FUNDS');assert.equal(c.cc,0);assert.equal(rack(c).gpus.length,1);
});
test('a batch keeps numbered stock first and charges progressively only for new chips',()=>{
  const s=rich();s.dc=5;const dest=rack(s);dest.L=25;dest.gpus=[];
  const unit=s.objs.find(o=>o.k==='power');Object.assign(unit,{superUnit:true,L:1,spent:0});
  s.inv=[{t:5,L:2},{t:0,L:5},{t:5,L:30,ser:'s1',no:17},{t:5,L:3}];
  const cmd={rackId:dest.id,t:5,count:5};
  for(const count of [0,9,null,'5'])error(()=>run(s,'gpu.install',{...cmd,count}),'INVALID_ARGUMENT');
  error(()=>run(s,'gpu.install',{...cmd,index:0}),'INVALID_ARGUMENT');
  error(()=>run(s,'gpu.install',{...cmd,maxCost:0}),'GPU_PRICE_CHANGED');
  const broke={...s,cc:0};error(()=>run(broke,'gpu.install',cmd),'INSUFFICIENT_FUNDS');assert.equal(broke.inv.length,4);assert.equal(dest.gpus.length,0);
  const result=run(s,'gpu.install',cmd),next=rack(result.state);
  assert.deepEqual(next.gpus.map(g=>g.L),[30,2,3,1,1]);assert.equal(next.gpus[0].no,17);
  assert.deepEqual(result.state.inv,[{t:0,L:5}]);assert.equal(result.result.count,5);
  near(result.result.cost,5e8*(1.22**2+1.22**3),.001);
});
test('placement rejects footprints, overlap, reserved decor and technician circle',()=>{
  const s=rich();for(const [i,j] of [[3,1],[8,0],[9,1],[3,4],[-1,0]])error(()=>apply(s,'object.place',{kind:'rack',i,j}),'SPACE_OCCUPIED');
  const a=apply(s,'object.place',{kind:'rack',i:5,j:1,r:2});assert.equal(a.objs.at(-1).r,2);
});
test('placement/rotation/leveling/refund return source inventory and investment',()=>{
  let s=rich(),cc=s.cc;s=apply(s,'object.upgrade',{id:1});near(cc-s.cc,150);assert.equal(rack(s).L,2);s=apply(s,'object.rotate',{id:1});assert.equal(rack(s).r,1);
  const sale=run(s,'object.sell',{id:1});assert.equal(sale.result.refund,135);assert.equal(sale.state.inv.length,1);assert.equal(sale.state.objs.some(o=>o.id===1),false);
  error(()=>apply(createState(0),'object.sell',{id:2}),'POWER_CAPACITY');error(()=>apply(createState(0),'object.sell',{id:5}),'OBJECT_NOT_SELLABLE');
});
test('rack25, shift4 and ordered technology/room gates are actual validations',()=>{
  const s=rich();rack(s).L=25;error(()=>apply(s,'object.upgrade',{id:1}),'OBJECT_LEVEL_CAP');s.shiftLvl=4;error(()=>apply(s,'shift.upgrade'),'SHIFT_LEVEL_CAP');
  error(()=>apply(s,'cooling.buy',{index:1}),'ROOM_LOCKED');s.dc=5;error(()=>apply(s,'cooling.buy',{index:2}),'TECHNOLOGY_ORDER');
  let a=apply(s,'cooling.buy',{index:1});assert.equal(a.ctech,1);a=apply(a,'tariff.buy',{index:1});assert.equal(a.tar,1);error(()=>apply(a,'room.expand'),'ROOM_LEVEL_CAP');
});
test('walking is durable, limited by real time, not a client teleport',()=>{
  const s=createState(0),r=run(s,'technician.approach',{id:5});assert.deepEqual(r.state.pos,[21,27]);assert(r.result.path.length>0);
  error(()=>apply(r.state,'shift.start'),'TECHNICIAN_TOO_FAR');const a=advance(r.state,{now:6/travelSpeed(MOTION_RULES.pathSpeed)*1000,active:true}).state;near(Math.hypot(a.pos[0]-21,a.pos[1]-27),6,.001);
  const b=advance(r.state,{now:10000,active:false}).state;assert.deepEqual(b.pos,[21,27]);const c=advance(r.state,{now:10000,active:true}).state;assert(c.pos[0]>40);
  assert.equal(run(c,'shift.start').state.q,1);error(()=>apply(s,'technician.move',{x:21,z:9}),'PATH_BLOCKED');
});
test('a new rack works as soon as it holds a GPU; there are no cables to connect',()=>{
  let s=apply(rich(),'object.place',{kind:'rack',i:5,j:1});const id=s.objs.at(-1).id;assert.equal(metrics(s).workingRacks,1);assert.equal('cables' in s.objs.at(-1),false);
  s=apply(s,'gpu.install',{rackId:id,t:0});assert.equal(metrics(s).workingRacks,2);error(()=>apply(s,'connection.set',{rackId:id,kind:'power',connected:true}),'UNKNOWN_COMMAND');
});
test('cabled saves drop the cables and unplugged racks start working again',()=>{
  const old=createState(0);Object.assign(rack(old),{powerConnected:false,dataConnected:true,unplugged:true,cables:{power:null,data:{sourceId:4,path:[[21,9],[33,9]]}}});
  old.bot={on:false,spent:0,n:{shift:0,fix:0,service:0,wire:3}};
  const s=advance(old,{now:1000,active:true}).state;for(const key of ['cables','powerConnected','dataConnected','unplugged'])assert.equal(key in rack(s),false,key);
  assert.equal('wire' in s.bot.n,false);assert.equal(metrics(s).workingRacks,1);assert.equal(validateState(s),true);
});
test('repair quote is equipment-dependent emergency fee .13 nominal CP, min .01',()=>{
  const s=brokenFixture();near(quote(s,'repair.start',{rackId:1}).cost,.663);rack(s).gpus=[{t:0,L:5}];near(quote(s,'repair.start',{rackId:1}).cost,3.315);rack(s).gpus=[];near(quote(s,'repair.start',{rackId:1}).cost,.01);
});
test('an overheat fix also restores wear in the same visit, as far as the CC after the fee covers',()=>{
  let s=brokenFixture();rack(s).cond=60;s.cc=1e6;let q=quote(s,'repair.start',{rackId:1});assert.equal(q.kind,'emergency');assert.equal(q.pct,40);near(q.cost,.663*41);
  s=approach(s,1);s=apply(s,'repair.start',{rackId:1});const cc=s.cc,r=run(s,'repair.finish',{jobId:s.repairJob.id},s.lastAt+3000);
  assert.equal(rack(r.state).alarm,false);assert.equal(rack(r.state).cond,100);near(r.result.cost,.663*41);near(r.state.cc,cc-.663*41+r.result.bonus,1e-6);
  const poor=brokenFixture();rack(poor).cond=60;poor.cc=.663*5.5;q=quote(poor,'repair.start',{rackId:1});assert.equal(q.pct,4);near(q.cost,.663*5);
  poor.cc=.5;assert.equal(quote(poor,'repair.start',{rackId:1}).reason,'INSUFFICIENT_FUNDS');
  // CC spent between start and finish shrinks the wear part, never the overheat fix itself
  let late=approach(brokenFixture(),1);rack(late).cond=60;late.cc=1e6;late=apply(late,'repair.start',{rackId:1});late.cc=.663*3;
  const d=run(late,'repair.finish',{jobId:late.repairJob.id},late.lastAt+3000);assert.equal(rack(d.state).alarm,false);near(d.result.cost,.663*3);near(rack(d.state).cond,62);
});
test('repair all fixes every broken or worn rack at once for the sum of the usual prices, or free from the warehouse',()=>{
  let s=brokenFixture();s.cc=1e6;const [W,D]=C.grid[s.dc];let at;for(let j=D-1;j>=0&&!at;j--)for(let i=0;i<W&&!at;i++)if(canPlace(s,i,j,'rack'))at={i,j};s=apply(s,'object.place',{kind:'rack',...at});const two=s.objs.filter(o=>o.k==='rack')[1];s=apply(s,'gpu.install',{rackId:two.id,t:0});
  const a=rack(s),b=s.objs.find(o=>o.id===two.id);a.cond=70;b.cond=90;s.cc=1e6;
  const per=o=>quote(s,'repair.start',{rackId:o.id}).per,cost=per(a)*31+per(b)*10,q=quote(s,'repair.all');
  assert.equal(q.available,true);assert.equal(q.racks,2);near(q.cost,cost,1e-6);
  const r=run(s,'repair.all');near(r.state.cc,s.cc-cost,1e-6);for(const o of r.state.objs.filter(o=>o.k==='rack')){assert.equal(o.alarm,false);assert.equal(o.cond,100);}
  assert.equal(r.result.racks,2);assert.equal(r.result.fixed,1);assert.equal(quote(r.state,'repair.all').reason,'REPAIR_NOT_NEEDED');
  const poor=JSON.parse(JSON.stringify(s));poor.cc=cost/2;assert.equal(quote(poor,'repair.all').reason,'INSUFFICIENT_FUNDS');
  // the warehouse item does the same for nothing and is spent once
  let w=JSON.parse(JSON.stringify(s));w.usdg=1;w=apply(w,'shop.upgrade',{id:'repair-all'});near(w.usdg,.75);assert.equal(w.store['repair-all'],1);
  const used=run(w,'store.use',{item:'repair-all'});near(used.state.cc,w.cc);assert.equal(rack(used.state).alarm,false);assert.equal(rack(used.state).cond,100);assert.equal('repair-all' in used.state.store,false);
  error(()=>run(apply(used.state,'shop.upgrade',{id:'repair-all'}),'store.use',{item:'repair-all'}),'REPAIR_NOT_NEEDED');
  // the tutorial overheat stays the technician's job
  const t=createState(0);Object.assign(rack(t),{alarm:true,alarmAt:0,tutorialAlarm:true});assert.equal(quote(t,'repair.all').reason,'REPAIR_NOT_NEEDED');
});
test('emergency repair requires approach and3real seconds, charges once across reload/request IDs',()=>{
  let s=brokenFixture();error(()=>apply(s,'repair.start',{rackId:1}),'TECHNICIAN_TOO_FAR');s=approach(s,1);const r=run(s,'repair.start',{rackId:1}),jobId=r.result.id;
  const start=r.state,cc=start.cc;assert.equal(rack(start).alarm,true);near(start.cc,s.cc);
  error(()=>run(start,'repair.finish',{jobId},start.lastAt+2999),'REPAIR_NOT_READY');
  const done=run(JSON.parse(JSON.stringify(start)),'repair.finish',{jobId},start.lastAt+3000);near(done.result.cost,.663);near(done.result.bonus,5);near(done.state.cc,cc-.663+5);assert.equal(rack(done.state).alarm,false);
  const replay=run(done.state,'repair.finish',{jobId});assert.equal(replay.result.replayed,true);near(replay.state.cc,done.state.cc);assert.equal(replay.state.repairReceipts.length,1);
});
test('repair quoted gear cannot change midjob and cancellation charges nothing',()=>{
  let s=approach(brokenFixture(),1);s=apply(s,'repair.start',{rackId:1});const cc=s.cc,j=s.repairJob.id;
  for(const [type,p] of [['gpu.upgrade',{rackId:1,index:0,n:1}],['gpu.install',{rackId:1,t:0}],['object.upgrade',{id:1}],['object.sell',{id:1}]])error(()=>apply(s,type,p),'REPAIR_BUSY');
  s=apply(s,'repair.cancel',{jobId:j});near(s.cc,cc);assert.equal(rack(s).alarm,true);error(()=>apply(s,'repair.finish',{jobId:j}),'REPAIR_NOT_FOUND');
});
test('wear repair keeps partial source affordability and no second fee',()=>{
  const f=createState(0);rack(f).cond=80;f.cc=2;let s=approach(f,1);
  const q=quote(s,'repair.start',{rackId:1});assert.equal(q.kind,'wear');assert.equal(q.pct,3);near(q.cost,1.989);s=apply(s,'repair.start',{rackId:1});const j=s.repairJob.id;
  const r=run(s,'repair.finish',{jobId:j},s.lastAt+3000),idle=advance(s,{now:s.lastAt+3000,active:true}).state;near(r.state.cc,idle.cc-q.cost);near(rack(r.state).cond,rack(idle).cond+3);assert.equal(r.result.bonus,0);
});
test('old incident cannot earn fast bonus after fresh process reload',()=>{
  let s=brokenFixture();s.activeSeconds=30;s=approach(s,1);s=apply(s,'repair.start',{rackId:1});const r=run(JSON.parse(JSON.stringify(s)),'repair.finish',{jobId:s.repairJob.id},s.lastAt+3000);assert.equal(r.result.bonus,0);
});
test('repair cannot finish without money or using a forged different job',()=>{
  let s=approach(brokenFixture(),1);s=apply(s,'repair.start',{rackId:1});const id=s.repairJob.id;s.cc=0;error(()=>run(s,'repair.finish',{jobId:id},s.lastAt+3000),'INSUFFICIENT_FUNDS');assert.equal(rack(s).alarm,true);error(()=>run(s,'repair.finish',{jobId:'repair-999'},s.lastAt+3000),'REPAIR_NOT_FOUND');
});
test('tutorial nine quest rewards are one-time with one scripted learning incident',()=>{
  let s=approach(createState(0),5);s=apply(s,'shift.start');assert.equal(s.q,1);
  s=apply(s,'gpu.upgrade',{rackId:1,index:0,n:4});assert.equal(s.q,2);s=apply(s,'object.place',{kind:'rack',i:5,j:1});assert.equal(s.q,3);
  s=apply(s,'gpu.install',{rackId:6,t:0});assert.equal(s.q,4);assert.equal(s.tutorialIncidentAt,s.activeSeconds+8);
  s=approach(s,6);
  assert.equal(s.objs.filter(o=>o.alarm).length,1);const id=s.objs.find(o=>o.alarm).id;s=approach(s,id);s=apply(s,'repair.start',{rackId:id});s=apply(s,'repair.finish',{jobId:s.repairJob.id},s.lastAt+3000);assert.equal(s.q,5);
  s=apply(s,'object.upgrade',{id:2});s=apply(s,'object.upgrade',{id:2});assert.equal(s.q,6);s=apply(s,'room.expand');assert.equal(s.q,7);
  s=apply(s,'demo.unlockArena');assert.equal(s.q,9);{const [lo,hi]=incidentWindow(s),w=s.nextIncidentAt-s.activeSeconds;assert(w>=lo-1e-9&&w<=hi+1e-9,w+' in '+lo+'..'+hi);}
  const cc=s.cc;assert.equal(advance(s,{now:s.lastAt,active:true}).state.cc,cc);
});
test('random incident cadence counts only active seconds after tutorial, max one',()=>{
  const s=shiftFixture();s.q=9;s.nextIncidentAt=70;s.flags={};let a=advance(s,{now:60000,active:false}).state;assert.equal(a.activeSeconds,0);assert.equal(rack(a).alarm,false);
  // Extend the running shift after a minute away.
  a.shiftUntil=100;a=advance(a,{now:130000,active:true}).state;assert.equal(a.activeSeconds,70);assert.equal(rack(a).alarm,true);a=advance(a,{now:130001,active:true}).state;
  const b=advance(a,{now:500000,active:true}).state;assert.equal(b.objs.filter(o=>o.alarm).length,1);assert.equal(b.activeSeconds,440);assert(b.nextIncidentAt>b.activeSeconds);
});
test('shop packs match source grants/prices once, GPU inventory not auto-installed',()=>{
  for(const item of C.packs){const s=rich(),r=run(s,'shop.pack',{id:item.id});near(r.result.cost,usdgOf(item.p));near(r.state.cc,s.cc+item.cc);assert.equal(r.state.inv.length,item.gpu[2]);assert.equal(rack(r.state).gpus.length,1);assert.equal(r.state.dc,item.dc);
    error(()=>apply(r.state,'shop.pack',{id:item.id}),'ALREADY_OWNED');if(item.id==='garage')assert.equal(r.state.starter,true);else assert.equal(r.state.cpPacks,1);for(const k of item.skins??[])assert(r.state.skins.includes(k));assert.equal(r.state.frost,item.frost||undefined);
  }
});
test('shop upgrades preserve interconnect, longer shift, booster stacking, twelve-hour CCkit',()=>{
  let s=rich();const net=metrics(s,{shift:true}).net,cc=s.cc;s=apply(s,'shop.upgrade',{id:'kit'});near(s.cc-cc,12*net,.1);
  s=apply(s,'shop.upgrade',{id:'auto'});assert.equal(describe(s).shift.length,8);assert.equal(s.shiftUntil,0);error(()=>apply(s,'shop.upgrade',{id:'auto'}),'ALREADY_OWNED');
  s=apply(s,'shop.upgrade',{id:'accel'});s=apply(s,'shop.upgrade',{id:'accel'});assert.equal(s.tpBoostUntil,0);assert.deepEqual(s.store,{'accel-24':2});
  s=apply(apply(s,'store.use',{item:'accel-24'}),'store.use',{item:'accel-24'});assert.equal(s.tpBoostUntil,48);assert.deepEqual(s.store,{});s=apply(s,'shop.upgrade',{id:'ic'});assert.equal(s.ic,true);
});
test('skins require ownership; no legend purchase or founder through negative price',()=>{
  let s=createState(0);error(()=>apply(s,'skin.wear',{id:'legend'}),'SKIN_NOT_OWNED');error(()=>apply(s,'shop.skin',{id:'legend'}),'ITEM_LOCKED');
  s=apply(s,'shop.skin',{id:'case'});assert.equal(s.techSkin,'graphite');s=apply(s,'skin.toggle',{id:'case',enabled:false});assert.equal(s.hwOff.case,true);s=apply(s,'skin.wear',{id:'std'});assert.equal(s.techSkin,'std');
});
test('demo ETH and Chatbot unlock remain explicit source demo actions',()=>{
  let s=createState(0);s=apply(s,'demo.usdg');near(s.usdg,10025);s=apply(s,'demo.unlockArena');assert.equal(s.tp,940);assert.equal(describe(s).ai.level,2);
});
test('arena preview/next are durable and free; practice needs the chosen offer and costs nothing',()=>{
  let s=apply(createState(0),'demo.unlockArena');s=apply(s,'arena.find');const first=s.arenaOffer.id;assert(s.arenaOffer.op.name);s=apply(s,'arena.next');assert.notEqual(s.arenaOffer.id,first);
  error(()=>apply(s,'arena.queue',{offerId:first}),'ARENA_OFFER_CHANGED');const r=run(s,'arena.queue',{offerId:s.arenaOffer.id});
  near(r.state.usdg,25);assert.equal(r.state.raid.n,0);assert.equal(r.state.match.mode,'ai');assert.equal(r.state.match.stake,0);assert.equal(r.state.match.started,false);
});
const queued=()=>{let s=apply(createState(0),'demo.unlockArena');s=apply(s,'arena.find');return apply(s,'arena.queue',{offerId:s.arenaOffer.id});};
test('seeded practice match persists RNG and settles once after reconnect, farm clock runs on',()=>{
  const s=queued(),partial=advance(s,{now:15000,active:true}).state,reloaded=JSON.parse(JSON.stringify(partial));
  const a=advance(partial,{now:70000,active:true}),b=advance(reloaded,{now:70000,active:false});assert.deepEqual(a.state.match,b.state.match);near(a.state.gameH,(70000-s.lastAt)/1000*s.speed/3600);assert(a.state.match.done&&a.state.match.settled);
  assert.equal(a.state.pvp.n,0);assert.equal(a.state.pvp.hist[0].practice,true);
  const c=advance(a.state,{now:90000,active:true}).state;near(c.usdg,a.state.usdg);assert.equal(c.pvp.hist.length,1);
  const end=apply(c,'arena.end');assert.equal(end.match,null);const resumed=advance(end,{now:91000,active:true}).state;near(resumed.gameH,end.gameH+s.speed/3600);
});
test('arena repairs need a burning rack, limit validated',()=>{
  let s=queued();while(!s.match.me.racks.some(r=>r.hot))s=advance(s,{now:s.lastAt+100,active:true}).state;
  const hot=s.match.me.racks.findIndex(r=>r.hot),cool=s.match.me.racks.findIndex(r=>!r.hot);
  error(()=>apply(s,'arena.repair',{index:3}),'INVALID_ARGUMENT');error(()=>apply(s,'arena.repair',{index:cool}),'ARENA_RACK_COOL');
  s=advance(s,{now:s.lastAt+500,active:true}).state;s=apply(s,'arena.repair',{index:hot});assert.equal(s.match.me.tech.mode,'run');
  const a=advance(s,{now:s.lastAt+3000,active:true}).state;assert.equal(a.match.me.racks[hot].hot,false);error(()=>apply(a,'gpu.install',{rackId:1,t:0}),'ARENA_BUSY');
});
test('arena leave runs the seeded match with no subsequent player repairs',()=>{
  const r=run(queued(),'arena.leave');assert(r.state.match.done&&r.state.match.me.left);assert.equal(r.state.pvp.hist.length,1);error(()=>apply(r.state,'arena.repair',{index:0}),'ARENA_NOT_ACTIVE');
});
test('arena crash before the start refunds and adds no completed match',()=>{
  const s=queued(),a=run(s,'arena.crash');near(a.state.usdg,25);assert.equal(a.state.pvp.n,0);assert.equal(a.state.raid.n,0);assert.equal(a.state.pvp.hist[0].r,'r');assert.equal(a.state.match,null);
  const b=advance(s,{now:3000,active:true}).state;error(()=>apply(b,'arena.crash'),'ARENA_NOT_REFUNDABLE');
});
test('M7.2 raids have no daily limit, an empty camp stops them; revenge is not counted and nothing is charged',()=>{
  const target=revenge=>({id:'raid-'+'b'.repeat(16),name:'neo_rack',seed:7,lvl:2,prog:0,loot:10,revenge});let s=apply(createState(0),'demo.unlockArena');
  s.raid.day=Math.floor(s.lastAt/864e5);s.raid.n=RULES.raidDaily;assert.equal(apply(s,'raid.start',{target:target(false)}).match.mode,'raid');
  const empty=structuredClone(s);for(const k in empty.army.camp)empty.army.camp[k]=0;error(()=>apply(empty,'raid.start',{target:target(false)}),'ARMY_EMPTY');
  const r=apply(s,'raid.start',{target:target(true)});assert.equal(r.match.mode,'raid');assert.equal(r.raid.n,RULES.raidDaily);near(r.usdg,s.usdg);near(r.cc,s.cc);
});
test('reset preserves settings and requires explicit confirmation, no reset during live repair/match',()=>{
  let s=apply(createState(1000,{locale:'en',musicBps:0}),'demo.usdg');error(()=>apply(s,'progress.reset'),'RESET_NOT_CONFIRMED');const r=run(s,'progress.reset',{confirmed:true});assert.equal(r.state.cc,300);assert.equal(r.state.usdg,0);assert.equal(r.state.settings.locale,'en');assert.equal(r.state.settings.musicBps,0);
  error(()=>apply(queued(),'progress.reset',{confirmed:true}),'ARENA_BUSY');
});
test('reducers leave input untouched on success and every rejected economic action',()=>{
  const s=createState(0),saved=JSON.stringify(s);apply(s,'gpu.upgrade',{rackId:1,index:0,n:1});assert.equal(JSON.stringify(s),saved);
  error(()=>apply(s,'object.place',{kind:'rack',i:3,j:1},10000),'SPACE_OCCUPIED');assert.equal(JSON.stringify(s),saved);error(()=>apply(s,'shop.skin',{id:'bogus'}),'ITEM_NOT_FOUND');assert.equal(JSON.stringify(s),saved);
});
test('validation rejects NaN, prototype keys, old epoch, duplicate objects, forged positions',()=>{
  for(const mutate of [s=>s.cc=NaN,s=>s.epoch='old',s=>s.objs.push(clone(s.objs[0])),s=>s.pos=[1,2],s=>{s.technician.x=21;s.technician.z=9;s.pos=[21,9];},s=>s.inv.push({t:9,L:1})]){const s=createState(0);mutate(s);assert.throws(()=>validateState(s),LabError);}
  const s=JSON.parse(JSON.stringify(createState(0)));s.flags=JSON.parse('{"__proto__":{"x":1}}');error(()=>validateState(s),'INVALID_STATE');
  for(const value of [NaN,Infinity,-1,.85,'0.3'])error(()=>apply(createState(0),'training.set',{value}),'INVALID_ARGUMENT');
});
test('all public commands are known and execute rejects unknown no silent fall-through',()=>{
  assert(COMMAND_TYPES.includes('arena.next')&&COMMAND_TYPES.includes('repair.finish')&&COMMAND_TYPES.includes('technician.approach'));error(()=>execute(createState(0),{type:'money.grant'},{now:0}),'UNKNOWN_COMMAND');
});
test('selling a power unit with other sufficient capacity keeps racks running',()=>{
  let s=apply(rich(),'object.place',{kind:'power',i:2,j:5});assert(metrics(s).pc>=16);s=apply(s,'object.sell',{id:2});assert.equal(metrics(s).workingRacks,1);assert(metrics(s).net>0);
});
test('new floor obstruction cancels a now-blocked walking path',()=>{
  let s=apply(rich(),'technician.approach',{id:5});s=apply(s,'object.place',{kind:'cool',i:7,j:5});assert.equal(s.technician.path.length,0);assert.equal(validateState(s),true);
});
test('physical actions/finish cannot run while OFF or hidden; a completed job is retained for wake',()=>{
  for(const [type,p] of [['technician.move',{x:21,z:33}],['technician.approach',{id:5}],['shift.start',{}]])error(()=>run(createState(0),type,p,0,false),'ACTIVE_REQUIRED');
  let s=approach(brokenFixture(),1);s=apply(s,'repair.start',{rackId:1});const jobId=s.repairJob.id;s=advance(s,{now:s.lastAt+5000,active:false}).state;error(()=>run(s,'repair.finish',{jobId},s.lastAt,false),'ACTIVE_REQUIRED');assert.equal(rack(s).alarm,true);
  const done=run(s,'repair.finish',{jobId},s.lastAt,true);assert.equal(rack(done.state).alarm,false);assert.equal(done.state.repairReceipts.length,1);
});
test('incident occurs at exact deadline and has no new random failures while offline',()=>{
  const s=shiftFixture();s.q=9;s.nextIncidentAt=70;const a=advance(s,{now:70000,active:true});assert.equal(rack(a.state).alarm,true);assert(a.events.some(e=>e.type==='rack.incident'));
  const b=advance(s,{now:70000,active:false});assert.equal(rack(b.state).alarm,false);assert.equal(b.state.nextIncidentAt,70);
});
test('pool work counts real seconds at ×60 only; old DP saves migrate to hs',()=>{
  const s=shiftFixture(),hash=metrics(s).hash;assert.ok(hash>0);assert.equal(describe(s).mining,true);assert.equal(describe(s).demo,undefined);
  near(advance(s,{now:10000,active:false}).state.hs,hash*10,1e-9);
  for(const speed of [1,600]){const t=structuredClone(s);t.speed=speed;assert.equal(describe(t).mining,false);assert.equal(advance(t,{now:10000,active:false}).state.hs,0);}
  const old=structuredClone(createState(0));delete old.hs;old.dp=1234;const m=advance(old,{now:1000,active:false}).state;assert.equal(m.dp,undefined);assert.ok(m.hs>0);
});
test('explicit source crash flag refunds atomically without a 2.4-second network race',()=>{
  let s=apply(createState(0),'demo.unlockArena');s=apply(s,'arena.find');const r=run(s,'arena.queue',{offerId:s.arenaOffer.id,crash:true});near(r.state.usdg,25);assert.equal(r.state.raid.n,0);assert.equal(r.state.pvp.n,0);assert.equal(r.state.match,null);assert.equal(r.result.crash,true);assert.equal(r.state.arenaOffer,null);
});
test('the arena takes no stakes: the stake and PvP commands are gone',()=>{const s=apply(createState(0),'demo.unlockArena');for(const type of ['arena.stake','arena.pvp'])error(()=>apply(s,type,{index:0,stakeIndex:0}),'UNKNOWN_COMMAND');});
test('reset cannot reuse earlier generation repair/arena offer IDs',()=>{
  let s=apply(createState(0),'demo.unlockArena');s=apply(s,'arena.find');const old=s.arenaOffer.id;s=apply(s,'progress.reset',{confirmed:true},5000);s=apply(s,'demo.unlockArena');s=apply(s,'arena.find');assert.notEqual(s.arenaOffer.id,old);error(()=>apply(s,'arena.queue',{stakeIndex:2,offerId:old}),'ARENA_OFFER_CHANGED');
  let b=approach(brokenFixture(),1);b=apply(b,'repair.start',{rackId:1});const oldJob=b.repairJob.id;b=apply(b,'repair.cancel',{jobId:oldJob});b=apply(b,'progress.reset',{confirmed:true},b.lastAt+5000);b=apply(b,'object.place',{kind:'rack',i:3,j:1});const newRack=b.objs.find(o=>o.k==='rack');b=apply(b,'gpu.install',{rackId:newRack.id,t:0});rack(b).alarm=true;rack(b).alarmAt=0;b=approach(b,newRack.id);b=apply(b,'repair.start',{rackId:newRack.id});assert.notEqual(b.repairJob.id,oldJob);error(()=>apply(b,'repair.finish',{jobId:oldJob}),'REPAIR_NOT_FOUND');
});

test('tutorial overheat is re-armed by the next shift when the first clock passed off-shift', () => {
  let now = Date.parse('2026-10-14T10:00:00Z'), s = createState(now);
  const step = seconds => { now += seconds * 1000; s = advance(s, {now, active: true}).state; };
  const run = (type, payload = {}) => { now += 10; s = execute(s, {type, payload}, {now, active: true}).state; };
  run('technician.approach', {id: 5}); step(5); run('shift.start');
  run('gpu.upgrade', {rackId: 1, index: 0, n: 4});
  step(300); assert.equal(s.shiftUntil > s.gameH, false);
  s.cc += 5000;
  run('object.place', {kind: 'rack', i: 6, j: 5}); run('gpu.install', {rackId: 6, t: 0});
  assert.equal(s.q, 4);
  step(30);
  assert.equal(s.tutorialIncidentAt, null);
  assert.equal(s.objs.some(o => o.alarm), false);
  run('technician.approach', {id: 5}); step(5); run('shift.start');
  assert.ok(s.tutorialIncidentAt > s.activeSeconds);
  step(10);
  assert.equal(s.objs.some(o => o.alarm), true);
});

test('overheat incidents follow the cooling reserve and coolers grow like power units', () => {
  for(let L=1;L<=45;L++)near(capacity(L),powerCapacity(L));
  const farm=(coolL,gpus)=>{const s=createState(Date.now());s.q=9;s.setupStep=2;const rack=s.objs.find(o=>o.k==='rack')||(s.objs.push({id:99,k:'rack',i:3,j:1,r:0,L:25,spent:0,gpus:[],cond:100,alarm:false}),s.objs.at(-1));
    rack.L=25;rack.gpus=Array.from({length:gpus},()=>({t:0,L:40}));s.objs.find(o=>o.k==='cool').L=coolL;s.objs.find(o=>o.k==='power').L=40;return s;};
  const delays=s=>Array.from({length:40},()=>incidentDelay(s));
  const hot=farm(1,8),cool=farm(40,1);
  assert(metrics(hot,{shift:true}).over,'hot farm overheats');assert(metrics(cool,{shift:true}).cl>=1.25*metrics(cool,{shift:true}).heat,'cool farm has reserve');
  for(const d of delays(hot))assert(d>=RULES.incidentMin&&d<=RULES.incidentMax);
  for(const d of delays(cool))assert(d>=RULES.incidentCoolMin&&d<=RULES.incidentCoolMax);
  const [lo,hi]=incidentWindow(createState(Date.now()));assert.equal(lo,RULES.incidentCoolMin);assert.equal(hi,RULES.incidentCoolMax);
});
test('M12: limited packs, their outfits and the permafrost access survive a progress reset; ordinary packs do not',()=>{
  let s=rich();for(const id of ['dc','hyper','genesis'])s=apply(s,'shop.pack',{id});s=apply(s,'progress.reset',{confirmed:true});
  assert.deepEqual(s.packs,{hyper:true,genesis:true});assert.deepEqual(s.skins,['founder','genesis']);assert.equal(s.frost,true);
  s.usdg=1e6;error(()=>apply(s,'shop.pack',{id:'genesis'}),'ALREADY_OWNED');assert.equal(apply(s,'shop.pack',{id:'dc'}).packs.dc,true);
});
