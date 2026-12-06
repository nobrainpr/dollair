/** Feedback regression: MAIN has no demo fallback, daily claim persists, phone
 * seller is compact, and the existing sheets work at 320/390px and in landscape.
 * Chrome touch emulation; no real wallet, network purchase or physical phone. */
import path from 'node:path';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {startGame} from '../../tools/server/server.mjs';

const {chromium}=await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE??'node_modules/playwright-core','index.mjs')).href);
const out=path.resolve(process.argv[2]??'work/verification/feedback/ui');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'dl-feedback-ui-'));
const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite')});
const browser=await chromium.launch({headless:true,...(process.env.CHROME?{executablePath:process.env.CHROME}:{})});
const errors=[],results=[];
const logic=(page,fn)=>page.evaluate(`(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;return (${fn})(f.stateNode.logic)})()`);
async function until(page,fn,label){for(let n=0;n<100;n++){try{if(await logic(page,fn))return;}catch{}await page.waitForTimeout(150);}throw Error(label);}
const shot=(page,name)=>page.screenshot({path:path.join(out,name+'.png')});
try {
  // Reconstruction from the starting Git commit, on an isolated test database.
  // These are baseline screenshots, not a claim about the deployed service.
  const before=execFileSync('git',['show','37b6ac0:web/DOLLAIR Game.dc.html'],{encoding:'utf8'});
  const old=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const oldPage=await old.newPage();
  await oldPage.route(new URL('/play',game.url).href,route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:before}));
  await oldPage.goto(new URL('/play',game.url).href);await oldPage.getByRole('button',{name:'Got it',exact:true}).click();
  await logic(oldPage,L=>L.enter('shop'));await until(oldPage,L=>L.scr==='shop'&&!L.entering,'old shop');await oldPage.waitForTimeout(600);await shot(oldPage,'before-shop-390');
  await logic(oldPage,L=>L.open('daily'));await oldPage.waitForTimeout(400);await shot(oldPage,'before-daily-390');await old.close();

  for(const viewport of [{width:1440,height:900},{width:390,height:844},{width:320,height:740},{width:844,height:390}]) {
    const mobile=viewport.width<1000,tag=String(viewport.width);
    const context=await browser.newContext({viewport,isMobile:mobile,hasTouch:mobile});const page=await context.newPage();
    page.on('pageerror',e=>errors.push(tag+': '+e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(tag+': '+m.text());});
    await page.goto(new URL('/play',game.url).href);await until(page,L=>L.state.panel==='help'&&!L.state.loading,'short help');
    await shot(page,'after-start-'+tag);
    assert.equal(await logic(page,L=>L.view.objs.some(o=>o.k==='rack')),false);
    assert.equal(await page.getByRole('button',{name:'Let’s build',exact:true}).count(),1);
    assert.equal(await page.getByRole('button',{name:'Season',exact:true}).count(),0);
    await page.getByTitle('Close (Esc)').click();await until(page,L=>!L.state.panel,'closed');
    await logic(page,L=>L.enter('shop'));await until(page,L=>L.scr==='shop'&&!L.entering&&L.payMode==='unconfigured','main shop');
    await page.waitForTimeout(1200);
    assert.equal(await logic(page,L=>L.demoShop()),false);
    assert.equal(await logic(page,L=>L.renderVals().miraScale),mobile?2:4);
    assert.equal(await logic(page,L=>L.renderVals().ethText),'—');
    await shot(page,'after-shop-'+tag);
    await logic(page,L=>L.open('packs'));await until(page,L=>L.state.panel==='packs','packs');
    const buy=page.getByRole('button',{name:'4.99 USDG',exact:true});assert.equal(await buy.count(),1);assert.equal(await buy.isEnabled(),true);
    await buy.click();await until(page,L=>L.state.toasts.some(t=>JSON.stringify(t).includes('not configured')),'honest unconfigured notice');
    assert.equal(await logic(page,L=>!!L.view.packs.garage),false);
    assert.equal(await page.getByText(/Demo mode/).count(),0);
    await logic(page,L=>L.open('daily'));await page.getByRole('button',{name:'Claim 50 CC',exact:true}).click();
    await until(page,L=>L.snap.state.daily.total===1,'daily claim');
    await page.waitForTimeout(4500);
    assert.ok((await logic(page,L=>L.snap.state.cc))>=350);
    assert.equal(await page.getByRole('button',{name:'Claimed today',exact:true}).count(),1);
    await shot(page,'after-daily-'+tag);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),viewport.width);
    const sheet=await page.locator('.dl-scroll').boundingBox();assert.ok(sheet&&sheet.x>=-3&&sheet.x+sheet.width<=viewport.width+3);
    // Keyboard close remains available on the same sheet.
    await page.keyboard.press('Escape');await until(page,L=>!L.state.panel,'keyboard close');
    await page.reload();await until(page,L=>!L.state.loading&&L.snap,'reload');
    assert.equal(await logic(page,L=>L.snap.state.daily.total),1);
    await logic(page,L=>L.open('daily'));assert.equal(await page.getByRole('button',{name:'Claim 50 CC',exact:true}).count(),0);
    results.push({viewport,mode:'unconfigured',dailyClaims:1,sellerScale:mobile?2:4});await context.close();
  }
  assert.deepEqual(errors,[]);await writeFile(path.join(out,'results.json'),JSON.stringify({passed:true,results,errors},null,2));
  console.log(JSON.stringify({passed:true,results,errors,out},null,2));
} catch(e) {console.error(e);console.error(JSON.stringify({errors}));process.exitCode=1;}
finally {await browser.close();await game.close();await rm(dir,{recursive:true,force:true});}
