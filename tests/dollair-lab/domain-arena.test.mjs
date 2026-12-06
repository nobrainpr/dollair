import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,advance,validateState,publicState,botLike,aiProgress,aiLevel,raidBase,raidToday,raidField,LabError} from '../../src/dollair-lab/domain.js';
import {legacyState as createState} from './legacy-fixture.mjs';
import {RULES as K,catalogue as C} from '../../src/dollair-lab/catalog.js';

const near=(a,b,e=1e-9)=>assert(Math.abs(a-b)<=e,`${a} vs ${b}`);
// The farm keeps mining through a raid (30.10.2026); a payout is checked on top of that income.
const farm=(a,b)=>b.raid.mined-a.raid.mined;
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const run=(s,type,payload={},now=s.lastAt,internal=false)=>execute(s,{type,payload},{now,active:true,internal});
const apply=(s,type,payload={},now=s.lastAt)=>run(s,type,payload,now).state;
const day=864e5;
const mulberry=a=>()=>{a|=0;a=a+0x6d2b79f5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const unlocked=(setup=s=>s)=>apply(setup(createState(0)),'demo.unlockArena');
const practice=(entropy=12345,setup)=>{const s=apply(unlocked(setup),'arena.find',{entropy});return apply(s,'arena.queue',{offerId:s.arenaOffer.id});};
const rid=n=>'raid-'+n.toString(16).padStart(16,'0');
// what the server puts in raid.start (store.mjs): the defender's guard and the CC a win would take
const target=(n=1,o={})=>({id:rid(n),name:'farm_'+n,seed:4242+n,lvl:2,prog:.3,loot:40,revenge:false,...o});
const raid=(n=1,o={},setup)=>run(unlocked(setup),'raid.start',{target:target(n,o)});
// plays the running match: orders a repair `react()` s after it sees a burning rack (sampled every `step` ms)
function play(s,react,step=50){
  let due=[],events=[];const seen=[false,false,false];
  for(let t=s.match.startAt;!s.match.settled;t+=step){
    const r=advance(s,{now:t,active:true});s=r.state;events.push(...r.events);if(s.match.settled)break;
    s.match.me.racks.forEach((x,i)=>{if(x.hot&&!seen[i])due.push({i,at:t+react()*1000});seen[i]=x.hot;});
    for(const d of due.filter(d=>d.at<=t)){try{s=run(s,'arena.repair',{index:d.i},t).state;}catch(e){if(e.code!=='ARENA_RACK_COOL')throw e;}}
    due=due.filter(d=>d.at>t);
  }
  return {s,events};
}
const share=list=>list.reduce((n,s)=>n+(s.pvp.hist[0].r==='w')+(s.pvp.hist[0].r==='d')/2,0)/list.length;

/* ---------- practice against the AI ---------- */
test('the practice opponent mirrors the player: same AI level and progress, only ±4% luck',()=>{
  for(const tp of [940,3000,15000]){const s=apply(unlocked(x=>{x.tp=tp;return x;}),'arena.find',{entropy:777}),op=s.arenaOffer.op;
    assert.equal(op.lvl,aiLevel(s));near(op.prog,Math.min(1,Math.max(0,aiProgress(s))));assert(op.ratio>=1/K.arenaLuck-1e-12&&op.ratio<=K.arenaLuck+1e-12);}
});
test('against the AI an average human gets about half, a quicker one more',()=>{
  const rnd=mulberry(42),human=()=>.55+.3*(rnd()+rnd())+(rnd()<.08?1+1.5*rnd():0);
  const average=share(Array.from({length:60},(_,i)=>play(practice(1000+i*7919),human).s));
  assert(average>=.35&&average<=.65,'average human share '+average);
  const quick=share(Array.from({length:60},(_,i)=>play(practice(1000+i*7919),()=>.45).s));
  assert(quick>average,`quick ${quick} vs average ${average}`);
});
test('repair orders need a burning rack and never act sooner than the reaction floor',()=>{
  let s=practice();
  while(!s.match.me.racks.some(r=>r.hot))s=advance(s,{now:s.lastAt+50,active:true}).state;
  const i=s.match.me.racks.findIndex(r=>r.hot),hotAt=s.match.me.racks[i].at;
  const r=run(s,'arena.repair',{index:i});s=r.state;assert(r.result.reaction<K.arenaMinReact);
  assert.equal(s.match.me.tech.mode,'idle');assert.deepEqual(s.match.me.pend,{i,at:hotAt+K.arenaMinReact});assert.equal(s.pvp.fast,1);
  s=advance(s,{now:s.lastAt+Math.ceil((hotAt+K.arenaMinReact-s.match.t)*1000)+60,active:true}).state;
  assert.equal(s.match.me.tech.mode,'run');assert.equal(s.match.me.pend,null);
});
test('instant or machine-steady orders put the account on review before the next raid',()=>{
  const train=react=>{let s=play(practice(4242),react).s;for(let n=0;s.pvp.rx<K.arenaBotSamples&&n<12;n++){s=apply(s,'arena.end');s=apply(s,'arena.find',{entropy:50+n});s=play(apply(s,'arena.queue',{offerId:s.arenaOffer.id}),react).s;}return apply(s,'arena.end');};
  const instant=train(()=>0),jit=mulberry(5),steady=train(()=>.45+.15*jit()),hr=mulberry(9),person=train(()=>.5+.6*hr()+(hr()<.15?.8*hr():0));
  for(const s of [instant,steady]){assert(s.pvp.rx>=K.arenaBotSamples);assert.equal(botLike(s),true);error(()=>apply(s,'raid.start',{target:target(9)}),'ARENA_REVIEW');}
  assert(person.pvp.rx>=K.arenaBotSamples);assert.equal(botLike(person),false);
});

/* ---------- raids (M7): no money, the winner takes CC the defender's farm mined ---------- */
test('a raid plays the guard of the defender farm at its AI level and counts in the raider record, free of charge',()=>{
  const r=raid(1,{lvl:4,prog:.5}),s=r.state;assert.equal(s.match.mode,'raid');assert.equal(s.match.op.lvl,4);near(s.match.op.prog,.5);assert.equal(s.match.op.name,'farm_1');
  assert.equal(s.raid.n,1);near(s.cc,unlocked().cc);near(s.usdg,25);assert.deepEqual(s.match.raid,{plan:40,revenge:false,loot:null});assert.equal(r.result.loot,40);
  assert(s.match.op.ratio>=1/K.arenaLuck-1e-12&&s.match.op.ratio<=K.arenaLuck+1e-12);
  const {s:done,events}=play(s,()=>.6),e=events.find(x=>x.type==='raid.settled');
  assert.equal(e.raid,rid(1));assert.equal(e.revenge,false);assert.equal(e.winner,done.match.winner);near(done.cc,s.cc+farm(s,done));
  const h=done.pvp.hist[0];assert.equal(h.raid,true);assert.equal(h.r,{me:'w',op:'l',draw:'d'}[done.match.winner]);assert.equal(done.pvp.n,1);assert.equal(h.seed,4243);
});
test('the browser never sees the raid seed or the guard schedule ahead of time',()=>{
  let s=raid(2).state;s=advance(s,{now:s.match.startAt+20000,active:true}).state;const pub=publicState(s);
  assert.equal(pub.match.seed,0);assert.equal(pub.match.rng,0);assert(pub.match.ev.every(e=>e.t<=s.match.t+K.arenaRevealAhead));assert.equal(pub.match.raid.plan,40);
});
test('raid.loot and raid.robbed are server-only and move CC; a defender gives at most what it holds',()=>{
  const s=unlocked();for(const type of ['raid.loot','raid.robbed'])error(()=>run(s,type,{raid:rid(1),cc:5,by:'x'}),'UNKNOWN_COMMAND');
  let d=unlocked(x=>{x.cc=1000;x.raid.mined=400;return x;});assert.equal(raidBase(d),400);
  const r=run(d,'raid.robbed',{raid:rid(3),cc:20,by:'farm_9'},d.lastAt,true);d=r.state;near(d.cc,980);near(d.raid.mined,380);
  assert.deepEqual(d.raid.log[0],{id:rid(3),by:'farm_9',cc:20,at:d.lastAt});assert(r.events.some(e=>e.type==='raid.robbed'&&e.cc===20));
  d.cc=5;d=run(d,'raid.robbed',{raid:rid(4),cc:20,by:'farm_9'},d.lastAt,true).state;near(d.cc,0);assert.equal(d.raid.log[0].cc,5);assert.equal(raidBase(d),0);
  // the raider's win is paid after the defender gave it up, into the finished match and the history
  const won=play(raid(5).state,()=>.6).s,paid=run(won,'raid.loot',{raid:rid(5),cc:20},won.lastAt,true).state;
  near(paid.cc,won.cc+20);assert.equal(paid.match.raid.loot,20);assert.equal(paid.pvp.hist[0].loot,20);
  // a defender in the middle of its own match can still be robbed
  const busy=practice();near(run(busy,'raid.robbed',{raid:rid(6),cc:1,by:'x'},busy.lastAt,true).state.cc,busy.cc-1);
});
test('only CC the farm mines can be raided: daily rewards and bought CC are not mined',()=>{
  let s=createState(0);s.cc=0;s=advance(s,{now:60000,active:true}).state;assert(s.cc>0);near(s.raid.mined,s.cc,1e-6);
  const claimed=apply(s,'daily.claim');near(claimed.raid.mined,s.raid.mined);assert(claimed.cc>s.cc);assert.equal(raidBase(claimed),s.raid.mined);
});
test('a raid called off before the start gives the attempt back; revenge does not use one',()=>{
  const r=run(raid(7).state,'arena.crash');assert.equal(r.state.raid.n,0);assert.equal(r.state.match,null);assert(r.events.some(e=>e.type==='raid.void'&&e.raid===rid(7)));
  assert.equal(r.state.pvp.hist[0].r,'r');assert.equal(r.state.pvp.n,0);
  const v=raid(8,{revenge:true}).state;assert.equal(v.raid.n,0);assert.equal(v.match.raid.revenge,true);
  const {events}=play(v,()=>.6);assert.equal(events.find(e=>e.type==='raid.settled').revenge,true);
});
test('M7.2 raids have no daily limit; the day count follows the real UTC day and stops at the old five',()=>{
  let s=unlocked();s.raid.day=Math.floor(s.lastAt/day);s.raid.n=K.raidDaily;const past=apply(s,'raid.start',{target:target(9)});assert.equal(past.raid.n,K.raidDaily);assert.ok(past.match);
  s.speed=600;s=advance(s,{now:s.lastAt+200000,active:true}).state;assert(s.gameH>24);
  const tomorrow=advance(s,{now:Math.ceil((s.lastAt+1)/day)*day+1,active:false}).state;assert.equal(raidToday(tomorrow).n,0);
  const q=apply(tomorrow,'raid.start',{target:target(9)});assert.equal(q.raid.n,1);assert.equal(q.raid.day,Math.floor(q.lastAt/day));
});
test('raid.start takes only a server-shaped target',()=>{
  const s=unlocked();for(const bad of [undefined,{...target(1),id:'pvp-'+'0'.repeat(16)},{...target(1),lvl:10},{...target(1),loot:-1},{...target(1),revenge:'yes'},{...target(1),name:'x'.repeat(41)}])
    error(()=>apply(s,'raid.start',{target:bad}),'RAID_UNAVAILABLE');
  error(()=>apply(createState(0),'raid.start',{target:target(1)}),'ARENA_LOCKED');error(()=>apply(practice(),'raid.start',{target:target(1)}),'ARENA_BUSY');
});
test('saves from the USDG arena: stakes still out come back, the stake fields go, raids start with nothing mined',()=>{
  const old=unlocked();delete old.raid;Object.assign(old,{pvpDay:5,pvpDayN:3,pvpDayNet:-7});
  Object.assign(old.pvp,{net:-7,fee:0,stake:2,waiting:[{id:'pvp-'+'1'.repeat(16),st:10,score:3,at:0},{id:'pvp-'+'2'.repeat(16),st:50,score:3,at:0,chain:true}],
    hist:[{r:'wait',st:10,a:3,b:0,op:'?',offer:'pvp-'+'1'.repeat(16)}]});
  const s=advance(old,{now:old.lastAt+1000,active:true}).state;near(s.usdg,35);assert.deepEqual(s.raid,{day:0,n:0,mined:s.raid.mined,log:[]});
  for(const k of ['net','fee','stake','waiting'])assert.equal(s.pvp[k],undefined);for(const k of ['pvpDay','pvpDayN','pvpDayNet'])assert.equal(s[k],undefined);assert.equal(s.pvp.hist[0].r,'r');
  // a PvP match not yet settled is called off and its stake comes back
  const live=structuredClone(old);live.pvp.waiting=[];live.match={...practice().match,mode:'pvp',role:'guest',stake:5};
  const t=advance(live,{now:live.lastAt+1000,active:true}).state;near(t.usdg,30);assert.equal(t.match,null);validateState(t);
});
test('bot targets are rejected from Silver for both old matches and breaches; a running bot battle still settles',()=>{
  for(const cups of [400,1000,2000,3200])for(const field of [undefined,raidField(createState(0))]){
    const s=unlocked();s.pvp.cups=s.pvp.cupsBest=cups;
    error(()=>apply(s,'raid.start',{target:target(90,{bot:true,ratio:1,...(field?{field}:{})})}),'RAID_UNAVAILABLE');
    const player=apply(s,'raid.start',{target:target(91,{field:raidField(createState(0))})});
    error(()=>apply(player,'raid.next',{target:target(92,{bot:true,ratio:1,field:raidField(createState(0))})}),'RAID_UNAVAILABLE');
  }
  const started=raid(93,{bot:true,ratio:1},s=>{s.pvp.cups=s.pvp.cupsBest=399;return s;}).state;
  started.pvp.cups=started.pvp.cupsBest=400;
  assert.equal(apply(started,'arena.leave').match.settled,true);
});

test('a bot farm pays its loot at once on a win, nothing otherwise, and uses one of the day raids',()=>{
  const bot=(n,ratio)=>({...target(n,{loot:30}),bot:true,ratio});
  const s=raid(11,{loot:30,bot:true,ratio:.5}).state;assert.equal(s.match.raid.bot,true);near(s.match.op.ratio,.5);assert.equal(s.raid.n,1);
  const {s:won,events}=play(s,()=>.45);assert.equal(won.match.winner,'me');near(won.cc,s.cc+30+farm(s,won));assert.equal(won.match.raid.loot,30);
  assert.deepEqual([won.pvp.hist[0].bot,won.pvp.hist[0].loot],[true,30]);assert.equal(events.find(e=>e.type==='raid.settled').bot,true);
  const lost=run(raid(12,{loot:30,bot:true,ratio:2}).state,'arena.leave').state;assert.equal(lost.match.winner,'op');near(lost.cc,s.cc);assert.equal(lost.match.raid.loot,0);
  for(const bad of [{...bot(13,1),revenge:true},bot(13,3),{...bot(13,1),bot:'yes'}])error(()=>apply(unlocked(),'raid.start',{target:bad}),'RAID_UNAVAILABLE');
});

/* ---------- M7.1 "Data Centre Breach": the raid is a breach of the defender's lab ---------- */
const field=s=>raidField(s);
const breach=(n=1,o={},setup)=>{const s=unlocked(setup);s.army.camp={scrap:10,radio:2,loader:3,drone:2,solder:0,hacker:0,sapper:0,printer:0};return run(s,'raid.start',{target:target(n,{field:field(createState(0)),...o})});};
test('a breach starts in scouting on the defender lab: nothing spent until the first robot, the seed stays hidden',()=>{
  const r=breach(21),s=r.state,m=s.match;assert.equal(m.mode,'breach');assert.equal(r.result.breach,true);assert.equal(m.phase,'scout');assert.equal(s.raid.n,0);
  assert.equal(m.ms.length,createState(0).objs.length);assert.deepEqual(m.raid,{plan:40,revenge:false,loot:null});assert.equal(publicState(s).match.seed,0);validateState(s);
  error(()=>apply(s,'object.place',{kind:'rack',i:2,j:2}),'ARENA_BUSY');error(()=>apply(s,'raid.deploy',{unit:'scrap',i:4,j:3}),'RAID_CELL');error(()=>apply(s,'arena.repair',{index:0}),'ARENA_NOT_ACTIVE');
  const d=run(s,'raid.deploy',{unit:'scrap',i:8,j:0,n:2},s.lastAt+3000);assert.equal(d.state.raid.n,1);assert.equal(d.state.match.phase,'battle');assert.equal(d.result.left,d.state.match.army.max-2);
  error(()=>apply(unlocked(),'raid.deploy',{unit:'scrap',i:8,j:0}),'RAID_NOT_ACTIVE');
  const v=breach(22,{revenge:true}).state;assert.equal(run(v,'raid.emp',{i:4,j:3}).state.raid.n,0,'revenge is on top of the day');
});
test('leaving a breach before anything landed is free: void, no attempt, no record',()=>{
  for(const type of ['raid.surrender','arena.crash']){const r=run(breach(23).state,type);
    assert.equal(r.state.raid.n,0);assert.equal(r.state.pvp.n,0);assert(r.events.some(e=>e.type==='raid.void'&&e.raid===rid(23)));assert.equal(r.state.pvp.hist[0].r,'r');
    if(type==='raid.surrender'){assert.equal(r.state.match.winner,'void');assert.equal(apply(r.state,'arena.end').match,null);}else assert.equal(r.state.match,null);}
  error(()=>run(run(breach(24).state,'raid.deploy',{unit:'scrap',i:8,j:0}).state,'arena.crash'),'ARENA_NOT_REFUNDABLE');
});
test('a breach nobody plays to the end is finished by the clock with the robots already in',()=>{
  let s=run(breach(25).state,'raid.deploy',{unit:'loader',i:8,j:0,n:2}).state;const at=s.match.startAt;
  const r=advance(s,{now:at+200000,active:false});s=r.state;assert.equal(s.match.settled,true);assert.ok(['time','army','all'].includes(s.match.end));
  const e=r.events.find(x=>x.type==='raid.settled');assert.equal(e.breach,true);assert.equal(e.stars,s.match.res.stars);assert.equal(e.share,s.match.res.share);
  assert.equal(s.pvp.n,1);assert.equal(s.pvp.hist[0].breach,true);assert.equal(s.pvp.hist[0].r,s.match.res.stars>=1?'w':'l');
});
test('a bot breach pays plan × share at once, even with no stars',()=>{
  const bot={loot:300,bot:true,ratio:1,field:field(createState(0))};
  let s=run(breach(26,bot).state,'raid.deploy',{unit:'scrap',i:8,j:0}).state;const cc=s.cc,mined=s.raid.mined;
  // one scrapbot chips the rack, then the raider gives up
  s=advance(s,{now:s.lastAt+6000,active:true}).state;const r=run(s,'raid.surrender');s=r.state;const res=s.match.res;
  assert.ok(res.share>0&&res.stars===0,JSON.stringify(res));assert.equal(s.match.raid.loot,Math.floor(300*res.share));near(s.cc,cc+s.match.raid.loot+farm({raid:{mined:mined}},s));
  assert.equal(s.pvp.l,1);assert.deepEqual([s.pvp.hist[0].bot,s.pvp.hist[0].loot,s.pvp.hist[0].stars],[true,s.match.raid.loot,0]);
  const won=run(breach(27,bot).state,'raid.deploy',{unit:'loader',i:8,j:0,n:3});let w=won.state;w=advance(w,{now:w.lastAt+200000,active:true}).state;
  assert.ok(w.match.res.stars>=1);assert.equal(w.pvp.w,1);assert.equal(w.match.raid.loot,Math.floor(300*w.match.res.share));
});
test('the defender hears of every finished breach with its stars, even one that took nothing',()=>{
  let d=unlocked(x=>{x.cc=1000;x.raid.mined=400;return x;});
  d=run(d,'raid.robbed',{raid:rid(28),cc:0,by:'farm_9',stars:0,pct:20},d.lastAt,true).state;assert.deepEqual(d.raid.log[0],{id:rid(28),by:'farm_9',cc:0,at:d.lastAt,stars:0,pct:20});near(d.cc,1000);
  error(()=>run(d,'raid.robbed',{raid:rid(29),cc:1,by:'x',stars:4,pct:20},d.lastAt,true),'INVALID_ARGUMENT');
});
