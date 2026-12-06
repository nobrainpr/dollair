import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import{readFile}from'node:fs/promises';
const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('class Component extends DCLogic'),html.lastIndexOf('</script>')),zooms=html.match(/const ZOOMS = \[[^\]]+\];/)[0];
function setup(){
 const timers=[],toasts=[],opens=[],network={fetch:async()=>({json:async()=>({ok:true,value:{orders:[],history:[]}})})};
 class Logic{setState(p,done){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};done?.();}}
 const Component=vm.runInNewContext(zooms+'\n'+source+'\nComponent',{DCLogic:Logic,React:{createRef:()=>({current:null})},localStorage:{getItem:()=>null},window:{location:{search:''},matchMedia:()=>({matches:false})},W0:1440,H0:900,MOVE_KEYS:{},fetch:(...args)=>network.fetch(...args),sleep:()=>new Promise(resolve=>timers.push(resolve)),usd:n=>String(n),ERR:{}});
 const g=new Component();g.snap={account:{id:'account-a',wallet:'0x-a'}};g.tr=(en,_alt)=>en;g.pay={explorer:'https://example.test'};g.refreshBalance=()=>{};g.toast=(...args)=>toasts.push(args);g.open=(...args)=>opens.push(args);g.feel=()=>{};g.sfx=()=>{};
 return{g,timers,toasts,opens,network};
}
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};

test('close hides only the payment notice, retains checkout protection and suppresses subsequent status updates',()=>{
 const{g}=setup();g.checkoutBusy=true;g.payStep('Waiting for the network','Transaction sent','https://example.test/tx/1');let stopped=0;g.api=()=>assert.fail('Closing must not call the payment API');
 g.dismissPayStatus({stopPropagation(){stopped++;}});assert.equal(stopped,1);assert.equal(g.state.pay,null);assert.equal(g.checkoutBusy,true);assert.equal(g.paymentBusy(),true);
 g.payStep('Waiting for the network','1 / 2');assert.equal(g.state.pay,null);
});

test('closing a sent-order wait releases checkout without cancelling, granting or resending it',async()=>{
 const{g,timers}=setup();let confirms=0,orders=0;g.getWalletProvider=async()=>({});g.api=async route=>{if(route==='pay/order'){orders++;return{ok:true,value:{order:{id:'sent',txHash:'0x1'}}};}assert.equal(route,'pay/confirm');confirms++;return{ok:true,value:{result:{status:'pending'}}};};
 g.paid=()=>assert.fail('Pending order cannot grant an item');const purchase=g.payFor('shop.upgrade','accel');await flush();assert.equal(g.paymentBusy(),true);assert.ok(g.state.pay);
 g.dismissPayStatus();await purchase;assert.equal(g.paymentBusy(),false);assert.equal(g.watchingOrder,null);assert.equal(g.checkoutBusy,false);assert.equal(g.state.pay,null);assert.equal(orders,1);assert.equal(confirms,1);
 timers.shift()();await flush();assert.equal(confirms,1,'detached polling stops; scheduled reconciliation owns the next check');
 // A retry receives the same server order/transaction, never enters the wallet send branch.
 const again=g.payFor('shop.upgrade','accel');await flush();assert.equal(orders,2);assert.equal(confirms,2);g.dismissPayStatus();await again;assert.equal(g.paymentBusy(),false);
});

test('late RPC completion after dismissal cannot clear or reopen another checkout notice',async()=>{
 const{g}=setup();let finish;g.api=()=>new Promise(resolve=>finish=resolve);g.paid=()=>assert.fail('Detached foreground callback must not notify');
 const watch=g.watchOrder({id:'old',txHash:'0x1'});await flush();g.dismissPayStatus();await watch;assert.equal(g.watchingOrder,null);
 g.checkoutBusy=true;g.state.pay={title:'New wallet request'};finish({ok:true,value:{result:{status:'granted'}}});await flush();assert.equal(g.state.pay.title,'New wallet request');assert.equal(g.checkoutBusy,true);
});

test('automatic recovery checks pending and confirming orders without locking any buy button or opening a notice',async()=>{
 const{g,network}=setup();let checks=0;network.fetch=async()=>({json:async()=>({ok:true,value:{history:[],orders:[{id:'old',status:'pending',txHash:'0x1'},{id:'unattached',status:'pending',txHash:null}]}})});
 g.api=async()=>({ok:true,value:{result:++checks===1?{status:'pending'}:{status:'confirming',txHash:'0x2'}}});g.watchOrder=()=>assert.fail('Recovery must remain passive');
 await g.resumeOrders();assert.equal(checks,2);assert.ok(!g.state.pay);assert.equal(g.paymentBusy(),false);assert.equal(g.purchasesPending[1].txHash,'0x2');assert.equal(g.resumingOrders,false);
});

test('recovery delivers a confirmed order as a background result',async()=>{
 const{g,network}=setup();network.fetch=async()=>({json:async()=>({ok:true,value:{orders:[{id:'paid',status:'pending',txHash:'0x1'}],history:[]}})});g.api=async()=>({ok:true,value:{result:{status:'granted'}}});let delivered=0;
 g.paid=(order,background)=>{delivered++;assert.equal(order.id,'paid');assert.equal(background,true);};await g.resumeOrders();assert.equal(delivered,1);assert.equal(g.paymentBusy(),false);
});

test('foreground timeout leaves the order unresolved and checkout free for background recovery',async()=>{
 const{g,timers}=setup();let confirms=0;g.api=async()=>{confirms++;return{ok:true,value:{result:{status:'pending'}}};};g.payFail=()=>assert.fail('Timeout is not a failed transaction');
 const watch=g.watchOrder({id:'slow',txHash:'0x1'});await flush();for(let i=0;i<20;i++){assert.equal(timers.length,1);timers.shift()();await flush();}await watch;
 assert.equal(confirms,20);assert.equal(g.watchingOrder,null);assert.equal(g.state.pay,null);assert.equal(g.paymentBusy(),false);
});

test('temporary confirmation errors keep the foreground check alive until a server result',async()=>{
 const{g,timers}=setup();let calls=0,delivered=0;g.api=async()=>{calls++;if(calls===2)throw Error('network unavailable');return{ok:true,value:{result:{status:calls===3?'granted':'confirming',confirmations:1,needed:2}}};};g.paid=()=>{delivered++;g.setState({pay:null});};
 const watch=g.watchOrder({id:'order-a',txHash:'0x1'});await flush();timers.shift()();await flush();assert.equal(g.paymentBusy(),true);timers.shift()();await watch;
 assert.equal(calls,3);assert.equal(delivered,1);assert.equal(g.watchingOrder,null);assert.equal(g.paymentBusy(),false);
});

test('a new explicit checkout resets dismissal and still reuses a previously sent transaction',async()=>{
 const{g}=setup();g.payDismissed=true;let watches=0;g.getWalletProvider=async()=>({});g.api=async route=>{assert.equal(route,'pay/order');return{ok:true,value:{order:{id:'existing',txHash:'0x-existing'}}};};
 g.watchOrder=async order=>{watches++;assert.equal(order.txHash,'0x-existing');assert.equal(g.payDismissed,false);assert.equal(g.checkoutBusy,true);};
 await g.payFor('shop.upgrade','accel');assert.equal(watches,1);assert.equal(g.checkoutBusy,false);
});

test('completion after dismissal refreshes purchase history and notifies, without opening a new window',async()=>{
 for(const hidden of[false,true]){const{g,opens,toasts}=setup();let loaded=0;g.payDismissed=hidden;g.shopRows=()=>[];g.loadPurchases=async()=>{loaded++;};g.paid({id:'a',type:'shop.upgrade',itemId:'accel',amount:'990000'});await flush();assert.equal(g.lastPaid,'a');assert.equal(loaded,1);assert.equal(toasts.length,1);assert.equal(opens.length,hidden?0:1);}
});

test('Escape closes the notice while higher priority repair/confirmation dialogs keep their existing controls',()=>{
 const{g}=setup();g.closePanel=()=>assert.fail('Escape closed the unrelated panel');g.state.pay={title:'Waiting'};g.key({key:'Escape',code:'Escape',target:{tagName:'BUTTON'},stopPropagation(){}},true);assert.equal(g.state.pay,null);
 g.payDismissed=false;g.state.pay={title:'Waiting'};g.state.confirm={title:'Other confirmation'};g.key({key:'Escape',code:'Escape',target:{tagName:'BUTTON'}},true);assert.equal(g.state.confirm,null);assert.ok(g.state.pay);
});

test('terminal confirmation error releases the watcher but never retries payment from the wallet',async()=>{
 const{g}=setup();let error;g.api=async()=>({ok:false,error:{code:'TX_FAILED',retryable:false}});g.payFail=e=>{error=e.code;g.setState({pay:null});};g.getWalletProvider=()=>assert.fail('Must not retry a failed transaction');
 await g.watchOrder({id:'bad',txHash:'0x1'});assert.equal(error,'TX_FAILED');assert.equal(g.paymentBusy(),false);
});

test('payment notice exposes a labelled compact close control and wraps within the game safe width',()=>{
 const notice=html.slice(html.indexOf('<!-- ON-CHAIN PAYMENT STATUS'),html.indexOf('<!-- TOASTS -->'));
 assert.match(notice,/data-payment-status/);assert.match(notice,/onClick="{{ payDismiss }}" aria-label="{{ payDismissLabel }}"/);assert.match(notice,/width:24px;height:24px/);assert.match(notice,/max-width:min\({{ toastMax }}px,calc\(100% - 24px\)\)/);assert.match(notice,/box-sizing:border-box/);assert.match(notice,/role="status" aria-live="polite"/);
});


test('a background delivery never closes an active wallet notice or opens purchase history',async()=>{
 const{g,opens}=setup();g.shopRows=()=>[];g.loadPurchases=async()=>{};g.state.pay={title:'A different wallet request'};g.paid({id:'late',type:'shop.upgrade',itemId:'accel',amount:'990000'},true);await flush();assert.equal(g.state.pay.title,'A different wallet request');assert.equal(opens.length,0);assert.equal(g.lastPaid,'late');
});


test('the first failed confirmation is terminal even if a later server query would say pending',async()=>{
 const{g}=setup();let failure;g.api=()=>assert.fail('Do not lose a definitive first result by querying again');g.payFail=e=>{failure=e.code;g.setState({pay:null});};await g.watchOrder({id:'reverted',txHash:'0x1'},{ok:true,value:{result:{status:'failed'}}});assert.equal(failure,'TX_FAILED');assert.equal(g.paymentBusy(),false);
});

test('the first granted confirmation is delivered once without a second confirmation request',async()=>{
 const{g}=setup();let delivered=0;g.api=()=>assert.fail('Already granted');g.paid=()=>{delivered++;g.setState({pay:null});};await g.watchOrder({id:'fast',txHash:'0x1'},{ok:true,value:{result:{status:'granted'}}});assert.equal(delivered,1);assert.equal(g.paymentBusy(),false);
});


test('closing while the wallet request is active keeps protection, then wallet rejection releases it',async()=>{
 const{g,toasts}=setup();let rejectRequest;g.getWalletProvider=async()=>({request:({method})=>{assert.equal(method,'eth_requestAccounts');return new Promise((resolve,reject)=>rejectRequest=reject);}});g.api=async route=>{assert.equal(route,'pay/order');return{ok:true,value:{order:{id:'unsigned',txHash:null,amount:'990000'}}};};
 const checkout=g.payFor('shop.upgrade','accel');await flush();g.dismissPayStatus();assert.equal(g.paymentBusy(),true);rejectRequest({code:4001});await checkout;assert.equal(g.paymentBusy(),false);assert.equal(g.state.pay,null);assert.equal(toasts[0][0],'Cancelled in the wallet');
});


test('a notice closed before broadcast does not create a hidden blocking confirmation watcher',async()=>{
 const{g,timers}=setup();g.payDismissed=true;g.api=()=>assert.fail('Use the first confirmation');await g.watchOrder({id:'sent-after-close',txHash:'0x1'},{ok:true,value:{result:{status:'pending'}}});assert.equal(g.paymentBusy(),false);assert.equal(g.watchingOrder,null);assert.equal(timers.length,0);assert.ok(!g.state.pay);
});

const KIND_SRC=html.match(/const KIND = \{[\s\S]*?\n\};/)[0];
function kinded(){
 class Logic{setState(p){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};}}
 const Component=vm.runInNewContext(KIND_SRC+'\n'+zooms+'\n'+source+'\nComponent',{DCLogic:Logic,React:{createRef:()=>({current:null})},localStorage:{getItem:()=>null},window:{location:{search:''},matchMedia:()=>({matches:false})},W0:1440,H0:900,MOVE_KEYS:{},halt:f=>f,usd:n=>n.toFixed(2),ERR:{}});
 const g=new Component();g.state={};g.tr=en=>en;return g;
}
test('a step that one USDG unlock opens looks payable (green), not greyed out like a real lock',()=>{
 const g=kinded();
 const pay=g.whyB({reason:'LEVEL_LOCKED',details:{id:'rack-4',level:4,price:100}},()=>{});
 assert.equal(pay.icon,'usdg');assert.equal(pay.cur,'pointer');assert.notEqual(pay.bg,g.B('','lock','locked').bg);assert.match(pay.label,/1\.00 USDG/);
 const slots=g.whyB({reason:'BUILD_LIMIT',details:{id:'slot-rack',limit:3,add:1,price:150}},()=>{});assert.equal(slots.icon,'usdg');
 const lock=g.whyB({reason:'ROBOT_AI_LOCKED',details:{}},()=>{});assert.equal(lock.icon,'lock');assert.equal(lock.cur,'not-allowed');
 const room=g.whyB({reason:'BUILD_LIMIT',details:{defence:true,limit:10}},()=>{});assert.equal(room.icon,'lock','a room limit without an unlock stays a lock');
});
test('with ETH checkout on, paying asks USDG or ETH; ETH shows the approximate amount',()=>{
 const g=kinded(),picked=[];g.snap={account:{id:'a',wallet:'0xa'}};g.payWith=(type,id,c)=>picked.push(c);
 g.pay={items:{'upgrade:bot':'20000000'},currencies:['USDG'],ethUsd:2500};g.payFor('shop.upgrade','bot');assert.deepEqual(picked,['USDG'],'USDG only: straight to the wallet');
 g.pay={...g.pay,currencies:['USDG','ETH']};g.payFor('shop.upgrade','bot');
 const c=g.state.confirm;assert.equal(c.yes,'Pay 20.00 USDG');assert.equal(c.alt.label,'Pay in ETH · ≈0.008 ETH');
 c.onYes();c.alt.onClick();assert.deepEqual(picked,['USDG','USDG','ETH']);
});
