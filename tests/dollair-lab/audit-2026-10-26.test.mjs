/** Economy audit 26.10.2026 (E01, E02, E03, E06, E07): the confirmed defects stay fixed. E05 lives in boards.test.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,advance,validateState,raidBase,packPower,LabError,catalogue as C,tierKw,powerCapacity} from '../../src/dollair-lab/domain.js';
import {chessNew,chessFight,chessBuy,chessBusy,ChessError} from '../../src/dollair-lab/chess.js';
import {distribute,estimate,POOL} from '../../src/dollair-lab/pool.js';
import {legacyState as createState} from './legacy-fixture.mjs';

const run=(s,type,payload={},now=s.lastAt,opts={})=>execute(s,{type,payload},{now,active:true,...opts});
const apply=(s,type,payload={},now=s.lastAt,opts={})=>run(s,type,payload,now,opts).state;
const error=(fn,code)=>assert.throws(fn,e=>(e instanceof LabError||e instanceof ChessError)&&e.code===code);
const rack=s=>s.objs.find(o=>o.k==='rack');
const near=(a,b,e=1e-6)=>assert(Math.abs(a-b)<=e*Math.max(1,Math.abs(b)),`${a} vs ${b}`);

test('E01: GPUs bought or levelled in a rack are not refunded when the rack is sold; they go to the warehouse',()=>{
  let s=createState(0);s.cc=1e9;s=apply(s,'object.upgrade',{id:1});
  const body=rack(s).spent;assert.equal(body,120+150);
  const cc0=s.cc;s=apply(s,'gpu.install',{rackId:1,t:0});s=apply(s,'gpu.upgrade',{rackId:1,index:1,n:1});assert.ok(cc0-s.cc>0,'the GPU and its level cost CC');
  assert.equal(rack(s).spent,body,'only the body counts towards the refund');
  s=apply(s,'gpu.extract',{rackId:1,index:0});s=apply(s,'gpu.install',{rackId:1,t:0,index:s.inv.length-1});assert.equal(rack(s).spent,body);
  const sale=run(s,'object.sell',{id:1});assert.equal(sale.result.refund,body/2);assert.equal(sale.state.inv.length,2);
});

test('E01: a rack saved before the fix keeps at most its body cost as investment',()=>{
  const s=createState(0);delete s.rackBody;rack(s).L=3;rack(s).spent=1e6;
  const a=advance(s,{now:1000,active:true}).state;assert.equal(a.rackBody,true);
  const cap=Math.round(120*Math.pow(1.35,0))+150+150*1.42;near(rack(a).spent,cap);validateState(a);
  const small=createState(0);delete small.rackBody;assert.equal(advance(small,{now:1000,active:true}).state.objs[0].spent,120,'a spent below the cap stays');
});

test('E02: CC spent come out of the mined ones first, so bought CC never become raidable',()=>{
  let s=createState(0);s.cc=300;s.raid.mined=300;
  s=apply(s,'object.upgrade',{id:1});assert.equal(s.cc,150);assert.equal(s.raid.mined,150);
  s.cc=0;s=apply(s,'help.set',{value:true});assert.equal(s.raid.mined,0,'the mined counter never runs above the balance');
  s=apply(s,'purchase.grant',{type:'shop.upgrade',id:'kit',order:'0x'+'1'.repeat(64)},s.lastAt,{internal:true});
  assert.ok(s.cc>0,'the kit pays CC');assert.equal(raidBase(s),0,'bought CC are safe');
  const legacy=createState(0);legacy.cc=10;legacy.raid.mined=500;const back=advance(legacy,{now:1000,active:false}).state;assert.ok(back.raid.mined<=back.cc+1e-9&&back.raid.mined<20,'an old counter above the balance is cut on load');
});

test('E03: a pack tells what power its GPUs need against what the lab can reach at the open levels',()=>{
  const s=createState(0),dc=packPower(s,'dc'),lab=packPower(s,'lab'),garage=packPower(s,'garage'),genesis=packPower(s,'genesis');
  near(dc.one,tierKw(C.packs.find(p=>p.id==='dc').gpu[0],C.packs.find(p=>p.id==='dc').gpu[1]));assert.ok(dc.one>dc.max,'Data centre: not even one GPU runs');
  assert.ok(lab.one<=lab.max&&lab.all>lab.max,'Laboratory: one GPU runs, not both');
  assert.ok(garage.all<=garage.max);assert.equal(genesis.frost,true);
  near(garage.max,8*powerCapacity(9),1e-9);near(dc.max,412.78,1e-4);near(dc.one,2032,1e-4);
});

test('E06: the next chess command waits out the fight replay on the server clock',()=>{
  const T=1e12,r=chessNew('c',5,T);const slot=r.shop.findIndex(p=>p>=0);chessBuy(r,slot,T);
  const u=r.bench.find(Boolean);r.board.push({...u,x:3,y:3});r.bench[r.bench.indexOf(u)]=null;
  const res=chessFight(r,{name:'b',board:[{p:0,s:1,x:3,y:3}]},1,T);assert.ok(r.busy>T);
  const H=C.chess,wait=(Math.round(res.t/H.tick)*H.replayStep+H.replayHold)*1000;assert.equal(r.busy,T+Math.round(wait));
  if(!r.done){error(()=>chessFight(r,{name:'b',board:[]},1,T+1000),'CHESS_REPLAY');error(()=>chessBuy(r,0,T+1000),'CHESS_REPLAY');
    assert.equal(chessBusy(r,r.busy-H.replaySlack*1000),false);chessFight(r,{name:'b',board:[]},1,r.busy);}
});

test('E07: the pool estimate shares a capped lab\'s part out as the block does',()=>{
  for(const [remaining,small] of [[1e8,.1],[1e7,.01]]){
    const others=[2.4,2.4,2.4,2.4],seconds=POOL.blockSeconds,miners=[...others.map((w,i)=>({id:'big'+i,work:w*seconds})),{id:'me',work:small*seconds}];
    const paid=distribute({remaining,seconds,miners}).rows.get('me').total/seconds,est=estimate({remaining,rate:small,others});
    near(est,paid,1e-3);near(est,small,1e-3);
    assert.ok(estimate({remaining,rate:small,othersWeight:9.6})<small*.7,'the old sum-only estimate stayed far below');}
});
