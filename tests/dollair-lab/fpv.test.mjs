import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
import {createBreach,breachAdvance,breachDeploy,breachEmp,breachFpv,breachSurvivors,validBreach,defenceStats} from '../../src/dollair-lab/breach.js';
import {createState,execute,advance,validateState,armyStatus,raidField} from '../../src/dollair-lab/domain.js';
import {battleStart,battleStep,chessBattle,chessNew,chessKinds,pieceKind} from '../../src/dollair-lab/chess.js';

const T=1e6,B=C.breach;
const field=()=>({dc:2,objs:[{id:1,k:'holo',i:6,j:4},{id:2,k:'rack',i:10,j:7,L:25,w:10,g:[]},{id:3,k:'mast',i:2,j:3,L:1}]});
const raid=(slots=['emp','fpv'],camp={pilot:1,scrap:1})=>createBreach({id:'fpv',offer:'raid-fpv',seed:3,now:T,field:field(),me:{lvl:0,prog:0},op:{lvl:0,prog:0,name:'farm'},luck:1,raid:{plan:100,revenge:false},troops:{camp,lv:{},emp:1,spells:slots}});
const at=(m,t)=>breachAdvance(m,T+t*1000);
const hush=m=>{for(const d of m.ms)if(d.dmg!==undefined)d.dmg=0;return m;};
const err=(fn,code)=>assert.throws(fn,e=>e.code===code);
const run=(s,type,payload={})=>execute(s,{type,payload},{now:s.lastAt,active:true}).state;

test('two support slots allow two EMPs, two FPVs or one each; invalid targets spend nothing',()=>{
  for(const slots of [['emp','emp'],['fpv','fpv'],['emp','fpv']]){const m=raid(slots);assert.equal(m.army.emp+m.army.fpv,2);assert.ok(validBreach(m));
    if(m.army.fpv){err(()=>breachFpv(m,0,0),'RAID_FPV_TARGET');err(()=>breachFpv(m,-1,0),'RAID_CELL');assert.equal(m.used,false);assert.equal(m.army.fpv,slots.filter(k=>k==='fpv').length);}
    for(const k of slots)k==='emp'?breachEmp(m,6,4):breachFpv(m,10,7);
    assert.equal(m.army.emp+m.army.fpv,0);err(()=>breachEmp(m,6,4),'RAID_EMP_USED');err(()=>breachFpv(m,10,7),'RAID_FPV_USED');assert.ok(validBreach(JSON.parse(JSON.stringify(m))));}
});

test('a spell hits the selected building after flying there; even overwhelming air defence cannot intercept it',()=>{
  for(const id of [1,2,3]){const m=raid(['fpv','fpv']),target=m.ms.find(o=>o.id===id),hp=target.hp;
    m.ms.find(o=>o.k==='mast').dmg=1e9;breachFpv(m,target.i,target.j);assert.equal(target.hp,hp);assert.equal(m.u.length,0);
    at(m,5);assert.equal(target.hp,Math.max(0,hp-B.fpv.dmg));assert.equal(m.fpvs.length,0);assert.equal(m.booms.length,1);assert.equal(m.army.fpv,1);}
});

test('a launched spell keeps a raid alive without robots; a destroyed target never redirects the spell',()=>{
  const m=raid(['emp','fpv'],{});breachFpv(m,6,4);at(m,.1);assert.equal(m.done,false);at(m,3);assert.equal(m.done,true);assert.equal(m.ms[0].hp,m.ms[0].max-B.fpv.dmg);
  const n=raid();breachFpv(n,6,4);n.ms[0].down=0;n.ms[0].hp=0;const hp=n.ms[1].hp;at(n,3);assert.equal(n.ms[1].hp,hp);assert.equal(n.fpvs.length,0);
});

test('remaining FPV charges keep an otherwise exhausted raid open until cast or timeout',()=>{
  const m=raid(['fpv','fpv'],{scrap:1});breachDeploy(m,'scrap',0,0);m.u[0].hp=0;at(m,1);assert.equal(m.done,false);
  breachFpv(m,6,4);breachFpv(m,6,4);at(m,5);assert.equal(m.end,'army');assert.ok(m.ms[0].hp<m.ms[0].max);
});

test('the core targets the farthest unit, hits air and ground together and is silenced by EMP',()=>{
  const m=raid(),core=m.ms[0];m.ms[2].dmg=0;breachDeploy(m,'pilot',0,0);
  const base=m.u[0];m.u.push({...structuredClone(base),id:m.nid++,k:'drone',fly:true,x:.6,y:.5,by:base.id});
  m.u.push({...structuredClone(base),id:m.nid++,x:9,y:5});const [far,air,near]=m.u,hp=far.hp;
  at(m,.05);assert.deepEqual(core.shot.at,[[.5,.5]]);assert.equal(far.hp,hp-core.dmg);assert.equal(air.hp,hp-core.dmg);assert.equal(near.hp,hp);
  breachEmp(m,6,4);const before=far.hp;at(m,3);assert.equal(far.hp,before);assert.ok(core.off>m.t);
  const st=defenceStats({k:'holo'},{lvl:0,prog:0});assert.equal(st.minRange,2);assert.equal(st.global,true);
});

test('the two-cell radius excludes direct and splash damage, including the exact boundary',()=>{
  const m=raid(),core=m.ms[0];m.ms[2].dmg=0;breachDeploy(m,'pilot',0,0);const base=m.u[0];
  base.x=9.1;base.y=5;for(const x of [8.9,9])m.u.push({...structuredClone(base),id:m.nid++,x,by:base.id});
  const hp=base.hp;at(m,.05);assert.equal(base.hp,hp-core.dmg);assert.ok(m.u.slice(1).every(u=>u.hp===hp),'splash overlaps protected bots without damaging them');
  const n=raid();n.ms[2].dmg=0;breachDeploy(n,'pilot',0,0);n.u[0].x=8;n.u[0].y=5;at(n,1);assert.equal(n.ms[0].shot,null,'no shot into the dead zone');
});

test('the operator stays on the edge; launches at 15 seconds, at nearest building, and stops when destroyed',()=>{
  const m=hush(raid());breachDeploy(m,'pilot',0,4);const p=m.u[0],hp=m.ms[2].hp;
  at(m,14.95);assert.equal(m.u.length,1);assert.deepEqual([p.x,p.y],[.5,4.5]);at(m,15);const small=m.u.find(u=>u.fpv);
  assert.ok(small);assert.equal(small.tgt,3);assert.equal(small.max,B.units.pilot.droneHp);assert.ok(small.max<B.units.drone.hp);
  at(m,16);assert.ok(m.ms[2].hp<hp);assert.equal(breachSurvivors(m).drone,0);assert.equal(breachSurvivors(m).pilot,1);
  p.hp=0;at(m,31);assert.equal(m.u.filter(u=>u.by===p.id).length,0);assert.equal(breachSurvivors(m).pilot,0);
});

test('small planes can be shot down; an operator surviving two cycles launches on schedule',()=>{
  const m=hush(raid());m.ms[2].dmg=1e9;breachDeploy(m,'pilot',0,4);const hp=m.ms[2].hp;
  at(m,30);assert.equal(m.ms[2].hp,hp);assert.equal(m.u.filter(u=>u.fpv).length,0);assert.equal(m.u[0].pt,45);assert.equal(m.u[0].hp,m.u[0].max,'air defence never hits the operator');
});

test('saved slots persist; old armies migrate empty operators; running raids freeze the chosen slots',()=>{
  let s=run(createState(T),'demo.unlockArena');s=run(s,'army.spells',{slots:['fpv','fpv']});validateState(s);
  assert.deepEqual(armyStatus(JSON.parse(JSON.stringify(s))).spells,['fpv','fpv']);
  for(const slots of [[],['emp'],['fpv','fpv','emp'],['constructor','emp'],'emp'])err(()=>run(s,'army.spells',{slots}),'INVALID_ARGUMENT');
  const old=structuredClone(s);delete old.army.spells;for(const k of ['camp','lv','tier'])delete old.army[k].pilot;
  const migrated=advance(old,{now:T}).state;assert.equal(migrated.army.camp.pilot,0);assert.equal(migrated.army.lv.pilot,1);assert.deepEqual(migrated.army.spells,['emp','fpv']);validateState(migrated);
  s=run(s,'raid.start',{target:{id:'raid-'+'a'.repeat(16),name:'farm',seed:7,lvl:2,prog:0,loot:100,revenge:false,field:raidField(createState(T))}});
  assert.equal(s.match.army.fpv,2);err(()=>run(s,'army.spells',{slots:['emp','emp']}),'ARENA_BUSY');
  const core=s.match.ms.find(o=>o.k==='holo');s=run(s,'raid.fpv',{i:core.i,j:core.j});assert.equal(s.match.army.fpv,1);assert.equal(s.match.used,true);validateState(s);
});

test('old running breaches remain readable without FPV fields or a shooting core',()=>{
  const m=raid();delete m.army.fpv;delete m.army.slots;delete m.fpvs;for(const key of ['dmg','cd','off','shot'])delete m.ms[0][key];
  assert.ok(validBreach(m));breachDeploy(m,'pilot',0,0);at(m,1);assert.equal(m.u[0].hp,m.u[0].max);assert.ok(validBreach(JSON.parse(JSON.stringify(m))));
});

test('server ticks and reloaded replays produce identical plane launches, hits and results',()=>{
  const a=hush(raid(['fpv','fpv']));breachDeploy(a,'pilot',0,4);breachFpv(a,6,4);const b=JSON.parse(JSON.stringify(a));
  for(let t=.05;t<=40;t+=.05)at(a,t);at(b,40);assert.deepEqual(a,b);assert.ok(validBreach(b));
});

const P=k=>Object.keys(C.chess.units).indexOf(k)*4;
test('chess offers operators without changing old piece IDs; their small planes fly, hit and are targetable',()=>{
  let offered=false;for(let seed=1;seed<100;seed++){const r=chessNew('pilot',seed,0);if(chessKinds(r).includes('pilot'))offered=true;assert.ok(r.shop.every(p=>p<0||chessKinds(r).includes(pieceKind(p))));}assert.ok(offered);assert.equal(P('printer'),28);
  const me=[{p:P('pilot'),s:1,x:0,y:0}],op=[{p:P('pilot'),s:1,x:6,y:0}],f=battleStart(me,op),p=f.u[0];
  battleStep(f);assert.equal(f.u.filter(u=>u.fpv).length,2,'chess starts with a loaded plane');assert.deepEqual([p.x,p.y],[0,0]);
  while(f.t<15-1e-9)battleStep(f);assert.equal(f.u.filter(u=>u.fpv).length,2,'no second launch before the 15 s interval');
  battleStep(f);assert.equal(f.u.filter(u=>u.fpv).length,4);const drone=f.u.findLast(u=>u.fpv&&u.team===0);assert.ok(drone);assert.ok(drone.max<C.chess.units.drone.hp);
  drone.hp=1;drone.x=f.u[1].x;drone.y=f.u[1].y;f.u[1].launch=false;f.u[1].atk=10;f.u[1].range=1;f.u[1].cd=0;battleStep(f);assert.ok(drone.hp<=0,'an ordinary enemy hit shoots the plane down');
  const hit=battleStart(me,op);while(!hit.done)battleStep(hit);assert.ok(hit.shots.some(s=>s.fpv)||hit.u.some(u=>u.fpv&&u.hit!==null));
  assert.deepEqual(chessBattle(me,op),chessBattle(me,op),'deterministic replay');
});
