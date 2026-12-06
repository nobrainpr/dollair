import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,advance,quote,purchasable,buildLimit,accelForecast,aiLevel,LabError,validateState} from '../../src/dollair-lab/domain.js';
import {legacyState as createState} from './legacy-fixture.mjs';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
import {catalogueItems} from '../../server/dollair-lab/payments.mjs';

// M5 (decided by the user 21.10.2026): no paid repair; a once-per-account starter offer after the tutorial overheat,
// and the accelerator shown with the real way to the next AI level.
const run=(s,type,payload={})=>execute(s,{type,payload},{now:s.lastAt,active:true});
const apply=(s,type,payload={})=>run(s,type,payload).state;
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const grant=(s,id,order)=>execute(s,{type:'purchase.grant',payload:{type:'shop.upgrade',id,order:'0x'+order.repeat(64)}},{now:s.lastAt,internal:true});
const starter=C.upgrades.find(u=>u.id==='starter'),accel=C.upgrades.find(u=>u.id==='accel');

test('the starter offer opens with the tutorial overheat repair and is sold once per account',()=>{
  let s=createState(0);s.usdg=10;s.q=4;
  assert.equal(purchasable(s,'shop.upgrade','starter').reason,'OFFER_LOCKED');assert.equal(quote(s,'shop.upgrade',{id:'starter'}).reason,'OFFER_LOCKED');
  s.flags.fixed=true;const r=advance(s,{now:1000,active:true});
  assert.deepEqual(r.events.filter(e=>e.type==='quest.completed').map(e=>e.index),[4]);s=r.state;
  assert.deepEqual(purchasable(s,'shop.upgrade','starter'),{ok:true,item:starter,cents:99});
  const rack=buildLimit(s,'rack'),power=buildLimit(s,'power'),usdg=s.usdg;
  s=apply(s,'shop.upgrade',{id:'starter'});
  assert.ok(Math.abs(s.usdg-(usdg-.99))<1e-9);assert.equal(s.starterOffer,true);
  assert.equal(s.tpBoostUntil,0);assert.deepEqual(s.store,{['accel-'+accel.h]:1,'repair-all':1},'the accelerator and a repair-all wait in the warehouse');
  s=apply(s,'store.use',{item:'accel-'+accel.h});assert.equal(s.tpBoostUntil,s.gameH+accel.h);assert.equal(buildLimit(s,'rack'),rack+1);assert.equal(buildLimit(s,'power'),power+2);
  error(()=>run(s,'shop.upgrade',{id:'starter'}),'ALREADY_OWNED');assert.equal(purchasable(s,'shop.upgrade','starter').reason,'ALREADY_OWNED');
  // A reset keeps the slots and the offer stays sold.
  s=apply(s,'progress.reset',{confirmed:true});assert.equal(s.starterOffer,true);assert.equal(buildLimit(s,'rack'),rack+1);
  assert.equal(purchasable(s,'shop.upgrade','starter').reason,'ALREADY_OWNED');
});

test('the offer holds three things sold alone for the same price, and fits the store contract',()=>{
  assert.equal(starter.p,99);assert.deepEqual(starter.slot,['rack','power']);
  assert.equal(accel.p,99);assert.equal(C.progress.slotP,99);assert.ok(C.unlocks.some(u=>u.id==='slot-rack')&&C.unlocks.some(u=>u.id==='slot-power'));
  const row=catalogueItems(C).find(x=>x.key==='upgrade:starter');assert.ok(row&&row.key.length<=31);assert.equal(row.cents,99);
  // No paid repair: nothing in the shop fixes an overheat except Beep.
  assert.deepEqual(C.upgrades.filter(u=>!u.effect&&!u.careDays).map(u=>u.id),['ic','auto','accel','kit','bot','starter','season','frost','gpu-s1','wheel-1','wheel-10','wheel-first']);
});

test('a verified payment grants the offer once; a second paid order is refused for a refund',()=>{
  let s=createState(0);s.q=9;delete s.starterOffer;assert.equal(validateState(s),true);
  s=grant(s,'starter','a').state;assert.equal(s.starterOffer,true);assert.equal(s.slots.rack,1);assert.equal(s.slots.power,2);
  assert.deepEqual(grant(s,'starter','a').result,{duplicate:true});
  error(()=>grant(s,'starter','b'),'ALREADY_OWNED');
});

// The forecast must match the game clock: same farm, an unbroken shift, racks kept serviced.
const farm=(tp=0)=>{const s=createState(0);s.q=9;s.nextIncidentAt=1e12;s.shiftUntil=1e6;s.train=.8;s.tp=tp;s.usdg=10;return s;};
function levelUp(s){const from=aiLevel(s),t0=s.gameH;let now=s.lastAt;
  for(let n=0;n<4000&&aiLevel(s)===from;n++){for(const o of s.objs)if(o.k==='rack')o.cond=100;now+=6000;s=advance(s,{now,active:true}).state;}
  assert.ok(aiLevel(s)>from,'level reached');return s.gameH-t0;}

test('the accelerator forecast matches the game clock with and without the accelerator',()=>{
  const f=accelForecast(farm());assert.equal(f.next,1);assert.equal(f.boost,0);
  assert.ok(Math.abs(levelUp(farm())-f.hours)<.15,'plain '+f.hours);
  const boosted=apply(apply(farm(),'shop.upgrade',{id:'accel'}),'store.use',{item:'accel-'+accel.h}),g=accelForecast(boosted);
  assert.ok(Math.abs(g.hours-f.withAccel)<1e-9);assert.ok(Math.abs(levelUp(boosted)-g.hours)<.15,'accelerated '+g.hours);
  // A longer way: the boost runs out before the level, so only part of it is faster.
  const far=accelForecast(farm(C.ai[1].tp));assert.ok(far.withAccel>accel.h&&far.saved>0);
  assert.ok(Math.abs(levelUp(apply(apply(farm(C.ai[1].tp),'shop.upgrade',{id:'accel'}),'store.use',{item:'accel-'+accel.h}))-far.withAccel)<.15);
  assert.ok(Math.abs(far.saved-(accel.x-1)*accel.h)<1e-9,'a whole boost saves (x−1)·h game hours');
});

test('no forecast where the AI cannot grow',()=>{
  const s=farm();s.train=0;assert.equal(accelForecast(s),null);
  assert.equal(accelForecast(farm(C.ai[7].tp)),null,'AGI without the interconnect fabric');
  assert.equal(accelForecast(farm(C.ai[9].tp)),null,'ASI');
  const empty=farm();empty.objs=empty.objs.filter(o=>o.k!=='rack');assert.equal(accelForecast(empty),null);
});

test('a progress reset keeps bought outfits, the interconnect fabric and shift automation (audit 17.11.2026)',()=>{
  let s=createState(0);
  s=execute(s,{type:'purchase.grant',payload:{type:'shop.skin',id:'case',order:'0x'+'a'.repeat(64)}},{now:s.lastAt,internal:true}).state;
  s=grant(s,'ic','b').state;s=grant(s,'auto','c').state;s=apply(s,'skin.toggle',{id:'case',enabled:false});
  assert.deepEqual([s.skins,s.techSkin,s.ic,s.autoShift],[['case'],'graphite',true,true]);
  s=apply(s,'progress.reset',{confirmed:true});
  assert.deepEqual([s.skins,s.techSkin,s.hwOff,s.ic,s.autoShift],[['case'],'graphite',{case:true},true,true]);
  assert.equal(validateState(s),true);
  assert.equal(purchasable(s,'shop.upgrade','ic').ok,false,'a kept purchase is not sold twice');
});
