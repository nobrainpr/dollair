import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import{readFile}from'node:fs/promises';
const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8');
const method=html.slice(html.indexOf('  pDollair() {'),html.indexOf('  badgeOf(',html.indexOf('  pDollair() {')));
const percent=n=>n.toFixed(2)+'%';
const panel=vm.runInNewContext('({'+method+'})',{share:percent,dlr:String,dlrRate:String,cc:String,usd:String,short:String,location:{origin:'https://example.test'}}).pDollair;
function context(referralActive){
 const pool={blockAt:0,blockSeconds:60,mining:true,walletRequired:false,rate:2,emission:100,lastReward:120,remaining:900,total:1000,miners:12,rules:{maxShare:.01,halfLifeDays:30,refShare:.1,refMinQuest:3,refBindHours:24},referral:{code:'ABCD2345',refWeight:0,usdg:{bought:false,purchases:0,earned:0}}};
 const g={state:{tab:{}},snap:{pool},view:{},d:{metrics:{cp:1}},pay:{referralActive},now:()=>0,dlrValue:()=>120,tr:en=>en,nm:x=>x,
  DL:{catalogue:{ai:Array.from({length:10},()=>({n:'Script'})),mining:{rates:[1,2,3],hwMax:.5}},RULES:{off:.2},aiLevel:()=>0,hwBonus:()=>.1,aiRate:()=>1}};
 g.richTabs=(...args)=>({kind:'rich-tabs',args});for(const key of['banner','stats','meter','head','note','row','btn','B'])g[key]=(...args)=>({kind:key,args});return g;
}
for(const active of[0,500])test(`mining window renders pool percentage and referral purchase share independently (${active})`,()=>{
 const result=panel.call(context(active));assert.equal(result.h[2],'$DOLLAIR');
 const stats=result.b.find(b=>b.k==='metric-ribbon').items;assert.equal(stats[0].value,'2.00%');
 const g=context(active);g.state.tab.dollairView='invites';const text=JSON.stringify(panel.call(g));assert.ok(!text.includes('referralShare starts'));if(active)assert.ok(text.includes('5%'));
});
