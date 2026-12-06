import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,advance,validateState,metrics,quote,farmPower,purchasable,LabError} from '../../src/dollair-lab/domain.js';
import {legacyState as createState} from './legacy-fixture.mjs';
import {catalogue as C,tierKw} from '../../src/dollair-lab/catalog.js';
const apply=(s,type,payload={},now=s.lastAt)=>execute(s,{type,payload},{now,active:true}).state;
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const rich=()=>{const s=createState(0);s.cc=1e15;s.usdg=1e6;s.setupStep=2;return s;};
const frost=()=>apply(rich(),'shop.upgrade',{id:'frost'});
const last=s=>s.frostObjs[s.frostObjs.length-1];

test('M13: the permafrost base is sold once for 99.99 and comes free with Genesis Lab',()=>{
  const item=C.upgrades.find(u=>u.id==='frost');assert.equal(item.p,9999);assert.equal(item.limit,undefined);
  let s=rich();assert.equal(purchasable(s,'shop.upgrade','frost').ok,true);
  s=apply(s,'shop.upgrade',{id:'frost'});assert.equal(s.frost,true);error(()=>apply(s,'shop.upgrade',{id:'frost'}),'ALREADY_OWNED');
  assert.equal(purchasable(apply(rich(),'shop.pack',{id:'genesis'}),'shop.upgrade','frost').reason,'ALREADY_OWNED');
});
test('M13: only owners build at the base, racks only (wind gives the power), within its limit',()=>{
  error(()=>apply(rich(),'object.place',{site:'frost',kind:'rack'}),'FROST_LOCKED');
  let s=frost();for(const kind of ['cool','power'])error(()=>apply(s,'object.place',{site:'frost',kind}),'INVALID_ARGUMENT');
  for(let n=0;n<C.frost.limit.rack;n++)s=apply(s,'object.place',{site:'frost',kind:'rack'});
  error(()=>apply(s,'object.place',{site:'frost',kind:'rack'}),'BUILD_LIMIT');
  assert.equal(new Set(s.frostObjs.map(o=>o.i+','+o.j)).size,C.frost.limit.rack);
  assert(s.frostObjs.every(o=>!s.objs.includes(o)));assert.equal(validateState(JSON.parse(JSON.stringify(s))),true);
});
test('M13: base racks add compute on unlimited wind power, never overheat or wear, and count on the boards',()=>{
  let s=frost();s=apply(s,'object.place',{site:'frost',kind:'rack'});const id=last(s).id;
  const before=metrics(s,{shift:true}),power=farmPower(s);s=apply(s,'gpu.install',{rackId:id,t:0});
  const m=metrics(s,{shift:true});assert(m.cp>before.cp);assert.equal(m.frost.racks,1);assert.equal(m.frost.kw,tierKw(0,1));
  assert.equal(m.heat,before.heat);assert.equal(m.kw,before.kw);assert(farmPower(s)>power);
  s.shiftUntil=s.gameH+1e6;s=advance(s,{now:s.lastAt+6*3600e3,active:true}).state;
  assert(s.frostObjs.filter(o=>o.k==='rack').every(o=>o.cond===100&&!o.alarm));
  s.inv.push(...Array.from({length:2},()=>({t:0,L:50})));for(let n=0;n<2;n++)s=apply(s,'gpu.install',{rackId:id,t:0});
  assert(metrics(s,{shift:true}).frost.kw>metrics(s).pc);assert.equal(metrics(s,{shift:true}).frost.cp,metrics(s,{shift:true}).frost.base);
  const lab=structuredClone(s);lab.frostObjs=[];assert.equal(metrics(s,{shift:true}).elec,metrics(lab,{shift:true}).elec,'wind power is free');
  s=apply(s,'object.upgrade',{id});assert.equal(s.frostObjs.find(o=>o.id===id).L,2);
  s=apply(s,'gpu.upgrade',{rackId:id,index:0,n:1});s=apply(s,'gpu.extract',{rackId:id,index:0});assert.equal(s.frostObjs.find(o=>o.id===id).gpus.length,2);
  error(()=>apply(s,'object.move',{id,i:1,j:1}),'OBJECT_NOT_FOUND');
  s=apply(s,'object.sell',{id});assert(!s.frostObjs.some(o=>o.id===id));
});
test('M13: the base never draws on the lab power budget',()=>{
  let s=frost();s=apply(s,'object.place',{site:'frost',kind:'rack'});s.inv.push({t:0,L:50});s=apply(s,'gpu.install',{rackId:last(s).id,t:0});
  assert.equal(metrics(s).pc,metrics(rich()).pc);assert.equal(metrics(s).nominalKw,metrics(rich()).nominalKw);assert(metrics(s,{shift:true}).frost.kw>metrics(s).pc);
});
test('M13: a progress reset keeps the access and clears the base',()=>{
  let s=frost();s=apply(s,'object.place',{site:'frost',kind:'rack'});s=apply(s,'progress.reset',{confirmed:true});
  assert.equal(s.frost,true);assert.equal(s.frostObjs,undefined);
  const bad=frost();bad.frostObjs=[{id:bad.nid-1,k:'power',i:0,j:0,r:0,L:1,spent:0}];assert.throws(()=>validateState(bad));
});
test('M13: three free base skins, the polar station by default, changed at will and kept by a reset',()=>{
  assert.deepEqual(C.frost.skins,['station','island','bunker']);error(()=>apply(rich(),'frost.skin',{id:'island'}),'FROST_LOCKED');
  let s=frost();assert.equal(s.frostSkin??C.frost.skins[0],'station');const cc=s.cc,usdg=s.usdg;
  for(const id of ['island','bunker','station','bunker'])s=apply(s,'frost.skin',{id});assert.equal(s.frostSkin,'bunker');assert.equal(s.cc,cc);assert.equal(s.usdg,usdg);
  error(()=>apply(s,'frost.skin',{id:'castle'}),'INVALID_ARGUMENT');assert.equal(apply(s,'progress.reset',{confirmed:true}).frostSkin,'bunker');
});
