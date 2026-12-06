import test from 'node:test';
import assert from 'node:assert/strict';
import {legacyState} from './legacy-fixture.mjs';
import {execute,advance,createState,validateState,describe,storeItem,metrics,quote,tierKw} from '../../src/dollair-lab/domain.js';
import {catalogue as C,RULES as K} from '../../src/dollair-lab/catalog.js';
import {HOUR_MS} from '../../src/dollair-lab/consumables.js';
const T=Date.parse('2026-10-29T10:00:00Z');
const run=(s,type,payload={},now=s.lastAt)=>execute(s,{type,payload},{now,active:true});
const rejects=(fn,code)=>assert.throws(fn,e=>e.code===code);
function farm(){const s=legacyState(T);s.usdg=200;s.q=9;s.shiftUntil=10000;s.tp=C.ai[K.arenaUnlock].tp;s.nextIncidentAt=null;s.army.auto=false;return s;}

test('warehouse keys name supplies, accelerators and free levels, and nothing else',()=>{
 assert.deepEqual(storeItem('train-30m'),{key:'train-30m',effect:'training',h:.5,x:1.5});
 assert.deepEqual(storeItem('shield-24h'),{key:'shield-24h',effect:'shield',h:24});
 assert.deepEqual(storeItem('accel-6'),{key:'accel-6',effect:'accel',gh:6});
 assert.deepEqual(storeItem('up-def-2'),{key:'up-def-2',effect:'up',kind:'def',n:2});
 for(const bad of ['train-0h','train-99h','shield-30','accel-0','up-power-1','up-rack-0','up-rack-10','__proto__',1,null])assert.equal(storeItem(bad),null,String(bad));
});
test('a new lab and an old save both start with an empty warehouse; a broken one is refused',()=>{
 assert.deepEqual(createState(T).store,{});const old=farm();delete old.store;assert.deepEqual(advance(old,{now:T}).state.store,{});
 for(const store of [{'train-1h':0},{'train-1h':1.5},{'gold':1},[]]){const s=createState(T);s.store=store;rejects(()=>validateState(s),'INVALID_STATE');}
});
test('an already sealed First Drop from the old offer opens with five rewards',()=>{
 const old=farm();old.firstDrop={balance:998701,serial:1,tgeCents:0,packs:{garage:{id:1,seed:3}}};
 const opened=run(old,'demo.drop.open',{tier:'garage',id:1}).state;
 assert.equal(opened.firstDrop.balance,998701);
 assert.equal(opened.firstDrop.packs.garage.rewards.length,5);
 assert.equal(opened.store['drop-unlock-gpu-10'],undefined);
});
test('a sealed 322.80 pack keeps the six-reward offer it was bought with',()=>{
 const old=farm();delete old.packProgression;old.firstDrop={balance:967720,serial:1,tgeCents:0,packs:{top:{id:1,seed:3,version:2,price:32280}}};
 const opened=run(old,'demo.drop.open',{tier:'top',id:1}).state;
 assert.equal(opened.packProgression,true);
 assert.equal(opened.firstDrop.packs.top.price,32280);
 assert.equal(opened.firstDrop.packs.top.rewards.length,6);
 assert.equal(opened.store['drop-super-power'],undefined);
});
test('the premium drop grants Beep and paired super racks; each rack is reusable and unique when installed',()=>{
 let s=farm(); const before=metrics(s), buildPrice=quote(s,'object.place',{kind:'power'}).cost;
 s=run(s,'demo.drop.buy',{tier:'top',entropy:3}).state;
 assert.equal(s.firstDrop.balance,952001);
 s=run(s,'demo.drop.open',{tier:'top',id:1}).state;
 assert.equal(s.store['drop-unlock-gpu-10'],undefined);
 assert.equal(s.firstDrop.packs.top.rewards[5].progression,true);
 assert.equal(s.store['drop-bot'],1);assert.equal(s.store['drop-super-cool'],1);assert.equal(s.store['drop-super-power'],1);
 s=run(s,'store.use',{item:'drop-bot'}).state;assert.equal(s.bot.care.until,T+7*24*HOUR_MS);
 rejects(()=>run(s,'store.use',{item:'drop-super-power'}),'SUPER_UNIT_PLACE');
 const power={kind:'power',superUnit:true,i:2,j:1};
 const placed=run(s,'object.place',power);s=placed.state;
 assert.equal(placed.result.cost,0);assert.equal(metrics(s).pc,before.pc+C.superUnits.power.kw);
 assert.equal(quote(s,'object.place',{kind:'power'}).cost,buildPrice);
 s=run(s,'demo.super.buy',{kind:'power'}).state;assert.equal(s.usdg,141);
 rejects(()=>run(s,'object.place',{...power,i:3}),'SUPER_UNIT_LIMIT');
 s=run(s,'object.place',{kind:'cool',superUnit:true,i:4,j:1}).state;
 assert.equal(metrics(s).cl,before.cl+C.superUnits.cool.kw);
 const reusable=run(s,'object.sell',{id:placed.result.id});
 assert.equal(reusable.result.refund,0);assert.equal(reusable.state.store['drop-super-power'],2);
 assert.equal(metrics(reusable.state).pc,before.pc);
 assert.equal(run(s,'progress.reset',{confirmed:true}).state.store['drop-super-cool'],1);
});
test('one pair of super racks runs three full racks of level-50 Wafer chips on shift',()=>{
 let s=farm();s.dc=5;s.cc=1e12;s.store={'drop-super-power':1,'drop-super-cool':1};
 s.inv=Array.from({length:24},()=>({t:5,L:50}));
 for(const i of [5,6])s=run(s,'object.place',{kind:'rack',i,j:2}).state;
 const racks=s.objs.filter(o=>o.k==='rack');for(const rack of racks){rack.L=25;rack.gpus=[];}
 rejects(()=>run(s,'gpu.install',{rackId:racks[0].id,t:5,count:8}),'POWER_CAPACITY');
 for(const [kind,i] of [['power',2],['cool',4]])s=run(s,'object.place',{kind,i,j:1,superUnit:true}).state;
 for(const rack of racks){const r=run(s,'gpu.install',{rackId:rack.id,t:5,count:8});s=r.state;assert.equal(r.result.count,8);assert.equal(r.result.cost,0);}
 const m=metrics(s,{shift:true});assert.equal(s.inv.length,0);assert.equal(m.nominalKw,24*tierKw(5,50));
 assert.equal(m.up,1);assert.equal(m.over,false);assert.ok(m.cl>=1.25*m.heat);
});
test('wheel supplies go to the warehouse and describe() lists what is kept',()=>{
 let s=advance(farm(),{now:T}).state;s.wheel.first=1;s=run(s,'wheel.spin',{wheel:'paid',entropy:1}).state;
 assert.deepEqual(s.wheel.log[0].g,{buy:['shop.unlock','slot-rack']},'the first spin is the rack slot');
 s.store={'train-30m':1,'shield-2h':2,'up-rack-3':1,'accel-24':1};const list=describe(s).store;
 assert.deepEqual(list.map(x=>[x.key,x.count]),[['train-30m',1],['shield-2h',2],['accel-24',1],['up-rack-3',1]]);
 s=run(s,'store.use',{item:'shield-2h'}).state;assert.equal(s.consumables.shieldUntil,T+2*HOUR_MS);assert.equal(s.store['shield-2h'],1);
 s=run(s,'store.use',{item:'train-30m'}).state;assert.equal(s.consumables.trainingUntil,T+HOUR_MS/2);assert.equal(s.store['train-30m'],undefined);
});
test('free levels raise what stands when used, and stay kept when they would raise nothing',()=>{
 let s=farm();s.store={'up-rack-3':1};const rack=s.objs.find(o=>o.k==='rack'),L=rack.L,spent=rack.spent;
 const r=run(s,'store.use',{item:'up-rack-3'});assert.deepEqual(r.result,{up:{rack:3},item:'up-rack-3',left:0});
 const t=r.state.objs.find(o=>o.id===rack.id);assert.equal(t.L,L+3);assert.equal(t.spent,spent,'a free level adds nothing to a refund');
 s=farm();for(const o of s.objs)if(o.k==='rack')o.L=10;s.store={'up-rack-1':1};rejects(()=>run(s,'store.use',{item:'up-rack-1'}),'NOTHING_TO_UPGRADE');
 rejects(()=>run(s,'store.use',{item:'up-gpu-1'}),'STORE_EMPTY');rejects(()=>run(s,'store.use',{item:'gold'}),'INVALID_ARGUMENT');
});

test('batch shield use validates quantity and stock atomically; other warehouse effects still consume one',()=>{
 let s=farm();s.store={'shield-24h':30,'train-1h':2,'repair-all':2};
 for(const count of [0,-1,1.5,'30',null,10000]){
  rejects(()=>run(s,'store.use',{item:'shield-24h',count}),'INVALID_ARGUMENT');
 }
 rejects(()=>run(s,'store.use',{item:'shield-24h',count:31}),'STORE_EMPTY');
 for(const item of ['train-1h','repair-all'])rejects(()=>run(s,'store.use',{item,count:2}),'INVALID_ARGUMENT');
 assert.equal(s.store['shield-24h'],30);assert.equal(s.consumables.shieldUntil,0);
 const r=run(s,'store.use',{item:'shield-24h',count:7});assert.equal(r.result.count,7);assert.equal(r.result.left,23);assert.equal(r.state.consumables.shieldUntil,T+7*24*HOUR_MS);
 s=run(r.state,'store.use',{item:'shield-24h',count:23}).state;assert.equal(s.consumables.shieldUntil,T+30*24*HOUR_MS);assert.equal(s.store['shield-24h'],undefined);
 rejects(()=>run(s,'store.use',{item:'shield-24h',count:30}),'STORE_EMPTY');
});
