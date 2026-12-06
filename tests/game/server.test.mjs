import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {link,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {tmpdir} from 'node:os';
import {startGame,mapPath,clientBuild,LAB_MODULES,GAME_FONT_FILES} from '../../tools/server/server.mjs';

const call=(port,{method='GET',path:url='/',headers={},body}={})=>new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port,path:url,method,headers},res=>{
    const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{
      const bytes=Buffer.concat(chunks);resolve({status:res.statusCode,headers:res.headers,body:bytes.toString('utf8'),bytes});
    });
  });
  req.on('error',reject);if(body)req.write(body);req.end();
});

test('the API proxy terminates a truncated upstream response instead of waiting for the client timeout', {timeout:10000}, async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'game-truncated-'));
  const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite')});
  t.after(async()=>{game.api.server.closeAllConnections();game.server.closeAllConnections();await game.close();await rm(dir,{recursive:true,force:true});});
  let cut;
  game.api.server.removeAllListeners('request');
  game.api.server.on('request',(_req,res)=>{res.writeHead(200,{'Content-Type':'text/plain'});res.write('partial');cut=()=>res.destroy();});
  const response=await fetch(game.url+'api/lab/health',{signal:AbortSignal.timeout(2000)});
  assert.equal(response.status,200);
  const reader=response.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value),'partial');
  cut();
  await assert.rejects(reader.read(),error=>error.name!=='TimeoutError'&&error.name!=='AbortError','the proxy must close the incomplete response itself');
  assert.equal((await fetch(game.url)).status,200,'the front server remains healthy');
});

test('disconnecting a proxy client closes its outstanding upstream request', {timeout:10000}, async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'game-disconnect-'));
  const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite')});
  let timer,client;
  t.after(async()=>{clearTimeout(timer);client?.destroy();game.api.server.closeAllConnections();game.server.closeAllConnections();await game.close();await rm(dir,{recursive:true,force:true});});
  let received,closed;
  const started=new Promise(resolve=>{received=resolve;}),ended=new Promise(resolve=>{closed=resolve;});
  game.api.server.removeAllListeners('request');
  game.api.server.on('request',(_req,res)=>{res.on('close',closed);received();});
  client=http.get(game.url+'api/lab/health');client.on('error',()=>{});
  await started;
  client.destroy();
  await Promise.race([ended,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('upstream still open after client disconnect')),2000);})]);
  clearTimeout(timer);
});

test('only whitelisted files are served', () => {
  assert.match(mapPath('/'), /landing[\\/]index\.html$/);
  assert.equal(mapPath('/index.html'),mapPath('/'));
  assert.match(mapPath('/play'), /DOLLAIR Game\.dc\.html$/);
  assert.equal(mapPath('/DOLLAIR Game.dc.html'),mapPath('/play'));
  assert.match(mapPath('/landing/landing.css'), /landing[\\/]landing\.css$/);
  assert.match(mapPath('/landing/landing.js'), /landing[\\/]landing\.js$/);
  for(const url of ['/landing/index.html','/landing/unknown.js','/landing/server.mjs','/landing/../support.js','/landing/../../package.json'])assert.equal(mapPath(url),null);
  assert.match(mapPath('/lab/domain.js'), /src[\\/]dollair-lab[\\/]domain\.js$/);
  assert.equal(mapPath('/lab/../../server/store.mjs'), null);
  assert.equal(mapPath('/lab/index.mjs'), null);
  assert.equal(mapPath('/lab/0123456789ab/domain.js'),mapPath('/lab/domain.js'));assert.equal(mapPath('/lab/0123456789ab/index.mjs'),null);assert.equal(mapPath('/lab/xyz/domain.js'),null);
  assert.match(mapPath('/vendor/ethers.umd.min.js'), /server[\\/]node_modules[\\/]ethers[\\/]dist[\\/]ethers\.umd\.min\.js$/);
  assert.equal(mapPath('/vendor/ethers.js'), null);
  assert.match(mapPath('/vendor/walletconnect.js'), /server[\\/]vendor[\\/]walletconnect\.js$/);
  assert.equal(mapPath('/vendor/walletconnect-entry.mjs'), null);
  assert.equal(mapPath('/audio/../../.env'), null);
  assert.equal(mapPath('/assets/../../package.json'), null);
  assert.equal(mapPath('/server/dollair-lab/store.mjs'), null);
  assert.match(mapPath('/manifest.webmanifest'), /web[\\/]manifest\.webmanifest$/);
  assert.match(mapPath('/sw.js'), /web[\\/]sw\.js$/);
  assert.match(mapPath('/assets/app/icon-192.png'), /icon-192\.png$/);
  assert.equal(mapPath('/lab/sw.js'), null);
  assert.match(mapPath('/whitepaper'), /web[\\/]papers[\\/]whitepaper\.html$/);
  assert.match(mapPath('/terms'), /papers[\\/]terms\.html$/);
  assert.match(mapPath('/privacy'), /papers[\\/]privacy\.html$/);
  assert.match(mapPath('/papers/papers.css'), /papers[\\/]papers\.css$/);
  assert.equal(mapPath('/papers/whitepaper.html'), null);
  assert.equal(mapPath('/terms.html'), null);
  assert.equal(mapPath('/papers/../package.json'), null);
});

test('production mode separates landing and exact game bytes while keeping the API origin-locked', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'game-server-'));
  const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite'),publicOrigin:'https://game.example'});
  const port=game.server.address().port,host={Host:'game.example'};
  try {
    assert.equal((await call(port,{headers:{Host:'evil.example'}})).status,403);
    const page=await call(port,{headers:host});
    assert.equal(page.status,200);assert.match(page.body,/data-dollair-landing/);
    assert.doesNotMatch(page.body,/data-dc-script/);assert.equal(page.headers['set-cookie'],undefined);
    assert.equal((await call(port,{path:'/index.html',headers:host})).body,page.body);
    for(const name of ['landing.css','landing.js','motion-14.3.0.js','site-motion.js']){
      const asset=await call(port,{path:'/landing/'+name,headers:host});
      assert.equal(asset.status,200);assert.equal(asset.headers['set-cookie'],undefined);
      assert.match(asset.headers['content-type'],name.endsWith('.css')?/text\/css/:/javascript/);
    }
    for(const url of ['/landing/index.html','/landing/unknown.js','/landing/../../server/dollair-lab/store.mjs'])assert.equal((await call(port,{path:url,headers:host})).status,404);
    assert.equal(game.api.store.db.prepare('SELECT count(*) AS count FROM accounts').get().count,0,'landing and static requests create no account');
    const gameBytes=await readFile(mapPath('/play'));
    for(const url of ['/play','/DOLLAIR%20Game.dc.html']){
      const playable=await call(port,{path:url,headers:host});
      assert.equal(playable.status,200);assert.match(playable.body,/data-dc-script/);
      assert.deepEqual(playable.bytes,Buffer.from(gameBytes.toString('utf8').replace('__DOLLAIR_BUILD__',game.build)),'the game source bytes are preserved but for the build in its module addresses');
      assert.match(playable.body,new RegExp("build = '"+game.build+"'"));
    }
    const redirect=await call(port,{path:'/play/?ref=code%2B42&from=x',headers:host});
    assert.equal(redirect.status,308);assert.equal(redirect.headers.location,'/play?ref=code%2B42&from=x');
    assert.equal((await call(port,{method:'HEAD',path:'/play/?ref=head',headers:host})).headers.location,'/play?ref=head');
    const fingerprint=createHash('sha256').update(gameBytes);
    for(const url of ['/voxel.js','/atmosphere.js'])fingerprint.update(await readFile(mapPath(url)));
    for(const name of LAB_MODULES)fingerprint.update(await readFile(mapPath('/lab/'+name)));
    for(const name of GAME_FONT_FILES){
      const url='/assets/fonts/'+name,asset=await call(port,{path:url,headers:host});
      const bytes=await readFile(mapPath(url));
      assert.equal(asset.status,200);assert.deepEqual(asset.bytes,bytes);
      assert.match(asset.headers['content-type'],name.endsWith('.woff2')?/font\/woff2/:/text\/css/);
      fingerprint.update(bytes);
    }
    for(const url of ['/assets/fonts/unknown.woff2','/assets/fonts/../game.css','/assets/fonts/pressstart-OFL.txt'])assert.equal(mapPath(url),null);
    assert.equal(game.build,fingerprint.digest('hex').slice(0,12),'the build hashes game bytes, runtime modules and local fonts, independently of the landing');
    assert.equal((await call(port,{path:'/lab/domain.js',headers:host})).status,200);
    // the page loads its modules under this build's address, past any browser cache of an older deploy
    const versioned=await call(port,{path:'/lab/'+game.build+'/domain.js',headers:host});assert.equal(versioned.status,200);assert.match(versioned.body,/WHEEL/);
    assert.equal((await call(port,{path:'/lab/'+game.build+'/../../package.json',headers:host})).status,404);
    for(const name of ['whitepaper','terms','privacy']){
      const paper=await call(port,{path:'/'+name,headers:host});
      assert.equal(paper.status,200);assert.match(paper.headers['content-type'],/text\/html/);assert.match(paper.body,/<article data-l="en">/);
    }
    const css=await call(port,{path:'/papers/papers.css',headers:host});
    assert.equal(css.status,200);assert.match(css.headers['content-type'],/text\/css/);
    const walletBundle=await call(port,{path:'/vendor/walletconnect.js',headers:host});
    assert.equal(walletBundle.status,200);assert.match(walletBundle.headers['content-type'],/javascript/);assert.match(walletBundle.body,/DollairWalletConnect/);
    const session=await call(port,{path:'/api/lab/session',headers:host});
    assert.equal(session.status,200);
    assert.match(game.build,/^[0-9a-f]{12}$/);assert.equal(session.headers['x-dollair-build'],game.build);assert.equal(game.build,await clientBuild());
    const cookie=session.headers['set-cookie'][0];
    assert.match(cookie,/^__Host-dl_lab_session=/);assert.match(cookie,/Secure/);
    const view=JSON.parse(session.body).value;
    const intent={accountId:view.account.id,epoch:view.epoch,id:'presence-test-1',revision:view.revision,active:true};
    const foreign=await call(port,{method:'POST',path:'/api/lab/presence',headers:{...host,Origin:'https://evil.example','Content-Type':'application/json',Cookie:cookie.split(';')[0]},body:JSON.stringify(intent)});
    assert.equal(foreign.status,403);
    const own=await call(port,{method:'POST',path:'/api/lab/presence',headers:{...host,Origin:'https://game.example','Content-Type':'application/json',Cookie:cookie.split(';')[0]},body:JSON.stringify(intent)});
    assert.equal(own.status,200);assert.equal(JSON.parse(own.body).ok,true);
  } finally { await game.close(); await rm(dir,{recursive:true,force:true}); }
});

test('local mode accepts the localhost alias but not foreign origins', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'game-server-'));
  const game=await startGame({port:0,dbPath:path.join(dir,'lab.sqlite')});
  const port=game.server.address().port,local={Host:'localhost:'+port};
  try {
    const session=await call(port,{path:'/api/lab/session',headers:local});
    assert.equal(session.status,200);
    const cookie=session.headers['set-cookie'][0].split(';')[0],view=JSON.parse(session.body).value;
    const intent=id=>JSON.stringify({accountId:view.account.id,epoch:view.epoch,id,revision:view.revision,active:true});
    const bad=await call(port,{method:'POST',path:'/api/lab/presence',headers:{...local,Origin:'http://evil.example','Content-Type':'application/json',Cookie:cookie},body:intent('presence-test-2')});
    assert.equal(bad.status,403);
    const ok=await call(port,{method:'POST',path:'/api/lab/presence',headers:{...local,Origin:'http://localhost:'+port,'Content-Type':'application/json',Cookie:cookie},body:intent('presence-test-3')});
    assert.equal(ok.status,200);
  } finally { await game.close(); await rm(dir,{recursive:true,force:true}); }
});

test('private market preview serves virtual USDG and keeps its cookie and database separate', async t => {
  const dir=await mkdtemp(path.join(tmpdir(),'game-market-preview-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbPath=path.join(dir,'game.sqlite'), preview=path.join(dir,'demo.sqlite');
  const publicOrigin='https://dev.dollair.app', options={port:0,dbPath,publicOrigin,marketPreviewDbPath:preview};
  await assert.rejects(startGame({...options,siteMode:'public'}),/Public site mode/);
  await assert.rejects(startGame({...options,publicOrigin:'https://dollair.app'}),/private game origin/);
  await assert.rejects(startGame({...options,marketPreviewDbPath:dbPath}),/isolated database/);
  await writeFile(dbPath,'');await link(dbPath,preview);
  await assert.rejects(startGame(options),/isolated database/);
  await rm(preview);
  const game=await startGame(options);
  try {
    const port=game.server.address().port, headers={Host:'dev.dollair.app'};
    const get=(path,more={})=>call(port,{path,headers:{...headers,...more}});
    const page=await get('/play?market=demo');
    assert.equal(page.status,200);assert.match(page.headers['x-robots-tag'],/noindex/);assert.equal(page.headers['cache-control'],'no-store');
    const main=await get('/api/lab/session'), demo=await get('/api/lab-preview/session');
    const [liveCookie,demoCookie]=[main,demo].map(result=>result.headers['set-cookie'][0].split(';')[0]);
    assert.match(liveCookie,/^__Host-dl_lab_session=/);assert.match(demoCookie,/^__Host-dl_market_preview=/);
    const [live,dry]=[main,demo].map(result=>JSON.parse(result.body).value);
    assert.equal(live.marketDemo,undefined);assert.equal(live.marketPreviewAvailable,true);
    assert.equal(dry.marketDemo,true);assert.equal(dry.marketPreviewAvailable,undefined);assert.notEqual(live.account.id,dry.account.id);
    assert.equal((await get('/api/lab/state',{Cookie:demoCookie})).status,401);
    assert.equal((await get('/api/lab-preview/state',{Cookie:liveCookie})).status,401);
    assert.equal((await get('/api/lab/market',{Cookie:liveCookie})).status,404);
    assert.equal((await get('/api/lab-preview/admin/session')).status,404);
    assert.equal((await get('/api/lab-preview/pay/order')).status,404);
    assert.equal(JSON.parse((await get('/api/lab-preview/pay/config')).body).value.mode,'demo');
    const crossSite=await call(port,{path:'/api/lab-preview/command',method:'POST',headers:{...headers,Cookie:demoCookie,Origin:'https://other.example','Content-Type':'application/json'},body:'{}'});
    assert.equal(crossSite.status,403);
  } finally { await game.close(); }
});

test('PWA retains its identity and scope while launching the game route', async () => {
  const manifest=JSON.parse(await readFile(mapPath('/manifest.webmanifest'),'utf8'));
  assert.equal(manifest.id,'/');assert.equal(manifest.scope,'/');assert.equal(manifest.start_url,'/play');
});

test('service worker warms separate shells and never falls back from a game navigation to the landing', async () => {
  const origin='https://game.example',listeners=new Map(),buckets=new Map();
  let online=true,fetches=0;
  const key=request=>new URL(typeof request==='string'?request:request.url,origin).href;
  const responseFor=pathname=>new Response(pathname==='/'?'LANDING SHELL':pathname==='/play'?'GAME SHELL':'STATIC '+pathname);
  const fetch=async request=>{
    fetches++;if(!online)throw Error('offline');
    const response=responseFor(new URL(key(request)).pathname);
    Object.defineProperty(response,'type',{value:'basic'});return response;
  };
  const bucket=name=>{
    if(!buckets.has(name)){
      const entries=new Map();
      buckets.set(name,{
        add:async request=>{const response=await fetch(request);entries.set(key(request),response.clone());},
        put:async(request,response)=>{entries.set(key(request),response.clone());},
        delete:async request=>entries.delete(key(request)),
        match:async(request,{ignoreSearch=false}={})=>{
          const target=new URL(key(request));
          for(const [url,response] of entries){
            const candidate=new URL(url);
            if(ignoreSearch?candidate.origin===target.origin&&candidate.pathname===target.pathname:url===target.href)return response.clone();
          }
        }
      });
    }
    return buckets.get(name);
  };
  const caches={
    open:async name=>bucket(name),
    keys:async()=>[...buckets.keys()],
    delete:async name=>buckets.delete(name)
  };
  await bucket('dollair-app-v2').put('/',new Response('STALE GAME AT ROOT'));
  const self={location:{origin},clients:{claim:async()=>{}},skipWaiting:async()=>{},addEventListener:(type,handler)=>listeners.set(type,handler)};
  vm.runInNewContext(await readFile(mapPath('/sw.js'),'utf8'),{self,caches,fetch,URL,Response});
  const lifecycle=async type=>{let pending;listeners.get(type)({waitUntil:promise=>{pending=promise;}});await pending;};
  const request=(url,mode='navigate',method='GET')=>{
    let pending;
    listeners.get('fetch')({request:{url:new URL(url,origin).href,method,mode},respondWith:promise=>{pending=promise;}});
    return pending;
  };
  await lifecycle('install');
  const names=await caches.keys(),current=bucket(names.find(name=>name!=='dollair-app-v2'));
  assert.equal(await (await current.match('/')).text(),'LANDING SHELL');
  assert.equal(await (await current.match('/play')).text(),'GAME SHELL');
  for(const url of ['/landing/landing.css','/landing/landing.js','/papers/papers.css','/papers/papers.js','/landing/motion-14.3.0.js','/landing/site-motion.js'])assert.ok(await current.match(url),'landing asset warmed: '+url);
  online=false;
  for(const url of ['/','/index.html?ref=ABCDEFGH'])assert.equal(await (await request(url)).text(),'LANDING SHELL',url);
  for(const url of ['/play?ref=friend','/play/','/DOLLAIR%20Game.dc.html'])assert.equal(await (await request(url)).text(),'GAME SHELL',url);
  await current.put('/whitepaper',new Response('PAPER'));
  assert.equal(await (await request('/whitepaper')).text(),'PAPER','a paper may use its own cached response');
  assert.equal((await request('/unknown-page')).type,'error','unknown navigation has no generic landing fallback');
  await current.delete('/play');
  assert.equal((await request('/play')).type,'error','a missing game cache never substitutes the available landing');
  const before=fetches;
  for(const url of ['/api/lab/session','/audio/cozy-feedback/tap.wav','/vendor/ethers.umd.min.js','/deploy/DollairStore.json','/deploy-store.html','https://fonts.example/font.css'])assert.equal(request(url,'cors'),undefined,url+' bypasses the worker');
  assert.equal(request('/api/lab/session','cors','POST'),undefined);
  assert.equal(fetches,before,'excluded requests are left to the browser');
  await lifecycle('activate');
  assert.equal((await caches.keys()).includes('dollair-app-v2'),false,'the pre-landing cache is removed');
});
