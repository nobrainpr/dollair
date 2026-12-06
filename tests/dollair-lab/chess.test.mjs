/** M7.2 "Magic Chess": the auto-chess engine (src/dollair-lab/chess.js), its domain commands and the server's opponents. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chessNew,chessBuy,chessSell,chessMove,chessReroll,chessXp,chessFight,chessBattle,chessBot,chessLevel,chessSnapshot,chessLeft,chessStage,pieceCost,pieceStats,validRun,validBoard,ChessError} from '../../src/dollair-lab/chess.js';
import {execute,createState,publicState,validateState,LabError,chessPrize} from '../../src/dollair-lab/domain.js';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
import {aiBoost} from '../../src/dollair-lab/breach.js';
import {startLabServer} from '../../server/dollair-lab/index.mjs';

const H=C.chess;
const error=(fn,code)=>assert.throws(fn,e=>(e instanceof ChessError||e instanceof LabError)&&e.code===code);
const run=()=>chessNew('chess-1',4242,0);
// a test run with a chosen shop
const shopOf=(r,list)=>{r.shop=[...list];while(r.shop.length<H.shop)r.shop.push(-1);return r;};

test('a run starts on round 1 with health, coins, a rusty shop and level 2; buying, selling and the bench',()=>{
  const r=run();assert.deepEqual([r.round,r.hp,r.coins,chessLevel(r.xp)],[1,H.hp,H.start.coins,2]);assert.ok(r.shop.every(p=>p%4===0),'only rusty robots at level 2');assert.ok(validRun(r));
  shopOf(r,[0,4,8,12]);const uid=chessBuy(r,0);assert.equal(r.coins,H.start.coins-1);assert.equal(r.shop[0],-1);error(()=>chessBuy(r,0),'CHESS_SLOT');
  chessSell(r,uid);assert.equal(r.coins,H.start.coins);assert.ok(r.bench.every(u=>u===null));
  r.coins=0;error(()=>chessBuy(r,1),'CHESS_COINS');
});

test('three alike merge into one with a star, three starred into one with two; a full bench still takes the third',()=>{
  const r=run();r.coins=100;shopOf(r,[4,4,4,4,4]);chessBuy(r,0);chessBuy(r,1);const b=r.bench.find(Boolean);chessMove(r,b.uid,{x:2,y:1});chessBuy(r,2);
  assert.deepEqual(r.board.map(u=>[u.p,u.s,u.x,u.y]),[[4,2,2,1]],'the one on the board keeps its cell');assert.equal(r.bench.filter(Boolean).length,0);
  for(let n=0;n<6;n++){shopOf(r,[4]);chessBuy(r,0);}assert.deepEqual(r.board.map(u=>[u.p,u.s]),[[4,3]]);assert.equal(pieceCost(4,3),9);
  // a bench of six and two alike on it: the third still comes in
  const f=run();f.coins=100;shopOf(f,[0,8,12,0,8]);for(let n=0;n<5;n++)chessBuy(f,n);shopOf(f,[12]);chessBuy(f,0);assert.equal(f.bench.filter(Boolean).length,6);
  shopOf(f,[4]);error(()=>chessBuy(f,0),'CHESS_BENCH_FULL');shopOf(f,[0]);chessBuy(f,0);assert.ok(f.bench.some(u=>u&&u.p===0&&u.s===2));assert.ok(validRun(f));
});

test('the board holds as many robots as the level, on your own half only; XP buys levels',()=>{
  const r=run();r.coins=100;shopOf(r,[0,4,8,12,0]);for(let n=0;n<4;n++)chessBuy(r,n);const [a,b,c]=r.bench.filter(Boolean);
  chessMove(r,a.uid,{x:0,y:0});chessMove(r,b.uid,{x:1,y:0});error(()=>chessMove(r,c.uid,{x:2,y:0}),'CHESS_BOARD_FULL');error(()=>chessMove(r,c.uid,{x:2,y:4}),'CHESS_CELL');
  chessMove(r,c.uid,{x:0,y:0});assert.equal(r.board.find(u=>u.x===0).uid,c.uid,'a bench robot swaps with the one on the cell');assert.ok(r.bench.some(u=>u&&u.uid===a.uid));
  chessMove(r,c.uid,{x:1,y:0});assert.equal(r.board.find(u=>u.uid===b.uid).x,0,'two on the board swap');chessMove(r,b.uid,{bench:5});assert.equal(r.board.length,1);
  chessXp(r);assert.equal(r.xp,H.xpBuy);assert.equal(chessLevel(r.xp),3);chessReroll(r);assert.equal(r.coins,100-1-1-1-1-H.xpCost-H.reroll);
});

test('a fight has no luck: the same boards give the same result; won when every enemy falls',()=>{
  const me=[{p:8,s:2,x:3,y:3},{p:4,s:1,x:3,y:0}],op=[{p:0,s:1,x:3,y:3}];
  const a=chessBattle(me,op),b=chessBattle(me,op);assert.deepEqual(a,b);assert.equal(a.win,true);assert.equal(a.dmg,0);
  const lost=chessBattle(op,me);assert.equal(lost.win,false);assert.equal(lost.dmg,H.dmg.base+3,'one + the stars still standing');
  assert.equal(chessBattle([],op).win,false);assert.equal(chessBattle(me,[]).win,true);
  // range and armour as the cards say
  assert.equal(pieceStats(4).range,3);assert.equal(pieceStats(8).armor,H.units.loader.armor);assert.ok(pieceStats(15,2).hp>pieceStats(12,2).hp*2,'black is far stronger than rusty');
  for(let round=1;round<=H.rounds;round++)assert.ok(validBoard(chessBot(round,round)),'bot board '+round);
});

test('29.10.2026: a fight the clock stops goes to the bigger share of health left, a tie to the defender',()=>{
  const dozer={p:8+3,s:3,x:3,y:3},mend={p:16+3,s:3,x:3,y:0},more={p:16+2,s:3,x:2,y:1};
  const tie=chessBattle([dozer,mend],[dozer,mend]);assert.equal(tie.t,H.fight);assert.equal(tie.timeout,true);assert.equal(tie.win,false,'a mirror at the clock is lost');assert.equal(tie.dmg,H.dmg.base+6);
  const up=chessBattle([dozer,mend,more],[dozer,mend]);assert.equal(up.timeout,true);assert.equal(up.win,true,'more health left wins at the clock');assert.equal(up.dmg,0);
  const down=chessBattle([dozer,mend],[dozer,mend,more]);assert.equal(down.timeout,true);assert.equal(down.win,false);
  assert.equal(chessBattle([{p:8,s:2,x:3,y:3},{p:4,s:1,x:3,y:0}],[{p:0,s:1,x:3,y:3}]).timeout,false,'a fight that ends is not on time');
  const r=run();r.xp=10;r.board=[{uid:90,...dozer},{uid:91,...mend},{uid:92,...more}];chessFight(r,{name:'x',board:[dozer,mend]});assert.equal(r.last.win,true);assert.equal(r.last.timeout,true);assert.ok(validRun(r));
});

test('a round pays income, interest and streak; a loss costs health; the run ends at zero health',()=>{
  const r=run();r.coins=12;const res=chessFight(r,{name:'x',board:[{p:15,s:3,x:0,y:0}]});assert.equal(res.win,false);
  assert.equal(r.hp,H.hp-H.dmg.base-3);assert.equal(r.round,2);assert.equal(r.coins,12+H.income+1);assert.equal(r.last.round,1);assert.equal(r.streak,-1);
  r.hp=1;chessFight(r,{name:'x',board:[{p:0,s:1,x:0,y:0}]});assert.equal(r.done,true);error(()=>chessReroll(r),'CHESS_OVER');
  error(()=>chessFight(run(),{name:'x',board:[{p:99,s:1,x:0,y:0}]}),'CHESS_OPPONENT');
});

test('domain: chess opens with the arena, keeps the shop RNG secret, rates a finished run and pays CC in the first five runs of a day',()=>{
  const T=Date.parse('2026-10-22T10:00:00Z'),go=(s,type,payload={},wait=0)=>execute(s,{type,payload},{now:s.lastAt+wait,active:true});
  let s=createState(T);error(()=>go(s,'chess.start',{entropy:5}),'ARENA_LOCKED');s=go(s,'demo.unlockArena').state;
  s=go(s,'chess.start',{entropy:5}).state;assert.ok(s.chess.run);error(()=>go(s,'chess.start',{entropy:6}),'CHESS_BUSY');assert.equal(publicState(s).chess.run.rng,0);
  const slot=s.chess.run.shop.findIndex(p=>p>=0);s=go(s,'chess.buy',{slot}).state;const u=s.chess.run.bench.find(Boolean);s=go(s,'chess.move',{uid:u.uid,x:3,y:3}).state;
  const r=go(s,'chess.ready',{opponent:{name:'bot:chess',board:[]}});s=r.state;assert.equal(r.result.win,true);assert.equal(s.chess.run.round,2);
  error(()=>go(s,'chess.end'),'CHESS_NOT_OVER');error(()=>go(s,'chess.buy',{slot:0}),'CHESS_REPLAY');
  // leaving is a defeat (26.10.2026): the worst rating, no CC, no paid run used; allowed during the fight's replay
  const cc=s.cc,q=go(s,'chess.quit');s=q.state;
  assert.equal(s.chess.rating,H.rating.start+H.rating.min);assert.equal(s.cc,cc,'a lost run pays no CC');assert.equal(s.chess.paid,0);
  assert.equal(q.events.find(e=>e.type==='chess.finished').forfeit,'quit');assert.equal(s.chess.hist[0].forfeit,'quit');
  s=go(s,'chess.end',{},60000).state;assert.equal(s.chess.run,null);assert.equal(s.chess.hist.length,1);validateState(s);
  // a run played to the end is rated by its rounds and pays CC in the first five runs of a day
  const full=(s,entropy)=>{s=go(s,'chess.start',{entropy}).state;const sl=s.chess.run.shop.findIndex(p=>p>=0);s=go(s,'chess.buy',{slot:sl}).state;
    const v=s.chess.run.bench.find(Boolean);s=go(s,'chess.move',{uid:v.uid,x:0,y:0}).state;s.chess.run.wins=H.wins-1;
    const out=go(s,'chess.ready',{opponent:{name:'b',board:[]}});assert.equal(out.state.chess.run.done,true);return out;};
  const was=s.chess.rating,c1=s.cc,f=full(s,7);s=f.state;assert.ok(s.chess.rating>was);assert.ok(s.cc>c1,'a won run pays CC');assert.equal(s.chess.paid,1);assert.equal(s.chess.run.rated.forfeit,undefined);
  s=go(s,'chess.end',{},60000).state;s.chess.paid=H.reward.runs;s.chess.day=Math.floor(s.lastAt/864e5);const c2=s.cc;s=full(s,8).state;assert.equal(s.cc,c2,'past five runs a day: rating only');
});

// M7.3 (29.10.2026): a run is a live lobby now; two players wait out the search, bots fill four seats
test("server: two players look for a lobby, bots fill the rest; the server fights the round for everyone", async () => {
  const dir=await mkdtemp(join(tmpdir(),'dollair-chess-'));let time=Date.parse('2026-10-22T09:00:00Z'),serial=0;const ORIGIN='http://127.0.0.1:18953';
  const runtime=await startLabServer({dbPath:join(dir,'lab.sqlite'),origin:ORIGIN,port:0,now:()=>time,rateLimit:100000,poolTimer:false,testSpeeds:true});
  try{
    const player=async()=>{const c={cookie:'',v:null};
      const call=async(path,body)=>{const res=await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`,{method:body?'POST':'GET',headers:{...(body?{Origin:ORIGIN,'Content-Type':'application/json'}:{}),...(c.cookie?{Cookie:c.cookie}:{})},body:body?JSON.stringify(body):undefined});
        const set=res.headers.get('set-cookie');if(set)c.cookie=set.split(';')[0];const j=await res.json();if(j.value?.account)c.v=j.value;return j;};
      c.run=async(type,payload={})=>{const r=await call('command',{accountId:c.v.account.id,epoch:c.v.epoch,revision:c.v.revision,id:'chess.intent.'+(++serial),type,payload});assert.equal(r.ok,true,type+' '+JSON.stringify(r.error));return r.value;};
      c.boards=async()=>(await call('boards')).value;await call('session');await c.run('demo.unlockArena');return c;};
    const place=async c=>{let v=c.v;const slot=v.state.chess.run.shop.findIndex(p=>p>=0);v=await c.run('chess.buy',{slot});const u=v.state.chess.run.bench.find(Boolean);return c.run('chess.move',{uid:u.uid,x:1,y:2});};
    const a=await player(),b=await player(),c=await player(),L=C.chess.lobby;
    let v=await a.run('chess.start');assert.equal(v.state.chess.run.rng,0,'the shop RNG stays on the server');assert.equal(v.state.chess.run.lobby,'search');assert.equal(v.chessLobby.search,true);
    v=await b.run('chess.start');assert.equal(v.chessLobby.n,2);
    // c looks and gives up: it leaves the queue with no rating
    await c.run('chess.start');v=await c.run('chess.cancel');assert.equal(v.state.chess.run,null);assert.equal(v.chessLobby,null);
    time+=L.search*1000+1;v=await a.run('chess.reroll').catch(()=>null);
    const s=async x=>{const j=await (await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/state`,{headers:{Cookie:x.cookie}})).json();x.v=j.value;return j.value;};
    v=await s(a);const id=v.state.chess.run.lobby;assert.match(id,/^L/);assert.equal(v.chessLobby.p.length,L.size);assert.equal(v.chessLobby.p.filter(x=>x.bot).length,L.size-2);
    assert.equal((await s(b)).state.chess.run.lobby,id,'both in one lobby');assert.ok(Number.isSafeInteger(v.state.chess.run.until));
    assert.ok(JSON.stringify(v.chessLobby).indexOf(a.v.account.id)<0,'no account ids in the lobby view');
    await s(a);await place(a);await s(b);await place(b);
    await a.run('chess.ready');v=await s(a);assert.equal(v.state.chess.run.last,null,'one ready player waits for the other');
    await b.run('chess.ready');v=await s(a);assert.equal(v.state.chess.run.round,2,'every player ready: the round is fought');assert.equal(v.state.chess.run.last.lobby,true);
    const w=await s(b);if(v.chessLobby.p[w.chessLobby.me]&&a.v.state.chess.run.last.op.name===w.chessLobby.p[w.chessLobby.me].name){assert.equal(a.v.state.chess.run.last.win,!w.state.chess.run.last.win,'one fight, two sides');}
    assert.equal(v.chessLobby.round,2);assert.equal(v.state.chess.run.hp,v.chessLobby.p[v.chessLobby.me].hp,'the run keeps the lobby health');
    // the clock fights the next round for everyone, ready or not
    time=v.chessLobby.until+(C.chess.grace+1)*1000;v=await s(a);assert.equal(v.state.chess.run.round,3);
    // a leaves: its place is the worst left, b goes on
    v=await a.run('chess.quit');assert.equal(v.state.chess.run.done,true);v=await s(b);assert.equal(v.chessLobby.p.filter(x=>x.place!==null).length>=1,true);
    time+=1000;const board=(await a.boards()).chess;assert.equal(board.me.rating,a.v.state.chess.rating);assert.ok(board.top.length>=1);
  }finally{await runtime.close();await rm(dir,{recursive:true,force:true});}
});

test('the AI level boosts every chess robot up to ×2, and the boost is saved with the round', () => {
  let prev=0;for(let L=0;L<=9;L++)for(const prog of [0,.5,1]){const k=aiBoost(L,prog);assert.ok(k>=prev-1e-12&&k<=2,'grows, never above ×2');prev=k;}
  assert.equal(aiBoost(0,0),1);assert.equal(aiBoost(9,1),2);
  const me=[{p:0,s:1,x:3,y:3}],op=[{p:0,s:1,x:3,y:3}];
  assert.equal(chessBattle(me,op,1.5,1).win,true,'a stronger AI wins the mirror match');assert.equal(chessBattle(me,op,1,1.5).win,false);
  const r=chessNew('x',5,0),slot=r.shop.findIndex(p=>p>=0);chessBuy(r,slot);chessMove(r,r.bench.find(Boolean).uid,{x:3,y:3});
  chessFight(r,{name:'b',board:[],ai:1.4},1.7);assert.equal(r.last.ai,1.7);assert.equal(r.last.op.ai,1.4);assert.equal(validRun(r),true);
  const t=chessNew('y',5,0);assert.throws(()=>chessFight(t,{name:'b',board:[],ai:2.5}),ChessError,'no boost above ×2');
});

test('23.10.2026: a planning clock, ten wins take the run, later losses cost more and every next win pays more',()=>{
  const r=run();assert.equal(r.until,H.plan[0]*1000);assert.equal(chessLeft(r,10000),H.plan[0]-10);
  const late=r.until+H.grace*1000+1;error(()=>chessReroll(r,late),'CHESS_TIME');error(()=>chessBuy(r,0,late),'CHESS_TIME');
  r.coins=50;chessReroll(r,r.until);// within the grace the shop still works
  chessFight(r,{name:'b',board:[]},1,late);assert.equal(r.round,2,'the fight is open after the clock');assert.ok(r.until>late+H.plan[1]*1000-1,'the next clock starts after the replay');assert.ok(validRun(r));
  // stage damage: +1 a loss every dmg.stage rounds
  assert.equal(chessStage(1),0);assert.equal(chessStage(H.dmg.stage+1),1);
  const s=run();s.round=H.dmg.stage+1;const res=chessFight(s,{name:'x',board:[{p:0,s:1,x:0,y:0}]});assert.equal(res.dmg,H.dmg.base+1+1);
  // the wins goal ends the run however many rounds it took
  const w=run();w.wins=H.wins-1;w.round=12;w.xp=4;w.board=[{uid:99,p:0,s:1,x:3,y:3}];chessFight(w,{name:'b',board:[]});assert.equal(w.done,true);assert.equal(w.wins,H.wins);
  // the prize grows with every win and adds the victory bonus at the goal
  const st=createState(0),one=chessPrize(st,1),two=chessPrize(st,2);assert.ok(two-one>one,'the second win pays more than the first');
  assert.ok(chessPrize(st,H.wins)-chessPrize(st,H.wins-1)>2*one,'the victory bonus');
});

test('domain: a player who does not come back within the reconnect window loses the run on the next chess command',()=>{
  const T=Date.parse('2026-10-26T10:00:00Z'),go=(s,type,payload={},wait=0)=>execute(s,{type,payload},{now:s.lastAt+wait,active:true});
  let s=go(createState(T),'demo.unlockArena').state;s=go(s,'chess.start',{entropy:9}).state;
  const late=s.chess.run.until-s.lastAt+H.reconnect*1000;
  // inside the window the fight just starts late
  let t=go(s,'chess.ready',{opponent:{name:'b',board:[]}},late);assert.equal(t.state.chess.run.done,false);assert.equal(t.state.chess.run.round,2);
  // past it the first chess command (here a buy) is answered with the defeat, and it is kept
  const cc=s.cc,out=go(s,'chess.buy',{slot:0},late+1);s=out.state;
  assert.equal(s.chess.run.done,true);assert.equal(s.chess.run.rated.forfeit,'away');assert.equal(s.chess.rating,H.rating.start+H.rating.min);assert.equal(s.cc,cc);
  assert.equal(out.events.find(e=>e.type==='chess.finished').forfeit,'away');validateState(s);
});
