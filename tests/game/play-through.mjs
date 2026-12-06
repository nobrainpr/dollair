/** Browser play-through of the DOLLAIR Game island against the real lab API.
 * Usage: PLAYWRIGHT_CORE=<path to playwright-core> CHROME=<chromium binary> node tests/game/play-through.mjs [outDir]
 * Every economic step goes through the visible UI or the same handlers the UI
 * calls; the server decides the result. A fresh SQLite file is used each run. */
import path from 'node:path';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {startGame} from '../../tools/server/server.mjs';
import {Wallet} from '../../server/node_modules/ethers/lib.esm/index.js';

const {chromium}=await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE??'node_modules/playwright-core','index.mjs')).href);
const out=path.resolve(process.argv[2]??'work/game/play-through');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'game-'));
// the TEST island mode: the walk-through uses its demo tools (Unlock Arena)
const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite'),testSpeeds:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROME?{executablePath:process.env.CHROME}:{})});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[],steps=[];
page.on('pageerror',e=>errors.push('pageerror: '+e.message));
page.on('console',m=>{if(m.type()==='error')errors.push('console: '+m.text());});
const writes=[];page.on('request',r=>{if(r.url().includes('/api/lab/')&&r.method()==='POST'){try{writes.push(JSON.parse(r.postData()).type||'presence');}catch{}}});
const wallet=Wallet.createRandom();
await page.exposeFunction('__sign',message=>wallet.signMessage(message));
await page.addInitScript(address=>{window.ethereum={request:async({method,params})=>{if(method==='eth_requestAccounts')return[address];if(method==='eth_chainId')return'0x1';if(method==='personal_sign')return window.__sign(params[0]);throw Error('unsupported '+method);}};},wallet.address);

const L=fn=>page.evaluate(`(()=>{const kept=(v,p)=>Object.entries(v.store||{}).filter(([k])=>k.startsWith(p)).reduce((n,[,x])=>n+x,0),accels=v=>kept(v,'accel-');const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;const L=f.stateNode.logic;return (${fn})(L);})()`);
const until=async(fn,label,ms=20000,Lx=L)=>{const t=Date.now();while(Date.now()-t<ms){try{if(await Lx(fn))return;}catch{}await page.waitForTimeout(150);}throw Error('Timed out: '+label);};
const shot=async name=>{await page.screenshot({path:path.join(out,name+'.png')});};
const step=async(name,fn)=>{const t=Date.now();await fn();steps.push([name,Date.now()-t]);console.log('✔',name);};
const button=async(name,{exact=false}={})=>{const b=page.getByRole('button',{name,exact}).first();await b.waitFor({state:'visible',timeout:8000});await b.click();};
const quest=()=>L(L=>L.view.q);

try{
  await page.goto(new URL('/play',game.url).href);
  await step('loads from the server',async()=>{await until(L=>!L.state.loading&&L.snap&&L.scene,'loaded');await page.waitForTimeout(800);await shot('01-campus');
    // A stray movement stop at start-up races the first presence call (409 over a real network).
    assert.deepEqual(writes.filter(t=>t!=='presence'),[],'no commands before any input');});
  await step('closes the short first-run help',async()=>{await button('Let’s build');await until(L=>!L.state.panel&&L.snap.state.help===false&&L.scr==='lab'&&!L.entering,'help.set');});
  await step('builds and fills the first rack from the 300 CC starter budget',async()=>{
    assert.equal(await L(L=>L.view.objs.filter(o=>o.k==='rack').length),0);
    await button('Show me');await until(L=>L.state.panel==='build','starter build');
    await button('Place',{exact:true});await until(L=>!!L.state.build,'starter placement');
    const p=await L(L=>{const p=L.px(7,3);return{x:L.state.stageX+(p.x+L.camX)*L.state.scale,y:L.state.stageY+(p.y+L.camY)*L.state.scale};});
    await page.mouse.move(p.x,p.y);await page.mouse.click(p.x,p.y);
    await until(L=>L.state.panel==='obj'&&L.view.setupStep===1,'empty first rack');
    await button(/^Add GPU · \d+ free slots$/);await button(/^30(?:[.,]0)? CC$/);await until(L=>L.view.setupStep===2,'first GPU');
    await L(L=>L.closePanel());await shot('01a-first-rack');});
  await step('starts a shift at the terminal (goal 1)',async()=>{await button(/Start shift/);await until(L=>L.view.q>=1&&L.d.shift.active,'shift',15000);await shot('02-shift');});
  await step('upgrades the GPU to level 5 (goal 2)',async()=>{
    await L(L=>{const o=L.view.objs.find(o=>o.k==='rack');L.spotClick(L.state.spots.find(s=>s.oid===o.id));});await until(L=>L.state.panel==='obj','rack panel',10000);
    for(let n=0;n<4;n++){await button(/^Lv \d+ · /);await page.waitForTimeout(400);}
    await until(L=>L.view.q>=2,'goal 2');await shot('03-rack');});
  await step('builds a second rack (goal 3)',async()=>{
    await L(L=>L.closePanel());await button('Build',{exact:true});await until(L=>L.state.panel==='build','build panel');
    await page.getByRole('button',{name:/^Place$/}).first().click();await until(L=>!!L.state.build,'build mode');
    const cell=await L(L=>{for(let j=6;j>=1;j--)for(let i=1;i<8;i++)if(L.DL.canPlace(L.view,i,j,'rack')){const p=L.px(i*2+1,j*2+1);return{i,j,x:p.x,y:p.y};}return null;});
    assert.ok(cell,'free cell');
    const stage=await page.locator('[data-screen-label="Game"]').boundingBox(),scale=await L(L=>L.state.scale);
    await page.mouse.move(stage.x+cell.x*scale,stage.y+cell.y*scale);await page.waitForTimeout(200);await shot('04-ghost');
    await page.mouse.click(stage.x+cell.x*scale,stage.y+cell.y*scale);
    await until(L=>L.view.objs.filter(o=>o.k==='rack').length===2&&L.view.q>=3,'second rack');});
  await step('installs a GPU without any cables (goal 4)',async()=>{
    await until(L=>L.state.panel==='obj','new rack panel');
    assert.equal(await page.getByRole('button',{name:/^Connect$/}).count(),0,'no cable buttons');
    await button(/^Add GPU · \d+ free slots$/);await button(/^[\d .,]+ CC$/);
    await until(L=>L.view.q>=4,'goal 4');await shot('05-gpu');});
  await step('repairs the training overheat with the mini-game (goal 5)',async()=>{
    await L(L=>L.closePanel());
    if(!(await L(L=>L.d.shift.active)))await L(L=>L.startShift());
    await until(L=>L.view.objs.some(o=>o.alarm),'incident',30000);await shot('06-alarm');
    await L(L=>{const o=L.view.objs.find(o=>o.alarm);L.labAct(o.id);});
    await until(L=>!!L.state.mini,'mini-game',15000);await shot('07-minigame');
    // check the needle and tap in the same animation frame: a separate poll and tap raced the needle
    for(let n=0;n<3;n++){await L(L=>new Promise((res,rej)=>{const t0=performance.now(),tick=()=>{const z=L.zone;if(L.needle>=z.l+1&&L.needle<=z.l+z.w-1){L.tap();res(true);return;}if(performance.now()-t0>10000){rej(new Error('needle in zone'));return;}requestAnimationFrame(tick);};tick();}));await page.waitForTimeout(250);}
    await until(L=>!L.state.mini&&L.view.q>=5,'repaired',15000);});
  await step('the starter offer opens once after the training overheat and waits in Packs',async()=>{
    await until(L=>L.state.panel==='offer','starter offer',8000);await shot('07a-starter-offer');
    await button('Later',{exact:true});await until(L=>!L.state.panel,'offer closed');});
  await step('repairs both worn racks at once with Repair all',async()=>{
    // test-only, in the server's own database: both racks wear down to 60%
    const db=game.api.store.db,me=await L(L=>L.snap.account.id),body=JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(me).body);
    for(const o of body.objs)if(o.k==='rack')o.cond=60;body.cc=Math.max(body.cc,5000);db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(body),me);
    await page.reload();await until(L=>!L.state.loading&&L.snap&&L.scene&&L.view.objs.filter(o=>o.k==='rack'&&o.cond<99).length===2,'worn racks loaded');
    await L(L=>{L.closePanel();const o=L.view.objs.find(o=>o.k==='rack');L.open('obj',o.id);});await until(L=>L.state.panel==='obj','rack panel');
    await button(/^Repair all 2 racks · /);await until(L=>L.view.objs.filter(o=>o.k==='rack').every(o=>o.cond>99.5&&!o.alarm),'all racks repaired');await shot('07b-repair-all');
    await L(L=>L.closePanel());});
  await step('upgrades power to level 3 (goal 6)',async()=>{
    await page.locator('button[data-system="power"]').click();await until(L=>L.state.panel==='power','power panel');
    for(let n=0;n<2;n++){await button(/^Lv \d+ · /);await page.waitForTimeout(400);}
    await until(L=>L.view.q>=6,'goal 6');});
  await step('expands the lab to Basement (goal 7)',async()=>{
    await L(L=>{L.closePanel();const t=L.view.objs.find(o=>o.k==='term');L.open('obj',t.id);});
    await until(L=>L.view.cc>=300,'enough CC for Basement',240000);
    await button(/^Expand · /);await until(L=>L.view.dc===1&&L.view.q>=7,'goal 7');await page.waitForTimeout(500);await shot('08-basement');});
  await step('demo-unlocks the Arena from Settings (goals 8–9)',async()=>{
    await L(L=>L.closePanel());await button('Settings',{exact:true});await button('Unlock Arena');await until(L=>L.view.q>=9,'tutorial done');await shot('09-settings');});
  // M7.1: a raid is a breach of the defender's lab: the bulldozer and the mini-bots of the camp land by taps on the floor edge (M7.2)
  const playBreach=async(Lx,pg,name)=>{
    await until(L=>L.bsim&&L.blab&&L.bsim.phase==='scout','breach screen',8000,Lx);
    const cells=await Lx(L=>{const m=L.bsim,o=[];for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(L.DL.deployable(m,i,j))o.push([i,j]);return o;});
    const tap=async([i,j])=>{const p=await Lx(`L=>L.brPoint(${i},${j})`);await pg.mouse.click(p.x,p.y);await pg.waitForTimeout(250);};
    await pg.getByRole('button',{name:/^Bulldozer/}).click();await tap(cells[0]);
    await until(L=>L.bsim.phase==='battle'&&L.view.raid.n>=0,'battle started',8000,Lx);
    await pg.getByRole('button',{name:/^Mini-bot/}).click();
    for(let n=0;n<60&&(await Lx(L=>L.bsim.army.camp.scrap))>0;n++)await tap(cells[(n*5)%cells.length]);
    await pg.waitForTimeout(2500);if(name)await pg.screenshot({path:path.join(out,name+'.png')});
    await until(L=>L.bsim&&L.bsim.done&&L.snap.state.match&&L.snap.state.match.settled,'breach done',130000,Lx);};
  await step('raids a second farm from the Camp; the defender gets the notice and a revenge button',async()=>{
    const page2=await browser.newPage({viewport:{width:1440,height:900}});page2.on('pageerror',e=>errors.push('defender pageerror: '+e.message));
    const L2=fn=>page2.evaluate(`(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;const L=f.stateNode.logic;return (${fn})(L);})()`);
    await page2.goto(new URL('/play',game.url).href);await until(L=>!L.state.loading&&L.state.panel==='help','defender loaded',20000,L2);
    await L2(L=>{L.closePanel();return L.run('demo.unlockArena',{});});await until(L=>L.d.ai.level>=2,'defender unlocked',20000,L2);
    // test-only, in the server's own database: the defender becomes a 4-day-old copy of this farm holding 1000 mined CC,
    // and this raider's model sits near the next level, so the raid is won
    const db=game.api.store.db,[me,them]=[await L(L=>L.snap.account.id),await L2(L=>L.snap.account.id)];
    const body=JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(me).body);
    Object.assign(body,{cc:1000,match:null,arenaOffer:null,repairJob:null,raid:{day:0,n:0,mined:1000,log:[]}});body.pvp.hist=[];
    db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(body),them);db.prepare('UPDATE lab_epochs SET created_at=created_at-? WHERE account_id=?').run(4*864e5,them);
    const mine=JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(me).body);mine.tp=18000;db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(mine),me);
    await L2(L=>L.run('arena.find',{}));
    await L(L=>L.closePanel());await button(/^Raids/);await until(L=>L.state.panel==='camp'&&L.raidsData&&L.raidsData.targets.length===1,'raid board',8000);await shot('10-camp');
    await button(/^Raid$/,{exact:true});
    // the first raid of an account shows the raid walkthrough once; skipping it starts the raid
    await button('Skip',{exact:true});await until(L=>!!L.view.match&&L.view.match.mode==='breach'&&L.view.match.raid.plan===50,'raid breach');await page.waitForTimeout(600);await shot('11-scout');
    await playBreach(L,page,'11a-breach');
    const won=await L(L=>({stars:L.bsim.res.stars,share:L.bsim.res.share,n:L.snap.state.raid.n}));assert.ok(won.stars>=1,'a star or more');assert.equal(won.n,1,'the first robot spent the attempt');
    await until(`L=>L.view.match.winner==='me'&&L.view.match.raid.loot===${Math.floor(50*won.share)}`,'loot paid',10000);await shot('12-result');
    await button(/^Close$/);await until(`L=>!L.view.match&&L.view.pvp.hist[0].raid&&L.view.pvp.hist[0].loot===${Math.floor(50*won.share)}`,'raid in history');
    // 25.10.2026: no bot list; the first raids of the search are bot farms and pay at once
    await L(L=>{L.closePanel();L.open('camp');});await until(L=>L.state.panel==='camp'&&L.raidsData&&L.raidsData.botsLeft>0&&L.raidsData.targets.length===0,'bot raids ahead',8000);
    await page.getByText(/raids? (are|is) on (a )?bot farms?/).waitFor({timeout:8000});await page.waitForTimeout(700);await shot('12a-bots');
    await button(/Attack! Find a base/);await until(L=>!!L.view.match&&L.view.match.raid&&L.view.match.raid.bot,'bot raid');const plan=await L(L=>L.view.match.raid.plan);
    await playBreach(L,page,null);const share=await L(L=>L.bsim.res.share);
    await until(`L=>L.view.match.raid.loot===${Math.floor(plan*share)}`,'bot loot',10000);await shot('12b-bot-result');await button(/^Close$/);
    // the open defender tab may already have shown the notice: forget that, so the reload shows it again
    await page2.evaluate(()=>{for(const k of Object.keys(localStorage))if(/^dl-(raid-seen|breach-hint)-/.test(k))localStorage.removeItem(k);});
    await page2.reload();await until(`L=>!L.state.loading&&L.snap&&L.snap.state.raid.log.length===1&&L.snap.state.raid.log[0].cc===${Math.floor(50*won.share)}&&L.snap.state.raid.log[0].stars===${won.stars}`,'defender robbed',20000,L2);
    // the defender hears of it with the stars, and the first time with the hint that machines now defend
    await page2.getByText(/raided your lab/).first().waitFor({timeout:8000});await page2.screenshot({path:path.join(out,'12c-defender-notice.png')});
    await page2.getByText('Your machines are your defence now').waitFor({timeout:8000});
    await L2(L=>{L.closePanel();L.open('camp');});await until(L=>L.raidsData&&L.raidsData.revenge.length===1&&L.raidsData.shieldUntil>L.now(),'revenge offered',10000,L2);
    await page2.getByRole('button',{name:/^Revenge$/}).first().waitFor({state:'visible',timeout:8000});await page2.screenshot({path:path.join(out,'12d-defender.png')});await page2.close();});
  await step('buys a pack, an upgrade and a costume with USDG',async()=>{
    await L(L=>L.closePanel());await button(/^Shop/);await until(L=>L.scr==='shop','shop');await page.waitForTimeout(700);
    await L(L=>L.act('packs'));await until(L=>L.state.panel==='packs','packs');await shot('13-packs');
    const limit=await L(L=>({rack:L.d.progress.limit.rack.max,power:L.d.progress.limit.power.max}));
    await button(/^Take all four · 0\.99 USDG$/);await until(`L=>L.view.starterOffer&&L.d.progress.limit.rack.max===${limit.rack+1}&&L.d.progress.limit.power.max===${limit.power+2}&&accels(L.view)===1&&kept(L.view,"repair-all")===1`,'starter offer');
    await page.getByRole('button',{name:/ USDG$/}).first().click();await until(L=>L.view.packs.garage,'garage pack');
    // 26.10.2026: boosts wait in the warehouse; the shop sells AI training supplies (1 h · 0.99 USDG by default),
    // and both the starter accelerator and the bought training are used from there with their Use buttons
    await L(L=>L.open('upgrades'));await button('Supplies',{exact:true});await button(/^Buy · 0\.99 USDG$/);await until(`L=>kept(L.view,'train-')===1`,'training supply');
    await L(L=>L.open('warehouse'));await until(L=>L.state.panel==='warehouse','warehouse');
    for(let n=0;n<2;n++){await button('Use',{exact:true});await page.waitForTimeout(400);}
    await until(`L=>kept(L.view,'accel-')+kept(L.view,'train-')===0&&L.view.tpBoostUntil>L.view.gameH&&L.DL.consumableStatus(L.view,Date.now()).trainingActive`,'boosts used');assert.equal(await page.getByText('Repair all racks',{exact:true}).count(),1,'repair-all waits in the warehouse');
    await L(L=>L.open('skins'));await page.getByText('Amber',{exact:true}).click();await button(/^Buy Amber/);await until(L=>L.view.techSkin==='amber','amber skin');await shot('14-skins');});
  await step('hires Beep for 20 USDG and drags the power unit across the Lab',async()=>{
    await L(L=>{L.closePanel();L.enter('lab');});await until(L=>L.scr==='lab'&&!L.entering,'lab',5000);await page.waitForTimeout(700);
    // top up through the visible demo tool so the robot is affordable whatever the arena paid out
    const topped=(await L(L=>L.view.usdg+L.DL.RULES.demoUsdg))-1;await L(L=>L.open('settings'));await button(/^\+[\d,]+ USDG$/);await until(new Function('L','return L.view.usdg>='+topped),'USDG top-up');
    const usdg=await L(L=>L.view.usdg);await L(L=>L.open('bot'));await button(/^Hire Beep · 20 USDG$/);
    await until(new Function('L','return L.view.bot&&L.view.bot.on&&L.d.shift.active&&Math.abs(L.view.usdg-('+usdg+'-20))<1e-9'),'Beep on duty');await page.waitForTimeout(600);await shot('14b-beep');
    await L(L=>L.closePanel());await page.waitForTimeout(300);
    const plan=await L(L=>{const v=L.view,o=v.objs.find(o=>o.k==='power'),sp=L.state.spots.find(s=>s.oid===o.id),[W,D]=L.DL.catalogue.grid[v.dc];
      for(let j=D-1;j>=0;j--)for(let i=0;i<W;i++)if((i!==o.i||j!==o.j)&&L.DL.canMove(v,o.id,i,j)){const p=L.px(i*2+1,j*2+1);return{id:o.id,i,j,from:[sp.l+sp.w/2,sp.t+sp.h/2],to:[p.x,p.y]};}});
    await page.mouse.move(...plan.from);await page.mouse.down();await page.mouse.move(plan.from[0]+18,plan.from[1]+18,{steps:4});await page.mouse.move(...plan.to,{steps:12});await page.mouse.up();
    await until(new Function('L','const o=L.view.objs.find(o=>o.id==='+plan.id+');return o.i==='+plan.i+'&&o.j==='+plan.j+'&&!L.state.build'),'power unit moved');await shot('14c-moved');});
  await step('installs a pack GPU from the warehouse',async()=>{
    await L(L=>{L.closePanel();L.enter('campus');});await until(L=>L.scr==='campus'&&!L.entering,'campus',5000);
    await L(L=>L.open('warehouse'));await until(L=>L.view.inv.length>0,'stock');const before=await L(L=>L.view.inv.length);
    await L(L=>L.setState({sel:0}));await page.getByRole('button',{name:/^Needs [\d.]+ kW, free [\d.]+ kW$/}).first().waitFor();await shot('15a-power-lock');
    await page.locator('button[data-system="power"]').click();await until(L=>L.state.panel==='power','power panel');
    for(let n=0;n<8&&(await L(L=>L.d.metrics.pc<L.d.metrics.nominalKw+L.DL.tierKw(1,5)));n++){await button(/^Lv \d+ · /);await page.waitForTimeout(350);}
    await L(L=>{L.open('warehouse');L.setState({sel:0});});await page.getByRole('button',{name:/^Install$/}).first().click();
    await until(new Function('L','return L.view.inv.length<'+before),'installed from stock');await shot('15-warehouse');});
  const saved=await L(L=>({cc:Math.floor(L.snap.state.cc),q:L.snap.state.q,dc:L.snap.state.dc,racks:L.snap.state.objs.filter(o=>o.k==='rack').length,account:L.snap.account.id}));
  await step('keeps progress after a reload',async()=>{
    await page.reload();await until(L=>!L.state.loading&&L.snap,'reloaded');
    const now=await L(L=>({cc:Math.floor(L.snap.state.cc),q:L.snap.state.q,dc:L.snap.state.dc,racks:L.snap.state.objs.filter(o=>o.k==='rack').length,account:L.snap.account.id}));
    assert.equal(now.account,saved.account);assert.equal(now.q,saved.q);assert.equal(now.dc,saved.dc);assert.equal(now.racks,saved.racks);assert.ok(now.cc>=saved.cc);});
  await step('signs in with a wallet signature',async()=>{
    await L(L=>L.open('profile'));await button('Account',{exact:true});await button('Sign in with wallet',{exact:true});await until(L=>!!L.snap.account.wallet,'wallet',10000);
    const w=await L(L=>L.snap.account.wallet);assert.equal(w,wallet.address.toLowerCase());await shot('17-wallet');});
  await step('lab renders the larger room with all objects',async()=>{await L(L=>{L.closePanel();L.enter('lab');});await until(L=>L.scr==='lab'&&!L.entering,'lab');await page.waitForTimeout(900);await shot('18-lab-final');});
  await step('walks with WASD and opens the nearest object with E',async()=>{
    const start=await L(L=>({x:L.snap.state.technician.x,z:L.snap.state.technician.z}));let moved=0;
    for(const key of ['KeyS','KeyD','KeyW','KeyA']){await page.keyboard.down(key);await page.waitForTimeout(700);await page.keyboard.up(key);await page.waitForTimeout(500);
      const now=await L(L=>({x:L.snap.state.technician.x,z:L.snap.state.technician.z}));moved=Math.max(moved,Math.hypot(now.x-start.x,now.z-start.z));if(moved>2)break;}
    assert.ok(moved>2,'technician moved with the keyboard: '+moved);
    await L(L=>L.labGo(L.view.objs.find(o=>o.k==='holo').id,()=>{}));
    await until(L=>L.techU&&!L.techU.path.length&&L.techU.mode==='idle'&&L.promptObj(),'near an object',15000);
    await page.keyboard.press('KeyE');await until(L=>L.state.panel==='obj','E opened a panel');await shot('19-keyboard');});
  await step('a click on the cooling unit walks there and opens it on arrival',async()=>{
    await L(L=>L.closePanel(true));await page.waitForTimeout(300);
    const c=await L(L=>{const o=L.view.objs.find(o=>o.k==='cool'),sp=L.state.spots.find(s=>s.oid===o.id),k=L.state.scale;return{x:L.state.stageX+(sp.l+sp.w/2)*k,y:L.state.stageY+(sp.t+sp.h/2)*k};});
    await L(L=>{const t0=performance.now(),tr=window.__walk=[];const loop=()=>{tr.push([performance.now()-t0,L.techPx.x,L.techPx.y,L.state.walking,L.state.panel]);if(!L.state.panel&&tr.length<1200)requestAnimationFrame(loop);};requestAnimationFrame(loop);});
    await page.mouse.click(c.x,c.y);await until(L=>L.state.panel==='obj'&&L.view.objs.find(o=>o.id===L.state.sel).k==='cool','cooling panel',10000);
    const tr=await page.evaluate(()=>window.__walk);let jump=0,walked=0,stopped=null,started=null;
    for(let i=1;i<tr.length;i++){const d=Math.hypot(tr[i][1]-tr[i-1][1],tr[i][2]-tr[i-1][2]);jump=Math.max(jump,d);walked+=d;if(started===null&&d>0)started=tr[i-1][0];if(tr[i-1][3]&&!tr[i][3])stopped=tr[i][0];}
    const opened=tr[tr.length-1][0],pace=walked/(stopped-started)*1000;
    // Local prediction animates the walk (no jumps on server replies) and the panel opens on arrival, not on the next poll.
    assert.ok(walked>20,'walked '+walked);assert.ok(jump<20,'largest per-frame jump '+jump);
    // Same on-screen pace as the campus walk (280 stage px/s); frame quantisation stays well inside 15%.
    assert.ok(Math.abs(pace-280)<42,'lab walking pace '+pace.toFixed(0)+' stage px/s');
    assert.ok(stopped!==null&&opened-stopped<400,'panel opened '+(opened-stopped)+' ms after arrival');});
}catch(error){errors.push('FAILED: '+(error.stack||error.message));await shot('zz-failure').catch(()=>{});}
finally{await browser.close();await game.close();await rm(dir,{recursive:true,force:true});}
console.log(JSON.stringify({steps,errors},null,1));
if(errors.length)process.exitCode=1;
