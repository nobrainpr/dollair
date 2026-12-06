import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {startGame,clientBuild} from '../../tools/server/server.mjs';
import {postUrl} from '../../server/early-access/preview.mjs';

async function fixture(t,enabled=true,dir=null){
  const tmp=dir||await mkdtemp(path.join(os.tmpdir(),'dollair-early-'));
  const app=await startGame({port:0,dbPath:path.join(tmp,'game.sqlite'),earlyPreview:enabled,earlyDbPath:path.join(tmp,'requests.sqlite')});
  t.after(async()=>{await app.close();if(!dir)await rm(tmp,{recursive:true,force:true});});
  return {app,tmp};
}
const send=(app,route,data,cookie='',extra={})=>fetch(app.url+'api/early/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:app.url.slice(0,-1),...(cookie?{Cookie:cookie}:{}),...extra},body:JSON.stringify(data)});
async function login(app,username){const r=await send(app,'preview/session',{username});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];}
const apply=(username,ref)=>({followed:true,liked:true,reposted:true,commented:true,comment:`https://x.com/${username}/status/123456`,ref});

test('ordinary server keeps real OAuth unconfigured and refuses preview mutations',async t=>{
  const {app,tmp}=await fixture(t,false),r=await fetch(app.url+'api/early/config'),config=await r.json();
  assert.equal(config.preview,false);assert.equal(config.oauthConfigured,false);assert.deepEqual(config.dates,{earlyAccess:null,publicLaunch:null,tokenLaunch:null});assert.equal(r.headers.get('set-cookie'),null);
  assert.equal('demoEndsAt' in config,false);
  await assert.rejects(stat(path.join(tmp,'requests.sqlite')),{code:'ENOENT'});
  assert.equal((await send(app,'preview/session',{username:'alice'})).status,503);
  await assert.rejects(()=>startGame({port:0,earlyPreview:true,publicOrigin:'https://example.com'}),/local/);
  assert.equal(await clientBuild(),app.build);
  for(const file of ['early-access.css','early-access.js'])assert.equal((await fetch(app.url+'landing/'+file)).status,200);
});
test('preview session is separate, requests validate Origin, JSON and a quote owned by the test profile',async t=>{
  const {app}=await fixture(t),cookie=await login(app,'alice');
  assert.match(cookie,/^dl_ea_preview=/);
  assert.equal((await send(app,'apply',apply('alice'),cookie,{Origin:'https://evil.example'})).status,403);
  assert.equal((await send(app,'apply',apply('alice'),cookie,{'Content-Type':'text/plain'})).status,415);
  const wrongOwner=await send(app,'apply',apply('bob'),cookie);assert.equal(wrongOwner.status,422);assert.equal((await wrongOwner.json()).code,'QUOTE_OWNER');
  assert.equal((await send(app,'apply',{...apply('alice'),liked:false},cookie)).status,422);
  assert.equal((await send(app,'apply',apply('alice'))).status,401);
  const saved=await send(app,'apply',apply('alice'),cookie);assert.equal(saved.status,201);const data=await saved.json();assert.equal(data.application.status,'pending_review');assert.equal(data.preview,true);
  const duplicate=await (await send(app,'apply',apply('alice'),cookie)).json();assert.equal(duplicate.application.number,data.application.number);
  const game=await fetch(app.url+'api/lab/me');assert.equal(game.headers.get('set-cookie'),null);
});
test('only completed applications count as referrals; counts survive server restart',async t=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'dollair-early-persist-'));let app;
  t.after(async()=>{if(app)await app.close();await rm(tmp,{recursive:true,force:true});});
  const start=()=>startGame({port:0,dbPath:path.join(tmp,'game.sqlite'),earlyPreview:true,earlyDbPath:path.join(tmp,'requests.sqlite')});
  app=await start();let alice=await login(app,'alice');const a=await (await send(app,'apply',apply('alice'),alice)).json();
  const bob=await login(app,'bob');const pre=await (await fetch(app.url+'api/early/session',{headers:{Cookie:alice}})).json();assert.equal(pre.application.referralCount,0);
  await send(app,'apply',apply('bob',a.application.code),bob);await send(app,'apply',apply('bob',a.application.code),bob);
  const next=await (await fetch(app.url+'api/early/session',{headers:{Cookie:alice}})).json();assert.equal(next.application.referralCount,1);assert.equal(next.application.referrals[0].username,'bob');
  await app.close();app=null;app=await start();alice=await login(app,'ALICE');const persisted=await (await fetch(app.url+'api/early/session',{headers:{Cookie:alice}})).json();assert.equal(persisted.application.referralCount,1);assert.equal(persisted.application.number,a.application.number);
});
test('collab conditional URL, field limits and idempotent submit',async t=>{
  const {app}=await fixture(t),cookie=await login(app,'alice'),data={project:'Example DAO',about:'A local test community with a useful collaboration idea.',posted:false,method:'discord',contact:'example.dao',nonce:'test-request-1'};
  assert.equal((await send(app,'collab',{...data,about:'short'},cookie)).status,422);
  assert.equal((await send(app,'collab',{...data,posted:true,url:'https://evil.example/x'},cookie)).status,422);
  const wrongDiscord=await send(app,'collab',{...data,contact:'invalid space'},cookie);assert.equal(wrongDiscord.status,422);assert.equal((await wrongDiscord.json()).code,'DISCORD_CONTACT');
  const result=await send(app,'collab',data,cookie);assert.equal(result.status,201);const saved=await result.json();assert.equal(saved.status,'local_preview');
  assert.equal((await (await send(app,'collab',data,cookie)).json()).number,saved.number);
  assert.equal((await send(app,'collab',{...data,nonce:'test-request-2',posted:true,url:'https://x.com/alice/status/9988'},cookie)).status,201);
  await send(app,'logout',{},cookie);assert.equal((await send(app,'collab',data,cookie)).status,401);
});
test('quote links reject lookalike domains, credentials and unrelated users',()=>{
  for(const url of ['javascript:alert(1)','https://x.com.evil.test/a/status/123','https://x.com@evil.test/a/status/123','https://x.com:8080/a/status/123','https://x.com/a/status/not-id','https://x.com/other/status/123'])assert.throws(()=>postUrl(url,'a'));
  assert.equal(postUrl('https://twitter.com/A/status/123?s=20','a'),'https://x.com/A/status/123');
});
