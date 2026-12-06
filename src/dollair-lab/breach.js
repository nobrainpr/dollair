/** M7.1 "Data Centre Breach" (decided by the user 21.10.2026: a raid in the style of Clash of Clans
 * on the defender's real lab. The machines are the defence (racks hold the loot, cooling is a cryo cannon, power a
 * tesla, the AI core the town hall, the shift terminal keeps Pip guarding), the raider's robots are the army.
 * Pure and deterministic: the server runs fixed ticks from the raid start and applies commands at its current tick;
 * the browser runs the same code to draw between snapshots. Numbers: catalogue.breach. */
import {catalogue as C} from './catalog.js';

const B=C.breach,KINDS=['rack','power','cool','holo','term','wall','mast','soc'],DEFENCE=['cool','power','term','mast','soc','holo'];
export const validSpells=slots=>Array.isArray(slots)&&slots.length===B.spells.slots&&slots.every(k=>k==='emp'||k==='fpv');
/* Lab defence (decided by the user 24.10.2026 numbers catalogue.defence): wall — a containment
 * panel that blocks the floor and never counts for the percent; a honeypot — a trap hidden on a free cell (field.traps):
 * the first ground robot within trig sets it off, dmg to ground robots within r, the survivors stand still stun s; mast —
 * hits flying robots only, defences within aura are hacked for hackCut of the time; soc — one target, dps grows to ×ramp
 * over rampS s on the same target. Their strength and damage grow as a robot's: aiBoost of the defender × the kind's level. */
const DF=C.defence,isNew=k=>k==='wall'||k==='mast'||k==='soc';
/** A defence kind's level multiplier (catalogue.defence.lvStep a level), as robotLevel for robots. */
export const defenceLevel=L=>1+DF.lvStep*(Math.max(1,L)-1);
const finite=(v,min=0,max=Number.MAX_VALUE)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const integer=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export class BreachError extends Error{constructor(code){super(code);this.code=code;}}
const check=(ok,code)=>{if(!ok)throw new BreachError(code);};
/** The AI multiplier at a level and progress inside it, as the lab's own (domain aiMultiplier). */
export const aiPower=(L,prog)=>L>=9?C.ai[9].m:C.ai[L].m*Math.pow(C.ai[L+1].m/C.ai[L].m,Math.max(0,Math.min(1,prog)));
/** Strength grows slowly with a level (logarithm), so paid steps never make a lab untouchable. */
export const growth=x=>1+B.grow*Math.log(Math.max(1,x));
/** What the AI level gives every fighter, in raids and in chess: strength from aiPower, never above B.aiMax (×2, decided by the user 23.10.2026). */
export const aiBoost=(L,prog)=>Math.min(B.aiMax,growth(aiPower(L,prog)));
/** M7.2: a rack is the safe with the loot, every level adds B.rackGrow of its strength (user: "more upgrades, more toughness"). */
export const rackGrowth=L=>1+B.rackGrow*(Math.max(1,L)-1);
export const army=lvl=>B.army+B.armyLevel*lvl;
const A=C.army;
/** A robot level's multiplier of strength and damage (catalogue.army.lvStep a level). */
export const robotLevel=L=>1+A.lvStep*(Math.max(1,L)-1);
/** The colour of a robot level: 0 rusty, 1 silver, 2 gold, 3 black. */
export const robotTier=L=>Math.min(A.tiers.length-1,Math.floor((Math.max(1,L)-1)/A.tierEvery));
export const empSeconds=L=>B.emp.s+B.emp.sLevel*(Math.max(1,L)-1);
const reachOf=k=>B.units[k]?.reach??B.reach;
/** What a robot card shows: strength, damage per second, speed, reach in cells, army places and factory seconds. */
export function unitStats(k,L=1,ai={lvl:0,prog:0}){const u=B.units[k],f=aiBoost(ai.lvl,ai.prog)*robotLevel(L);
  return{k,L,tier:robotTier(L),n:u.n,hp:u.hp*f,dps:u.dps*f,speed:u.speed,reach:reachOf(k),fly:!!u.fly,goal:u.goal,build:u.n*A.place};}
/** What a machine card shows as a defence: strength, and for a defence its hit, interval and radius. The AI core,
 * the terminal and Pip grow with the defender's AI, machines with their own level. */
export function defenceStats(o,ai={lvl:0,prog:0}){const defence=aiBoost(ai.lvl,ai.prog);
  if(o.k==='honey'){const f=defence*defenceLevel(o.L),H=DF.honey;return{k:o.k,hp:0,dmg:H.dmg*f,range:H.r,stun:H.stun,trap:true};}
  if(isNew(o.k)){const f=defence*defenceLevel(o.L),S=DF[o.k],out={k:o.k,hp:S.hp*f};
    if(o.k==='mast')Object.assign(out,{dmg:S.dmg*f,every:S.every,range:S.range,dps:S.dmg*f/S.every,air:true,ground:false,aura:S.aura,hackCut:S.hackCut});
    if(o.k==='soc')Object.assign(out,{dps:S.dps*f,dpsMax:S.dps*f*S.ramp,rampS:S.rampS,range:S.range,air:true});
    return out;}
  const f=o.k==='rack'?rackGrowth(o.L):o.L?growth(o.L):defence,out={k:o.k,hp:B.hp[o.k]*f};
  if(o.k==='cool'||o.k==='power'){const S=B[o.k];Object.assign(out,{dmg:S.dmg*f,every:S.every,range:S.range,dps:S.dmg*f/S.every,...(o.k==='cool'?{slow:S.slow,slowS:S.slowS,air:true}:{chain:S.chain,air:false})});}
  if(o.k==='holo')Object.assign(out,{dmg:B.holo.dmg*f,every:B.holo.every,range:B.holo.range,minRange:B.holo.minRange,splash:B.holo.splash,air:true,global:true});
  if(o.k==='term')Object.assign(out,{pip:{dmg:B.pip.dmg*defence,every:B.pip.every,leash:B.pip.leash,dps:B.pip.dmg*defence/B.pip.every}});
  return out;}
const size=k=>k==='holo'?[2,2]:[1,1];
const rectD=(m,x,y)=>Math.hypot(Math.max(m.i-x,0,x-(m.i+m.w)),Math.max(m.j-y,0,y-(m.j+m.h)));
const centre=m=>[m.i+m.w/2,m.j+m.h/2];
const alive=m=>m.down===null;
export const doorCells=dc=>{const W=C.grid[dc][0];return Array.from({length:dc===2?2:1},(_,n)=>[W-1-n,0]);};

/** A lab layout the raid is played on: {dc, objs:[{id,k,i,j,r,L,w,g}], traps:[{i,j,L}]}. Checks the shape a server or a bot template gives. */
export function validField(f){
  if(!(f&&integer(f.dc,0,C.grid.length-1)&&(f.f===undefined||finite(f.f,.1,10))&&Array.isArray(f.objs)&&f.objs.length>=1&&f.objs.length<=120))return false;
  if(f.traps!==undefined&&!(Array.isArray(f.traps)&&f.traps.length<=8&&f.traps.every(t=>t&&integer(t.i,0,C.grid[f.dc][0]-1)&&integer(t.j,0,C.grid[f.dc][1]-1)&&integer(t.L,1,DF.lvMax))))return false;
  const [W,D]=C.grid[f.dc],cells=new Set(),ids=new Set();
  for(const o of f.objs){
    if(!(o&&integer(o.id,1)&&!ids.has(o.id)&&KINDS.includes(o.k)&&integer(o.i)&&integer(o.j)&&integer(o.r??0,0,3)))return false;ids.add(o.id);
    if(['rack','power','cool','wall','mast','soc'].includes(o.k)&&!integer(o.L,1,100))return false;
    if(o.k==='rack'&&!(finite(o.w)&&Array.isArray(o.g)&&o.g.length<=8&&o.g.every(t=>integer(t,0,5))))return false;
    const [w,h]=size(o.k);if(o.i+w>W||o.j+h>D)return false;
    for(let a=0;a<w;a++)for(let b=0;b<h;b++){const c=(o.i+a)+','+(o.j+b);if(cells.has(c))return false;cells.add(c);}
  }
  return f.objs.filter(o=>o.k==='holo').length<=1&&f.objs.filter(o=>o.k==='term').length<=1;
}

/** A bot farm's lab (catalogue.breach.bots): 25.10.2026 (asked by the user) a simple layout drawn at random from the raid
 * seed — the core near the middle, the racks, terminal and machines on random free cells — with machines at the raider's
 * own power/cooling level times the bot's level factor and the defence of catalogue.defence.bots the raider's AI level
 * opens (defended=false: without it, for the simulator). A bot lab never grows, the raider's army does: its strength f
 * keeps pace with the army (1 at AI level B.botLevel). */
export function botField(index,raider,me={lvl:B.botLevel},defended=true,seed=1){
  const b=B.bots[index],own=raider.objs.filter(o=>o.k==='power'||o.k==='cool'),base=own.length?own.reduce((n,o)=>n+o.L,0)/own.length:1;
  const L=k=>Math.max(1,Math.min(k==='rack'?25:50,Math.round(base*b.lv))),tier=Math.min(raider.dc,5),[W,D]=C.grid[b.dc];
  let r=(seed^0x5bd1e995)>>>0;const rnd=n=>{r=(r+0x6d2b79f5)>>>0;let t=Math.imul(r^(r>>>15),1|r);t=(t+Math.imul(t^(t>>>7),61|t))^t;return Math.floor(((t^(t>>>14))>>>0)/4294967296*n);};
  const occ=new Set(doorCells(b.dc).map(([i,j])=>i+','+j)),objs=[];
  const put=(k,i,j)=>{const s=k==='holo'?2:1;for(let a=0;a<s;a++)for(let c=0;c<s;c++)occ.add((i+a)+','+(j+c));
    objs.push({id:objs.length+1,k,i,j,r:0,...(k==='rack'?{L:L(k),w:1,g:[tier,tier,Math.max(0,tier-1)]}:k==='power'||k==='cool'?{L:L(k)}:{})});};
  put('holo',Math.floor(W/2)-2+rnd(3),Math.floor(D/2)-2+rnd(3));
  for(const k of ['term',...Array(b.n[0]).fill('rack'),...Array(b.n[1]).fill('power'),...Array(b.n[2]).fill('cool')]){
    const free=[];for(let j=1;j<D-1;j++)for(let i=1;i<W-1;i++)if(!occ.has(i+','+j))free.push([i,j]);put(k,...free[rnd(free.length)]);}
  const field={dc:b.dc,f:army(me.lvl)/army(B.botLevel),objs};
  return defended?fortify(field,me.lvl,1,DF.bots[index]??[]):field;
}
const mid=o=>[o.i+(o.k==='holo'?1:.5),o.j+(o.k==='holo'?1:.5)];
/** Puts the defence a lab's AI level opens on its free cells as a sensible defender would (the bot farms, the balance
 * simulator): the SOC and the masts by the racks and the core, honeypots on the racks' outer side, panels round the
 * racks and the core from the outside in. only: the kinds to put (all when null). */
export function fortify(field,ai,L=1,only=null){
  const [W,D]=C.grid[field.dc],occ=new Set(),objs=field.objs.map(o=>({...o})),traps=[...(field.traps??[])],dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const mark=o=>{const s=o.k==='holo'?2:1;for(let a=0;a<s;a++)for(let b=0;b<s;b++)occ.add((o.i+a)+','+(o.j+b));};objs.forEach(mark);
  const doors=new Set(doorCells(field.dc).map(([i,j])=>i+','+j));
  const free=()=>{const out=[];for(let j=0;j<D;j++)for(let i=0;i<W;i++)if(!occ.has(i+','+j)&&!doors.has(i+','+j)&&!outer(W,D,i,j)&&!traps.some(t=>t.i===i&&t.j===j))out.push([i,j]);return out;};
  const core=objs.filter(o=>o.k==='rack'||o.k==='holo'),heart=core.length?[core.reduce((n,o)=>n+mid(o)[0],0)/core.length,core.reduce((n,o)=>n+mid(o)[1],0)/core.length]:[W/2,D/2];
  const edge=([i,j])=>Math.min(i,j,W-1-i,D-1-j),byHeart=(a,b)=>dist([a[0]+.5,a[1]+.5],heart)-dist([b[0]+.5,b[1]+.5],heart);
  let id=Math.max(...objs.map(o=>o.id))+1;const put=(k,c)=>{const o={id:id++,k,i:c[0],j:c[1],r:0,L};objs.push(o);mark(o);};
  const n=k=>ai>=DF.ai[k]&&(!only||only.includes(k))?DF.count[k][field.dc]:0;
  for(let q=0;q<n('soc');q++){const c=free().sort(byHeart)[q*3];if(c)put('soc',c);}
  for(let q=0;q<n('mast');q++){const c=free().filter(c=>objs.every(o=>o.k!=='mast'||dist(c,[o.i,o.j])>=3)).sort(byHeart)[1];if(c)put('mast',c);}
  const near=(c,list)=>Math.min(...list.map(o=>Math.max(Math.abs(c[0]-o.i)-(o.k==='holo'&&c[0]>o.i?1:0),Math.abs(c[1]-o.j)-(o.k==='holo'&&c[1]>o.j?1:0))));
  const racks=objs.filter(o=>o.k==='rack');
  for(let q=0;q<n('honey');q++){const c=free().filter(c=>near(c,racks)===1&&!traps.some(t=>dist(c,[t.i,t.j])<2.5)).sort((a,b)=>edge(a)-edge(b))[0];if(c)traps.push({i:c[0],j:c[1],L});}
  free().filter(c=>near(c,core)===1).sort((a,b)=>edge(a)-edge(b)||dist(b,heart)-dist(a,heart)).slice(0,n('wall')).forEach(c=>put('wall',c));
  return{...field,objs,...(traps.length?{traps}:{})};
}

/** A new raid: scouting first; the attempt is spent by the first robot or EMP (or it is void).
 * M7.2: `troops` is the camp the raider brings ({camp:{kind:n}, lv:{kind:level}, emp:level}); without it the army is
 * the M7.1 free full one, counted in places. */
export function createBreach({id,offer,seed,now,field,me,op,luck,raid,troops}){
  check(validField(field),'RAID_UNAVAILABLE');
  const [W,D]=C.grid[field.dc],F=field.f??1,defence=aiBoost(op.lvl,op.prog),units=aiBoost(me.lvl,me.prog);
  const ms=field.objs.map(o=>{const [w,h]=size(o.k),f=(isNew(o.k)?defence*defenceLevel(o.L):o.k==='rack'?rackGrowth(o.L):o.L?growth(o.L):defence)*F,max=(B.hp[o.k]??DF[o.k].hp)*f;
    const m={id:o.id,k:o.k,i:o.i,j:o.j,w,h,r:o.r??0,L:o.L??0,hp:max,max,down:null};
    if(o.k==='rack'){m.wt=o.w;m.g=[...o.g];}
    if(o.k==='cool'||o.k==='power'){m.dmg=B[o.k].dmg*f*luck;m.cd=0;m.off=0;m.shot=null;}
    if(o.k==='holo'){m.dmg=B.holo.dmg*f*luck;m.cd=0;m.off=0;m.shot=null;}
    if(o.k==='mast'){m.dmg=DF.mast.dmg*f*luck;m.cd=0;m.off=0;m.shot=null;}
    if(o.k==='soc'){m.dmg=DF.soc.dps*f*luck;m.cd=0;m.off=0;m.shot=null;m.on=-1;m.since=0;}
    if(o.k==='wall')m.wall=true;
    return m;});
  // honeypots: hidden traps, not machines; fired is when one went off
  const traps=(field.traps??[]).map(t=>({i:t.i,j:t.j,L:t.L,dmg:DF.honey.dmg*defence*defenceLevel(t.L)*F*luck,fired:null}));
  const term=ms.find(m=>m.k==='term');let pip=null;
  if(term){const home=[[0,1],[1,0],[0,-1],[-1,0],[1,1],[-1,1],[1,-1],[-1,-1]].map(([a,b])=>[term.i+a,term.j+b]).find(([i,j])=>i>=0&&j>=0&&i<W&&j<D&&!ms.some(m=>i>=m.i&&i<m.i+m.w&&j>=m.j&&j<m.j+m.h));
    if(home)pip={x:home[0]+.5,y:home[1]+.5,hx:home[0]+.5,hy:home[1]+.5,dmg:B.pip.dmg*defence*F*luck,cd:0,off:0,tgt:-1,path:[],re:0,hit:null,gone:false};}
  const slots=troops?.spells??B.spells.default;check(validSpells(slots),'INVALID_ARGUMENT');
  const charges={emp:slots.filter(k=>k==='emp').length,fpv:slots.filter(k=>k==='fpv').length,slots:[...slots]};
  let force={max:army(me.lvl),left:army(me.lvl),...charges},lvm=null;
  if(troops){const camp=Object.fromEntries(Object.keys(B.units).map(k=>[k,troops.camp?.[k]??0])),places=Object.entries(camp).reduce((n,[k,c])=>n+c*B.units[k].n,0);
    check(Object.values(camp).every(c=>integer(c,0,200)),'RAID_UNAVAILABLE');
    force={max:places,left:places,...charges,camp,empS:empSeconds(troops.emp??1)};lvm=Object.fromEntries(Object.keys(B.units).map(k=>[k,robotLevel(troops.lv?.[k]??1)]));}
  return{id,mode:'breach',offer,seed,stake:0,startAt:now,k:0,t:0,phase:'scout',b0:null,used:false,started:false,done:false,settled:false,end:null,
    op:{...op},raid:{...raid,loot:null},luck,dc:field.dc,W,D,unit:units,...(lvm?{lvm,lv:{...troops.lv}}:{}),ms,pip,traps,
    army:force,u:[],q:[],nid:1,emps:[],fpvs:[],lost:Object.fromEntries(Object.keys(B.units).map(k=>[k,0])),log:[],res:null};
}

/** Floor cells a robot may land on: the doorway, or any cell of the outer row no standing machine covers. Machines are
 * never placed on the outer row (domain edgeCell, 26.10.2026), so a lab can no longer be walled off from landing. */
export function deployable(m,i,j){
  if(!(integer(i)&&integer(j)&&i<m.W&&j<m.D))return false;
  if(doorCells(m.dc).some(([a,b])=>a===i&&b===j))return true;
  if(!(i===0||j===0||i===m.W-1||j===m.D-1))return false;
  return m.ms.every(x=>!alive(x)||i<x.i||i>=x.i+x.w||j<x.j||j>=x.j+x.h);
}
const outer=(W,D,i,j)=>i===0||j===0||i===W-1||j===D-1;
const begin=m=>{if(m.phase==='scout'){m.phase='battle';m.b0=m.t;m.started=true;}m.used=true;};
/** raid.deploy: n robots of one kind on one cell (a held tap streams them B.stream s apart). */
export function breachDeploy(m,kind,i,j,n=1){
  check(m.mode==='breach'&&!m.done,'RAID_NOT_ACTIVE');const u=Object.hasOwn(B.units,kind)?B.units[kind]:null;check(u&&integer(n,1,B.streamMax),'INVALID_ARGUMENT');
  check(deployable(m,i,j),'RAID_CELL');check(m.army.left>=u.n*n&&(!m.army.camp||m.army.camp[kind]>=n),'RAID_ARMY_EMPTY');
  begin(m);m.army.left-=u.n*n;if(m.army.camp)m.army.camp[kind]-=n;for(let q=0;q<n;q++)m.q.push({k:kind,i,j,at:m.t+q*B.stream});spawn(m);m.log.push([m.k,'d',kind,i,j,n]);
  return{left:m.army.left};
}
/** raid.emp: silences every defence (and Pip) within B.emp.r cells for B.emp.s seconds. */
export function breachEmp(m,i,j){
  check(m.mode==='breach'&&!m.done,'RAID_NOT_ACTIVE');check(integer(i)&&integer(j)&&i<m.W&&j<m.D,'RAID_CELL');check(m.army.emp>0,'RAID_EMP_USED');
  begin(m);m.army.emp--;const x=i+.5,y=j+.5,s=m.army.empS??B.emp.s;
  for(const d of m.ms)if(d.dmg!==undefined&&alive(d)){const [cx,cy]=centre(d);if(Math.hypot(cx-x,cy-y)<=B.emp.r)d.off=m.t+s;}
  if(m.pip&&!m.pip.gone&&Math.hypot(m.pip.x-x,m.pip.y-y)<=B.emp.r)m.pip.off=m.t+s;
  m.emps.push({t:m.t,x,y});m.log.push([m.k,'e',i,j]);return{emp:m.army.emp};
}
/** An uninterceptable spell plane, separate from targetable robots. A bad target never consumes a slot. */
export function breachFpv(m,i,j){
  check(m.mode==='breach'&&!m.done,'RAID_NOT_ACTIVE');check(integer(i)&&integer(j)&&i<m.W&&j<m.D,'RAID_CELL');check(m.army.fpv>0,'RAID_FPV_USED');
  const target=m.ms.find(o=>alive(o)&&i>=o.i&&i<o.i+o.w&&j>=o.j&&j<o.j+o.h);check(target,'RAID_FPV_TARGET');
  const [x,y]=centre(target),edges=[[.5,y],[m.W-.5,y],[x,.5],[x,m.D-.5]],edge=nearest(edges,x,y,(p,a,b)=>Math.hypot(p[0]-a,p[1]-b));
  begin(m);m.army.fpv--;m.fpvs??=[];m.fpvs.push({id:m.nid++,x:edge[0],y:edge[1],tgt:target.id,dmg:B.fpv.dmg*m.unit});
  m.log.push([m.k,'f',i,j]);return{fpv:m.army.fpv};
}
/** raid.surrender: in scouting the raid is called off for free, in battle it ends as it stands. */
export function breachSurrender(m){check(m.mode==='breach'&&!m.done,'RAID_NOT_ACTIVE');m.log.push([m.k,'s']);finish(m,'surrender');return{used:m.used};}

function spawn(m){
  m.q=m.q.filter(e=>{if(e.at>m.t+1e-9)return true;const s=B.units[e.k],f=m.unit*(m.lvm?.[e.k]??1),hp=s.hp*f;
    // printed mini-bots come from the printer's own strength (e.f) and are free: they never return to the camp
    const g=e.f??f,h=s.hp*g;
    m.u.push({id:m.nid++,k:e.k,x:e.x??e.i+.5,y:e.y??e.j+.5,hp:h,max:h,dps:s.dps*g,heal:(s.heal??0)*g,blast:(s.blast??0)*g,fly:!!s.fly,tgt:-1,path:[],slow:0,
      ...(e.by?{by:e.by}:{}),...(s.print?{pt:m.t+s.print}:{}),...(s.launch?{pt:m.t+s.launch}:{}),...(s.hackS?{hk:0}:{})});return false;});
}
/** Cheapest walk over the floor to any cell within reach of `rect`. Machines in the way cost B.wall each when `through`
 * (the robot breaks the first one); otherwise they block. Returns cells to walk, or null. A robot with a longer reach
 * (the radio operator) only stops on a free cell: it shoots over the machines between. */
function route(m,x,y,rect,through,reach=B.reach){
  const W=m.W,D=m.D,occ=new Int32Array(W*D).fill(-1);
  for(const o of m.ms)if(alive(o))for(let a=0;a<o.w;a++)for(let b=0;b<o.h;b++)occ[(o.j+b)*W+o.i+a]=o.id;
  const start=Math.min(D-1,Math.max(0,Math.floor(y)))*W+Math.min(W-1,Math.max(0,Math.floor(x)));
  // a walled-in target is reached through a machine next to it: the path then ends in that machine
  const goal=c=>{const x=c%W+.5,y=Math.floor(c/W)+.5;return(occ[c]<0||through&&reach<=B.reach+1e-9&&rectD(rect,x,y)>1e-9)&&rectD(rect,x,y)<=reach+1e-9;};
  const dist=new Float64Array(W*D).fill(Infinity),prev=new Int32Array(W*D).fill(-1),heap=[[0,start]];dist[start]=0;
  const push=e=>{heap.push(e);let k=heap.length-1;while(k>0){const p=(k-1)>>1;if(heap[p][0]<e[0]||heap[p][0]===e[0]&&heap[p][1]<=e[1])break;heap[k]=heap[p];heap[k=p]=e;}};
  const pop=()=>{const top=heap[0],last=heap.pop();if(heap.length){let k=0;heap[0]=last;for(;;){const a=2*k+1,b=a+1;let s=k;
    for(const c of [a,b])if(c<heap.length&&(heap[c][0]<heap[s][0]||heap[c][0]===heap[s][0]&&heap[c][1]<heap[s][1]))s=c;if(s===k)break;[heap[k],heap[s]]=[heap[s],heap[k]];k=s;}}return top;};
  while(heap.length){const [d,c]=pop();if(d>dist[c])continue;
    if(goal(c)){const out=[];for(let k=c;k!==start;k=prev[k])out.push([k%W,Math.floor(k/W)]);return out.reverse();}
    const ci=c%W,cj=Math.floor(c/W);
    for(const [a,b] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){const i=ci+a,j=cj+b;if(i<0||j<0||i>=W||j>=D)continue;const n=j*W+i;
      if(occ[n]>=0&&(!through||a&&b||rectD(rect,i+.5,j+.5)<1e-9))continue;
      if(a&&b&&(occ[cj*W+i]>=0||occ[j*W+ci]>=0))continue;
      const nd=d+(a&&b?Math.SQRT2:1)+(occ[n]>=0?B.wall:0);if(nd<dist[n]-1e-12){dist[n]=nd;prev[n]=c;push([nd,n]);}}
  }
  return null;
}
const nearest=(list,x,y,dist)=>{let best=null,bd=Infinity;for(const o of list){const d=dist(o,x,y);if(d<bd-1e-12){bd=d;best=o;}}return best;};
function aim(m,u){
  const up=m.ms.filter(o=>alive(o)&&!o.wall),goal=B.units[u.k].goal;
  const pool=goal==='rack'?up.filter(o=>o.k==='rack'):goal==='defence'?up.filter(o=>DEFENCE.includes(o.k)):up;
  // panels are never a goal: a robot breaks one only when it stands in the way
  const t=nearest(pool.length?pool:up.length?up:m.ms.filter(alive),u.x,u.y,rectD);u.tgt=t?t.id:-1;u.path=[];if(!t||u.fly)return;
  const p=route(m,u.x,u.y,t,true,reachOf(u.k));if(!p)return;p.unshift(here(u));
  // a machine in the way is broken first; the robot looks for the nearest target again afterwards
  const block=p.findIndex(([i,j])=>m.ms.some(o=>alive(o)&&o.id!==t.id&&i>=o.i&&i<o.i+o.w&&j>=o.j&&j<o.j+o.h));
  if(block>=0){const [i,j]=p[block];u.tgt=m.ms.find(o=>alive(o)&&i>=o.i&&i<o.i+o.w&&j>=o.j&&j<o.j+o.h).id;u.path=p.slice(0,block);}else u.path=p;
}
// a route starts from the centre of the cell the walker stands in
const here=o=>[Math.floor(o.x),Math.floor(o.y)];
// moves toward (tx,ty) by `step`; true when it got there
const walk=(o,tx,ty,step)=>{const dx=tx-o.x,dy=ty-o.y,d=Math.hypot(dx,dy);if(d<=step){o.x=tx;o.y=ty;return true;}o.x+=dx/d*step;o.y+=dy/d*step;return false;};
function hack(m,o){o.hp=0;o.down=m.t;if(o.k==='term'&&m.pip)m.pip.gone=true;}
const impact=(m,p,t,dmg)=>{t.hp-=dmg;if(t.hp<=1e-9)hack(m,t);(m.booms??=[]).push({t:m.t,x:p.x,y:p.y,fpv:true});};
function planeStep(m,p,speed,dmg,dt){
  let t=m.ms.find(o=>o.id===p.tgt&&alive(o));if(!t&&p.fpv){t=nearest(m.ms.filter(o=>alive(o)&&!o.wall),p.x,p.y,rectD);p.tgt=t?.id??-1;}
  if(!t)return true;if(walk(p,...centre(t),speed*dt)){impact(m,p,t,dmg);return true;}return false;
}

function step(m){
  const dt=B.tick;m.k++;m.t=m.k*dt;
  if(m.phase==='scout'&&m.t>=B.scout-1e-9){m.phase='battle';m.b0=B.scout;m.started=true;}
  spawn(m);
  if(m.fpvs)m.fpvs=m.fpvs.filter(p=>!planeStep(m,p,B.fpv.speed,p.dmg,dt));
  for(const u of m.u){
    // a robot caught by a honeypot stands still until u.stun
    if(u.hp<=1e-9||u.stun>m.t)continue;
    const S=B.units[u.k];
    if(u.fpv){if(planeStep(m,u,B.units.pilot.droneSpeed*(u.slow>m.t?1-B.cool.slow:1),u.blast,dt))u.hp=0;continue;}
    if(S.launch){if(m.t>=u.pt-1e-9){u.pt=m.t+S.launch;
      const target=nearest(m.ms.filter(o=>alive(o)&&!o.wall),u.x,u.y,rectD),f=u.max/S.hp;
      if(target&&m.u.length+m.q.length<200){const hp=S.droneHp*f;
        m.u.push({id:m.nid++,k:'drone',x:u.x,y:u.y,hp,max:hp,dps:0,heal:0,blast:S.droneDmg*f,fly:true,fpv:true,by:u.id,tgt:target.id,path:[],slow:0});}}
      continue;}
    // the solderer flies to the most worn ally within its beam, or after the nearest ally, and mends it
    if(u.k==='solder'){const mates=m.u.filter(o=>o!==u&&o.hp>1e-9&&o.k!=='solder'),near=(o)=>Math.hypot(o.x-u.x,o.y-u.y);
      const sore=mates.filter(o=>o.hp<o.max-1e-9).sort((a,b)=>a.hp/a.max-b.hp/b.max||near(a)-near(b)),inBeam=sore.find(o=>near(o)<=S.reach+1e-9);
      if(inBeam){inBeam.hp=Math.min(inBeam.max,inBeam.hp+u.heal*dt);u.mend={t:m.t,to:inBeam.id};continue;}
      const go=sore[0]??nearest(mates,u.x,u.y,(o,x,y)=>Math.hypot(o.x-x,o.y-y));if(go&&near(go)>1)walk(u,go.x,go.y,S.speed*(u.slow>m.t?1-B.cool.slow:1)*dt);continue;}
    // the printer prints a mini-bot every S.print seconds, at most S.printMax of its own standing at once
    if(S.print&&m.t>=u.pt-1e-9){u.pt=m.t+S.print;if(m.u.filter(o=>o.by===u.id&&o.hp>1e-9).length+m.q.filter(e=>e.by===u.id).length<S.printMax)
      m.q.push({k:'scrap',x:u.x,y:u.y,at:m.t,f:u.max/S.hp*S.printF,by:u.id});}
    let t=m.ms.find(o=>o.id===u.tgt);if(!t||!alive(t)){aim(m,u);t=m.ms.find(o=>o.id===u.tgt);}if(!t)continue;
    const reach=reachOf(u.k);if(rectD(t,u.x,u.y)<=reach+1e-9){
      // the sapper blows up: full blast on its machine, S.splash of it on every other machine within S.blastR cells
      if(S.blast){for(const o of m.ms.filter(alive)){const d=o===t?0:rectD(o,u.x,u.y);if(o===t||d<=S.blastR+1e-9){o.hp-=u.blast*(o===t?1:S.splash);if(o.hp<=1e-9)hack(m,o);}}
        u.hp=0;m.booms=(m.booms??[]);m.booms.push({t:m.t,x:u.x,y:u.y});continue;}
      // the hacker switches its defence (the terminal: Pip) off for S.hackS seconds every S.hackEvery seconds
      if(S.hackS&&m.t>=u.hk-1e-9&&t.k!=='rack'){const cut=t.k==='mast'||m.ms.some(o=>o.k==='mast'&&alive(o)&&o!==t&&rectD(o,...centre(t))<=DF.mast.aura+1e-9)?DF.mast.hackCut:1;
        if(t.dmg!==undefined)t.off=Math.max(t.off,m.t+S.hackS*cut);else if(t.k==='term'&&m.pip)m.pip.off=Math.max(m.pip.off,m.t+S.hackS);u.hk=m.t+S.hackEvery;}
      t.hp-=u.dps*dt;if(t.hp<=1e-9)hack(m,t);continue;}
    let go=B.units[u.k].speed*(u.slow>m.t?1-B.cool.slow:1)*dt;
    if(u.fly){const [cx,cy]=centre(t);walk(u,cx,cy,go);continue;}
    while(go>1e-12&&u.path.length){const [i,j]=u.path[0],d=Math.hypot(i+.5-u.x,j+.5-u.y);if(walk(u,i+.5,j+.5,go))u.path.shift();go-=d;}
    if(!u.path.length&&rectD(t,u.x,u.y)>reach+1e-9)u.tgt=-1;
  }
  // The core's minimum radius excludes both direct and splash damage, for ground and air alike.
  for(const d of m.ms){if(d.k!=='holo'||d.dmg===undefined||!alive(d))continue;d.cd=Math.max(0,d.cd-dt);if(d.off>m.t||d.cd>1e-9)continue;
    const [cx,cy]=centre(d),S=B.holo,range=u=>Math.hypot(u.x-cx,u.y-cy),near=m.u.filter(u=>u.hp>0&&range(u)>S.minRange+1e-9);
    const target=nearest(near,cx,cy,(u,x,y)=>-Math.hypot(u.x-x,u.y-y));if(!target)continue;
    for(const u of near)if(Math.hypot(u.x-target.x,u.y-target.y)<=S.splash+1e-9)u.hp-=d.dmg;
    d.cd=S.every;d.shot={t:m.t,at:[[target.x,target.y]],splash:S.splash};}
  // the SOC keeps its beam on one robot and heats up while it stays on it
  for(const d of m.ms){if(d.k!=='soc'||!alive(d))continue;if(d.off>m.t){d.on=-1;continue;}const [cx,cy]=centre(d),S=DF.soc;
    let u=m.u.find(u=>u.id===d.on&&u.hp>0&&Math.hypot(u.x-cx,u.y-cy)<=S.range+1e-9);
    if(!u){u=nearest(m.u.filter(u=>u.hp>0&&Math.hypot(u.x-cx,u.y-cy)<=S.range+1e-9),cx,cy,(u,x,y)=>Math.hypot(u.x-x,u.y-y));d.on=u?u.id:-1;d.since=m.t;}
    if(u){const heat=Math.min(1,(m.t-d.since)/S.rampS);u.hp-=d.dmg*(1+(S.ramp-1)*heat)*dt;d.shot={t:m.t,at:[[u.x,u.y]],heat};}}
  for(const d of m.ms){if(d.k!=='mast'||!alive(d))continue;d.cd=Math.max(0,d.cd-dt);if(d.off>m.t||d.cd>0)continue;const [cx,cy]=centre(d),S=DF.mast;
    const u=nearest(m.u.filter(u=>u.hp>0&&u.fly&&Math.hypot(u.x-cx,u.y-cy)<=S.range+1e-9),cx,cy,(u,x,y)=>Math.hypot(u.x-x,u.y-y));if(!u)continue;
    u.hp-=d.dmg;d.cd=S.every;d.shot={t:m.t,at:[[u.x,u.y]]};}
  for(const h of m.traps??[]){if(h.fired!==null)continue;const x=h.i+.5,y=h.j+.5,H=DF.honey;
    if(!m.u.some(u=>u.hp>0&&!u.fly&&Math.hypot(u.x-x,u.y-y)<=H.trig+1e-9))continue;h.fired=m.t;
    for(const u of m.u)if(u.hp>0&&!u.fly&&Math.hypot(u.x-x,u.y-y)<=H.r+1e-9){u.hp-=h.dmg;u.stun=m.t+H.stun;}}
  for(const d of m.ms){if(d.dmg===undefined||d.k==='holo'||d.k==='mast'||d.k==='soc'||!alive(d))continue;d.cd=Math.max(0,d.cd-dt);if(d.off>m.t||d.cd>0)continue;
    const [cx,cy]=centre(d),S=B[d.k],near=m.u.filter(u=>u.hp>0&&(d.k==='cool'||!u.fly)&&Math.hypot(u.x-cx,u.y-cy)<=S.range+1e-9);if(!near.length)continue;
    const hit=[nearest(near,cx,cy,(u,x,y)=>Math.hypot(u.x-x,u.y-y))];
    if(d.k==='power')while(hit.length<S.chain){const last=hit[hit.length-1],next=nearest(m.u.filter(u=>u.hp>0&&!u.fly&&!hit.includes(u)&&Math.hypot(u.x-last.x,u.y-last.y)<=S.hop+1e-9),last.x,last.y,(u,x,y)=>Math.hypot(u.x-x,u.y-y));if(!next)break;hit.push(next);}
    for(const u of hit){u.hp-=d.dmg;if(d.k==='cool')u.slow=m.t+S.slowS;}
    d.cd=S.every;d.shot={t:m.t,at:hit.map(u=>[u.x,u.y])};
  }
  const p=m.pip;if(p&&!p.gone&&p.off<=m.t){p.cd=Math.max(0,p.cd-dt);
    const term=m.ms.find(o=>o.k==='term'),[tx,ty]=centre(term),near=m.u.filter(u=>u.hp>0&&Math.hypot(u.x-tx,u.y-ty)<=B.pip.leash+1e-9);
    const u=nearest(near,p.x,p.y,(u,x,y)=>Math.hypot(u.x-x,u.y-y));
    if(u&&Math.hypot(u.x-p.x,u.y-p.y)<=B.pip.reach+1e-9){if(p.cd<=0){u.hp-=p.dmg;p.cd=B.pip.every;p.hit=m.t;}}
    else{const gx=u?u.x:p.hx,gy=u?u.y:p.hy;
      if((u?u.id:-2)!==p.tgt||m.t>=p.re){p.tgt=u?u.id:-2;p.re=m.t+.5;p.path=route(m,p.x,p.y,{i:Math.floor(gx),j:Math.floor(gy),w:1,h:1},false);p.path=p.path?[here(p),...p.path]:[];}
      let go=B.pip.speed*dt;while(go>1e-12&&p.path.length){const [i,j]=p.path[0],d=Math.hypot(i+.5-p.x,j+.5-p.y);if(walk(p,i+.5,j+.5,go))p.path.shift();go-=d;}
      if(!p.path.length&&go>1e-12)walk(p,u?gx:p.hx,u?gy:p.hy,go*.5);}
  }
  for(const u of m.u)if(u.hp<=1e-9&&!u.by)m.lost[u.k]=(m.lost[u.k]||0)+1;m.u=m.u.filter(u=>u.hp>1e-9);
  if(m.phase!=='battle')return;
  if(m.ms.every(o=>o.wall||!alive(o)))finish(m,'all');
  else if(m.t>=m.b0+B.battle-1e-9)finish(m,'time');
  else if(m.used&&!canLand(m)&&!m.q.length&&!m.u.length&&!m.fpvs?.length&&!m.army.fpv)finish(m,'army');
}
const canLand=m=>m.army.camp?Object.entries(m.army.camp).some(([k,n])=>n>0&&m.army.left>=B.units[k].n):m.army.left>=Math.min(...Object.values(B.units).map(u=>u.n));
/** M7.2: the robots that come back to the camp after the raid — those never landed and those still standing. */
export function breachSurvivors(m){const out=Object.fromEntries(Object.keys(B.units).map(k=>[k,m.army.camp?.[k]??0]));
  for(const u of m.u)if(u.hp>1e-9&&!u.by)out[u.k]=(out[u.k]??0)+1;for(const e of m.q.filter(e=>!e.by))out[e.k]=(out[e.k]??0)+1;return out;}
function finish(m,end){if(m.done)return;m.done=true;m.phase='done';m.end=end;m.res=breachResult(m);}

/** Stars, percent and the share of the loot plan: ★ for 50%, ★ for the AI core, ★ for 100%; every machine but the panels
 * counts the same; loot is B.loot.racks of the racks' power broken (damage counts in proportion) plus B.loot.core for the
 * core. honey: how many honeypots went off (each gives the defender back part of the loss). */
export function breachResult(m){
  const real=m.ms.filter(o=>!o.wall),n=real.length,down=real.filter(o=>!alive(o)).length,pct=Math.floor(100*down/n+1e-9),core=m.ms.some(o=>o.k==='holo'&&!alive(o));
  const racks=m.ms.filter(o=>o.k==='rack'),total=racks.reduce((s,o)=>s+o.wt,0),weight=o=>total>0?o.wt/total:1/racks.length;
  const broken=racks.reduce((s,o)=>s+weight(o)*Math.min(1,Math.max(0,1-o.hp/o.max)),0);
  const share=Math.round((B.loot.racks*broken+(core?B.loot.core:0))*1e4)/1e4;
  return{stars:(pct>=50)+core+(down===n),pct,core,share,down,n,honey:(m.traps??[]).filter(h=>h.fired!==null).length};
}
/** Plays the raid up to `now` in fixed ticks from its start, as the server does on every request. */
export function breachAdvance(m,now){if(m.done)return m;const end=Math.min(B.scout+B.battle,(now-m.startAt)/1000);while(!m.done&&(m.k+1)*B.tick<=end+1e-9)step(m);return m;}
export const breachEndsAt=m=>m.startAt+1000*(m.b0===null?B.scout+B.battle:m.b0+B.battle);

/** The stored raid has the shape this module writes (state validation). */
export function validBreach(m){
  const ok=m&&typeof m.id==='string'&&integer(m.k,0,(B.scout+B.battle)/B.tick+1)&&finite(m.t,0,B.scout+B.battle+1)&&['scout','battle','done'].includes(m.phase)&&finite(m.startAt)&&typeof m.used==='boolean'&&
    typeof m.done==='boolean'&&typeof m.settled==='boolean'&&integer(m.dc,0,C.grid.length-1)&&m.W===C.grid[m.dc][0]&&m.D===C.grid[m.dc][1]&&finite(m.unit,0)&&finite(m.luck,0)&&
    Array.isArray(m.ms)&&m.ms.length>=1&&m.ms.length<=120&&(m.traps===undefined||Array.isArray(m.traps)&&m.traps.length<=8&&m.traps.every(h=>h&&integer(h.i)&&integer(h.j)&&finite(h.dmg)&&(h.fired===null||finite(h.fired))))&&m.ms.every(o=>o&&KINDS.includes(o.k)&&integer(o.i)&&integer(o.j)&&finite(o.hp,0)&&finite(o.max,0)&&(o.down===null||finite(o.down)))&&
    Array.isArray(m.u)&&m.u.length<=200&&m.u.every(u=>u&&Object.hasOwn(B.units,u.k)&&finite(u.x,-1,m.W+1)&&finite(u.y,-1,m.D+1)&&finite(u.hp)&&Array.isArray(u.path))&&
    Array.isArray(m.q)&&m.q.length<=200&&m.army&&integer(m.army.left,0,m.army.max)&&integer(m.army.emp,0,B.emp.n)&&
    (m.army.fpv===undefined||integer(m.army.fpv,0,B.spells.slots)&&validSpells(m.army.slots)&&m.army.emp<=m.army.slots.filter(k=>k==='emp').length&&m.army.fpv<=m.army.slots.filter(k=>k==='fpv').length)&&
    (m.fpvs===undefined||Array.isArray(m.fpvs)&&m.fpvs.length<=B.spells.slots&&m.fpvs.every(p=>p&&integer(p.id,1)&&finite(p.x,0,m.W)&&finite(p.y,0,m.D)&&integer(p.tgt,1)&&finite(p.dmg,0)))&&Array.isArray(m.log)&&m.log.length<=400&&
    (m.army.camp===undefined||m.army.camp&&Object.keys(m.army.camp).every(k=>Object.hasOwn(B.units,k)&&integer(m.army.camp[k],0,200))&&finite(m.army.empS,0,60))&&(m.lvm===undefined||m.lvm&&Object.values(m.lvm).every(v=>finite(v,1,10)))&&
    m.raid&&finite(m.raid.plan,0)&&typeof m.raid.revenge==='boolean'&&(m.raid.loot===null||finite(m.raid.loot,0))&&(m.raid.bot===undefined||m.raid.bot===true)&&
    (m.res===null||m.res&&integer(m.res.stars,0,3)&&finite(m.res.share,0,1))&&(m.pip===null||m.pip&&finite(m.pip.x)&&finite(m.pip.y)&&Array.isArray(m.pip.path));
  return Boolean(ok);
}
