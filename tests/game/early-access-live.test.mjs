import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {startGame} from '../../tools/server/server.mjs';
import {createXClient,X_SCOPES} from '../../server/early-access/x-client.mjs';

const ORIGIN='https://dollair.example',POST='https://x.com/dollair_app/status/900';
function request(app,route,{method='GET',cookie='',data,headers={}}={}){return new Promise((resolve,reject)=>{
  const req=http.request({host:'127.0.0.1',port:app.server.address().port,path:'/api/early/'+route,method,headers:{Host:'dollair.example',...(cookie?{Cookie:cookie}:{}),...(data!==undefined?{Origin:ORIGIN,'Content-Type':'application/json'}:{}),...headers}},res=>{let raw='';res.on('data',chunk=>raw+=chunk);res.on('end',()=>{let body;try{body=JSON.parse(raw);}catch{body=raw;}resolve({status:res.statusCode,headers:res.headers,body});});});req.setTimeout(4000,()=>req.destroy(Error('Request timed out')));req.on('error',reject);req.end(data===undefined?undefined:JSON.stringify(data));
});}
const cookies=response=>(response.headers['set-cookie']||[]).filter(c=>!c.includes('Max-Age=0')).map(c=>c.split(';')[0]).join('; ');
function mockX(){const state={checks:0,exchanges:0,verified:true,reply:false,unavailable:false,username:'alice',refreshes:0};return Object.assign(state,{
  authorizationUrl:({state,challenge})=>'https://x.com/i/oauth2/authorize?'+new URLSearchParams({state,code_challenge:challenge,code_challenge_method:'S256'}),
  async exchange({code,verifier}){state.exchanges++;assert.ok(verifier.length>=43);return {accessToken:'mock-access-'+code,refreshToken:'mock-refresh-'+code,expiresAt:Date.now()+7200000};},
  async refresh(token){state.refreshes++;return {accessToken:'mock-access-'+token.split('-').pop(),refreshToken:token,expiresAt:Date.now()+7200000};},
  async me(token){const who=token.split('-').pop();return {id:who==='bob'?'102':'101',username:who==='bob'?'bob':state.username};},
  async campaign(){return {accountId:'100'};},
  async follow(){state.checks++;return {follow:state.verified?'verified':'not_found'};},
  async posts(){if(state.unavailable)throw Error('untrusted upstream details secret');return {repost:state.verified?'verified':'not_found',comment:state.verified?'verified':'not_found'};},
  async reply(token,user,post,id){return id==='500'?'verified':'not_found';}
});}
async function fixture(t,{post=POST,dir=null,trustProxy=false}={}){
  const folder=dir||await mkdtemp(path.join(tmpdir(),'dollair-x-'));let clock=Date.now();const client=mockX(),logs=[];
  const settings={port:0,siteMode:'public',publicOrigin:ORIGIN,dbPath:path.join(folder,'game.sqlite'),earlyAccess:{enabled:true,clientId:'test-client',clientSecret:'test-secret',tokenKey:'11'.repeat(32),dbPath:path.join(folder,'early.sqlite'),campaignPost:post,client,now:()=>clock,trustProxy,log:entry=>logs.push(entry)}};
  const f={folder,client,settings,logs,advance(ms){clock+=ms;},app:await startGame(settings)};
  t.after(async()=>{await f.app.close();if(!dir)await rm(folder,{recursive:true,force:true});});return f;
}
async function begin(f,ref=''){const start=await request(f.app,'x/start',{method:'POST',data:{ref}});assert.equal(start.status,200);const url=new URL(start.body.url);assert.equal(url.origin,'https://x.com');assert.equal(url.searchParams.get('code_challenge_method'),'S256');return {start,state:url.searchParams.get('state'),cookie:cookies(start)};}
async function login(f,who='alice',ref=''){const flow=await begin(f,ref),r=await request(f.app,'x/callback?'+new URLSearchParams({state:flow.state,code:who}),{cookie:flow.cookie});assert.equal(r.status,303);assert.equal(r.headers.location,'/?early=1');return cookies(r);}
const send=(f,route,data,cookie)=>request(f.app,route,{method:'POST',data,cookie});

test('real login binds PKCE state to the browser, consumes it once, and keeps encrypted credentials separate from game data',async t=>{
  const f=await fixture(t),flow=await begin(f);
  assert.match(flow.start.headers['set-cookie'][0],/HttpOnly; SameSite=Lax; Path=\/; Max-Age=600; Secure/);
  const bad=await request(f.app,'x/callback?state='+flow.state+'&code=alice');assert.equal(bad.status,303);assert.match(bad.headers.location,/ea_error=expired/);assert.equal(f.client.exchanges,0);
  const ok=await request(f.app,'x/callback?state='+flow.state+'&code=alice',{cookie:flow.cookie});assert.equal(ok.status,303);const cookie=cookies(ok);assert.match(cookie,/__Host-dl_ea=/);
  const session=await request(f.app,'session',{cookie});assert.equal(session.body.profile.username,'alice');assert.equal(session.body.preview,false);assert.equal(session.body.application,null);assert.doesNotMatch(JSON.stringify(session),/mock-access|mock-refresh|test-secret|tokens/);
  const replay=await request(f.app,'x/callback?state='+flow.state+'&code=alice',{cookie:flow.cookie});assert.match(replay.headers.location,/ea_error=expired/);assert.equal(f.client.exchanges,1);
  const db=new DatabaseSync(path.join(f.folder,'early.sqlite'),{readOnly:true});const row=db.prepare('SELECT * FROM ea_profiles').get();assert.equal(row.id,'101');assert.doesNotMatch(row.tokens,/mock-access|mock-refresh/);assert.equal(db.prepare('SELECT count(*) n FROM ea_flows').get().n,0);db.close();
  assert.equal(f.app.api,null);assert.ok(!(await readdir(f.folder)).includes('game.sqlite'));
});

test('cancelled and expired OAuth return to the form without authenticating a profile',async t=>{
  const f=await fixture(t),a=await begin(f);const denied=await request(f.app,'x/callback?state='+a.state+'&error=access_denied',{cookie:a.cookie});assert.match(denied.headers.location,/ea_error=denied/);assert.equal(f.client.exchanges,0);
  const b=await begin(f);f.advance(600001);const expired=await request(f.app,'x/callback?state='+b.state+'&code=alice',{cookie:b.cookie});assert.match(expired.headers.location,/ea_error=expired/);assert.equal(f.client.exchanges,0);
});

test('application cannot trust browser checkboxes; only server checks permit one persistent application per X identity',async t=>{
  const f=await fixture(t),cookie=await login(f);
  assert.equal((await send(f,'apply',{follow:true,like:true,repost:true,comment:true},cookie)).status,422);
  const verified=await send(f,'verify',{},cookie);assert.equal(verified.status,200);for(const key of ['follow','repost','comment'])assert.equal(verified.body.verification[key],'verified');assert.equal(verified.body.verification.like,'not_checked');
  const app=await send(f,'apply',{},cookie);assert.equal(app.status,201);assert.equal(app.body.application.status,'pending_review');assert.equal((await send(f,'apply',{},cookie)).body.application.number,app.body.application.number);
  const before=f.client.checks;await send(f,'verify',{},cookie);assert.equal(f.client.checks,before,'cooldown prevents repeat paid reads');
  await f.app.close();f.app=await startGame(f.settings);f.client.username='renamed_alice';const next=await login(f);assert.equal((await request(f.app,'session',{cookie:next})).body.application.number,app.body.application.number,'stable X id survives restart and handle change');
});

test('missing post allows login/follow but never accepts an application or invents a post task',async t=>{
  const f=await fixture(t,{post:null});const config=await request(f.app,'config');assert.equal(config.body.oauthConfigured,true);assert.equal(config.body.applicationsOpen,false);assert.equal(config.body.campaignPost,null);
  const cookie=await login(f),v=await send(f,'verify',{},cookie);assert.equal(v.body.verification.follow,'verified');assert.equal(v.body.verification.like,'unconfigured');assert.equal((await send(f,'apply',{},cookie)).status,409);
});

test('partial lists, upstream failure, and persistent checks fail closed without leaking upstream messages',async t=>{
  const f=await fixture(t),cookie=await login(f);f.client.verified=false;f.client.unavailable=true;
  const r=await send(f,'verify',{},cookie);assert.equal(r.status,200);assert.equal(r.body.verification.repost,'unavailable');assert.doesNotMatch(JSON.stringify(r),/untrusted|secret/);assert.equal((await send(f,'apply',{},cookie)).status,422);
  f.advance(30001);f.client.verified=true;f.client.unavailable=false;await send(f,'verify',{},cookie);f.advance(300001);assert.equal((await send(f,'apply',{like:true},cookie)).status,201);
});

test('referrals count completed applications only, are idempotent and never count self-referrals',async t=>{
  const f=await fixture(t),alice=await login(f);await send(f,'verify',{},alice);const a=await send(f,'apply',{like:true},alice);
  const bob=await login(f,'bob',a.body.application.code);assert.equal((await request(f.app,'session',{cookie:alice})).body.application.referralCount,0);
  await send(f,'verify',{},bob);await send(f,'apply',{like:true},bob);await send(f,'apply',{like:true},bob);const result=await request(f.app,'session',{cookie:alice});assert.equal(result.body.application.referralCount,1);assert.equal(result.body.application.referrals[0].username,'bob');
});

test('real EA rejects foreign origins, forged sessions and preview identities while public game/API remain closed',async t=>{
  const f=await fixture(t);assert.equal((await request(f.app,'x/start',{method:'POST',data:{},headers:{Origin:'https://evil.example'}})).status,403);
  assert.equal((await request(f.app,'x/start',{method:'POST',data:{},headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
  assert.equal((await request(f.app,'x/start',{method:'POST',data:{},headers:{'Content-Type':'text/plain'}})).status,415);
  assert.equal((await request(f.app,'preview/session',{method:'POST',data:{username:'alice'}})).status,404);
  assert.equal((await request(f.app,'verify',{method:'POST',data:{},cookie:'__Host-dl_ea=fake'})).status,401);
  assert.equal((await request(f.app,'config',{method:'HEAD'})).body,'');
  for(const route of ['/play','/api/lab/health','/admin','/api/early/%78/start']){
    const r=await new Promise((resolve,reject)=>{http.get({hostname:'127.0.0.1',port:f.app.server.address().port,path:route,headers:{Host:'dollair.example'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));}).on('error',reject);});assert.equal(r,404,route);
  }
  const cookie=await login(f);await send(f,'logout',{},cookie);assert.equal((await request(f.app,'session',{cookie})).body.profile,null);
});

test('X transport uses PKCE, minimal read scopes, current post references and exactly one five-post page',async()=>{
  const calls=[];
  const x=createXClient({clientId:'client',clientSecret:'secret',redirectUri:ORIGIN+'/api/early/x/callback',fetchImpl:async(url,options)=>{
    calls.push({url:new URL(url),options});
    if(url.endsWith('/oauth2/token'))return Response.json({access_token:'token',refresh_token:'refresh',expires_in:7200,scope:X_SCOPES});
    if(url.includes('/users/100?'))return Response.json({data:{id:'100',connection_status:['following']}});
    if(url.includes('/tweets?'))return Response.json({data:[{id:'3',author_id:'101',referenced_posts:[{type:'retweeted',id:'900'}]},{id:'4',author_id:'101',referenced_posts:[{type:'replied_to',id:'900'}]}]});
    if(url.includes('/liked_tweets'))return Response.json({data:[{id:'12'}],meta:{next_token:'next-page-token-1'}});
    throw Error('Unexpected URL '+url);
  }});
  const url=new URL(x.authorizationUrl({state:'state',challenge:'challenge'}));assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.ok(!url.searchParams.get('scope').includes('write'));
  await x.exchange({code:'code',verifier:'verifier'});assert.equal(new URLSearchParams(calls[0].options.body).get('code_verifier'),'verifier');assert.ok(calls[0].options.headers.Authorization.startsWith('Basic '));
  assert.deepEqual(await x.follow('token','101','100'),{follow:'verified'});
  assert.deepEqual(await x.posts('token','101','900'),{repost:'verified',comment:'verified'});
  assert.equal(x.likes,undefined);const postCalls=calls.filter(c=>c.url.pathname==='/2/users/101/tweets');assert.equal(postCalls.length,1);assert.equal(postCalls[0].url.searchParams.get('max_results'),'5');assert.equal(postCalls[0].url.searchParams.get('since_id'),'900');assert.equal(postCalls[0].url.searchParams.has('expansions'),false);assert.doesNotMatch(X_SCOPES,/like.read|write/);
  assert.ok(calls.every(c=>c.url.hostname==='api.x.com'));assert.ok(calls.filter(c=>c.options.method==='POST').every(c=>c.url.pathname==='/2/oauth2/token'));
});


test('invalid reply links fail before paid reads, including during the verification cooldown',async t=>{
  const f=await fixture(t),cookie=await login(f);
  assert.equal((await send(f,'verify',{comment:'https://x.com/other/status/500'},cookie)).status,422);
  assert.equal(f.client.checks,0);
  f.client.verified=false;await send(f,'verify',{},cookie);
  assert.equal((await send(f,'verify',{comment:'https://evil.example/alice/status/500'},cookie)).status,422);
  assert.equal(f.client.checks,1);
});

test('verification quota survives restart and fails before another paid read',async t=>{
  const f=await fixture(t),cookie=await login(f);f.client.verified=false;
  for(let n=0;n<6;n++){assert.equal((await send(f,'verify',{},cookie)).status,200);f.advance(30001);}
  assert.equal(f.client.checks,6);
  await f.app.close();f.app=await startGame(f.settings);
  assert.equal((await send(f,'verify',{},cookie)).status,429);assert.equal(f.client.checks,6);
  f.advance(3600000);assert.equal((await send(f,'verify',{},cookie)).status,200);
});

test('explicit loopback proxy trust separates visitor limits; arbitrary or untrusted headers do not',async t=>{
  const f=await fixture(t,{trustProxy:true});
  for(let n=0;n<60;n++)assert.equal((await request(f.app,'session',{headers:{'CF-Connecting-IP':'203.0.113.1'}})).status,200);
  assert.equal((await request(f.app,'session',{headers:{'CF-Connecting-IP':'203.0.113.1'}})).status,429);
  assert.equal((await request(f.app,'session',{headers:{'CF-Connecting-IP':'203.0.113.2'}})).status,200);
  const untrusted=await fixture(t);
  for(let n=0;n<60;n++)await request(untrusted.app,'session',{headers:{'CF-Connecting-IP':'203.0.113.1'}});
  assert.equal((await request(untrusted.app,'session',{headers:{'CF-Connecting-IP':'203.0.113.2'}})).status,429);
});

test('X refresh accepts omitted unchanged scope, rejects reduced scope, and validates reply identity and parent',async()=>{
  let response={access_token:'next',expires_in:7200};
  const x=createXClient({clientId:'client',clientSecret:'secret',redirectUri:ORIGIN+'/api/early/x/callback',fetchImpl:async()=>Response.json(response)});
  assert.equal((await x.refresh('refresh')).accessToken,'next');
  response={...response,scope:'users.read'};await assert.rejects(()=>x.refresh('refresh'),{code:'X_SCOPE'});
  response={data:{id:'500',author_id:'102',referenced_posts:[{type:'replied_to',id:'900'}]}};
  assert.equal(await x.reply('token','101','900','500'),'not_found');
  response.data.author_id='101';response.data.referenced_posts[0].id='901';
  assert.equal(await x.reply('token','101','900','500'),'not_found');
  response.data.referenced_posts[0].id='900';assert.equal(await x.reply('token','101','900','500'),'verified');
});


test('failed provider login logs only safe stage/status, never tokens, code, username or upstream body',async t=>{
  const f=await fixture(t),flow=await begin(f);
  f.client.me=async()=>{throw Object.assign(Error('secret-token-raw-upstream-body'),{code:'X_CREDITS',upstreamStatus:402});};
  const response=await request(f.app,'x/callback?'+new URLSearchParams({state:flow.state,code:'alice-secret-code'}),{cookie:flow.cookie});
  assert.match(response.headers.location,/ea_error=unavailable/);
  assert.deepEqual(f.logs,[{event:'early.x.callback_failed',stage:'profile',code:'X_CREDITS',upstreamStatus:402,networkCode:null}]);
  assert.doesNotMatch(JSON.stringify(f.logs)+JSON.stringify(response),/secret|raw-upstream|mock-access/);
});

test('X transport distinguishes network isolation and provider billing without exposing provider bodies',async()=>{
  let mode='network';
  const x=createXClient({clientId:'client',clientSecret:'secret',redirectUri:ORIGIN+'/api/early/x/callback',fetchImpl:async()=>{
    if(mode==='network')throw Object.assign(Error('raw-secret'),{cause:{code:'ENETUNREACH'}});
    return new Response('untrusted secret upstream body',{status:402});
  }});
  await assert.rejects(()=>x.me('token'),error=>error.code==='X_UNAVAILABLE'&&error.networkCode==='ENETUNREACH'&&!error.message.includes('secret'));
  mode='billing';await assert.rejects(()=>x.me('token'),error=>error.code==='X_CREDITS'&&error.upstreamStatus===402&&!error.message.includes('secret'));
});
