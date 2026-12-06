import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
import * as DL from '../../src/dollair-lab/domain.js';import {legacyState} from '../dollair-lab/legacy-fixture.mjs';
import {rollFirstDrop} from '../../src/dollair-lab/first-drop.js';
const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8'),source=html.slice(html.indexOf('class Component extends DCLogic'),html.lastIndexOf('</script>')),zooms=html.match(/const ZOOMS = \[[^\]]+\];/)[0];
const T=Date.parse('2026-10-23T12:00:00Z'),str=n=>String(n);
function setup(){
 class Logic{setState(p){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};}}
 const C=vm.runInNewContext(zooms+'\n'+source+'\nComponent',{DCLogic:Logic,React:{createRef:()=>({current:null})},localStorage:{getItem:()=>null},window:{location:{search:''},matchMedia:()=>({matches:false})},location:{origin:'https://example.test'},W0:1440,H0:900,MOVE_KEYS:{},cc:str,usd:n=>Number(n).toFixed(2),fmt:str,clock:str,rate:str,dlr:str,dlrRate:str,share:n=>n.toFixed(2)+'%',short:str,gpuImg:(t,L)=>t+'-'+L,SKIN:str,PACK_ART:{},halt:fn=>fn});
 const g=new C(),s=legacyState(T);s.cc=17247;s.usdg=155;s.dc=2;s.nid=22;s.objs.push({id:6,k:'rack',i:2,j:3,r:0,L:5,cond:90,gpus:[{t:1,L:5}],spent:1000,alarm:false},{id:21,k:'rack',i:3,j:4,r:0,L:20,cond:75,gpus:Array.from({length:5},()=>({t:2,L:5})),spent:3000,alarm:false});
 for(const o of s.objs)if(['power','cool'].includes(o.k))o.L=40;g.B=(label,icon,kind,click)=>({label,icon,kind,click:click||(()=>{})});g.DL=DL;g.view=s;g.d=DL.describe(s);g.now=()=>T;g.tr=a=>a;g.nm=str;g.demoShop=()=>true;g.rackPortrait=o=>'native-rack-'+o.id;g.dlrValue=()=>1234;g.purchasesBtn=()=>[];g.pay=null;g.boardsData={profile:{nick:'Pip',num:421,hidden:false}};
 g.snap={account:{wallet:null},state:s,pool:{blockAt:T,blockSeconds:60,mining:true,walletRequired:false,rate:2,emission:100,lastReward:120,remaining:900,total:1000,miners:12,hash:1,cap:1,atCap:false,rules:{maxShare:.01,halfLifeDays:30,refShare:.1,refMinQuest:3,refBindHours:24},referral:{code:'ABCD2345',refWeight:0,referees:0,usdg:{bought:false,purchases:0,earned:0}}}};
 g.q=(type,payload)=>DL.quote(s,type,payload);g.run=(type,payload)=>{g.sent={type,payload};};g.upgradeArt=kind=>'native-'+kind;return g;
}
function showOpenedPack(g,picks,version=2){
 const drop=g.view.firstDrop??={balance:1000000,serial:0,tgeCents:0,packs:{}},tier=g.packPreviewTier();
 drop.packs[tier.id]={id:++drop.serial,rewards:rollFirstDrop(tier,()=>picks.shift(),version),...(version>=2?{version,price:version===2?Math.round(tier.previousPrice*1.2):tier.price}:{})};
}
test('rack display numbers are independent of shared persistent IDs, including all selectors and commands',()=>{
 const g=setup(),racks=g.view.objs.filter(o=>o.k==='rack');assert.deepEqual(racks.map(o=>g.objNumber(o)),[1,2,3]);
 assert.equal(g.pRack(racks[2]).h[2],'Rack #3');assert.equal(g.view.objs.at(-1).id,21);assert.equal(g.rackNumber(21),3);
 const rows=g.installRows(0)[0].items;assert.deepEqual(Array.from(rows,x=>x.title),['Rack #1','Rack #2','Rack #3']);
 const card=g.pRack(racks[2]).b.find(x=>x.k==='rack-gpus').cards[0];card.up.click();assert.equal(g.sent.payload.rackId,21);assert.equal(g.sent.payload.index,0);
 g.view.objs=g.view.objs.filter(x=>x.id!==6);assert.equal(g.objNumber(racks[2]),2);assert.equal(racks[2].id,21);
});
test('First Drop reveals the level unlocks, prices Genesis once and includes the TGE amount in the total',()=>{
 const g=setup(), picks=[.9,.2,.995], balance=g.view.usdg;g.sfx=()=>{};g.state.tab.packPreview='frost';
 const before=g.pPackPreview();assert.equal(before.b.find(x=>x.k==='pack-draw').opened,false);
 showOpenedPack(g,picks);g.startPackPreview();assert.equal(g.sent,undefined);
 const panel=g.pPackPreview().b.find(x=>x.k==='pack-draw'), cards=panel.slots;
 assert.deepEqual(Array.from(cards,x=>x.id),['base','boosts','bonus','shield-6h','repair-all','level-unlocks']);
 assert.deepEqual(Array.from(cards.slice(0,3),x=>x.value),['Genesis Lab','3× 24h boost','$1000.00']);
 assert.equal(cards[0].detail,'199.99 USDG · base included');
 assert.equal(cards[1].detail,'14.99 USDG × 3 = 44.97 USDG');
 assert.equal(cards[5].detail,'GPU, racks, power & cooling · 0.99 USDG each · 3.96 USDG total');
 assert.equal(panel.totalLabel,'Total price of items');assert.equal(panel.total,'$1251.16');
 assert.equal(panel.breakdown,'251.16 USDG + $1000.00 in $DOLLAIR at TGE');assert.equal(g.view.usdg,balance);
 g.open=panel=>{g.opened=panel;};g.pPackPreview().b.find(x=>x.label==='Open warehouse').click();assert.equal(g.opened,'warehouse');
 g.demoShop=()=>false;assert.equal(g.pPackPreview().b.length,0);
});
test('First Drop tiers use complete odds and switching tiers keeps each opening intact',()=>{
 const g=setup();g.sfx=()=>{};
 assert.equal(g.packPreviewTier().id,'bronze');
 const tiers=g.packPreviewTiers();assert.deepEqual(Array.from(tiers,x=>x.price),[99,1999,8999,18999,47909]);
 const tabs=g.pPackPreview().b.find(x=>x.k==='seg');assert.deepEqual(Array.from(tabs.items,x=>x.label),['Bronze · 0.99 USDG','Silver · 19.99 USDG','Gold · 89.99 USDG','Platinum · 189.99 USDG','Black · 479.09 USDG']);
 for(const [i,tier] of tiers.entries()){
  const pools=g.packPreviewPools(tier);
  assert.ok(pools.every(pool=>pool.options.reduce((sum,x)=>sum+x.chance,0)===100));
  assert.equal(pools.reduce((sum,p)=>sum+Math.min(...p.options.map(x=>x.cents)),0),[422,2117,6720,16720,50511][i]);
 }
 g.state.tab.packPreview='garage';
 showOpenedPack(g,[0,0,0]);
 g.state.tab.packPreview='lab';assert.equal(g.pPackPreview().b.find(x=>x.k==='pack-draw').opened,false);
 showOpenedPack(g,[.999,.999,.999]);
 g.state.tab.packPreview='garage';
 const garage=g.pPackPreview().b.find(x=>x.k==='pack-draw').slots;
 assert.equal(garage[0].value,'Garage startup');assert.equal(garage[2].value,'+1 rack level');
 g.view.firstDrop.packs.garage={id:3};assert.equal(g.pPackPreview().b.find(x=>x.k==='pack-draw').opened,false);
 g.state.tab.packPreview='lab';
 assert.equal(g.pPackPreview().b.find(x=>x.k==='pack-draw').slots[0].value,'Founder Pack');
});
test('the top tier prices its fallback items separately and pays at most one simulated bonus',()=>{
 const g=setup(), picks=[.9,.95,.99];g.sfx=()=>{};g.state.tab.packPreview='top';
 showOpenedPack(g,picks);
 const panel=g.pPackPreview().b.find(x=>x.k==='pack-draw'), cards=panel.slots;
 assert.equal(cards[0].value,'Founder Pack + Permafrost base');
 assert.equal(cards[0].detail,'99.99 USDG + 99.99 USDG');
 assert.equal(cards[1].value,'9× 24h boost');assert.equal(cards[2].value,'$1000.00');
 assert.equal(panel.total,'$1341.09');
});
test('already-purchased packs keep the original price and show the original five rewards',()=>{
 const g=setup(), draw=()=>g.pPackPreview().b.find(x=>x.k==='pack-draw');g.state.tab.packPreview='garage';
 g.view.firstDrop={balance:998701,serial:1,tgeCents:0,packs:{garage:{id:1}}};
 assert.equal(draw().price,'12.99 USDG');assert.ok(!g.pPackPreview().b.some(b=>b.t==='Level unlocks'));
 showOpenedPack(g,[0,0,0],1);assert.equal(draw().slots.length,5);assert.equal(draw().total,'17.21 USDG');
});
test('premium packs advertise permanent upgrade access and do not price it as loot',()=>{
 const g=setup();g.state.tab.packPreview='lab';showOpenedPack(g,[0,0,0,0,0],4);
 const panel=g.pPackPreview(),slot=panel.b.find(x=>x.k==='pack-draw').slots.find(x=>x.id==='level-unlocks');
 assert.equal(slot.value,'Full upgrade access');
 assert.match(slot.detail,/combat robot levels/);
 const total=panel.b.find(x=>x.k==='pack-draw').total;
 showOpenedPack(g,[0,0,0,0,0],3);
 assert.equal(Number((parseFloat(g.pPackPreview().b.find(x=>x.k==='pack-draw').total)-parseFloat(total)).toFixed(2)),3.96);
 g.state.tab.packPreview='garage';
 assert.ok(!g.pPackPreview().b.some(x=>x.items?.some(i=>i.title==='Full upgrade access')));
 for(const id of ['hyper','genesis']){
  const item=DL.catalogue.packs.find(p=>p.id===id);
  assert.ok(g.packCard(item,'','').rewards.some(r=>r.label==='Full upgrade access'));
 }
});
test('Black displays Beep and both native super-rack sprites as guaranteed rewards',()=>{
 const g=setup();g.state.tab.packPreview='top';showOpenedPack(g,[0,0,0],3);
 const draw=g.pPackPreview().b.find(x=>x.k==='pack-draw');
 assert.equal(draw.tierName,'Black');assert.equal(draw.price,'479.09 USDG');assert.equal(draw.total,'509.08 USDG');
 assert.equal(draw.slots.find(x=>x.id==='beep').value,'Beep');
 const pair=draw.slots.find(x=>x.id==='super-racks');
 assert.deepEqual(Array.from(pair.art),['native-super-power','native-super-cool']);
 assert.equal(pair.detail,'59.00 USDG each · 118.00 USDG total');
});
test('First Drop waits for the server receipt and sends its ID when the seal tears',async()=>{
 const g=setup(), gameBalance=g.view.usdg;g.state.tab.packPreview='garage';
 const draw=()=>g.pPackPreview().b.find(x=>x.k==='pack-draw');
 const pay=()=>g.pPackPreview().b.find(x=>x.label==='Pay 19.99 test USDG').click();
 assert.equal(draw().canOpen,false);await g.startPackPreview();assert.equal(g.sent,undefined);
 pay();assert.equal(g.state.confirm.title,'Confirm demo payment');assert.equal(draw().canOpen,false);
 g.setState({confirm:null});await g.startPackPreview();assert.equal(draw().canOpen,false);
 pay();g.state.confirm.onYes();assert.equal(g.sent.type,'demo.drop.buy');assert.equal(draw().canOpen,false);
 g.view.firstDrop={balance:998001,serial:1,tgeCents:0,packs:{garage:{id:1,version:3,price:1999}}};assert.equal(draw().canOpen,true);
 let resolve;g.run=(type,payload)=>{g.sent={type,payload};return new Promise(done=>{resolve=done;});};
 const opening=g.startPackPreview();assert.equal(draw().tearing,true);assert.equal(g.sent.type,'demo.drop.open');assert.equal(g.sent.payload.id,1);
 resolve({ok:false});await opening;assert.equal(draw().canOpen,true);assert.equal(g.view.usdg,gameBalance);
});
test('Bronze costs 0.99 USDG, renders its starter unlock and allows repeat paid checkout',()=>{
 const g=setup(), panel=()=>g.pPackPreview().b;
 panel().find(x=>x.label==='Pay 0.99 test USDG').click();
 assert.equal(g.state.confirm.title,'Confirm demo payment');g.state.confirm.onYes();
 assert.equal(g.sent.type,'demo.drop.buy');assert.equal(g.sent.payload.tier,'bronze');
 showOpenedPack(g,[0],3);
 const draw=panel().find(x=>x.k==='pack-draw');
 assert.equal(draw.price,'0.99 USDG');assert.equal(draw.slots.length,4);assert.equal(draw.slots[3].value,'Power: level 10');
 assert.ok(panel().some(x=>x.label==='Pay 0.99 test USDG'));
});
test('the tutorial links to the demo pack and the cap tears on the first short swipe before release',()=>{
 const g=setup();g.sfx=()=>{};g.view.help=true;g.d.setup={};g.open=(...args)=>{g.opened=args;};
 g.pHelp().b.find(x=>x.label==='Open your Bronze pack').click();
 assert.deepEqual(g.opened,['packPreview','help']);
 assert.equal(g.state.tab.packPreview,'bronze');
 let attempts=0,lastTear;g.startPackPreview=tear=>{attempts++;lastTear=tear;};
 const styles=new Map(),attrs=new Map();
 const seal={getBoundingClientRect:()=>({width:148}),style:{setProperty:(k,v)=>styles.set(k,v),removeProperty:k=>styles.delete(k)},setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k)};
 const point=(x,y=0)=>({pointerId:1,button:0,clientX:x,clientY:y,currentTarget:seal});
 g.packSealDown(point(5));g.packSealTrack(point(25),'up');assert.equal(attempts,0);
 g.packSealDown(point(5));g.packSealTrack(point(43,90),'move');g.packSealTrack(point(43,90),'up');assert.equal(attempts,0);
 g.packSealDown(point(5));g.packSealTrack(point(100),'cancel');assert.equal(attempts,0);
 g.packSealDown(point(105));g.packSealTrack(point(85),'move');
 assert.equal(attrs.get('data-pulling'),'true');
 assert.deepEqual([...styles.values()],['-16px','-7px','-6deg']);
 g.packSealTrack(point(74),'move');assert.equal(attempts,1);
 assert.deepEqual({...lastTear},{x:-24,y:-10,angle:-10,side:-1});
 assert.equal(styles.size,0);assert.equal(attrs.size,0);
 g.packSealTrack(point(105),'move');g.packSealTrack(point(105),'up');
 assert.equal(attempts,1);assert.equal(styles.size,0);assert.equal(attrs.size,0);
 g.packSealDown(point(10));g.packSealTrack(point(40),'up');assert.equal(attempts,2);
});
test('rack strength is above GPU pages; pagination retains real GPU indices and tools keep confirmations',()=>{
 const g=setup(),o=g.obj(21),p=g.pRack(o);assert.equal(p.b[0].k,'rack-dashboard');assert.equal(Number(p.b[0].hp),Math.round(DL.defenceStats(o,{lvl:g.d.ai.level,prog:g.d.ai.progress}).hp));
 assert.equal(p.b.find(x=>x.k==='rack-gpus').cards.length,2);g.state.tab.gpuPage21=2;const last=g.pRack(o).b.find(x=>x.k==='rack-gpus');assert.equal(last.cards.length,1);last.cards[0].stock.click();assert.deepEqual({...g.sent.payload},{rackId:21,index:4});
 g.richSelect('rackView21','rack');const tools=g.pRack(o).b.find(x=>x.k==='rack-tools');assert.equal(tools.items.length,3);g.ask=(...args)=>{g.confirmed=args;};tools.items[2].click();assert.equal(g.confirmed[0],'Sell this?');assert.equal(g.sent.type,'gpu.extract','sale still requires confirmation');
 g.richSelect('rackView21','rack');assert.equal(g.pRack(o).b.find(x=>x.k==='rack-care').items.length,2);g.richSelect('rackView21','install');assert.ok(g.pRack(o).b.some(x=>x.k==='rows'));
});
test('the Wafer button uses the largest affordable batch and confirms its quote',()=>{
 const g=setup(),rack=g.view.objs.find(o=>o.id===21);g.view.dc=5;rack.gpus=[];g.richSelect('rackView21','install');
 const quote=g.q;g.q=(type,payload)=>type==='gpu.install'?{available:payload.count===undefined||payload.count<=3,cost:payload.count?300:100}:quote(type,payload);
 const rows=g.pRack(rack).b.find(b=>b.k==='rows'&&b.items.some(row=>row.title.includes('Wafer')));
 const wafer=rows.items.find(row=>row.title.includes('Wafer'));
 assert.equal(wafer.btn2.label,'Install ×3');wafer.btn2.click();assert.equal(g.sent,undefined);
 assert.equal(g.state.confirm.text,'Wafer chips for 300 CC');g.state.confirm.onYes();
 assert.equal(g.sent.type,'gpu.install');assert.equal(g.sent.payload.count,3);assert.equal(g.sent.payload.rackId,rack.id);assert.equal(g.sent.payload.maxCost,300);
});
test('profile separates wallet balances, systems and complete account controls',()=>{
 const g=setup(),p=g.pProfile();assert.equal(p.b[0].k,'profile-card');const money=p.b.find(x=>x.k==='profile-wallet');assert.equal(money.cc,'17247');assert.equal(money.usd,'155.00');assert.equal(money.dlr,'1234');assert.equal(p.b.find(x=>x.k==='system-grid').items.length,4);
 assert.ok(!p.b.some(x=>x.k==='input'));g.view.consumables.trainingUntil=T+3600000;g.open=id=>{g.opened=id;};g.pProfile().b.find(x=>x.k==='system-grid').items.find(x=>x.icon==='ai').click();assert.equal(g.opened,'upgrades');assert.equal(g.state.tab.upgradesGroup,'boosts');assert.equal(g.state.tab.supplyGroup,'training');g.richSelect('profileView','account');const account=g.pProfile();assert.equal(account.b.filter(x=>x.k==='input').length,1);assert.ok(account.b.some(x=>x.k==='toggle'));
});
test('mining keeps authoritative cap/share, guest warnings, referral rules and explains point value',()=>{
 const g=setup(),p=g.pDollair();assert.equal(p.b[0].k,'mining-vault');assert.equal(p.b[0].rate,'+2');assert.equal(p.b.find(x=>x.k==='metric-ribbon').items[0].value,'2.00%');assert.ok(p.b.some(x=>x.k==='note'));
 g.snap.pool.walletRequired=true;assert.ok(g.pDollair().b.some(x=>x.k==='banner'));g.richSelect('dollairView','invites');assert.ok(JSON.stringify(g.pDollair()).includes('example.test'));g.richSelect('dollairView','rules');assert.ok(g.pDollair().b.some(x=>x.k==='rows'));
});
test('settings open the report panel; a report goes to /api/lab/report as text with its context',async()=>{
 const g=setup();g.standalone=()=>true;g.state={...(g.state||{}),drafts:{},tab:{}};g.open=id=>{g.opened=id;};
 const support=g.pSettings().b.find(x=>x.k==='rows'&&x.items.some(r=>r.title==='Report a problem'));assert.ok(support,'settings list the report entry');support.items[0].click();assert.equal(g.opened,'report');
 const p=g.pReport();assert.equal(p.h[2],'Report a problem');assert.ok(p.b.some(x=>x.k==='area'&&x.max===4000));assert.ok(p.b.some(x=>x.k==='text'&&x.max===120));
 const toasts=[];g.toast=(...a)=>toasts.push(a);g.closePanel=()=>{g.closed=true;};g.serverBuild='abc123';g.state.panel='report';
 g.reportContext=()=>({build:'abc123',screen:'390x844',panel:'report'});
 await g.reportSend();assert.equal(toasts.at(-1)[0],'Describe the problem','a few words at least');
 g.state.drafts={rkind:'payment',rtext:'  paid for gpu-10, nothing came  ',rcontact:'@pip'};let sent;g.api=async(path,body)=>{sent={path,body};return{ok:true,value:{id:1}};};
 await g.reportSend();assert.equal(sent.path,'report');assert.deepEqual({...sent.body,context:{...sent.body.context}},{kind:'payment',text:'paid for gpu-10, nothing came',contact:'@pip',context:{build:'abc123',screen:'390x844',panel:'report'}});
 assert.ok(g.closed);assert.equal(toasts.at(-1)[0],'Report sent');assert.equal(g.state.reportBusy,false);
});

test('camp explains bot availability and shows a player-only empty state from Silver',()=>{
 const g=setup();g.d.ai.level=DL.RULES.arenaUnlock;g.armyBoard=()=>({k:'army'});
 g.raidsData={targets:[],revenge:[],defense:[],room:0,lost:0,botsLeft:0};
 for(const cups of [399,400,1000]){
  g.view.pvp.cups=cups;const text=JSON.stringify(g.pCamp());
  assert.ok(text.includes('Bot farms are available only in Rusty league.'));
  assert.equal(text.includes('then brings a bot farm.'),cups<400);
  assert.equal(text.includes('No eligible player bases found.'),cups>=400);
 }
});
