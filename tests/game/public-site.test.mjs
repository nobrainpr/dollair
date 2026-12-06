import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import vm from 'node:vm';
import {startGame} from '../../tools/server/server.mjs';

const call=(app,url='/',{method='GET',headers={},body}={})=>new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port:app.server.address().port,path:url,method,headers:{Host:'dollair.example',...headers}},res=>{
    const chunks=[];res.on('data',chunk=>chunks.push(chunk));
    res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')}));
  });
  req.on('error',reject);req.end(body);
});
async function fixture(t){
  const dir=await mkdtemp(path.join(tmpdir(),'dollair-public-'));
  const app=await startGame({port:0,siteMode:'public',publicOrigin:'https://dollair.example',dbPath:path.join(dir,'game.sqlite'),earlyDbPath:path.join(dir,'early.sqlite')});
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  return {app,dir};
}

test('public prelaunch serves landing and documents with Early Access actions and no game database',async t=>{
  const {app,dir}=await fixture(t);
  assert.equal(app.api,null);
  for(const route of ['/','/index.html','/whitepaper','/terms','/privacy']){
    const page=await call(app,route);
    assert.equal(page.status,200,route);assert.equal(page.headers['set-cookie'],undefined);
    assert.match(page.body,/<button type="button" class="play"[^>]*data-early="early"/);
    assert.match(page.body,/>Early Access<\/span>/);
    assert.doesNotMatch(page.body,/data-play\b|href="\/play(?:["?])|rel="manifest"/);
    assert.match(page.headers['content-security-policy'],/frame-ancestors 'none'/);
    assert.match(page.headers['content-security-policy'],/connect-src 'self'/);
    assert.doesNotMatch(page.headers['content-security-policy'],/unsafe-eval/);
    assert.equal(page.headers['cache-control'],'no-store');
    assert.equal(page.headers['x-frame-options'],'DENY');
    assert.equal(page.headers['strict-transport-security'],'max-age=31536000');
    const head=await call(app,route,{method:'HEAD'});
    assert.equal(head.status,200);assert.equal(head.body,'');
    assert.equal(head.headers['content-length'],page.headers['content-length']);
  }
  const landing=await call(app);
  assert.equal((landing.body.match(/Join Early Access<\/span>/g)||[]).length,3);
  for(const route of ['/landing/landing.css','/landing/landing.js','/landing/early-access.js','/landing/early-access.css','/landing/site-motion.js','/papers/papers.js','/papers/papers.css','/support.js','/voxel.js','/atmosphere.js','/assets/dollair-emblem.svg']){
    assert.equal((await call(app,route)).status,200,route);
  }
  assert.deepEqual(await readdir(dir),[],'public requests create neither game nor preview state');
});

test('public prelaunch denies every game entry and API before dispatch, including aliases and spoofed proxy identity',async t=>{
  const {app,dir}=await fixture(t);
  const blocked=['/play','/play/','/%70lay','/play?nosw&ref=test','/DOLLAIR%20Game.dc.html','/DOLLAIR%20Prototype.dc.html','/DOLLAIR%20Design%20Bible.dc.html','/landing/../play','/landing/%2e%2e/play','/api/lab/health','/api/lab/session','/api/lab/me','/api/lab/intent','/api/lab/pay/config','/%61pi/lab/session','/api%2flab%2fsession','/lab/domain.js','/vendor/walletconnect.js','/vendor/ethers.umd.min.js','/deploy-store.html','/deploy/DollairStore.json','/manifest.webmanifest','/atmosphere-study','/.git/config','/.env','/server/dollair-lab/index.mjs','/assets/../../package.json','/landing/index.html'];
  for(const url of [...blocked,'/play?market=demo','/api/lab-preview/session','/api/lab-preview/market']){
    const result=await call(app,url,{headers:{'CF-Access-Jwt-Assertion':'made-up-token','CF-Access-Authenticated-User-Email':'owner@example.com','X-Forwarded-Host':'dev.dollair.app',Cookie:'__Host-dl_lab_session=made-up-token'}});
    assert.equal(result.status,404,url);assert.equal(result.headers['set-cookie'],undefined);
    assert.match(result.headers['x-robots-tag'],/noindex/);
    assert.doesNotMatch(result.body,/data-dc-script|accountId|revision/);
  }
  assert.equal((await call(app,'/play',{method:'HEAD'})).body,'');
  assert.equal((await call(app,'/api/lab/intent',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"command":"test"}'})).status,404);
  assert.equal((await call(app,'/',{headers:{Host:'dev.dollair.app'}})).status,403);
  assert.equal((await call(app,'/%ZZ')).status,400);
  assert.equal((await call(app,'/landing/%E0%A4')).status,400);
  assert.deepEqual(await readdir(dir),[]);
});

test('public Early Access exposes only honest unconfigured status and cannot create preview profiles',async t=>{
  const {app,dir}=await fixture(t);
  const config=await call(app,'/api/early/config');
  assert.equal(config.status,200);assert.equal(config.headers['set-cookie'],undefined);
  assert.deepEqual(JSON.parse(config.body),{preview:false,oauthConfigured:false,xAccount:'https://x.com/dollair_app',campaignPost:null,applicationsOpen:false,dates:{earlyAccess:null,publicLaunch:null,tokenLaunch:null}});
  const head=await call(app,'/api/early/config',{method:'HEAD'});assert.equal(head.status,200);assert.equal(head.body,'');
  for(const route of ['/api/early/session','/api/early/preview/session','/api/early/apply','/api/early/collab']){
    const response=await call(app,route,{method:'POST',headers:{Origin:'https://dollair.example','Content-Type':'application/json'},body:'{"username":"owner"}'});
    assert.equal(response.status,404,route);assert.equal(response.headers['set-cookie'],undefined);
  }
  const mutation=await call(app,'/api/early/config',{method:'POST',body:'test'});
  assert.equal(mutation.status,405);assert.equal(mutation.headers.allow,'GET, HEAD');
  assert.equal((await call(app,'/',{method:'POST'})).status,405);
  assert.deepEqual(await readdir(dir),[]);
});

test('public worker retires old DOLLAIR offline shells without retaining a game navigation fallback',async t=>{
  const {app}=await fixture(t),worker=await call(app,'/sw.js');
  assert.equal(worker.status,200);assert.match(worker.headers['content-type'],/javascript/);
  assert.equal(worker.headers['cache-control'],'no-store');
  const listeners=new Map(),keys=new Set(['dollair-app-v11','dollair-landing-v1','unrelated-app-cache']);
  let skipped=false,unregistered=false;
  const context=vm.createContext({self:{addEventListener:(name,handler)=>listeners.set(name,handler),skipWaiting:async()=>{skipped=true;},registration:{unregister:async()=>{unregistered=true;}}},caches:{keys:async()=>[...keys],delete:async key=>keys.delete(key)}});
  new vm.Script(worker.body).runInContext(context);
  async function run(name){let pending;listeners.get(name)({waitUntil:promise=>{pending=promise;}});await pending;}
  await run('install');await run('activate');
  assert.equal(skipped,true);assert.equal(unregistered,true);
  assert.deepEqual([...keys],['unrelated-app-cache']);assert.equal(listeners.has('fetch'),false);
  const robots=await call(app,'/robots.txt');assert.equal(robots.status,200);assert.match(robots.body,/Disallow: \/play/);
});

test('invalid or mixed public/test configuration fails closed before listening',async()=>{
  await assert.rejects(startGame({port:0,siteMode:'typo'}),/Invalid DL_GAME_SITE_MODE/);
  await assert.rejects(startGame({port:0,siteMode:'public',earlyPreview:true}),/cannot enable/);
  await assert.rejects(startGame({port:0,siteMode:'public',testSpeeds:true}),/cannot enable/);
});
