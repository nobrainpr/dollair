#!/usr/bin/env node
/** Deterministic composition audit on the actual engines. Equal chess purchase costs/slots;
 * equal raid camp capacity, legal AI unlocks, symmetric upgrades and both support slots.
 * This measures scripted matchups, not player win rates. Run with --json to keep evidence. */
import {catalogue as C,raidField,aiLevel,aiProgress} from '../../src/dollair-lab/domain.js';
import {chessBattle,lobbyNew,lobbyResolve,validBoard} from '../../src/dollair-lab/chess.js';
import {createBreach,breachAdvance,breachDeploy,breachEmp,breachFpv,deployable,army,fortify,botField} from '../../src/dollair-lab/breach.js';
import {simulate} from './progression-sim.mjs';

const K=Object.keys(C.chess.units),mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const rear=k=>['radio','solder','hacker','printer','pilot'].includes(k);
export function board(kinds,colour=0,star=1,offset=0){const rows={};return kinds.map((k,index)=>{
  const front=rear(k)?0:k==='loader'?3:2,n=rows[front]??0;rows[front]=n+1;
  const y=front===0?Math.floor(n/7):front-Math.floor(n/7);
  return {p:K.indexOf(k)*4+(Array.isArray(colour)?colour[index]:colour),s:star,x:(n*2+offset)%7,y};});}
export function chessReport(){
  const comps=Object.fromEntries(K.flatMap(k=>[[k,Array(4).fill(k)],...(k==='loader'?[]:[['loader+'+k,['loader','loader',k,k]]])]));
  const rows=Object.fromEntries(Object.keys(comps).map(k=>[k,{games:0,wins:0,timeout:0,damage:0}]));
  for(const [a,ak] of Object.entries(comps))for(const [b,bk] of Object.entries(comps))if(a!==b)
    for(const colour of [0,1,2,3,[0,1,2,3]])for(let star=1;star<=3;star++)for(const offset of [0,1,3]){
      const me=board(ak,colour,star,offset),op=board(bk,colour,star,(offset+1)%7),f=chessBattle(me,op);
      const r=rows[a];r.games++;r.wins+=+f.win;r.timeout+=+f.timeout;r.damage+=f.odmg;
    }
  return Object.fromEntries(Object.entries(rows).map(([k,r])=>[k,{...r,winRate:r.wins/r.games,timeout:r.timeout/r.games,damage:r.damage/r.games}]));
}
/** Real six-seat rounds, both pair orientations, equal purchased costs and legal boards of 2–8 pieces.
 * Mirrors are recorded separately: the defender keeps exact ties, so mirror win rate is not a fairness target. */
export function lobbyReport(){
  const rows=[],mirrors=[];
  const templates={tank:['loader'],printer:['loader','printer'],pilot:['loader','pilot'],
    radio:['loader','radio'],swarm:['scrap'],mixed:['loader','radio','scrap','hacker']};
  for(const size of [2,4,6,8])for(const colour of [0,3])for(const star of [1,3])for(const ai of [1,2])for(const offset of [0,1,3]){
    const boards=Object.values(templates).map(ks=>board(Array.from({length:size},(_,i)=>ks[i%ks.length]),colour,star,offset));
    if(!boards.every(validBoard))throw Error('invalid lobby audit board');
    for(let seed=1;seed<=6;seed++){
      const L=lobbyNew('audit',boards.map((_,i)=>({id:String(i),name:String(i)})),seed,0);
      const out=lobbyResolve(L,boards,boards.map(()=>ai),0);
      rows.push({size,colour,star,ai,offset,seed,hp:L.p.map(p=>p.hp),wins:out.map(o=>o.win)});
    }
    for(let i=0;i<boards.length;i++){
      const f=chessBattle(boards[i],boards[i],ai,ai);
      mirrors.push({size,colour,star,ai,offset,plan:Object.keys(templates)[i],win:f.win,t:f.t,timeout:f.timeout});
    }
  }
  const campaigns=[];
  for(const ai of [1,2])for(let seed=1;seed<=24;seed++){
    const L=lobbyNew('campaign',Object.keys(templates).map(id=>({id,name:id})),seed,0);
    while(!L.done){const size=Math.min(8,2+Math.floor(L.round/2)),colour=Math.min(3,Math.floor(L.round/4)),star=Math.min(3,1+Math.floor(L.round/8));
      const boards=Object.values(templates).map(ks=>board(Array.from({length:size},(_,i)=>ks[i%ks.length]),colour,star,seed%7));
      if(!boards.every(validBoard))throw Error('invalid campaign board');
      lobbyResolve(L,boards,boards.map(()=>ai),L.round*60000);
    }
    if(new Set(L.p.map(p=>p.place)).size!==6)throw Error('invalid lobby places');
    campaigns.push({seed,ai,rounds:L.round,places:L.p.map(p=>p.place)});
  }
  return {rounds:rows.length,games:rows.length*3,mirrors:mirrors.length,
    mirrorAttackerWins:mirrors.filter(r=>r.win).length,
    plans:Object.fromEntries(Object.keys(templates).map((k,i)=>[k,{games:rows.length,winRate:mean(rows.map(r=>+r.wins[i])),hp:mean(rows.map(r=>r.hp[i])),campaignPlace:mean(campaigns.map(r=>r.places[i]))}])),rows,mirrorRows:mirrors,campaigns};
}
let marks;
export function raidReport(){
  marks??=simulate({minutes:6000,checkpoints:[30,60,240,1500,6000],states:true}).marks;
  const rows=[];
  for(const mk of marks){const s=mk.state,me={lvl:aiLevel(s),prog:aiProgress(s)},open=Object.keys(C.breach.units).filter(k=>me.lvl>=C.army.ai[k]);
    for(const upgraded of [false,true]){const lv=upgraded?Math.min(C.army.lvMax,3+me.lvl):1;
      const fields=[['farm',raidField(s),1],['fortified',fortify(raidField(s),me.lvl,lv),1],
        ...C.raidBots.flatMap((b,i)=>[1,7,31].map(seed=>['bot-'+b.id+'-'+seed,botField(i,s,me,true,seed),b.ratio]))];
      const plans=Object.fromEntries(open.flatMap(k=>[[k,[[k,1]]],...(k==='loader'?[]:[['loader+'+k,[['loader',.5],[k,.5]]]])]));
      const mix=open.filter(k=>C.army.mix[k]>0),total=mix.reduce((n,k)=>n+C.army.mix[k],0);
      plans.default=mix.map(k=>[k,C.army.mix[k]/total]);
      for(const [lab,field,luck] of fields)for(const [plan,shares] of Object.entries(plans)){
        const camp=Object.fromEntries(Object.keys(C.breach.units).map(k=>[k,0]));let left=army(me.lvl);
        for(const [k,share] of shares){const n=Math.floor(army(me.lvl)*share/C.breach.units[k].n);camp[k]+=n;left-=n*C.breach.units[k].n;}camp.scrap+=left;
        const m=createBreach({id:'balance',offer:'balance',seed:1,now:0,field,me,op:me,luck,raid:{plan:100},troops:{camp,lv:Object.fromEntries(open.map(k=>[k,lv])),emp:lv,spells:['emp','fpv']}});
        const cells=[];for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(deployable(m,i,j))cells.push([i,j]);
        const targets=m.ms.filter(o=>!o.wall),near=([i,j])=>Math.min(...targets.map(o=>Math.hypot(i+.5-o.i-o.w/2,j+.5-o.j-o.h/2)));
        cells.sort((a,b)=>near(a)-near(b)||a[0]-b[0]||a[1]-b[1]);
        const commands=[];let t=1;
        for(const [k,n] of Object.entries(camp).sort(([a],[b])=>(a==='loader'?-1:0)-(b==='loader'?-1:0)))for(let i=0;i<n;i++){const c=cells[i%3];commands.push([t,m=>breachDeploy(m,k,...c)]);t+=.2;}
        const centre=o=>[o.i+o.w/2,o.j+o.h/2],guns=m.ms.filter(o=>o.dmg!==undefined);
        const covered=o=>{const [x,y]=centre(o);return guns.filter(g=>Math.hypot(g.i+g.w/2-x,g.j+g.h/2-y)<=C.breach.emp.r).length;};
        const empTarget=[...m.ms].sort((a,b)=>covered(b)-covered(a))[0];
        commands.push([3,m=>{const o=m.ms.find(o=>o.k==='cool'&&o.down===null)??m.ms.find(o=>o.k==='holo'&&o.down===null);if(o)breachFpv(m,o.i,o.j);}],[5,m=>breachEmp(m,empTarget.i,empTarget.j)]);
        for(const [at,act] of commands.sort((a,b)=>a[0]-b[0])){breachAdvance(m,at*1000);if(m.done)break;act(m);}breachAdvance(m,1e9);
        rows.push({minutes:mk.min,ai:me.lvl,lv,lab,plan,stars:m.res.stars,pct:m.res.pct});
      }
    }
  }
  const summary={};for(const plan of new Set(rows.map(r=>r.plan))){const r=rows.filter(r=>r.plan===plan);summary[plan]={runs:r.length,stars:mean(r.map(r=>r.stars)),pct:mean(r.map(r=>r.pct))};}
  return {summary,rows};
}
if(import.meta.url===`file://${process.argv[1]}`){const r={chess:chessReport(),raids:raidReport(),lobby:lobbyReport()};console.log(JSON.stringify(r,null,process.argv.includes('--json')?2:0));}
