import test from'node:test';import assert from'node:assert/strict';import{mkdtemp,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';
import * as D from'../../src/dollair-lab/domain.js';import{SEASON,recordSeasonGoal}from'../../src/dollair-lab/season.js';import{legacyState}from'./legacy-fixture.mjs';import{startLabServer}from'../../server/dollair-lab/index.mjs';import{catalogueItems,itemKey}from'../../server/dollair-lab/payments.mjs';
const DAY=86400000,run=(s,type,payload={},now=s.lastAt,extra={})=>D.execute(s,{type,payload},{now,active:true,...extra}),throws=(fn,code)=>assert.throws(fn,e=>e.code===code);
const earn=s=>{for(const q of SEASON.quests)recordSeasonGoal(s.season,q.id,q.target,s.lastAt,[],1000);return s;};
test('M8: only real productive shift time earns work XP; offline time and game-speed multiplier do not',()=>{
 let s=legacyState(0);s.shiftUntil=20;s.flags.shift=true;
 const off=D.advance(s,{now:300000,active:false}).state;assert.equal(off.season.daily.work,0);
 s=D.advance(s,{now:150000,active:true}).state;assert.equal(s.season.daily.work,150);assert.equal(s.season.xp,0);
 s=D.advance(s,{now:300000,active:true}).state;assert.equal(s.season.daily.work,300);assert.equal(s.season.xp,60);
 s=D.advance(s,{now:310000,active:true}).state;assert.equal(s.season.xp,60);
});
test('M8: level rewards are quoted when earned, claimed once, and survive resets without duplication',()=>{
 let s=earn(D.createState(0));assert.equal(s.season.quotes[0].free.amount,100);s.cc=1e8;
 throws(()=>run(s,'season.claim',{season:'s1',track:'paid',level:1}),'PASS_REQUIRED');
 s=run(s,'season.claim',{season:'s1',track:'free',level:1}).state;assert.equal(s.cc,1e8+100);
 throws(()=>run(s,'season.claim',{season:'s1',track:'free',level:1}),'REWARD_NOT_READY');
 s=run(s,'progress.reset',{confirmed:true}).state;assert.deepEqual(s.season.free,[1]);assert.equal(s.season.xp,140);
 throws(()=>run(s,'season.claim',{season:'s1',track:'free',level:1}),'REWARD_NOT_READY');
 throws(()=>run(s,'season.claim',{season:'s2',track:'all'}),'SEASON_CHANGED');
});
test('M8: Premium costs 9.99, unlocks retroactive rewards, adds no XP, and is bound to this season',()=>{
 let s=earn(D.createState(0));s.usdg=20;const old=s.season.xp;
 assert.equal(D.purchasable(s,'shop.upgrade','season').cents,999);
 const item=catalogueItems(D.catalogue).find(i=>i.id==='season');assert.equal(item.key,'upgrade:season');assert.equal(item.amount,9990000n);assert.equal(itemKey('shop.upgrade','season'),'upgrade:season');
 s=run(s,'shop.upgrade',{id:'season'}).state;assert.ok(Math.abs(s.usdg-10.01)<1e-9);assert.equal(s.season.xp,old);assert.equal(s.season.premium,true);
 s=run(s,'season.claim',{season:'s1',track:'paid',level:1}).state;assert.deepEqual(s.season.paid,[1]);assert.equal(s.season.xp,old);
 throws(()=>run(s,'shop.upgrade',{id:'season'}),'ALREADY_OWNED');
 s=D.advance(s,{now:21*DAY}).state;assert.equal(s.season.id,'s2');assert.equal(s.season.premium,false);
 throws(()=>run(s,'purchase.grant',{type:'shop.upgrade',id:'season:s1',order:'0x'+'f'.repeat(64) },s.lastAt,{internal:true}),'PASS_EXPIRED');
});
test('M8: rollover delivers earned unclaimed rewards once and leaves equipment and login streak intact',()=>{
 let s=earn(legacyState(0));s.offlineH=48;s.season.premium=true;const objs=structuredClone(s.objs);s.daily={lastClaimAt:0,total:1,streak:1,series:1};const prior=s.cc;
 const spins=s.wheel.credits;s=D.advance(s,{now:21*DAY}).state;assert.equal(s.cc,prior+100);assert.equal(s.wheel.credits,spins+3);assert.deepEqual(s.objs,objs);assert.equal(s.daily.series,1);assert.equal(s.season.xp,0);
 const cc=s.cc;assert.equal(D.advance(s,{now:21*DAY}).state.cc,cc);
});
test('M8: real days 1/7/30 grant the stated CC, missed days restart the series, season rollover does not',()=>{
 let s=D.createState(0);
 for(let n=1;n<=30;n++){const r=run(s,'daily.claim',{},(n-1)*DAY);s=r.state;assert.equal(r.result.amount,50+(n===7?200:n===30?1000:0));assert.equal(s.daily.series,n);}
 s=run(s,'progress.reset',{confirmed:true}).state;assert.equal(s.daily.series,30);throws(()=>run(s,'daily.claim'),'DAILY_NOT_READY');
 s=run(s,'daily.claim',{},s.lastAt+2*DAY).state;assert.equal(s.daily.series,1);
});
test('M8: old saves acquire the shared clock without clearing their laboratory',()=>{
 const s=legacyState(1000),objs=structuredClone(s.objs);delete s.season;
 const n=D.advance(s,{now:1000,seasonAnchor:0}).state;assert.equal(n.season.anchor,0);assert.deepEqual(n.objs,objs);assert.equal(n.cc,s.cc);assert.equal('season'in s,false);
});
test('M8: work split at UTC midnight cannot carry yesterday progress into today',()=>{
 let s=legacyState(DAY-10000);s.shiftUntil=20;s.season.daily.work=295;
 s=D.advance(s,{now:DAY+10000,active:true}).state;assert.equal(s.season.xp,60);assert.equal(s.season.daily.work,10);assert.deepEqual(s.season.daily.done,[]);
});
async function http(runTest){const dir=await mkdtemp(join(tmpdir(),'dollair-season-')),dbPath=join(dir,'game.sqlite'),origin='http://127.0.0.1:18980';let at=Date.parse('2026-10-21T09:00:00Z'),serial=0;
 const options={dbPath,origin,port:0,now:()=>at,poolTimer:false,testSpeeds:true,rateLimit:100000};let app=await startLabServer(options);
 const player=async()=>{const p={cookie:'',view:null};p.call=async(route,body)=>{const r=await fetch('http://127.0.0.1:'+app.server.address().port+'/api/lab/'+route,{method:body?'POST':'GET',headers:{...(p.cookie?{Cookie:p.cookie}:{}),...(body?{Origin:origin,'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});const c=r.headers.get('set-cookie');if(c)p.cookie=c.split(';')[0];const j=await r.json();if(j.value?.account)p.view=j.value;return j;};p.intent=(type,payload={})=>({type,payload,id:'season.intent.'+(++serial),accountId:p.view.account.id,epoch:p.view.epoch,revision:p.view.revision});p.command=(type,payload={})=>p.call('command',p.intent(type,payload));await p.call('session');return p;};
 const order=(p,id)=>app.store.openOrder(p.view.account.id,{orderId:id,type:'shop.upgrade',id:'season',item:'0x'+'1'.repeat(64),amount:'9990000',chainId:4663,store:'0x'+'2'.repeat(40),fromBlock:1,ttl:7200000});
 const proof={txHash:'0x'+'a'.repeat(64),buyer:'0x'+'b'.repeat(40),amount:'9990000'};
 try{await runTest({player,order,proof,get app(){return app;},tick:n=>at+=n,restart:async()=>{await app.close();app=await startLabServer(options);}});}finally{await app.close();await rm(dir,{recursive:true,force:true});}}
test('M8 HTTP: two tabs cannot double claim, one shared clock persists across restart and new accounts',()=>http(async h=>{
 const a=await h.player(),id=a.intent('daily.claim');assert.equal((await a.call('command',id)).ok,true);const replay=await a.call('command',id);assert.equal(replay.value.duplicate,true);assert.equal(replay.value.state.season.xp,30);
 h.tick(DAY);const b=await h.player();assert.equal(b.view.state.season.anchor,a.view.state.season.anchor);await h.restart();await a.call('state');assert.equal(a.view.state.season.anchor,b.view.state.season.anchor);assert.equal(a.view.state.season.xp,30);
}));
test('M8 HTTP: one rating by task XP, equal XP shares a place, power/purchases do not grant XP, hidden names stay private',()=>http(async h=>{
 const a=await h.player(),b=await h.player();await a.command('daily.claim');await b.command('daily.claim');
 const before=(await a.call('boards')).value.season;assert.equal(before.players,2);assert.deepEqual(before.top.map(r=>r.rank),[1,1]);
 const id='0x'+'c'.repeat(64),o=h.order(a,id);assert.equal(o.ok,true);assert.equal(o.value.order.itemId,'season:s1');const paid=h.app.store.grantOrder(a.view.account.id,id,h.proof);assert.equal(paid.ok,true);assert.equal(paid.value.state.season.xp,30);
 const after=(await a.call('boards')).value.season;assert.equal(after.me.rank,1);assert.equal(after.me.xp,30);
 await b.call('profile',{nick:'TechFriend',hidden:true});const rows=(await a.call('boards')).value.season.top;assert.equal(rows.filter(r=>r.hidden&&!r.me).length,1);assert.ok(!JSON.stringify(rows).includes('TechFriend'));assert.ok(!JSON.stringify(rows).includes('0x'));
 h.tick(21*DAY);const next=(await a.call('boards')).value.season;assert.equal(next.id,'s2');assert.equal(next.players,0);
}));
test('M8 HTTP: delayed verified payment from last season goes to refund review and never activates the new pass',()=>http(async h=>{
 const a=await h.player();h.tick(20*DAY+11*3600000);await a.call('state');const id='0x'+'d'.repeat(64),open=h.order(a,id);assert.equal(open.ok,true);
 h.tick(5*3600000);const granted=h.app.store.grantOrder(a.view.account.id,id,h.proof);assert.equal(granted.ok,true);assert.equal(granted.value.result.status,'refund');assert.equal(granted.value.state.season.id,'s2');assert.equal(granted.value.state.season.premium,false);
 const again=h.app.store.grantOrder(a.view.account.id,id,h.proof);assert.equal(again.value.result.duplicate,true);assert.equal(again.value.result.status,'refund');
}));
test('M8 HTTP: sales close before the confirmation window reaches the season boundary',()=>http(async h=>{
 const a=await h.player();h.tick(20*DAY+13*3600000);await a.call('state');const o=h.order(a,'0x'+'e'.repeat(64));assert.equal(o.ok,false);assert.equal(o.error.code,'PASS_SALES_CLOSED');
}));

test('M8: the free accelerator and a Premium item are claimed once without adding ranking XP',()=>{
 let s=D.createState(0);for(let n=0;n<5;n++){for(const q of SEASON.quests)recordSeasonGoal(s.season,q.id,q.target,n*DAY,[],1000);}s.lastAt=4*DAY;s.usdg=20;
 s=run(s,'shop.upgrade',{id:'season'}).state;const xp=s.season.xp;
 s=run(s,'season.claim',{season:'s1',track:'free',level:5}).state;
 s=run(s,'season.claim',{season:'s1',track:'paid',level:3}).state;assert.equal(s.tpBoostUntil,0);assert.deepEqual(s.store,{'accel-6':1},'the free accelerator waits in the warehouse');
 s=run(s,'store.use',{item:'accel-6'}).state;assert.equal(s.tpBoostUntil,6);assert.equal(s.slots.rack,1);assert.equal(s.season.xp,xp);
 throws(()=>run(s,'season.claim',{season:'s1',track:'paid',level:3}),'REWARD_NOT_READY');
});
// the warehouse (29.10.2026): free levels from the pass are kept until used; this uses every one of them, in turn
const useAll=t=>{const used={};for(const k of Object.keys(t.store))while(t.store[k]){let x;try{x=run(t,'store.use',{item:k});}catch(e){if(e.code!=='NOTHING_TO_UPGRADE')throw e;break;}
 t=x.state;for(const [kind,n] of Object.entries(x.result.up))used[kind]=(used[kind]??0)+n;}return{t,used};};
const premium=(ai=0)=>{let s=D.advance(legacyState(0),{now:1000}).state;if(ai)s.tp=D.catalogue.ai[ai].tp;
 for(let d=0;d<11;d++){for(const q of SEASON.quests)recordSeasonGoal(s.season,q.id,q.target,s.lastAt,[],1000);s.season.daily={...s.season.daily,work:0,daily:0,care:0,done:[]};}
 s.season.premium=true;return s;};
test('Premium track: rack, GPU, robot and defence levels for free within their caps, wheel spins, steps and the grand prize',()=>{
 const s=premium(5),r=run(s,'season.claim',{season:s.season.id,track:'paid'}),g=Object.fromEntries(r.result.items.map(x=>[x.id,x.g]));
 assert.equal(r.result.count,15);assert.equal(r.result.cc,0);assert.equal(r.state.wheel.credits,s.wheel.credits+8);
 assert.deepEqual(g['robots-1'],{up:{robot:1}});assert.deepEqual(r.state.store,{'up-robot-1':1,'up-rack-3':1,'up-def-2':2,'up-robot-2':1,'up-gpu-5':1,'up-robot-3':1,'up-rack-5':1});
 assert.deepEqual(r.state.army.lv,s.army.lv,'nothing is raised before it is used');
 const {t,used}=useAll(r.state);assert.deepEqual(t.store,{});assert.ok(used.robot>=8&&used.def===16&&used.rack===8);assert.ok(Object.values(t.army.lv).every((L,i)=>L<=D.armyStatus(t).lvCap));
 assert.ok(t.army.lv.scrap>3,'a robot colour from the pass lets that kind go past level 3');assert.equal(t.army.tier.scrap,2);
 assert.deepEqual(t.def.lv,{wall:5,honey:5,mast:5,soc:5});
 const rack=t.objs.find(o=>o.k==='rack');assert.equal(rack.L,9);assert.equal(rack.spent,s.objs.find(o=>o.k==='rack').spent,'free levels do not raise what a sale refunds');
 assert.equal(t.lv.rack,1);assert.equal(t.boost.power,1);assert.ok(t.skins.includes('polar'));assert.ok(t.bot);assert.deepEqual(g.grand,{buy:['shop.upgrade','bot']});
 assert.ok(r.events.some(e=>e.type==='season.reward.claimed'&&e.id==='grand'&&e.g));
});
test('Premium track: a closed prize falls to the next one, and a level with none of use pays its CC fixed when earned',()=>{
 let s=premium();assert.deepEqual(run(s,'season.claim',{season:s.season.id,track:'paid',level:2}).result.items[0].g,{up:{rack:2}},'robots are closed before the arena');
 s=run(s,'purchase.grant',{type:'shop.upgrade',id:'bot',order:'0x'+'e'.repeat(64)},s.lastAt,{internal:true}).state;s.ic=true;
 assert.deepEqual(run(s,'season.claim',{season:s.season.id,track:'paid',level:15}).result.items[0].g,{buy:['shop.upgrade','auto']});
 s.autoShift=true;const t=run(s,'season.claim',{season:s.season.id,track:'paid',level:15});assert.deepEqual(t.result.items[0].g,{spins:10});
 s=premium();for(const o of s.objs)if(o.k==='rack')o.L=10;throws(()=>run(premium(),'store.use',{item:'up-rack-3'}),'STORE_EMPTY');s.season.quotes[3].paid.cc=777;const cc=s.cc,u=run(s,'season.claim',{season:s.season.id,track:'paid',level:4});
 assert.deepEqual(u.result.items[0].g,{cc:777});assert.equal(u.state.cc,cc+777);
});
test('Premium track: rewards quoted before it (CC, boosts) are still paid as quoted',()=>{
 const s=premium();s.season.quotes[0].paid={kind:'cc',amount:150};s.season.quotes[2].paid={kind:'boost',hours:24};const cc=s.cc;
 const t=run(s,'season.claim',{season:s.season.id,track:'paid',level:1}).state;assert.equal(t.cc,cc+150);
 const u=run(t,'season.claim',{season:s.season.id,track:'paid',level:3}).state;assert.deepEqual(u.store,{'accel-24':1});
 assert.equal(run(u,'store.use',{item:'accel-24'}).state.tpBoostUntil-t.gameH,24);
});
test('M8 HTTP: historical save migrates at an unchanged clock and keeps its equipment',()=>http(async h=>{
 const a=await h.player(),db=h.app.store.db,row=db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(a.view.account.id),old=JSON.parse(row.body);delete old.season;
 db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(old),a.view.account.id);await a.call('state');assert.equal(a.view.state.season.id,'s1');assert.deepEqual(a.view.state.objs,old.objs);
 assert.ok(JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(a.view.account.id).body).season);
}));
test('M8 HTTP: claim receipts, purchase and reset cannot duplicate previously granted season rewards',()=>http(async h=>{
 const a=await h.player(),db=h.app.store.db,row=db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(a.view.account.id),state=earn(JSON.parse(row.body));
 db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(state),a.view.account.id);await a.call('state');
 const intent=a.intent('season.claim',{season:'s1',track:'free',level:1});const first=await a.call('command',intent);assert.equal(first.ok,true);const cc=first.value.state.cc;
 assert.equal((await a.call('command',intent)).value.state.cc,cc);assert.equal((await a.command('season.claim',{season:'s1',track:'free',level:1})).error.code,'REWARD_NOT_READY');
 assert.equal((await a.command('shop.upgrade',{id:'season'})).ok,true);assert.equal(a.view.state.season.xp,140);
 assert.equal((await a.command('season.claim',{season:'s1',track:'paid',level:1})).ok,true);await a.command('progress.reset',{confirmed:true});
 assert.equal(a.view.state.season.premium,true);assert.deepEqual(a.view.state.season.free,[1]);assert.deepEqual(a.view.state.season.paid,[1]);
 assert.equal((await a.command('shop.upgrade',{id:'season'})).error.code,'ALREADY_OWNED');
 await h.restart();await a.call('state');assert.deepEqual(a.view.state.season.paid,[1]);
}));

test('M8: a winning M7.1 breach finished by a command awards daily care XP once',async()=>{
 const{createBreach}=await import('../../src/dollair-lab/breach.js');let state=legacyState(0);state.tp=1000;
 state.match=createBreach({id:'arena-m8',offer:'raid-'+'a'.repeat(32),seed:7,now:0,field:D.raidField(state),me:{lvl:2,prog:0},op:{name:'farm',lvl:2,prog:0},luck:1,raid:{plan:100,revenge:false}});
 const core=state.match.ms.find(o=>o.k==='holo');core.hp=0;core.down=0;state.match.used=true;state.match.phase='battle';state.match.b0=0;D.validateState(state);
 state=run(state,'raid.surrender').state;assert.equal(state.match.winner,'me');assert.equal(state.season.xp,50);
 assert.equal(D.advance(state,{now:1000}).state.season.xp,50);
});
