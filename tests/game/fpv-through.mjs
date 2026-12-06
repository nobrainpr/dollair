/** Focused FPV browser QA. Isolated SQLite + test-only account seeding, real HTTP and canvas taps.
 * PLAYWRIGHT_CORE=<playwright-core path> node tests/game/fpv-through.mjs [output directory]
 * Phone checks emulate touch/viewports; they are not measurements on a physical phone. */
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {startGame} from '../../tools/server/server.mjs';
import {catalogue as C,validateState} from '../../src/dollair-lab/domain.js';

const {chromium}=await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE??'node_modules/playwright-core','index.mjs')).href);
const out=path.resolve(process.argv[2]??'work/fpv');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'dollair-fpv-'));
const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite'),testSpeeds:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROME?{executablePath:process.env.CHROME}:{})});
const errors=[],checks=[];
const page=await browser.newPage({viewport:{width:1440,height:900},hasTouch:true});
page.on('pageerror',e=>errors.push(e.message));
const L=fn=>page.evaluate(`(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;return (${fn})(f.stateNode.logic);})()`);
async function until(fn,label,ms=20000){const start=Date.now();while(Date.now()-start<ms){try{if(await L(fn))return;}catch{}await page.waitForTimeout(100);}throw Error('Timed out: '+label);}
async function tap(x,y){await page.touchscreen.tap(x,y);}
async function seed(){const id=await L(L=>L.snap.account.id),db=game.api.store.db,s=JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(id).body);
  s.setupStep=2;s.help=false;s.flags.tutRaid=true;s.flags.tutChess=true;s.tp=C.ai[4].tp;s.cc=1e5;s.nextIncidentAt=null;
  s.army.auto=false;s.army.q=[];for(const k of Object.keys(C.breach.units))s.army.camp[k]=0;
  Object.assign(s.army.camp,{scrap:4,loader:1,pilot:2});s.army.spells=['emp','fpv'];validateState(s);
  db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(s),id);
  await page.reload();await until(L=>!L.state.loading&&L.snap&&L.view.army.camp.pilot===2,'seeded account');
}
async function slots(a,b){await page.locator('[data-spell-slot="0"]').selectOption(a);await until(new Function('L',`return L.view.army.spells[0]===${JSON.stringify(a)}`),'first slot');
  await page.locator('[data-spell-slot="1"]').selectOption(b);await until(new Function('L',`return L.view.army.spells[1]===${JSON.stringify(b)}`),'second slot');}
async function start(){await L(L=>L.run('raid.start',{find:true}));await until(L=>L.bsim&&L.blab&&!L.bsim.done,'raid screen');}
async function leave(){await L(L=>L.brSend('raid.surrender',{}));await until(L=>L.view.match?.done,'surrender');await L(L=>L.run('arena.end'));await until(L=>!L.view.match,'raid closed');}
try{
  await page.goto(new URL('/play?nosw',game.url).href);await until(L=>!L.state.loading&&L.snap&&L.scene,'loaded');await L(L=>L.run('demo.unlockArena'));await seed();
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:width===1440?900:844});await L(L=>L.open('camp'));await page.locator('[data-spell-slot="0"]').waitFor();
    await slots('emp','emp');await slots('fpv','fpv');await slots('emp','fpv');
    assert.deepEqual(await L(L=>L.view.army.spells),['emp','fpv']);
    const slotBox=await page.locator('[data-spell-slot="0"]').evaluate(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height,width:innerWidth};});assert.ok(slotBox.left>=0&&slotBox.right<=slotBox.width&&slotBox.height>=30,JSON.stringify({width,slotBox}));
    await L(L=>L.open('factory'));await page.locator('.dl-hangar-choice[data-unit="pilot"]').click();
    assert.equal(await page.locator('[data-factory-unit="pilot"]').count(),1);assert.ok((await page.locator('[data-factory-unit="pilot"]').innerText()).includes('Drone operator'));
    assert.ok(await page.locator('[data-factory-unit="pilot"] img').first().evaluate(e=>e.complete&&e.naturalWidth>0));
    await L(L=>L.closePanel());await start();
    const visible=await page.locator('[data-breach] .dl-army-card').evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return {unit:e.dataset.unit,ok:r.left>=-1&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1};}));
    assert.ok(visible.every(x=>x.ok),JSON.stringify({width,visible}));assert.ok(visible.some(x=>x.unit==='fpv')&&visible.some(x=>x.unit==='pilot'));
    await page.locator('[data-breach] [data-unit="fpv"]').click();
    const target=await L(L=>{const o=L.bsim.ms.find(o=>o.k==='holo'),p=L.brPoint(o.i,o.j);return {...p,hp:o.hp,id:o.id};});
    await tap(target.x,target.y);await until(L=>L.view.match.army.fpv===0,'FPV cast');
    await until(new Function('L',`return L.view.match.ms.find(o=>o.id===${target.id}).hp<${target.hp}`),'FPV hit');
    if(width===1440){
      await page.locator('[data-breach] [data-unit="pilot"]').click();
      const p=await L(L=>{for(let j=0;j<L.bsim.D;j++)for(let i=0;i<L.bsim.W;i++)if(L.DL.deployable(L.bsim,i,j)){const p=L.brPoint(i,j);if(p.x>40&&p.x<L.state.ww-40&&p.y>180&&p.y<650)return p;}return L.brPoint(0,0);});
      await tap(p.x,p.y);await until(L=>L.view.match.u.some(u=>u.k==='pilot'),'operator deployment');
      const launch=await L(L=>L.view.match.u.find(u=>u.k==='pilot').pt);await until(new Function('L',`return L.view.match.u.some(u=>u.k==='pilot'&&u.pt>${launch})`),'operator first launch',22000);
      checks.push('real HTTP: FPV flight/hit and operator first 15-second launch');
    }
    checks.push(`${width}px: both slot selectors, pilot factory art, all army buttons in bounds, touch target and FPV damage`);
    await leave();
  }
  await page.setViewportSize({width:1440,height:900});await start();await page.locator('[data-breach] [data-unit="fpv"]').click();await until(L=>L.brUnit==='fpv'&&L.breachVals().units.find(u=>u.k==='fpv').on,'FPV selected');await page.waitForTimeout(150);
  await page.screenshot({path:path.join(out,'final-desktop.png')}); // the single final evidence screenshot
  assert.deepEqual(errors,[]);
  await writeFile(path.join(out,'browser.json'),JSON.stringify({checks,errors,phone:'touch/viewport emulation; no physical device',data:'temporary SQLite, test-only seeded account; no live data'},null,2)+'\n');
  console.log(JSON.stringify({checks:checks.length,errors:errors.length,screenshot:'final-desktop.png'}));
}finally{await browser.close();await game.close();await rm(dir,{recursive:true,force:true});}
