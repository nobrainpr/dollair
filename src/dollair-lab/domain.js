import {BOT_SERVICE,botServiceStatus,validBotCare,syncBotService} from './bot-service.js';
export {BOT_SERVICE,BOT_CARE,botServiceStatus} from './bot-service.js';
import {freshConsumables,syncConsumables,validConsumables,grantConsumable,realTrainingActive,paidShieldUntil,consumableStatus} from './consumables.js';
export {consumableStatus,paidShieldUntil} from './consumables.js';
import {catalogue as C,RULES as K,tierKw,capacity,powerCapacity,sleds,stageOf,usdgOf,packUnlocksProgression} from './catalog.js';
import {rectDistance,isMotionBlocked,normalizeControl,advanceTechnician,MOTION_RULES} from './motion.js';
import {createBreach,breachAdvance,breachDeploy,breachEmp,breachFpv,validSpells,breachSurrender,breachSurvivors,validField,validBreach,robotTier,army as breachArmy,aiBoost,BreachError} from './breach.js';
export {catalogue,RULES,stageOf,sleds,usdgOf,tierKw,capacity,powerCapacity,packUnlocksProgression} from './catalog.js';
export {rectDistance} from './motion.js';
import {chessNew,chessBuy,chessSell,chessMove,chessReroll,chessXp,chessFight,chessRound,chessBusy,validRun,ChessError} from './chess.js';
export {chessBattle,battleStart,battleStep,chessLevel,pieceStats,pieceCost,pieceKind,pieceColour,chessBot,chessKinds,chessSnapshot,chessLeft,chessStage,lobbyNew,lobbyAlive,lobbyRival,lobbyResolve,lobbyLeave} from './chess.js';
import {SEASON,seasonClock,freshSeason,validateSeason,syncSeason,recordSeasonGoal,recordSeasonWork,claimSeason,seasonDescription,premiumLevel} from './season.js';
export {SEASON,seasonClock} from './season.js';
import {WHEEL,WHEEL_TIERS,freshWheel,validWheel,sectorPrize,wheelOdds,wheelPick,wheelDay} from './wheel.js';
import {freshStore,validStore,storeAdd,storeTake,storeItem,storeList,supplyKey,STORE_MAX} from './warehouse.js';
import {FIRST_DROP_TIERS,FIRST_DROP_VERSION,firstDropUnlocksProgression,firstDropRewardCount,rollFirstDrop} from './first-drop.js';
export {FIRST_DROP_TIERS,firstDropPools,firstDropHardware,firstDropUnlocksProgression} from './first-drop.js';
export {storeItem,storeList,STORE_UP} from './warehouse.js';
export {WHEEL,WHEEL_TIERS} from './wheel.js';
export {aiBoost,botField,breachAdvance,breachEndsAt,breachResult,deployable,doorCells,unitStats,defenceStats,defenceLevel,robotLevel,robotTier,rackGrowth,empSeconds,breachSurvivors,fortify} from './breach.js';
export const LAB_VERSION=1;
export const LAB_EPOCH='dollair-pc-v1';
export class LabError extends Error { constructor(code,details={}) { super(code);this.name='LabError';this.code=code;this.details=details; } }
const fail=(code,details)=>{throw new LabError(code,details);};
const check=(ok,code='INVALID_ARGUMENT',details={})=>{if(!ok)fail(code,details);};
const clone=s=>structuredClone(s);
const finite=(v,min=0,max=Number.MAX_VALUE)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const integer=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const objects=(s,k)=>s.objs.filter(o=>o.k===k);
const object=(s,id,k)=>{const o=s.objs.find(o=>o.id===id);check(o&&(!k||o.k===k),'OBJECT_NOT_FOUND',{id});return o;};
const count=(s,k)=>objects(s,k).length;
const buildCount=(s,k)=>objects(s,k).filter(o=>!o.superUnit).length;
const superStoreKey=k=>'drop-'+C.superUnits[k].id;
export const unitCapacity=o=>o.superUnit?C.superUnits[o.k].kw:(o.k==='power'?powerCapacity(o.L):capacity(o.L));
const kwOf=o=>o.gpus?o.gpus.reduce((a,g)=>a+tierKw(g.t,g.L),0):0;
const nominal=s=>s.objs.reduce((n,o)=>n+kwOf(o),0);
// M13: the permafrost base is a second site with its own racks on wind power, kept apart from the lab room:
// the technician, raids and overheats never see it. Commands reach its objects by id; placement takes site:'frost'.
const F=C.frost;
const frostObjs=(s,k)=>(s.frostObjs??[]).filter(o=>!k||o.k===k);
const anyObject=(s,id,k)=>{const o=s.objs.find(o=>o.id===id)??s.frostObjs?.find(o=>o.id===id);check(o&&(!k||o.k===k),'OBJECT_NOT_FOUND',{id});return o;};
const siteOf=(s,o)=>s.frostObjs?.includes(o)?'frost':'lab';
const siteNominal=(s,site)=>site==='frost'?frostObjs(s).reduce((n,o)=>n+kwOf(o),0):nominal(s);
const sitePower=(s,site)=>site==='frost'?Infinity:objects(s,'power').reduce((n,o)=>n+unitCapacity(o),0)*capacityBonus(s,'power');
const frostCell=s=>{const [W,D]=F.grid;for(let j=0;j<D;j++)for(let i=0;i<W;i++)if(!frostObjs(s).some(o=>o.i===i&&o.j===j))return[i,j];return null;};
// M14: a limited series GPU carries ser (the series id) and no (its number); it does not raise the CC price of ordinary GPUs.
const allGpus=s=>[...s.objs,...frostObjs(s)].flatMap(o=>o.gpus??[]).concat(s.inv);
const gpuCount=(s,t)=>allGpus(s).filter(g=>g.t===t&&!g.ser).length;
const seriesOf=id=>C.series.find(x=>x.id===id);
export const seriesOwned=(s,id)=>allGpus(s).filter(g=>g.ser===id).length;
export const gpuCp=g=>g.L*C.gpu[g.t].cp*(g.ser?seriesOf(g.ser).cp:1);
// Paid progression: the highest level each type may reach, the building limit per kind and the capacity bonus.
const P=C.progress;
const {h:accelHours,x:accelX}=C.upgrades.find(u=>u.id==='accel');
export const levelCap=(s,k)=>{const n=s.lv?.[k]??0;return n>=P.kinds[k]?Infinity:P.steps[n]-1;};
export const gpuLevelCap=(s,room=s.dc)=>s.packProgression?P.gpuMax:C.dc[room].cap;
export const buildLimit=(s,k)=>P.free[k][s.dc]+(s.slots?.[k]??0)+Object.values(s.packs).filter(Boolean).length*P.slot[k];
export const capacityBonus=(s,k)=>1+P.boost*(s.boost?.[k]??0);
const levelLock=(s,k)=>{const step=s.lv?.[k]??0;return{kind:k,level:P.steps[step],price:P.stepP[step],id:k+'-'+P.steps[step]};};
export const rackBase=(s,o)=>o.gpus.reduce((n,g)=>n+gpuCp(g),0)*(1+.02*o.L)*Math.pow(1.1,s.cpPacks);
/** Leaderboard score (decided 21.10.2026): the compute of every rack, ignoring shifts and breakdowns. GPUs still in the
 * warehouse count without a rack bonus, so a bought pack moves the place at once, not only after installing. */
export const farmPower=s=>Math.round(([...objects(s,'rack'),...frostObjs(s,'rack')].reduce((n,o)=>n+rackBase(s,o),0)+s.inv.reduce((n,g)=>n+gpuCp(g),0)*Math.pow(1.1,s.cpPacks))*100)/100;
const working=o=>!o.alarm&&o.gpus.length>0;
export const onShift=s=>s.shiftUntil>s.gameH;
export const shiftLength=s=>4+s.shiftLvl+(s.starter?2:0)+(s.autoShift?4:0);
export function aiLevel(s){let L=0;while(L<9&&s.tp>=C.ai[L+1].tp)L++;return L;}
export function aiProgress(s){const L=aiLevel(s);if(L>=9)return 1;const a=C.ai[L].tp,b=C.ai[L+1].tp;return L===0?s.tp/b:Math.log(Math.max(s.tp,a)/a)/Math.log(b/a);}
export const aiMultiplier=s=>{const L=aiLevel(s);return L>=9?C.ai[9].m:C.ai[L].m*Math.pow(C.ai[L+1].m/C.ai[L].m,clamp(aiProgress(s),0,1));};
// The lab's AI mines $DOLLAIR: its level sets the rate, smoothly inside a level like aiMultiplier;
// hardware adds a bonus that only becomes large near the top AI levels (decided 16.10.2026).
export const aiRate=s=>{const L=aiLevel(s),R=C.mining.rates;return L>=9?R[9]:R[L]*Math.pow(R[L+1]/R[L],clamp(aiProgress(s),0,1));};
export const hwBonus=(s,cp)=>{const L=aiLevel(s),f=L>=9?9:L+clamp(aiProgress(s),0,1);return C.mining.hwMax*Math.pow(f/9,2)*Math.min(1,Math.log10(1+Math.max(0,cp))/Math.log10(1+C.mining.hwCp));};
const capped=s=>!s.ic&&aiLevel(s)>=7;
const condition=c=>c>=80?1:c>=20?.5+.5*(c-20)/60:.25;
export function metrics(s,{shift=onShift(s),at=s.lastAt}={}){
  // lab defence perks (catalogue.defence.perk): masts keep the farm online off shift, panels cut the bill, SOCs speed training
  const Dp=C.defence.perk,u=shift?1:K.off+Dp.off*count(s,'mast'),racks=objects(s,'rack').filter(working);
  const base=racks.reduce((n,o)=>n+rackBase(s,o),0),eff=racks.reduce((n,o)=>n+rackBase(s,o)*condition(o.cond),0);
  const kw=racks.reduce((n,o)=>n+o.gpus.reduce((a,g)=>a+tierKw(g.t,g.L),0),0);
  const pc=sitePower(s,'lab'),cl=objects(s,'cool').reduce((n,o)=>n+unitCapacity(o),0)*capacityBonus(s,'cool');
  const up=kw>0?Math.min(1,pc/kw):1,heat=kw*up*u,over=heat>cl+1e-9,cf=over?Math.sqrt(cl/heat):1;
  // M13: the permafrost racks run on unlimited free wind power and their heat leaves for free: no bill, overheats or wear
  const fr=frostObjs(s,'rack').filter(working),fbase=fr.reduce((n,o)=>n+rackBase(s,o),0),fkw=fr.reduce((n,o)=>n+kwOf(o),0);
  const fcp=fbase;
  const cp=eff*up*cf+fcp,tr=capped(s)?0:s.train,ct=C.cool[s.ctech],grid=(h,pue)=>h*pue*2.1*Math.pow(Math.max(1,h/10),.1)*C.tariff[s.tar].mult;
  const gross=cp*(1-tr)*K.ccPerCP*u,elec=grid(heat,ct.pue)*Math.max(0,1-Dp.bill*count(s,'wall')),all=base+fbase;
  const floor=.25*all*(1-tr)*K.ccPerCP*u,net=all>0?Math.max(gross-elec,floor):0,w=cp>0?aiRate(s)*(1+hwBonus(s,cp))*u:0;
  return {kw,nominalKw:nominal(s),pc,cl,up,heat,over,cf,base:all,cp,gross,elec,floor,net,u,shift,tr,pue:ct.pue,
    frost:{racks:fr.length,base:fbase,kw:fkw,nominalKw:siteNominal(s,'frost'),cp:fcp},
    wear:ct.wear*(over?2:1)*u,emergency:base>0&&gross-elec<=floor,
    tp:shift?cp*tr*K.tpK*(s.tpBoostUntil>s.gameH||realTrainingActive(s,at)?accelX:1)*(1+Dp.tp*count(s,'soc')):0,hash:w,
    workingRacks:racks.length,brokenRacks:objects(s,'rack').filter(o=>o.alarm).length};
}
// pvp: the raider's record and the reaction stats behind the bot review; raid: today's raids, the CC the farm mined
// (what raiders can take from, less what they took) and the last raids on this farm.
const freshPvp=()=>({w:0,l:0,d:0,streak:0,best:0,n:0,hist:[],rx:0,fast:0,rs:0,rq:0,cups:0,cupsBest:0});
const freshRaid=()=>({day:0,n:0,mined:0,log:[]});
/* ---------- M7.2 factory and camp (decided by the user 22.10.2026): no daily raid limit, the army is built ----------
 * in real time and kept in the camp; a raid takes the camp with it and the robots still standing come back. */
const A=C.army,UNITS=Object.keys(C.breach.units),CUPS=C.cups,TUTORIALS=['raid','chess'];
const placesOf=camp=>UNITS.reduce((n,k)=>n+(camp?.[k]??0)*C.breach.units[k].n,0);
const queuePlaces=q=>q.reduce((n,k)=>n+C.breach.units[k].n,0);
const buildMs=k=>C.breach.units[k].n*A.place*1000;
/** Camp places: the M7.1 army size, 20 + 4 a level of AI. */
export const armyCap=s=>breachArmy(aiLevel(s));
/** A premium pack opens the full robot level range when the arena opens. */
export const robotCap=s=>s.packProgression?A.lvMax:Math.min(A.lvMax,3+aiLevel(s));
/** "Next base": a scouted lab is swapped for another for this many CC. */
export const raidNextFee=s=>A.nextCc*(1+aiLevel(s));
/** The robot ladder (decided by the user 24.10.2026): a kind opens at its catalogue.army.ai AI level; one a player had
 * before the ladder (army.keep) stays open. */
export const robotOpen=(s,k)=>aiLevel(s)>=(A.ai[k]??0)||!!s.army?.keep?.includes(k)||!!s.packProgression&&aiLevel(s)>=K.arenaUnlock;
/* ---------- Lab defence (decided by the user 24.10.2026 catalogue.defence) ----------
 * Panels, honeypots, masts and SOCs are lab objects without a level of their own: def.lv holds one level per kind,
 * bought for CC like a robot's, up to 3 + the AI level. */
const DEF=C.defence,DKINDS=DEF.kinds;
export const defenceOpen=(s,k)=>aiLevel(s)>=DEF.ai[k];
export const defenceLimit=(s,k)=>DEF.count[k][s.dc];
export const defenceCap=s=>Math.min(DEF.lvMax,3+aiLevel(s));
const defencePrice=(s,k)=>Math.round(DEF.build[k][0]*Math.pow(DEF.build[k][1],count(s,k)));
export function defenceQuote(s,k){check(DKINDS.includes(k),'INVALID_ARGUMENT');const L=s.def.lv[k];
  check(defenceOpen(s,k),'DEFENCE_LOCKED',{kind:k,ai:DEF.ai[k]});check(L<DEF.lvMax,'DEFENCE_LEVEL_CAP');check(L+1<=defenceCap(s),'DEFENCE_AI_LOCKED',{ai:L-2});
  return{cost:Math.round(DEF.cost[k]*Math.pow(DEF.costX,L-1)),L:L+1};}
/** The defence as the browser shows it: per kind whether it is open (and from which AI level), how many stand and fit
 * the room, the next build price, the kind's level and the next level's price (null at the cap). */
export function defenceStatus(s){const cap=defenceCap(s);return{cap,kinds:Object.fromEntries(DKINDS.map(k=>{const L=s.def?.lv[k]??1;return[k,{open:defenceOpen(s,k),ai:DEF.ai[k],n:count(s,k),max:defenceLimit(s,k),
  price:defencePrice(s,k),L,next:L<cap?Math.round(DEF.cost[k]*Math.pow(DEF.costX,L-1)):null}];}))};}
// a raid in progress holds its army out of the camp: room for it is kept until the survivors come back
const armyAway=s=>s.match?.mode==='breach'&&s.match.army.camp&&!s.match.settled?s.match.army.max:0;
const freshDef=()=>({lv:Object.fromEntries(DKINDS.map(k=>[k,1]))});
function freshArmy(s){const camp=Object.fromEntries(UNITS.map(k=>[k,A.start[k]??0]));camp.scrap=Math.max(0,armyCap(s)-placesOf(camp));
  return{camp,q:[],at:s.lastAt,lv:{...Object.fromEntries(UNITS.map(k=>[k,1])),emp:1},tier:Object.fromEntries(UNITS.map(k=>[k,0])),rush:0,auto:true,spells:[...C.breach.spells.default]};}
/* The default army (asked by the user 25.10.2026): the camp is kept full of it without a press. It is the army the
 * player saved (army.preset) or, without one, catalogue.army.mix of the camp places among the open kinds, the rest
 * mini-bots. army.auto=false stops the refill; army.fill queues it once. */
export function defaultArmy(s){const cap=armyCap(s),open=UNITS.filter(k=>robotOpen(s,k)),w=open.reduce((n,k)=>n+(A.mix[k]??0),0),out=Object.fromEntries(UNITS.map(k=>[k,0]));
  if(!open.length)return out;for(const k of open)out[k]=Math.floor(cap*(A.mix[k]??0)/(w||1)/C.breach.units[k].n);
  const left=cap-placesOf(out),fill=open.includes('scrap')?'scrap':open.reduce((a,k)=>C.breach.units[k].n<C.breach.units[a].n?k:a);out[fill]+=Math.floor(left/C.breach.units[fill].n);return out;}
export const armyPlan=s=>s.army?.deck??(s.army?.preset?{...Object.fromEntries(UNITS.map(k=>[k,0])),...s.army.preset}:defaultArmy(s));
/** The next raid takes only this selection; the rest stays in camp. Older farms take everyone. */
export const raidArmy=s=>{const plan=s.army.deck??s.army.loadout;return Object.fromEntries(UNITS.map(k=>[k,Math.min(s.army.camp[k]??0,plan?.[k]??(plan?0:s.army.camp[k]??0))]));};
/** Refit ready reserves into the chosen deck without creating ready places. Any change left from a larger chassis
 * stays as mini-bots in reserve. Missing places still need the factory; queued work is never made ready here. */
function refitArmy(s){const a=s.army,plan=a.deck;
  for(const k of UNITS){const size=C.breach.units[k].n;
    while(a.camp[k]<plan[k]){const excess=UNITS.filter(x=>a.camp[x]>plan[x]);
      if(excess.reduce((n,x)=>n+(a.camp[x]-plan[x])*C.breach.units[x].n,0)<size)break;
      let freed=0;for(const x of excess){const n=Math.min(a.camp[x]-plan[x],Math.ceil((size-freed)/C.breach.units[x].n));a.camp[x]-=n;freed+=n*C.breach.units[x].n;if(freed>=size)break;}
      a.camp[k]++;a.camp.scrap+=freed-size;
    }
  }
}
/** Queues what the camp, the queue and the army away lack of the default army, a robot of each kind in turn, as far as
 * the camp places allow; a kind not open is skipped. Returns how many robots were queued. */
function fillArmy(s){const a=s.army,plan=armyPlan(s),away=s.match?.mode==='breach'&&s.match.army.camp&&!s.match.settled?s.match.army.camp:{};
  const need=Object.fromEntries(UNITS.map(k=>[k,robotOpen(s,k)?Math.max(0,plan[k]-a.camp[k]-(away[k]??0)-a.q.filter(x=>x===k).length):0]));
  let free=armyCap(s)-placesOf(a.camp)-queuePlaces(a.q)-armyAway(s),n=0,more=true;
  // A chosen deck takes priority over reserves that would otherwise block its factory queue.
  if(a.deck){const missing=placesOf(need);for(const k of UNITS)while(free<missing&&a.camp[k]>plan[k]){a.camp[k]--;free+=C.breach.units[k].n;}}
  while(more&&a.q.length<200){more=false;for(const k of UNITS)if(need[k]>0&&C.breach.units[k].n<=free&&a.q.length<200){a.q.push(k);need[k]--;free-=C.breach.units[k].n;n++;more=true;}}
  return n;}
const autoArmy=s=>s.army&&s.army.auto!==false&&aiLevel(s)>=K.arenaUnlock;
/** The factory works by the wall clock, also away from the game: each queued robot takes its places × army.place seconds. */
function syncArmy(s,now){const a=s.army;if(!a)return;if(autoArmy(s)){if(!a.q.length)a.at=now;fillArmy(s);}
  while(a.q.length){const k=a.q[0];if(a.at+buildMs(k)>now+1e-6)break;
    if(placesOf(a.camp)+armyAway(s)+C.breach.units[k].n>armyCap(s)){a.at=now;break;}a.at+=buildMs(k);a.camp[k]++;a.q.shift();}
  if(!a.q.length)a.at=now;}
const rushArmy=s=>{const a=s.army;for(const k of a.q)a.camp[k]++;a.q=[];a.at=s.lastAt;};
/** The factory and camp as the browser shows them: what stands ready, what is queued and when each robot is done. */
export function armyStatus(s,now=s.lastAt){const a=s.army??freshArmy(s);let t=a.at;const queue=a.q.map(k=>({k,doneAt:t+=buildMs(k)}));
  return{camp:{...a.camp},places:placesOf(a.camp),queued:queuePlaces(a.q),away:armyAway(s),cap:armyCap(s),queue,doneAt:queue.length?queue[queue.length-1].doneAt:null,
    selected:s.army?raidArmy(s):{...a.camp},selectedPlaces:placesOf(s.army?raidArmy(s):a.camp),deck:{...(a.deck??a.loadout??a.camp)},deckPlaces:placesOf(a.deck??a.loadout??a.camp),custom:a.deck!==undefined||a.loadout!==undefined,spells:[...(a.spells??C.breach.spells.default)],
    lv:{...a.lv},tier:{...a.tier},rush:a.rush,lvCap:robotCap(s),next:raidNextFee(s),open:Object.fromEntries(UNITS.map(k=>[k,robotOpen(s,k)])),now,auto:a.auto!==false,plan:s.army?armyPlan(s):defaultArmy(s),saved:!!(a.deck||a.preset)};}
/** robot.upgrade: the next level of one kind for CC, within 3 + the AI level; a new colour needs its USDG step first. */
export function robotQuote(s,k){const a=s.army??freshArmy(s),L=a.lv[k];
  if(k==='emp'){check(L<A.empMax,'ROBOT_LEVEL_CAP');return{cost:A.empCost*Math.pow(A.empX,L-1),L:L+1};}
  check(UNITS.includes(k),'INVALID_ARGUMENT');check(robotOpen(s,k),'ROBOT_LOCKED',{robot:k,ai:A.ai[k]});check(L<A.lvMax,'ROBOT_LEVEL_CAP');check(L+1<=robotCap(s),'ROBOT_AI_LOCKED',{ai:L-2});
  const t=robotTier(L+1);check(a.tier[k]>=t,'LEVEL_LOCKED',{robot:k,id:'robot-'+k+'-'+A.tiers[t],price:A.tierP[t-1]});
  return{cost:A.cost[k]*Math.pow(A.costX,L-1),L:L+1};}
/* ---------- M7.2 "Magic Chess" (src/dollair-lab/chess.js): the arena's auto-chess, no stakes ---------- */
const H=C.chess;
const freshChess=()=>({rating:H.rating.start,best:H.rating.start,runs:0,rounds:0,day:0,paid:0,run:null,hist:[]});
/** CC a run with `wins` won rounds pays: the first win reward.h game hours of shift income, each next one reward.step
 * more, and reward.victory more for reaching the wins goal. */
export function chessPrize(s,wins){const W=H.reward,base=Math.max(10,metrics(s,{shift:true}).net*W.h);
  return Math.round(base*(wins+W.step*wins*(wins-1)/2+(wins>=H.wins?W.victory:0)));}
/** A finished run moves the chess rating by its rounds; the first reward.runs runs of a UTC day pay CC for won rounds. */
// forfeit (26.10.2026, the user): leaving a run ('quit') or not coming back in time ('away') is a defeat: the worst
// rating result (R.min) and no CC, and it does not use up one of the day's paid runs
// M7.3 (29.10.2026): a lobby run is rated by its place (lobby.place) and pays CC for the first places as a run of
// lobby.prize won rounds
function chessFinish(s,events,forfeit=null){const c=s.chess,r=c.run,R=H.rating,full=r.wins>=H.wins,place=forfeit?undefined:r.place;
  const d=forfeit?R.min:place?H.lobby.place[place-1]:Math.max(R.min,Math.min(R.max,R.win*r.wins-R.loss*r.losses+(full?R.finish:0))),was=c.rating;c.rating=Math.max(0,was+d);c.best=Math.max(c.best,c.rating);c.runs++;c.rounds+=r.wins;
  const day=Math.floor(s.lastAt/864e5);if(c.day!==day){c.day=day;c.paid=0;}let cc=0;
  const won=place?H.lobby.prize[place-1]??0:r.wins;if(!forfeit&&c.paid<H.reward.runs&&won>0){cc=chessPrize(s,won);c.paid++;s.cc+=cc;}
  const at=place?{place}:{};
  r.done=true;r.rated={d:c.rating-was,cc,...at,...(forfeit?{forfeit}:{})};c.hist.unshift({id:r.id,at:s.lastAt,wins:r.wins,losses:r.losses,round:r.last?.round??0,d:c.rating-was,cc,...at,...(forfeit?{forfeit}:{})});c.hist=c.hist.slice(0,8);
  events.push({type:'chess.finished',run:r.id,wins:r.wins,losses:r.losses,rating:c.rating,d:c.rating-was,cc,...at,...(forfeit?{forfeit}:{})});}
/** The AI boost a player's chess robots fight with. */
export const chessAi=s=>aiBoost(aiLevel(s),aiProgress(s));
/** M7.2 cups: a raid on a player offers win cups for 3★ (a third a star) and costs lose cups at 0★; more against a
 * stronger farm. The server works the offer out from both farms' cups and puts it into the raid target. */
export function cupOffer(me,op){const d=(op??0)-(me??0),c=(v,a,b)=>Math.max(a,Math.min(b,Math.round(v)));
  return{win:c(CUPS.win+d/CUPS.winDiv,CUPS.winMin,CUPS.winMax),lose:c(CUPS.lose-d/CUPS.loseDiv,CUPS.loseMin,CUPS.loseMax)};}
/** The league of a cup count: index into catalogue.cups.leagues and the division (3 → 1) inside it, null for the top league. */
export function league(cups,L=CUPS.leagues){let i=0;while(i+1<L.length&&cups>=L[i+1].min)i++;if(i===L.length-1)return{i,div:null,min:L[i].min,next:null};
  const span=(L[i+1].min-L[i].min)/3,div=3-Math.max(0,Math.min(2,Math.floor((cups-L[i].min)/span)));return{i,div,min:L[i].min,next:L[i+1].min};}
/** The chess league of a rating (catalogue.chess.leagues), in the same shape as the cups league. */
export const chessLeague=rating=>league(rating,C.chess.leagues);
/** Bot raids are available only below Silver, the same boundary as bot cup rewards. */
export const raidBotsAllowed=s=>(s.pvp?.cups??0)<CUPS.botMax;
/** CC a raid can take from: what the farm mined and still holds; bought and gifted CC stay safe. */
// E02 (26.10.2026): spending takes the mined CC first, so the mined counter never runs above the balance
const keepMined=s=>{if(s.raid&&finite(s.raid.mined))s.raid.mined=Math.max(0,Math.min(s.raid.mined,s.cc));};
export const raidBase=s=>Math.max(0,Math.min(s.cc,s.raid?.mined??0));
/** New CC a won raid adds to its loot (catalogue.cups.bonus): by the raider's league and stars, more along a win streak.
 * streak is the streak the win makes (the current one + 1 before the raid). */
export function raidBonus(s,stars,streak=(s.pvp?.streak??0)+1){const B=CUPS.bonus;if(stars<1)return 0;
  const h=B.h[league(s.pvp?.cups??0).i]??B.h[0],k=1+B.streak*Math.min(B.streakMax,Math.max(0,streak-1));
  return Math.max(B.min,Math.floor(metrics(s,{shift:true}).net*h*stars/3*k));}
/** M7.1: the lab as a raid sees it; the server snapshots it on raid.start (the farm is under one raid at a time).
 * A rack's weight in the loot is its compute, its GPU tiers only colour the drawing. */
export const raidField=s=>{const lv=k=>s.def?.lv[k]??1,traps=objects(s,'honey').map(o=>({i:o.i,j:o.j,L:lv('honey')}));
  // the defence carries its kind's level; honeypots are no machines in a raid but traps hidden on their cells
  return{dc:s.dc,objs:s.objs.filter(o=>o.k!=='honey').map(o=>({id:o.id,k:o.k,i:o.i,j:o.j,r:o.r,...(o.L?{L:o.L}:DKINDS.includes(o.k)?{L:lv(o.k)}:{}),...(o.k==='rack'?{w:Math.round(rackBase(s,o)*100)/100,g:o.gpus.map(g=>g.t)}:{})})),...(traps.length?{traps}:{})};};
export function createState(now,settings={},seasonAnchor=Math.floor(now/SEASON.dayMs)*SEASON.dayMs){
  check(finite(now),'INVALID_TIME');
  const s={version:LAB_VERSION,epoch:LAB_EPOCH,createdAt:now,lastAt:now,activeSeconds:0,offlineH:0,rng:0x35c0ffee,
    rackBody:true,cc:K.startCc,hs:0,usdg:K.startUsdg,tp:0,train:.3,dc:0,gameH:0,speed:60,shiftUntil:0,shiftLvl:0,ctech:0,tar:0,cpPacks:0,starter:false,
    setupStep:0,daily:{lastClaimAt:null,streak:0,total:0},season:freshSeason(seasonAnchor,now),
    // the starter machines keep off the outer row (edgeCell, 26.10.2026): it is the raiders' landing strip
    objs:[{id:2,k:'power',i:1,j:1,r:1,L:1,spent:90},{id:3,k:'cool',i:1,j:3,r:1,L:1,spent:90},
      {id:4,k:'holo',i:5,j:3,r:0},{id:5,k:'term',i:7,j:5,r:3}],
    nid:6,inv:[],skins:[],techSkin:'std',hwOff:{},packs:{},packProgression:false,lv:{gpu:0,rack:0,power:0,cool:0},slots:{rack:0,power:0,cool:0},boost:{power:0,cool:0},ic:false,autoShift:false,starterOffer:false,bot:null,orders:[],tpBoostUntil:0,consumables:freshConsumables(now),wheel:freshWheel(),store:freshStore(),pvp:freshPvp(),raid:freshRaid(),
    q:0,flags:{},pos:[21,27],help:true,
    technician:{x:21,z:27,mode:'idle',path:[],speed:14,control:null},nextIncidentAt:null,tutorialIncidentAt:null,
    repairJob:null,repairSerial:0,repairReceipts:[],match:null,arenaOffer:null,arenaOfferSerial:0,
    settings:{locale:settings.locale??'en',musicBps:settings.musicBps??2500,effectsBps:settings.effectsBps??3500,reducedMotion:settings.reducedMotion??false,
      ...(settings.walletPreferences ? {walletPreferences:clone(settings.walletPreferences)} : {})}};
  s.army=freshArmy(s);s.chess=freshChess();s.def=freshDef();validateState(s);return s;
}
function jsonSafe(value,depth=0){check(depth<64,'INVALID_STATE');if(value===null)return;
  if(typeof value==='number'){check(Number.isFinite(value),'INVALID_STATE');return;}
  if(['string','boolean'].includes(typeof value))return;
  check(typeof value==='object'&&value!==null,'INVALID_STATE');
  check(Object.getPrototypeOf(value)===Object.prototype||Array.isArray(value),'INVALID_STATE');
  for(const [k,v] of Object.entries(value)){check(!['__proto__','constructor','prototype'].includes(k),'INVALID_STATE');jsonSafe(v,depth+1);}
}
export function validateState(s){
  check(s&&s.version===LAB_VERSION&&s.epoch===LAB_EPOCH,'INVALID_STATE_VERSION');jsonSafe(s);
  for(const key of ['lastAt','activeSeconds','cc','hs','usdg','tp','gameH','shiftUntil','tpBoostUntil'])check(finite(s[key]),'INVALID_STATE',{key});
  check(finite(s.createdAt)&&s.createdAt<=s.lastAt,'INVALID_STATE');
  // Absent fields are accepted for historical saves, and filled by advance().
  if(s.setupStep!==undefined)check(integer(s.setupStep,0,2),'INVALID_STATE');
  if(s.daily!==undefined){const d=s.daily;check(d&&integer(d.streak,0,7)&&integer(d.total)&&
    (d.lastClaimAt===null?d.total===0&&d.streak===0:finite(d.lastClaimAt)&&d.lastClaimAt<=s.lastAt&&d.total>0&&d.streak>0),'INVALID_STATE');}
  if(s.daily?.series!==undefined)check(integer(s.daily.series,1),'INVALID_STATE');
  if(s.season!==undefined)check(validateSeason(s.season),'INVALID_STATE',{key:'season'});
  if(s.consumables!==undefined)check(validConsumables(s.consumables),'INVALID_STATE',{key:'consumables'});
  if(s.wheel!==undefined)check(validWheel(s.wheel),'INVALID_STATE',{key:'wheel'});
  if(s.store!==undefined)check(validStore(s.store),'INVALID_STATE',{key:'store'});
  if(s.packProgression!==undefined)check(typeof s.packProgression==='boolean','INVALID_STATE',{key:'packProgression'});
  if(s.firstDrop!==undefined){const drop=s.firstDrop;check(drop&&integer(drop.balance)&&integer(drop.serial)&&integer(drop.tgeCents)&&drop.packs&&typeof drop.packs==='object'&&!Array.isArray(drop.packs)&&
    Object.entries(drop.packs).every(([id,p])=>FIRST_DROP_TIERS.some(t=>t.id===id)&&p&&integer(p.id,1,drop.serial)&&
      (id==='bronze'?integer(p.version,3,FIRST_DROP_VERSION)&&p.price===0:p.version===undefined||integer(p.version,1,FIRST_DROP_VERSION)&&integer(p.price,1))&&
      (p.seed===undefined||integer(p.seed,0,2147483646))&&(p.rewards===undefined||Array.isArray(p.rewards)&&p.rewards.length===firstDropRewardCount(id,p.version??1))),'INVALID_STATE',{key:'firstDrop'});}
  check(finite(s.offlineH,0,48)&&integer(s.arenaOfferSerial),'INVALID_STATE');
  check(integer(s.dc,0,5)&&integer(s.ctech,0,4)&&integer(s.tar,0,3)&&integer(s.shiftLvl,0,4)&&integer(s.q,0,9),'INVALID_STATE');
  check([1,60,600].includes(s.speed)&&finite(s.train,0,.8)&&integer(s.cpPacks)&&integer(s.rng,0,0xffffffff),'INVALID_STATE');
  for(const key of ['starter','ic','autoShift','help'])check(typeof s[key]==='boolean','INVALID_STATE',{key});
  if(s.starterOffer!==undefined)check(typeof s.starterOffer==='boolean','INVALID_STATE',{key:'starterOffer'});
  if(s.frost!==undefined)check(typeof s.frost==='boolean','INVALID_STATE',{key:'frost'});
  if(s.rackBody!==undefined)check(s.rackBody===true,'INVALID_STATE',{key:'rackBody'});
  if(s.frostSkin!==undefined)check(s.frost===true&&F.skins.includes(s.frostSkin),'INVALID_STATE',{key:'frostSkin'});
  if(s.lv!==undefined)check(Object.keys(P.kinds).every(k=>integer(s.lv?.[k],0,P.kinds[k]))&&Object.keys(P.slot).every(k=>integer(s.slots?.[k]))&&['power','cool'].every(k=>integer(s.boost?.[k],0,P.boostP.length)),'INVALID_STATE',{key:'lv'});
  check(Array.isArray(s.orders)&&s.orders.length<=64&&s.orders.every(x=>typeof x==='string'),'INVALID_STATE',{key:'orders'});
  check(s.bot===null||(s.bot&&typeof s.bot.on==='boolean'&&finite(s.bot.spent)&&['shift','fix','service'].every(k=>integer(s.bot.n?.[k]))&&validBotCare(s.bot)),'INVALID_STATE',{key:'bot'});
  check(Array.isArray(s.objs)&&Array.isArray(s.inv)&&Array.isArray(s.skins)&&integer(s.nid,1),'INVALID_STATE');
  const ids=new Set(), superKinds=new Set();
  for(const o of s.objs){check(integer(o.id,1)&&o.id<s.nid&&!ids.has(o.id),'INVALID_STATE');ids.add(o.id);
    check(['rack','power','cool','holo','term',...DKINDS].includes(o.k)&&integer(o.i)&&integer(o.j)&&integer(o.r,0,3),'INVALID_STATE');
    if(DKINDS.includes(o.k))check(finite(o.spent),'INVALID_STATE');
    if(['rack','power','cool'].includes(o.k))check(integer(o.L,1)&&finite(o.spent),'INVALID_STATE');
    if(o.superUnit!==undefined){check(o.superUnit===true&&['power','cool'].includes(o.k)&&o.L===1&&o.spent===0&&!superKinds.has(o.k),'INVALID_STATE',{key:'superUnit'});superKinds.add(o.k);}
    if(o.k==='rack'){check(finite(o.cond,0,100)&&Array.isArray(o.gpus)&&o.gpus.length<=sleds(o.L)&&o.L<=25,'INVALID_STATE');
      check(typeof o.alarm==='boolean','INVALID_STATE');
      if(o.alarm)check(finite(o.alarmAt)&&o.alarmAt<=s.activeSeconds,'INVALID_STATE');o.gpus.forEach(g=>validateGpu(g));}
    check(fits(s,o.i,o.j,o.k,o.id,false),'INVALID_OCCUPANCY',{id:o.id});
  }
  if(s.frostObjs!==undefined){check(s.frost===true&&Array.isArray(s.frostObjs),'INVALID_STATE',{key:'frostObjs'});const cells=new Set(),[W,D]=F.grid;
    for(const o of s.frostObjs){check(integer(o.id,1)&&o.id<s.nid&&!ids.has(o.id)&&o.k==='rack'&&integer(o.i,0,W-1)&&integer(o.j,0,D-1)&&!cells.has(o.i+','+o.j)&&o.r===0&&integer(o.L,1)&&finite(o.spent),'INVALID_STATE',{key:'frostObjs'});
      ids.add(o.id);cells.add(o.i+','+o.j);if(o.k==='rack'){check(o.cond===100&&o.alarm===false&&Array.isArray(o.gpus)&&o.gpus.length<=sleds(o.L)&&o.L<=25,'INVALID_STATE',{key:'frostObjs'});o.gpus.forEach(g=>validateGpu(g));}}
    check(s.frostObjs.length<=F.limit.rack,'INVALID_STATE',{key:'frostObjs'});}
  s.inv.forEach(validateGpu);check(objects(s,'term').length===1&&objects(s,'holo').length===1,'INVALID_STATE');
  check(integer(s.repairSerial)&&Array.isArray(s.repairReceipts)&&s.repairReceipts.length<=64,'INVALID_STATE');
  check(s.technician&&finite(s.technician.x)&&finite(s.technician.z)&&Array.isArray(s.technician.path)&&[10,14,17].includes(s.technician.speed)&&['idle','walk','run','repair'].includes(s.technician.mode),'INVALID_STATE');
  const control=s.technician.control;
  // Pre-control v1 saves remain valid. Only the server issues the lease time.
  if(control!=null){check(control&&finite(control.x,-1,1)&&finite(control.z,-1,1)&&typeof control.run==='boolean'&&finite(control.until),'INVALID_STATE');
    const magnitude=Math.hypot(control.x,control.z);check(magnitude>1e-9&&magnitude<=1+1e-9&&s.technician.path.length===0&&s.technician.speed===(control.run?17:10),'INVALID_STATE');}
  check(s.technician.path.every(p=>Array.isArray(p)&&p.length===2&&finite(p[0])&&finite(p[1])&&!blocked(s,p[0],p[1])),'INVALID_POSITION');
  check(s.pos?.length===2&&s.pos[0]===s.technician.x&&s.pos[1]===s.technician.z,'INVALID_STATE');
  check(!blocked(s,s.technician.x,s.technician.z),'INVALID_POSITION');
  check(['std',...C.skins.map(x=>x.tech)].includes(s.techSkin),'INVALID_STATE');
  check(s.skins.every(x=>C.skins.some(y=>y.id===x))&&new Set(s.skins).size===s.skins.length,'INVALID_STATE');
  check(s.techSkin==='std'||s.skins.some(x=>C.skins.find(y=>y.id===x).tech===s.techSkin),'INVALID_STATE');
  check(s.settings&&['en'].includes(s.settings.locale)&&integer(s.settings.musicBps,0,10000)&&integer(s.settings.effectsBps,0,10000)&&typeof s.settings.reducedMotion==='boolean','INVALID_SETTINGS');
  check(integer(s.pvp.rx)&&integer(s.pvp.fast)&&finite(s.pvp.rs)&&finite(s.pvp.rq),'INVALID_STATE');
  const R=s.raid;check(R&&integer(R.day)&&integer(R.n,0,K.raidDaily)&&finite(R.mined,0)&&Array.isArray(R.log)&&R.log.length<=8&&R.log.every(x=>x&&typeof x.id==='string'&&typeof x.by==='string'&&x.by.length<=40&&finite(x.cc,0)&&finite(x.at)),'INVALID_STATE',{key:'raid'});
  for(const key of ['w','l','d','streak','best','n'])check(integer(s.pvp[key]),'INVALID_STATE');
  if(s.pvp.cups!==undefined)check(integer(s.pvp.cups)&&integer(s.pvp.cupsBest)&&s.pvp.cupsBest>=s.pvp.cups,'INVALID_STATE',{key:'cups'});
  if(s.chess!==undefined){const c=s.chess;check(c&&integer(c.rating)&&integer(c.best)&&c.best>=c.rating&&integer(c.runs)&&integer(c.rounds)&&integer(c.day)&&integer(c.paid,0,H.reward.runs)&&
    Array.isArray(c.hist)&&c.hist.length<=8&&(c.run===null||validRun(c.run)),'INVALID_STATE',{key:'chess'});}
  if(s.army!==undefined){const a=s.army;check(a&&UNITS.every(k=>integer(a.camp?.[k],0,500)&&integer(a.lv?.[k],1,A.lvMax)&&integer(a.tier?.[k],0,A.tiers.length-1))&&integer(a.lv?.emp,1,A.empMax)&&
    (a.spells===undefined||validSpells(a.spells))&&Array.isArray(a.q)&&a.q.length<=200&&a.q.every(k=>UNITS.includes(k))&&finite(a.at)&&integer(a.rush)&&(a.keep===undefined||Array.isArray(a.keep)&&a.keep.every(k=>UNITS.includes(k)))&&(a.auto===undefined||typeof a.auto==='boolean')&&
    (a.preset===undefined||a.preset&&typeof a.preset==='object'&&Object.keys(a.preset).every(k=>UNITS.includes(k)&&integer(a.preset[k],0,500)))&&
    (a.deck===undefined||a.deck&&typeof a.deck==='object'&&!Array.isArray(a.deck)&&UNITS.every(k=>integer(a.deck[k],0,500))&&Object.keys(a.deck).every(k=>UNITS.includes(k)))&&
    (a.loadout===undefined||a.loadout&&typeof a.loadout==='object'&&!Array.isArray(a.loadout)&&Object.keys(a.loadout).every(k=>UNITS.includes(k)&&integer(a.loadout[k],0,500))),'INVALID_STATE',{key:'army'});}
  if(s.def!==undefined)check(s.def&&DKINDS.every(k=>integer(s.def.lv?.[k],1,DEF.lvMax)),'INVALID_STATE',{key:'def'});
  check(Array.isArray(s.pvp.hist)&&s.pvp.hist.length<=8,'INVALID_STATE');
  for(const t of [s.nextIncidentAt,s.tutorialIncidentAt])check(t===null||finite(t),'INVALID_STATE');
  if(s.repairJob){const j=s.repairJob;check(s.objs.some(o=>o.id===j.rackId&&o.k==='rack'),'INVALID_STATE');check(typeof j.id==='string'&&finite(j.cost)&&finite(j.pct,0,100)&&finite(j.startAt)&&j.dueAt===j.startAt+3000&&['emergency','wear'].includes(j.kind),'INVALID_STATE');}
  if(s.match)validateMatch(s.match);
  if(s.arenaOffer)check(typeof s.arenaOffer.id==='string'&&integer(s.arenaOffer.seed,0,2147483647)&&integer(s.arenaOffer.op.lvl,0,9)&&finite(s.arenaOffer.op.prog,0,1)&&finite(s.arenaOffer.op.ratio,0),'INVALID_ARENA');
  for(const v of Object.values(metrics(s)))if(typeof v==='number')check(Number.isFinite(v),'INVALID_STATE');
  return true;
}
function validateGpu(g){check(g&&integer(g.t,0,5)&&integer(g.L,1,P.gpuMax)&&(g.ser===undefined?g.no===undefined:seriesOf(g.ser)&&(g.no===undefined||integer(g.no,1))),'INVALID_GPU');}
const size=k=>k==='holo'?[2,2]:[1,1];
function fits(s,i,j,k,exclude=null,avoidTechnician=true){
  const [w,d]=size(k),[W,D]=C.grid[s.dc];if(!integer(i)||!integer(j)||i+w>W||j+d>D)return false;
  if(j===0&&i+w>W-(s.dc===2?2:1))return false;
  if(s.objs.some(o=>{if(o.id===exclude)return false;const [a,b]=size(o.k);return i<o.i+a&&i+w>o.i&&j<o.j+b&&j+d>o.j;}))return false;
  if(avoidTechnician&&rectDistance({i,j,k},s.technician.x,s.technician.z)<K.technicianRadius)return false;
  return true;
}
/** The outer row of the floor stays free (decided by the user 26.10.2026): a raider always has somewhere to land.
 * Only new places and moves are refused; machines standing there from before stay valid. */
export const edgeCell=(s,i,j,k)=>{const [w,d]=size(k),[W,D]=C.grid[s.dc];return i<=0||j<=0||i+w>=W||j+d>=D;};
// Advisory placement uses the same occupied cells, doorway, outer row and technician radius
// as the authoritative mutation. It never purchases or changes state.
export const canPlace=(s,i,j,k)=>fits(s,i,j,k)&&!edgeCell(s,i,j,k);
export const canMove=(s,id,i,j)=>{const o=s.objs.find(x=>x.id===id);return !!o&&!busyRack(s,o)&&fits(s,i,j,o.k,o.id)&&!edgeCell(s,i,j,o.k);};
const blocked=isMotionBlocked;
function rng(s){s.rng=(s.rng+0x6d2b79f5)>>>0;let t=Math.imul(s.rng^(s.rng>>>15),1|s.rng);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;}
function localRng(seed){const holder={rng:seed>>>0};return()=>rng(holder);}
// pace: game seconds per real second for this stretch (slower only off shift while away)
function integrate(s,h,events,pace=s.speed,clock=s.lastAt){
  while(h>1e-9){botWork(s,events,clock);let dt=Math.min(h,.25);for(const boundary of [s.shiftUntil,s.tpBoostUntil]){const left=boundary-s.gameH;if(left>1e-9&&left<dt)dt=left;}
    const careLeft=((s.bot?.care?.until??0)-clock)*pace/3600000;if(careLeft>1e-9&&careLeft<dt)dt=careLeft;
    const boostLeft=((s.consumables?.trainingUntil??0)-clock)*pace/3600000;if(boostLeft>1e-9&&boostLeft<dt)dt=boostLeft;
    h-=dt;const r=metrics(s,{at:clock});clock+=dt*3600000/pace;s.gameH+=dt;keepMined(s);if(r.base<=0)continue;
    s.cc+=r.net*dt;if(r.net>0)s.raid.mined+=r.net*dt;else keepMined(s);if(s.speed===K.poolSpeed)s.hs+=r.hash*dt*3600/pace;if(!capped(s)){s.tp+=r.tp*dt;if(!s.ic)s.tp=Math.min(s.tp,C.ai[7].tp);}
    for(const o of objects(s,'rack'))if(working(o)){o.cond=Math.max(0,o.cond-r.wear*dt);if(aiLevel(s)>=5&&o.cond<80)o.cond=80;}
  }
}
function questOkay(s){if(s.setupStep<2)return false;return [()=>s.flags.shift,()=>s.objs.some(o=>o.gpus?.some(g=>g.L>=5)),()=>count(s,'rack')>=2,
  ()=>objects(s,'rack').filter(o=>o.gpus.length).length>=2,()=>s.flags.fixed,
  ()=>objects(s,'power').some(o=>o.L>=3)||count(s,'power')>=2,()=>s.dc>=1,()=>aiLevel(s)>=1,()=>aiLevel(s)>=2][s.q]?.();}
function quests(s,events){while(s.q<9&&questOkay(s)){const index=s.q,reward=C.quests[index].rw;s.cc+=reward;s.q++;events.push({type:'quest.completed',index,reward});
  if(s.q===4)s.tutorialIncidentAt=s.activeSeconds+8;
  if(s.q===9){s.tutorialIncidentAt=null;s.nextIncidentAt=s.activeSeconds+incidentDelay(s);}}}
// Overheat incidents follow the cooling reserve at full shift load (decided 16.10.2026): with 25%+
// spare cooling they come every 4–8 active minutes, an overheated farm keeps 70–140 s, linear between.
export function incidentDelay(s){const m=metrics(s,{shift:true}),r=m.heat>0?m.cl/m.heat:Infinity,k=Math.max(0,Math.min(1,(r-1)/(K.incidentReserve-1)));
  const lo=K.incidentMin+(K.incidentCoolMin-K.incidentMin)*k,hi=K.incidentMax+(K.incidentCoolMax-K.incidentMax)*k;return lo+rng(s)*(hi-lo);}
function incident(s,events,tutorial=false){
  if(objects(s,'rack').some(o=>o.alarm))return;
  const candidates=objects(s,'rack').filter(working);if(!candidates.length)return;
  const o=candidates[Math.floor(rng(s)*candidates.length)];o.alarm=true;o.alarmAt=s.activeSeconds;o.tutorialAlarm=tutorial;
  events.push({type:'rack.incident',rackId:o.id,tutorial});
}
/* Robot helper "Beep", bought once for 20 USDG with 7 real days of care.
 * Existing owners and pre-M10 orders retain lifetime care. It works inside every advance,
 * online or offline: keeps shifts running, services worn racks and fixes
 * overheats (never the tutorial one) for the same CC a player pays. */
const freshBot=(now,version=1)=>({on:true,spent:0,n:{shift:0,fix:0,service:0},...(version===0?{}:{care:{until:now+BOT_SERVICE.includedDays*BOT_SERVICE.dayMs}})});
const botOn=(s,at=s.lastAt)=>botServiceStatus(s,at).running;
const busyRack=(s,o)=>!!(s.repairJob&&s.repairJob.rackId===o.id);
const emergencyCost=(s,o)=>Math.max(.13*rackBase(s,o),.01);
function botWork(s,events,at=s.lastAt){
  if(!botOn(s,at))return;const b=s.bot;
  if(!onShift(s)){s.shiftUntil=s.gameH+shiftLength(s);s.flags.shift=true;b.n.shift++;
    if(s.q===4&&s.tutorialIncidentAt===null&&!objects(s,'rack').some(o=>o.alarm))s.tutorialIncidentAt=s.activeSeconds+8;}
  for(const o of objects(s,'rack')){if(o.alarm||o.cond>=K.botServiceAt||busyRack(s,o))continue;
    const per=emergencyCost(s,o),pct=Math.min(100-o.cond,Math.floor(s.cc/per));if(pct<=0)continue;
    s.cc-=pct*per;b.spent+=pct*per;o.cond=Math.min(100,o.cond+pct);if(o.cond>99.5)o.cond=100;b.n.service++;}
}
// During play an overheat waits botFixSeconds, so the player can still race Beep for the fast-fix bonus.
const botDue=(s,o,now)=>o.alarm&&!o.tutorialAlarm&&!busyRack(s,o)&&(now||s.activeSeconds-o.alarmAt>=K.botFixSeconds-1e-9);
function botFix(s,events,now=false,at=s.lastAt){
  if(!botOn(s,at))return;
  for(const o of objects(s,'rack'))if(botDue(s,o,now)){const cost=emergencyCost(s,o);if(s.cc<cost)continue;
    const pct=Math.max(0,Math.min(100-o.cond,Math.floor((s.cc-cost)/cost))),paid=cost*(1+pct);
    s.cc-=paid;s.bot.spent+=paid;o.alarm=false;o.cond=Math.min(100,o.cond+pct);if(o.cond>99.5)o.cond=100;s.bot.n.fix++;events?.push({type:'bot.fixed',rackId:o.id,cost:paid});}
}
function botClock(s,at=s.lastAt){if(!botOn(s,at))return null;let t=null;
  for(const o of objects(s,'rack'))if(o.alarm&&!o.tutorialAlarm&&!busyRack(s,o)){const due=o.alarmAt+K.botFixSeconds;if(due>s.activeSeconds+1e-9&&(t===null||due<t))t=due;}return t;}
// v1 saves predate USDG and the robot. 1 demo ETH = 1000 USDG, so stake .001 ETH becomes 1 USDG.
function migrate(s){
  if(s.consumables===undefined)s.consumables=freshConsumables(s.lastAt);
  if(s.wheel===undefined)s.wheel=freshWheel();
  if(s.store===undefined)s.store=freshStore();
  // New-player setup must never clear or restart an existing laboratory.
  if(s.setupStep===undefined)s.setupStep=2;
  if(s.daily===undefined)s.daily={lastClaimAt:null,streak:0,total:0};
  if(s.usdg===undefined&&typeof s.eth==='number'){s.usdg=Math.round(s.eth*1e5)/100;delete s.eth;
    if(s.pvp){for(const k of ['net','fee'])if(typeof s.pvp[k]==='number')s.pvp[k]*=1000;if(Array.isArray(s.pvp.hist))for(const h of s.pvp.hist)if(typeof h.st==='number')h.st*=1000;}
    if(s.match&&typeof s.match.stake==='number')s.match.stake*=1000;}
  if(s.bot===undefined)s.bot=null;
  if(s.orders===undefined)s.orders=[];
  if(s.pvp&&s.pvp.rx===undefined){s.pvp.rx=0;s.pvp.fast=0;}
  if(s.pvp&&s.pvp.rs===undefined){s.pvp.rs=0;s.pvp.rq=0;}
  // The per-player DP against a simulated network is replaced by the shared $DOLLAIR pool (pool.js).
  if(s.hs===undefined){s.hs=0;delete s.dp;}
  // Racks no longer need power/data cables: every rack works as soon as it holds a GPU.
  if(Array.isArray(s.objs))for(const o of s.objs)if(o.k==='rack'){delete o.powerConnected;delete o.dataConnected;delete o.cables;delete o.unplugged;}
  if(s.bot?.n)delete s.bot.n.wire;
  // Paid progression came later: steps a farm has already passed and buildings over the free limit stay
  // its own, as if bought (decided by the user 21.10.2026).
  if(s.lv===undefined&&Array.isArray(s.objs)){const top=k=>Math.max(0,...(k==='gpu'?[...objects(s,'rack').flatMap(o=>o.gpus),...(s.inv??[])]:objects(s,k)).map(o=>o.L));
    s.lv=Object.fromEntries(Object.keys(P.kinds).map(k=>[k,Math.min(P.kinds[k],P.steps.filter(L=>L<=top(k)).length)]));s.boost={power:0,cool:0};s.slots={rack:0,power:0,cool:0};
    for(const k of Object.keys(P.slot))s.slots[k]=Math.max(0,count(s,k)-buildLimit(s,k));}
  // M7: the arena no longer plays for USDG. Stakes still out come back to the arena balance (a host's open
  // challenges, a match not yet settled), the stake fields go, and raids start with nothing mined yet.
  if(s.raid===undefined){const p=s.pvp??(s.pvp=freshPvp());for(const w of p.waiting??[])if(!w.chain)s.usdg+=w.st;
    const m=s.match;if(m&&(m.mode==='pvp'||m.stake>0)){if(!m.settled&&!m.chain)s.usdg+=m.stake;s.match=null;}
    for(const h of p.hist??[])if(h.r==='wait')h.r='r';
    for(const k of ['net','fee','stake','waiting'])delete p[k];for(const k of ['pvpDay','pvpDayN','pvpDayNet'])delete s[k];s.raid=freshRaid();}
  // M7.2: every farm gets a factory with a full first army and starts on no cups; extra raids bought in M9 become
  // instant armies (raids have no daily limit any more)
  if(s.army===undefined&&Array.isArray(s.objs)){s.army=freshArmy(s);s.army.rush=s.consumables?.credits??0;if(s.consumables)s.consumables.credits=0;}
  // wave 1 (24.10.2026): a saved factory gets the new robot kinds empty, at level 1 and rusty
  if(s.army){s.army.spells??=[...C.breach.spells.default];for(const k of UNITS){s.army.camp[k]??=0;s.army.lv[k]??=1;s.army.tier[k]??=s.packProgression?A.tiers.length-1:0;}}
  if(s.pvp&&s.pvp.cups===undefined){s.pvp.cups=0;s.pvp.cupsBest=0;}
  if(s.chess===undefined)s.chess=freshChess();
  // the defence and the robot ladder (24.10.2026): a saved farm keeps open the robot kinds it already had or levelled
  if(s.def===undefined){s.def=freshDef();if(s.army){const keep=UNITS.filter(k=>aiLevel(s)<A.ai[k]&&(s.army.camp[k]>0||s.army.lv[k]>1||s.army.q.includes(k)));if(keep.length)s.army.keep=keep;}}
  // E01 (26.10.2026): racks saved before counted their GPUs in spent; a sale refunds at most half the body's cost
  if(s.rackBody===undefined&&Array.isArray(s.objs)){for(const o of [...s.objs,...(Array.isArray(s.frostObjs)?s.frostObjs:[])])if(o?.k==='rack'&&finite(o.spent)&&integer(o.L,1))o.spent=Math.min(o.spent,rackBodyCap(s,o));s.rackBody=true;}
  return s;
}
/** Most CC a rack's body (placement and levels, no GPUs) can have cost: the price of the next rack, which no earlier
 * rack cost more than, plus every level step. Audit E01 (26.10.2026): a sold rack refunds half its body only. */
const rackBodyCap=(s,o)=>{let n=price(s,'rack');for(let l=1;l<o.L;l++)n+=150*Math.pow(1.42,l-1);return n;};
const cabled=s=>Array.isArray(s.objs)&&s.objs.some(o=>o&&o.k==='rack'&&('cables' in o||'powerConnected' in o));
/** Off-shift pace and offline-budget units per real second: 48 units last 12 real hours at ×60. */
export const offlinePace=s=>s.speed*K.offlineCapH/(K.offlineRealH*K.poolSpeed);
function advanceMotion(s,seconds,startAt,active=true){
  s.technician=advanceTechnician(s.technician,s,{seconds,startAt,active});s.pos=[s.technician.x,s.technician.z];
}
function advanceInternal(s,now,active,events){
  check(finite(now)&&now>=s.lastAt,'INVALID_TIME');check(typeof active==='boolean','INVALID_ARGUMENT');
  const from=s.lastAt;let seconds=(now-from)/1000;s.lastAt=now;
  if(active)s.offlineH=0;
  // The farm keeps the real clock through a match (decided by the user 30.10.2026): the shift, mining and Beep run on,
  // only no new overheats come while the technician is in the arena (active seconds wait, as while away).
  if(s.match){advanceArena(s,events);if(active){advanceMotion(s,0,now,true);botFix(s,events,true,from);
    if(onShift(s)&&metrics(s).cp>0){const real=Math.min(seconds,Math.max(0,s.shiftUntil-s.gameH)*3600/s.speed);recordSeasonWork(s,from,from+real*1000,events,metrics(s,{shift:true}).net,seasonGrant(s,events));}
    integrate(s,seconds*s.speed/3600,events,s.speed,from);quests(s,events);return;}}
  if(!active){advanceMotion(s,0,now,false);botFix(s,events,true,from);const pace=offlinePace(s),h=Math.min(Math.max(0,K.offlineCapH-s.offlineH),seconds*pace/3600);s.offlineH+=h;
    // A started shift uses the same clock and output in the background (02.11.2026).
    // Keep the saved offline budget in its original units so the 12-hour window survives migration.
    let left=h*3600/pace,clock=from;
    while(left>1e-9){botWork(s,events,clock);const shiftH=s.shiftUntil-s.gameH;
      if(shiftH>0&&shiftH<=1e-9){s.gameH=s.shiftUntil;continue;}
      const rate=onShift(s)?s.speed:pace,dt=onShift(s)?Math.min(left,shiftH*3600/rate):left;
      integrate(s,dt*rate/3600,events,rate,clock);
      if(shiftH>0&&Math.abs(s.shiftUntil-s.gameH)<=1e-9)s.gameH=s.shiftUntil;
      clock+=dt*1000;left-=dt;
    }quests(s,events);
    return;}
  // Split at incident clocks so broken racks stop at the event rather than the next request.
  while(seconds>1e-9){const clock=now-seconds*1000;botFix(s,events,false,clock);let dt=seconds;
    const careLeft=((s.bot?.care?.until??0)-clock)/1000;if(careLeft>1e-9)dt=Math.min(dt,careLeft);const alarmClock=s.q<9?s.tutorialIncidentAt:s.nextIncidentAt;
    if(alarmClock!==null&&alarmClock>s.activeSeconds)dt=Math.min(dt,alarmClock-s.activeSeconds);
    const fixClock=botClock(s,clock);if(fixClock!==null)dt=Math.min(dt,fixClock-s.activeSeconds);
    // A passed clock is consumed even if no eligible rack/shift exists.
    if(alarmClock!==null&&alarmClock<=s.activeSeconds+1e-9){
      if(onShift(s))incident(s,events,s.q<9);
      if(s.q<9)s.tutorialIncidentAt=null;else s.nextIncidentAt=s.activeSeconds+incidentDelay(s);
      continue;
    }
    if(onShift(s)&&metrics(s).cp>0){const real=Math.min(dt,Math.max(0,s.shiftUntil-s.gameH)*3600/s.speed);recordSeasonWork(s,now-seconds*1000,now-seconds*1000+real*1000,events,metrics(s,{shift:true}).net,seasonGrant(s,events));}
    integrate(s,dt*s.speed/3600,events,s.speed,now-seconds*1000);advanceMotion(s,dt,now-seconds*1000);s.activeSeconds+=dt;seconds-=dt;quests(s,events);
  }
  const due=s.q<9?s.tutorialIncidentAt:s.nextIncidentAt;
  if(due!==null&&due<=s.activeSeconds+1e-9){if(onShift(s))incident(s,events,s.q<9);if(s.q<9)s.tutorialIncidentAt=null;else s.nextIncidentAt=s.activeSeconds+incidentDelay(s);}
  botFix(s,events);advanceMotion(s,0,now);
}
function unlockPackProgression(s){
  s.packProgression=true;
  for(const [kind,steps] of Object.entries(P.kinds))s.lv[kind]=steps;
  for(const kind of UNITS)s.army.tier[kind]=A.tiers.length-1;
}
export function advance(state,{now,active=false,seasonAnchor,paidPackProgression=false}={}){let s=state;if(s&&typeof s==='object'&&(s.setupStep===undefined||s.daily===undefined||s.usdg===undefined||s.bot===undefined||s.orders===undefined||s.raid===undefined||s.consumables===undefined||s.wheel===undefined||s.store===undefined||s.army===undefined||s.chess===undefined||s.pvp?.cups===undefined||s.pvp?.rx===undefined||s.pvp?.rs===undefined||s.hs===undefined||s.lv===undefined||s.def===undefined||s.rackBody===undefined||s.army&&UNITS.some(k=>s.army.camp?.[k]===undefined)||cabled(s)))s=migrate(clone(s));
  validateState(s);if(s===state)s=clone(state);
  if(s.packProgression===undefined){
    const oldPremiumPack=s.packs.hyper||s.packs.genesis;
    const oldFirstDrop=FIRST_DROP_TIERS.some(tier=>s.firstDrop?.packs[tier.id]&&firstDropUnlocksProgression(tier));
    if(paidPackProgression||oldPremiumPack||oldFirstDrop)unlockPackProgression(s);
    else s.packProgression=false;
  }
  if(!s.season)s.season=freshSeason(seasonAnchor??Math.floor(now/SEASON.dayMs)*SEASON.dayMs,now);const events=[];syncSeason(s,s.lastAt,events,seasonGrant(s,events));advanceInternal(s,now,active,events);syncBotService(s,now,events);syncConsumables(s,now);syncArmy(s,now);syncSeason(s,now,events,seasonGrant(s,events));if(events.some(e=>e.type==='raid.settled'&&e.winner==='me'))recordSeasonGoal(s.season,'care',1,now,events,metrics(s,{shift:true}).net);keepMined(s);validateState(s);return{state:s,result:{advanced:true},events};}

function price(s,kind){check(['rack','power','cool'].includes(kind),'INVALID_ARGUMENT');return Math.round((kind==='rack'?120:90)*Math.pow(kind==='rack'?1.35:1.45,Math.max(0,buildCount(s,kind)+frostObjs(s,kind).length-1)));}
function affordable(s,cost,currency='CC'){check(finite(cost),'PRICE_OVERFLOW');check((currency==='CC'?s.cc:s.usdg)>=cost,'INSUFFICIENT_FUNDS',{currency,cost});}
function repairOffer(s,o){
  const per=Math.max(.13*rackBase(s,o),.01),need=Math.max(0,100-o.cond);
  // An overheat fix also restores the rack's wear in the same visit, as far as the CC left after the fee covers (decided 30.10.2026).
  if(o.alarm){const pct=Math.max(0,Math.min(need,Math.floor((s.cc-per)/per)));return{kind:'emergency',cost:per*(1+pct),per,pct,need,duration:3};}
  const pct=Math.min(need,Math.floor(s.cc/per));check(need>=.5,'REPAIR_NOT_NEEDED');check(pct>0,'INSUFFICIENT_FUNDS',{currency:'CC',cost:per});
  return{kind:'wear',cost:pct*per,per,pct,need,duration:3};
}
// Repair all (asked by the user 30.10.2026): every broken or worn rack at once, without walking, for the sum of the usual
// prices, or free with a "repair-all" warehouse item; never the tutorial overheat, which the technician fixes by hand.
const toRepair=s=>objects(s,'rack').filter(o=>o.alarm?!o.tutorialAlarm:o.cond<99.5);
function repairAll(s,events){const racks=toRepair(s);let fixed=0;
  for(const o of racks){if(o.alarm){o.alarm=false;fixed++;}o.cond=100;}if(fixed)s.flags.fixed=true;
  events.push({type:'racks.repaired',racks:racks.length,fixed});return{racks:racks.length,fixed};}
export function purchasePrices(s){return{rack:price(s,'rack'),power:price(s,'power'),cool:price(s,'cool'),
  gpu:C.gpu.map((g,t)=>{const index=s.inv.findIndex(x=>x.t===t);return{t,cost:index>=0?0:g.c0*10*Math.pow(1.22,gpuCount(s,t)),inventory:index>=0,L:index>=0?Math.min(s.inv[index].L,gpuLevelCap(s)):1,unlocked:t<=s.dc};})};}
function shopItem(s,type,id,grant=false){
  if(type==='shop.upgrade'&&(id==='season'||/^season:s[1-9][0-9]*$/.test(id))){
    check(s.season&&s.lastAt>=s.season.startAt,'SEASON_NOT_STARTED');check(!s.season.premium,'ALREADY_OWNED');
    if(id==='season')check(s.season.endAt-s.lastAt>SEASON.purchaseCutoffMs,'PASS_SALES_CLOSED');else check(id==='season:'+s.season.id,'PASS_EXPIRED');
    return C.upgrades.find(u=>u.id==='season');
  }
  // M7.2: an extra raid paid before the daily limit went (M9 on MAIN) is delivered as an instant army
  if(grant&&type==='shop.upgrade'&&id==='raid-extra')return C.upgrades.find(u=>u.id==='army-rush');
  const rows=type==='shop.pack'?C.packs:type==='shop.upgrade'?C.upgrades:type==='shop.skin'?C.skins:type==='shop.unlock'?C.unlocks:null;check(rows,'UNKNOWN_COMMAND');const item=rows.find(x=>x.id===id);check(item,'ITEM_NOT_FOUND');check(item.p>=0,'ITEM_LOCKED');
  // Level steps and capacity steps are bought in order, once each; slots repeat up to slotMax purchases.
  if(type==='shop.unlock'){const owned=item.kind?s.lv[item.kind]:item.boost?s.boost[item.boost]:item.robot?s.army.tier[item.robot]:null;
    if(owned!==null){check(owned<=item.step,'ALREADY_OWNED');check(owned===item.step,'TECHNOLOGY_ORDER');}else check(s.slots[item.slot]<P.slotMax*P.slot[item.slot],'SLOTS_MAX');return item;}
  check(!(type==='shop.pack'&&s.packs[id])&&!(type==='shop.skin'&&s.skins.includes(id))&&!(type==='shop.upgrade'&&((id==='ic'&&s.ic)||(id==='auto'&&s.autoShift)||(id==='bot'&&s.bot)||(item.frost&&s.frost)||(item.once&&s.starterOffer))),'ALREADY_OWNED');
  if(item.series)check(seriesOwned(s,item.series)<seriesOf(item.series).max,'SERIES_LIMIT',{max:seriesOf(item.series).max});
  if(item.careDays){check(s.bot,'BOT_NOT_OWNED');check(!botServiceStatus(s).lifetime,'BOT_SERVICE_LIFETIME');}
  if(item.effect==='rush'&&!grant)check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');
  if(item.first)check(!s.wheel?.first,'ALREADY_OWNED');
  if(item.effect==='shield')check((s.store?.[supplyKey(item.effect,item.h)]??0)+(item.count??1)<=STORE_MAX,'STORE_FULL');
  if(item.after)check(s.q>=item.after,'OFFER_LOCKED');return item;}
// Shop items can be bought on-chain: the server checks this before it opens a payment order.
/** Audit E03 (26.10.2026): a pack's GPUs against the lab's power, shown before payment. one/all: kW of one gifted GPU
 * and of all of them at the level they install at; max: the most kW the lab's power blocks give with the slots and
 * level steps open after the pack (null when no level step limits it); frost: permafrost racks need no power. */
export function packPower(s,id,priceCents){const item=C.packs.find(x=>x.id===id);check(item,'ITEM_NOT_FOUND');const t={...s,packs:{...s.packs,[id]:true},dc:Math.max(s.dc,item.dc)};
  const L=Math.min(item.gpu[1],gpuLevelCap(t)),one=tierKw(item.gpu[0],L),cap=packUnlocksProgression(id,priceCents??item.p)?Infinity:levelCap(t,'power');
  return{one,all:one*item.gpu[2],n:item.gpu[2],max:Number.isFinite(cap)?buildLimit(t,'power')*powerCapacity(cap)*capacityBonus(t,'power'):null,frost:!!(item.frost||s.frost)};}
export function purchasable(s,type,id){if(s.lv===undefined||s.army===undefined)s=migrate(clone(s));try{const item=shopItem(s,type,id);return{ok:true,item,cents:item.p};}catch(e){if(!(e instanceof LabError))throw e;return{ok:false,reason:e.code};}}
function grantItem(s,type,item,events,botServiceVersion=1,serial,priceCents=item.p){
  if(type==='shop.pack'){s.packs[item.id]=true;s.cc+=item.cc;for(let i=0;i<item.gpu[2];i++)s.inv.push({t:item.gpu[0],L:item.gpu[1]});s.dc=Math.max(s.dc,item.dc);if(item.ct)s.ctech=Math.max(s.ctech,item.ct);if(item.tar)s.tar=Math.max(s.tar,item.tar);if(item.ic)s.ic=true;if(item.id==='garage')s.starter=true;else s.cpPacks++;for(const k of item.skins??[])if(!s.skins.includes(k))s.skins.push(k);if(item.frost)s.frost=true;if(packUnlocksProgression(item.id,priceCents))unlockPackProgression(s);}
  else if(type==='shop.upgrade'&&item.spins){if(item.first)s.wheel.first=1;else s.wheel.credits+=item.spins;events.push({type:'wheel.credited',spins:item.spins,first:!!item.first,credits:s.wheel.credits});}
  else if(type==='shop.upgrade'){if(item.careDays){s.bot.care.until=Math.max(s.lastAt,s.bot.care.until)+item.careDays*BOT_SERVICE.dayMs;s.bot.on=true;botWork(s,events);events.push({type:'bot.service.renewed',days:item.careDays,until:s.bot.care.until});}
    // the warehouse (29.10.2026): an instant army, a supply and an accelerator wait there until the player uses them
    else if(item.effect==='rush'){s.army.rush++;events.push({type:'army.stored',credits:s.army.rush});}
    else if(item.series)grantSeries(s,item.series,serial,events);
    else if(item.effect==='repair')storeAdd(s,'repair-all',1,events);else if(item.effect)storeAdd(s,supplyKey(item.effect,item.h),item.count??1,events);if(item.repair)storeAdd(s,'repair-all',item.repair,events);if(item.id==='season'){s.season.premium=true;events.push({type:'season.pass.activated',season:s.season.id});}if(item.id==='ic')s.ic=true;if(item.id==='auto')s.autoShift=true;if(item.frost)s.frost=true;if(item.id==='accel'||item.accel)storeAdd(s,'accel-'+accelHours,1,events);if(item.slot)for(const k of item.slot)s.slots[k]+=P.slot[k];if(item.once)s.starterOffer=true;if(item.id==='kit')s.cc+=12*Math.max(metrics(s,{shift:true}).net,1);if(item.id==='bot'){s.bot=freshBot(s.lastAt,botServiceVersion);botWork(s,events);}}
  else if(type==='shop.unlock'){if(item.kind)s.lv[item.kind]++;else if(item.boost)s.boost[item.boost]++;else if(item.robot)s.army.tier[item.robot]++;else s.slots[item.slot]+=P.slot[item.slot];}
  else{s.skins.push(item.id);s.techSkin=item.tech;}refreshPath(s);
}
/** M14: the best tier the room allows at the level of the best GPU the player has (at least minL), within the level caps. */
export const seriesGpu=(s,id)=>{const best=Math.max(0,...allGpus(s).map(g=>g.L));return{t:s.dc,L:Math.max(1,Math.min(Math.max(seriesOf(id).minL,best),gpuLevelCap(s),levelCap(s,'gpu'))),ser:id};};
function grantSeries(s,id,no,events){const gpu={...seriesGpu(s,id),...(no?{no}:{})};s.inv.push(gpu);events.push({type:'gpu.series.granted',series:id,...gpu});}
function gpuInstallQuote(s,p){
  const rack=anyObject(s,p.rackId,'rack'),site=siteOf(s,rack),n=p.count===undefined?1:p.count;
  check(integer(p.t,0,C.gpu.length-1)&&integer(n,1,sleds(25)),'INVALID_ARGUMENT');
  check(p.t<=s.dc,'ROOM_LOCKED');check(rack.gpus.length+n<=sleds(rack.L),'RACK_FULL');
  check(p.index===undefined||n===1&&integer(p.index,0,s.inv.length-1)&&s.inv[p.index].t===p.t,'INVALID_ARGUMENT');
  // Use stock first, keeping the existing priority for numbered GPUs. An explicit index installs only the chosen card.
  const stock=[];
  if(p.index!==undefined)stock.push(p.index);
  else{
    for(let i=0;i<s.inv.length&&stock.length<n;i++)if(s.inv[i].t===p.t&&s.inv[i].ser)stock.push(i);
    for(let i=0;i<s.inv.length&&stock.length<n;i++)if(s.inv[i].t===p.t&&!s.inv[i].ser)stock.push(i);
  }
  const installs=Array.from({length:n},(_,i)=>{const inventoryIndex=stock[i]??-1;
    return{inventoryIndex,L:inventoryIndex>=0?Math.min(s.inv[inventoryIndex].L,gpuLevelCap(s)):1};});
  const need=installs.reduce((sum,g)=>sum+tierKw(p.t,g.L),0),free=sitePower(s,site)-siteNominal(s,site);
  check(need<=free+1e-9,'POWER_CAPACITY',{need,free,site});
  const newCount=n-stock.length,owned=newCount?gpuCount(s,p.t):0;let cost=0;
  for(let i=0;i<newCount;i++)cost+=C.gpu[p.t].c0*10*Math.pow(1.22,owned+i);
  if(p.maxCost!==undefined){check(finite(p.maxCost),'INVALID_ARGUMENT');check(cost<=p.maxCost,'GPU_PRICE_CHANGED');}
  return{cost,...installs[0],...(n>1?{installs}:{})};
}
function quoteStrict(s,type,p={}){
  let cost=0,currency='CC',details={};
  // Keep the starter budget available until the player has built and filled a rack.
  if(type==='object.place'&&p.superUnit!==undefined)check(p.superUnit===true&&p.site!=='frost'&&['power','cool'].includes(p.kind),'INVALID_ARGUMENT');
  if(s.setupStep<2&&['object.place','gpu.install','gpu.purchase','gpu.upgrade','object.upgrade','room.expand','shift.upgrade','cooling.buy','tariff.buy'].includes(type))
    check(type==='object.place'&&p.kind==='rack'&&count(s,'rack')===0||type==='gpu.install'&&p.t===0&&(p.count===undefined||p.count===1),'STARTER_SETUP_REQUIRED');
  if(type==='demo.super.buy'){check(['power','cool'].includes(p.kind),'INVALID_ARGUMENT');const unit=C.superUnits[p.kind],key=superStoreKey(p.kind);
    check((s.store?.[key]??0)<STORE_MAX,'DROP_STORE_FULL');currency='USDG';cost=usdgOf(unit.p);details={stockItem:key};}
  else if(type==='gpu.purchase'){check(integer(p.t,0,5),'INVALID_ARGUMENT');const row=purchasePrices(s).gpu[p.t];cost=row.cost;details=row;check(row.unlocked,'ROOM_LOCKED');}
  else if(type==='object.sell'){check(s.setupStep>=2,'STARTER_SETUP_REQUIRED');const o=anyObject(s,p.id);check(['rack','power','cool',...DKINDS].includes(o.k),'OBJECT_NOT_SELLABLE');check(!s.repairJob||s.repairJob.rackId!==o.id,'REPAIR_BUSY');
    if(o.k==='power'){const site=siteOf(s,o);check(sitePower(s,site)-unitCapacity(o)*capacityBonus(s,'power')+1e-9>=siteNominal(s,site),'POWER_CAPACITY');}const returned=o.superUnit?superStoreKey(o.k):null;if(returned)check((s.store[returned]??0)<STORE_MAX,'DROP_STORE_FULL');details={refund:.5*o.spent,...(returned?{returned}:{})};}
  else if(type==='object.place'&&p.site==='frost'){check(s.frost,'FROST_LOCKED');check(s.setupStep>=2,'STARTER_SETUP_REQUIRED');check(p.kind==='rack','INVALID_ARGUMENT');cost=price(s,p.kind);
    check(frostObjs(s,p.kind).length<F.limit[p.kind],'BUILD_LIMIT',{kind:p.kind,limit:F.limit[p.kind],site:'frost'});check(frostCell(s),'SPACE_OCCUPIED');details={site:'frost'};}
  else if(type==='object.place'&&DKINDS.includes(p.kind)){check(p.site===undefined||p.site==='lab','INVALID_ARGUMENT');check(s.setupStep>=2,'STARTER_SETUP_REQUIRED');
    check(defenceOpen(s,p.kind),'DEFENCE_LOCKED',{kind:p.kind,ai:DEF.ai[p.kind]});cost=defencePrice(s,p.kind);
    check(count(s,p.kind)<defenceLimit(s,p.kind),'BUILD_LIMIT',{kind:p.kind,limit:defenceLimit(s,p.kind),defence:true});
    if(p.i!==undefined||p.j!==undefined){check(fits(s,p.i,p.j,p.kind),'SPACE_OCCUPIED');check(!edgeCell(s,p.i,p.j,p.kind),'EDGE_RESERVED');}}
  else if(type==='object.place'){check(p.site===undefined||p.site==='lab','INVALID_ARGUMENT');check(['rack','power','cool'].includes(p.kind),'INVALID_ARGUMENT');if(p.superUnit){const key=superStoreKey(p.kind);check(!objects(s,p.kind).some(o=>o.superUnit),'SUPER_UNIT_LIMIT');check(s.store[key]>0,'STORE_EMPTY');cost=0;details={stockItem:key};}
    else{cost=price(s,p.kind);check(buildCount(s,p.kind)<buildLimit(s,p.kind),'BUILD_LIMIT',{kind:p.kind,limit:buildLimit(s,p.kind),add:P.slot[p.kind],price:P.slotP,id:'slot-'+p.kind});}
    if(p.i!==undefined||p.j!==undefined){check(fits(s,p.i,p.j,p.kind),'SPACE_OCCUPIED');check(!edgeCell(s,p.i,p.j,p.kind),'EDGE_RESERVED');}}
  else if(type==='gpu.install'){const plan=gpuInstallQuote(s,p);cost=plan.cost;details=plan;}
  else if(type==='gpu.upgrade'){const o=anyObject(s,p.rackId,'rack'),site=siteOf(s,o);check(integer(p.index,0,o.gpus.length-1)&&integer(p.n,1,10),'INVALID_ARGUMENT');const g=o.gpus[p.index];
    check(g.L+p.n<=gpuLevelCap(s),'GPU_LEVEL_CAP');check(g.L+p.n<=levelCap(s,'gpu'),'LEVEL_LOCKED',levelLock(s,'gpu'));cost=C.gpu[g.t].c0*2*Math.pow(1.07,g.L)*(Math.pow(1.07,p.n)-1)/.07;
    check(siteNominal(s,site)-tierKw(g.t,g.L)+tierKw(g.t,g.L+p.n)<=sitePower(s,site)+1e-9,'POWER_CAPACITY',{need:tierKw(g.t,g.L+p.n)-tierKw(g.t,g.L),free:sitePower(s,site)-siteNominal(s,site),site});}
  else if(type==='object.upgrade'){const o=anyObject(s,p.id);check(['rack','power','cool'].includes(o.k),'INVALID_ARGUMENT');check(!o.superUnit,'SUPER_UNIT_FIXED');if(o.k==='rack')check(o.L<25,'OBJECT_LEVEL_CAP');check(o.L+1<=levelCap(s,o.k),'LEVEL_LOCKED',levelLock(s,o.k));cost=(o.k==='rack'?150:40)*Math.pow(o.k==='rack'?1.42:1.27,o.L-1);}
  else if(type==='shift.upgrade'){check(s.shiftLvl<4,'SHIFT_LEVEL_CAP');cost=300*Math.pow(2.5,s.shiftLvl);}
  else if(type==='room.expand'){check(s.dc<5,'ROOM_LEVEL_CAP');cost=C.dc[s.dc+1].cost;details={index:s.dc+1};}
  else if(type==='cooling.buy'||type==='tariff.buy'){const rows=type==='cooling.buy'?C.cool:C.tariff;check(integer(p.index,0,rows.length-1),'INVALID_ARGUMENT');const row=rows[p.index],current=type==='cooling.buy'?s.ctech:s.tar;check(p.index>current,'ALREADY_OWNED');check(p.index===current+1,'TECHNOLOGY_ORDER');check(s.dc>=row.minDC,'ROOM_LOCKED');cost=row.cost;}
  else if(type==='robot.upgrade'){check(typeof p.unit==='string','INVALID_ARGUMENT');details=robotQuote(s,p.unit);cost=details.cost;}
  else if(type==='defence.upgrade'){check(typeof p.kind==='string','INVALID_ARGUMENT');details=defenceQuote(s,p.kind);cost=details.cost;}
  else if(type==='repair.all'){check(!s.repairJob,'REPAIR_BUSY');const racks=toRepair(s);check(racks.length,'REPAIR_NOT_NEEDED');
    cost=racks.reduce((n,o)=>n+emergencyCost(s,o)*((o.alarm?1:0)+100-o.cond),0);details={racks:racks.length};}
  else if(type==='repair.start'||type==='repair.quote'){const o=object(s,p.rackId,'rack');check(!s.repairJob,'REPAIR_BUSY');details=repairOffer(s,o);cost=details.cost;}
  else if(type.startsWith('shop.')){const item=shopItem(s,type,p.id);
    currency='USDG';cost=usdgOf(item.p)+K.gas;details={amount:usdgOf(item.p),gas:K.gas,item};}
  else if(type==='arena.queue'){check(!s.match,'ARENA_BUSY');check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');
    check(s.arenaOffer&&s.arenaOffer.id===p.offerId,'ARENA_OFFER_CHANGED');currency='USDG';cost=0;details={stake:0,practice:true};}
  else if(type==='raid.start'){check(!s.match,'ARENA_BUSY');check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');check(!botLike(s),'ARENA_REVIEW');
    // M7.2: no daily limit, the camp must hold a robot; everything about the target is the server's check (store.mjs).
    const revenge=Boolean(p.revenge||p.target?.revenge);check(placesOf(raidArmy(s))>0,'ARMY_EMPTY');
    const paid=paidShieldUntil(s),bot=p.bot!==undefined||p.target?.bot;if(!bot&&paid>s.lastAt)check(p.breakShield===true||p.target?.shieldConsent===paid,'RAID_SHIELD_CONFIRM');details={revenge};}
  else fail('UNKNOWN_COMMAND',{type});
  affordable(s,cost,currency);return{cost,currency,available:true,reason:null,...details};
}
export function quote(s,type,payload={}){try{return quoteStrict(s,type,payload);}catch(e){if(!(e instanceof LabError))throw e;return{cost:e.details?.cost??null,currency:type.startsWith('shop.')?'USDG':'CC',available:false,reason:e.code,details:e.details};}}
export function dailyReward(s){const d=s.daily??{lastClaimAt:null,streak:0,total:0},nextAt=d.lastClaimAt===null?s.lastAt:d.lastClaimAt+K.dailyCooldownMs;
  const continued=d.lastClaimAt!==null&&s.lastAt-d.lastClaimAt<2*K.dailyCooldownMs,seriesDay=continued?(d.series??d.streak)+1:1,bonus=SEASON.streak[seriesDay]??0;
  return{...d,amount:K.dailyCc+bonus,base:K.dailyCc,bonus,series:d.series??d.streak,seriesDay,available:s.lastAt>=nextAt,nextAt,day:continued?d.streak%7+1:1};}
/** M5: what the accelerator really changes on the way to the next AI level, at the current farm and an unbroken shift
 * (training only runs on a shift). Game hours; null when the AI cannot grow: top level, AGI cap, no training or no compute. */
export function accelForecast(s,id='accel'){const L=aiLevel(s);if(L>=9||capped(s))return null;
  const m=metrics(s,{shift:true}),rate=m.cp*m.tr*K.tpK,need=C.ai[L+1].tp-s.tp;if(!(rate>0&&need>0))return null;
  const legacy=Math.max(0,s.tpBoostUntil-s.gameH),real=Math.max(0,(s.consumables?.trainingUntil??0)-s.lastAt)*s.speed/3600000,item=C.consumables.find(x=>x.id===id&&x.effect==='training'),boost=Math.max(legacy,real),hours=b=>need<=accelX*rate*b?need/(accelX*rate):b+(need-accelX*rate*b)/rate;
  const now=hours(boost),withAccel=hours(item?Math.max(legacy,real+item.h*s.speed):Math.max(real,legacy+accelHours));
  return{level:L,next:L+1,progress:aiProgress(s),need,hours:now,withAccel,saved:now-withAccel,boost};}
/* ---------- fortune wheels (src/dollair-lab/wheel.js, decided by the user 29.10.2026) ---------- */
// A prize is of use while the shop would still sell it to this player; the guaranteed sector is the starter's first spin.
function wheelUsable(s){return alt=>{
  if(alt.next){const fam={kind:'kind',boost:'boost',robot:'robot'}[alt.next];return C.unlocks.filter(u=>u[fam]!==undefined&&purchasable(s,'shop.unlock',u.id).ok).map(u=>['shop.unlock',u.id]);}
  if(alt.buy)return purchasable(s,alt.buy[0],alt.buy[1]).ok;
  if(alt.skin)return!s.skins.includes(alt.skin);
  return true;};}
const wheelCc=(s,alt)=>Math.round(Math.max(alt.min??0,metrics(s,{shift:true}).net*(alt.cc??0)))+(alt.ccFix??0);
function wheelGrant(s,alt,events){const g={};
  if(alt.buy){const [type,id]=alt.buy,item=shopItem(s,type,id,true);grantItem(s,type,item,events);g.buy=[type,id];}
  if(alt.skin){s.skins.push(alt.skin);g.skin=alt.skin;}
  if(alt.cc!==undefined||alt.ccFix!==undefined){g.cc=wheelCc(s,alt);s.cc+=g.cc;}
  if(alt.use){storeAdd(s,supplyKey(alt.use.effect,alt.use.h),1,events);g.use={...alt.use};}
  if(alt.spins){s.wheel.credits+=alt.spins;g.spins=alt.spins;events.push({type:'wheel.credited',spins:alt.spins,first:false,credits:s.wheel.credits});}
  // free levels go to the warehouse as they are and are spent with store.use, on what stands then
  if(alt.up){for(const [k,n] of Object.entries(alt.up))storeAdd(s,'up-'+k+'-'+n,1,events);g.up={...alt.up};}
  return g;}
/* ---------- the season Premium track (src/dollair-lab/season.js, asked by the user 29.10.2026) ----------
 * "up" prizes: free levels for every rack, GPU, robot kind or defence kind, a level at a time within the usual caps,
 * paid steps and power; nothing is charged and nothing is added to what a sale refunds. They are kept in the warehouse
 * and given when the player uses them (store.use). */
// a step is open when its quote fails on nothing but the price (affordable() is the quote's last check)
const may=f=>{try{f();return true;}catch(e){if(e instanceof LabError)return e.code==='INSUFFICIENT_FUNDS';throw e;}};
const allRacks=s=>[...objects(s,'rack'),...frostObjs(s,'rack')];
const UPS={
  rack:s=>allRacks(s).map(o=>[()=>quoteStrict(s,'object.upgrade',{id:o.id}),()=>{o.L++;}]),
  gpu:s=>allRacks(s).flatMap(o=>o.gpus.map((g,index)=>[()=>quoteStrict(s,'gpu.upgrade',{rackId:o.id,index,n:1}),()=>{g.L++;}])),
  robot:s=>UNITS.map(k=>[()=>robotQuote(s,k),()=>{s.army.lv[k]++;}]),
  def:s=>DKINDS.map(k=>[()=>defenceQuote(s,k),()=>{s.def.lv[k]++;}])};
const canUp=(s,up)=>Object.keys(up).some(k=>UPS[k](s).some(([q])=>may(q)));
function applyUp(s,up){const g={};
  for(const [k,n] of Object.entries(up)){let done=0;for(let i=0;i<n;i++)for(const [q,go] of UPS[k](s))if(may(q)){go();done++;}if(done)g[k]=done;}
  return g;}
// A "next" step goes where it helps most: an open robot kind with the highest level (then the biggest share of the camp),
// the lowest level step (racks first), the lowest capacity step.
function seasonUsable(s){const usable=wheelUsable(s),order={rack:3,gpu:2,power:1,cool:0};
  const rank=([,id])=>{const u=C.unlocks.find(x=>x.id===id);return u.robot?(robotOpen(s,u.robot)?1e6:0)+s.army.lv[u.robot]*1e3+s.army.camp[u.robot]:-u.step*10+(order[u.kind]??0);};
  return alt=>alt.up?canUp(s,alt.up):alt.spins?true:alt.next?usable(alt).sort((a,b)=>rank(b)-rank(a)):usable(alt);}
const seasonGrant=(s,events)=>r=>{const spec=premiumLevel(r.id),prize=spec&&sectorPrize(spec,seasonUsable(s));return prize?wheelGrant(s,prize,events):null;};
function wheelSpin(s,kind,r,now,events){const w=s.wheel,usable=wheelUsable(s);
  let sector,prize;
  if(kind==='first'){sector=WHEEL.first;prize=sectorPrize(sector,usable);}
  else{const odds=wheelOdds(kind,usable),floor=kind==='paid'&&w.pity>=WHEEL.pity-1?WHEEL.pityTier:0;
    const hit=wheelPick(odds,r(),floor);sector=WHEEL[kind].find(x=>x.id===hit.id);prize=sectorPrize(sector,usable,k=>Math.floor(r()*k));
    if(kind==='paid'){w.n++;w.pity=sector.tier>=WHEEL.pityTier?0:w.pity+1;}}
  const g=wheelGrant(s,prize,events),spin={id:sector.id,tier:sector.tier,g};
  w.log=[{at:now,w:kind,...spin},...w.log].slice(0,WHEEL.log);events.push({type:'wheel.spun',wheel:kind,...spin});return spin;}
/** What the wheels show this player: the free spin's clock, credits, the guarantee and each sector's odds now. */
export function wheelStatus(s){const w=s.wheel??freshWheel(),usable=wheelUsable(s),day=wheelDay(s.lastAt),odds=k=>wheelOdds(k,usable).map(x=>({...x,w:x.w/100}));
  return{freeReady:w.day!==day,nextFreeAt:(day+1)*864e5,credits:w.credits,first:w.first,pity:w.pity,pityLeft:WHEEL.pity-w.pity,n:w.n,log:w.log,free:odds('free'),paid:odds('paid')};}
export function describe(s){const level=aiLevel(s);return{metrics:metrics(s),ai:{level,progress:aiProgress(s),multiplier:aiMultiplier(s),...C.ai[level],capped:capped(s)},
  shift:{active:onShift(s),length:shiftLength(s),remaining:Math.max(0,s.shiftUntil-s.gameH)},room:{index:s.dc,...C.dc[s.dc],grid:[...C.grid[s.dc]]},
  setup:s.setupStep<2?{step:s.setupStep,total:2,budget:K.startCc}:null,daily:dailyReward(s),wheel:wheelStatus(s),store:storeList(s),season:seasonDescription(s,metrics(s,{shift:true}).net),
  quest:s.q<9?{index:s.q,...C.quests[s.q]}:null,mining:s.speed===K.poolSpeed,prices:purchasePrices(s),
  defence:defenceStatus(s),progress:{cap:Object.fromEntries(Object.keys(P.kinds).map(k=>[k,levelCap(s,k)])),limit:Object.fromEntries(Object.keys(P.slot).map(k=>[k,{n:buildCount(s,k),max:buildLimit(s,k)}])),bonus:{power:capacityBonus(s,'power'),cool:capacityBonus(s,'cool')}}};}

function requireNear(s,o){check(rectDistance(o,s.technician.x,s.technician.z)<=K.reach,'TECHNICIAN_TOO_FAR',{id:o.id});}
function walk(s,x,z,run=false){
  check(finite(x)&&finite(z)&&typeof run==='boolean','INVALID_ARGUMENT');check(!s.repairJob,'REPAIR_BUSY');check(!blocked(s,x,z),'PATH_BLOCKED');
  const start=[Math.floor(s.technician.x/6),Math.floor(s.technician.z/6)],end=[Math.floor(x/6),Math.floor(z/6)],key=v=>v.join(',');
  const queue=[start],parents=new Map([[key(start),null]]);let found=false;
  for(let n=0;n<queue.length;n++){const a=queue[n];if(key(a)===key(end)){found=true;break;}for(const [di,dj] of [[0,1],[1,0],[0,-1],[-1,0]]){const b=[a[0]+di,a[1]+dj],k=key(b);if(parents.has(k)||blocked(s,(b[0]+.5)*6,(b[1]+.5)*6))continue;parents.set(k,a);queue.push(b);}}
  check(found,'PATH_BLOCKED');const path=[];let a=end;while(key(a)!==key(start)){path.unshift([(a[0]+.5)*6,(a[1]+.5)*6]);a=parents.get(key(a));}path.push([x,z]);
  // Each straight leg must clear the technician circle; reject corner cutting.
  let from=[s.technician.x,s.technician.z];for(const to of path){const d=Math.hypot(to[0]-from[0],to[1]-from[1]);for(let i=1;i<=Math.ceil(d/.5);i++){const f=i/Math.ceil(d/.5);check(!blocked(s,from[0]+(to[0]-from[0])*f,from[1]+(to[1]-from[1])*f),'PATH_BLOCKED');}from=to;}
  s.technician.control=null;s.technician.path=path;s.technician.speed=run?17:14;s.technician.mode=run?'run':'walk';return{path:clone(path)};
}

function approach(s,id){const o=object(s,id),[w,d]=size(o.k),points=[],dirs=[[0,1],[1,0],[0,-1],[-1,0]],front=dirs[o.r];
  const cx=(o.i+w/2)*6,cz=(o.j+d/2)*6;
  points.push([cx+front[0]*(w/2+.5)*6,cz+front[1]*(d/2+.5)*6]);
  for(let i=o.i;i<o.i+w;i++)points.push([(i+.5)*6,(o.j-.5)*6],[(i+.5)*6,(o.j+d+.5)*6]);
  for(let j=o.j;j<o.j+d;j++)points.push([(o.i-.5)*6,(j+.5)*6],[(o.i+w+.5)*6,(j+.5)*6]);
  for(const [x,z] of points){if(blocked(s,x,z)||rectDistance(o,x,z)>K.reach)continue;try{return {...walk(s,x,z),id,x,z};}catch(e){if(!(e instanceof LabError)||e.code!=='PATH_BLOCKED')throw e;}}
  fail('PATH_BLOCKED',{id});
}
// Objects placed, moved or sold can block the technician's planned route.
function refreshPath(s){if(s.technician.path.some(([x,z])=>blocked(s,x,z))){s.technician.path=[];s.technician.mode='idle';}}
export const COMMAND_TYPES=Object.freeze(['tutorial.seen','frost.skin','daily.claim','wheel.spin','season.claim','object.place','object.rotate','object.sell','object.upgrade','gpu.install','gpu.extract','gpu.upgrade','training.set','shift.start','shift.upgrade','cooling.buy','tariff.buy','room.expand','repair.quote','repair.start','repair.finish','repair.cancel','repair.all','technician.move','technician.control','technician.approach','shop.pack','shop.upgrade','shop.skin','shop.unlock','skin.wear','skin.toggle','demo.usdg','demo.drop.buy','demo.drop.open','demo.drop.refill','demo.super.buy','object.move','bot.set','raid.start','demo.unlockArena','speed.set','help.set','arena.find','arena.next','arena.queue','arena.repair','arena.leave','arena.end','arena.crash','progress.reset','raid.deploy','raid.emp','raid.fpv','raid.surrender','robot.upgrade','defence.upgrade','army.loadout','army.deck','army.spells','army.train','army.cancel','army.disband','army.rush','store.use','army.auto','army.preset','army.fill','raid.next','chess.start','chess.buy','chess.sell','chess.move','chess.reroll','chess.xp','chess.ready','chess.quit','chess.end','chess.cancel']);
export const INTERNAL_TYPES=Object.freeze(['purchase.grant','raid.loot','raid.robbed','chess.lobby','chess.round','chess.place']);
export function execute(state,command,{now,active=false,internal=false,seasonAnchor}={}){
  check(command&&typeof command.type==='string'&&(COMMAND_TYPES.includes(command.type)||internal===true&&INTERNAL_TYPES.includes(command.type)),'UNKNOWN_COMMAND');
  check(command.payload===undefined||command.payload&&typeof command.payload==='object'&&!Array.isArray(command.payload),'INVALID_ARGUMENT');
  const {state:s,events}=advance(state,{now,active,seasonAnchor});const type=command.type,p=command.payload||{};let result={};
  if(type==='technician.control')check(finite(p.x,-1,1)&&finite(p.z,-1,1)&&(p.run===undefined||typeof p.run==='boolean'),'INVALID_ARGUMENT');
  const stoppedControl=type==='technician.control'&&Math.hypot(p.x,p.z)<=1e-9;
  check(!s.match||type.startsWith('arena.')||['speed.set','help.set','tutorial.seen','purchase.grant','raid.loot','raid.robbed','raid.deploy','raid.emp','raid.fpv','raid.surrender','raid.next'].includes(type)||stoppedControl,'ARENA_BUSY');
  if((type.startsWith('technician.')&&!stoppedControl)||['repair.start','repair.finish','shift.start'].includes(type))check(active,'ACTIVE_REQUIRED');
  const charge=q=>{s[q.currency==='CC'?'cc':'usdg']-=q.cost;return q;};
  if(s.repairJob){const id=['gpu.install','gpu.upgrade','gpu.extract'].includes(type)?p.rackId:['object.upgrade','object.sell'].includes(type)?p.id:null;check(id!==s.repairJob.rackId,'REPAIR_BUSY');}
  if(type==='technician.move')result=walk(s,p.x,p.z,p.run??false);
  else if(type==='technician.control'){const t=s.technician,direction=normalizeControl({x:p.x,z:p.z,run:p.run??false});
    check(stoppedControl||!s.repairJob,'REPAIR_BUSY');t.path=[];t.control=stoppedControl?null:{...direction,until:now+MOTION_RULES.controlLeaseMs};
    t.speed=direction.run?MOTION_RULES.runSpeed:MOTION_RULES.manualSpeed;t.mode=s.repairJob?'repair':stoppedControl?'idle':direction.run?'run':'walk';
    result={control:t.control?{...t.control}:null,stopped:stoppedControl};}
  else if(type==='technician.approach')result=approach(s,p.id);
  else if(type==='object.place'&&p.site==='frost'){const q=charge(quoteStrict(s,type,p)),[i,j]=frostCell(s),o={id:s.nid++,k:p.kind,i,j,r:0,L:1,spent:q.cost};
    if(p.kind==='rack')Object.assign(o,{gpus:[],cond:100,alarm:false});(s.frostObjs??=[]).push(o);result={id:o.id,cost:q.cost,site:'frost'};}
  else if(type==='object.place'){const q=charge(quoteStrict(s,type,p));check(integer(p.r??0,0,3),'INVALID_ARGUMENT');check(fits(s,p.i,p.j,p.kind),'SPACE_OCCUPIED');check(!edgeCell(s,p.i,p.j,p.kind),'EDGE_RESERVED');
    const o={id:s.nid++,k:p.kind,i:p.i,j:p.j,r:p.r??0,...(DKINDS.includes(p.kind)?{}:{L:1}),spent:q.cost};if(q.stockItem){storeTake(s,q.stockItem);o.superUnit=true;}if(p.kind==='rack')Object.assign(o,{gpus:[],cond:100,alarm:false});s.objs.push(o);refreshPath(s);result={id:o.id,cost:q.cost};}
  else if(type==='object.rotate'){const o=object(s,p.id);o.r=(o.r+1)%4;result={id:o.id,r:o.r};}
  else if(type==='object.move'){const o=object(s,p.id);check(integer(p.i)&&integer(p.j)&&(p.r===undefined||integer(p.r,0,3)),'INVALID_ARGUMENT');check(!busyRack(s,o),'REPAIR_BUSY');
    check(fits(s,p.i,p.j,o.k,o.id),'SPACE_OCCUPIED');check(!edgeCell(s,p.i,p.j,o.k),'EDGE_RESERVED');const from=[o.i,o.j];o.i=p.i;o.j=p.j;if(p.r!==undefined)o.r=p.r;refreshPath(s);result={id:o.id,from,i:o.i,j:o.j,r:o.r};}
  else if(type==='bot.set'){check(s.bot,'BOT_NOT_OWNED');check(typeof p.on==='boolean','INVALID_ARGUMENT');if(p.on)check(botServiceStatus(s).active,'BOT_SERVICE_EXPIRED');s.bot.on=p.on;if(p.on)botWork(s,events);result={on:p.on};}
  else if(type==='object.sell'){check(s.setupStep>=2,'STARTER_SETUP_REQUIRED');const o=anyObject(s,p.id);check(['rack','power','cool',...DKINDS].includes(o.k),'OBJECT_NOT_SELLABLE');check(!s.repairJob||s.repairJob.rackId!==o.id,'REPAIR_BUSY');
    if(o.k==='power'){const site=siteOf(s,o);check(sitePower(s,site)-unitCapacity(o)*capacityBonus(s,'power')+1e-9>=siteNominal(s,site),'POWER_CAPACITY');}const returned=o.superUnit?superStoreKey(o.k):null;if(returned){check((s.store[returned]??0)<STORE_MAX,'DROP_STORE_FULL');storeAdd(s,returned,1,events);}if(o.gpus)s.inv.push(...o.gpus);const refund=.5*o.spent;s.cc+=refund;s.objs=s.objs.filter(x=>x.id!==o.id);if(s.frostObjs)s.frostObjs=s.frostObjs.filter(x=>x.id!==o.id);refreshPath(s);result={refund,...(returned?{returned}:{})};}
  else if(type==='object.upgrade'){const q=charge(quoteStrict(s,type,p)),o=anyObject(s,p.id);o.L++;o.spent+=q.cost;result={cost:q.cost,L:o.L};}
  else if(type==='gpu.install'){const q=charge(quoteStrict(s,type,p)),o=anyObject(s,p.rackId,'rack'),installs=q.installs??[q],index=o.gpus.length;
    for(const g of installs)o.gpus.push({...s.inv[g.inventoryIndex],t:p.t,L:g.L});
    for(const i of installs.map(g=>g.inventoryIndex).filter(i=>i>=0).sort((a,b)=>b-a))s.inv.splice(i,1);
    result={cost:q.cost,index,L:q.L,...(installs.length>1?{count:installs.length}:{})};}
  else if(type==='gpu.extract'){const o=anyObject(s,p.rackId,'rack');check(integer(p.index,0,o.gpus.length-1),'INVALID_ARGUMENT');check(!s.repairJob||s.repairJob.rackId!==o.id,'REPAIR_BUSY');const [gpu]=o.gpus.splice(p.index,1);s.inv.push(gpu);result={gpu};}
  else if(type==='gpu.upgrade'){const q=charge(quoteStrict(s,type,p)),o=anyObject(s,p.rackId,'rack');o.gpus[p.index].L+=p.n;result={cost:q.cost,L:o.gpus[p.index].L};}
  else if(type==='training.set'){check(finite(p.value,0,.8)&&Math.abs(p.value*10-Math.round(p.value*10))<1e-9,'INVALID_ARGUMENT');s.train=p.value;}
  else if(type==='shift.start'){check(s.setupStep>=2,'STARTER_SETUP_REQUIRED');check(!onShift(s),'SHIFT_ALREADY_ACTIVE');requireNear(s,objects(s,'term')[0]);s.shiftUntil=s.gameH+shiftLength(s);s.flags.shift=true;
    // The tutorial overheat needs a running shift. Re-arm it if the first clock passed off-shift.
    if(s.q===4&&s.tutorialIncidentAt===null&&!objects(s,'rack').some(o=>o.alarm))s.tutorialIncidentAt=s.activeSeconds+8;result={until:s.shiftUntil};}
  else if(type==='shift.upgrade'){const q=charge(quoteStrict(s,type,p));s.shiftLvl++;result={cost:q.cost};}
  else if(type==='room.expand'){const q=charge(quoteStrict(s,type,p));s.dc++;refreshPath(s);result={cost:q.cost,index:s.dc};}
  else if(type==='cooling.buy'||type==='tariff.buy'){const q=charge(quoteStrict(s,type,p));s[type==='cooling.buy'?'ctech':'tar']=p.index;result={cost:q.cost};}
  else if(type==='repair.quote')result=quote(s,'repair.start',p);
  else if(type==='repair.start'){const q=quoteStrict(s,type,p),o=object(s,p.rackId,'rack');requireNear(s,o);
    s.technician.control=null;s.technician.path=[];s.technician.mode='repair';s.repairJob={id:'repair-'+s.createdAt+'-'+(++s.repairSerial),rackId:o.id,kind:q.kind,cost:q.cost,pct:q.pct,startAt:now,dueAt:now+3000,alarmAt:o.alarmAt??null};result=clone(s.repairJob);}
  else if(type==='repair.finish'){check(typeof p.jobId==='string','INVALID_ARGUMENT');const old=s.repairReceipts.find(x=>x.id===p.jobId);if(old)result={...old,replayed:true};else{
    const j=s.repairJob;check(j&&j.id===p.jobId,'REPAIR_NOT_FOUND');check(now>=j.dueAt,'REPAIR_NOT_READY',{dueAt:j.dueAt});const o=object(s,j.rackId,'rack');requireNear(s,o);
    let bonus=0,cost=j.cost;if(j.kind==='emergency'){check(o.alarm&&o.alarmAt===j.alarmAt,'REPAIR_CHANGED');const per=j.cost/(1+j.pct);affordable(s,per);const pct=Math.min(j.pct,Math.floor((s.cc-per)/per));cost=per*(1+pct);s.cc-=cost;o.cond=Math.min(100,o.cond+pct);if(o.cond>99.5)o.cond=100;const fast=s.activeSeconds-o.alarmAt<20;bonus=fast?Math.max(5,metrics(s,{shift:true}).net*.25):0;o.alarm=false;s.cc+=bonus;s.flags.fixed=true;}
    else{affordable(s,cost);s.cc-=cost;o.cond=Math.min(100,o.cond+j.pct);if(o.cond>99.5)o.cond=100;s.flags.repaired=true;}
    result={id:j.id,rackId:o.id,cost,bonus,kind:j.kind};s.repairReceipts.push(result);s.repairReceipts=s.repairReceipts.slice(-64);s.repairJob=null;s.technician.mode='idle';}}
  else if(type==='repair.all'){const q=charge(quoteStrict(s,type,p));result={cost:q.cost,...repairAll(s,events)};}
  else if(type==='repair.cancel'){check(s.repairJob&&s.repairJob.id===p.jobId,'REPAIR_NOT_FOUND');s.repairJob=null;s.technician.mode='idle';result={cancelled:true,cost:0};}
  else if(type.startsWith('shop.')){const q=charge(quoteStrict(s,type,p));grantItem(s,type,q.item,events);result={cost:q.cost,currency:q.currency,demo:true};}
  else if(type==='purchase.grant'){check(['shop.pack','shop.upgrade','shop.skin','shop.unlock'].includes(p.type)&&typeof p.id==='string'&&typeof p.order==='string'&&/^0x[0-9a-f]{64}$/.test(p.order),'INVALID_ARGUMENT');
    // Server-only: a verified on-chain payment. The order id makes a replay a no-op.
    if(s.orders.includes(p.order))result={duplicate:true};else{const item=shopItem(s,p.type,p.id,true);check(p.botServiceVersion===undefined||p.type==='shop.upgrade'&&p.id==='bot'&&[0,1].includes(p.botServiceVersion),'INVALID_ARGUMENT');check(p.serial===undefined||item.series&&integer(p.serial,1),'INVALID_ARGUMENT');check(p.priceCents===undefined||p.type==='shop.pack'&&finite(p.priceCents),'INVALID_ARGUMENT');grantItem(s,p.type,item,events,p.botServiceVersion??1,p.serial,p.priceCents);s.orders=[...s.orders,p.order].slice(-64);result={granted:true,type:p.type,id:item.id};}}
  else if(type==='frost.skin'){check(s.frost,'FROST_LOCKED');check(F.skins.includes(p.id),'INVALID_ARGUMENT');s.frostSkin=p.id;result={id:p.id};}
  else if(type==='skin.wear'){check(p.id==='std'||s.skins.some(id=>C.skins.find(x=>x.id===id).tech===p.id),'SKIN_NOT_OWNED');s.techSkin=p.id;}
  else if(type==='skin.toggle'){check(s.skins.includes(p.id)&&typeof p.enabled==='boolean','SKIN_NOT_OWNED');s.hwOff[p.id]=!p.enabled;}
  else if(type==='demo.usdg'){s.usdg+=K.demoUsdg;result={amount:K.demoUsdg,demo:true};}
  else if(type==='demo.super.buy'){const q=charge(quoteStrict(s,type,p));storeAdd(s,q.stockItem,1,events);result={cost:q.cost};}
  else if(type.startsWith('demo.drop.')){
    const drop=s.firstDrop??={balance:K.demoUsdg*100,serial:0,tgeCents:0,packs:{}};
    if(type==='demo.drop.refill'){
      check(drop.balance<K.demoUsdg*100,'INVALID_ARGUMENT');drop.balance=K.demoUsdg*100;
    }else{
      const tier=FIRST_DROP_TIERS.find(t=>t.id===p.tier);check(tier,'INVALID_ARGUMENT');
      const pack=drop.packs[tier.id];
      if(type==='demo.drop.buy'){
        check(integer(p.entropy,0,2147483646),'INVALID_ARGUMENT');
        check(tier.price>0||!pack,'DROP_FREE_CLAIMED');
        check(!pack||pack.rewards,'DROP_UNOPENED');check(drop.balance>=tier.price,'DROP_NO_FUNDS');
        drop.packs[tier.id]={id:++drop.serial,seed:p.entropy,version:FIRST_DROP_VERSION,price:tier.price};drop.balance-=tier.price;
        if(firstDropUnlocksProgression(tier))unlockPackProgression(s);
      }else{
        check(pack&&pack.id===p.id&&integer(pack.seed,0,2147483646)&&!pack.rewards,'DROP_ALREADY_OPENED');
        const rewards=rollFirstDrop(tier,localRng(pack.seed),pack.version??1);
        for(const reward of rewards){
          for(const [key,n] of reward.items){check((s.store?.[key]??0)+n<=STORE_MAX,'DROP_STORE_FULL');storeAdd(s,key,n,events);}
          drop.tgeCents+=reward.tgeCents??0;
        }
        pack.rewards=rewards;delete pack.seed;
      }
      result={id:drop.packs[tier.id].id};
    }
  }
  else if(type==='demo.unlockArena'){s.tp=Math.max(s.tp,C.ai[K.arenaUnlock].tp);result={demo:true};}
  else if(type==='speed.set'){check([1,60,600].includes(p.value),'INVALID_ARGUMENT');s.speed=p.value;}
  else if(type==='help.set'){check(typeof p.value==='boolean','INVALID_ARGUMENT');s.help=p.value;}
  // 23.10.2026: the raid and chess walkthroughs open once an account (flags.tutRaid / flags.tutChess)
  else if(type==='tutorial.seen'){check(TUTORIALS.includes(p.key),'INVALID_ARGUMENT');s.flags['tut'+p.key[0].toUpperCase()+p.key.slice(1)]=true;}
  else if(type==='arena.find'||type==='arena.next'){check(!s.match,'ARENA_BUSY');check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');check(p.entropy===undefined||integer(p.entropy,0,2147483646),'INVALID_ARGUMENT');const seed=p.entropy??Math.floor(rng(s)*2147483647);s.arenaOffer={id:'offer-'+s.createdAt+'-'+(++s.arenaOfferSerial),seed,op:makeOpponent(s,seed)};result={id:s.arenaOffer.id,op:clone(s.arenaOffer.op)};}
  else if(type==='arena.queue'){check(p.crash===undefined||typeof p.crash==='boolean','INVALID_ARGUMENT');quoteStrict(s,type,p);
    // Practice against the AI: free, no stats, no limits.
    if(p.crash){s.arenaOffer=null;result={refund:0,crash:true,practice:true};}
    else{const o=s.arenaOffer;stopTech(s);s.match=createMatch(s,now,{mode:'ai',seed:o.seed,stake:0,offer:o.id,op:o.op});s.arenaOffer=null;result={matchId:s.match.id,opponent:s.match.op.name,stake:0,practice:true};}}
  else if(type==='robot.upgrade'){const q=charge(quoteStrict(s,type,p));s.army.lv[p.unit]=q.L;result={cost:q.cost,unit:p.unit,L:q.L};}
  else if(type==='defence.upgrade'){const q=charge(quoteStrict(s,type,p));s.def.lv[p.kind]=q.L;result={cost:q.cost,kind:p.kind,L:q.L};}
  else if(type==='army.deck'){check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');check(!s.match,'ARENA_BUSY');const camp=p.camp;
    check(camp&&typeof camp==='object'&&!Array.isArray(camp)&&Object.keys(camp).every(k=>UNITS.includes(k)&&integer(camp[k],0,500))&&placesOf(camp)<=armyCap(s),'INVALID_ARGUMENT');
    for(const k of UNITS)if(camp[k])check(robotOpen(s,k),'ROBOT_LOCKED',{robot:k,ai:A.ai[k]});
    const a=s.army,head=a.q[0];a.deck=Object.fromEntries(UNITS.map(k=>[k,camp[k]??0]));delete a.loadout;a.auto=true;refitArmy(s);
    const need=Object.fromEntries(UNITS.map(k=>[k,Math.max(0,a.deck[k]-a.camp[k])]));a.q=a.q.filter(k=>need[k]>0&&need[k]--);
    if(!a.q.length||a.q[0]!==head)a.at=now;fillArmy(s);result={deck:{...a.deck},camp:raidArmy(s),queued:a.q.length};}
  else if(type==='army.loadout'){check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');check(!s.match,'ARENA_BUSY');
    const camp=p.camp;check(camp===null||camp&&typeof camp==='object'&&!Array.isArray(camp)&&Object.keys(camp).every(k=>UNITS.includes(k)&&integer(camp[k],0,s.army.camp[k]))&&placesOf(camp)<=armyCap(s),'INVALID_ARGUMENT');
    delete s.army.deck;if(camp===null)delete s.army.loadout;else s.army.loadout=Object.fromEntries(UNITS.map(k=>[k,camp[k]??0]));result={camp:raidArmy(s)};}
  else if(type==='army.spells'){check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');check(!s.match,'ARENA_BUSY');check(validSpells(p.slots),'INVALID_ARGUMENT');s.army.spells=[...p.slots];result={slots:[...p.slots]};}
  else if(type==='army.train'){check(UNITS.includes(p.unit)&&(p.n===undefined||integer(p.n,1,60)),'INVALID_ARGUMENT');check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');check(robotOpen(s,p.unit),'ROBOT_LOCKED',{robot:p.unit,ai:A.ai[p.unit]});const a=s.army,n=p.n??1;
    // with the default army on, robots it queued give way from the end of the queue to the ones the player orders
    const room=()=>armyCap(s)-placesOf(a.camp)-queuePlaces(a.q)-armyAway(s);
    if(autoArmy(s))for(let i=a.q.length-1;i>=0&&room()<C.breach.units[p.unit].n*n;i--)if(a.q[i]!==p.unit){a.q.splice(i,1);if(i===0)a.at=now;}
    check(room()>=C.breach.units[p.unit].n*n,'ARMY_FULL',{cap:armyCap(s)});if(!a.q.length)a.at=now;for(let q=0;q<n;q++)a.q.push(p.unit);result={queued:a.q.length};}
  else if(type==='army.auto'){check(typeof p.on==='boolean','INVALID_ARGUMENT');check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');s.army.auto=p.on;if(p.on){if(!s.army.q.length)s.army.at=now;fillArmy(s);}result={auto:p.on,queued:s.army.q.length};}
  // save the camp, the queue and the army away as the default army, or (save:false) go back to the automatic one
  else if(type==='army.preset'){check(typeof p.save==='boolean','INVALID_ARGUMENT');check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');const a=s.army;
    if(p.save){const away=s.match?.mode==='breach'&&s.match.army.camp&&!s.match.settled?s.match.army.camp:{},plan=Object.fromEntries(UNITS.map(k=>[k,a.camp[k]+(away[k]??0)+a.q.filter(x=>x===k).length]));
      check(placesOf(plan)>0,'ARMY_EMPTY');a.preset=plan;delete a.deck;}else{delete a.preset;delete a.deck;}result={plan:armyPlan(s)};}
  else if(type==='army.fill'){check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');if(!s.army.q.length)s.army.at=now;const n=fillArmy(s);check(n>0,'ARMY_FULL',{cap:armyCap(s)});result={queued:s.army.q.length,added:n};}
  else if(type==='army.cancel'){const a=s.army;check(integer(p.index,0,Math.max(0,a.q.length-1))&&a.q.length,'INVALID_ARGUMENT');a.q.splice(p.index,1);if(p.index===0)a.at=now;result={queued:a.q.length};}
  else if(type==='army.disband'){const a=s.army,n=p.n??1;check(UNITS.includes(p.unit)&&integer(n,1,500),'INVALID_ARGUMENT');check(a.camp[p.unit]>=n,'ARMY_EMPTY');a.camp[p.unit]-=n;result={camp:clone(a.camp)};}
  else if(type==='army.rush'){const a=s.army;check(a.rush>0,'RUSH_NONE');check(a.q.length>0,'ARMY_QUEUE_EMPTY');a.rush--;rushArmy(s);result={camp:clone(a.camp),credits:a.rush};}
  // the warehouse: one kept item is used now; free levels that would raise nothing stay kept
  else if(type==='store.use'){const it=storeItem(p.item);check(it,'INVALID_ARGUMENT');const count=p.count===undefined?1:p.count;check(integer(count,1,it.effect==='shield'?STORE_MAX:1),'INVALID_ARGUMENT');check((s.store?.[p.item]??0)>=count,'STORE_EMPTY',{item:p.item});
    if(it.effect==='up'){const up={[it.kind]:it.n};check(canUp(s,up),'NOTHING_TO_UPGRADE',{kind:it.kind});result={up:applyUp(s,up)};}
    else if(it.effect==='repair'){check(!s.repairJob,'REPAIR_BUSY');check(toRepair(s).length,'REPAIR_NOT_NEEDED');result=repairAll(s,events);}
    else if(it.effect==='accel'){s.tpBoostUntil=Math.max(s.gameH,s.tpBoostUntil)+it.gh;result={until:s.tpBoostUntil};}
    else if(it.effect==='drop-kit'){const kind=it.id==='frost'||it.id==='bot'?'shop.upgrade':'shop.pack';grantItem(s,kind,shopItem(s,kind,it.id,true),events);}
    else if(it.effect==='drop-unlock')grantItem(s,'shop.unlock',shopItem(s,'shop.unlock',it.id,true),events);
    else{check(it.effect!=='super-unit','SUPER_UNIT_PLACE');grantConsumable(s,{id:p.item,...it,h:it.h*count},events);result={until:it.effect==='training'?s.consumables.trainingUntil:s.consumables.shieldUntil};}
    storeTake(s,p.item,count);if(count>1)result.count=count;result.item=p.item;result.left=s.store[p.item]??0;events.push({type:'store.used',item:p.item,left:result.left});}
  else if(type.startsWith('chess.')){const c=s.chess,r=c.run;
    try{
      // M7.3: the server starts a run as a lobby search (lobby 'search', no clock); chess.lobby seats it, and leaving
      // the search (chess.cancel, or chess.quit before a seat) drops the run with no rating
      if(type==='chess.start'){check(aiLevel(s)>=K.arenaUnlock,'ARENA_LOCKED');check(!r,'CHESS_BUSY');check(integer(p.entropy,0,2147483646),'INVALID_ARGUMENT');
        c.run=chessNew('chess-'+s.createdAt+'-'+(c.runs+1),p.entropy,now);if(p.lobby===true){c.run.lobby='search';delete c.run.until;}result={run:c.run.id};}
      else if(type==='chess.end'){check(r?.done,'CHESS_NOT_OVER');check(!chessBusy(r,now),'CHESS_REPLAY');c.run=null;}
      else if(type==='chess.cancel'||type==='chess.quit'&&r?.lobby==='search'){check(r?.lobby==='search','CHESS_NOT_SEARCHING');c.run=null;result={cancelled:true};}
      else if(type==='chess.lobby'){check(r?.lobby==='search'&&typeof p.lobby==='string'&&p.lobby.length<=64&&Number.isSafeInteger(p.until),'CHESS_NOT_SEARCHING');r.lobby=p.lobby;r.until=p.until;r.startAt=now;result={lobby:p.lobby};}
      else if(type==='chess.round'){check(r&&r.lobby===p.lobby&&!r.done&&r.round===p.round,'CHESS_LOBBY');chessRound(r,p,now);result={round:r.last.round,hp:r.hp,done:r.done};if(r.done)chessFinish(s,events);}
      else if(type==='chess.place'){check(r&&r.lobby===p.lobby&&!r.done&&integer(p.place,1,H.lobby.size),'CHESS_LOBBY');r.place=p.place;chessFinish(s,events);result={...r.rated};}
      else{check(r,'CHESS_NONE');check(r.lobby!=='search','CHESS_SEARCH');
        // a player who dropped out has H.reconnect s past the planning clock to come back; the first chess command after
        // that loses the run instead (committed, so the defeat holds even though the command itself does nothing)
        if(!r.lobby&&!r.done&&r.until!==undefined&&now>r.until+H.reconnect*1000&&!chessBusy(r,now)){chessFinish(s,events,'away');result={...r.rated};}
        else if(type==='chess.buy'){result={uid:chessBuy(r,p.slot,now)};}
        else if(type==='chess.sell')chessSell(r,p.uid,now);
        else if(type==='chess.move')chessMove(r,p.uid,p.bench!==undefined?{bench:p.bench}:{x:p.x,y:p.y},now);
        else if(type==='chess.reroll')chessReroll(r,now);
        else if(type==='chess.xp')chessXp(r,now);
        // a lobby round is fought by the server for everyone at the clock, or once every player still standing is ready
        else if(type==='chess.ready'&&r.lobby){check(!r.done,'CHESS_OVER');check(!chessBusy(r,now),'CHESS_REPLAY');r.ready=r.round;result={ready:r.round};}
        else if(type==='chess.ready'){const out=chessFight(r,p.opponent,aiBoost(aiLevel(s),aiProgress(s)),now);result={...out,round:r.last.round,hp:r.hp,done:r.done};if(r.done)chessFinish(s,events);}
        // leaving is a defeat, also during a fight's replay: that fight is already counted
        else if(type==='chess.quit'){check(!r.done,'CHESS_OVER');chessFinish(s,events,'quit');result={...r.rated};}
        else fail('UNKNOWN_COMMAND',{type});}
    }catch(e){if(e instanceof ChessError)fail(e.code);throw e;}}
  else if(type==='raid.start'||type==='raid.next'){const t=p.target;let fee=0;
    check(!t?.bot||raidBotsAllowed(s),'RAID_UNAVAILABLE');
    // "Next base": a lab still being scouted is given up for free, the next one costs raidNextFee CC
    if(type==='raid.next'){const m=s.match;check(m?.mode==='breach'&&!m.done&&!m.used&&m.phase==='scout','RAID_NOT_SCOUTING');fee=raidNextFee(s);affordable(s,fee);
      breachSurrender(m);settleBreach(s,events);s.match=null;s.cc-=fee;}
    // The server picks the target (store.mjs) and overwrites anything a client sends here. The guard of the
    // defender's farm plays at that farm's AI level; the attacker at their own.
    check(t&&typeof t.id==='string'&&/^raid-[0-9a-f]{16,64}$/.test(t.id)&&typeof t.name==='string'&&t.name.length<=40&&integer(t.seed,0,2147483646)&&integer(t.lvl,0,9)&&finite(t.prog,0,1)&&finite(t.loot,0)&&typeof t.revenge==='boolean'&&(t.bot===undefined||t.bot===true&&!t.revenge&&finite(t.ratio,.5,2))&&
      (t.cups===undefined||t.cups&&integer(t.cups.win,0,100)&&integer(t.cups.lose,0,100)&&(t.cups.op===undefined||integer(t.cups.op)))&&(t.held===undefined||finite(t.held,0)),'RAID_UNAVAILABLE');
    // M7.1: the server sends the defender's lab (or a bot's) and the raid is a breach; the attempt is spent by the first
    // robot. A target without a lab is the M7 match, kept so raids started before M7.1 settle the old way.
    if(t.field!==undefined){check(validField(t.field),'RAID_UNAVAILABLE');quoteStrict(s,'raid.start',p);stopTech(s);
      // M7.2: the camp goes into the raid; levels and the EMP level go with it
      const a=s.army,troops={camp:raidArmy(s),lv:Object.fromEntries(UNITS.map(k=>[k,a.lv[k]])),emp:a.lv.emp,spells:a.spells??C.breach.spells.default};for(const k of UNITS)a.camp[k]-=troops.camp[k];
      s.match=createBreach({id:'arena-'+s.createdAt+'-'+(++s.arenaOfferSerial),offer:t.id,seed:t.seed,now,field:t.field,me:{lvl:aiLevel(s),prog:clamp(aiProgress(s),0,1)},troops,
        op:{name:t.name,lvl:t.lvl,prog:t.prog,...(t.cups?.op!==undefined?{cups:t.cups.op}:{})},luck:t.bot?t.ratio:luck(t.seed),raid:{plan:t.loot,revenge:t.revenge,...(t.held!==undefined?{held:t.held}:{}),...(t.shieldConsent?{shieldConsent:t.shieldConsent}:{}),...(t.bot?{bot:true}:{}),...(t.cups&&!t.bot?{cups:{win:t.cups.win,lose:t.cups.lose}}:{})}});
      result={matchId:s.match.id,raid:t.id,opponent:t.name,loot:t.loot,revenge:t.revenge,breach:true,...(fee?{fee}:{})};}
    else{quoteStrict(s,'raid.start',p);stopTech(s);
    s.match=createMatch(s,now,{mode:'raid',seed:t.seed,stake:0,offer:t.id,op:{name:t.name,lvl:t.lvl,prog:t.prog,ratio:t.bot?t.ratio:luck(t.seed),skin:s.techSkin==='amber'?'graphite':'amber'},raid:{plan:t.loot,revenge:t.revenge,...(t.shieldConsent?{shieldConsent:t.shieldConsent}:{}),...(t.bot?{bot:true}:{})}});
    startRaidAttempt(s,s.match,events);result={matchId:s.match.id,raid:t.id,opponent:t.name,loot:t.loot,revenge:t.revenge};}}
  // M7.1 battle commands act at the server's current tick; the first robot or EMP spends the day's attempt.
  else if(['raid.deploy','raid.emp','raid.fpv','raid.surrender'].includes(type)){const m=s.match;check(m?.mode==='breach'&&!m.done,'RAID_NOT_ACTIVE');const used=m.used;
    if(!used&&type!=='raid.surrender'&&!m.raid.bot&&paidShieldUntil(s)>now){const expiry=paidShieldUntil(s);check(m.raid.shieldConsent===expiry||p.breakShield===true,'RAID_SHIELD_CONFIRM');m.raid.shieldConsent=expiry;}
    try{result=type==='raid.deploy'?(check(typeof p.unit==='string'&&(p.n===undefined||integer(p.n,1,5)),'INVALID_ARGUMENT'),breachDeploy(m,p.unit,p.i,p.j,p.n??1)):type==='raid.emp'?breachEmp(m,p.i,p.j):type==='raid.fpv'?breachFpv(m,p.i,p.j):breachSurrender(m);}
    catch(e){if(e instanceof BreachError)fail(e.code);throw e;}
    if(!used&&m.used)startRaidAttempt(s,m,events);if(m.done)settleBreach(s,events);}
  // Server-only, after a won raid: the CC the defender's farm actually gave up (raid.robbed there, same transaction).
  else if(type==='raid.loot'){check(typeof p.raid==='string'&&finite(p.cc,0),'INVALID_ARGUMENT');s.cc+=p.cc;
    if(s.match?.offer===p.raid&&s.match.raid)s.match.raid.loot=p.cc;const h=s.pvp.hist.find(x=>x.offer===p.raid);if(h)h.loot=p.cc;result={cc:p.cc};}
  else if(type==='raid.robbed'){check(typeof p.raid==='string'&&finite(p.cc,0)&&typeof p.by==='string'&&p.by.length<=40&&(p.stars===undefined||integer(p.stars,0,3)&&integer(p.pct,0,100))&&(p.honey===undefined||integer(p.honey,0,8))&&(p.cups===undefined||Number.isSafeInteger(p.cups)&&Math.abs(p.cups)<=100),'INVALID_ARGUMENT');
    // M7.1: every finished breach reaches the defender with its stars, even when it took nothing; M7.2: and the cups
    let cups=0;if(p.cups){const was=s.pvp.cups;s.pvp.cups=Math.max(0,was+p.cups);s.pvp.cupsBest=Math.max(s.pvp.cupsBest,s.pvp.cups);cups=s.pvp.cups-was;}
    const cc=Math.min(p.cc,s.cc),seen=p.stars===undefined?{}:{stars:p.stars,pct:p.pct,...(p.cups!==undefined?{cups}:{})};s.cc-=cc;s.raid.mined=Math.max(0,s.raid.mined-cc);
    // each honeypot that went off gives back defence.perk.refund of the loss as new CC (the raider still gets cc)
    const back=p.honey?Math.floor(cc*Math.min(1,DEF.perk.refund*p.honey)):0;s.cc+=back;if(back)seen.back=back;
    s.raid.log.unshift({id:p.raid,by:p.by,cc,at:now,...seen});s.raid.log=s.raid.log.slice(0,8);
    events.push({type:'raid.robbed',raid:p.raid,by:p.by,cc,...seen});result={cc,back};}
  else if(type==='arena.repair'){check(s.match&&s.match.mode!=='breach'&&s.match.started&&!s.match.done&&!s.match.me.left,'ARENA_NOT_ACTIVE');check(integer(p.index,0,2),'INVALID_ARGUMENT');
    // Only a burning rack can be ordered (no pre-positioning), and never sooner than arenaMinReact after it caught fire.
    const m=s.match,rack=m.me.racks[p.index];check(rack.hot,'ARENA_RACK_COOL');const reaction=m.t-rack.at;if(reaction<3){s.pvp.rx++;s.pvp.rs+=reaction;s.pvp.rq+=reaction*reaction;if(reaction<K.arenaMinReact+.05)s.pvp.fast++;}
    if(reaction<K.arenaMinReact)m.me.pend={i:p.index,at:rack.at+K.arenaMinReact};else{m.me.pend=null;techGo(m.me,p.index);}result={index:p.index,reaction:Math.round(reaction*1000)/1000};}
  else if(type==='arena.leave'){check(s.match&&s.match.mode!=='breach'&&!s.match.done,'ARENA_NOT_ACTIVE');s.match.started=true;s.match.me.left=true;while(!s.match.done)matchStep(s.match,K.arenaTick);settle(s,events);result={winner:s.match.winner};}
  else if(type==='arena.end'){check(s.match?.settled,'ARENA_NOT_SETTLED');s.match=null;}
  // A match that never started (its screen failed to open) is called off: a raid gives its attempt back.
  else if(type==='arena.crash'&&s.match?.mode==='breach'){check(!s.match.used&&!s.match.done,'ARENA_NOT_REFUNDABLE');breachSurrender(s.match);settleBreach(s,events);s.match=null;result={void:true};}
  else if(type==='arena.crash'){check(s.match&&!s.match.started&&!s.match.settled,'ARENA_NOT_REFUNDABLE');const m=s.match,raid=m.mode==='raid';
    if(raid){raidRoll(s);refundRaidAttempt(s,m);events.push({type:'raid.void',raid:m.offer});}
    s.pvp.hist.unshift({r:'r',a:0,b:0,op:m.op.name,offer:m.offer,...(raid?{raid:true}:{practice:true})});s.pvp.hist=s.pvp.hist.slice(0,8);s.match=null;result={void:true};}
  else if(type==='season.claim'){check(p.season===s.season.id,'SEASON_CHANGED');result=claimSeason(s,s.season,p.track??'all',p.level,events,seasonGrant(s,events));}
  else if(type==='daily.claim'){const reward=dailyReward(s);check(reward.available,'DAILY_NOT_READY',{nextAt:reward.nextAt});
    s.daily={lastClaimAt:now,streak:reward.day,total:s.daily.total+1,series:reward.seriesDay};s.cc+=reward.amount;recordSeasonGoal(s.season,'daily',1,now,events,metrics(s,{shift:true}).net);result={amount:reward.amount,day:reward.day,nextAt:now+K.dailyCooldownMs};events.push({type:'daily.claimed',...result});}
  else if(type==='wheel.spin'){check(['free','paid'].includes(p.wheel)&&(p.n===undefined||[1,10].includes(p.n))&&(p.entropy===undefined||integer(p.entropy,0,2147483646)),'INVALID_ARGUMENT');
    // the server sends fresh CSPRNG entropy with every spin (store.mjs); the state RNG is only the fallback of local tests
    const r=localRng(p.entropy??Math.floor(rng(s)*2147483647)),w=s.wheel,n=p.n??1,spins=[];
    if(p.wheel==='free'){check(n===1,'INVALID_ARGUMENT');const day=wheelDay(now);check(w.day!==day,'WHEEL_NOT_READY',{nextAt:(day+1)*864e5});w.day=day;spins.push(wheelSpin(s,'free',r,now,events));}
    else if(n===1&&w.first===1){w.first=2;spins.push(wheelSpin(s,'first',r,now,events));}
    else{check(w.credits>=n,'WHEEL_NO_SPINS',{credits:w.credits});for(let i=0;i<n;i++){w.credits--;spins.push(wheelSpin(s,'paid',r,now,events));}}
    result={wheel:p.wheel,spins,credits:w.credits};}
  else if(type==='progress.reset'){check(p.confirmed===true,'RESET_NOT_CONFIRMED');check(!s.repairJob&&!s.match,'GAME_BUSY');const fresh=createState(now,s.settings,s.season.anchor);fresh.daily=clone(s.daily);fresh.season=clone(s.season);
    // Paid level steps, slots and capacity steps are permanent: a reset keeps them, and the starter offer stays sold.
    for(const key of ['lv','slots','boost'])fresh[key]=clone(s[key]);fresh.starterOffer=!!s.starterOffer;fresh.packProgression=s.packProgression;
    // M12: a limited pack is one per account for good, with its status outfits and the permafrost access
    for(const k of C.packs)if(k.limit&&s.packs[k.id]){fresh.packs[k.id]=true;for(const id of k.skins)if(s.skins.includes(id)&&!fresh.skins.includes(id))fresh.skins.push(id);}if(s.frost)fresh.frost=true;if(s.frostSkin)fresh.frostSkin=s.frostSkin;
    // Bought outfits, Interconnect fabric and Shift automation are account purchases, not lab progress: a reset keeps them (audit 17.11.2026)
    for(const id of s.skins)if(!fresh.skins.includes(id))fresh.skins.push(id);fresh.techSkin=s.techSkin;fresh.hwOff=clone(s.hwOff??{});if(s.ic)fresh.ic=true;if(s.autoShift)fresh.autoShift=true;
    // M14: series GPUs are numbered and limited, so they wait in the fresh warehouse with their level
    fresh.inv=clone(allGpus(s).filter(g=>g.ser));
    fresh.consumables=clone(s.consumables);fresh.wheel=clone(s.wheel);fresh.store=clone(s.store??{});for(const unit of s.objs.filter(o=>o.superUnit)){const key=superStoreKey(unit.k);check((fresh.store[key]??0)<STORE_MAX,'DROP_STORE_FULL');storeAdd(fresh,key);}if(s.firstDrop)fresh.firstDrop=clone(s.firstDrop);fresh.bot=clone(s.bot);fresh.orders=clone(s.orders);
    // M7.2: the colours bought for USDG and stored instant armies stay; CC levels start over with the lab
    fresh.army.tier=clone(s.army.tier);fresh.army.rush=s.army.rush;fresh.army.auto=s.army.auto!==false;fresh.army.spells=[...(s.army.spells??C.breach.spells.default)];fresh.pvp.cups=s.pvp.cups;fresh.pvp.cupsBest=s.pvp.cupsBest;fresh.chess={...clone(s.chess),run:null};return{state:fresh,result:{reset:true},events:[{type:'progress.reset'}]};}
  if(s.setupStep<2)s.setupStep=objects(s,'rack').some(o=>o.gpus.length)?2:count(s,'rack')?1:0;
  if(events.some(e=>e.type==='raid.settled'&&e.winner==='me')||['object.upgrade','gpu.upgrade','shift.upgrade','cooling.buy','tariff.buy','room.expand'].includes(type)||type==='repair.finish'&&!result.replayed)recordSeasonGoal(s.season,'care',1,now,events,metrics(s,{shift:true}).net);
  quests(s,events);keepMined(s);events.push({type:'command.executed',command:type});validateState(s);return{state:s,result,events};
}

function validateMatch(m){if(m.mode==='breach'){check(validBreach(m),'INVALID_ARENA');return;}check(typeof m.id==='string'&&finite(m.stake)&&finite(m.t,0,60)&&typeof m.started==='boolean'&&typeof m.done==='boolean'&&typeof m.settled==='boolean','INVALID_ARENA');
  check(integer(m.rng,0,0xffffffff)&&integer(m.ei)&&Array.isArray(m.ev)&&Array.isArray(m.tasks)&&m.tasks.length===160&&m.tasks.every(x=>integer(x,60,150)),'INVALID_ARENA');
  for(const s of [m.me,m.op]){check(s&&s.racks?.length===3&&finite(s.rate)&&finite(s.tok)&&integer(s.ti,0,160)&&finite(s.score)&&Array.isArray(s.q),'INVALID_ARENA');
    check(s.racks.every(r=>typeof r.hot==='boolean')&&['idle','run','fix'].includes(s.tech.mode)&&integer(s.tech.target,-1,2)&&integer(s.tech.next,-1,2),'INVALID_ARENA');
    check(s.log===undefined||Array.isArray(s.log),'INVALID_ARENA');}
  check(m.mode===undefined||['ai','raid'].includes(m.mode),'INVALID_ARENA');
  if(m.mode==='raid')check(m.raid&&finite(m.raid.plan,0)&&typeof m.raid.revenge==='boolean'&&(m.raid.loot===null||finite(m.raid.loot,0))&&(m.raid.bot===undefined||m.raid.bot===true),'INVALID_ARENA');}
const multIn=(L,prog)=>L>=9?1:Math.pow(C.ai[L+1].m/C.ai[L].m,prog);
// The opponent mirrors the player's model (same level AND progress); only a ±4% luck factor differs.
function makeOpponent(s,seed){const opRnd=localRng(seed^0x9e3779b9),g=(opRnd()+opRnd()+opRnd()-1.5)/1.5;
  return{name:C.opponents[Math.floor(opRnd()*C.opponents.length)],lvl:aiLevel(s),prog:clamp(aiProgress(s),0,1),ratio:Math.exp(g*Math.log(K.arenaLuck)),skin:s.techSkin==='amber'?'graphite':'amber'};
}
// The defender's guard has the defender's luck factor drawn from the raid seed, as a sparring partner does.
const luck=seed=>{const r=localRng(seed^0x9e3779b9),g=(r()+r()+r()-1.5)/1.5;return Math.exp(g*Math.log(K.arenaLuck));};
function createMatch(s,now,o){const {seed}=o;
  const rnd=localRng(seed),ev=[],tasks=[];for(let t=5+rnd()*4;t<58;t+=8+rnd()*4)ev.push({t,i:Math.floor(rnd()*3)});for(let k=0;k<160;k++)tasks.push(60+Math.floor(rnd()*91));
  const side=(sx,lvl,rate,skin,name)=>({sx,lvl,skin,name,rate,racks:[{hot:false,at:0},{hot:false,at:0},{hot:false,at:0}],pend:null,tech:{x:sx*14,z:4,mode:'idle',target:-1,next:-1,until:0},tok:0,ti:0,solved:0,task:0,score:0,hotT:0,q:[],left:false});
  const L=aiLevel(s),a=o.op,me=side(-1,L,20*multIn(L,clamp(aiProgress(s),0,1))/Math.sqrt(a.ratio),s.techSkin,'You');
  const op={...side(1,a.lvl,20*multIn(a.lvl,a.prog)*Math.sqrt(a.ratio),a.skin,a.name),ratio:a.ratio,prog:a.prog};
  return{id:'arena-'+s.createdAt+'-'+(++s.arenaOfferSerial),mode:o.mode,offer:o.offer,seed,stake:o.stake,ev,ei:0,tasks,t:0,dur:60,done:false,winner:null,started:false,settled:false,startAt:now+2400,
    rng:(seed^0x51ed27)>>>0,me,op,...(o.raid?{raid:{...o.raid,loot:null}}:{})};
}
const stopTech=s=>{s.technician.control=null;s.technician.path=[];s.technician.mode='idle';};
// Human-like AI: 0.55–1.15 s to react, sometimes distracted for another 1–2.5 s (mean ≈ 1 s).
function aiReaction(m){return .55+.3*(rng(m)+rng(m))+(rng(m)<.08?1+1.5*rng(m):0);}
/** Raids made this UTC day (revenge not counted). */
export function raidToday(s){const day=Math.floor(s.lastAt/864e5);return s.raid.day===day?{day,n:s.raid.n}:{day,n:0};}
function raidRoll(s){const t=raidToday(s);s.raid.day=t.day;s.raid.n=t.n;}
/** M7.2: raids have no daily limit (the factory paces them); raid.n still counts up to the old five for older readers. */
export function raidAllowance(s){const t=raidToday(s),c=consumableStatus(s);return{...c,unlimited:true,today:t.n};}
function startRaidAttempt(s,m,events){raidRoll(s);const c=syncConsumables(s);if(!m.raid.revenge&&s.raid.n<K.raidDaily)s.raid.n++;
 if(!m.raid.bot&&paidShieldUntil(s)>s.lastAt){check(m.raid.shieldConsent===c.shieldUntil,'RAID_SHIELD_CONFIRM');c.shieldUntil=0;events.push({type:'raid.shield.broken'});}}
function refundRaidAttempt(s,m){const c=syncConsumables(s);if(m.raid.revenge)return;if(m.raid.paidAttempt){c.credits++;if(m.raid.attemptDay===c.day)c.used=Math.max(0,c.used-1);}if(!m.raid.paidAttempt&&(m.raid.attemptDay===undefined||m.raid.attemptDay===s.raid.day))s.raid.n=Math.max(0,s.raid.n-1);}

// Mostly floor-speed reactions over many orders: held for review instead of raiding.
export function botLike(s){const p=s.pvp;if(p.rx<K.arenaBotSamples)return false;const mean=p.rs/p.rx,sd=Math.sqrt(Math.max(0,p.rq/p.rx-mean*mean));
  return p.fast/p.rx>=K.arenaBotShare||sd<K.arenaBotSd;}
/** What a browser may see: hides the arena seed, match RNG and the overheat schedule beyond the next second. */
export function publicState(state){const s=clone(state);
  for(const pack of Object.values(s.firstDrop?.packs??{}))delete pack.seed;
  if(s.arenaOffer)s.arenaOffer.seed=0;
  if(s.match?.mode==='breach')s.match.seed=0;
  else if(s.match){const m=s.match;m.seed=0;m.rng=0;m.ev=m.ev.filter((e,i)=>i<m.ei||e.t<=m.t+K.arenaRevealAhead);m.op.q=m.op.q.filter(q=>q.at<=m.t+K.arenaRevealAhead);}
  if(s.chess?.run)s.chess.run.rng=0;
  return s;
}
function techGo(s,i){const k=s.tech;if(k.mode==='fix'){if(k.target!==i)k.next=i;return;}k.target=i;k.mode='run';}
function matchStep(m,dt){if(m.done||!m.started)return;const next=m.t+dt;m.t=m.dur-next<1e-9?m.dur:Math.min(m.dur,next);
  while(m.ei<m.ev.length&&m.ev[m.ei].t<=m.t){const e=m.ev[m.ei++];for(const side of [m.me,m.op])if(!side.racks[e.i].hot)side.racks[e.i]={hot:true,at:m.t};m.op.q.push({at:m.t+aiReaction(m),i:e.i});}
  if(m.me.pend&&m.t>=m.me.pend.at){const i=m.me.pend.i;m.me.pend=null;if(m.me.racks[i].hot)techGo(m.me,i);}
  m.op.q=m.op.q.filter(q=>{if(q.at>m.t)return true;if(m.op.racks[q.i].hot)techGo(m.op,q.i);return false;});
  for(const s of [m.me,m.op]){const k=s.tech;if(k.mode==='run'){const tx=s.sx*16.5,tz=-8+8*k.target,dx=tx-k.x,dz=tz-k.z,d=Math.hypot(dx,dz),distance=12*dt;
      if(d<=distance){k.x=tx;k.z=tz;k.mode='fix';k.until=m.t+1;}else{k.x+=dx/d*distance;k.z+=dz/d*distance;}}
    else if(k.mode==='fix'&&m.t>=k.until){s.racks[k.target].hot=false;k.mode='idle';if(k.next>=0){const next=k.next;k.next=-1;techGo(s,next);}}
    const hot=s.racks.filter(r=>r.hot).length;s.hotT+=hot*dt;s.tok+=s.rate*(3-hot)/3*dt;
    while(s.ti<m.tasks.length&&s.tok>=m.tasks[s.ti]){s.tok-=m.tasks[s.ti];s.ti++;s.solved++;}
    s.task=s.ti<m.tasks.length?s.tok/m.tasks[s.ti]:0;s.score=s.solved+s.task;
  }
  if(m.t>=m.dur){m.done=true;const a=m.me.score,b=m.op.score;m.winner=Math.abs(a-b)/Math.max(a,b,1e-9)<.005?'draw':a>b?'me':'op';}
}
function settle(s,events){const m=s.match;if(!m?.done||m.settled)return;m.settled=true;const p=s.pvp,r=m.winner==='me'?'w':m.winner==='op'?'l':'d';
  // The revealed seed lets anyone replay the match and check it against the commitment shown before it.
  // A raid counts in the raider's record; what it takes is the server's raid.loot once the defender's farm pays.
  // A bot farm has no owner: its loot is paid here, at once, and only on a win.
  if(m.mode==='raid'){p.n++;if(r==='w'){p.w++;p.streak++;p.best=Math.max(p.best,p.streak);}else if(r==='l'){p.l++;p.streak=0;}else p.d++;
    const bot=!!m.raid.bot;if(bot){m.raid.loot=r==='w'?m.raid.plan:0;s.cc+=m.raid.loot;}
    p.hist.unshift({r,a:m.me.score,b:m.op.score,op:m.op.name,offer:m.offer,seed:m.seed,raid:true,...(m.raid.revenge?{revenge:true}:{}),...(bot?{bot:true,loot:m.raid.loot}:{})});
    events.push({type:'raid.settled',raid:m.offer,winner:m.winner,revenge:m.raid.revenge,...(bot?{bot:true}:{})});}
  else p.hist.unshift({r,a:m.me.score,b:m.op.score,op:m.op.name,offer:m.offer,seed:m.seed,practice:true});
  p.hist=p.hist.slice(0,8);events.push({type:'arena.settled',matchId:m.id,winner:m.winner,mode:m.mode||'ai'});
}
/** M7.1: a finished breach. Nothing landed — the raid is void and costs nothing. Otherwise ★ or more is a win; a bot pays
 * its plan × share at once, a farm pays through the server (raid.robbed, then raid.loot), even with no stars. */
function settleBreach(s,events){const m=s.match;if(!m.done||m.settled)return;m.settled=true;const p=s.pvp,R=m.res,bot=!!m.raid.bot;
  // M7.2: robots that never landed or still stand go back to the camp
  if(m.army.camp&&s.army){const back=breachSurvivors(m);for(const k of UNITS)s.army.camp[k]+=back[k]??0;}
  if(!m.used){m.winner='void';p.hist.unshift({r:'r',a:0,b:0,op:m.op.name,offer:m.offer,raid:true,breach:true});p.hist=p.hist.slice(0,8);
    events.push({type:'raid.void',raid:m.offer},{type:'arena.settled',matchId:m.id,winner:'void',mode:'breach'});return;}
  const win=R.stars>=1,bonus=raidBonus(s,R.stars);m.winner=win?'me':'op';p.n++;if(win){p.w++;p.streak++;p.best=Math.max(p.best,p.streak);}else{p.l++;p.streak=0;}
  if(bot){m.raid.loot=Math.floor(m.raid.plan*R.share);s.cc+=m.raid.loot;}
  // 23.10.2026: the league bonus is new CC, taken from nobody
  if(bonus){m.raid.bonus=bonus;s.cc+=bonus;}
  // M7.2 cups: a player raid wins its offer by stars or loses it at 0★; a bot gives a cup a star in the first league only
  let cups=0;if(p.cups!==undefined){const was=p.cups,o=m.raid.cups,d=bot?(was<CUPS.botMax?R.stars*CUPS.bot:0):o?(win?Math.round(o.win*R.stars/3):-o.lose):0;
    p.cups=Math.max(0,was+d);p.cupsBest=Math.max(p.cupsBest,p.cups);cups=p.cups-was;m.raid.cupsWon=cups;}
  p.hist.unshift({r:win?'w':'l',a:R.stars,b:R.pct,op:m.op.name,offer:m.offer,seed:m.seed,raid:true,breach:true,stars:R.stars,pct:R.pct,share:R.share,cups,...(R.honey?{honey:R.honey}:{}),...(bonus?{bonus}:{}),...(m.raid.revenge?{revenge:true}:{}),...(bot?{bot:true,loot:m.raid.loot}:{})});p.hist=p.hist.slice(0,8);
  events.push({type:'raid.settled',raid:m.offer,winner:m.winner,breach:true,stars:R.stars,pct:R.pct,share:R.share,cups,...(R.honey?{honey:R.honey}:{}),...(bonus?{bonus}:{}),revenge:m.raid.revenge,...(bot?{bot:true}:{})},{type:'arena.settled',matchId:m.id,winner:m.winner,mode:'breach'});
}
// Fixed ticks from the start time: the same match is simulated identically whenever requests arrive.
function advanceArena(s,events){const m=s.match;if(m.mode==='breach'){breachAdvance(m,s.lastAt);settleBreach(s,events);return;}if(m.done){settle(s,events);return;}
  const target=Math.min(m.dur,(s.lastAt-m.startAt)/1000);if(target<=0)return;m.started=true;
  while(!m.done&&m.t+K.arenaTick<=target+1e-9)matchStep(m,K.arenaTick);settle(s,events);
}
