import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,advance,metrics,quote,describe,purchasable,canPlace,levelCap,buildLimit,LabError,validateState} from '../../src/dollair-lab/domain.js';
import {legacyState as createState} from './legacy-fixture.mjs';
import {catalogue as C,RULES} from '../../src/dollair-lab/catalog.js';
import {catalogueItems} from '../../server/dollair-lab/payments.mjs';

// Paid progression (M3): round levels open per type for USDG, free building limits per room, capacity steps.
const run=(s,type,payload={})=>execute(s,{type,payload},{now:s.lastAt,active:true});
const apply=(s,type,payload={})=>run(s,type,payload).state;
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const rack=s=>s.objs.find(o=>o.k==='rack'),unit=(s,k)=>s.objs.find(o=>o.k===k);
const rich=()=>{const s=createState(0);s.cc=1e15;s.usdg=1e6;return s;};
const cell=(s,kind)=>{const [W,D]=C.grid[s.dc];for(let j=D-1;j>=0;j--)for(let i=0;i<W;i++)if(canPlace(s,i,j,kind))return{kind,i,j};throw new Error('no free cell');};
const count=(s,k)=>s.objs.filter(o=>o.k===k).length;

test('levels 10/20/30/40/50 open per type for USDG, in order, once each',()=>{
  let s=rich();rack(s).gpus[0].L=9;unit(s,'power').L=40;unit(s,'cool').L=40;
  const q=quote(s,'gpu.upgrade',{rackId:1,index:0,n:1});
  assert.equal(q.reason,'LEVEL_LOCKED');assert.deepEqual(q.details,{kind:'gpu',level:10,price:99,id:'gpu-10'});
  error(()=>run(s,'shop.unlock',{id:'gpu-20'}),'TECHNOLOGY_ORDER');
  const usdg=s.usdg;s=apply(s,'shop.unlock',{id:'gpu-10'});assert.equal(s.usdg,usdg-.99);assert.equal(levelCap(s,'gpu'),19);
  error(()=>run(s,'shop.unlock',{id:'gpu-10'}),'ALREADY_OWNED');
  s=apply(s,'gpu.upgrade',{rackId:1,index:0,n:6});assert.equal(rack(s).gpus[0].L,15);
  // The room cap still comes first: the Garage stops GPUs at 15 whatever was bought.
  error(()=>run(s,'gpu.upgrade',{rackId:1,index:0,n:1}),'GPU_LEVEL_CAP');
  s.dc=1;rack(s).gpus[0].L=19;assert.equal(quote(s,'gpu.upgrade',{rackId:1,index:0,n:1}).details.price,199);
  for(const id of ['gpu-20','gpu-30','gpu-40','gpu-50'])s=apply(s,'shop.unlock',{id});
  assert.equal(levelCap(s,'gpu'),Infinity);assert.equal(s.lv.gpu,5);
});

test('racks, power and cooling stop at 9 until their step is bought; racks have two steps',()=>{
  let s=rich();
  for(const k of ['rack','power','cool']){const o=unit(s,k);o.L=9;const q=quote(s,'object.upgrade',{id:o.id});assert.equal(q.reason,'LEVEL_LOCKED');assert.equal(q.details.id,k+'-10');}
  s=apply(s,'shop.unlock',{id:'power-10'});s=apply(s,'object.upgrade',{id:unit(s,'power').id});assert.equal(unit(s,'power').L,10);
  assert.equal(quote(s,'object.upgrade',{id:unit(s,'cool').id}).reason,'LEVEL_LOCKED');
  assert.deepEqual(C.unlocks.filter(u=>u.kind==='rack').map(u=>u.id),['rack-10','rack-20']);
  s=apply(apply(s,'shop.unlock',{id:'rack-10'}),'shop.unlock',{id:'rack-20'});assert.equal(levelCap(s,'rack'),Infinity);
  rack(s).L=25;error(()=>run(s,'object.upgrade',{id:rack(s).id}),'OBJECT_LEVEL_CAP');
});

test('each room has a free building limit; slots and packs add to it',()=>{
  let s=rich();
  assert.deepEqual(['rack','power','cool'].map(k=>buildLimit(s,k)),[2,4,4]);
  s=apply(s,'object.place',cell(s,'rack'));
  const q=quote(s,'object.place',{kind:'rack'});assert.equal(q.reason,'BUILD_LIMIT');assert.deepEqual(q.details,{kind:'rack',limit:2,add:1,price:99,id:'slot-rack'});
  s=apply(s,'shop.unlock',{id:'slot-rack'});assert.equal(buildLimit(s,'rack'),3);s=apply(s,'object.place',cell(s,'rack'));assert.equal(count(s,'rack'),3);
  s=apply(s,'shop.unlock',{id:'slot-power'});assert.equal(buildLimit(s,'power'),6);
  // The Garage pack moves the lab to the Basement and adds +1 rack, +2 power and +2 cooling slots.
  s=apply(s,'shop.pack',{id:'garage'});assert.equal(s.dc,1);assert.deepEqual(['rack','power','cool'].map(k=>buildLimit(s,k)),[3+1+1,6+2+2,6+2]);
  assert.deepEqual(describe(s).progress.limit.rack,{n:3,max:5});
  for(let i=1;i<C.progress.slotMax;i++)s=apply(s,'shop.unlock',{id:'slot-rack'});
  error(()=>run(s,'shop.unlock',{id:'slot-rack'}),'SLOTS_MAX');assert.equal(purchasable(s,'shop.unlock','slot-rack').reason,'SLOTS_MAX');
});

test('permanent capacity steps add 10% each to every power or cooling unit, up to 30%',()=>{
  let s=rich();const pc=metrics(s).pc,cl=metrics(s).cl;
  error(()=>run(s,'shop.unlock',{id:'boost-power-2'}),'TECHNOLOGY_ORDER');
  s=apply(s,'shop.unlock',{id:'boost-power-1'});assert.ok(Math.abs(metrics(s).pc-pc*1.1)<1e-9);assert.equal(metrics(s).cl,cl);
  s=apply(apply(s,'shop.unlock',{id:'boost-power-2'}),'shop.unlock',{id:'boost-power-3'});assert.ok(Math.abs(metrics(s).pc-pc*1.3)<1e-9);
  error(()=>run(s,'shop.unlock',{id:'boost-power-3'}),'ALREADY_OWNED');
  s=apply(s,'shop.unlock',{id:'boost-cool-1'});assert.ok(Math.abs(metrics(s).cl-cl*1.1)<1e-9);assert.deepEqual(describe(s).progress.bonus,{power:1.3,cool:1.1});
});

test('older saves keep what they reached: passed steps open and extra buildings count as bought',()=>{
  const s=rich();delete s.lv;delete s.slots;delete s.boost;s.dc=3;
  rack(s).gpus[0].L=26;s.inv.push({t:0,L:31});unit(s,'power').L=54;unit(s,'cool').L=19;
  for(let n=0;n<12;n++){const {i,j}=cell(s,'cool');s.objs.push({i,j,k:'cool',id:s.nid++,r:0,L:40,spent:1});}
  assert.equal(validateState(s),true);
  assert.equal(purchasable(s,'shop.unlock','gpu-40').ok,true);
  const m=advance(s,{now:s.lastAt,active:true}).state;
  assert.deepEqual(m.lv,{gpu:3,rack:0,power:5,cool:4});assert.deepEqual(m.slots,{rack:0,power:0,cool:3});assert.deepEqual(m.boost,{power:0,cool:0});
  assert.equal(levelCap(m,'power'),Infinity);assert.equal(buildLimit(m,'cool'),13);
  assert.equal(quote(m,'object.place',{kind:'cool'}).reason,'BUILD_LIMIT');
});

test('a verified payment grants a step, a reset keeps it, and every SKU fits the store contract',()=>{
  let s=createState(0);
  s=execute(s,{type:'purchase.grant',payload:{type:'shop.unlock',id:'cool-10',order:'0x'+'a'.repeat(64)}},{now:0,internal:true}).state;
  assert.equal(s.lv.cool,1);
  s=execute(s,{type:'progress.reset',payload:{confirmed:true}},{now:1000}).state;assert.equal(s.lv.cool,1);assert.equal(s.objs.filter(o=>o.k==='rack').length,0);
  const rows=catalogueItems(C).filter(x=>x.type==='shop.unlock');
  assert.equal(rows.length,C.unlocks.length);assert.equal(rows.length,17+3+6+12+12+3,"three colour steps for the original four robots, wave 1 and the drone operator");
  for(const x of rows)assert.ok(x.key.startsWith('unlock:')&&x.key.length<=31,x.key);
  assert.deepEqual([...new Set(C.unlocks.filter(u=>u.kind).map(u=>u.p))],[99,199,299,399,499]);
});


test('Gold opens every equipment step and robot colour immediately, including early-lab max levels',()=>{
  let s=rich();unit(s,'power').L=40;unit(s,'cool').L=40;
  s=apply(s,'demo.drop.buy',{tier:'lab',entropy:3});
  assert.equal(s.packProgression,true);
  assert.deepEqual(s.lv,C.progress.kinds);
  assert.equal(s.cc,1e15);
  assert.equal(s.dc,0);
  assert.equal(s.firstDrop.packs.lab.rewards,undefined);
  for(const k of Object.keys(C.robotName))assert.equal(s.army.tier[k],C.army.tiers.length-1);
  assert.equal(quote(s,'robot.upgrade',{unit:'printer'}).reason,'ROBOT_LOCKED');
  rack(s).L=24;rack(s).gpus[0].L=49;
  s=apply(s,'object.upgrade',{id:rack(s).id});s=apply(s,'gpu.upgrade',{rackId:1,index:0,n:1});
  assert.equal(rack(s).L,25);assert.equal(rack(s).gpus[0].L,50);
  s=apply(s,'gpu.extract',{rackId:1,index:0});s=apply(s,'gpu.install',{rackId:1,t:0});
  assert.equal(rack(s).gpus[0].L,50);
  s=apply(s,'demo.unlockArena');assert.equal(s.tp,C.ai[RULES.arenaUnlock].tp);
  for(let i=1;i<C.army.lvMax;i++)s=apply(s,'robot.upgrade',{unit:'printer'});
  assert.equal(s.army.lv.printer,C.army.lvMax);
  assert.equal(purchasable(s,'shop.unlock','robot-printer-black').reason,'ALREADY_OWNED');
  s=apply(s,'progress.reset',{confirmed:true});assert.equal(s.packProgression,true);
  assert.deepEqual(s.lv,C.progress.kinds);assert.equal(s.army.lv.printer,1);assert.equal(s.army.tier.printer,3);
});

test('old Founder and Genesis saves gain full upgrades without needing to buy again',()=>{
  for(const id of ['hyper','genesis']){
    const s=rich();delete s.packProgression;s.packs[id]=true;
    const restored=advance(s,{now:s.lastAt}).state;
    assert.equal(restored.packProgression,true);assert.deepEqual(restored.lv,C.progress.kinds);
    assert.equal(restored.army.tier.printer,3);
  }
  for(const id of ['hyper','genesis']){
    const s=apply(rich(),'shop.pack',{id});
    assert.equal(s.packProgression,true);assert.deepEqual(s.lv,C.progress.kinds);
  }
});
