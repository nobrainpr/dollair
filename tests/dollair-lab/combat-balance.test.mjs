import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
import {battleStart,battleStep,chessBattle,lobbyNew,lobbyResolve,validBoard} from '../../src/dollair-lab/chess.js';
import {board} from '../../tools/server/combat-balance.mjs';

const K=Object.keys(C.chess.units),P=k=>K.indexOf(k)*4;
test('fatal attacks and hacker stuns in the same tick cannot cancel the rival’s ready attack',()=>{
  for(const k of ['scrap','hacker','sapper']){
    const b=[{p:P(k),s:1,x:3,y:3}],f=battleStart(b,b);
    for(const u of f.u)u.hp=1;
    battleStep(f);assert.ok(f.done);assert.ok(f.u.every(u=>u.hp<=0),k);
    assert.equal(f.shots.length,2,'both attacks happen');
  }
});

test('mirrored boards keep identical health and positions at every tick, including jumps and summons',()=>{
  const comps=[...K.map(k=>Array(4).fill(k)),['loader','printer','hacker','sapper'],['loader','pilot','radio','solder']];
  for(const ks of comps)for(const colour of [0,3]){
    const b=board(ks,colour,2,1),f=battleStart(b,b,2,2);
    const view=team=>f.u.filter(u=>u.team===team).map(u=>[u.k,u.p,u.s,
      +(team?C.chess.cols-1-u.x:u.x).toFixed(8),+(team?C.chess.rows-1-u.y:u.y).toFixed(8),
      +u.hp.toFixed(8),!!u.fpv,u.by!==undefined]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
    while(!f.done){battleStep(f);assert.deepEqual(view(0),view(1),ks.join('+')+' at '+f.t);
      for(const team of [0,1]){const ground=f.u.filter(u=>u.team===team&&u.hp>0&&!u.fpv).map(u=>u.x+','+u.y);assert.equal(new Set(ground).size,ground.length,'ground cells stay unique');}}
    assert.equal(f.win,false,'exact ties still go to the defender');
    assert.deepEqual(chessBattle(b,b,2,2),chessBattle(b,b,2,2),'deterministic replay');
  }
});

test('full six-seat lobbies finish with unique places and consistent health after the combat change',()=>{
  const comps=[['loader'],['loader','printer'],['loader','pilot'],['loader','radio'],['scrap'],['loader','radio','scrap','hacker']];
  for(let seed=1;seed<=12;seed++){
    const L=lobbyNew('balance',comps.map((_,i)=>({id:String(i),name:String(i)})),seed,0);
    while(!L.done){const n=Math.min(8,2+Math.floor(L.round/2)),colour=Math.min(3,Math.floor(L.round/4)),star=Math.min(3,1+Math.floor(L.round/8));
      const boards=comps.map(ks=>board(Array.from({length:n},(_,i)=>ks[i%ks.length]),colour,star,seed%7));
      assert.ok(boards.every(validBoard));
      const hp=L.p.map(p=>p.hp),out=lobbyResolve(L,boards,[],L.round*60000);
      out.forEach((o,i)=>{if(o)assert.equal(L.p[i].hp,Math.max(0,hp[i]-o.dmg));});
    }
    assert.deepEqual(L.p.map(p=>p.place).sort(),[1,2,3,4,5,6]);
  }
});
