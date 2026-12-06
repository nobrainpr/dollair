#!/usr/bin/env node
/** M7.2 chess balance: a plain greedy player (pairs first, then the best colour it can pay for, a reserve for interest,
 * XP when rich) plays whole runs against the bot boards (src/dollair-lab/chess.js). Target [A]:
 * about half the rounds won on average, so that real players' boards decide the top of the rating.
 *   node tools/server/chess-sim.mjs [runs]   */
import {chessNew,chessBuy,chessMove,chessXp,chessReroll,chessFight,chessBot,chessKinds,chessLevel,pieceCost,pieceStats} from '../../src/dollair-lab/chess.js';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';

const H=C.chess,value=u=>pieceCost(u.p,u.s)*(pieceStats(u.p,u.s).hp/100+(pieceStats(u.p,u.s).dps||4)/10);
export function turn(r){
  const reserve=r.round>=4?10:0,count=p=>[...r.board,...r.bench.filter(Boolean)].filter(u=>u.p===p&&u.s===1).length;
  for(let pass=0;pass<12;pass++){let best=-1,score=-1;
    r.shop.forEach((p,i)=>{if(p<0||pieceCost(p)>r.coins-(count(p)?0:reserve))return;const sc=count(p)*10+pieceCost(p);if(sc>score){score=sc;best=i;}});
    if(best<0)break;try{chessBuy(r,best);}catch{break;}}
  if(r.coins>=reserve+H.xpCost+2&&chessLevel(r.xp)<H.xp.length)try{chessXp(r);}catch{}
  if(r.coins>=reserve+H.reroll+3)try{chessReroll(r);}catch{}
  // the strongest robots on the board: bulldozers in front; radio operators, solderers, hackers and printers at the back
  const units=[...r.board,...r.bench.filter(Boolean)].sort((a,b)=>value(b)-value(a)),take=units.slice(0,chessLevel(r.xp));
  for(const u of [...r.board])if(!take.includes(u)){const slot=r.bench.indexOf(null);if(slot>=0)chessMove(r,u.uid,{bench:slot});}
  const rowOf=u=>{const k=pieceStats(u.p).k;return k==='loader'?H.half-1:['radio','solder','hacker','printer','pilot'].includes(k)?0:k==='drone'?1:2;};
  let x={};for(const u of take){const y=rowOf(u);x[y]=x[y]??0;while(r.board.some(o=>o!==u&&o.x===x[y]&&o.y===y))x[y]++;if(x[y]>=H.cols)continue;
    if(u.x!==x[y]||u.y!==y)try{chessMove(r,u.uid,{x:x[y],y});}catch{}x[y]++;}
}
export function report(runs=200){const out=[];for(let n=0;n<runs;n++){const r=chessNew('sim',n*7919+1,0);
  while(!r.done){turn(r);chessFight(r,{name:'bot',board:chessBot(r.round,n*31+r.round,chessKinds(r))});}out.push({wins:r.wins,losses:r.losses,round:r.round,hp:r.hp});}
  const mean=k=>out.reduce((a,b)=>a+b[k],0)/out.length;return{runs,wins:mean('wins'),losses:mean('losses'),round:mean('round'),finished:out.filter(x=>x.wins>=H.wins).length/out.length};}
if(import.meta.url===`file://${process.argv[1]}`){const r=report(+process.argv[2]||200);console.log(`runs ${r.runs}: won ${r.wins.toFixed(2)} rounds, lost ${r.losses.toFixed(2)}, reached round ${r.round.toFixed(2)}, reached ${H.wins} wins ${Math.round(r.finished*100)}%`);}
