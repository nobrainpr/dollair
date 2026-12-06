import {pathToFileURL} from 'node:url';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
// Audit fixtures only: no live DB or network, assertions describe baseline findings.
// After fixing findings update these assertions, never add them as desired behavior to CI.
const ROOT=process.cwd();
const OUTPUT=process.argv[2]??ROOT+'/work/economy-audit-results.json';
const d=await import(pathToFileURL(ROOT+'/src/dollair-lab/domain.js'));
const pool=await import(pathToFileURL(ROOT+'/src/dollair-lab/pool.js'));
const sim=await import(pathToFileURL(ROOT+'/tools/server/progression-sim.mjs'));
const T=Date.UTC(2026,9,26),C=d.catalogue, K=d.RULES;
const run=(s,type,payload={},extra={})=>d.execute(s,{type,payload},{now:s.lastAt,active:true,...extra});
function cell(s,kind){const [w,h]=C.grid[s.dc];for(let j=h-1;j>=0;j--)for(let i=0;i<w;i++)if(d.canPlace(s,i,j,kind))return{kind,i,j};throw Error('space');}
function fixture(){let s=d.createState(T);s=run(s,'object.place',cell(s,'rack')).state;s=run(s,'gpu.install',{rackId:s.objs.find(o=>o.k==='rack').id,t:0}).state;s.q=9;s.tutorialIncidentAt=null;s.nextIncidentAt=1e9;s.cc=1e9;return s;}
const out={at:new Date().toISOString(),code:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),scope:'Synthetic fixtures, no live writes',hashes:{},proofs:{}};
for(const f of ['src/dollair-lab/catalog.js','src/dollair-lab/domain.js','src/dollair-lab/pool.js','server/dollair-lab/store.mjs','server/dollair-lab/payments.mjs'])out.hashes[f]=createHash('sha256').update(readFileSync(ROOT+'/'+f)).digest('hex');
// Refund contains GPU expenditure while the hardware remains owned.
{
 let s=fixture(),r=s.objs.find(o=>o.k==='rack');s.dc=3;s.lv.gpu=3;s.objs.find(o=>o.k==='power').L=100;
 s=run(s,'gpu.extract',{rackId:r.id,index:0}).state;
 const before=s.cc,oldSpent=s.objs.find(o=>o.id===r.id).spent;
 const install=run(s,'gpu.install',{rackId:r.id,t:3});s=install.state;
 const upgrade=run(s,'gpu.upgrade',{rackId:r.id,index:0,n:4});s=upgrade.state;
 const sale=run(s,'object.sell',{id:r.id});s=sale.state;
 const hardware=s.inv.find(g=>g.t===3);assert.equal(hardware.L,5);
 const gpuCost=install.result.cost+upgrade.result.cost;
 assert.ok(Math.abs(sale.result.refund-.5*(oldSpent+gpuCost))<1e-6);
 out.proofs.rackRefund={install:install.result.cost,upgrade:upgrade.result.cost,oldSpent,refund:sale.result.refund,incorrectGPURefund:gpuCost/2,hardwareRetained:hardware,netCCChange:s.cc-before};
}
// Previously mined CC spent on a room still leaves the cumulative raid.mined mark.
{
 let s=fixture();s.cc=300;s.raid.mined=300;
 s=run(s,'room.expand').state;assert.equal(s.cc,0);
 const grant=run(s,'purchase.grant',{type:'shop.upgrade',id:'kit',order:'0x'+'a'.repeat(64)},{internal:true});s=grant.state;
 assert.ok(s.cc>0&&d.raidBase(s)>0);
 out.proofs.paidCCLootable={earnedBeforeSpending:300,spentOnRoom:300,CCAfterSpending:0,CCFromVerifiedKit:s.cc,raidMinedCounter:s.raid.mined,raidBaseAfterKit:d.raidBase(s),fullRaidPlan:Math.floor(.05*d.raidBase(s))};
}
// At zero cooling the income floor bypasses condition / cooling; compare net savings.
{
 let s=fixture();const r=s.objs.find(o=>o.k==='rack');r.gpus=[{t:2,L:9}];s.dc=2;s.objs.find(o=>o.k==='power').L=30;s.objs.find(o=>o.k==='cool').L=30;s.train=0;s.shiftUntil=1e6;
 const cooled=d.metrics(s),cold=structuredClone(s);cold.objs=cold.objs.filter(o=>o.k!=='cool');const zero=d.metrics(cold);
 out.proofs.noCooling={cooled:{cp:cooled.cp,net:cooled.net,elec:cooled.elec},zero:{cp:zero.cp,net:zero.net,gross:zero.gross,elec:zero.elec},ratio:zero.net/cooled.net};
}
// Optional activities and relative prices in game hours, real minutes at x60.
out.pricing={allLevelUnlocks:C.unlocks.filter(x=>x.kind&&['gpu','rack','power','cool'].includes(x.kind)).reduce((n,x)=>n+x.p,0)/100,botCare21:9.99,threeWeekly:3*2.99,markup21:(9.99/(3*2.99)-1)*100,kitGameHours:12,kitActiveRealMinutes:12,accelGameHours:24,accelActiveRealMinutes:24,train1hRealMinutes:60};
out.packPower=C.packs.map(p=>{let s=fixture();s=run(s,'purchase.grant',{type:'shop.pack',id:p.id,order:'0x'+'b'.repeat(64)},{internal:true}).state;
 const one=d.tierKw(p.gpu[0],p.gpu[1]),freeMax=d.buildLimit(s,'power')*d.powerCapacity(9);
 return{id:p.id,price:p.p/100,powerPerGiftGPU:one,allGiftGPUsPower:one*p.gpu[2],powerBlocksWithoutExtraPurchase:d.buildLimit(s,'power'),maxTotalFreeCapacity:freeMax,canEverFitOneGiftWithFreePower:one<=freeMax,frostIncluded:!!p.frost};});
// A non-existent hash extends a limited-stock hold without any verification.
{
 const {openLabStore}=await import(pathToFileURL(ROOT+'/server/dollair-lab/store.mjs'));let now=T;
 const store=openLabStore({domain:d,epoch:d.LAB_EPOCH,now:()=>now,paidOnly:true});
 const session=store.authenticate(null,true);store.ensure(session.accountId);
 const orderId='0x'+'c'.repeat(64),result=store.openOrder(session.accountId,{orderId,type:'shop.pack',id:'hyper',item:'0x'+'d'.repeat(64),amount:'99990000',chainId:4663,store:'0x'+'1'.repeat(40),fromBlock:100,ttl:7200000});
 assert.equal(result.ok,true);
 const initially=store.view(session.accountId).limited.hyper.left;
 store.attachTx(session.accountId,orderId,'0x'+'e'.repeat(64));now+=30*86400000;
 const later=store.view(session.accountId).limited.hyper.left;assert.equal(later,initially);
 out.proofs.limitedHold={initialLeft:initially,leftAfterThirtyDaysWithoutPayment:later,orderStatus:store.paymentRow(orderId).status,scope:'In-memory store only, placeholder hash; no blockchain or live request'};
 store.close();
}
out.gpuROI=C.gpu.map((g,t)=>({tier:t,baseCP:g.cp,install:g.c0*10,installCCperCP:g.c0*10/g.cp,upgrade1to2:g.c0*2*1.07,incrementCCperCP:g.c0*2*1.07/g.cp,relativeKWperCP:d.tierKw(t,1)/g.cp}));
out.progression={};
for(const [name,opt] of [['free10h',{minutes:600}],['free72h',{minutes:4320,checkpoints:[600,1440,2880,4320]}],['free2x15x7days',{sessions:Array.from({length:14},()=>({minutes:15,gapH:11.75})),checkpoints:[15,30,60,120,210]}],['unlocked10h',{rules:{},minutes:600}]]){const r=sim.simulate(opt);out.progression[name]=r;}
// Daily pools at constant participant counts/rates: reference block at an untouched pool.
out.pool={initialRate:pool.emissionRate(pool.POOL.total),initialCap:pool.shareCap(pool.POOL.total),halfLifeFullUseDays:pool.POOL.halfLifeDays,scenarios:[]};
for(const [n,rate] of [[1,.01],[5,.01],[100,.01],[1000,.01],[1,2.4],[5,2.4],[10,2.4],[100,2.4],[1000,2.4]]){
 const p=pool.distribute({remaining:pool.POOL.total,seconds:60,miners:Array.from({length:n},(_,i)=>({id:i,work:rate*60}))});out.pool.scenarios.push({accounts:n,requestedRate:rate,perAccountPerSecond:p.rows.get(0).total/60,dailyIfUnchanged:p.rows.get(0).total*1440,poolUse:p.paid/p.emitted});
}
out.proofs.poolEstimate=[];
for(const [remaining,smallRate] of [[1e8,.1],[1e7,.01]]){
 const miners=[...Array.from({length:4},(_,i)=>({id:i,work:2.4*60})),{id:4,work:smallRate*60}],actual=pool.distribute({remaining,seconds:60,miners}).rows.get(4).total/60,displayEstimate=pool.estimate({remaining,rate:smallRate,othersWeight:9.6});
 out.proofs.poolEstimate.push({remaining,largeAccounts:4,largeRateEach:2.4,smallRate,actual,displayEstimate,ratio:actual/displayEstimate});
}
// Deterministic randomized invariant checks, including referral weight and account caps.
{
 let seed=9231,random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
 for(let k=0;k<1000;k++){const remaining=10**(random()*8),seconds=1+random()*86400,n=1+Math.floor(random()*80),miners=Array.from({length:n},(_,i)=>({id:i,work:10**(random()*8-4),referrer:i>0?Math.floor(random()*i):null,refActive:random()>.4})),p=pool.distribute({remaining,seconds,miners});
  const sum=[...p.rows.values()].reduce((a,r)=>a+r.total,0);assert.ok(sum<=p.emitted*(1+1e-10));assert.ok(sum<=remaining*(1+1e-10));for(const r of p.rows.values()){assert.ok(r.total>=0&&r.total<=p.cap*(1+1e-10));assert.ok(Math.abs(r.total-r.own-r.ref)<1e-7);}
 }out.pool.invariantCases=1000;
}
// Upper bound at fixed hardware (not a forecast or token valuation).
out.activities={chessFullGameGameHours:.25*(10+.2*10*9/2+2),chessMaxFiveGameHours:5*.25*(10+.2*10*9/2+2),raidTopLeagueFullWinMaxStreakHours:2.5*1.5,raidRustFullWinMaxStreakHours:.25*1.5,dailyCC:50,tutorialCC:C.quests.reduce((n,q)=>n+q.rw,0),seasonMaxXP:21*(60+30+50),seasonNeededXP:1500,seasonMinDaysWithoutCare:Math.ceil(1500/90),seasonMinDaysAllGoals:Math.ceil(1500/140)};
// Constant-state active/offline and shift thresholds, with no purchases or repairs.
{
 let s=fixture();s.tp=C.ai[5].tp;s.shiftUntil=1e8;s.train=.3;s.bot={on:true,spent:0,n:{shift:0,fix:0,service:0}};
 const a=d.advance(s,{now:T+3600000,active:true}).state,b=d.advance(s,{now:T+3600000,active:false}).state;
 out.proofs.offline={activeCC:a.cc-s.cc,offlineCC:b.cc-s.cc,activeTP:a.tp-s.tp,offlineTP:b.tp-s.tp,activeHash:a.hs-s.hs,offlineHash:b.hs-s.hs,capRealHours:12};
}
// Chess's server engine accepts the next battle at the exact same timestamp as the last.
{
 const chess=await import(pathToFileURL(ROOT+'/src/dollair-lab/chess.js'));
 const {turn}=await import(pathToFileURL(ROOT+'/tools/server/chess-sim.mjs'));
 out.chess=[];
 for(const boost of [d.aiBoost(K.arenaUnlock,0),2]){const rows=[];
  for(let i=0;i<300;i++){const r=chess.chessNew('audit',i*7919+1,T);let predictedReplaySeconds=0;
   while(!r.done){turn(r);const res=chess.chessFight(r,{name:'bot',board:chess.chessBot(r.round,i*31+r.round,chess.chessKinds(r))},boost,T);predictedReplaySeconds+=res.t+4;}
   rows.push({wins:r.wins,losses:r.losses,full:r.wins>=10,rating:Math.max(-40,Math.min(60,r.wins*5-r.losses*4+(r.wins>=10?15:0))),rewardFactor:r.wins+.2*r.wins*(r.wins-1)/2+(r.wins>=10?2:0),predictedReplaySeconds});
  }
  const mean=k=>rows.reduce((a,r)=>a+Number(r[k]),0)/rows.length;
  out.chess.push({runs:rows.length,AIboost:boost,meanWins:mean('wins'),meanLosses:mean('losses'),fullRate:mean('full'),meanRatingDelta:mean('rating'),meanRewardGameHours:.25*mean('rewardFactor'),replaySecondsNotEnforced:mean('predictedReplaySeconds'),elapsedServerClockSeconds:0});
 }
 out.proofs.chessTimeGate={acceptedNextBattlesAtSameTimestamp:true,scope:'Pure authoritative chess engine, server command path has no lower clock bound; HTTP rate limits still apply'};
}
{const s=fixture();s.tp=C.ai[9].tp;s.ic=true;out.proofs.uselessAcceleration={ASIaccelPurchasable:d.purchasable(s,'shop.upgrade','accel').ok,ASIaccelForecast:d.accelForecast(s)};assert.equal(out.proofs.uselessAcceleration.ASIaccelPurchasable,true);}
mkdirSync(dirname(OUTPUT),{recursive:true});writeFileSync(OUTPUT,JSON.stringify(out,null,2));
console.log(JSON.stringify({output:OUTPUT,poolInvariantCases:out.pool.invariantCases,chessGames:out.chess.reduce((n,r)=>n+r.runs,0),proofs:Object.keys(out.proofs)}));
