import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
import * as D from '../../src/dollair-lab/domain.js';import {legacyState} from '../dollair-lab/legacy-fixture.mjs';
const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8'),source=html.slice(html.indexOf('class Component extends DCLogic'),html.lastIndexOf('</script>')),zooms=html.match(/const ZOOMS = \[[^\]]+\];/)[0],T=Date.parse('2026-10-23T12:00:00Z'),str=n=>String(n);
function setup(){
 class Logic{setState(p){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};}}
 const C=vm.runInNewContext(zooms+'\n'+source+'\nComponent',{DCLogic:Logic,React:{createRef:()=>({current:null})},localStorage:{getItem:()=>null},window:{location:{search:''},matchMedia:()=>({matches:false})},W0:1440,H0:900,MOVE_KEYS:{},cc:str,usd:n=>Number(n).toFixed(2),fmt:str,num1:str,mmss:n=>String(Math.ceil(n)),halt:fn=>fn});
 const g=new C(),s=legacyState(T);s.cc=17247;s.usdg=155;s.tp=D.catalogue.ai[4].tp;s.q=9;s.army.camp={scrap:3,radio:0,loader:0,drone:0,solder:0,hacker:0,sapper:0,printer:0,pilot:0};g.view=s;g.DL=D;g.d=D.describe(s);g.now=()=>T;g.tr=a=>a;g.nm=str;g.demoShop=()=>true;g.robotImg=(k,t)=>k+'-'+t;g.why=q=>q.reason;g.err=str;g.B=(label,icon,kind,click)=>({label,icon,kind,click:click||(()=>{}),bg:'#fff',fg:'#000',bd:'#000',sh:'#000'});g.q=(type,payload)=>D.quote(s,type,payload);g.run=(type,payload)=>g.sent={type,payload};return g;
}
test('factory only upgrades; choosing any fighter cannot order production',()=>{
 const g=setup();for(const id of ['scrap','radio','loader','emp']){g.factoryChoose(id);const b=g.pFactory().b[0];assert.equal(b.train,null);assert.equal(b.jobs,undefined);assert.equal(b.auto,undefined);assert.equal(b.queueOpen,false);b.upgrade.buy.click();assert.ok(['robot.upgrade','shop.unlock'].includes(g.sent.type));}
});
test('factory next-colour purchase keeps the real unlock SKU; AI limit and missing CC remain authoritative',()=>{
 const g=setup();g.view.army.lv.scrap=3;let b=g.pFactory().b[0];b.upgrade.buy.click();assert.equal(g.sent.type,'shop.unlock');assert.equal(g.sent.payload.id,'robot-scrap-silver');
 g.view.army.lv.scrap=D.robotCap(g.view);g.view.army.tier.scrap=2;g.fail=code=>g.error=code;b=g.pFactory().b[0];b.upgrade.buy.click();assert.equal(g.error,'ROBOT_AI_LOCKED');
 g.view.army.lv.scrap=1;g.view.cc=0;b=g.pFactory().b[0];assert.equal(b.upgrade.buy.kind,'locked');
});
test('camp order pages preserve cancellation index, real timer and instant-army behavior',()=>{
 const g=setup();g.view.army.q=['scrap','radio','scrap','drone','scrap','loader','scrap','radio'];g.view.army.at=T;g.view.army.rush=1;g.state.tab.factoryView='queue';let b=g.campOrders(D.armyStatus(g.view,T));assert.equal(b.jobs.length,4);assert.equal(b.page,'1 / 2');b.next();b=g.campOrders(D.armyStatus(g.view,T));assert.equal(b.page,'2 / 2');b.jobs[0].cancel();assert.equal(g.sent.type,'army.cancel');assert.equal(g.sent.payload.index,4);b.rush.click();assert.equal(g.sent.type,'army.rush');
 g.view.army.q=[];b=g.campOrders(D.armyStatus(g.view,T));assert.equal(b.page,'1 / 1');assert.equal(b.rush,null);assert.ok(b.emptyQueue);
});
test('factory unlock follows the real AI requirement and camp navigation is retained',()=>{
 const g=setup();g.open=id=>g.opened=id;g.pFactory().b[0].toCamp();assert.equal(g.opened,'camp');g.d.ai.level=0;const p=g.pFactory();assert.ok(!p.b.some(x=>x.k==='factory-board'));
});
test('locked fighters remain locked on the upgrade factory',()=>{
 const g=setup();g.factoryChoose('printer');const b=g.pFactory().b[0];assert.equal(b.train,null);assert.equal(b.upgrade.buy.kind,'locked');
});

test('deck shows unavailable stock, instantly replaces ready types and auto-prints the saved composition',async()=>{
 const g=setup();g.view.army.auto=false;g.view.army.q=[];g.view.army.camp.scrap=6;
 g.run=async(type,payload)=>{g.sent={type,payload};g.view=D.execute(g.view,{type,payload:JSON.parse(JSON.stringify(payload))},{now:T,active:true}).state;return{ok:true};};
 const board=()=>g.armyBoard(D.armyStatus(g.view,T)),card=k=>board().cards.find(u=>u.id===k);
 assert.equal(board().cards.length,9);assert.equal(card('loader').count,0);assert.equal(card('loader').noPlus,false);
 card('scrap').replace();assert.equal(board().replacing,true);assert.equal(card('loader').noPick,false);await card('loader').pick();
 assert.equal(g.sent.type,'army.deck');assert.equal(card('scrap').count,1);assert.equal(card('loader').count,1);assert.equal(g.view.army.camp.loader,1);assert.equal(board().replacing,false);assert.equal(g.view.army.auto,true);
 await card('loader').plus();assert.equal(card('loader').count,2);assert.equal(g.view.army.camp.loader,1);assert.ok(g.view.army.q.includes('loader'));
 assert.equal(card('printer').noPlus,true);const before=JSON.stringify(g.view);await card('printer').plus();assert.equal(JSON.stringify(g.view),before);
 await board().clear();assert.equal(board().attackDisabled,true);assert.ok(board().note.includes('at least one'));assert.equal(g.view.army.q.length,0);
 await board().all();assert.deepEqual(g.view.army.deck,D.defaultArmy(g.view));assert.equal(g.view.army.auto,true);
 // A second tap while the first write is pending cannot overwrite that selection.
 let finish;g.run=()=>new Promise(resolve=>finish=resolve);const pending=card('scrap').minus();assert.equal(board().busy,true);assert.equal(card('scrap').noMinus,true);await card('scrap').minus();finish({ok:false});await pending;assert.equal(board().busy,false);
});

test('camp exposes two independent support selectors and sends both choices to the server',()=>{
 const g=setup(),b=g.armyBoard(D.armyStatus(g.view,T));assert.equal(b.spells.length,2);
 b.spells[0].change({target:{value:'fpv'}});assert.equal(g.sent.type,'army.spells');assert.deepEqual(Array.from(g.sent.payload.slots),['fpv','fpv']);
 b.spells[1].change({target:{value:'emp'}});assert.deepEqual(Array.from(g.sent.payload.slots),['emp','emp']);
 g.factoryChoose('pilot');const pilot=g.pFactory().b[0];assert.equal(pilot.unit.name,'Drone operator');assert.ok(pilot.unit.role.includes('15 s'));assert.ok(!pilot.unit.stats.some(x=>String(x.v).includes('NaN')));
});

test('camp bulk order saves a deck and automatically queues missing fighters',async()=>{
 const g=setup();g.view.army.q=[];g.view.army.camp.scrap=0;
 g.run=async(type,payload)=>{g.sent={type,payload};g.view=D.execute(g.view,{type,payload:JSON.parse(JSON.stringify(payload))},{now:T,active:true}).state;return{ok:true};};
 const card=g.armyBoard(D.armyStatus(g.view,T)).cards.find(c=>c.id==='loader');await card.order();
 assert.equal(g.sent.type,'army.deck');assert.ok(g.view.army.deck.loader>1);assert.ok(g.view.army.q.includes('loader'));assert.equal(g.view.army.auto,true);
});
