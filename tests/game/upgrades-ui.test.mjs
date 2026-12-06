import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import * as DL from '../../src/dollair-lab/domain.js';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
import {legacyState as createState} from '../dollair-lab/legacy-fixture.mjs';
const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('class Component extends DCLogic'),html.lastIndexOf('</script>'));
const zooms=html.match(/const ZOOMS = \[[^\]]+\];/)[0];
function setup(s=createState(0)){
 class Logic{setState(p,done){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};done?.();}}
 const Component=vm.runInNewContext(zooms+'\n'+source+'\nComponent',{DCLogic:Logic,React:{createRef:()=>({current:null})},localStorage:{getItem:()=>null},window:{location:{search:''},matchMedia:()=>({matches:false})},W0:1440,H0:900,MOVE_KEYS:{},cc:n=>String(n),usd:n=>Number(n).toFixed(2),halt:fn=>fn});
 const g=new Component();g.DL={...DL,catalogue:C};g.tr=(a,b)=>a;g.nm=n=>n;g.view=s;g.d=DL.describe(s);g.upgradeArt=k=>'native-'+k;g.upgradePlaceArt=k=>'plots-'+k;g.qb=(type,payload,label)=>({type,payload,label});g.demoNote=()=>({k:'note'});g.purchasesBtn=()=>[];
 return g;
}
test('equipment overview groups the four machines and shows authoritative limits',()=>{
 const g=setup(),cards=g.upgradeEquipment();assert.deepEqual(Array.from(cards,c=>c.id),['gpu','rack','power','cool']);assert.equal(new Set(cards.map(c=>c.img)).size,4);
 assert.equal(cards[0].facts[0].value,'Lv 9');assert.equal(cards[0].facts[1].value,'Lv '+C.dc[g.view.dc].cap);
 for(const c of cards.slice(1)){const l=g.d.progress.limit[c.id];assert.equal(c.facts[1].value,l.n+' / '+l.max);}
 const main=g.pUpgrades();assert.equal(main.b[1].k,'upgrade-cards');assert.equal(main.b[1].items.length,4);
});
test('each machine keeps its real next level, slot and capacity SKUs together in order',()=>{
 const g=setup();for(const kind of ['gpu','rack','power','cool']){
  const actions=g.upgradeActions(kind),ids=Array.from(actions,a=>a.btn?.payload.id);
  assert.deepEqual(ids,[kind+'-10',...(kind==='gpu'?[]:['slot-'+kind]),...(['power','cool'].includes(kind)?['boost-'+kind+'-1']:[])]);
  assert.equal(actions[0].before,'Lv 9');assert.equal(actions[0].after,'Lv 19');
  for(const a of actions){assert.equal(a.btn.type,'shop.unlock');assert.ok(DL.purchasable(g.view,a.btn.type,a.btn.payload.id).ok);}
 }
});
test('level passes advance sequentially; slot totals include pack places and stop at the real maximum',()=>{
 const g=setup();for(const kind of Object.keys(C.progress.kinds)){
  for(let step=0;step<C.progress.kinds[kind];step++){
   g.view.lv[kind]=step;g.d=DL.describe(g.view);const a=g.upgradeActions(kind)[0];assert.equal(a.btn.payload.id,kind+'-'+C.progress.steps[step]);
   assert.equal(a.after,step+1===C.progress.kinds[kind]?'No paid cap':'Lv '+(C.progress.steps[step+1]-1));
  }
  g.view.lv[kind]=C.progress.kinds[kind];g.d=DL.describe(g.view);assert.equal(g.upgradeActions(kind)[0].btn,null);
 }
 g.view.packs.garage=true;g.d=DL.describe(g.view);let a=g.upgradeActions('rack')[1];assert.equal(Number(a.after)-Number(a.before),1);assert.equal(Number(a.before),DL.buildLimit(g.view,'rack'));
 g.view.slots.rack=C.progress.slotMax*C.progress.slot.rack;g.d=DL.describe(g.view);a=g.upgradeActions('rack')[1];assert.equal(a.btn,null);assert.equal(a.before,a.after);
});
test('capacity cards show cumulative bonuses rather than adding the full advertised bonus again',()=>{
 const g=setup();for(const kind of ['power','cool'])for(let step=0;step<=3;step++){
  g.view.boost[kind]=step;g.d=DL.describe(g.view);const a=g.upgradeActions(kind).at(-1);assert.equal(a.before,'+'+step*10+'%');assert.equal(a.after,'+'+Math.min(step+1,3)*10+'%');
  if(step<3)assert.equal(a.btn.payload.id,'boost-'+kind+'-'+(step+1));else assert.equal(a.btn,null);
 }
});
test('lab cards hold three store items and booster cards two; Beep keeps its own hire screen, ownership and the real active-shift kit payout',()=>{
 const g=setup(),lab=g.upgradeServices('lab'),boost=g.upgradeServices('boosts');assert.deepEqual(Array.from(lab,c=>c.id),['auto','ic','frost']);assert.deepEqual(Array.from(boost,c=>c.id),['accel','kit']);
 assert.equal(boost[1].value,String(12*Math.max(DL.metrics(g.view,{shift:true}).net,1))+' CC');assert.equal(boost[0].value,'×1.5');
 g.view.autoShift=true;g.view.ic=true;g.view.frost=true;g.view.bot={on:true};assert.ok(g.upgradeServices('lab').every(c=>c.btn===null&&c.owned));
 g.rm=true;assert.ok(g.upgradeServices('boosts').every(c=>c.motion==='still'));
 assert.equal(g.pUnlock().b[1].k,'upgrade-cards');
 g.view.bot=null;assert.ok(g.pBot().b.some(b=>b.k==='btn'&&b.type==='shop.upgrade'&&b.payload.id==='bot'));
});

test('level passes and construction places are distinct rewards while retaining their actual SKUs',()=>{
 const g=setup(),rack=g.upgradeActions('rack'),power=g.upgradeActions('power');
 assert.equal(rack[0].rewardType,'levels');assert.equal(rack[0].heroValue,'10–19');assert.equal(rack[1].rewardType,'space');assert.equal(rack[1].heroValue,'+1');assert.notEqual(rack[0].art,rack[1].art);
 assert.equal(power[2].rewardType,'boost');assert.equal(power[2].heroValue,'+10%');assert.equal(power[2].btn.payload.id,'boost-power-1');assert.equal(new Set(power.map(a=>a.rewardType)).size,3);
});

test('M9 supplies select authoritative duration SKUs and keep server-derived timers and credits',()=>{
 const g=setup();g.now=()=>g.view.lastAt;let offer=g.consumableOffer();assert.equal(offer.id,'train-1h');assert.equal(offer.choices.length,4);assert.equal(offer.buy.payload.id,'train-1h');assert.equal(offer.tabs.length,5);
 g.supplySelect('training',24);offer=g.consumableOffer();assert.equal(offer.buy.payload.id,'train-24h');assert.equal(offer.choices.find(x=>x.selected==='true').price,'14.99 USDG');
 g.supplySelect('shield',12);assert.equal(g.consumableOffer().buy.payload.id,'shield-12h');
 g.view.army.rush=2;g.supplySelect('rush');offer=g.consumableOffer();assert.equal(offer.buy.payload.id,'army-rush');assert.match(offer.status,/instant armies in the warehouse: 2/);assert.equal(offer.choices.length,0);
 g.supplySelect('repair');offer=g.consumableOffer();assert.equal(offer.buy.payload.id,'repair-all');assert.equal(offer.choices.length,0);
 g.rm=true;assert.equal(g.consumableOffer().motion,'still');
});

test('season Premium items show their name and what they give, and a claim toasts what was granted',()=>{
 const g=setup();g.now=()=>1000;g.state.tab={daily:'pass',passPage:0};g.d.daily={};
 g.d.season={id:'s1',number:1,startAt:0,endAt:86400000,xp:100,level:1,premium:false,rewards:[{level:1,earned:true,freeClaimed:true,paidClaimed:false,free:{kind:'cc',amount:100},paid:{kind:'item',id:'racks-3',cc:500}}]};
 g.seg=()=>({k:'seg'});g.meter=()=>({k:'meter'});g.banner=()=>({k:'banner'});g.note=()=>({k:'note'});g.head=()=>({k:'head'});g.B=label=>({label});g.btn=x=>({k:'btn',...x});g.qb=()=>({});
 const paid=g.pDaily().b.find(b=>b.k==='season-rewards').items[1];assert.equal(paid.n,'Every rack +3 levels');assert.equal(paid.icon,'chip');assert.match(paid.d,/within its level cap/);assert.equal(paid.btn.label,'Locked');
 let toast;g.toast=(...a)=>{toast=a;};g.feel=()=>{};g.pop=()=>{};
 g.success('season.claim',{},{count:2,cc:100,hours:0,items:[{level:1,id:'racks-3',g:{up:{rack:3}}},{level:2,id:'spins-3',g:{spins:3}}]},{});
 assert.equal(toast[0],'Season rewards claimed: 2');assert.equal(toast[1],'+3 rack levels · in the warehouse · +3 wheel spins · +100 CC');
});
test('season rewards use their own renderer with the earned value and claim state, never pack-only images',()=>{
 const g=setup();g.now=()=>1000;g.state.tab={daily:'pass',passPage:0};g.d.daily={};
 g.d.season={id:'s1',number:1,startAt:0,endAt:86400000,xp:100,level:1,premium:true,rewards:[{level:1,earned:true,freeClaimed:false,paidClaimed:true,free:{kind:'cc',amount:1250},paid:{kind:'boost',hours:6}}]};
 g.seg=()=>({k:'seg'});g.meter=()=>({k:'meter'});g.banner=()=>({k:'banner'});g.note=()=>({k:'note'});g.head=()=>({k:'head'});g.B=label=>({label});g.btn=x=>({k:'btn',...x});
 const reward=g.pDaily().b.find(b=>b.k==='season-rewards');assert.ok(reward);assert.equal(reward.items.length,2);assert.equal(reward.items[0].n,'+1250 CC');assert.equal(reward.items[0].btn.label,'Claim');assert.equal(reward.items[1].btn.label,'Claimed');
 const template=html.slice(html.indexOf(`b.k === 'season-rewards'`),html.indexOf(`b.k === 'upgrade-nav'`));assert.ok(template.includes('{{ reward.n }}'));assert.ok(template.includes('{{ reward.d }}'));assert.ok(template.includes('{{ reward.btn.label }}'));assert.ok(!template.includes('p.gpu')&&!template.includes('data-pack-art'));
});

test('M10 Beep separates purchase, timed care and grandfathered lifetime without leaking renewal prices before purchase',()=>{
 const g=setup();g.now=()=>g.view.lastAt;let p=g.pBot();let text=JSON.stringify(p);
 assert.ok(p.b.some(x=>x.k==='bot-included'));assert.ok(!text.includes('2.99')&&!text.includes('9.99'));assert.ok(!p.b.some(x=>x.k==='bot-care'));
 g.view=DL.execute(g.view,{type:'shop.upgrade',payload:{id:'bot'}},{now:g.view.lastAt}).state;
 let c=g.pBot().b.find(x=>x.k==='bot-care');assert.equal(c.state,'active');assert.equal(c.choices.length,2);assert.deepEqual(Array.from(c.choices,x=>x.price),['2.99 USDG','9.99 USDG']);assert.equal(c.buy.payload.id,'bot-care-7d');
 g.state.tab.botCare='bot-care-21d';c=g.pBot().b.find(x=>x.k==='bot-care');assert.equal(c.buy.payload.id,'bot-care-21d');
 g.view.bot.care.until=0;c=g.pBot().b.find(x=>x.k==='bot-care');assert.equal(c.state,'expired');assert.ok(!g.pBot().b.some(x=>x.k==='toggle'));
 delete g.view.bot.care;c=g.pBot().b.find(x=>x.k==='bot-care');assert.equal(c.state,'lifetime');assert.equal(c.buy,null);assert.equal(c.choices.length,0);
});
test('the warehouse lists kept boosts and free levels with a Use button, GPUs, and what is owned for good',()=>{
 let s=DL.advance(createState(0),{now:1000}).state;s.store={'train-1h':2,'shield-6h':1,'accel-24':1,'up-rack-3':1};s.army.rush=1;s.wheel.credits=4;s.skins=['case'];s.ic=true;
 const g=setup(s);g.now=()=>1000;g.B=(label,icon,kind,click)=>({label,click});const runs=[];g.run=(type,payload)=>runs.push([type,payload]);g.open=id=>runs.push(['open',id]);
 const p=g.pWarehouse(),heads=Array.from(p.b.filter(x=>x.k==='head'),x=>x.t),rows=Array.from(p.b.filter(x=>x.k==='rows'));
 assert.deepEqual(heads,['Boosts & supplies','Free levels','Owned for good'],'no GPU section without GPUs');assert.equal(p.h[3],g.storeCount()+' items kept');
 assert.deepEqual(Array.from(rows[0].items,x=>[x.title,x.tag]),[['Training ×1.5 · 1 h','×2'],['Raid shield · 6 h','×1'],['Training accelerator · 24 game h','×1'],['Instant army','×1']]);
 rows[0].items[0].btn.click();rows[1].items[0].btn.click();assert.deepEqual(JSON.parse(JSON.stringify(runs.slice(0,2))),[['store.use',{item:'train-1h'}],['store.use',{item:'up-rack-3'}]]);
 assert.equal(rows[1].items[0].title,'+3 levels for every rack');
 const owned=rows[2].items.map(x=>x.title);assert.ok(owned.includes('Wheel spins')&&owned.includes('Graphite')&&owned.includes('Interconnect fabric'),owned.join());
 const empty=setup(DL.advance(createState(0),{now:1000}).state);empty.now=()=>1000;empty.B=g.B;empty.view.inv=[];empty.view.army.rush=0;assert.equal(empty.pWarehouse().b[0].t,'The warehouse is empty');
});

test('shield quantity selects one full-price bundle purchase, and warehouse Use all activates that quantity at once',()=>{
 const g=setup();g.now=()=>g.view.lastAt;g.supplySelect('shield',24);g.supplyQuantity(30);
 let offer=g.consumableOffer();assert.equal(offer.buy.payload.id,'shield-24h-x30');assert.equal(offer.quantity.count,30);assert.match(offer.quantity.total,/24 real h × 30 = 30 days/);assert.equal(offer.quantity.atMax,true);
 assert.equal(DL.purchasable(g.view,offer.buy.type,offer.buy.payload.id).cents,14970);
 offer.quantity.less();assert.equal(g.consumableOffer().buy.payload.id,'shield-24h-x29');
 g.supplyQuantity(0);offer=g.consumableOffer();assert.equal(offer.quantity.count,1);assert.equal(offer.buy.payload.id,'shield-24h');
 offer.quantity.change({target:{value:'14'}});assert.equal(g.consumableOffer().buy.payload.id,'shield-24h-x14');g.supplyQuantity(1);offer=g.consumableOffer();offer.quantity.more();assert.equal(g.consumableOffer().buy.payload.id,'shield-24h-x2');offer.quantity.month();assert.equal(g.consumableOffer().buy.payload.id,'shield-24h-x30');
 g.supplySelect('shield',6);assert.equal(g.consumableOffer().buy.payload.id,'shield-6h-x30');g.supplySelect('training',1);assert.equal(g.consumableOffer().quantity,null);assert.equal(g.consumableOffer().buy.payload.id,'train-1h');
 g.B=(label,icon,kind,click)=>({label,click});g.view.store={'shield-24h':30};g.d=DL.describe(g.view);g.supplySelect('shield',24);let opened;g.open=id=>{opened=id;};g.consumableOffer().warehouse.click();assert.equal(opened,'warehouse');g.B=(label,icon,kind,click)=>({label,click});let sent;g.run=(type,payload)=>{sent={type,payload};};
 const row=g.pWarehouse().b.find(x=>x.k==='rows').items[0];assert.equal(row.tag,'×30');assert.equal(row.btn2.label,'Use all ×30');assert.equal(row.btn2.h,50);row.btn2.click();assert.equal(sent.type,'store.use');assert.deepEqual(JSON.parse(JSON.stringify(sent.payload)),{item:'shield-24h',count:30});
 g.view.consumables.shieldUntil=g.now()+30*86400000;assert.match(g.effectNow({type:'shop.upgrade',itemId:'shield-24h'}),/30 d 0 h 0 min/);
});
