/** Wave 1 robots (decided by the user 24.10.2026: the solderer, the hacker, the sapper and
 * the printer in raids, in chess, at the factory and in old saves. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createBreach,breachAdvance,breachDeploy,breachSurvivors,validBreach,unitStats,deployable} from '../../src/dollair-lab/breach.js';
import {chessNew,chessBattle,battleStart,battleStep,chessKinds,chessBot,pieceKind,validRun,validBoard} from '../../src/dollair-lab/chess.js';
import {execute,advance,createState,armyStatus,aiLevel,robotOpen,LabError} from '../../src/dollair-lab/domain.js';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';

const B=C.breach,H=C.chess,T0=1e6,WAVE=['solder','hacker','sapper','printer'];
const lab=(objs,dc=2)=>({dc,objs:objs.map(([k,i,j,L=5],n)=>({id:n+1,k,i,j,r:0,...(k==='rack'?{L,w:10,g:[1,1]}:k==='power'||k==='cool'?{L}:{})}))});
const camp=o=>({troops:{camp:{scrap:0,radio:0,loader:0,drone:0,solder:0,hacker:0,sapper:0,printer:0,...o},lv:{},emp:1}});
const raid=(field,o={})=>createBreach({id:'arena-1',offer:'raid-'+'1'.repeat(16),seed:7,now:T0,field,me:{lvl:4,prog:.5},op:{name:'farm',lvl:4,prog:.5},luck:1,raid:{plan:100,revenge:false},...o});
const at=(m,s)=>breachAdvance(m,T0+s*1000);
// the landing cell nearest a machine kind
const near=(m,k)=>{const o=m.ms.find(x=>x.k===k);let best=null,bd=1e9;for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(deployable(m,i,j)){const d=Math.hypot(i-o.i,j-o.j);if(d<bd){bd=d;best=[i,j];}}return best;};
const field=()=>lab([['holo',5,4],['rack',2,2],['rack',10,7],['power',11,2,1],['cool',1,8,1],['term',8,5]]);

test('the catalogue has four more robot kinds, each with raid and chess numbers, an AI level and three colour SKUs',()=>{
  for(const k of WAVE){assert.ok(B.units[k]&&H.units[k]&&H.synergy[k]&&C.army.cost[k]&&C.army.ai[k]>=2,k);
    assert.deepEqual(C.unlocks.filter(u=>u.robot===k).map(u=>u.id),['silver','gold','black'].map(t=>'robot-'+k+'-'+t));}
  assert.deepEqual(Object.keys(B.units).slice(0,4),['scrap','radio','loader','drone'],'old kinds keep their places (chess pieces are kind × colour)');
  assert.equal(unitStats('solder').fly,true);
});

test('raid: the solderer mends the most worn robot in its beam and nothing else',()=>{
  const m=raid(field(),camp({loader:1,solder:1}));breachDeploy(m,'loader',0,0);breachDeploy(m,'solder',0,0);at(m,.3);
  const doz=m.u.find(u=>u.k==='loader'),sol=m.u.find(u=>u.k==='solder');doz.hp=doz.max/2;const was=doz.hp,hp=m.ms.map(o=>o.hp);
  at(m,1.3);assert.ok(doz.hp>was,'mended');assert.ok(doz.hp-was<=sol.heal*1.05+1e-9,'at most heal a second');assert.equal(sol.mend.to,doz.id);
  assert.ok(m.ms.every((o,i)=>o.hp>=hp[i]-doz.dps*1.1-1e-9),'the solderer breaks nothing');
});

test('raid: the hacker switches its defence off for hackS seconds, then waits hackEvery',()=>{
  const m=raid(field(),camp({hacker:1}));breachDeploy(m,'hacker',...near(m,'power'));let off=null;
  for(let s=.5;s<30&&off===null;s+=.05){at(m,s);const d=m.ms.find(o=>o.k==='power'&&o.off>m.t);if(d)off={t:m.t,until:d.off};}
  assert.ok(off,'switched off');const h=m.u.find(u=>u.k==='hacker'),hackT=h.hk-B.units.hacker.hackEvery;
  assert.ok(Math.abs(off.until-hackT-B.units.hacker.hackS)<1e-6,'off for hackS');assert.ok(hackT<=off.t+1e-9);
});

test('raid: the sapper blows up at a defence, hits the machines around and is gone',()=>{
  const m=raid(field(),camp({sapper:1}));breachDeploy(m,'sapper',...near(m,'power'));const tesla=m.ms.find(o=>o.k==='power'),max=tesla.hp;
  for(let s=.5;s<20&&!(m.booms||[]).length;s+=.1)at(m,s);
  assert.equal(m.booms.length,1);assert.ok(tesla.hp<max-B.units.sapper.blast*.9||tesla.down!==null);assert.equal(m.u.length,0);assert.equal(m.lost.sapper,1);
  assert.equal(breachSurvivors(m).sapper,0);assert.ok(validBreach(JSON.parse(JSON.stringify(m))));
});

test('raid: the printer prints free mini-bots, at most printMax standing, never brought back to the camp',()=>{
  const m=raid(field(),camp({printer:1}));m.ms.find(o=>o.k==='holo').dmg=0;breachDeploy(m,'printer',0,0);
  for(let s=.5;s<40;s+=.5){at(m,s);assert.ok(m.u.filter(u=>u.by).length<=B.units.printer.printMax);}
  const printed=m.u.filter(u=>u.by);assert.ok(printed.length>=1,'printed');const p=m.u.find(u=>u.k==='printer');
  assert.ok(Math.abs(printed[0].max-B.units.scrap.hp*p.max/B.units.printer.hp*B.units.printer.printF)<1e-6,'printF of its strength');
  assert.equal(breachSurvivors(m).scrap,0,'printed bots do not join the camp');assert.ok(validBreach(JSON.parse(JSON.stringify(m))));
});

test('chess: a run gets a season set — the four first kinds and two others — and its shop and bots stay in it',()=>{
  const seen=new Set();for(let n=1;n<40;n++){const r=chessNew('r'+n,n*977,0),k=chessKinds(r);assert.equal(k.length,6);assert.deepEqual(k.slice(0,4),['scrap','radio','loader','drone']);
    assert.ok(r.shop.every(p=>p<0||k.includes(pieceKind(p))));assert.ok(validRun(r));k.slice(4).forEach(x=>seen.add(x));
    assert.ok(chessBot(9,n,k).every(u=>k.includes(pieceKind(u.p))));}
  assert.deepEqual([...seen].sort(),[...WAVE,'pilot'].sort(),'every new kind shows up');
  const old=chessNew('old',5,0);delete old.kinds;assert.ok(validRun(old));assert.deepEqual(chessKinds(old),['scrap','radio','loader','drone'],'a run saved before the set keeps the old shop');
  assert.ok(!validRun({...chessNew('bad',5,0),kinds:['scrap','tank']}));
});

test('chess: the solderer mends, the hacker stuns, the sapper blows up, the printer prints',()=>{
  const P=k=>Object.keys(H.units).indexOf(k)*4+1,b=(...u)=>u.map(([k,x,y])=>({p:P(k),s:1,x,y}));
  for(const k of WAVE)assert.ok(validBoard(b([k,3,0])));
  const fight=(me,op)=>{const f=battleStart(me,op);while(!f.done)battleStep(f);return f;};
  const mine=f=>f.u.filter(u=>u.team===0&&u.k==='loader').reduce((n,u)=>n+Math.max(0,u.hp),0);
  assert.ok(mine(fight(b(['loader',3,3],['solder',3,0]),b(['loader',3,3])))>mine(fight(b(['loader',3,3]),b(['loader',3,3]))),'a mended bulldozer keeps more strength');
  const h=fight(b(['hacker',3,3]),b(['loader',3,3]));assert.ok(h.u.some(u=>u.team===1&&u.stun>0),'stunned');
  const sp=fight(b(['sapper',3,3]),b(['loader',3,3],['loader',4,3]));const sap=sp.u.find(u=>u.k==='sapper');assert.ok(sap.hp<=0&&sap.boom!==undefined,'blew up when broken');
  const pr=fight(b(['printer',3,0]),b(['radio',3,0]));assert.ok(pr.u.some(u=>u.by!==undefined&&u.k==='scrap'),'printed a mini-bot');
});

test('chess: printed bots fight but cannot multiply player damage, on a win or a loss',()=>{
  // Four distinct colours enable the full printer synergy; three stars still belong only to bought pieces.
  const printers=[0,1,2,3].map((colour,i)=>({p:28+colour,s:3,x:i*2,y:0})),foe=[{p:4,s:3,x:3,y:0}];
  const f=battleStart(printers,foe);while(!f.done)battleStep(f);
  assert.ok(f.win);assert.ok(f.u.some(u=>u.team===0&&u.by!==undefined&&u.hp>0),'summons survive and fight');
  const win=chessBattle(printers,foe),loss=chessBattle(foe,printers);
  assert.equal(win.odmg,H.dmg.base+12,'only the four bought three-star printers add damage');
  assert.equal(loss.dmg,win.odmg,'the same cap applies when the printers are the opponent');
  assert.ok(loss.left>4,'summons still survive on the battlefield');
});

test('chess: timeout damage excludes a full surviving printer swarm',()=>{
  const printers=[0,1,2,3].map((colour,i)=>({p:28+colour,s:3,x:i*2,y:0}));
  const me=[...printers,{p:8,s:3,x:1,y:3},{p:8,s:3,x:5,y:3}],op=[0,1,2,3].map(i=>({p:19,s:3,x:i*2,y:0}));
  const f=battleStart(me,op);while(!f.done)battleStep(f);
  assert.ok(f.win&&f.timeout);assert.ok(f.u.filter(u=>u.team===0&&u.by!==undefined&&u.hp>0).length>10);
  assert.equal(chessBattle(me,op).odmg,H.dmg.base+18,'six bought three-star figures, never their swarm');
});

test('chess: planes never add player damage, including live planes when the fight ends',()=>{
  const board=[{p:32,s:1,x:3,y:0}],res=chessBattle(board,board);
  assert.ok(res.timeout&&!res.win);assert.equal(res.left,1,'the loaded first plane and its next launch resolve before the clock');
  assert.equal(res.dmg,H.dmg.base+1,'only the purchased operator adds a star');
  const pilots=[0,2,4,6].map(x=>({p:35,s:3,x,y:0})),foe=[{p:0,s:1,x:0,y:0}],f=battleStart(pilots,foe);
  while(!f.done)battleStep(f);
  assert.ok(f.win&&f.u.some(u=>u.fpv&&u.hp>0),'planes are still in flight at victory');
  assert.equal(chessBattle(pilots,foe).odmg,H.dmg.base+12,'only purchased three-star operators count');
  assert.equal(chessBattle(foe,pilots).dmg,H.dmg.base+12,'the same cap on a loss');
});

test('factory: a new kind opens at its AI level; old saves get the new kinds empty and still validate',()=>{
  let s=execute(createState(T0),{type:'demo.unlockArena',payload:{}},{now:T0,active:true}).state;const L=aiLevel(s);
  for(const k of WAVE){assert.equal(robotOpen(s,k),L>=C.army.ai[k]);assert.equal(armyStatus(s).open[k],L>=C.army.ai[k]);
    const r=()=>execute(s,{type:'army.train',payload:{unit:k}},{now:T0,active:true});if(L>=C.army.ai[k])r();else assert.throws(r,e=>e instanceof LabError&&e.code==='ROBOT_LOCKED');}
  const old=structuredClone(s);for(const k of WAVE){delete old.army.camp[k];delete old.army.lv[k];delete old.army.tier[k];}
  const back=advance(old,{now:old.lastAt}).state;for(const k of WAVE)assert.deepEqual([back.army.camp[k],back.army.lv[k],back.army.tier[k]],[0,1,0]);
});
