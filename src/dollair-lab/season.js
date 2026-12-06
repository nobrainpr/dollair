/** M8. Real-time ledger; buying premium never creates XP or ranking points. */
import {storeAdd} from './warehouse.js';
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const up=id=>({buy:['shop.upgrade',id]}),slot=k=>({buy:['shop.unlock','slot-'+k]});
/* The Premium track (asked by the user 29.10.2026: real upgrades of racks and robots instead of CC and boosts; the free
 * track keeps CC and boosts). Each level lists its prizes in order, in the fortune wheel's form (src/dollair-lab/wheel.js),
 * resolved when claimed: the first one the player can still use is given, otherwise the level's CC fixed when it was
 * earned (premiumCc game hours of shift income, at least premiumMin). Extra prize kinds: spins paid-wheel credits,
 * up free levels for every rack/GPU/robot kind/defence kind (within their usual caps and paid steps). */
const paid=[
  ['spins-3',[{spins:3}]],
  ['robots-1',[{up:{robot:1}},{up:{rack:2}}]],
  ['slot',[slot('rack'),slot('power'),slot('cool')]],
  ['racks-3',[{up:{rack:3}}]],
  ['robot-colour',[{next:'robot'},{up:{robot:1}}]],
  ['defence-2',[{up:{def:2}},{up:{rack:2}}]],
  ['level-step',[{next:'kind'},{up:{rack:3,gpu:3}}]],
  ['robots-2',[{up:{robot:2}},{up:{gpu:3}}]],
  ['spins-5',[{spins:5}]],
  ['capacity',[{next:'boost'},slot('power'),slot('cool')]],
  ['gpus-5',[{up:{gpu:5}}]],
  ['robot-colour-2',[{next:'robot'},{up:{robot:2}}]],
  ['skin',[{any:[['shop.skin','polar'],['shop.skin','case'],['shop.skin','light']]},{spins:3}]],
  ['mega',[{up:{robot:3,rack:5,def:2}}]],
  ['grand',[up('bot'),up('ic'),up('auto'),{spins:10}]]].map(([id,prize])=>({id,prize}));
export const SEASON=freeze({days:21,levels:15,xpPerLevel:100,price:999,dayMs:86400000,purchaseCutoffMs:7500000,
  quests:[{id:'work',target:300,xp:60},{id:'daily',target:1,xp:30},{id:'care',target:1,xp:50}],
  streak:{7:200,30:1000},paid,premiumCc:4,premiumMin:500});
export const premiumLevel=id=>SEASON.paid.find(x=>x.id===id);
const period=SEASON.days*SEASON.dayMs;
const daily=at=>({day:Math.floor(at/SEASON.dayMs),work:0,daily:0,care:0,done:[]});
export const seasonClock=(anchor,at)=>{const n=Math.max(0,Math.floor((at-anchor)/period));return{id:'s'+(n+1),number:n+1,anchor,startAt:anchor+n*period,endAt:anchor+(n+1)*period};};
export const freshSeason=(anchor,at)=>({...seasonClock(anchor,at),xp:0,premium:false,free:[],paid:[],quotes:[],daily:daily(at)});
export const seasonLevel=v=>Math.min(SEASON.levels,Math.floor(v.xp/SEASON.xpPerLevel));
/** Quotes are fixed when a level is earned, including premium rewards earned before purchasing. */
export function seasonReward(track,n,rate=0){
  if(track==='free'&&n%5===0)return{kind:'boost',hours:6};
  const income=Number.isFinite(rate)?Math.max(0,Math.min(rate,1e15)):0;
  if(track==='paid')return{kind:'item',id:SEASON.paid[n-1].id,cc:Math.round(Math.max(SEASON.premiumMin,income*SEASON.premiumCc)*100)/100};
  return{kind:'cc',amount:Math.round(Math.max(25,income*.1)*100)/100};
}
export function validateSeason(v){
  const integer=n=>Number.isSafeInteger(n)&&n>=0,ids=SEASON.quests.map(q=>q.id),reward=r=>r&&(r.kind==='boost'&&[6,24].includes(r.hours)||r.kind==='cc'&&Number.isFinite(r.amount)&&r.amount>=0||r.kind==='item'&&!!premiumLevel(r.id)&&Number.isFinite(r.cc)&&r.cc>=0);
  if(!v||!integer(v.anchor)||!integer(v.startAt)||!integer(v.endAt)||v.endAt-v.startAt!==period||v.startAt<v.anchor||(v.startAt-v.anchor)%period||
    v.id!=='s'+((v.startAt-v.anchor)/period+1)||v.number!==(v.startAt-v.anchor)/period+1||!integer(v.xp)||v.xp>SEASON.days*140||typeof v.premium!=='boolean')return false;
  for(const key of['free','paid'])if(!Array.isArray(v[key])||v[key].length>SEASON.levels||new Set(v[key]).size!==v[key].length||v[key].some(n=>!integer(n)||n<1||n>seasonLevel(v)))return false;
  if(!v.premium&&v.paid.length||!Array.isArray(v.quotes)||v.quotes.length!==seasonLevel(v)||v.quotes.some(q=>!reward(q?.free)||!reward(q?.paid)))return false;
  const d=v.daily;if(!d||!integer(d.day)||!Array.isArray(d.done)||d.done.length>ids.length||new Set(d.done).size!==d.done.length||d.done.some(id=>!ids.includes(id)))return false;
  return SEASON.quests.every(q=>Number.isFinite(d[q.id])&&d[q.id]>=0&&d[q.id]<=q.target&&(!d.done.includes(q.id)||d[q.id]===q.target));
}
export function rotateSeason(state,at,onEnd=()=>{}){
  const old=state.season;if(at<old.startAt)return;
  if(seasonClock(old.anchor,at).id!==old.id){onEnd(old);state.season=freshSeason(old.anchor,at);}
  else if(old.daily.day<Math.floor(at/SEASON.dayMs))old.daily=daily(at);
}
export function recordSeasonGoal(v,id,amount,at,events,rate=0){
  if(at<v.startAt||at>=v.endAt||Math.floor(at/SEASON.dayMs)<v.daily.day)return;
  const q=SEASON.quests.find(q=>q.id===id);if(!q||!Number.isFinite(amount)||!(amount>0))return;
  if(v.daily.day!==Math.floor(at/SEASON.dayMs))v.daily=daily(at);
  const d=v.daily;if(d.done.includes(id))return;d[id]=Math.min(q.target,d[id]+amount);
  if(d[id]>=q.target){d.done.push(id);v.xp+=q.xp;
    while(v.quotes.length<seasonLevel(v)){const n=v.quotes.length+1;v.quotes.push({free:seasonReward('free',n,rate),paid:seasonReward('paid',n,rate)});}
    events.push({type:'season.quest.completed',id,xp:q.xp,season:v.id});}
}
/** grant(reward) gives a Premium item reward and returns what was given, or null when none of its prizes is of use
 * (then its fixed CC is paid). Quotes earned before the Premium track (cc, boost) are paid as quoted. */
export function claimSeason(state,v,track,level,events,grant=()=>null){
  if(!['free','paid','all'].includes(track)||level!==undefined&&(!Number.isInteger(level)||level<1||level>SEASON.levels))throw Object.assign(Error('INVALID_ARGUMENT'),{code:'INVALID_ARGUMENT'});
  if(track==='paid'&&!v.premium)throw Object.assign(Error('PASS_REQUIRED'),{code:'PASS_REQUIRED'});
  const out={count:0,cc:0,hours:0,items:[]};
  for(const key of track==='all'?(v.premium?['free','paid']:['free']):[track]){
    for(let n=1;n<=seasonLevel(v);n++){if(level!==undefined&&level!==n||v[key].includes(n))continue;
      const r=v.quotes[n-1][key];let g;
      if(r.kind==='item'){g=grant(r);if(!g){state.cc+=r.cc;g={cc:r.cc};}if(g.cc)out.cc+=g.cc;out.items.push({level:n,id:r.id,g});}
      else if(r.kind==='cc'){state.cc+=r.amount;out.cc+=r.amount;}else{storeAdd(state,'accel-'+r.hours,1,events);out.hours+=r.hours;}
      v[key].push(n);out.count++;events.push({type:'season.reward.claimed',season:v.id,track:key,level:n,...r,...(g?{g}:{})});}
  }
  if(!out.count)throw Object.assign(Error('REWARD_NOT_READY'),{code:'REWARD_NOT_READY'});return out;
}
export function syncSeason(state,at,events,grant){
  rotateSeason(state,at,old=>{if(old.quotes.length){try{claimSeason(state,old,'all',undefined,events,grant);}catch(e){if(e.code!=='REWARD_NOT_READY')throw e;}}
    events.push({type:'season.ended',season:old.id,xp:old.xp});});
}
/** Split work at UTC and season boundaries. The store already limits active time to its presence lease. */
export function recordSeasonWork(state,from,to,events,rate=0,grant){
  let at=Math.max(from,state.season.startAt);while(at<to){syncSeason(state,at,events,grant);const end=Math.min(to,(Math.floor(at/SEASON.dayMs)+1)*SEASON.dayMs,state.season.endAt);
    recordSeasonGoal(state.season,'work',(end-at)/1000,at,events,rate);at=end;}
}
export function seasonDescription(s,rate=0){const v=s.season;if(!v)return null;const level=seasonLevel(v);return{...v,level,levels:SEASON.levels,xpPerLevel:SEASON.xpPerLevel,price:SEASON.price,
  purchaseOpen:s.lastAt>=v.startAt&&v.endAt-s.lastAt>SEASON.purchaseCutoffMs,
  quests:SEASON.quests.map(q=>({...q,count:v.daily[q.id],done:v.daily.done.includes(q.id)})),
  rewards:Array.from({length:SEASON.levels},(_,i)=>({level:i+1,earned:i<level,free:v.quotes[i]?.free??seasonReward('free',i+1,rate),paid:v.quotes[i]?.paid??seasonReward('paid',i+1,rate),freeClaimed:v.free.includes(i+1),paidClaimed:v.paid.includes(i+1)}))};}
