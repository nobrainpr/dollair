import test from 'node:test';
import assert from 'node:assert/strict';
import {legacyState} from './legacy-fixture.mjs';
import {execute,advance,metrics,createState,validateState,raidAllowance,armyStatus,aiLevel,aiProgress,raidField,botField} from '../../src/dollair-lab/domain.js';
import {catalogue as C,RULES as K} from '../../src/dollair-lab/catalog.js';
import {DAY_MS,HOUR_MS,CONSUMABLES,consumableStatus} from '../../src/dollair-lab/consumables.js';
import {deployable} from '../../src/dollair-lab/breach.js';
const T=Date.parse('2026-10-22T10:00:00Z');
// the factory by hand: the default army's refill is off here (army.test.mjs covers it)
function farm(){const s=legacyState(T);s.usdg=200;s.q=9;s.shiftUntil=10000;s.tp=C.ai[K.arenaUnlock].tp;s.nextIncidentAt=null;s.army.auto=false;return s;}
const run=(s,type,payload={},now=s.lastAt,internal=false)=>execute(s,{type,payload},{now,active:true,internal}).state;
const buy=(s,id)=>run(s,'shop.upgrade',{id});
// the warehouse (29.10.2026): a bought supply waits there until it is used
const use=(s,item)=>run(s,'store.use',{item});
const rejects=(fn,code)=>assert.throws(fn,e=>e.code===code);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b);
const target=(s,bot=true)=>({id:'raid-0123456789abcdef',name:'test',seed:1,lvl:aiLevel(s),prog:aiProgress(s),loot:10,revenge:false,...(bot?{bot:true,ratio:1}:{}),field:bot?botField(0,s,{lvl:aiLevel(s),prog:aiProgress(s)}):raidField(s)});
const cell=m=>{for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(deployable(m,i,j))return{i,j};throw Error('No deployment cell');};

test('M9 catalogue has the approved real-hour durations, prices and no rank shield',()=>{
 assert.deepEqual(CONSUMABLES.filter(x=>x.effect==='training').map(x=>[x.h,x.p]),[[1,99],[6,499],[12,899],[24,1499]]);
 assert.deepEqual(CONSUMABLES.filter(x=>x.effect==='shield').map(x=>[x.h,x.p]),[[6,199],[12,299],[24,499]]);
 assert.ok(!CONSUMABLES.some(x=>x.effect==='raid'),'M7.2: no extra raids, raids have no daily limit');assert.equal(CONSUMABLES.find(x=>x.effect==='rush').p,99);assert.ok(!CONSUMABLES.some(x=>x.effect==='rank'));
});
test('M9 training purchases extend server time, do not multiply a legacy boost, and are idempotently granted',()=>{
 let s=farm();s.tpBoostUntil=77;const before=metrics(s).tp;s=buy(s,'train-1h');assert.equal(s.consumables.trainingUntil,0,'a bought supply is kept, not started');assert.deepEqual(s.store,{'train-1h':1});
 s=use(s,'train-1h');assert.equal(s.consumables.trainingUntil,T+HOUR_MS);assert.deepEqual(s.store,{});assert.equal(s.tpBoostUntil,77);near(metrics(s).tp,before);
 s=use(buy(s,'train-6h'),'train-6h');assert.equal(s.consumables.trainingUntil,T+7*HOUR_MS);rejects(()=>use(s,'train-6h'),'STORE_EMPTY');
 const p={type:'shop.upgrade',id:'train-1h',order:'0x'+'1'.repeat(64)};s=run(s,'purchase.grant',p,T,true);s=run(s,'purchase.grant',p,T,true);assert.deepEqual(s.store,{'train-1h':1});
});
test('M9 training expires within active and offline integration at the exact real-time boundary, at every game speed',()=>{
 for(const active of [true,false])for(const speed of [1,60,600]){
  const s=farm();s.speed=speed;s.consumables.trainingUntil=T+1000;const unboosted=structuredClone(s);unboosted.consumables.trainingUntil=0;
  const expected=advance(unboosted,{now:T+1000,active}).state.tp-s.tp;
  const boosted=advance(s,{now:T+1000,active}).state;near(boosted.tp-s.tp,expected*1.5);
  const atEnd=advance(boosted,{now:T+2000,active}).state,ordinary=advance({...boosted,consumables:{...boosted.consumables,trainingUntil:0}},{now:T+2000,active}).state;near(atEnd.tp,ordinary.tp);
  const once=advance(s,{now:T+2000,active}).state;near(once.tp,atEnd.tp);assert.equal(consumableStatus(once).trainingActive,false);
 }
});
test('M9 migration and game reset preserve paid time and stored instant armies',()=>{
 const old=farm();delete old.consumables;old.tpBoostUntil=55;const migrated=advance(old,{now:T}).state;assert.equal(migrated.tpBoostUntil,55);assert.equal(migrated.consumables.trainingUntil,0);assert.equal(old.consumables,undefined);
 let s=buy(buy(farm(),'shield-6h'),'army-rush');s=buy(s,'train-1h');assert.equal(s.army.rush,1,'an empty queue keeps the instant army for later');
 assert.deepEqual(s.store,{'shield-6h':1,'train-1h':1});
 const reset=run(s,'progress.reset',{confirmed:true});assert.deepEqual(reset.consumables,s.consumables);assert.deepEqual(reset.store,s.store,'the warehouse survives a reset');assert.equal(reset.army.rush,1);validateState(reset);
 const invalid=structuredClone(s);invalid.consumables.credits=-1;rejects(()=>validateState(invalid),'INVALID_STATE');
});
test('M7.2 raids past five a day need no purchase; the instant army finishes the factory queue at once',()=>{
 let s=farm();s.raid.day=Math.floor(s.lastAt/DAY_MS);s.raid.n=5;assert.equal(raidAllowance(s).unlimited,true);
 s=run(s,'raid.start',{target:target(s)});s=run(s,'raid.deploy',{unit:'scrap',...cell(s.match)});assert.equal(s.raid.n,5);s=run(s,'raid.surrender');s=run(s,'arena.end');
 s=run(s,'army.disband',{unit:'scrap',n:10});assert.equal(armyStatus(s).places,10);rejects(()=>run(s,'army.train',{unit:'loader',n:4}),'ARMY_FULL');
 const before=armyStatus(s).places;s=run(s,'army.train',{unit:'loader',n:2});assert.equal(s.army.q.length,2);
 s=buy(s,'army-rush');assert.equal(s.army.q.length,2,'a bought instant army is kept');assert.equal(s.army.rush,1);
 s=run(s,'army.rush');assert.equal(s.army.q.length,0);assert.equal(armyStatus(s).places,before+10);assert.equal(s.army.rush,0);
 rejects(()=>run(s,'army.rush'),'RUSH_NONE');
});
test('M9 paid shield needs consent, survives scouting and bots, and breaks on the first actual player attack',()=>{
 let s=use(buy(farm(),'shield-6h'),'shield-6h');const expiry=s.consumables.shieldUntil;rejects(()=>run(s,'raid.start',{target:target(s,false)}),'RAID_SHIELD_CONFIRM');
 s=run(s,'raid.start',{target:{...target(s,false),shieldConsent:expiry}});assert.equal(s.consumables.shieldUntil,expiry);s=run(s,'raid.surrender');s=run(s,'arena.end');assert.equal(s.consumables.shieldUntil,expiry);
 s=run(s,'raid.start',{target:target(s)});s=run(s,'raid.deploy',{unit:'scrap',...cell(s.match)});assert.equal(s.consumables.shieldUntil,expiry);s=run(s,'raid.surrender');s=run(s,'arena.end');
 s=run(s,'raid.start',{target:{...target(s,false),shieldConsent:expiry}});s=run(s,'raid.deploy',{unit:'scrap',...cell(s.match)});assert.equal(s.consumables.shieldUntil,0);
});
test('M9 a shield arriving after scouting needs fresh consent and does not cancel an existing battle',()=>{
 let s=farm();s=run(s,'raid.start',{target:target(s,false)});s=run(s,'purchase.grant',{type:'shop.upgrade',id:'shield-6h',order:'0x'+'2'.repeat(64)},T,true);assert.ok(s.match);
 // a shield bought during a battle is kept in the warehouse; one switched on there meanwhile still needs consent
 assert.deepEqual(s.store,{'shield-6h':1});assert.equal(s.consumables.shieldUntil,0);rejects(()=>use(s,'shield-6h'),'ARENA_BUSY');s.consumables.shieldUntil=T+6*HOUR_MS;
 const p={unit:'scrap',...cell(s.match)};rejects(()=>run(s,'raid.deploy',p),'RAID_SHIELD_CONFIRM');s=run(s,'raid.deploy',{...p,breakShield:true});assert.equal(s.consumables.shieldUntil,0);
});

test('M9 a paid instant army quoted before reset is delivered even if the arena is now locked',()=>{
 let s=createState(T);rejects(()=>buy(s,'army-rush'),'ARENA_LOCKED');
 s=run(s,'purchase.grant',{type:'shop.upgrade',id:'army-rush',order:'0x'+'3'.repeat(64)},T,true);assert.equal(s.army.rush,1);
});

test('FPV respects the paid-shield consent and breaks it on the first actual strike command',()=>{
 let s=farm();s=run(s,'raid.start',{target:target(s,false)});s.consumables.shieldUntil=T+6*HOUR_MS;
 const core=s.match.ms.find(o=>o.k==='holo'),p={i:core.i,j:core.j};rejects(()=>run(s,'raid.fpv',p),'RAID_SHIELD_CONFIRM');
 assert.equal(s.match.army.fpv,1);s=run(s,'raid.fpv',{...p,breakShield:true});assert.equal(s.consumables.shieldUntil,0);assert.equal(s.match.army.fpv,0);
});

test('shield bundles bind 2–30 copies and the full price to one unique store SKU',()=>{
 const bundles=C.upgrades.filter(x=>x.effect==='shield'&&x.count);
 assert.equal(bundles.length,87);assert.equal(new Set(bundles.map(x=>x.id)).size,87);
 for(const base of CONSUMABLES.filter(x=>x.effect==='shield'))for(let n=2;n<=30;n++){
  const item=bundles.find(x=>x.id===base.id+'-x'+n);assert.equal(item.count,n);assert.equal(item.h,base.h);assert.equal(item.p,base.p*n);
  assert.ok(Buffer.byteLength('upgrade:'+item.id)<32);
 }
 for(const id of ['shield-24h-x0','shield-24h-x1','shield-24h-x31','shield-24h-x2.5'])rejects(()=>buy(farm(),id),'ITEM_NOT_FOUND');
});
test('one monthly shield purchase and one warehouse command protect for 30 real days, persist, extend and expire offline',()=>{
 let s=farm(),balance=s.usdg;s=buy(s,'shield-24h-x30');near(s.usdg,balance-149.70);assert.deepEqual(s.store,{'shield-24h':30});assert.equal(s.consumables.shieldUntil,0);
 s=run(s,'store.use',{item:'shield-24h',count:30});assert.equal(s.consumables.shieldUntil,T+30*DAY_MS);assert.deepEqual(s.store,{});
 s=run(s,'progress.reset',{confirmed:true});s=JSON.parse(JSON.stringify(s));validateState(s);assert.equal(s.consumables.shieldUntil,T+30*DAY_MS);
 s=advance(s,{now:T+29*DAY_MS,active:false}).state;assert.equal(consumableStatus(s).shieldActive,true);assert.equal(s.consumables.shieldUntil-s.lastAt,DAY_MS);
 s.usdg=100;s=use(buy(s,'shield-6h'),'shield-6h');assert.equal(s.consumables.shieldUntil,T+30*DAY_MS+6*HOUR_MS);
 s=advance(s,{now:T+30*DAY_MS+6*HOUR_MS,active:false}).state;assert.equal(consumableStatus(s).shieldActive,false);
 s=use(buy(s,'shield-6h'),'shield-6h');assert.equal(s.consumables.shieldUntil,s.lastAt+6*HOUR_MS);
});
test('a confirmed shield bundle grants its SKU quantity once, ignoring caller quantity and preserving overflow payments for refund',()=>{
 const payload={type:'shop.upgrade',id:'shield-24h-x30',order:'0x'+'9'.repeat(64),count:9999};
 let s=run(farm(),'purchase.grant',payload,T,true);assert.deepEqual(s.store,{'shield-24h':30});
 s=run(s,'purchase.grant',payload,T,true);assert.deepEqual(s.store,{'shield-24h':30});
 s.store['shield-24h']=9990;rejects(()=>buy(s,'shield-24h-x30'),'STORE_FULL');
 rejects(()=>run(s,'purchase.grant',{...payload,order:'0x'+'8'.repeat(64)},T,true),'STORE_FULL');assert.equal(s.store['shield-24h'],9990);
});
