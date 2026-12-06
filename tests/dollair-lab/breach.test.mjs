/** M7.1 "Data Centre Breach": the battle engine on its own (src/dollair-lab/breach.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createBreach,breachAdvance,breachDeploy,breachEmp,breachSurrender,breachResult,deployable,doorCells,botField,validField,validBreach,army,growth,BreachError} from '../../src/dollair-lab/breach.js';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';

const B=C.breach,T0=1e6,tick=n=>T0+Math.round(n*B.tick*1000);
const error=(fn,code)=>assert.throws(fn,e=>e instanceof BreachError&&e.code===code);
const lab=(objs,dc=2)=>({dc,objs:objs.map(([k,i,j,L=5],n)=>({id:n+1,k,i,j,r:0,...(k==='rack'?{L,w:10,g:[1,1]}:k==='power'||k==='cool'?{L}:{})}))});
const raid=(field,o={})=>createBreach({id:'arena-1',offer:'raid-'+'1'.repeat(16),seed:7,now:T0,field,me:{lvl:4,prog:.5},op:{name:'farm',lvl:4,prog:.5},luck:1,raid:{plan:100,revenge:false},...o});
const at=(m,s)=>breachAdvance(m,T0+s*1000);
const quiet=()=>lab([['holo',5,4],['rack',2,2],['rack',10,7],['power',11,2,1],['cool',1,8,1],['term',8,5]]);
// defences that do no harm and no Pip, so robots only walk and break
const hush=m=>{for(const d of m.ms)if(d.dmg!==undefined)d.dmg=0;m.pip.gone=true;return m;};

test('a raid starts with scouting, a full free army and one EMP; the attempt is spent by the first robot',()=>{
  const m=raid(quiet());assert.equal(m.phase,'scout');assert.equal(m.used,false);assert.deepEqual(m.army,{max:army(4),left:army(4),emp:1,fpv:1,slots:['emp','fpv']});assert.equal(army(4),36);
  at(m,10);assert.equal(m.phase,'scout');assert.equal(m.t,10);
  breachDeploy(m,'scrap',0,0);assert.equal(m.phase,'battle');assert.equal(m.b0,10);assert.equal(m.used,true);assert.equal(m.u.length,1);assert.equal(m.army.left,35);
  assert.ok(validBreach(m));
});

test('scouting ends after 30 s and a battle where nothing landed ends void after 90 s more',()=>{
  const m=raid(quiet());at(m,31);assert.equal(m.phase,'battle');assert.equal(m.b0,B.scout);at(m,500);
  assert.equal(m.done,true);assert.equal(m.end,'time');assert.equal(m.used,false);assert.equal(m.t,B.scout+B.battle);
});

test('robots land on the doorway or on any free cell of the outer row',()=>{
  const m=raid(lab([['holo',5,4],['rack',0,3],['rack',6,0],['cool',12,9],['term',8,5]]));
  for(const [i,j] of doorCells(2))assert.equal(deployable(m,i,j),true,'doorway '+i);
  assert.equal(deployable(m,0,0),true);assert.equal(deployable(m,0,3),false,'on a machine');assert.equal(deployable(m,0,4),true,'next to a machine');
  assert.equal(deployable(m,0,5),true);assert.equal(deployable(m,5,0),true,'next to a machine');assert.equal(deployable(m,6,0),false,'on a machine');assert.equal(deployable(m,1,2),false,'not an edge');assert.equal(deployable(m,4,0),true);
  assert.equal(deployable(m,12,7),true);assert.equal(deployable(m,12,8),true);assert.equal(deployable(m,11,9),true);assert.equal(deployable(m,12,9),false,'on a machine');
  assert.equal(deployable(m,3,3),false,'not an edge');assert.equal(deployable(m,13,0),false,'outside');assert.equal(deployable(m,-1,0),false);
  error(()=>breachDeploy(m,'scrap',3,3),'RAID_CELL');error(()=>breachDeploy(m,'tank',0,0),'INVALID_ARGUMENT');error(()=>breachDeploy(m,'constructor',0,0),'INVALID_ARGUMENT');error(()=>breachDeploy(m,'scrap',0,0,6),'INVALID_ARGUMENT');
  // a broken machine no longer covers its cell
  m.ms.find(o=>o.i===0&&o.j===3).down=0;assert.equal(deployable(m,0,3),true);
});

test('a lab ringed by machines just inside the outer row still has the whole outer row to land on',()=>{
  const objs=[['holo',5,4]];for(let i=1;i<12;i++)objs.push(['wall',i,1],['wall',i,8]);for(let j=2;j<8;j++)objs.push(['wall',1,j],['wall',11,j]);
  const f=lab(objs);f.objs.forEach(o=>{if(o.k==='wall')o.L=1;});const m=raid(f);let n=0;
  for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(i===0||j===0||i===m.W-1||j===m.D-1)n+=deployable(m,i,j);
  assert.equal(n,2*(m.W+m.D)-4);
});

test('the army is spent in places: a loader takes five, a drone three, nothing lands past the limit',()=>{
  const m=raid(quiet(),{me:{lvl:0,prog:0}});assert.equal(m.army.left,20);
  breachDeploy(m,'loader',0,0,2);breachDeploy(m,'drone',0,6,3);assert.equal(m.army.left,1);error(()=>breachDeploy(m,'drone',0,0),'RAID_ARMY_EMPTY');
  breachDeploy(m,'scrap',12,9);assert.equal(m.army.left,0);
  // a held tap streams robots B.stream apart
  assert.equal(m.u.length,3);at(m,B.stream*2+.01);assert.equal(m.u.filter(u=>u.k==='drone').length,3);
});

test('each robot goes for its own kind of target: scrapbot a rack, loader any machine, drone a defence',()=>{
  // from the doorway the power unit is nearest, from the far corner a rack; the drone skips the rack for the terminal
  const m=hush(raid(quiet()));breachDeploy(m,'scrap',12,0);breachDeploy(m,'loader',12,0);breachDeploy(m,'drone',12,9);at(m,.1);
  const goal=k=>m.ms.find(o=>o.id===m.u.find(u=>u.k===k).tgt);
  assert.equal(goal('scrap').k,'rack');assert.deepEqual([goal('scrap').i,goal('scrap').j],[10,7]);
  assert.equal(goal('loader').k,'power');assert.equal(goal('drone').k,'term');
  // drones fly over the lab, ground robots walk round machines along the floor
  const d=m.u.find(u=>u.k==='drone');at(m,2);assert.ok(d.y<9.5&&d.x<11.5,'drone flies straight');
  for(const u of m.u.filter(u=>!u.fly))assert.ok(!m.ms.some(o=>o.down===null&&u.x>o.i&&u.x<o.i+o.w&&u.y>o.j&&u.y<o.j+o.h),'never inside a machine');
  // once no rack stands a scrapbot breaks anything
  m.ms.filter(o=>o.k==='rack').forEach(o=>{o.hp=0;o.down=m.t;});const s=m.u.find(u=>u.k==='scrap');s.tgt=-1;at(m,2.1);assert.notEqual(m.ms.find(o=>o.id===s.tgt).k,'rack');
});

test('a machine walled in by others is reached by breaking the one in the way',()=>{
  // the rack at (6,1) sits in a ring of power units
  const ring=[[5,0],[7,0],[5,1],[7,1],[5,2],[6,2],[7,2],[6,0]].map(([i,j])=>['power',i,j,1]);
  const m=raid(lab([['rack',6,1],...ring]));for(const d of m.ms)if(d.dmg!==undefined)d.dmg=0;
  breachDeploy(m,'scrap',0,9);at(m,.1);const u=m.u[0];assert.equal(m.ms.find(o=>o.id===u.tgt).k,'power','breaks into the ring first');
  at(m,80);assert.ok(m.ms.find(o=>o.k==='rack').down!==null,'and then the rack');
});

test('cryo slows and hits robots and drones, the tesla chains three ground robots and never a drone',()=>{
  const m=raid(lab([['rack',2,2],['cool',6,4,1],['power',6,6,1]]));
  breachDeploy(m,'drone',0,0);at(m,.05);const d=m.u[0];
  // put robots right at the defences
  d.x=6.5;d.y=5.5;at(m,.1);assert.ok(d.hp<d.max,'cryo hits the drone');assert.ok(d.slow>m.t);
  const tesla=m.ms.find(o=>o.k==='power');assert.equal(tesla.shot,null,'tesla ignores drones');
  breachDeploy(m,'scrap',0,9,3);at(m,.5);for(const [n,u] of m.u.filter(u=>u.k==='scrap').entries()){u.x=7.5+n*.5;u.y=7.5;u.path=[];u.tgt=-1;}
  const before=m.u.filter(u=>u.k==='scrap').map(u=>u.hp);at(m,.6);
  assert.equal(tesla.shot.at.length,3);assert.ok(m.u.filter(u=>u.k==='scrap').every((u,n)=>u.hp<before[n]));
});

test('an EMP silences defences and Pip within its radius for four seconds, once per raid',()=>{
  const m=raid(lab([['rack',2,2],['cool',6,4],['power',11,8],['term',6,6],['holo',9,2]]));
  breachEmp(m,6,5);const [cool,power]=['cool','power'].map(k=>m.ms.find(o=>o.k===k));
  assert.equal(cool.off,B.emp.s);assert.equal(power.off,0,'outside the radius');assert.equal(m.pip.off,B.emp.s);assert.equal(m.used,true);assert.equal(m.phase,'battle');
  error(()=>breachEmp(m,1,1),'RAID_EMP_USED');
  m.u.push({id:99,k:'scrap',x:6.5,y:3.5,hp:999,max:999,dps:0,fly:false,tgt:cool.id,path:[],slow:0});at(m,3.9);assert.equal(cool.shot,null,'silent');at(m,4.2);assert.ok(cool.shot,'awake again');
});

test('Pip guards near the terminal and leaves when it is hacked',()=>{
  const m=raid(lab([['rack',2,2],['term',6,6],['holo',9,2]]));const p=m.pip;assert.ok(p);
  breachDeploy(m,'loader',0,9);m.u[0].x=6.5;m.u[0].y=8.5;m.u[0].path=[];at(m,1);assert.ok(p.hit!==null,'Pip hits the robot by his terminal');
  const term=m.ms.find(o=>o.k==='term');term.hp=1;m.u[0].tgt=term.id;at(m,1.5);assert.ok(term.down!==null);assert.equal(p.gone,true);
});

test('the battle ends on time, when everything is broken or when the army is spent and nobody is left',()=>{
  const all=raid(lab([['rack',0,5,1],['holo',6,4]]));for(const u of ['loader','loader','loader'])breachDeploy(all,u,12,9);at(all,200);
  assert.equal(all.end,'all');assert.deepEqual([all.res.stars,all.res.pct,all.res.share],[3,100,1]);
  const spent=raid(lab([['rack',2,2],['cool',12,8,40],['cool',11,9,40],['power',11,8,40]]),{me:{lvl:0,prog:0}});spent.army.fpv=0;for(const d of spent.ms)if(d.dmg!==undefined)d.dmg=1e3;
  for(let n=0;n<4;n++)breachDeploy(spent,'scrap',12,0,5);at(spent,200);
  assert.equal(spent.end,'army');assert.equal(spent.army.left,0);assert.equal(spent.u.length,0);assert.ok(spent.t<B.battle);
  const time=raid(quiet());breachDeploy(time,'scrap',0,0);at(time,5);time.u=[];at(time,200);assert.equal(time.end,'time');assert.equal(time.t,B.battle);
  const quit=raid(quiet());breachDeploy(quit,'scrap',0,0);at(quit,3);breachSurrender(quit);assert.equal(quit.end,'surrender');assert.equal(quit.done,true);
  const free=raid(quiet());breachSurrender(free);assert.equal(free.used,false);
});

test('stars and loot share: ★ 50%, ★ AI core, ★ 100%; racks give 80% by their compute, the core 20%',()=>{
  const m=raid(lab([['holo',5,4],['rack',2,2],['rack',10,7],['cool',1,8],['term',8,5]]));m.ms.find(o=>o.k==='rack'&&o.i===2).wt=30;
  const r=m.ms.filter(o=>o.k==='rack');r[0].hp=r[0].max/2;let res=breachResult(m);assert.deepEqual([res.stars,res.pct,res.share],[0,0,.3]);
  for(const o of m.ms.filter(o=>o.k!=='rack')){o.hp=0;o.down=1;}res=breachResult(m);assert.deepEqual([res.stars,res.pct,res.core,res.share],[2,60,true,.5]);
  for(const o of r){o.hp=0;o.down=1;}res=breachResult(m);assert.deepEqual([res.stars,res.pct,res.share],[3,100,1]);
});

test('the same raid and the same commands give the same battle, whenever the server is asked',()=>{
  const play=steps=>{const m=raid(botField(2,{dc:2,objs:[{k:'power',L:9},{k:'cool',L:9}]},undefined,true,8));let n=0;
    for(const s of steps){at(m,s);n++;if(n===1)breachDeploy(m,'loader',0,0,2);if(n===2)breachEmp(m,5,5);if(n===3)breachDeploy(m,'scrap',12,9,5);if(n===4)breachDeploy(m,'drone',0,9,3);}
    at(m,500);return m;};
  // commands at the same ticks; the first raid is asked every tick, the second only now and then
  const a=play([1,2,3,4]),b=raid(botField(2,{dc:2,objs:[{k:'power',L:9},{k:'cool',L:9}]},undefined,true,8));
  for(let k=0,n=0;!b.done;k++){breachAdvance(b,tick(k));const s=[1,2,3,4][n];if(s!==undefined&&Math.abs(b.t-s)<1e-9){n++;if(n===1)breachDeploy(b,'loader',0,0,2);if(n===2)breachEmp(b,5,5);if(n===3)breachDeploy(b,'scrap',12,9,5);if(n===4)breachDeploy(b,'drone',0,9,3);}}
  assert.deepEqual(JSON.parse(JSON.stringify(b)),JSON.parse(JSON.stringify(a)));
  // a saved raid (JSON) continues exactly like the live one
  const c=raid(botField(2,{dc:2,objs:[{k:'power',L:9},{k:'cool',L:9}]},undefined,true,8));at(c,1);breachDeploy(c,'loader',0,0,2);at(c,2);breachEmp(c,5,5);at(c,3);
  const saved=JSON.parse(JSON.stringify(c));breachDeploy(c,'scrap',12,9,5);breachDeploy(saved,'scrap',12,9,5);at(c,4);at(saved,4);breachDeploy(c,'drone',0,9,3);breachDeploy(saved,'drone',0,9,3);at(c,500);at(saved,500);
  assert.deepEqual(saved,JSON.parse(JSON.stringify(c)));assert.deepEqual(c.res,a.res);
});

test('lab shapes: overlapping or foreign layouts are refused; bot labs fit and grow with the raider',()=>{
  assert.equal(validField(lab([['rack',2,2],['cool',2,2]])),false);assert.equal(validField(lab([['holo',12,9]])),false);assert.equal(validField({dc:2,objs:[]}),false);
  assert.equal(validField({dc:2,objs:[{id:1,k:'gpu',i:0,j:0}]}),false);assert.equal(validField(lab([['rack',2,2]]).objs[0].g=[9]&&{dc:2,objs:[{id:1,k:'rack',i:2,j:2,L:1,w:1,g:[9]}]}),false);
  for(const [n] of B.bots.entries()){const f=botField(n,{dc:3,objs:[{k:'power',L:12},{k:'cool',L:8}]});assert.ok(validField(f),'bot '+n);
    assert.ok(f.objs.every(o=>!doorCells(f.dc).some(([i,j])=>i===o.i&&j===o.j)));}
  // 25.10.2026: a simple random layout from the raid seed: the same seed gives the same lab, another seed another one
  const r={dc:3,objs:[{k:'power',L:12}]},spots=f=>f.objs.map(o=>o.k+o.i+','+o.j).join(' ');
  assert.equal(spots(botField(0,r,undefined,true,7)),spots(botField(0,r,undefined,true,7)));
  assert.ok(new Set([1,2,3,4,5].map(seed=>spots(botField(0,r,undefined,true,seed)))).size>1);
  for(let seed=1;seed<40;seed++)for(const [n,b] of B.bots.entries()){const f=botField(n,r,undefined,true,seed);assert.ok(validField(f),'bot '+n+' seed '+seed);
    assert.deepEqual(['holo','term','rack','power','cool'].map(k=>f.objs.filter(o=>o.k===k).length),[1,1,...b.n]);}
  const weak=botField(2,{dc:1,objs:[{k:'power',L:2}]}),strong=botField(2,{dc:1,objs:[{k:'power',L:30}]});
  assert.ok(strong.objs.find(o=>o.k==='cool').L>weak.objs.find(o=>o.k==='cool').L);
  // a bot lab keeps pace with the raider's army: stronger machines for a bigger army
  const raider={dc:1,objs:[{k:'power',L:9}]};assert.equal(botField(2,raider,{lvl:B.botLevel}).f,1);assert.ok(botField(2,raider,{lvl:9}).f>1&&botField(2,raider,{lvl:2}).f<1);
  const big=raid(botField(2,raider,{lvl:9})),small=raid(botField(2,raider,{lvl:2}));assert.ok(big.ms[0].max>small.ms[0].max);assert.ok(growth(50)<2.5,'log growth keeps level 50 within reach');
});

/* ---------- M7.2: the camp army, robot levels, the radio operator and tougher racks ---------- */
import {breachSurvivors,robotLevel,robotTier,rackGrowth,empSeconds,unitStats,defenceStats} from '../../src/dollair-lab/breach.js';
const troops=(camp,lv={},emp=1)=>({troops:{camp,lv,emp}});

test('M7.2 a raid brings the camp: only robots in it land, at their levels, and the rest come back',()=>{
  const m=raid(quiet(),troops({scrap:3,radio:1,loader:0,drone:1,solder:0,hacker:0,sapper:0,printer:0,pilot:0},{scrap:4,radio:1,drone:10}));
  assert.equal(m.army.max,3+2+3);assert.deepEqual(m.army.camp,{scrap:3,radio:1,loader:0,drone:1,solder:0,hacker:0,sapper:0,printer:0,pilot:0});
  error(()=>breachDeploy(m,'loader',0,0),'RAID_ARMY_EMPTY');error(()=>breachDeploy(m,'scrap',0,0,4),'RAID_ARMY_EMPTY');
  breachDeploy(m,'scrap',0,0,2);breachDeploy(m,'drone',0,0);at(m,.5);
  const s=m.u.find(u=>u.k==='scrap'),d=m.u.find(u=>u.k==='drone');
  assert.ok(Math.abs(s.max-B.units.scrap.hp*m.unit*robotLevel(4))<1e-9);assert.ok(Math.abs(d.dps-B.units.drone.dps*m.unit*robotLevel(10))<1e-9);
  assert.deepEqual(breachSurvivors(m),{scrap:3,radio:1,loader:0,drone:1,solder:0,hacker:0,sapper:0,printer:0,pilot:0},'nothing lost yet');
  s.hp=0;at(m,.6);assert.deepEqual(breachSurvivors(m),{scrap:2,radio:1,loader:0,drone:1,solder:0,hacker:0,sapper:0,printer:0,pilot:0},'a broken robot stays broken');
  assert.ok(validBreach(JSON.parse(JSON.stringify(m))));
  // the battle ends once the camp is spent and nobody stands
  const spent=raid(quiet(),troops({scrap:1}));spent.army.fpv=0;breachDeploy(spent,'scrap',0,0);spent.u[0].hp=0;at(spent,1);assert.equal(spent.end,'army');
});

test('M7.2 the radio operator stops two cells away and shoots from there',()=>{
  const m=hush(raid(lab([['rack',6,4],['power',5,4,1],['holo',10,7],['term',12,9]]),troops({radio:1})));breachDeploy(m,'radio',0,4);at(m,8);
  const r=m.u[0],t=m.ms.find(o=>o.id===r.tgt);assert.equal(t.k,'power','the nearest machine first');
  const gap=Math.hypot(Math.max(t.i-r.x,0,r.x-t.i-1),Math.max(t.j-r.y,0,r.y-t.j-1));assert.ok(gap>1&&gap<=2+1e-9,'out of reach of a melee robot: '+gap);
  assert.ok(t.hp<t.max,'and it hits');
});

test('M7.2 colours of levels, stronger racks per level, the EMP grows with its level, cards carry the numbers',()=>{
  assert.deepEqual([1,3,4,6,7,9,10,12].map(robotTier),[0,0,1,1,2,2,3,3]);assert.ok(Math.abs(robotLevel(12)-(1+11*C.army.lvStep))<1e-9);
  assert.ok(Math.abs(rackGrowth(5)-1.6)<1e-9);assert.ok(rackGrowth(25)>growth(25)*2,'a level-25 rack is far tougher than before');
  assert.equal(empSeconds(1),B.emp.s);assert.equal(empSeconds(5),B.emp.s+4*B.emp.sLevel);
  const m=raid(quiet(),troops({scrap:1},{},5));breachEmp(m,1,8);assert.equal(m.ms.find(o=>o.k==='cool').off,empSeconds(5));
  const u=unitStats('radio',7,{lvl:0,prog:0});assert.equal(u.reach,2);assert.equal(u.tier,2);assert.ok(Math.abs(u.hp-55*robotLevel(7))<1e-9);assert.equal(u.build,2*C.army.place);
  const cool=defenceStats({k:'cool',L:1});assert.equal(cool.dmg,B.cool.dmg);assert.equal(cool.range,B.cool.range);assert.equal(cool.air,true);
  assert.equal(defenceStats({k:'rack',L:5}).hp,B.hp.rack*1.6);assert.ok(defenceStats({k:'term'},{lvl:5,prog:0}).pip.dmg>B.pip.dmg);
});
