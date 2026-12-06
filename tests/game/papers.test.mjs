import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {POOL} from '../../src/dollair-lab/pool.js';
import {catalogue,RULES,usdgOf} from '../../src/dollair-lab/catalog.js';
import {mapPath,PAPERS} from '../../tools/server/server.mjs';

// The papers quote the live rules. When a rule changes, this test points at the paper to update.
const read=async name=>readFile(mapPath('/'+name),'utf8');
const article=(html,lang)=>{const m=html.match(new RegExp(`<article data-l="${lang}">([\\s\\S]*?)</article>`));assert.ok(m,`${lang} article`);return m[1];};

test('every paper has one English article, the contact and links to the others', async () => {
  for(const name of PAPERS){
    const html=await read(name);
    assert.doesNotMatch(html,/[\u0400-\u04ff]/,`${name}: English only`);
    for(const lang of ['en']){
      const body=article(html,lang),ids=[...body.matchAll(/<h2 id="([^"]+)"/g)].map(m=>m[1]);
      assert.ok(ids.length>=8,`${name} ${lang}: sections`);
      assert.ok(ids.every(id=>id.startsWith(lang+'-')),`${name} ${lang}: section ids carry the language`);
      assert.equal(new Set(ids).size,ids.length,`${name} ${lang}: unique ids`);
      assert.match(body,/dollairapp@proton\.me/);
    }
    for(const other of PAPERS)if(other!==name)assert.match(html,new RegExp(`href="/${other}"`));
    assert.match(html,/<script src="\/papers\/papers\.js"><\/script>/);
  }
});

test('in-page links point at sections that exist in the same language', async () => {
  const pages=Object.fromEntries(await Promise.all(PAPERS.map(async n=>[n,await read(n)])));
  for(const [name,html] of Object.entries(pages))for(const lang of ['en']){
    for(const [,page,id] of article(html,lang).matchAll(/href="(\/\w+)?#([\w-]+)"/g)){
      const target=page?pages[page.slice(1)]:html;
      assert.ok(target,`${name}: ${page} is a paper`);
      assert.ok(id.startsWith(lang+'-'),`${name} ${lang}: #${id} stays in the language`);
      assert.match(target,new RegExp(`id="${id}"`),`${name}: #${id} exists`);
    }
  }
});

test('the whitepaper quotes the current pool rules and shop prices', async () => {
  const html=await read('whitepaper'),en=article(html,'en');
  assert.match(en,new RegExp(POOL.total.toLocaleString('en-US')+' \\$DOLLAIR'));
  assert.match(en,new RegExp(`halves every ${POOL.halfLifeDays} days`));
  assert.match(en,new RegExp(`at most ${POOL.maxShare*100}% of a block`));
  assert.match(en,new RegExp(`Every ${POOL.blockSeconds} seconds`));
  assert.match(en,new RegExp(`\\+${POOL.refShare*100}% of each qualified friend`));
  assert.match(en,new RegExp(`first ${POOL.refBindHours} hours`));
  assert.match(en,new RegExp(`asks for ${RULES.off*100}% of that rate`));
  assert.match(en,new RegExp(`starts with ${RULES.startCc} CC`));
  assert.match(en,new RegExp(`${RULES.dailyCc} CC once a day`));
  assert.match(en,new RegExp(`up to ${RULES.offlineRealH} real hours`));
  assert.match(en,new RegExp(`up to \\+${catalogue.mining.hwMax*100}% at ASI`));
  const rates=[...en.matchAll(/<div class="bar-cell"><span[^>]*><\/span><em>([\d.]+)<\/em>/g)].map(m=>Number(m[1]));
  assert.deepEqual(rates,catalogue.mining.rates,'AI level rates');
  const prices=[...catalogue.packs,...catalogue.upgrades,...catalogue.skins].filter(x=>x.p>0&&!x.careDays&&!x.count).map(x=>usdgOf(x.p).toFixed(2));
  // M10 renewal prices are shown in the owned robot's window only.
  assert.equal(prices.length,21+catalogue.consumables.length);assert.match(en,/Repair all racks/);assert.match(en,/Fortune wheels/);assert.match(en,/Permafrost base/);assert.match(en,/Limited GPU series S1/);assert.match(en,/Genesis Lab/);assert.match(en,/7 real days/);assert.match(en,/Season pass/);
  assert.match(en,new RegExp(`Choose 1–${catalogue.shieldBundleMax} shields in one purchase`));
  assert.match(en,/24 hours × 30 = 30 days/);assert.match(en,/149\.70/);
  assert.match(en,/Starter offer/);
  for(const price of prices)assert.match(en,new RegExp(`\\b${price.replace('.','\\.')}\\b`),`price ${price}`);
  for(const price of new Set(catalogue.unlocks.map(x=>usdgOf(x.p).toFixed(2))))assert.match(en,new RegExp(`\\b${price.replace('.','\\.')}\\b`),`progression price ${price}`);
});


test('landing and papers share one same-tab header and the same navigation runtime', async () => {
  const routes = ['/', ...PAPERS.map(name => '/' + name)];
  let canonical = null;
  for (const route of routes) {
    const html = await readFile(mapPath(route), 'utf8');
    const header = html.match(/<header class="bar">[\s\S]*?<\/header>/)?.[0];
    assert.ok(header, route + ': site header');
    const normalized = header.replace(/ aria-current="page"/g, '');
    canonical ??= normalized;
    assert.equal(normalized, canonical, route + ': exact common header, including brand and navigation');
    const active = header.match(/<a href="([^"]+)"[^>]*aria-current="page"/);
    assert.equal(active?.[1], route, route + ': active navigation item');
    for (const link of header.matchAll(/<a\b[^>]+>/g)) assert.match(link[0], /target="_self"/, route + ': normal click stays in the tab');
    assert.match(html, /href="\/papers\/papers\.css"/);
    assert.match(html, /href="\/landing\/landing\.css"/);
    assert.equal([...html.matchAll(/id="site-content"/g)].length, 1, route + ': one replaceable content area');
    assert.ok(html.indexOf('id="site-content"') > html.indexOf('</header>'), route + ': header is outside the replaced content');
    assert.match(html, /<script src="\/papers\/papers\.js"(?: defer)?><\/script>/);
    assert.doesNotMatch(html, /<script src="\/landing\/landing\.js"/);
  }
});

test('the game, the site and the catalogue are English only', async () => {
  const files=['DOLLAIR Game.dc.html','landing/index.html','landing/early-access.js','landing/landing.js','papers/papers.js','voxel.js'];
  for(const file of files)assert.doesNotMatch(await readFile(new URL('../../web/'+file,import.meta.url),'utf8'),/[Ѐ-ӿ]/,file);
  assert.doesNotMatch(JSON.stringify(catalogue),/[Ѐ-ӿ]/,'catalogue');
});
