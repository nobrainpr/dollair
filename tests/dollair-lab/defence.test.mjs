/** Lab defence and the robot ladder (decided by the user 24.10.2026: containment panels, the
 * honeypot, the uplink mast and the SOC in the lab, in raids, in the farm's numbers and in old saves. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createBreach,breachAdvance,breachDeploy,breachResult,validBreach,validField,deployable,botField,defenceStats} from '../../src/dollair-lab/breach.js';
import {execute,advance,createState,validateState,metrics,raidField,aiLevel,canPlace,defenceStatus,robotOpen,LabError} from '../../src/dollair-lab/domain.js';
import {isMotionBlocked} from '../../src/dollair-lab/motion.js';
import {catalogue as C,RULES as K} from '../../src/dollair-lab/catalog.js';

const T=Date.parse('2026-10-24T10:00:00Z'),D=C.defence;
const error=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const run=(s,type,payload={},internal=false)=>execute(s,{type,payload},{now:s.lastAt,active:true,internal});
const apply=(s,type,payload={})=>run(s,type,payload).state;
const atAi=(L,s=apply(createState(T),'demo.unlockArena'))=>{s.setupStep=2;s.tp=Math.max(s.tp,C.ai[L].tp);s.cc=1e9;assert.equal(aiLevel(s),L);return s;};
const free=s=>{const [W,H]=C.grid[s.dc];for(let j=H-1;j>=0;j--)for(let i=0;i<W;i++)if(canPlace(s,i,j,'wall'))return{i,j};throw Error('no cell');};
const build=(s,kind)=>apply(s,'object.place',{kind,...free(s)});
const lab=(objs,traps)=>({dc:2,objs:objs.map(([k,i,j,L=5],n)=>({id:n+1,k,i,j,r:0,...(k==='rack'?{L,w:10,g:[1,1]}:{L})})),...(traps?{traps}:{})});
const holo=[['holo',5,4],['term',8,5]];
const camp=o=>({troops:{camp:{scrap:0,radio:0,loader:0,drone:0,solder:0,hacker:0,sapper:0,printer:0,...o},lv:{},emp:1}});
const raid=(field,o={})=>createBreach({id:'arena-1',offer:'raid-'+'1'.repeat(16),seed:7,now:T,field,me:{lvl:4,prog:.5},op:{name:'farm',lvl:4,prog:.5},luck:1,raid:{plan:100,revenge:false},...o});
const at=(m,s)=>breachAdvance(m,T+s*1000);

test('raid: tesla answers a radio operator firing diagonally from its full reach',()=>{
  const m=raid(lab([['power',4,4,1],['rack',10,7]]),camp({radio:1}));
  breachDeploy(m,'radio',0,4);const u=m.u[0],d=m.ms[0];
  Object.assign(u,{x:6.4,y:6.4,tgt:d.id,path:[]});
  const hp=u.hp;at(m,C.breach.tick);
  assert.deepEqual([u.x,u.y],[6.4,6.4],'the radio operator is already within firing reach');
  assert.ok(d.hp<d.max,'the radio operator fires from this diagonal');
  assert.ok(u.hp<hp,'the tesla can return fire from its centre');
});

test('raid: each defensive gun fires within its extended radius, but not beyond it',()=>{
  for(const [k,range,unit] of [['power',2.75,'radio'],['cool',3.25,'radio'],['soc',3.75,'radio'],['mast',4.75,'drone']]){
    const m=raid(lab([[k,4,4,1],['rack',10,7]]),camp({[unit]:1}));
    breachDeploy(m,unit,0,4);const u=m.u[0],d=m.ms[0],hp=u.hp;
    Object.assign(u,{x:4.5+range+.01,y:4.5,stun:1});at(m,C.breach.tick);
    assert.equal(u.hp,hp,k+' does not hit outside its radius');assert.equal(d.shot,null);
    u.x=4.5+range-.01;at(m,2*C.breach.tick);
    assert.ok(u.hp<hp,k+' hits in the added quarter-cell');assert.ok(d.shot);
    assert.equal(defenceStats({k,L:1}).range,range,'the machine card matches the combat radius');
  }
});

test('the robot ladder: two kinds an AI level from the raids on; a kind had before the ladder stays open',()=>{
  assert.deepEqual(C.army.ai,{scrap:2,loader:2,radio:3,sapper:3,drone:4,hacker:4,solder:5,printer:5,pilot:4});
  const s=atAi(2);assert.deepEqual(Object.keys(C.army.ai).filter(k=>robotOpen(s,k)),['scrap','loader']);
  error(()=>apply(s,'army.train',{unit:'radio'}),'ROBOT_LOCKED');assert.ok(robotOpen(atAi(5),'printer'));
  // an old save: radio operators in the camp and a levelled drone stay open, the rest waits for its level
  const old=atAi(2);delete old.def;old.army.camp.radio=2;old.army.lv.drone=3;const m=advance(old,{now:T+1000}).state;
  assert.deepEqual(m.army.keep,['radio','drone']);assert.ok(robotOpen(m,'radio')&&robotOpen(m,'drone')&&!robotOpen(m,'hacker'));
  assert.deepEqual(m.def.lv,{wall:1,honey:1,mast:1,soc:1});validateState(m);
});

test('building: each kind opens at its AI level, the room holds count of it, every next one costs more',()=>{
  error(()=>apply(createState(T),'object.place',{kind:'wall',i:3,j:3}),'STARTER_SETUP_REQUIRED');
  let s=atAi(2);error(()=>build(s,'mast'),'DEFENCE_LOCKED');
  const before=s.cc;s=build(s,'wall');assert.equal(before-s.cc,D.build.wall[0]);assert.equal(defenceStatus(s).kinds.wall.price,Math.round(D.build.wall[0]*D.build.wall[1]));
  const o=s.objs.find(x=>x.k==='wall');assert.equal(o.L,undefined,'the level is the kind\'s, not the panel\'s');
  while(s.objs.filter(x=>x.k==='wall').length<D.count.wall[s.dc])s=build(s,'wall');error(()=>build(s,'wall'),'BUILD_LIMIT');
  s=build(s,'honey');s=apply(s,'object.sell',{id:o.id});assert.equal(defenceStatus(s).kinds.wall.n,D.count.wall[s.dc]-1);
  s=atAi(5,s);s=build(s,'mast');s=build(s,'soc');validateState(s);
  assert.deepEqual(Object.fromEntries(Object.entries(defenceStatus(s).kinds).map(([k,v])=>[k,v.open])),{wall:true,honey:true,mast:true,soc:true});
});

test('levels: one per kind for CC, up to 3 + the AI level, stronger by lvStep in a raid',()=>{
  let s=atAi(2);const q=run(s,'defence.upgrade',{kind:'wall'}).result;assert.deepEqual([q.cost,q.L],[D.cost.wall,2]);
  for(let L=1;L<5;L++)s=apply(s,'defence.upgrade',{kind:'wall'});assert.equal(s.def.lv.wall,5);error(()=>apply(s,'defence.upgrade',{kind:'wall'}),'DEFENCE_AI_LOCKED');
  error(()=>apply(s,'defence.upgrade',{kind:'soc'}),'DEFENCE_LOCKED');error(()=>apply(s,'defence.upgrade',{kind:'tank'}),'INVALID_ARGUMENT');
  const a=defenceStats({k:'wall',L:1}),b=defenceStats({k:'wall',L:5});assert.ok(Math.abs(b.hp/a.hp-(1+4*D.lvStep))<1e-9);
  s=build(s,'wall');s=build(s,'honey');const f=raidField(s);assert.ok(validField(f));
  assert.ok(f.objs.filter(o=>o.k==='wall').every(o=>o.L===5));assert.equal(f.objs.some(o=>o.k==='honey'),false,'a honeypot is no machine in a raid');assert.deepEqual(f.traps.map(t=>t.L),[1]);
});

test('the farm: panels cut the bill, masts raise off-shift output, SOCs speed training',()=>{
  let s=atAi(5);s=apply(s,'object.place',{kind:'rack',...free(s)});s=apply(s,'gpu.install',{rackId:s.objs.find(o=>o.k==='rack').id,t:0});const base=metrics(s,{shift:false}),on=metrics(s,{shift:true});
  s=build(s,'wall');s=build(s,'wall');s=build(s,'mast');s=build(s,'soc');
  const off=metrics(s,{shift:false}),onShift=metrics(s,{shift:true});
  assert.ok(Math.abs(off.u-(K.off+D.perk.off))<1e-12);assert.equal(onShift.u,1);
  assert.ok(Math.abs(onShift.elec/on.elec-(1-2*D.perk.bill))<1e-9);
  if(on.tp>0)assert.ok(Math.abs(onShift.tp/on.tp-(1+D.perk.tp))<1e-9);
  assert.ok(off.net>=base.net);
});

test('the technician walks through panels, robots do not',()=>{
  let s=atAi(2);s=build(s,'wall');const w=s.objs.find(o=>o.k==='wall'),c=K.cell;assert.equal(isMotionBlocked(s,(w.i+.5)*c,(w.j+.5)*c),false);
  s=build(s,'honey');const h=s.objs.find(o=>o.k==='honey');assert.equal(isMotionBlocked(s,(h.i+.5)*c,(h.j+.5)*c),true);
});

test('raid: panels block the floor and never count for the percent',()=>{
  const m=raid(lab([...holo,['rack',2,2],['wall',3,2],['wall',3,3],['wall',2,3]]),camp({scrap:5}));
  assert.equal(breachResult(m).n,3,'the core, the terminal and the rack');
  breachDeploy(m,'scrap',0,9);for(const o of m.ms)if(!o.wall){o.hp=0;o.down=0;}at(m,.2);assert.equal(m.done,true);assert.equal(m.res.stars,3);assert.equal(m.res.pct,100);
});

test('raid: a honeypot is hidden, the first ground robot sets it off, the robots near it take damage and stand still',()=>{
  const m=raid(lab([...holo,['rack',2,2]],[{i:1,j:4,L:1}]),camp({loader:2,drone:1}));assert.equal(validBreach(m),true);
  breachDeploy(m,'drone',0,4);at(m,3);assert.equal(m.traps[0].fired,null,'flying robots pass over it');
  breachDeploy(m,'loader',0,4,2);let n=0;while(m.traps[0].fired===null&&n++<200)at(m,m.t+.1);assert.ok(m.traps[0].fired!==null);
  const hit=m.u.filter(u=>!u.fly&&u.stun>m.t);assert.ok(hit.length>=1);const pos=hit.map(u=>[u.x,u.y]);at(m,m.t+1);
  assert.deepEqual(hit.filter(u=>u.hp>0).map(u=>[u.x,u.y]),pos.filter((_,i)=>hit[i].hp>0),'they stand still');
  assert.equal(breachResult(m).honey,1);
});

test('raid: the mast hits only flying robots and halves a hack near it; the SOC beam heats up on one robot',()=>{
  const m=raid(lab([...holo,['rack',2,2],['mast',3,5],['cool',4,6,1]]),camp({drone:2,loader:1}));
  m.ms.find(o=>o.k==='holo').dmg=0; // isolate mast/cryo from the new core artillery
  breachDeploy(m,'drone',0,5);breachDeploy(m,'loader',0,6);let n=0;const mast=m.ms.find(o=>o.k==='mast');
  while(!mast.shot&&n++<100)at(m,m.t+.1);assert.ok(mast.shot);assert.ok(m.u.some(u=>u.fly&&u.hp<u.max),'a drone took the hit');
  assert.ok(m.u.filter(u=>!u.fly).every(u=>u.hp===u.max||m.ms.some(o=>o.k==='cool'&&o.shot)),'the mast never hits the ground');
  const s=raid(lab([...holo,['rack',2,2],['soc',3,5]]),camp({loader:1}));breachDeploy(s,'loader',0,5);const soc=s.ms.find(o=>o.k==='soc');s.ms.find(o=>o.k==='holo').dmg=0;n=0;
  while(!soc.shot&&n++<100)at(s,s.t+.1);const d=s.u[0],h0=d.hp;at(s,s.t+.5);const early=h0-d.hp;at(s,s.t+3.5);const h1=d.hp;at(s,s.t+.5);
  assert.ok(h1-d.hp>early*2,'hotter after a while on the same robot');
  const hk=raid(lab([...holo,['rack',2,2],['mast',4,6],['cool',3,6,1]]),camp({hacker:1}));breachDeploy(hk,'hacker',0,6);n=0;const cool=hk.ms.find(o=>o.k==='cool');
  while(!(cool.off>hk.t)&&n++<300)at(hk,hk.t+.05);assert.ok(cool.off>hk.t);assert.ok(cool.off-hk.t<=C.breach.units.hacker.hackS*D.mast.hackCut+1e-9,'hacked for half the time');
});

test('the bot farms stay easy: the rusty one has no defence, the garage panels, the tower also honeypots',()=>{
  const s=atAi(4),me={lvl:4},kinds=f=>[...new Set([...f.objs.map(o=>o.k).filter(k=>D.kinds.includes(k)),...(f.traps?.length?['honey']:[])])].sort();
  assert.deepEqual(kinds(botField(0,s,me)),[]);assert.deepEqual(kinds(botField(1,s,me)),['wall']);assert.deepEqual(kinds(botField(2,s,me)),['honey','wall']);
  for(const n of [0,1,2])assert.ok(validField(botField(n,s,me)));
});

test('settling: each honeypot that went off gives the defender back part of the loss as new CC',()=>{
  let s=atAi(3);s.cc=1000;s.raid.mined=1000;const r=run(s,'raid.robbed',{raid:'raid-x',cc:100,by:'#7',stars:1,pct:50,honey:1},true);
  assert.equal(r.result.back,100*D.perk.refund);assert.equal(r.state.cc,1000-100+100*D.perk.refund);assert.equal(r.state.raid.log[0].back,20);
  const none=run(s,'raid.robbed',{raid:'raid-y',cc:100,by:'#7',stars:1,pct:50},true);assert.equal(none.state.cc,900);
});
