/** Local disposable database; real UI buttons + API. Phone checks emulate touch, not a physical device.
 * PLAYWRIGHT_CORE=/path/to/playwright-core CHROME=/path/to/chromium node tests/game/army-through.mjs [outDir] */
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {startGame} from '../../tools/server/server.mjs';
import * as D from '../../src/dollair-lab/domain.js';

const {chromium}=await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE??'node_modules/playwright-core','index.mjs')).href);
const out=path.resolve(process.argv[2]??'work/game/army-through');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'dollair-army-'));
const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite'),testSpeeds:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROME?{executablePath:process.env.CHROME}:{})});
const errors=[],results=[];
try{
 for(const width of [1440,390,320]){
  const mobile=width<500,context=await browser.newContext({viewport:{width,height:mobile?844:900},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1});
  // Test-only fixture: all kinds unlocked, only six mini-bots ready; isolated SQLite.
  const session=await (await context.request.get(new URL('/api/lab/session',game.url).href)).json();assert.ok(session.ok);
  const id=session.value.account.id,db=game.api.store.db,s=JSON.parse(db.prepare('SELECT body FROM lab_states WHERE account_id=?').get(id).body);
  s.tp=D.catalogue.ai[9].tp;s.cc=1e6;s.help=false;s.setupStep=2;s.q=9;s.flags.tutRaid=true;s.army.auto=false;s.army.q=[];
  for(const k in s.army.camp)s.army.camp[k]=k==='scrap'?6:0;
  D.validateState(s);db.prepare('UPDATE lab_states SET body=? WHERE account_id=?').run(JSON.stringify(s),id);
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  const L=fn=>page.evaluate(`(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;return (${fn})(f.stateNode.logic);})()`);
  const until=async(fn,label)=>{const end=Date.now()+15000;while(Date.now()<end){try{if(await L(fn))return;}catch{}await page.waitForTimeout(100);}throw Error('Timed out: '+label);};
  const click=async locator=>{if(mobile)await locator.tap();else await locator.click();};
  await page.goto(new URL('/play',game.url).href);await until(L=>!L.state.loading&&L.scene,'load');
  await L(L=>L.open('camp'));
  const board=page.getByRole('region',{name:'Army for the next raid'}),card=k=>board.locator('[data-loadout-unit="'+k+'"]');
  await board.waitFor();assert.equal(await board.locator('[data-loadout-unit]').count(),9);
  assert.ok(await card('loader').locator('img').evaluate(img=>img.complete&&img.naturalWidth>0),'native portrait loads without ready stock');
  await click(card('scrap'));await click(board.getByRole('button',{name:'Replace group of Mini-bot',exact:true}));
  await click(board.getByRole('button',{name:'Replace with Bulldozer',exact:true}));
  await until(L=>!L.armySaving&&L.view.army.deck?.loader===1&&L.view.army.camp.loader===1,'instant replacement with an absent type');
  assert.equal(await L(L=>L.DL.armyStatus(L.view).places),6,'ready places conserved');
  await click(card('loader'));await click(board.getByRole('button',{name:'Add one Bulldozer',exact:true}));
  await until(L=>!L.armySaving&&L.view.army.deck?.loader===2&&L.view.army.q.includes('loader'),'missing robot automatically queued');
  assert.equal(await L(L=>L.view.army.auto),true);assert.equal(await L(L=>L.DL.armyStatus(L.view).selected.loader),1);
  await page.reload();await until(L=>!L.state.loading&&L.scene,'reload');await L(L=>L.open('camp'));
  assert.equal(await L(L=>L.view.army.deck.loader),2,'server persists desired quantities, including missing robots');
  assert.equal(await L(L=>L.view.army.q.filter(k=>k==='loader').length),1);
  await click(board.getByRole('button',{name:'Clear deck',exact:true}));await until(L=>!L.armySaving&&L.DL.armyStatus(L.view).deckPlaces===0,'empty');
  assert.ok(await board.getByRole('button',{name:'Choose fighters for the raid',exact:true}).isDisabled());
  assert.equal(await L(L=>L.view.army.q.length),0,'obsolete jobs removed');
  await click(card('scrap'));await click(board.getByRole('button',{name:'Add one Mini-bot',exact:true}));await until(L=>!L.armySaving&&L.view.army.deck?.scrap===1,'one selected');
  const readyBefore=await L(L=>L.DL.armyStatus(L.view).places);
  await click(board.getByRole('button',{name:'Attack! Find a base',exact:true}));await until(L=>L.view.match?.mode==='breach','real raid');
  assert.equal(await L(L=>L.view.match.army.max),1);
  await L(L=>L.run('raid.next',{}));assert.equal(await L(L=>L.view.match.army.max),1);
  await L(L=>L.run('raid.surrender',{}));await L(L=>L.run('arena.end',{}));await L(L=>L.open('camp'));
  assert.equal(await L(L=>L.DL.armyStatus(L.view).places),readyBefore,'survivors come back once');
  await click(board.getByRole('button',{name:'Default deck',exact:true}));await until(L=>!L.armySaving&&L.DL.armyStatus(L.view).deckPlaces===L.DL.armyCap(L.view),'default deck');
  // Measure the panel and all controls; clipped vertical content must scroll, never escape horizontally.
  const geometry=await board.evaluate(el=>{const p=el.closest('[data-window]'),sc=el.closest('.dl-scroll'),r=el.getBoundingClientRect();return{left:r.left,right:r.right,width:innerWidth,scrollWidth:sc.scrollWidth,clientWidth:sc.clientWidth,panelBottom:p.getBoundingClientRect().bottom,minButton:Math.min(...[...el.querySelectorAll('button')].map(b=>b.getBoundingClientRect().height))};});
  assert.ok(geometry.left>=-1&&geometry.right<=width+1,JSON.stringify(geometry));assert.ok(geometry.scrollWidth<=geometry.clientWidth+1,JSON.stringify(geometry));assert.ok(geometry.minButton>=43,JSON.stringify(geometry));
  results.push({width,touchEmulated:mobile,geometry,checks:['all nine types without stock','instant replacement','ready places conserved','automatic missing queue','reload persistence','empty guard','obsolete queue removed','selected raid','next base','return without duplication','default deck']});
  if(width===320){await board.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'final-phone-320.png')});}
  await context.close();
 }
 assert.deepEqual(errors,[]);await writeFile(path.join(out,'results.json'),JSON.stringify({results,errors},null,2)+'\n');console.log('PASS: army UI, server and layout at 1440 / 390 / 320 px');
}finally{await browser.close();await game.close();await rm(dir,{recursive:true,force:true});}
