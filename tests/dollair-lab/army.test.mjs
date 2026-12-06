/** M7.2 (decided by the user 22.10.2026): the factory and camp, robot levels and colours, cups and "Next base". */
import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,advance,createState,validateState,armyStatus,defaultArmy,chessLeague,armyCap,robotCap,robotQuote,raidNextFee,cupOffer,league,raidField,botField,aiLevel,aiProgress,LabError} from '../../src/dollair-lab/domain.js';
import {catalogue as C,RULES as K} from '../../src/dollair-lab/catalog.js';
import {deployable} from '../../src/dollair-lab/breach.js';

const T=Date.parse('2026-10-22T10:00:00Z'),A=C.army,U=C.breach.units;
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const run=(s,type,payload={},now=s.lastAt,internal=false)=>execute(s,{type,payload},{now,active:true,internal});
const apply=(s,type,payload={},now=s.lastAt)=>run(s,type,payload,now).state;
const unlocked=()=>apply(createState(T),'demo.unlockArena');
// a camp with nothing in it and nothing queued; the default army's refill is off (it has its own test)
const empty=s=>{for(const k in s.army.camp)s.army.camp[k]=0;s.army.q=[];s.army.auto=false;return s;};
const cell=m=>{for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(deployable(m,i,j))return{i,j};throw Error('no cell');};
let serial=0;const target=(s,o={})=>({id:'raid-'+(++serial).toString(16).padStart(16,'0'),name:'farm',seed:7,lvl:aiLevel(s),prog:aiProgress(s),loot:100,revenge:false,field:raidField(createState(T)),...o});

test('a new farm has a full first army; the factory builds by the wall clock, also away from the game',()=>{
  const s0=createState(T),a0=armyStatus(s0);assert.equal(a0.places,armyCap(s0));assert.deepEqual([a0.camp.radio,a0.camp.loader,a0.camp.drone],[0,1,0],'the first army has only robots of the first AI level');
  let s=empty(unlocked());error(()=>apply(createState(T),'army.train',{unit:'scrap'}),'ARENA_LOCKED');
  s=apply(s,'army.train',{unit:'loader'});s=apply(s,'army.train',{unit:'scrap',n:3});const st=armyStatus(s);
  assert.equal(st.queued,8);assert.equal(st.queue[0].doneAt,T+5*A.place*1000);assert.equal(st.doneAt,T+8*A.place*1000);
  s=advance(s,{now:T+5*A.place*1000-1,active:false}).state;assert.equal(s.army.camp.loader,0,'not a moment early');
  s=advance(s,{now:T+6*A.place*1000+10,active:false}).state;assert.deepEqual([s.army.camp.loader,s.army.camp.scrap,s.army.q.length],[1,1,2]);
  s=apply(s,'army.cancel',{index:0});assert.equal(s.army.q.length,1);assert.equal(s.army.at,s.lastAt,'the robot being built starts over');
  error(()=>apply(s,'army.train',{unit:'loader',n:7}),'ARMY_FULL');error(()=>apply(s,'army.train',{unit:'tank'}),'INVALID_ARGUMENT');
  s=advance(s,{now:s.lastAt+3600000,active:false}).state;assert.equal(s.army.q.length,0);assert.equal(s.army.camp.scrap,2);validateState(s);
});

test('a raid takes the camp along; robots never landed or still standing come back, the broken ones are gone',()=>{
  let s=unlocked();s.army.camp={scrap:6,radio:1,loader:1,drone:0,solder:0,hacker:0,sapper:0,printer:0,pilot:0};s=apply(s,'raid.start',{target:target(s,{bot:true,ratio:1,field:botField(0,s,{lvl:aiLevel(s)})})});
  assert.deepEqual(s.army.camp,{scrap:0,radio:0,loader:0,drone:0,solder:0,hacker:0,sapper:0,printer:0,pilot:0});assert.deepEqual(s.match.army.camp,{scrap:6,radio:1,loader:1,drone:0,solder:0,hacker:0,sapper:0,printer:0,pilot:0});
  assert.equal(armyStatus(s).away,s.match.army.max,'room for the army away is kept');
  const c=cell(s.match);s=apply(s,'raid.deploy',{unit:'scrap',...c,n:2});s=advance(s,{now:s.lastAt+500,active:true}).state;s.match.u[0].hp=0;
  s=advance(s,{now:s.lastAt+100,active:true}).state;s=apply(s,'raid.surrender');assert.deepEqual(s.army.camp,{scrap:5,radio:1,loader:1,drone:0,solder:0,hacker:0,sapper:0,printer:0,pilot:0});assert.equal(armyStatus(s).away,0);
  // scouting only: everyone comes back and nothing is spent
  s=apply(s,'arena.end');s=apply(s,'raid.start',{target:target(s)});s=apply(s,'raid.surrender');assert.deepEqual(s.army.camp,{scrap:5,radio:1,loader:1,drone:0,solder:0,hacker:0,sapper:0,printer:0,pilot:0});
  s=apply(s,'arena.end');error(()=>apply(empty(s),'raid.start',{target:target(s)}),'ARMY_EMPTY');
});

test('a saved raid army leaves reserves at home, survives reload and returns without duplicating robots',()=>{
  let s=unlocked();s.army.auto=false;s.army.q=[];s.army.camp={scrap:6,radio:1,loader:1,drone:0,solder:0,hacker:0,sapper:0,printer:0,pilot:0};
  const original={...s.army.camp};s=apply(s,'army.loadout',{camp:{scrap:2,loader:1}});s=JSON.parse(JSON.stringify(s));validateState(s);
  assert.equal(armyStatus(s).selectedPlaces,7);assert.equal(armyStatus(s).selected.radio,0);assert.deepEqual(s.army.camp,original);
  s=apply(s,'raid.start',{target:target(s)});assert.equal(s.army.camp.scrap,4);assert.equal(s.army.camp.radio,1);assert.equal(s.match.army.camp.scrap,2);assert.equal(s.match.army.camp.radio,0);
  assert.equal(armyStatus(s).places+armyStatus(s).away,13);error(()=>apply(s,'army.loadout',{camp:null}),'ARENA_BUSY');
  s=apply(s,'raid.next',{target:target(s)});assert.equal(s.match.army.camp.scrap,2);assert.equal(s.army.camp.scrap,4);
  s=apply(s,'raid.surrender');assert.deepEqual(s.army.camp,original);s=apply(s,'arena.end');
  s=apply(s,'raid.start',{target:target(s)});s=apply(s,'raid.deploy',{unit:'scrap',...cell(s.match),n:2});s=advance(s,{now:s.lastAt+500,active:true}).state;s.match.u[0].hp=0;
  s=advance(s,{now:s.lastAt+100,active:true}).state;s=apply(s,'raid.surrender');assert.equal(s.army.camp.scrap,original.scrap-1);assert.equal(s.army.camp.radio,original.radio,'reserves survive the raid');s=apply(s,'arena.end');
  // After a casualty the saved selection is limited by what is actually ready, and fills back up when rebuilt.
  s.army.camp.loader=0;assert.equal(armyStatus(s).selected.loader,0);assert.equal(armyStatus(s).selectedPlaces,2);
  s=apply(s,'army.loadout',{camp:null});assert.deepEqual(armyStatus(s).selected,s.army.camp);assert.equal(s.army.loadout,undefined);
});

test('raid selection rejects forged, stale and malformed quantities; an empty selection cannot attack',()=>{
  let s=unlocked();s.army.auto=false;s.army.q=[];
  error(()=>apply(createState(T),'army.loadout',{camp:{}}),'ARENA_LOCKED');
  for(const camp of [undefined,[],{tank:1},{scrap:-1},{scrap:1.5},{scrap:501},{scrap:'1'},{drone:1}])error(()=>apply(s,'army.loadout',{camp}),'INVALID_ARGUMENT');
  s=apply(s,'army.loadout',{camp:{}});assert.equal(armyStatus(s).selectedPlaces,0);assert.ok(armyStatus(s).places>0);error(()=>apply(s,'raid.start',{target:target(s)}),'ARMY_EMPTY');
  const bad=structuredClone(s);bad.army.loadout={tank:1};error(()=>validateState(bad),'INVALID_STATE');
});

test('robot levels for CC up to 3 + the AI level; silver, gold and black open per type for USDG, in order',()=>{
  // the radio operator opens at AI 3; a farm that had one before the ladder keeps it (army.keep)
  let s=unlocked();s.cc=1e7;assert.equal(robotCap(s),5);error(()=>robotQuote(s,'radio'),'ROBOT_LOCKED');s.army.keep=['radio'];
  const q=robotQuote(s,'radio');assert.equal(q.cost,A.cost.radio);assert.equal(q.L,2);
  s=apply(s,'robot.upgrade',{unit:'radio'});s=apply(s,'robot.upgrade',{unit:'radio'});assert.equal(s.army.lv.radio,3);
  error(()=>apply(s,'robot.upgrade',{unit:'radio'}),'LEVEL_LOCKED');
  error(()=>apply(s,'shop.unlock',{id:'robot-radio-gold'}),'TECHNOLOGY_ORDER');
  s.usdg=50;s=apply(s,'shop.unlock',{id:'robot-radio-silver'});assert.equal(s.army.tier.radio,1);error(()=>apply(s,'shop.unlock',{id:'robot-radio-silver'}),'ALREADY_OWNED');
  s=apply(s,'robot.upgrade',{unit:'radio'});s=apply(s,'robot.upgrade',{unit:'radio'});assert.equal(s.army.lv.radio,5);error(()=>apply(s,'robot.upgrade',{unit:'radio'}),'ROBOT_AI_LOCKED');
  // the EMP has five levels and no colours; a reset keeps the bought colours, not the CC levels
  for(let n=0;n<4;n++)s=apply(s,'robot.upgrade',{unit:'emp'});error(()=>apply(s,'robot.upgrade',{unit:'emp'}),'ROBOT_LEVEL_CAP');
  const r=apply(s,'progress.reset',{confirmed:true});assert.equal(r.army.tier.radio,1);assert.equal(r.army.lv.radio,1);
  // a raid fights at the levels
  s.army.camp.radio=1;const m=apply(s,'raid.start',{target:target(s)}).match;assert.equal(m.lv.radio,5);assert.equal(m.army.empS,C.breach.emp.s+4*C.breach.emp.sLevel);
});

test('cups: an offer by both farms, a third a star on a win, the lose cups at 0★, a bot only in the first league',()=>{
  assert.deepEqual(cupOffer(0,0),{win:30,lose:20});assert.ok(cupOffer(100,600).win>cupOffer(100,100).win);assert.ok(cupOffer(600,100).lose>cupOffer(100,100).lose);
  assert.deepEqual(league(0),{i:0,div:3,min:0,next:400});assert.equal(league(399).div,1);assert.equal(league(400).i,1);assert.equal(league(5000).div,null);
  let s=unlocked();s.army.camp={scrap:0,radio:0,loader:1,drone:0,solder:0,hacker:0,sapper:0,printer:0,pilot:0};s=apply(s,'raid.start',{target:target(s,{cups:{win:30,lose:20}})});
  s=apply(s,'raid.deploy',{unit:'loader',...cell(s.match)});s=apply(s,'raid.surrender');assert.equal(s.match.res.stars,0);assert.equal(s.pvp.cups,0,'never below zero');
  s.pvp.cups=s.pvp.cupsBest=100;s=apply(s,'arena.end');s.army.camp.loader=1;s=apply(s,'raid.start',{target:target(s,{cups:{win:30,lose:20}})});s=apply(s,'raid.deploy',{unit:'loader',...cell(s.match)});
  s=apply(s,'raid.surrender');assert.equal(s.pvp.cups,80);assert.equal(s.pvp.hist[0].cups,-20);
  // the defender's side is the server's raid.robbed
  const d=run(s,'raid.robbed',{raid:'raid-x',cc:0,by:'#1',stars:2,pct:60,cups:-15},s.lastAt,true).state;assert.equal(d.pvp.cups,65);assert.equal(d.raid.log[0].cups,-15);
});

test('"Next base": a lab still being scouted is swapped for the next for a few CC; a started battle cannot be',()=>{
  let s=unlocked();s.cc=1000;const fee=raidNextFee(s);assert.equal(fee,A.nextCc*3);s=apply(s,'raid.start',{target:target(s)});const first=s.match.offer;
  const r=run(s,'raid.next',{target:target(s)});s=r.state;assert.notEqual(s.match.offer,first);assert.equal(r.result.fee,fee);assert.equal(s.cc,1000-fee);
  assert.ok(r.events.some(e=>e.type==='raid.void'&&e.raid===first),'the first raid is void');assert.equal(s.match.phase,'scout');assert.ok(s.match.army.max>0,'the camp moved on with it');
  s=apply(s,'raid.deploy',{unit:'scrap',...cell(s.match)});error(()=>apply(s,'raid.next',{target:target(s)}),'RAID_NOT_SCOUTING');
  s.cc=0;s=apply(s,'raid.surrender');s=apply(s,'arena.end');s=apply(s,'raid.start',{target:target(s)});error(()=>apply(s,'raid.next',{target:target(s)}),'INSUFFICIENT_FUNDS');
});

test('an old save gets a factory, a full camp and no cups; the shape is checked',()=>{
  const s=createState(T);delete s.army;delete s.pvp.cups;delete s.pvp.cupsBest;const m=advance(s,{now:T+1000}).state;
  assert.equal(armyStatus(m).places,armyCap(m));assert.equal(m.pvp.cups,0);
  const bad=structuredClone(m);bad.army.q=['tank'];error(()=>validateState(bad),'INVALID_STATE');
  const worse=structuredClone(m);worse.army.lv.scrap=13;error(()=>validateState(worse),'INVALID_STATE');
});

test('an extra raid bought in M9 arrives as an instant army; stored extra raids become instant armies on migration',()=>{
  let s=unlocked();s.army.auto=false;s.army.q=[];s=run(s,'purchase.grant',{type:'shop.upgrade',id:'raid-extra',order:'0x'+'4'.repeat(64)},s.lastAt,true).state;assert.equal(s.army.rush,1);
  error(()=>apply(s,'shop.upgrade',{id:'raid-extra'}),'ITEM_NOT_FOUND');
  const old=createState(T);delete old.army;old.consumables.credits=2;const m=advance(old,{now:T+1000}).state;assert.equal(m.army.rush,2);assert.equal(m.consumables.credits,0);
});

test('the default army: the factory keeps the camp full of it on its own, a saved army replaces the automatic one',()=>{
  let s=unlocked();for(const k in s.army.camp)s.army.camp[k]=0;s.army.q=[];
  const plan=defaultArmy(s),places=k=>U[k].n;assert.ok(Object.entries(plan).every(([k,n])=>n===0||armyStatus(s).open[k]),'only open kinds');
  assert.equal(Object.entries(plan).reduce((n,[k,c])=>n+c*places(k),0),armyCap(s),'the automatic army fills the camp');
  // away from the game the refill is queued and built by the wall clock
  s=advance(s,{now:s.lastAt+1000,active:false}).state;const st=armyStatus(s);assert.equal(st.places+st.queued,armyCap(s));assert.ok(st.auto);
  s=advance(s,{now:s.lastAt+24*3600000,active:false}).state;assert.deepEqual(Object.fromEntries(Object.entries(s.army.camp)),plan);assert.equal(s.army.q.length,0);
  // an ordered robot pushes queued default ones out of the way instead of "camp full"
  s.army.camp.scrap-=6;s=advance(s,{now:s.lastAt+1000,active:false}).state;assert.ok(s.army.q.length>0);
  s=apply(s,'army.train',{unit:'loader'});assert.equal(s.army.q.at(-1),'loader');validateState(s);
  // the player's own army becomes the default; off stops the refill, fill queues it once
  s=advance(s,{now:s.lastAt+24*3600000,active:false}).state;s=apply(s,'army.preset',{save:true});assert.ok(armyStatus(s).saved);
  const mine={...s.army.camp};s=apply(s,'army.auto',{on:false});s.army.camp.loader=0;s=advance(s,{now:s.lastAt+1000,active:false}).state;assert.equal(s.army.q.length,0,'no refill while off');
  s=apply(s,'army.fill');assert.equal(s.army.q.filter(k=>k==='loader').length,mine.loader);error(()=>apply(s,'army.fill'),'ARMY_FULL');
  s=apply(s,'army.preset',{save:false});assert.ok(!armyStatus(s).saved);assert.deepEqual(armyStatus(s).plan,defaultArmy(s));
  error(()=>apply(s,'army.auto',{on:'yes'}),'INVALID_ARGUMENT');
});

test('chess leagues by rating in the shape of the cups leagues',()=>{
  assert.deepEqual(chessLeague(1000),{i:0,div:3,min:1000,next:1100},'a new player starts at the bottom');assert.equal(chessLeague(400).div,3,'below the first bound stays at its bottom');assert.equal(chessLeague(1100).i,1);assert.equal(chessLeague(1300).i,2);assert.equal(chessLeague(5000).div,null);
});


test('a deck refits ready robots instantly without minting places, money, levels or rush credits',()=>{
 let s=unlocked();s.army.auto=false;s.army.q=[];const cap=armyCap(s);s.army.camp.scrap=cap-U.loader.n;const before=armyStatus(s).places,cc=s.cc;
 s=apply(s,'army.deck',{camp:{loader:Math.floor(cap/U.loader.n),scrap:cap%U.loader.n}});
 assert.equal(armyStatus(s).places,before);assert.equal(armyStatus(s).selectedPlaces,cap);assert.equal(s.army.q.length,0);assert.equal(s.cc,cc);assert.equal(s.army.rush,0);assert.equal(s.army.lv.loader,1);assert.equal(s.army.auto,true);
 for(let i=0;i<20;i++){
   s=apply(s,'army.deck',{camp:i%2?{loader:Math.floor(cap/U.loader.n),scrap:cap%U.loader.n}:{scrap:cap}});
   assert.equal(armyStatus(s).places,cap);assert.equal(s.army.q.length,0);
 }
 s=JSON.parse(JSON.stringify(s));validateState(s);assert.equal(armyStatus(s).deckPlaces,cap);
});

test('the deck queues only missing places, keeps compatible head progress and resets incompatible work',()=>{
 let s=empty(unlocked());s=apply(s,'army.train',{unit:'loader'});s=apply(s,'army.train',{unit:'scrap',n:3});
 const at=T+10000;s=apply(s,'army.deck',{camp:{loader:2}},at);
 assert.deepEqual(s.army.q,['loader','loader']);assert.equal(s.army.at,T);assert.equal(armyStatus(s).selectedPlaces,0);assert.equal(armyStatus(s).deckPlaces,10);
 s=apply(s,'army.deck',{camp:{scrap:10}},at+1000);assert.equal(s.army.at,at+1000);assert.equal(s.army.q.length,10);assert.ok(s.army.q.every(k=>k==='scrap'));
 assert.equal(armyStatus(s).places,0,'unfinished queue cannot be exchanged into ready robots');
 s=advance(JSON.parse(JSON.stringify(s)),{now:at+1000+10*A.place*1000,active:false}).state;
 assert.equal(armyStatus(s).selected.scrap,10);assert.equal(s.army.q.length,0);assert.deepEqual(armyStatus(s).plan,s.army.deck);
});

test('spare small chassis do not block a larger missing deck robot',()=>{
 let s=empty(unlocked());const n=Math.floor(armyCap(s)/U.loader.n);s.army.camp.scrap=n*U.loader.n-1;
 s=apply(s,'army.deck',{camp:{loader:n}});
 assert.ok(armyStatus(s).places+armyStatus(s).queued<=armyCap(s));
 assert.equal(s.army.camp.loader+s.army.q.filter(k=>k==='loader').length,n);
 s=advance(s,{now:T+864e5,active:false}).state;assert.equal(armyStatus(s).selected.loader,n);assert.equal(s.army.q.length,0);
});

test('the chosen deck refills casualties after a raid and survives reloading without duplicating survivors',()=>{
 let s=unlocked();s.army.camp.scrap=armyCap(s)-U.loader.n;s=apply(s,'army.deck',{camp:{scrap:armyCap(s)-U.loader.n,loader:1}});const desired=s.army.deck.scrap,original=armyStatus(s).places;
 s=apply(s,'raid.start',{target:target(s)});error(()=>apply(s,'army.deck',{camp:{scrap:5}}),'ARENA_BUSY');
 s=apply(s,'raid.deploy',{unit:'scrap',...cell(s.match),n:2});s=advance(s,{now:T+500,active:true}).state;s.match.u[0].hp=0;
 s=advance(s,{now:T+600,active:true}).state;s=apply(s,'raid.surrender');s=apply(s,'arena.end');
 s=advance(JSON.parse(JSON.stringify(s)),{now:T+1000,active:false}).state;
 assert.equal(armyStatus(s).places,original-1);assert.deepEqual(s.army.q,['scrap']);assert.equal(armyStatus(s).deck.scrap,desired);
 s=advance(s,{now:T+1000+A.place*1000,active:false}).state;
 assert.equal(armyStatus(s).places,original);assert.equal(armyStatus(s).selected.scrap,desired);assert.equal(armyStatus(s).selected.loader,1);assert.equal(s.army.q.length,0);
});

test('deck validation enforces capacity, AI unlocks, numbers and the empty attack guard',()=>{
 let s=unlocked();error(()=>apply(createState(T),'army.deck',{camp:{scrap:1}}),'ARENA_LOCKED');
 for(const camp of [null,undefined,[],{tank:1},{scrap:-1},{scrap:1.5},{scrap:'1'},{scrap:armyCap(s)+1}])error(()=>apply(s,'army.deck',{camp}),'INVALID_ARGUMENT');
 error(()=>apply(s,'army.deck',{camp:{printer:1}}),'ROBOT_LOCKED');
 s=apply(s,'army.deck',{camp:{}});assert.equal(s.army.q.length,0);assert.equal(armyStatus(s).deckPlaces,0);error(()=>apply(s,'raid.start',{target:target(s)}),'ARMY_EMPTY');
 const bad=structuredClone(s);bad.army.deck={tank:1};error(()=>validateState(bad),'INVALID_STATE');
});

 test('new casualty queue starts now after an idle factory, without backdated production',()=>{
 let s=unlocked();s.army.q=[];s.army.at=T;s.army.camp.scrap--;
 const before=s.army.camp.scrap;
 s=advance(s,{now:T+60000,active:false}).state;
 assert.equal(s.army.camp.scrap,before);assert.ok(s.army.q.length);assert.equal(s.army.at,T+60000);
 });
