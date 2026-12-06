/** M7.3 "Magic Chess" live lobby (29.10.2026): pairs, one fight for both sides, places, leaving, and the run's commands. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {lobbyNew,lobbyAlive,lobbyRival,lobbyResolve,lobbyLeave,chessRound,chessNew,chessBattle,chessStage,validRun,ChessError} from '../../src/dollair-lab/chess.js';
import {execute,createState,validateState,LabError} from '../../src/dollair-lab/domain.js';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';

const H=C.chess,LB=H.lobby,K=Object.keys(H.units),P=(k,c)=>K.indexOf(k)*4+c;
const error=(fn,code)=>assert.throws(fn,e=>(e instanceof ChessError||e instanceof LabError)&&e.code===code);
const seats=n=>Array.from({length:n},(_,i)=>({id:'a'+i,name:'#'+i,bot:i>=3}));
const strong=[{p:P('loader',3),s:3,x:3,y:1},{p:P('radio',3),s:3,x:2,y:0}];

test('a lobby of six pairs everyone; an odd one out meets a ghost; nobody meets the same rival twice running',()=>{
  const L=lobbyNew('L1',seats(6),77,0);assert.equal(L.p.length,6);assert.equal(L.pairs.length,3);assert.ok(L.pairs.every(q=>!q.ghost));
  assert.deepEqual(L.pairs.flatMap(q=>[q.a,q.b]).sort(),[0,1,2,3,4,5]);
  for(let i=0;i<6;i++){const r=lobbyRival(L,i);assert.ok(r&&r.j!==i&&lobbyRival(L,r.j).j===i);}
  const O=lobbyNew('L2',seats(5),9,0);assert.equal(O.pairs.length,3);assert.equal(O.pairs.filter(q=>q.ghost).length,1);
  const before=L.pairs.map(q=>[q.a,q.b]);lobbyResolve(L,L.p.map(()=>[]),[],1000);
  assert.ok(L.pairs.every(q=>!before.some(([a,b])=>a===q.a&&b===q.b||a===q.b&&b===q.a)),'a new rival each round');
});

test('a fight is fought once: the loser takes the damage, both sides see the same result',()=>{
  const L=lobbyNew('L1',seats(2),1,0),[q]=L.pairs,boards=[];boards[q.a]=strong;boards[q.b]=[{p:P('scrap',0),s:1,x:0,y:0}];
  const res=chessBattle(boards[q.a],boards[q.b]),out=lobbyResolve(L,boards,[],5000),A=out[q.a],B=out[q.b];
  assert.equal(res.win,true);assert.equal(A.win,true);assert.equal(B.win,false);assert.equal(B.flip,true);
  assert.equal(A.dmg,0);assert.equal(B.dmg,res.odmg+chessStage(1));assert.equal(A.odmg,B.dmg);assert.equal(L.p[q.b].hp,H.hp-B.dmg);assert.equal(L.p[q.a].hp,H.hp);
  assert.deepEqual(A.op.board,boards[q.b]);assert.deepEqual(B.op.board,boards[q.a]);assert.equal(A.op.hp,H.hp);
  assert.equal(L.round,2);assert.equal(A.until,L.until);assert.equal(A.round,1);
});

test('a ghost takes no health; players at 0 leave with the place of the ones standing; the last one is first',()=>{
  const L=lobbyNew('L1',seats(3),5,0),ghost=L.pairs.find(q=>q.ghost);const boards=L.p.map(()=>strong);boards[ghost.a]=[];
  const hp=L.p[ghost.b].hp;lobbyResolve(L,boards,[],0);assert.equal(L.p[ghost.b].hp<=hp,true);
  const M=lobbyNew('M',seats(4),3,0);M.p[0].hp=1;M.p[1].hp=1;
  let guard=0;while(!M.done&&guard++<40)lobbyResolve(M,M.p.map((_,i)=>i===0||i===1?[]:strong),[],guard*1000);
  assert.ok(M.done);assert.deepEqual(M.p.map(x=>x.place).sort(),[1,2,3,4]);assert.ok(M.p[0].place>=3&&M.p[1].place>=3,'the weak ones go first');
  assert.equal(lobbyAlive(M).length,0);
});

test('leaving takes the worst place left; with one left standing the lobby closes',()=>{
  const L=lobbyNew('L1',seats(3),2,0);assert.deepEqual(lobbyLeave(L,1),[1]);assert.equal(L.p[1].place,3);assert.ok(L.pairs.every(q=>q.a!==1&&q.b!==1));
  const placed=lobbyLeave(L,0);assert.ok(L.done);assert.equal(L.p[0].place,2);assert.equal(L.p[2].place,1);assert.ok(placed.includes(2));
  assert.deepEqual(lobbyLeave(L,2),[]);
});

test('a run takes its side of a round: health, the replay, coins and the lobby clock; a place ends it',()=>{
  const r=chessNew('c',1,0);r.lobby='L1';r.until=40000;
  chessRound(r,{me:[],ai:1,op:{name:'#2',board:strong,ai:1,hp:20},win:false,dmg:4,odmg:0,t:3,flip:true,until:90000,round:1},41000);
  assert.equal(r.hp,H.hp-4);assert.equal(r.round,2);assert.equal(r.until,90000);assert.equal(r.last.flip,true);assert.equal(r.last.hp,H.hp);assert.equal(r.last.op.hp,20);assert.ok(validRun(r));
  chessRound(r,{me:[],ai:1,op:{name:'#2',board:strong,ai:1,hp:20},win:false,dmg:30,odmg:0,t:3,place:6,round:2},95000);assert.equal(r.done,true);assert.equal(r.place,6);assert.equal(r.hp,0);assert.ok(validRun(r));
});

test('domain: a lobby run searches without a clock, can be cancelled, is seated and fought only by the server, rated by place',()=>{
  const T=Date.parse('2026-10-29T10:00:00Z'),go=(s,type,payload={},wait=0,internal=false)=>execute(s,{type,payload},{now:s.lastAt+wait,active:true,internal});
  let s=go(createState(T),'demo.unlockArena').state;s=go(s,'chess.start',{entropy:5,lobby:true}).state;
  assert.equal(s.chess.run.lobby,'search');assert.equal(s.chess.run.until,undefined);error(()=>go(s,'chess.buy',{slot:0}),'CHESS_SEARCH');
  assert.equal(go(s,'chess.cancel').state.chess.run,null);assert.equal(go(s,'chess.quit').state.chess.run,null,'leaving the search costs nothing');
  error(()=>go(s,'chess.lobby',{lobby:'L1',until:s.lastAt+40000}),'UNKNOWN_COMMAND');
  s=go(s,'chess.lobby',{lobby:'L1',until:s.lastAt+40000},0,true).state;assert.equal(s.chess.run.lobby,'L1');
  s=go(s,'chess.ready').state;assert.equal(s.chess.run.ready,1);assert.equal(s.chess.run.last,null,'the ready only waits for the server');
  error(()=>go(s,'chess.round',{lobby:'L1',round:1},0,false),'UNKNOWN_COMMAND');
  const rating=s.chess.rating,cc=s.cc;
  s=go(s,'chess.round',{lobby:'L1',round:1,me:[],ai:1,op:{name:'#2',board:strong,ai:1,hp:25},win:true,dmg:0,odmg:3,t:2,until:s.lastAt+90000},40000,true).state;
  assert.equal(s.chess.run.round,2);assert.equal(s.chess.run.wins,1);
  s=go(s,'chess.place',{lobby:'L1',place:2},20000,true).state;assert.equal(s.chess.run.done,true);assert.equal(s.chess.run.rated.place,2);
  assert.equal(s.chess.rating,rating+LB.place[1]);assert.ok(s.cc>cc,'the first places pay CC');assert.equal(s.chess.hist[0].place,2);validateState(s);
  // a 5th place pays no CC and costs rating
  let t=go(createState(T),'demo.unlockArena').state;t=go(t,'chess.start',{entropy:6,lobby:true}).state;t=go(t,'chess.lobby',{lobby:'L2',until:t.lastAt+40000},0,true).state;
  const c2=t.cc;t=go(t,'chess.place',{lobby:'L2',place:5},1000,true).state;assert.equal(t.chess.rating,H.rating.start+LB.place[4]);assert.equal(t.cc,c2);
});
