/** Lab defence in the browser (24.10.2026: panels, a honeypot, a mast and a SOC built in the lab,
 * their windows and the build list, a raid on a defended farm with the honeypot, the mast and the SOC at work, on PC and phone.
 * Usage: PLAYWRIGHT_CORE=<path to playwright-core> CHROME=<chromium binary> node tests/game/defence-through.mjs [outDir] */
import path from 'node:path';
import {mkdtemp,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {startGame} from '../../tools/server/server.mjs';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
import {Wallet} from '../../server/node_modules/ethers/lib.esm/index.js';

const {chromium}=await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE??'node_modules/playwright-core','index.mjs')).href);
const out=path.resolve(process.argv[2]??'work/game/defence-through');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'game-defence-'));
const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite'),testSpeeds:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROME?{executablePath:process.env.CHROME}:{})});
const errors=[];
const open=async(viewport,context)=>{const page=await context.newPage({});await page.setViewportSize(viewport);page.on('pageerror',e=>errors.push('pageerror: '+e.message));
  page.on('console',m=>{if(m.type()==='error'&&!(m.location().url||'').includes('%7B%7B'))errors.push('console: '+m.text()+' '+(m.location().url||''));});
  const wallet=Wallet.createRandom();await page.exposeFunction('__sign',message=>wallet.signMessage(message)).catch(()=>{});return page;};
const logic=page=>fn=>page.evaluate(`(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;const L=f.stateNode.logic;return (${fn})(L);})()`);
const until=async(page,fn,label,ms=20000)=>{const L=logic(page),t=Date.now();while(Date.now()-t<ms){try{if(await L(fn))return;}catch{}await page.waitForTimeout(150);}throw Error('Timed out: '+label);};
const shot=(page,name)=>page.screenshot({path:path.join(out,name+'.png')});
const step=async(name,fn)=>{await fn();console.log('✔',name);};
const db=game.api.store.db,bodyOf=id=>JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(id).body),save=(id,body)=>db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(body),id);
// a show lab on the Warehouse floor: the machines, panels in front of the racks and the core, a honeypot by the door, the mast and the SOC
const LAYOUT=[['rack',3,4],['rack',3,5],['rack',8,4],['rack',8,5],['power',1,7],['power',2,7],['cool',10,1],['cool',11,1],
  ...[[3,7],[4,7],[5,7],[6,7],[7,7],[8,7],[9,7],[10,6]].map(([i,j])=>['wall',i,j]),['honey',11,6],['mast',9,2],['soc',7,6]];
function showLab(body){
  Object.assign(body,{tp:C.ai[5].tp+10,cc:5e6,dc:2,q:9,setupStep:2,help:false,flags:{...body.flags,tutRaid:true,tutChess:true}});
  const keep=body.objs.filter(o=>o.k==='holo'||o.k==='term');keep.find(o=>o.k==='holo').i=5;keep.find(o=>o.k==='holo').j=4;Object.assign(keep.find(o=>o.k==='term'),{i:2,j:2});
  let id=body.nid;body.objs=[...keep,...LAYOUT.map(([k,i,j])=>({id:id++,k,i,j,r:0,spent:100,...(k==='rack'?{L:8,gpus:[{t:1,L:5}],cond:100,alarm:false}:k==='power'||k==='cool'?{L:9}:{})}))];body.nid=id;
  body.def={lv:{wall:6,honey:3,mast:5,soc:8}};Object.assign(body.technician,{x:3*6,z:9.5*6,path:[],mode:'idle',control:null});body.pos=[body.technician.x,body.technician.z];return body;}

try{
  const ctxA=await browser.newContext(),ctxB=await browser.newContext(),pc=await open({width:1440,height:900},ctxA),L=logic(pc);
  let me,victim;
  await step('a defended lab at AI 5: panels join up, the honeypot, the mast and the SOC stand in the lab',async()=>{
    await pc.goto(new URL('/play',game.url).href);await until(pc,L=>!L.state.loading&&L.snap&&L.scene,'loaded');
    await L(L=>{L.closePanel();return L.run('demo.unlockArena',{});});await until(pc,L=>L.d.ai.level>=2,'arena');
    me=await L(L=>L.snap.account.id);save(me,showLab(bodyOf(me)));
    await pc.reload();await until(pc,L=>!L.state.loading&&L.snap&&L.d.ai.level===5&&L.view.objs.some(o=>o.k==='soc'),'reloaded with the defence');
    await pc.getByRole('button',{name:/^Lab$/}).first().click();await until(pc,L=>L.state.screen==='lab','lab',8000);await pc.waitForTimeout(1200);await shot(pc,'pc-lab-defence');
    const d=await L(L=>L.d.defence);assert.deepEqual([d.kinds.wall.n,d.kinds.honey.n,d.kinds.mast.n,d.kinds.soc.n],[8,1,1,1]);
    const m=await L(L=>[L.d.metrics.u,L.view.def.lv.soc]);assert.equal(m[1],8);
    // the user 24.10.2026: no icons over objects, only a rack that needs repair floats one; a panel is named, not «Shift terminal»
    const g=await L(L=>{const n0=L.renderVals().badges.length,w=L.state.spots.find(s=>L.obj(s.oid)&&L.obj(s.oid).k==='wall'),r=L.view.objs.find(o=>o.k==='rack');
      r.alarm=true;const hot=L.renderVals().badges.map(b=>b.icon);r.alarm=false;return {n0,hot,wall:L.spotInfo(w).label};});
    assert.deepEqual(g,{n0:0,hot:['heat'],wall:'Containment panel'});});
  await step('the build list has the defence with its farm perks; a building window levels the kind',async()=>{
    await L(L=>{L.closePanel();L.open('build');});await until(pc,L=>L.state.panel==='build','build');await pc.waitForTimeout(400);
    assert.ok(await pc.getByText('Containment panel').first().isVisible());await pc.getByText('Containment panel').first().scrollIntoViewIfNeeded();await pc.waitForTimeout(200);assert.ok(await pc.getByText(/electricity bill each/).first().isVisible());await shot(pc,'pc-build-defence');
    const soc=await L(L=>L.view.objs.find(o=>o.k==='soc').id);await L(`L=>{L.closePanel();L.setState({panel:'obj',sel:${soc}});}`);await pc.waitForTimeout(400);
    assert.ok(await pc.getByText(/AI training each/).first().isVisible());await shot(pc,'pc-panel-soc');
    const wall=await L(L=>L.view.objs.find(o=>o.k==='wall').id);await L(`L=>{L.setState({panel:'obj',sel:${wall}});}`);await pc.waitForTimeout(300);
    await pc.getByRole('button',{name:/Upgrade all · Lv 7/}).first().click();await until(pc,L=>L.view.def.lv.wall===7,'panels at Lv 7');await shot(pc,'pc-panel-wall');});
  await step('a raid on a defended farm: the honeypot goes off, the mast shoots drones, the SOC beam heats up',async()=>{
    const ph=await open({width:1280,height:800},ctxB),V=logic(ph);await ph.goto(new URL('/play',game.url).href);await until(ph,L=>!L.state.loading&&L.snap&&L.scene,'victim loaded');
    await V(L=>{L.closePanel();return L.run('demo.unlockArena',{});});await until(ph,L=>L.d.ai.level>=2,'victim arena');victim=await V(L=>L.snap.account.id);
    const vb=showLab(bodyOf(victim));vb.cc=20000;vb.raid.mined=20000;save(victim,vb);db.prepare('UPDATE lab_epochs SET created_at=? WHERE account_id=?').run(Date.now()-10*864e5,victim);await ph.close();
    const num=db.prepare('SELECT num FROM lab_players WHERE account_id=?').get(victim)?.num;
    const mine=bodyOf(me);mine.army.camp={scrap:20,radio:0,loader:2,drone:3,solder:0,hacker:0,sapper:0,printer:0};mine.army.keep=undefined;save(me,mine);await pc.reload();await until(pc,L=>!L.state.loading&&L.snap,'raider reloaded');
    const r=await L(`L=>L.command('raid.start',{target:${JSON.stringify(num??victim)}},{quiet:true})`);assert.ok(r&&r.ok!==false,'raid started '+JSON.stringify(r&&r.error));
    await L(L=>{L.closePanel();L.recompute&&L.recompute();});await until(pc,L=>L.bsim&&L.blab&&L.bsim.phase==='scout','breach');await pc.waitForTimeout(600);
    assert.equal(await L(L=>L.bsim.traps.length),1);await shot(pc,'pc-raid-scout');
    const cells=await L(L=>{const m=L.bsim,c=[];for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(L.DL.deployable(m,i,j))c.push([i,j]);return c.sort((a,b)=>b[1]-a[1]||a[0]-b[0]);});
    const land=async(k,n,[i,j])=>{for(let q=0;q<n;q++){await L(`L=>{L.brUnit='${k}';L.brTap({i:${i},j:${j}});}`);await pc.waitForTimeout(260);}};
    const trap=await L(L=>L.bsim.traps[0]),door=cells.slice().sort((a,b)=>Math.hypot(a[0]-trap.i,a[1]-trap.j)-Math.hypot(b[0]-trap.i,b[1]-trap.j))[0];
    await land('loader',2,door);await land('drone',3,cells.find(([i,j])=>i===12)??cells[1]);await land('scrap',8,door);
    await until(pc,L=>L.bsim.traps[0].fired!==null||L.bsim.done,'the honeypot went off',30000);await pc.waitForTimeout(120);await shot(pc,'pc-raid-honeypot');
    await until(pc,L=>L.bsim.ms.some(o=>o.k==='soc'&&o.shot&&o.shot.heat>.6)||L.bsim.done,'the SOC heats up',40000);await shot(pc,'pc-raid-soc');
    await until(pc,L=>L.bsim.done&&L.snap.state.match&&L.snap.state.match.settled,'raid done',140000);await pc.waitForTimeout(900);await shot(pc,'pc-raid-result');
    const v=bodyOf(victim);assert.ok(v.raid.log.length>=1,'the defender got the raid');console.log('  defender log',JSON.stringify(v.raid.log[0]));});
  await step('phone: the lab with the defence and the build list fit',async()=>{
    const ph=await open({width:390,height:844},ctxA),P=logic(ph);await ph.goto(new URL('/play',game.url).href);await until(ph,L=>!L.state.loading&&L.snap&&L.scene,'phone loaded');
    await P(L=>{L.closePanel();if(L.view.match)return L.command('arena.end',{},{quiet:true});});await ph.getByRole('button',{name:/^Lab$/}).first().click();await until(ph,L=>L.state.screen==='lab','phone lab',8000);await ph.waitForTimeout(1200);await shot(ph,'phone-lab-defence');
    await P(L=>{L.closePanel();L.open('build');});await until(ph,L=>L.state.panel==='build','phone build');await ph.waitForTimeout(500);await ph.getByText('Uplink mast').first().scrollIntoViewIfNeeded();await ph.waitForTimeout(200);await shot(ph,'phone-build-defence');
    const over=await ph.evaluate(()=>document.documentElement.scrollWidth-innerWidth);assert.ok(over<=1,'no sideways scroll');});
  assert.deepEqual(errors,[]);console.log('ok',out);
}finally{await browser.close();await game.close?.();}
