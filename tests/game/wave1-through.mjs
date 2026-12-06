/** Wave 1 robots in the browser (24.10.2026: the factory with eight androids, a bot raid
 * with the solderer, hackers, sappers and a printer, and a chess run with its season set, on PC and phone.
 * Usage: PLAYWRIGHT_CORE=<path to playwright-core> CHROME=<chromium binary> node tests/game/wave1-through.mjs [outDir] */
import path from 'node:path';
import {mkdtemp,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {startGame} from '../../tools/server/server.mjs';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
import {Wallet} from '../../server/node_modules/ethers/lib.esm/index.js';

const {chromium}=await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE??'node_modules/playwright-core','index.mjs')).href);
const out=path.resolve(process.argv[2]??'work/game/wave1-through');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'game-wave1-'));
const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite'),testSpeeds:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROME?{executablePath:process.env.CHROME}:{})});
const context=await browser.newContext(),errors=[];
const wallet=Wallet.createRandom();
const open=async viewport=>{const page=await context.newPage({});await page.setViewportSize(viewport);page.on('pageerror',e=>errors.push('pageerror: '+e.message));// a template's unbound {{ … }} image source is asked for once before it binds (as on every page): not an error here
  page.on('console',m=>{if(m.type()==='error'&&!(m.location().url||'').includes('%7B%7B'))errors.push('console: '+m.text()+' '+(m.location().url||''));});
  await page.exposeFunction('__sign',message=>wallet.signMessage(message)).catch(()=>{});return page;};
const logic=page=>fn=>page.evaluate(`(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;const L=f.stateNode.logic;return (${fn})(L);})()`);
const until=async(page,fn,label,ms=20000)=>{const L=logic(page),t=Date.now();while(Date.now()-t<ms){try{if(await L(fn))return;}catch{}await page.waitForTimeout(150);}throw Error('Timed out: '+label);};
const shot=(page,name)=>page.screenshot({path:path.join(out,name+'.png')});
const step=async(name,fn)=>{await fn();console.log('✔',name);};

try{
  const pc=await open({width:1440,height:900}),L=logic(pc);
  await step('loads, unlocks the arena and becomes an AI agent lab with a wave 1 camp',async()=>{
    await pc.goto(new URL('/play',game.url).href);await until(pc,L=>!L.state.loading&&L.snap&&L.scene,'loaded');
    await L(L=>{L.closePanel();return L.run('demo.unlockArena',{});});await until(pc,L=>L.d.ai.level>=2,'arena');
    const db=game.api.store.db,me=await L(L=>L.snap.account.id),body=JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(me).body);
    // test-only, in the server's own database: AI agent (level 5) and a camp of every kind
    Object.assign(body,{tp:C.ai[5].tp+10,cc:500000,help:false,flags:{...body.flags,tutRaid:true,tutChess:true}});
    body.army.camp={scrap:6,radio:2,loader:1,drone:1,solder:2,hacker:2,sapper:3,printer:1};Object.assign(body.army.lv,{solder:4,sapper:7,printer:10});Object.assign(body.army.tier,{solder:1,sapper:2,printer:3});
    db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(body),me);
    await pc.reload();await until(pc,L=>!L.state.loading&&L.snap&&L.d.ai.level===5,'reloaded at AI 5');});
  await step('the factory shows eight androids and EMP; the solderer card says what it mends',async()=>{
    await L(L=>{L.closePanel();L.open('factory');L.factoryChoose('solder');});await until(pc,L=>L.state.panel==='factory','factory');await pc.waitForTimeout(500);
    assert.equal(await pc.locator('.dl-hangar-choice').count(),9);assert.ok(await pc.getByText('Mends/s').isVisible());await shot(pc,'pc-factory-solder');
    await L(L=>L.factoryChoose('printer'));await pc.waitForTimeout(300);await shot(pc,'pc-factory-printer');});
  await step('a bot raid lands every new kind and shows their effects',async()=>{
    await L(L=>{L.closePanel();L.open('camp');});await until(pc,L=>L.state.panel==='camp'&&L.raidsData&&L.raidsData.botsLeft>0,'bot raids ahead');
    await pc.getByRole('button',{name:/Attack! Find a base/}).first().click();await until(pc,L=>L.bsim&&L.blab&&L.bsim.phase==='scout','breach');await pc.waitForTimeout(500);
    const cells=await L(L=>{const m=L.bsim,c=[];for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(L.DL.deployable(m,i,j))c.push([i,j]);return c;});
    const land=async(k,n,[i,j])=>{for(let q=0;q<n;q++){await L(`L=>{L.brUnit='${k}';L.brTap({i:${i},j:${j}});}`);await pc.waitForTimeout(260);}};
    const bar=await pc.locator('[title*="Solderer"]').count();assert.ok(bar>=1,'the solderer is on the army bar');
    await land('loader',1,cells[0]);await land('solder',2,cells[0]);await land('hacker',2,cells[1]);await land('sapper',3,cells[2]);await land('printer',1,cells[0]);await land('scrap',6,cells[1]);
    await until(pc,L=>L.bsim.u.some(u=>u.k==='solder'),'landed');await pc.waitForTimeout(2600);await shot(pc,'pc-raid-battle');
    await until(pc,L=>(L.bsim.booms||[]).length>0||L.bsim.done,'a sapper blew up',30000);await pc.waitForTimeout(120);await shot(pc,'pc-raid-blast');
    await until(pc,L=>L.bsim.u.some(u=>u.by)||L.bsim.done,'a printed mini-bot',30000);await pc.waitForTimeout(400);await shot(pc,'pc-raid-printed');
    await until(pc,L=>L.bsim.done&&L.snap.state.match&&L.snap.state.match.settled,'raid done',140000);await pc.waitForTimeout(900);await shot(pc,'pc-raid-result');
    await pc.getByRole('button',{name:/^Close$/}).first().click();await until(pc,L=>!L.view.match,'closed');});
  await step('a chess run sells only its season set; new robots fight with their effects',async()=>{
    await L(L=>{L.closePanel();L.open('arena');});await pc.getByRole('button',{name:'Start a run'}).click();await until(pc,L=>L.state.chess&&L.view.chess.run,'chess run');await pc.waitForTimeout(600);
    const kinds=await L(L=>L.DL.chessKinds(L.view.chess.run));assert.equal(kinds.length,6);
    assert.ok(await L(L=>L.view.chess.run.shop.every(p=>p<0||L.DL.chessKinds(L.view.chess.run).includes(L.DL.pieceKind(p)))));
    // test-only: a run that reached round 6 with two new robots on the board, as a shop would give them
    const db=game.api.store.db,me=await L(L=>L.snap.account.id),body=JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(me).body),r=body.chess.run,K=Object.keys(C.chess.units),P=(k,c)=>K.indexOf(k)*4+c;
    Object.assign(r,{round:6,xp:30,coins:20,until:Date.now()+600000,board:[{uid:91,p:P('loader',1),s:2,x:3,y:3},{uid:92,p:P(kinds[4],1),s:1,x:2,y:0},{uid:93,p:P(kinds[5],2),s:1,x:4,y:0},{uid:94,p:P('radio',1),s:1,x:3,y:0},{uid:95,p:P('scrap',2),s:1,x:3,y:2}],nid:100});
    db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(body),me);await pc.reload();await until(pc,L=>!L.state.loading&&L.view.chess.run&&L.view.chess.run.round===6,'run at round 6');
    await L(L=>L.setState({panel:null,chess:true}));await pc.waitForTimeout(800);await shot(pc,'pc-chess-board');
    await L(L=>L.chessReady());await until(pc,L=>L.cxRep&&L.cxRep.f.t>3,'replay',20000);await shot(pc,'pc-chess-fight');});
  await step('phone: the factory roster and a chess board fit',async()=>{
    const ph=await open({width:390,height:844}),P=logic(ph);await ph.goto(new URL('/play',game.url).href);await until(ph,L=>!L.state.loading&&L.snap&&L.scene,'phone loaded');
    await P(L=>{L.closePanel();L.setState({chess:false});L.open('factory');L.factoryChoose('hacker');});await until(ph,L=>L.state.panel==='factory','phone factory');await ph.waitForTimeout(500);await shot(ph,'phone-factory-hacker');
    const over=await ph.evaluate(()=>[...document.querySelectorAll('.dl-hangar-choice')].filter(b=>b.scrollWidth>b.clientWidth+1).length);assert.equal(over,0,'no roster label overflows');});
  assert.deepEqual(errors,[]);console.log('ok',out);
}finally{await browser.close();await game.close?.();}
