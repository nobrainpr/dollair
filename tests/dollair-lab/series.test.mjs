import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,validateState,metrics,farmPower,purchasable,purchasePrices,gpuCp,seriesOwned,tierKw,LabError} from '../../src/dollair-lab/domain.js';
import {legacyState as createState} from './legacy-fixture.mjs';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
const apply=(s,type,payload={},now=s.lastAt)=>execute(s,{type,payload},{now,active:true}).state;
const grant=(s,n,serial)=>execute(s,{type:'purchase.grant',payload:{type:'shop.upgrade',id:'gpu-s1',order:'0x'+String(n).padStart(64,'0'),...(serial?{serial}:{})}},{now:s.lastAt,active:false,internal:true});
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const rich=()=>{const s=createState(0);s.cc=1e15;s.usdg=1e6;s.setupStep=2;return s;};

test('M14: series S1 is 9.99, 500 units, up to 3 an account, +20% compute',()=>{
  const item=C.upgrades.find(u=>u.id==='gpu-s1'),x=C.series.find(x=>x.id===item.series);
  assert.equal(item.p,999);assert.equal(x.limit,500);assert.equal(x.max,3);assert.equal(x.cp,1.2);
});
test('M14: a granted series GPU is the room\'s best tier at the best GPU level, numbered, in the warehouse',()=>{
  let s=rich();s.dc=2;s.inv.push({t:0,L:7});
  const r=grant(s,1,17);s=r.state;const g=s.inv.at(-1);
  assert.deepEqual(g,{t:2,L:7,ser:'s1',no:17});assert(r.events.some(e=>e.type==='gpu.series.granted'&&e.no===17));
  assert.equal(gpuCp(g),7*C.gpu[2].cp*1.2);assert.equal(validateState(JSON.parse(JSON.stringify(s))),true);
  // a new player still gets a useful card: at least level 5, never above the room or the paid level cap
  const fresh=grant(rich(),2).state.inv.at(-1);assert.deepEqual(fresh,{t:0,L:5,ser:'s1'});
});
test('M14: the fourth series GPU is refused; the series does not raise ordinary GPU prices',()=>{
  let s=rich();const price=purchasePrices(s).gpu[0].cost;
  for(let n=1;n<=3;n++)s=grant(s,n,n).state;assert.equal(seriesOwned(s,'s1'),3);
  assert.equal(purchasable(s,'shop.upgrade','gpu-s1').reason,'SERIES_LIMIT');assert.throws(()=>grant(s,4,4),e=>e.code==='SERIES_LIMIT');
  s.inv=s.inv.filter(g=>!g.ser);assert.equal(purchasePrices(s).gpu[0].cost,price);
});
test('M14: installing keeps the number, extra compute at the same power; a reset keeps series GPUs',()=>{
  let s=rich();s=apply(s,'object.place',{kind:'rack',i:5,j:1});const rack=s.objs.at(-1).id;s=grant(s,1,9).state;
  const before=metrics(s,{shift:true});s=apply(s,'gpu.install',{rackId:rack,t:0});
  const g=s.objs.find(o=>o.id===rack).gpus[0];assert.equal(g.no,9);assert.equal(g.ser,'s1');
  assert.equal(metrics(s,{shift:true}).kw-before.kw,tierKw(0,g.L));assert(farmPower(s)>0);
  s=apply(s,'shop.unlock',{id:'slot-rack'});s=apply(s,'object.place',{kind:'rack',i:2,j:5});const second=s.objs.at(-1).id;s.inv.push({t:0,L:1});s=grant(s,2,10).state;
  s=apply(s,'gpu.install',{rackId:second,t:0,index:0});assert.equal(s.objs.find(o=>o.id===second).gpus[0].ser,undefined,'a chosen warehouse GPU');
  error(()=>apply(s,'gpu.install',{rackId:second,t:0,index:99}),'INVALID_ARGUMENT');
  s=apply(s,'progress.reset',{confirmed:true});assert.deepEqual(s.inv.map(g=>g.no).sort(),[10,9].sort());
  assert.equal(validateState(JSON.parse(JSON.stringify(s))),true);
});
test('M14: a demo purchase gives an unnumbered series GPU; a forged number is rejected',()=>{
  let s=apply(rich(),'shop.upgrade',{id:'gpu-s1'});assert.equal(s.inv.at(-1).no,undefined);assert.equal(s.inv.at(-1).ser,'s1');
  assert.throws(()=>execute(rich(),{type:'purchase.grant',payload:{type:'shop.upgrade',id:'accel',order:'0x'+'1'.padStart(64,'0'),serial:3}},{now:0,active:false,internal:true}),e=>e.code==='INVALID_ARGUMENT');
  const bad=rich();bad.inv.push({t:0,L:1,ser:'s9'});assert.throws(()=>validateState(bad));
});
