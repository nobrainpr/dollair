/** Phone play-through of the DOLLAIR Game island against the real lab API.
 * Usage: PLAYWRIGHT_CORE=<path to playwright-core> CHROME=<chromium binary> node tests/game/mobile-through.mjs [outDir]
 * An iPhone-sized touch screen: every tap is a real touch (page.touchscreen / locator.tap),
 * drags and the long press go through Chrome's touch input (CDP), so the page sees
 * pointerType 'touch' exactly as on a phone. A fresh SQLite file is used each run. */
import path from 'node:path';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {startGame} from '../../tools/server/server.mjs';

const {chromium}=await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE??'node_modules/playwright-core','index.mjs')).href);
const out=path.resolve(process.argv[2]??'work/game/mobile-through');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'game-mobile-'));
const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite')});
const browser=await chromium.launch({headless:true,...(process.env.CHROME?{executablePath:process.env.CHROME}:{})});
const PHONE={viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,
  userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'};
const errors=[],steps=[];
// once two phones play one account, each one's writes can meet the other's revision: 409 and adopt is the protocol
let shared=false;
async function phone(tag){
  const context=await browser.newContext(PHONE),page=await context.newPage(),cdp=await context.newCDPSession(page);
  page.on('pageerror',e=>errors.push(tag+' pageerror: '+e.message));
  page.on('console',m=>{if(m.type()==='error'&&!(shared&&/status of 409/.test(m.text())))errors.push(tag+' console: '+m.text());});
  const L=fn=>page.evaluate(`(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;const L=f.stateNode.logic;return (${fn})(L);})()`);
  const until=async(fn,label,ms=20000)=>{const t=Date.now();while(Date.now()-t<ms){try{if(await L(fn))return;}catch{}await page.waitForTimeout(150);}throw Error('Timed out: '+label);};
  const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y,id:1}]});
  // finger down, optional hold, slide in small steps, lift
  const drag=async(x,y,tx,ty,hold=0)=>{await touch('touchStart',x,y);if(hold)await page.waitForTimeout(hold);for(let i=1;i<=14;i++){await touch('touchMove',x+(tx-x)*i/14,y+(ty-y)*i/14);await page.waitForTimeout(16);}await touch('touchEnd');};
  const tap=(name,o={})=>page.getByRole('button',{name,...o}).first().tap();
  const shot=name=>page.screenshot({path:path.join(out,tag+'-'+name+'.png')});
  return {context,page,L,until,drag,tap,shot};
}
const step=async(name,fn)=>{const t=Date.now();await fn();steps.push([name,Date.now()-t]);console.log('✔',name);};
const rect=(page,sel)=>page.evaluate(s=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height};},sel);
// screen point of a floor cell (i,j) in the lab, through the panning camera
const cellPoint=(L,i,j)=>L(new Function('L',`const p=L.px(${i}*2+1,${j}*2+1);return {x:p.x+L.camX,y:p.y+L.camY};`));

const A=await phone('a');
try{
  const {page,L,until,drag,tap,shot}=A;
  await page.goto(new URL('/play',game.url).href);
  await step('opens as a phone app: native-size stage, phone HUD, installable',async()=>{
    await until(L=>!L.state.loading&&L.snap&&L.scene,'loaded');
    const s=await L(L=>({mob:L.state.mob,land:L.state.land,W:L.state.W,H:L.state.H,scale:L.state.scale}));
    assert.deepEqual(s,{mob:true,land:false,W:390,H:844,scale:1});
    assert.ok(await page.locator('button[aria-label="Lab"]').isVisible(),'bottom places bar');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390,'no sideways scroll');
    const head=await page.evaluate(()=>({manifest:document.querySelector('link[rel=manifest]')?.getAttribute('href'),icon:document.querySelector('link[rel=apple-touch-icon]')?.getAttribute('href'),viewport:document.querySelector('meta[name=viewport]').content}));
    assert.equal(head.manifest,'manifest.webmanifest');assert.match(head.viewport,/viewport-fit=cover/);
    const manifest=await page.evaluate(()=>fetch('manifest.webmanifest').then(r=>r.json()));
    assert.equal(manifest.display,'standalone');assert.ok(manifest.icons.some(i=>i.purpose==='maskable'));
    for(const i of [...manifest.icons.map(i=>i.src),head.icon])assert.equal(await page.evaluate(u=>fetch(u).then(r=>r.status),i),200,i);
    assert.equal(await page.evaluate(()=>navigator.serviceWorker.ready.then(r=>!!r.active)),true,'service worker active');});
  await step('first-run help is a bottom sheet',async()=>{
    await until(L=>L.state.panel==='help','help');await page.waitForTimeout(600);await shot('01-help');
    const r=await rect(page,'.dl-scroll');const sheet=await page.evaluate(()=>{const r=document.querySelector('.dl-scroll').parentElement.getBoundingClientRect();return {l:r.left,r:r.right,b:r.bottom,t:r.top};});
    assert.ok(sheet.l<=0&&sheet.r>=390&&sheet.b>=844,'full-width sheet at the bottom '+JSON.stringify(sheet));assert.ok(sheet.t>100,'the HUD stays visible above it');assert.ok(r);
    await tap('Let’s build');await until(L=>!L.state.panel&&L.snap.state.help===false&&L.scr==='lab'&&!L.entering,'help closed');
    await page.locator('button[aria-label="Campus"]').tap();await until(L=>L.scr==='campus'&&!L.entering,'campus');});
  await step('iPhone gets the Add to Home Screen hint',async()=>{
    await until(L=>L.renderVals().installOn,'install banner');await shot('02-install');
    await tap('How',{exact:true});await until(L=>L.state.panel==='install','install steps');
    assert.ok(await page.getByText('Add to Home Screen').first().isVisible());
    await page.getByTitle('Close (Esc)').tap();await until(L=>!L.state.panel,'closed');
    await page.getByRole('button',{name:'Close (Esc)'}).first().tap();await until(L=>L.state.installNo,'banner dismissed');
    assert.equal(await page.evaluate(()=>localStorage.getItem('dl-install-no')),'1');});
  await step('a drag pans the campus, a tap on the ground walks and the camera follows',async()=>{
    const before=await L(L=>L.cam.x);await drag(300,470,120,470);await page.waitForTimeout(300);
    const after=await L(L=>({x:L.cam.x,follow:L.follow,scr:L.scr}));
    assert.equal(after.scr,'campus');assert.equal(after.follow,false);assert.ok(after.x<before-100,'panned '+before+' -> '+after.x);await shot('03-panned');
    const target=await L(L=>{for(let x=1;x<60;x+=1)for(let y=1;y<60;y+=1){const d=Math.hypot(x+.5-L.pos.x,y+.5-L.pos.y);if(d<2||d>8||!L.walkable(x+.5,y+.5))continue;const p=L.px(x+.5,y+.5),sx=p.x+L.camX,sy=p.y+L.camY,e=document.elementFromPoint(sx,sy);if(sx>30&&sx<360&&sy>220&&sy<640&&e&&e.tagName==='CANVAS')return {sx,sy,x:x+.5,y:y+.5};}return null;});
    assert.ok(target,'a walkable spot on screen');
    await page.touchscreen.tap(target.sx,target.sy);
    await until(new Function('L',`return L.follow&&Math.hypot(L.pos.x-${target.x},L.pos.y-${target.y})<0.3;`),'walked there, camera following again');});
  await step('the player places a first rack and installs the first GPU with real touches',async()=>{
    assert.equal(await L(L=>L.view.objs.filter(o=>o.k==='rack').length),0);
    await tap('Show me');await until(L=>L.scr==='lab'&&!L.entering,'starter lab');
    await tap('Show me');await until(L=>L.state.panel==='build','starter build');
    await tap('Place',{exact:true});await until(L=>!!L.state.build,'starter placing');
    const p=await cellPoint(L,3,1);await page.touchscreen.tap(p.x,p.y);await page.touchscreen.tap(p.x,p.y);
    await until(L=>L.state.panel==='obj'&&L.view.setupStep===1,'starter rack');
    await tap(/^Add GPU · \d+ free slots$/);await tap(/^30(?:[.,]0)? CC$/);await until(L=>L.view.setupStep===2,'starter GPU');
    await page.getByTitle('Close (Esc)').tap();await until(L=>!L.state.panel,'starter closed');});
  await step('the thumb button starts a shift (goal 1)',async()=>{await tap(/Start shift/);await until(L=>L.view.q>=1&&L.d.shift.active,'shift',15000);});
  await step('the bottom bar switches places and the room fits the screen',async()=>{
    await page.locator('button[aria-label="Campus"]').tap();await until(L=>L.scr==='campus'&&!L.entering,'campus');
    await page.locator('button[aria-label="Lab"]').tap();await until(L=>L.scr==='lab'&&!L.entering&&L.info,'lab');await page.waitForTimeout(700);await shot('04-lab');
    const w=await L(L=>({l:L.off.l+L.camX,r:L.off.l+L.camX+L.info.width,sc:L.sc}));
    assert.ok(w.l>=-1&&w.r<=391,'room inside the screen '+JSON.stringify(w));});
  let placed;
  await step('two taps on a free cell place a rack',async()=>{
    await page.locator('button[aria-label="Build racks, power and cooling"]').tap();await until(L=>L.state.panel==='build','build panel');
    await tap('Place',{exact:true});await until(L=>L.state.build&&L.state.build.kind==='rack'&&!L.state.panel,'placing');
    const cell=await L(L=>{for(let j=0;j<12;j++)for(let i=0;i<12;i++)if(L.DL.canPlace(L.view,i,j,'rack')){const p=L.px(i*2+1,j*2+1),y=p.y+L.camY;if(y>200&&y<560)return {i,j};}return null;});
    assert.ok(cell,'free cell');const p=await cellPoint(L,cell.i,cell.j),n=await L(L=>L.view.objs.length);
    await page.touchscreen.tap(p.x,p.y);await until(L=>L.state.build&&L.state.build.i!=null,'ghost on the cell');
    assert.equal(await L(L=>L.view.objs.length),n,'the first tap only shows where it goes');await shot('05-ghost');
    await page.touchscreen.tap(p.x,p.y);const here=new Function('L',`return L.view.objs.find(o=>o.k==='rack'&&o.i===${cell.i}&&o.j===${cell.j});`);
    await until(L=>!L.state.build,'build mode closed');await until(here,'rack placed on that cell');
    placed=(await L(here)).id;
    await until(L=>L.state.panel==='obj','rack panel');await page.getByTitle('Close (Esc)').tap();await until(L=>!L.state.panel,'closed');});
  await step('a long press lifts an object and a drag drops it on a free cell',async()=>{
    // every object whose own model shows at that point, not hidden by another one or the HUD
    const pick=await L(L=>{for(const s of [...L.state.spots].reverse()){if(!s.oid)continue;const x=s.l+s.w/2+L.camX,y=s.t+s.h*0.75+L.camY,e=document.elementFromPoint(x,y);
      if(!e||e.tagName!=='CANVAS')continue;const hit=L.spotAt({clientX:x,clientY:y},true);if(!hit||hit.id!==s.id)continue;const o=L.obj(s.oid);
      for(let j=0;j<12;j++)for(let i=0;i<12;i++)if((i!==o.i||j!==o.j)&&L.DL.canMove(L.view,o.id,i,j)){const p=L.px(i*2+1,j*2+1),ty=p.y+L.camY;if(ty>200&&ty<560)return {id:o.id,x,y,i,j,tx:p.x+L.camX,ty};}}return null;});
    assert.ok(pick,'a movable object and a free cell on screen');
    await drag(pick.x,pick.y,pick.tx,pick.ty,650);
    await until(L=>!L.state.build,'dropped');await until(new Function('L',`const o=L.obj(${pick.id});return o.i===${pick.i}&&o.j===${pick.j};`),'object moved',8000);
    await shot('06-moved');assert.ok(placed);});
  await step('main island settings have no test tools',async()=>{
    await page.locator('button[aria-label="Settings"]').tap();await until(L=>L.state.panel==='settings','settings');await page.waitForTimeout(500);
    for(const name of [/Unlock Arena/,/^\+\d+ USDG$/,/^10 min$/])assert.equal(await page.getByRole('button',{name}).count(),0,'main island hides test tools');
    await page.getByTitle('Close (Esc)').tap();await until(L=>!L.state.panel,'closed');});
  await step('a tall sheet scrolls with a finger inside it',async()=>{
    await L(L=>L.open('help'));await until(L=>L.state.panel==='help','help');await page.waitForTimeout(500);
    const box=await rect(page,'.dl-scroll');const max=await page.evaluate(()=>{const e=document.querySelector('.dl-scroll');return e.scrollHeight-e.clientHeight;});
    assert.ok(max>40,'help taller than the sheet');const cam=await L(L=>[L.camX,L.camY]);
    await drag(box.l+box.w/2,box.b-40,box.l+box.w/2,box.t+40);await page.waitForTimeout(500);
    assert.ok(await page.evaluate(()=>document.querySelector('.dl-scroll').scrollTop)>40,'the sheet scrolled');
    assert.deepEqual(await L(L=>[L.camX,L.camY]),cam,'scrolling the sheet does not pan the world');
    await page.getByTitle('Close (Esc)').tap();await until(L=>!L.state.panel,'closed');});
  await step('landscape: one top row, places bottom-left, panels on the right',async()=>{
    await page.setViewportSize({width:844,height:390});await until(L=>L.state.land&&L.state.W===844,'landscape');await page.waitForTimeout(600);
    const nav=await page.locator('button[aria-label="Lab"]').boundingBox();assert.ok(nav.x+nav.width<844/2&&nav.y>300,'places bar bottom-left');
    await page.locator('button[aria-label="Profile & account"]').tap();await until(L=>L.state.panel==='profile','profile');await page.waitForTimeout(500);await shot('07-landscape');
    const sheet=await page.evaluate(()=>{const r=document.querySelector('.dl-scroll').parentElement.getBoundingClientRect();return {l:r.left,t:r.top,b:r.bottom};});
    assert.ok(sheet.l>300&&sheet.t<20&&sheet.b<=390,'side panel '+JSON.stringify(sheet));
    await page.getByTitle('Close (Esc)').tap();await page.setViewportSize(PHONE.viewport);await until(L=>!L.state.land&&L.state.W===390&&!L.state.panel,'portrait again');});
  await step('M7.1: a raid on a bot lab from the phone: the army bar fits, a drag pans the lab, taps land robots',async()=>{
    // test-only, in the server's own database: this farm's model reaches the Arena (level 3)
    const db=game.api.store.db,id=await L(L=>L.snap.account.id),body=JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(id).body);
    body.tp=18000;db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(body),id);
    await page.reload();await until(L=>!L.state.loading&&L.snap&&L.scene&&L.d.ai.level>=2,'arena open');
    await L(L=>{L.closePanel();L.open('camp');});await until(L=>L.state.panel==='camp'&&L.raidsData&&L.raidsData.botsLeft===3,'raid board');
    await page.getByRole('button',{name:/Attack! Find a base/}).first().tap();
    // the first raid of an account shows the raid walkthrough once; skipping it starts the raid
    await tap('Skip',{exact:true});await until(L=>L.bsim&&L.blab&&L.bsim.phase==='scout','breach screen');const plan=await L(L=>L.view.match.raid.plan);await page.waitForTimeout(500);await shot('10-breach-scout');
    for(const k of ['scrap','radio','loader','drone','emp']){const r=await rect(page,`[data-unit="${k}"]`);assert.ok(r&&r.l>=0&&r.r<=390&&r.b<=844&&r.h>=44,'army button '+k+' '+JSON.stringify(r));}
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390,'no sideways scroll');
    const pan=await L(L=>L.blab.pan);assert.ok(pan>0,'the lab is wider than the phone');const c=await rect(page,'[data-breach] canvas');
    await drag(c.w/2,c.h/2,c.w/2+120,c.h/2);await until(L=>L.brPan()>40,'drag pans the lab');assert.equal(await L(L=>L.bsim.phase),'scout','a drag lands nothing');
    const cells=await L(L=>{const m=L.bsim,o=[];for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(L.DL.deployable(m,i,j)){const p=L.brPoint(i,j);if(p.x>20&&p.x<370&&p.y>140&&p.y<700)o.push([i,j]);}return o;});
    assert.ok(cells.length>=3,'cells to land on: '+cells.length);
    const land=async([i,j])=>{const p=await L(`L=>L.brPoint(${i},${j})`);await page.touchscreen.tap(p.x,p.y);await page.waitForTimeout(260);};
    await page.locator('[data-unit="loader"]').tap();await land(cells[0]);await until(L=>L.bsim.phase==='battle'&&L.bsim.u.length===1,'first robot');
    await page.locator('[data-unit="radio"]').tap();await land(cells[cells.length-1]);await page.locator('[data-unit="scrap"]').tap();
    for(let n=0;n<40&&(await L(L=>L.bsim.army.camp.scrap))>0;n++)await land(cells[n%cells.length]);
    await page.locator('[data-unit="emp"]').tap();await land(cells[1]);await page.waitForTimeout(1500);await shot('11-breach-battle');
    await until(L=>L.bsim.done&&L.snap.state.match&&L.snap.state.match.settled,'breach over',130000);
    const res=await L(L=>L.bsim.res);await until(`L=>L.view.match.raid.loot===${Math.floor(plan*res.share)}`,'loot paid');
    await page.waitForTimeout(400);await shot('12-breach-result');assert.ok(await page.locator('[data-breach-result]').isVisible(),'result card');
    await tap('Close',{exact:true});await until(L=>!L.view.match,'back from the raid');});
}catch(error){errors.push('FAILED: '+(error.stack||error.message));await A.shot('zz-failure').catch(()=>{});}
finally{await browser.close();await game.close();await rm(dir,{recursive:true,force:true});}
console.log(JSON.stringify({steps,errors},null,1));
if(errors.length)process.exitCode=1;
