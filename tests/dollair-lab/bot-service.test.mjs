import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import * as D from '../../src/dollair-lab/domain.js';
import {BOT_SERVICE,BOT_CARE} from '../../src/dollair-lab/bot-service.js';
import {legacyState,legacyDomain} from './legacy-fixture.mjs';
import {openLabStore} from '../../server/dollair-lab/store.mjs';
const T=Date.parse('2026-10-23T12:00:00Z'),DAY=BOT_SERVICE.dayMs;
const farm=()=>{const s=legacyState(T);s.usdg=200;s.q=9;s.nextIncidentAt=null;return s;};
const run=(s,type,payload={},now=s.lastAt,internal=false)=>D.execute(s,{type,payload},{now,active:false,internal}).state;
const buy=(s,id)=>run(s,'shop.upgrade',{id});
const rejects=(fn,code)=>assert.throws(fn,e=>e.code===code);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} vs ${b}`);
test('M10 approved prices; new Beep includes seven real days and cannot spoof lifetime',()=>{
 assert.deepEqual(BOT_CARE.map(x=>[x.careDays,x.p]),[[7,299],[21,999]]);
 const s=run(farm(),'shop.upgrade',{id:'bot',botServiceVersion:0});
 assert.equal(s.bot.care.until,T+7*DAY);assert.equal(s.usdg,180);assert.equal(D.botServiceStatus(s).running,true);
 for(const speed of [1,60,600]){const x=structuredClone(s);x.speed=speed;const a=D.advance(x,{now:T+7*DAY,active:false});assert.equal(a.state.bot.on,false);assert.equal(D.botServiceStatus(a.state).expired,true);assert.equal(a.events.filter(e=>e.type==='bot.service.expired').length,1);assert.equal(D.advance(a.state,{now:T+8*DAY}).events.some(e=>e.type==='bot.service.expired'),false);}
});
test('M10 splits automation at exact expiry in play and offline, independent of request batching and speed',()=>{
 for(const active of [false,true])for(const speed of [1,60,600]){
  const s=buy(farm(),'bot');s.speed=speed;s.bot.care.until=T+1500;s.shiftUntil=0;
  const once=D.advance(s,{now:T+3000,active}).state;
  const first=D.advance(s,{now:T+1500,active}).state;
  const split=D.advance(first,{now:T+3000,active}).state;
  near(once.cc,split.cc);near(once.tp,split.tp);assert.equal(once.bot.n.shift,split.bot.n.shift);assert.equal(once.bot.on,false);
  rejects(()=>run(once,'bot.set',{on:true}),'BOT_SERVICE_EXPIRED');
  // The already started shift is not revoked on service expiry.
  assert.equal(D.onShift(once),true);
 }
});
test('away shifts do not renew when Beep care expires exactly at the shift boundary',()=>{
 for(const speed of [1,60,600]){
  const s=buy(farm(),'bot');s.speed=speed;const duration=D.shiftLength(s)*3600000/speed;s.bot.care.until=T+duration;
  const once=D.advance(s,{now:T+duration+60000,active:false}).state;
  const edge=D.advance(s,{now:T+duration,active:false}).state;
  const split=D.advance(JSON.parse(JSON.stringify(edge)),{now:T+duration+60000,active:false}).state;
  assert.equal(D.onShift(once),false);assert.equal(once.bot.n.shift,1);assert.equal(once.bot.on,false);
  near(once.gameH,D.shiftLength(s)+D.offlinePace(s)/60);near(once.cc,split.cc);near(once.tp,split.tp);near(once.gameH,split.gameH);
 }
});
test('M10 expired care does not repair; an overheat fixed before expiry is retained',()=>{
 let s=buy(farm(),'bot');s.bot.care.until=T+6500;s.q=9;
 const r=s.objs.find(x=>x.k==='rack');r.alarm=true;r.tutorialAlarm=false;r.alarmAt=s.activeSeconds;
 const done=D.advance(s,{now:T+7000,active:true}).state;assert.equal(done.bot.n.fix,1);assert.equal(done.bot.on,false);
 s.bot.care.until=T+5500;const missed=D.advance(s,{now:T+7000,active:true}).state;assert.equal(missed.bot.n.fix,0);assert.equal(missed.objs.find(x=>x.k==='rack').alarm,true);
});
test('M10 old owners retain lifetime service; malformed care is refused',()=>{
 let s=buy(farm(),'bot');delete s.bot.care;s=D.advance(s,{now:T+100*DAY}).state;
 assert.equal(D.botServiceStatus(s).lifetime,true);assert.equal(s.bot.on,true);rejects(()=>buy(s,'bot-care-7d'),'BOT_SERVICE_LIFETIME');
 for(const care of [null,{}, {until:-1},{until:1.5},{until:'9'}]){const x=structuredClone(s);x.bot.care=care;rejects(()=>D.validateState(x),'INVALID_STATE');}
});
test('M10 manual renewal extends unused time or restarts from now, preserves statistics, and reset keeps ownership',()=>{
 rejects(()=>buy(farm(),'bot-care-7d'),'BOT_NOT_OWNED');
 let s=buy(farm(),'bot');s.bot.n.fix=3;s.bot.spent=17;s.bot.on=false;
 s=buy(s,'bot-care-7d');assert.equal(s.bot.care.until,T+14*DAY);assert.equal(s.bot.on,true);assert.equal(s.bot.n.fix,3);assert.equal(s.bot.spent,17);near(s.usdg,177.01);
 s=D.advance(s,{now:T+20*DAY}).state;s=buy(s,'bot-care-21d');assert.equal(s.bot.care.until,T+41*DAY);assert.equal(s.bot.on,true);near(s.usdg,167.02);
 const reset=run(s,'progress.reset',{confirmed:true});assert.deepEqual(reset.bot,s.bot);assert.deepEqual(reset.orders,s.orders);
});
test('M10 verified grants are idempotent, cannot be called publicly, and old pending purchases keep lifetime terms',()=>{
 const order='0x'+'ab'.repeat(32),p={type:'shop.upgrade',id:'bot',order,botServiceVersion:0};
 rejects(()=>run(farm(),'purchase.grant',p),'UNKNOWN_COMMAND');
 let s=run(farm(),'purchase.grant',p,T,true);assert.equal(D.botServiceStatus(s).lifetime,true);
 s=buy(farm(),'bot');const renewal={type:'shop.upgrade',id:'bot-care-21d',order};
 s=run(s,'purchase.grant',renewal,T,true);const until=s.bot.care.until;s=run(s,'purchase.grant',renewal,T,true);assert.equal(s.bot.care.until,until);
 rejects(()=>run(farm(),'purchase.grant',{...p,botServiceVersion:7},T,true),'INVALID_ARGUMENT');
});
test('M10 SQLite migration preserves pre-M10 pending order terms; new orders and renewals survive restart and replay',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dl-beep-')),dbPath=join(dir,'game.sqlite');assert.ok(resolve(dbPath).startsWith(resolve(tmpdir())));
 let now=T,store;const options={dbPath,now:()=>now,domain:legacyDomain,epoch:D.LAB_EPOCH,testSpeeds:true};
 const order=(id,n,type='shop.upgrade')=>({orderId:'0x'+String(n).padStart(64,'0'),type,id,item:'0x'+'11'.repeat(32),amount:'20000000',chainId:31337,store:'0x'+'22'.repeat(20),fromBlock:0,ttl:900000});
 const proof={txHash:'0x'+'33'.repeat(32),buyer:'0x'+'44'.repeat(20),amount:'20000000'};
 try{
  store=openLabStore(options);const old=store.authenticate(null,true),fresh=store.authenticate(null,true);assert.equal(store.session(old).ok,true);assert.equal(store.session(fresh).ok,true);
  const op=order('bot',1),np=order('bot',2);assert.equal(store.openOrder(old.accountId,op).ok,true);assert.equal(store.openOrder(fresh.accountId,np).ok,true);
  store.close();store=null;
  // Recreate the exact old schema by removing the M10 column. All old pending rows become NULL on migration.
  const db=new DatabaseSync(dbPath);db.exec('ALTER TABLE lab_payments DROP COLUMN bot_service_v');db.close();
  store=openLabStore(options);assert.equal(store.openOrder(old.accountId,op).value.reused,true);assert.equal(store.grantOrder(old.accountId,op.orderId,proof).ok,true);assert.equal(D.botServiceStatus(store.view(old.accountId).state).lifetime,true);
  // The second legacy order is abandoned; create a separate modern buyer to test the captured new terms.
  const modern=store.authenticate(null,true);store.session(modern);const p=order('bot',3);assert.equal(store.openOrder(modern.accountId,p).ok,true);assert.equal(store.paymentRow(p.orderId).bot_service_v,1);
  now+=DAY;assert.equal(store.grantOrder(modern.accountId,p.orderId,proof).ok,true);let s=store.view(modern.accountId).state;assert.equal(s.bot.care.until,now+7*DAY,'time starts on delivery');
  const renewal={...order('bot-care-21d',4),amount:'9990000'};assert.equal(store.openOrder(modern.accountId,renewal).ok,true);assert.equal(store.grantOrder(modern.accountId,renewal.orderId,{...proof,amount:'9990000'}).ok,true);const until=store.view(modern.accountId).state.bot.care.until;
  store.close();store=openLabStore(options);assert.equal(store.grantOrder(modern.accountId,renewal.orderId,proof).value.result.duplicate,true);assert.equal(store.view(modern.accountId).state.bot.care.until,until);
 }finally{store?.close();await rm(dir,{recursive:true,force:true});}
});
