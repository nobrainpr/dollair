/** M7.2 "Magic Chess" (decided by the user 22.10.2026: the arena becomes an auto-chess of the raid robots, no
 * stakes;. A run is a row of rounds: buy robots from a shop of five, three alike merge into one
 * with a star, place them on your half of a 7×8 board, then the fight plays itself against another player's saved board
 * of the same round (or a bot board). Losing a round costs health; the run ends at 0 health or at H.wins won rounds
 * (as in Super Auto Pets and The Bazaar: ten wins take the run, not a fixed row of rounds). Each planning phase has a
 * clock (run.until): past it only the fight is open.
 * Pure and deterministic: the server rolls the shop with the run's hidden RNG and supplies the opponent; the battle has
 * no randomness, so the browser replays it from the two boards. Numbers: catalogue.chess. */
import {catalogue as C} from './catalog.js';
import {aiBoost} from './breach.js';

const H=C.chess,KINDS=Object.keys(H.units),COLOURS=H.colour.length,PIECES=KINDS.length*COLOURS;
const integer=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export class ChessError extends Error{constructor(code){super(code);this.code=code;}}
const check=(ok,code)=>{if(!ok)throw new ChessError(code);};
/** A piece is kind × colour: p = kind index × 4 + colour (0 rusty, 1 silver, 2 gold, 3 black). */
export const pieceKind=p=>KINDS[Math.floor(p/COLOURS)];
const pieceKindIndex=k=>KINDS.indexOf(k);
export const pieceColour=p=>p%COLOURS;
/** Coins a piece costs: its colour + 1; a starred piece is worth the pieces it was made of. */
export const pieceCost=(p,star=1)=>(pieceColour(p)+1)*Math.pow(3,star-1);
/** The level of a run from its XP: how many robots may stand on the board. */
export const chessLevel=xp=>{let L=1;while(L<H.xp.length&&xp>=H.xp[L])L++;return L;};
function rng(r){r.rng=(r.rng+0x6d2b79f5)>>>0;let t=Math.imul(r.rng^(r.rng>>>15),1|r.rng);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;}
const all=r=>[...r.board,...r.bench.filter(Boolean)];
// how many of a piece the run already holds, a starred one counting as the pieces it took
const held=(r,p)=>all(r).filter(u=>u.p===p).reduce((n,u)=>n+Math.pow(3,u.s-1),0)+r.shop.filter(x=>x===p).length;
function roll(r){
  const odds=H.odds[chessLevel(r.xp)-1];r.shop=[];
  for(let n=0;n<H.shop;n++){let x=rng(r)*100,c=0,pick=-1;while(c<COLOURS-1&&x>=odds[c]){x-=odds[c];c++;}
    // a colour whose every piece is sold out falls back to a cheaper one
    for(;c>=0&&pick<0;c--){const open=KINDS.map((_,k)=>k*COLOURS+c).filter(p=>chessKinds(r).includes(pieceKind(p))).filter(p=>held(r,p)<H.pool[c]);if(open.length)pick=open[Math.floor(rng(r)*open.length)];}
    r.shop.push(pick);}
}
/** A new run; seed is the server's entropy. */
/** The kinds a run's shop sells: its season set, the first season.fixed kinds for a run saved before the set. */
export const chessKinds=r=>r?.kinds??KINDS.slice(0,H.season.fixed);
/** A new run; seed is the server's entropy. Its season set (decided by the user 24.10.2026): the first season.fixed
 * kinds and season.extra of the others, drawn with the run's RNG. */
export function chessNew(id,seed,now){const r={id,rng:seed>>>0,startAt:now,until:now+H.plan[0]*1000,round:1,hp:H.hp,coins:H.start.coins,xp:0,streak:0,wins:0,losses:0,nid:1,board:[],bench:Array(H.bench).fill(null),shop:[],last:null,done:false};
  const rest=KINDS.slice(H.season.fixed);r.kinds=KINDS.slice(0,H.season.fixed);for(let n=0;n<H.season.extra&&rest.length;n++)r.kinds.push(rest.splice(Math.floor(rng(r)*rest.length),1)[0]);
  roll(r);return r;}
const unit=(r,uid)=>{const b=r.board.find(u=>u.uid===uid);if(b)return{u:b,where:'board'};const i=r.bench.findIndex(u=>u&&u.uid===uid);check(i>=0,'CHESS_UNIT');return{u:r.bench[i],where:'bench',i};};
// three alike of one star become one of the next star, where the first of them stood (a board one first)
function merge(r){for(let again=true;again;){again=false;
  for(const u of all(r)){const same=all(r).filter(x=>x.p===u.p&&x.s===u.s);if(u.s>=H.star.length||same.length<3)continue;
    const keep=same.find(x=>r.board.includes(x))??same[0],gone=same.filter(x=>x!==keep).slice(0,2);
    for(const g of gone){r.board=r.board.filter(x=>x!==g);const i=r.bench.indexOf(g);if(i>=0)r.bench[i]=null;}keep.s++;again=true;break;}}}
// the planning clock: a server time past run.until (and a short grace for the network) opens only the fight
const live=(r,now)=>{check(!r.done,'CHESS_OVER');replayed(r,now);check(now===undefined||r.until===undefined||now<=r.until+H.grace*1000,'CHESS_TIME');};
/** Audit E06 (26.10.2026): the run waits out the last fight's replay in the browser on the server's clock (run.busy, less
 * a short slack for the network) before its next command, so a script cannot skip the fights. */
export const chessBusy=(r,now)=>now!==undefined&&r?.busy!==undefined&&now<r.busy-H.replaySlack*1000;
const replayed=(r,now)=>check(!chessBusy(r,now),'CHESS_REPLAY');
/** Seconds of planning left at now. */
export const chessLeft=(r,now)=>r.until===undefined?Infinity:Math.max(0,(r.until-now)/1000);
export function chessBuy(r,slot,now){live(r,now);check(integer(slot,0,H.shop-1)&&r.shop[slot]>=0,'CHESS_SLOT');const p=r.shop[slot],cost=pieceCost(p);check(r.coins>=cost,'CHESS_COINS');
  // a full bench still takes the third of a set: it merges at once
  const free=r.bench.indexOf(null),sets=all(r).filter(u=>u.p===p&&u.s===1).length;check(free>=0||sets>=2,'CHESS_BENCH_FULL');
  r.coins-=cost;r.shop[slot]=-1;const u={uid:r.nid++,p,s:1};
  if(free>=0)r.bench[free]=u;else{r.bench.push(u);merge(r);r.bench=r.bench.slice(0,H.bench);return u.uid;}
  merge(r);return u.uid;}
export function chessSell(r,uid,now){live(r,now);const at=unit(r,uid);r.coins+=pieceCost(at.u.p,at.u.s);if(at.where==='board')r.board=r.board.filter(x=>x!==at.u);else r.bench[at.i]=null;}
/** A robot to a cell of your half {x,y} (a robot there swaps places) or to a bench slot {bench}. */
export function chessMove(r,uid,to,now){live(r,now);const at=unit(r,uid);check(to&&typeof to==='object','CHESS_CELL');
  if(to.bench!==undefined){check(integer(to.bench,0,H.bench-1),'CHESS_CELL');const there=r.bench[to.bench];
    if(at.where==='bench'){r.bench[at.i]=there;r.bench[to.bench]=at.u;return;}
    if(there){there.x=at.u.x;there.y=at.u.y;r.board[r.board.indexOf(at.u)]=there;}else r.board=r.board.filter(x=>x!==at.u);
    delete at.u.x;delete at.u.y;r.bench[to.bench]=at.u;return;}
  check(integer(to.x,0,H.cols-1)&&integer(to.y,0,H.half-1),'CHESS_CELL');const there=r.board.find(x=>x.x===to.x&&x.y===to.y);
  if(at.where==='board'){if(there){there.x=at.u.x;there.y=at.u.y;}at.u.x=to.x;at.u.y=to.y;return;}
  if(there){delete there.x;delete there.y;r.board=r.board.filter(x=>x!==there);r.bench[at.i]=there;}
  else{check(r.board.length<chessLevel(r.xp),'CHESS_BOARD_FULL');r.bench[at.i]=null;}
  at.u.x=to.x;at.u.y=to.y;r.board.push(at.u);}
export function chessReroll(r,now){live(r,now);check(r.coins>=H.reroll,'CHESS_COINS');r.coins-=H.reroll;roll(r);}
export function chessXp(r,now){live(r,now);check(chessLevel(r.xp)<H.xp.length,'CHESS_LEVEL_MAX');check(r.coins>=H.xpCost,'CHESS_COINS');r.coins-=H.xpCost;r.xp+=H.xpBuy;}
/** The board as it is saved for others to meet: own-half cells, pieces and stars. */
export const chessSnapshot=r=>r.board.map(u=>({p:u.p,s:u.s,x:u.x,y:u.y})).sort((a,b)=>a.y-b.y||a.x-b.x);

/* ---------- the fight ---------- */
// type bonuses for distinct pieces of a kind on a side: mini-bots hit faster, radio operators harder, bulldozers are
// tougher and drones lift everyone's damage
function synergy(board){const kinds={};for(const p of new Set(board.map(u=>u.p))){const k=pieceKind(p);kinds[k]=(kinds[k]??0)+1;}
  const at=k=>{let v=0;for(const [n,b] of H.synergy[k])if((kinds[k]??0)>=n)v=b;return v;};return Object.fromEntries(KINDS.map(k=>[k,at(k)]));}
/** What a piece card shows, before a side's bonuses. */
export function pieceStats(p,s=1){const k=pieceKind(p),u=H.units[k],f=H.colour[pieceColour(p)]*H.star[s-1];
  return{k,colour:pieceColour(p),s,cost:pieceCost(p,s),hp:u.hp*f,atk:u.atk*f,every:u.every,range:u.range,speed:u.speed,armor:u.armor??0,jump:!!u.jump,dps:u.atk*f/u.every};}
// ai: the side's AI boost (aiBoost, ×2 at most) on every robot's strength and damage
function side(board,team,mirror,ai=1){const b=synergy(board);return board.map(u=>{const st=pieceStats(u.p,u.s),k=st.k;
  const hp=st.hp*ai*(1+(k==='loader'?b.loader:0)),atk=st.atk*ai*(1+(k==='radio'?b.radio:0)+b.drone),every=st.every/(1+(k==='scrap'?b.scrap:0));
  const W=H.units[k],g=st.hp/W.hp*ai;
  return{team,p:u.p,s:u.s,k,x:mirror?H.cols-1-u.x:u.x,y:mirror?H.rows-1-u.y:u.y,hp,max:hp,atk,every,range:st.range,speed:st.speed,armor:st.armor,jump:st.jump,cd:0,mv:0,hit:null,stun:0,
    ...(W.heal?{heal:W.heal*g*(1+b.solder)}:{}),...(W.stun?{stunS:W.stun+b.hacker,sc:0}:{}),...(W.blast?{blast:W.blast*g*(1+b.sapper)}:{}),
    ...(W.print?{pf:g*W.print,pmax:W.printMax+b.printer,cd:W.every}:{}),
    ...(W.launch?{launch:true,df:g*(1+b.pilot),cd:0}:{})};});}
const dist=(a,b)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
const directions=team=>[[0,1],[0,-1],[1,0],[-1,0],[1,1],[-1,1],[1,-1],[-1,-1]].map(([x,y])=>team?[-x,-y]:[x,y]);
const free=(f,x,y)=>x>=0&&y>=0&&x<H.cols&&y<H.rows&&!f.u.some(u=>u.hp>0&&u.x===x&&u.y===y);
const available=(f,x,y,reserved,team)=>free(f,x,y)&&!reserved.some(m=>m.u.team===team&&m.x===x&&m.y===y);
/** A fight between your board and the opponent's (theirs mirrored onto the far half), each side with its AI boost. Step it with battleStep. */
export function battleStart(me,op,meAi=1,opAi=1){const f={t:0,k:0,u:[...side(me,0,false,meAi),...side(op,1,true,opAi)],done:false,win:false,shots:[]};f.u.forEach((u,i)=>u.id=i);
  // drones jump over the board to the farthest enemy before the first blow
  const landings=[];
  for(const u of f.u.filter(u=>u.jump)){const foes=f.u.filter(e=>e.team!==u.team);if(!foes.length)continue;
    const far=foes.reduce((a,b)=>dist(u,b)>dist(u,a)||dist(u,b)===dist(u,a)&&b.id<a.id?b:a);
    const spot=directions(u.team).map(([a,b])=>[far.x+a,far.y+b]).find(([x,y])=>available(f,x,y,landings,u.team));if(spot)landings.push({u,x:spot[0],y:spot[1]});}
  placeTogether(landings);
  if(!f.u.some(u=>u.team===1)||!f.u.some(u=>u.team===0))end(f);return f;}
// 29.10.2026 (asked by the user): a fight the clock stops with both sides standing goes to the side with the bigger
// share of its health left (printed mini-bots count), a tie to the defender; f.timeout marks it
const share=(f,team)=>{let hp=0,max=0;for(const u of f.u)if(u.team===team){hp+=Math.max(0,u.hp);max+=u.max;}return max?hp/max:0;};
function end(f){f.done=true;const mine=f.u.some(u=>u.team===0&&u.hp>0),theirs=f.u.some(u=>u.team===1&&u.hp>0);
  f.timeout=mine&&theirs;f.win=f.timeout?share(f,0)>share(f,1)+1e-9:mine&&!theirs;}
function placeTogether(moves){for(const m of moves)if(!moves.some(n=>n!==m&&n.x===m.x&&n.y===m.y)){m.u.x=m.x;m.u.y=m.y;if(m.apply)m.apply();}}
export function battleStep(f){if(f.done)return f;const dt=H.tick;f.k++;f.t=f.k*dt;f.shots=f.shots.filter(s=>f.t-s.t<.5);
  // Every action sees the same start-of-tick board; damage, stuns and cell reservations resolve together.
  const frame={u:f.u.map(u=>({...u}))},actors=f.u.filter(u=>u.hp>0),hits=new Map(),heals=new Map(),stuns=new Map(),moves=[],spawns=[];
  const hurt=(u,n)=>hits.set(u.id,(hits.get(u.id)??0)+n);
  const spawn=u=>{if(u.fpv)spawns.push(u);else moves.push({u,x:u.x,y:u.y,apply:()=>{u.id=f.u.length;f.u.push(u);}});};
  for(const u of actors){u.cd=Math.max(0,u.cd-dt);u.mv=Math.max(0,u.mv-dt);
    const foes=frame.u.filter(e=>e.team!==u.team&&e.hp>0);if(!foes.length)continue;
    if(u.stun>f.t+1e-9)continue;
    // The operator stays on its chosen cell. Small planes fly to the nearest enemy and can be attacked.
    if(u.launch){if(u.cd<=1e-9&&f.u.length<200){u.cd=u.every;const S=H.units.pilot,hp=S.droneHp*u.df;
      spawn({team:u.team,p:pieceKindIndex('drone')*COLOURS+pieceColour(u.p),s:1,k:'drone',fpv:true,by:u.id,
        x:u.x,y:u.y,hp,max:hp,atk:S.droneDmg*u.df,every:1,range:0,speed:S.droneSpeed,armor:0,jump:false,cd:0,mv:0,hit:null,stun:0});}continue;}
    if(u.fpv){const t=foes.reduce((a,b)=>Math.hypot(u.x-b.x,u.y-b.y)<Math.hypot(u.x-a.x,u.y-a.y)-1e-9?b:a),dx=t.x-u.x,dy=t.y-u.y,d=Math.hypot(dx,dy),go=u.speed*dt;
      if(d<=go+.15){u.x=t.x;u.y=t.y;hurt(t,u.atk*(1-t.armor));hurt(u,u.hp);u.hit=f.t;f.shots.push({t:f.t,from:u.id,to:t.id,fpv:true});}
      else{u.x+=dx/d*go;u.y+=dy/d*go;}continue;}
    // the printer stands and prints a rusty mini-bot next to it every `every` s, at most pmax of its own at once
    if(u.pf){if(u.cd<=1e-9){u.cd=u.every;if(frame.u.filter(o=>o.by===u.id&&o.hp>0).length<u.pmax){const spot=directions(u.team).map(([a,b])=>[u.x+a,u.y+b]).find(([x,y])=>available(frame,x,y,moves,u.team));
      if(spot){const st=pieceStats(pieceKindIndex('scrap')*COLOURS,1);spawn({team:u.team,p:pieceKindIndex('scrap')*COLOURS,s:1,k:'scrap',x:spot[0],y:spot[1],hp:st.hp*u.pf,max:st.hp*u.pf,atk:st.atk*u.pf,every:st.every,range:st.range,speed:st.speed,armor:0,jump:false,cd:0,mv:0,hit:null,stun:0,by:u.id});}}}continue;}
    // the solderer mends the most worn ally in range instead of a blow
    if(u.heal&&u.cd<=1e-9){const sore=frame.u.filter(o=>o.team===u.team&&o.id!==u.id&&o.hp>0&&o.hp<o.max-1e-9&&dist(u,o)<=u.range).sort((a,b)=>a.hp/a.max-b.hp/b.max||a.id-b.id)[0];
      if(sore){heals.set(sore.id,(heals.get(sore.id)??0)+u.heal);u.cd=u.every;u.hit=f.t;f.shots.push({t:f.t,from:u.id,to:sore.id,heal:true});continue;}}
    const t=foes.reduce((a,b)=>dist(u,b)<dist(u,a)||dist(u,b)===dist(u,a)&&(b.hp<a.hp||b.hp===a.hp&&b.id<a.id)?b:a);
    if(dist(u,t)<=u.range){if(u.cd<=1e-9){hurt(t,u.atk*(1-t.armor));if(u.stunS&&f.t>=u.sc-1e-9){stuns.set(t.id,Math.max(stuns.get(t.id)??0,f.t+u.stunS));u.sc=f.t+H.units.hacker.stunEvery;}u.cd=u.every;u.hit=f.t;f.shots.push({t:f.t,from:u.id,to:t.id});}continue;}
    if(u.mv>1e-9)continue;let best=null,bd=Infinity;
    for(const [a,b] of directions(u.team)){const x=u.x+a,y=u.y+b;if(!available(frame,x,y,moves,u.team))continue;const d=Math.max(Math.abs(x-t.x),Math.abs(y-t.y))*10+Math.hypot(x-t.x,y-t.y);if(d<bd-1e-9){bd=d;best=[x,y];}}
    if(best&&bd<dist(u,t)*10+Math.hypot(u.x-t.x,u.y-t.y)-1e-9)moves.push({u,x:best[0],y:best[1],apply:()=>{u.mv=1/u.speed;}});}
  // Printed bots reserve ground cells with movement; planes may overlap cells in flight.
  placeTogether(moves);
  for(const u of actors){u.hp=Math.min(u.max,u.hp+(heals.get(u.id)??0))-(hits.get(u.id)??0);if(stuns.has(u.id))u.stun=Math.max(u.stun,stuns.get(u.id));}
  for(const u of spawns)if(u.fpv){u.id=f.u.length;f.u.push(u);}
  // Resolve simultaneous sapper deaths in waves, including chain reactions.
  for(let dead;(dead=f.u.filter(u=>u.blast&&u.hp<=0&&!u.boom)).length;){const blasts=new Map();
    for(const u of dead){u.boom=f.t;for(const e of f.u)if(e.team!==u.team&&e.hp>0&&dist(u,e)<=1)blasts.set(e,(blasts.get(e)??0)+u.blast*(1-e.armor));}
    for(const [u,n] of blasts)u.hp-=n;}
  if(!f.u.some(u=>u.team===1&&u.hp>0)||!f.u.some(u=>u.team===0&&u.hp>0)||f.t>=H.fight-1e-9)end(f);return f;}
/** The whole fight at once: won when every enemy is broken or, at the clock, by the bigger share of health left; a loss
 * costs 1 + the stars of surviving purchased pieces. Summons fight but never add player damage. */
export function chessBattle(me,op,meAi=1,opAi=1){const f=battleStart(me,op,meAi,opAi);while(!f.done)battleStep(f);
  // odmg (29.10.2026): what a won round costs the other side by the same rule, shown on the rival's health in the duel
  const left=f.u.filter(u=>u.team===1&&u.hp>0),mine=f.u.filter(u=>u.team===0&&u.hp>0);
  const damage=units=>H.dmg.base+units.filter(u=>u.by===undefined).reduce((n,u)=>n+u.s*H.dmg.star,0);
  return{win:f.win,t:f.t,timeout:!!f.timeout,dmg:f.win?0:damage(left),odmg:f.win?damage(mine):0,left:left.length};}
/** A bot board for a round when no player's board is saved yet: more robots and a bigger budget each round, better
 * colours every four rounds; a robot gets a star when its share of the budget pays for three (or nine) of it. */
export function chessBot(round,seed,kinds=KINDS.slice(0,H.season.fixed)){const r={rng:(seed^0x2545f491)>>>0},n=Math.min(H.xp.length,2+Math.floor((round-1)/2)),budget=H.botBudget[0]+H.botBudget[1]*(round-1),out=[];
  const cols=Math.min(COLOURS-1,Math.floor((round-1)/4)),avg=budget/n;
  for(let i=0;i<n;i++){const c=Math.floor(rng(r)*(cols+1)),p=KINDS.indexOf(kinds[Math.floor(rng(r)*kinds.length)])*COLOURS+c,s=avg>=pieceCost(p,3)?3:avg>=pieceCost(p,2)?2:1;
    const k=pieceKind(p),y=k==='radio'||k==='pilot'?0:k==='loader'?H.half-1:Math.floor(rng(r)*H.half);let x=Math.floor(rng(r)*H.cols);
    for(let tries=0;out.some(u=>u.x===x&&u.y===y)&&tries<H.cols;tries++)x=(x+1)%H.cols;if(out.some(u=>u.x===x&&u.y===y))continue;out.push({p,s,x,y});}
  return out;}
/** Health a lost round costs on top of the fight's damage: +1 every dmg.stage rounds, so long runs end. */
export const chessStage=round=>Math.floor((round-1)/H.dmg.stage);
/** chess.ready: the round is fought against the opponent the server picked ({name, board, ai, hp}); ai is this player's AI
 * boost, hp the health that player went into the round with (29.10.2026, shown in the duel; it changes nothing of
 * theirs). Coins, XP and the next shop follow; the next planning clock starts after the fight's replay. r.last.hp keeps
 * this run's health before the fight, so its board is met again with it. */
export function chessFight(r,opp,ai=1,now){live(r);replayed(r,now);check(opp&&typeof opp.name==='string'&&opp.name.length<=40&&validBoard(opp.board)&&(opp.ai===undefined||validAi(opp.ai))&&(opp.hp===undefined||integer(opp.hp,1,H.hp))&&validAi(ai),'CHESS_OPPONENT');
  const me=chessSnapshot(r),opAi=opp.ai??1,res=chessBattle(me,opp.board,ai,opAi),hp=r.hp;
  if(!res.win)res.dmg+=chessStage(r.round);else res.odmg+=chessStage(r.round);
  if(res.win){r.wins++;r.streak=r.streak>0?r.streak+1:1;}else{r.losses++;r.hp=Math.max(0,r.hp-res.dmg);r.streak=r.streak<0?r.streak-1:-1;}
  r.last={round:r.round,me,ai,hp,coins:r.coins,op:{name:opp.name,board:opp.board,ai:opAi,...(opp.hp!==undefined?{hp:opp.hp}:{})},win:res.win,dmg:res.dmg,...(res.win?{odmg:res.odmg}:{}),...(res.timeout?{timeout:true}:{})};if(now!==undefined)r.busy=now+Math.round((Math.round(res.t/H.tick)*H.replayStep+H.replayHold)*1000);
  if(r.hp<=0||r.wins>=H.wins||r.round>=H.rounds){r.done=true;return res;}
  if(now!==undefined)r.until=now+Math.round((res.t+H.replay+H.plan[1])*1000);
  nextRound(r,res.win);return res;}
// coins (income, interest, a streak's bonus, a win's bonus), XP and the next shop for the next round
function nextRound(r,win){const streak=H.streakBonus.reduce((b,[n,c])=>Math.abs(r.streak)>=n?c:b,0);
  r.coins+=H.income+Math.min(H.interestMax,Math.floor(r.coins/H.interest))+streak+(win?H.winBonus:0);r.xp+=H.xpRound;r.round++;roll(r);}

/* ---------- M7.3 the live lobby (decided by the user 29.10.2026) ----------
 * Up to lobby.size players, bots on the seats the search did not fill; each keeps their own run (shop, bench, coins).
 * Each round the players still standing are paired at random, not with the last rival again where it can be helped;
 * an odd one out meets a copy of another player's board (a ghost: it takes no health). Every fight is fought once,
 * here, and both sides get its result. A loss costs the loser health as before (1 + the stars the winner has
 * standing + the stage); at 0 a player is out with the place of the players still standing; the last one standing
 * is first; at the rounds cap the ones still standing are placed by health. Pure: the server keeps the lobby. */
const LB=H.lobby;
/** players: [{id, name, bot}]; seed from the server's CSPRNG. */
export function lobbyNew(id,players,seed,now){const L={id,rng:seed>>>0,round:1,until:now+H.plan[0]*1000,done:false,pairs:[],
  p:players.slice(0,LB.size).map(x=>({id:x.id,name:x.name,bot:!!x.bot,hp:H.hp,place:null,last:null,ready:false}))};lobbyPair(L);return L;}
/** Seats still standing. */
export const lobbyAlive=L=>L.p.map((_,i)=>i).filter(i=>L.p[i].place===null);
/** The round's pairs [{a, b, ghost?}] of the seats still standing. */
export function lobbyPair(L){const a=lobbyAlive(L);let best=[];
  if(a.length>1)for(let n=0;n<24;n++){const s=[...a];for(let i=s.length-1;i>0;i--){const j=Math.floor(rng(L)*(i+1));[s[i],s[j]]=[s[j],s[i]];}
    const pairs=[];for(let i=0;i+1<s.length;i+=2)pairs.push({a:s[i],b:s[i+1]});
    if(s.length%2){const me=s[s.length-1],others=a.filter(i=>i!==me);pairs.push({a:me,b:others[Math.floor(rng(L)*others.length)],ghost:true});}
    best=pairs;if(pairs.every(q=>q.ghost||L.p[q.a].last!==q.b&&L.p[q.b].last!==q.a))break;}
  L.pairs=best;return best;}
/** Who seat i meets this round: {j, ghost} or null. */
export const lobbyRival=(L,i)=>{for(const q of L.pairs){if(q.a===i)return{j:q.b,ghost:!!q.ghost};if(q.b===i&&!q.ghost)return{j:q.a,ghost:false};}return null;};
// the seats in `out` that just reached 0 take the places from the number of standing players down, the worst first;
// one standing (or the rounds cap) closes the lobby
function lobbyPlace(L,standing){const out=[],dead=lobbyAlive(L).filter(i=>L.p[i].hp<=0).sort((x,y)=>L.p[x].hp-L.p[y].hp||x-y);
  let place=standing;for(const i of dead){L.p[i].place=place--;L.p[i].hp=0;out.push(i);}
  const left=lobbyAlive(L);
  if(left.length<=1||L.round>=H.rounds){left.sort((x,y)=>L.p[y].hp-L.p[x].hp||x-y).forEach((i,k)=>{L.p[i].place=k+1;out.push(i);});L.done=true;}
  return out;}
/** The round fought: boards[i] and ais[i] of each seat (the server takes them from the players' runs, a bot's from
 * chessBot). Returns each seat's result for chessRound (null for a seat already out). */
export function lobbyResolve(L,boards,ais,now){const stage=chessStage(L.round),hp0=L.p.map(x=>x.hp),standing=lobbyAlive(L).length,out=L.p.map(()=>null);let t=0;
  const side=(i,j,res,win,dmg,odmg,extra)=>({me:boards[i]??[],ai:ais[i]??1,op:{name:L.p[j].name,board:boards[j]??[],ai:ais[j]??1,hp:Math.max(1,hp0[j])},win,dmg,odmg,t:res.t,...(res.timeout?{timeout:true}:{}),...extra});
  for(const q of L.pairs){const res=chessBattle(boards[q.a]??[],boards[q.b]??[],ais[q.a]??1,ais[q.b]??1);t=Math.max(t,res.t);
    const toA=res.win?0:res.dmg+stage,toB=res.win&&!q.ghost?res.odmg+stage:0;
    out[q.a]=side(q.a,q.b,res,res.win,toA,toB,q.ghost?{ghost:true}:{});L.p[q.a].hp-=toA;L.p[q.a].last=q.b;
    if(!q.ghost){out[q.b]=side(q.b,q.a,res,!res.win,toB,toA,{flip:true});L.p[q.b].hp-=toB;L.p[q.b].last=q.a;}}
  for(const i of lobbyPlace(L,standing))if(out[i])out[i].place=L.p[i].place;
  for(const x of L.p)x.ready=false;
  if(!L.done){L.round++;L.until=now+Math.round((t+H.replay+H.plan[1])*1000);lobbyPair(L);for(const o of out)if(o&&!o.place)o.until=L.until;}
  for(let i=0;i<out.length;i++)if(out[i])out[i].round=L.round-(L.done?0:1);
  return out;}
/** A seat leaves (gave up, or its run is gone): it takes the place of the players standing; returns the seats placed. */
export function lobbyLeave(L,i){if(L.p[i].place!==null||L.done)return[];const standing=lobbyAlive(L).length;L.p[i].hp=Math.min(L.p[i].hp,0)-1;
  const out=lobbyPlace(L,standing);if(!L.done)lobbyPair(L);return out;}
/** chess.round: this run's side of a lobby round (lobbyResolve); the next planning clock is the lobby's. */
export function chessRound(r,o,now){const hp=r.hp;
  if(o.win){r.wins++;r.streak=r.streak>0?r.streak+1:1;}else{r.losses++;r.streak=r.streak<0?r.streak-1:-1;}
  r.hp=Math.max(0,r.hp-o.dmg);delete r.ready;
  r.last={round:r.round,me:o.me,ai:o.ai,hp,coins:r.coins,op:o.op,win:o.win,dmg:o.dmg,odmg:o.odmg,lobby:true,...(o.flip?{flip:true}:{}),...(o.ghost?{ghost:true}:{}),...(o.timeout?{timeout:true}:{})};
  if(now!==undefined)r.busy=now+Math.round((Math.round(o.t/H.tick)*H.replayStep+H.replayHold)*1000);
  if(o.place){r.place=o.place;r.done=true;return;}
  r.until=o.until;nextRound(r,o.win);}
const validAi=v=>typeof v==='number'&&v>=1&&v<=C.breach.aiMax;
export function validBoard(b){return Array.isArray(b)&&b.length<=H.xp.length&&b.every(u=>u&&integer(u.p,0,PIECES-1)&&integer(u.s,1,H.star.length)&&integer(u.x,0,H.cols-1)&&integer(u.y,0,H.half-1))&&new Set(b.map(u=>u.x+','+u.y)).size===b.length;}
/** The stored run has the shape this module writes. */
export function validRun(r){const ok=r&&typeof r.id==='string'&&(r.kinds===undefined||Array.isArray(r.kinds)&&r.kinds.length<=KINDS.length&&r.kinds.every(k=>KINDS.includes(k))&&new Set(r.kinds).size===r.kinds.length)&&integer(r.rng,0,0xffffffff)&&integer(r.round,1,H.rounds)&&(r.until===undefined||Number.isSafeInteger(r.until))&&(r.busy===undefined||Number.isSafeInteger(r.busy))&&(r.lobby===undefined||typeof r.lobby==='string'&&r.lobby.length<=64)&&(r.place===undefined||integer(r.place,1,LB.size))&&integer(r.hp,0,H.hp)&&integer(r.coins,0,10000)&&integer(r.xp,0,10000)&&Number.isSafeInteger(r.streak)&&
  integer(r.wins)&&integer(r.losses)&&integer(r.nid,1)&&typeof r.done==='boolean'&&Array.isArray(r.shop)&&r.shop.length===H.shop&&r.shop.every(p=>integer(p,0,PIECES-1)||p===-1)&&
  Array.isArray(r.bench)&&r.bench.length===H.bench&&r.bench.every(u=>u===null||u&&integer(u.uid,1)&&integer(u.p,0,PIECES-1)&&integer(u.s,1,H.star.length)&&u.x===undefined)&&
  Array.isArray(r.board)&&r.board.length<=chessLevel(r.xp)&&r.board.every(u=>u&&integer(u.uid,1)&&integer(u.p,0,PIECES-1)&&integer(u.s,1,H.star.length)&&integer(u.x,0,H.cols-1)&&integer(u.y,0,H.half-1))&&
  new Set(r.board.map(u=>u.x+','+u.y)).size===r.board.length&&(r.last===null||r.last&&validBoard(r.last.me)&&validBoard(r.last.op?.board)&&(r.last.ai===undefined||validAi(r.last.ai))&&(r.last.op.ai===undefined||validAi(r.last.op.ai))&&(r.last.coins===undefined||integer(r.last.coins,0,10000)));
  return Boolean(ok);}
