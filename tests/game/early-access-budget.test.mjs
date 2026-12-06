import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createEarlyAccess} from '../../server/early-access/service.mjs';
import {createCostLedger} from '../../server/early-access/cost-ledger.mjs';

const origin='https://dollair.example',post='https://x.com/dollair_app/status/900';
async function fixture(t,{postCount=2,budget=5}={}){
  const dir=await mkdtemp(path.join(tmpdir(),'dollair-budget-')),dbPath=path.join(dir,'early.sqlite');
  let clock=Date.now();
  const logs=[],calls=[],state={found:true,follow:true,failCampaign:false};
  const fetchImpl=async(url,options)=>{
    const u=new URL(url),route=u.pathname;calls.push(u);
    assert.equal(u.hostname,'api.x.com');
    assert.equal(u.searchParams.has('expansions'),false);
    assert.doesNotMatch(route,/liked_tweets|liking_users|retweeted_by|\/following$/);
    if(route==='/2/oauth2/token'){
      const body=new URLSearchParams(options.body),id=(body.get('code')||body.get('refresh_token')||'1001').replace('refresh-','');
      return Response.json({access_token:'access-'+id,refresh_token:'refresh-'+id,expires_in:7200,scope:'tweet.read users.read follows.read offline.access'});
    }
    assert.equal(options.method||'GET','GET');
    const id=options.headers.Authorization.replace('Bearer access-','');
    if(route==='/2/users/me')return Response.json({data:{id,username:'player'+id}});
    if(route==='/2/users/by/username/dollair_app'){
      if(state.failCampaign)return new Response('{}',{status:500});
      return Response.json({data:{id:'100',username:'dollair_app'}});
    }
    if(route==='/2/users/100')return Response.json({data:{id:'100',connection_status:state.follow?['following']:[]}});
    if(route==='/2/tweets/900')return Response.json({data:{id:'900',author_id:'100'}});
    if(route==='/2/tweets/500')return Response.json({data:{id:'500',author_id:id,referenced_tweets:[{type:'replied_to',id:'900'}]}});
    if(route==='/2/users/'+id+'/tweets'){
      assert.equal(u.searchParams.get('max_results'),'5');assert.equal(u.searchParams.get('since_id'),'900');
      const data=Array.from({length:postCount},(_,i)=>({id:String(100000+Number(id)*10+i),author_id:id,
        referenced_tweets:state.found&&i<2?[{type:i===0?'retweeted':'replied_to',id:'900'}]:[]}));
      return Response.json({data,meta:{next_token:'must-never-be-fetched'}});
    }
    throw Error('Unexpected endpoint');
  };
  const settings={origin,enabled:true,clientId:'test-client',clientSecret:'test-secret',tokenKey:'11'.repeat(32),dbPath,campaignPost:post,fetchImpl,now:()=>clock,dailyBudgetUsd:budget,log:entry=>logs.push(entry)};
  const f={dir,dbPath,calls,logs,state,settings,advance(ms){clock+=ms;},app:createEarlyAccess(settings)};
  f.request=async(route,{id='1001',cookie='',data,method=data?'POST':'GET'}={})=>{
    const req=Readable.from(data?[Buffer.from(JSON.stringify(data))]:[]);
    Object.assign(req,{url:'/api/early/'+route,method,headers:{origin,'content-type':'application/json',cookie},socket:{remoteAddress:'peer-'+id}});
    const result={headers:{},status:0,body:null};
    const res={setHeader(k,v){result.headers[k.toLowerCase()]=v;},writeHead(status,headers){result.status=status;for(const[k,v]of Object.entries(headers))result.headers[k.toLowerCase()]=v;},end(value){if(value)result.body=JSON.parse(String(value));}};
    await f.app.handle(req,res);return result;
  };
  f.login=async(id='1001')=>{
    const start=await f.request('x/start',{id,data:{}});assert.equal(start.status,200);
    const state=new URL(start.body.url).searchParams.get('state'),binding=start.headers['set-cookie'].find(v=>!v.includes('Max-Age=0')).split(';')[0];
    const end=await f.request('x/callback?'+new URLSearchParams({code:id,state}),{id,cookie:binding});
    assert.equal(end.status,303);
    return (end.headers['set-cookie']||[]).filter(v=>!v.includes('Max-Age=0')).map(v=>v.split(';')[0]).join('; ');
  };
  t.after(async()=>{f.app.close();await rm(dir,{recursive:true,force:true});});
  return f;
}

test('100 real-handler simulated players: two fresh posts; no like reads; explicit gross and dedup forecast',async t=>{
  const f=await fixture(t);
  const users=await Promise.all(Array.from({length:100},async(_,i)=>{const id=String(1001+i);return {id,cookie:await f.login(id)};}));
  await Promise.all(users.map(async user=>{
    const check=await f.request('verify',{...user,data:{like:true}});
    assert.equal(check.status,200);
    assert.equal(check.body.verification.like,'not_checked');
    for(const task of ['follow','repost','comment'])assert.equal(check.body.verification[task],'verified');
    assert.equal((await f.request('apply',{...user,data:{like:true}})).status,201);
  }));
  const before=f.calls.length,user=users[0];
  for(let n=0;n<1000;n++)await f.request('verify',{...user,data:{like:true}});
  assert.equal(f.calls.length,before,'1000 clicks must not create any additional X request');
  f.advance(25*3600000);f.app.close();f.app=createEarlyAccess(f.settings);
  assert.equal((await f.request('verify',{...user,data:{like:true}})).status,200);
  assert.equal(f.calls.length,before,'permanent confirmations survive a day change and restart');
  const report={};for(const row of f.logs.filter(row=>row.event==='early.x.request')){
    const group=report[row.endpoint]||={calls:0,objects:0,grossMicroUsd:0,deduplicatedForecastMicroUsd:0};
    group.calls++;group.objects+=row.objects;group.grossMicroUsd+=row.estimatedMicroUsd;group.deduplicatedForecastMicroUsd+=row.deduplicatedForecastMicroUsd;
  }
  const total=Object.values(report).reduce((a,v)=>({gross:a.gross+v.grossMicroUsd,forecast:a.forecast+v.deduplicatedForecastMicroUsd}),{gross:0,forecast:0});
  assert.equal(report['/users/:id/tweets'].calls,100);
  assert.equal(report['/tweets/:id'].calls,1,'only one shared campaign identity check; no separate comment reads');
  assert.equal(report['/users/by/username/dollair_app'].calls,1,'single-flight shared immutable campaign');
  assert.equal(total.gross,3015000);
  assert.equal(total.forecast,2015000);assert.ok(total.forecast<=3000000);
  assert.doesNotMatch(JSON.stringify(f.logs),/access-1001|refresh-1001|test-secret|player1001/);
  t.diagnostic(JSON.stringify({scenario:'100 players; two matching posts each; one UTC day; X documented dedup forecast is not guaranteed billing',endpoints:report,grossUsd:total.gross/1e6,deduplicatedForecastUsd:total.forecast/1e6,extraXCallsAfter1000Clicks:f.calls.length-before}));
});

test('five returned posts cost 0.025 for the list; submission needs no like acknowledgement',async t=>{
  const f=await fixture(t,{postCount:5}),cookie=await f.login(),user={cookie};
  const check=await f.request('verify',{...user,data:{}});
  assert.equal(check.status,200);assert.equal(check.body.verification.like,'not_checked');
  const count=f.calls.length;
  const result=await f.request('apply',{...user,data:{}});
  assert.equal(result.status,201);assert.equal(result.body.verification.like,'not_checked');
  assert.equal(f.calls.length,count,'like task never calls X');
  assert.equal(f.logs.find(row=>row.endpoint==='/users/:id/tweets').estimatedMicroUsd,25000);
});

test('missing actions: cooldown, hourly and lifetime quotas persist; failures also consume cooldown',async t=>{
  const f=await fixture(t);f.state.follow=false;f.state.found=false;
  const cookie=await f.login();
  for(let n=0;n<6;n++){assert.equal((await f.request('verify',{cookie,data:{}})).status,200);f.advance(30001);}
  let before=f.calls.length;
  assert.equal((await f.request('verify',{cookie,data:{}})).status,429);assert.equal(f.calls.length,before);
  f.app.close();f.app=createEarlyAccess(f.settings);
  assert.equal((await f.request('verify',{cookie,data:{}})).status,429);
  for(let n=6;n<20;n++){f.advance(3600001);assert.equal((await f.request('verify',{cookie,data:{}})).status,200);}
  f.advance(3600001);before=f.calls.length;
  assert.equal((await f.request('verify',{cookie,data:{}})).status,429);assert.equal(f.calls.length,before);
  const failed=await fixture(t);failed.state.failCampaign=true;
  const failCookie=await failed.login();
  assert.equal((await failed.request('verify',{cookie:failCookie,data:{}})).status,503);
  const requests=failed.calls.length;
  await failed.request('verify',{cookie:failCookie,data:{}});
  assert.equal(failed.calls.length,requests,'provider errors cannot bypass the persisted 30-second cooldown');
});

test('comment link is a fallback only; already confirmed follow never repeats',async t=>{
  const f=await fixture(t);f.state.found=false;
  const cookie=await f.login();
  await f.request('verify',{cookie,data:{comment:'https://x.com/player1001/status/500'}});
  const follow=f.calls.filter(u=>u.pathname==='/2/users/100').length;
  const reply=f.calls.filter(u=>u.pathname==='/2/tweets/500').length;assert.equal(reply,1);
  f.advance(30001);f.state.found=true;
  const result=await f.request('verify',{cookie,data:{comment:'https://x.com/player1001/status/500',like:true}});
  assert.equal(result.body.verification.comment,'verified');
  assert.equal(f.calls.filter(u=>u.pathname==='/2/users/100').length,follow);
  assert.equal(f.calls.filter(u=>u.pathname==='/2/tweets/500').length,reply);
});

test('global budget reserves before concurrent reads, survives restart, and zero prevents even OAuth requests',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const ledger=createCostLedger({db,dailyMicroUsd:40000,now:()=>Date.UTC(2026,10,2)});
  const id=ledger.start({endpoint:'/users/:id/tweets',maxMicroUsd:25000});
  assert.throws(()=>ledger.start({endpoint:'/users/:id/tweets',maxMicroUsd:25000}),{code:'CHECKS_PAUSED'});
  ledger.finish(id,{endpoint:'/users/:id/tweets',resources:[{kind:'post',id:'1'},{kind:'post',id:'2'}],httpStatus:200});
  assert.doesNotThrow(()=>ledger.start({endpoint:'/users/:id/tweets',maxMicroUsd:25000}));
  const next=createCostLedger({db,dailyMicroUsd:40000,now:()=>Date.UTC(2026,10,2)});
  assert.throws(()=>next.start({endpoint:'/users/me',maxMicroUsd:10000}),{code:'CHECKS_PAUSED'});
  const f=await fixture(t,{budget:0});
  const start=await f.request('x/start',{data:{}}),state=new URL(start.body.url).searchParams.get('state');
  const binding=start.headers['set-cookie'][0].split(';')[0];
  const result=await f.request('x/callback?'+new URLSearchParams({state,code:'1001'}),{cookie:binding});
  assert.equal(result.status,303);assert.equal(f.calls.length,0);
});

test('live UI has a like action without a confirmation checkbox; transport has no like lookup',async()=>{
  const ui=await readFile(new URL('../../web/landing/early-access.js',import.meta.url),'utf8');
  assert.match(ui,/Like the launch post/);
  assert.doesNotMatch(ui,/I liked the launch post|Confirmed by you|Your confirmation|likeConfirmed|name="like"|like:formDraft/);
  const source=await readFile(new URL('../../server/early-access/x-client.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/liked_tweets|liking_users|retweeted_by|pagination_token|like\.read|\/following/);
});

test('v2 saved confirmations and hourly counters migrate without charging a repeated follow',async t=>{
  const f=await fixture(t),cookie=await f.login();
  const db=new DatabaseSync(f.dbPath);
  db.prepare('INSERT INTO ea_checks VALUES(?,?,?,?)').run('1001','',JSON.stringify({follow:'verified',like:'unconfigured',repost:'unconfigured',comment:'unconfigured'}),Date.now());
  db.exec('DROP TABLE ea_verify_usage; CREATE TABLE ea_verify_usage(profile TEXT PRIMARY KEY REFERENCES ea_profiles(id),started INTEGER NOT NULL,count INTEGER NOT NULL);');
  db.prepare('INSERT INTO ea_verify_usage VALUES(?,?,?)').run('1001',Date.now(),4);db.close();
  f.app.close();f.app=createEarlyAccess(f.settings);
  const result=await f.request('verify',{cookie,data:{like:true}});
  assert.equal(result.status,200);assert.equal(result.body.verification.follow,'verified');
  assert.equal(f.calls.filter(u=>u.pathname==='/2/users/100').length,0);
  const after=new DatabaseSync(f.dbPath,{readOnly:true});
  assert.equal(after.prepare('SELECT total FROM ea_verify_usage').get().total,5);
  assert.equal(after.prepare('SELECT count(*) n FROM ea_profiles').get().n,1);after.close();
});

test('confirmed follow persists across partial retries; own comment links cannot impersonate another user',async t=>{
  const f=await fixture(t),cookie=await f.login();
  assert.equal((await f.request('verify',{cookie,data:{comment:'https://x.com/other/status/500'}})).status,422);
  assert.equal(f.calls.filter(u=>u.pathname==='/2/users/100').length,0);
  f.state.found=false;
  await f.request('verify',{cookie,data:{like:true}});
  f.advance(30001);
  const followCount=f.calls.filter(u=>u.pathname==='/2/users/100').length;
  await f.request('verify',{cookie,data:{like:true}});
  assert.equal(f.calls.filter(u=>u.pathname==='/2/users/100').length,followCount);
});

test('transport uncertainty consumes its reserved worst-case allowance and audit failures cannot leak data',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const ledger=createCostLedger({db,dailyMicroUsd:25000,log:()=>{throw Error('ignored logger');}});
    const id=ledger.start({endpoint:'/users/:id/tweets',maxMicroUsd:25000});
    ledger.finish(id,{endpoint:'/users/:id/tweets',resources:[],httpStatus:null,uncertain:true});
    assert.equal(db.prepare('SELECT used,held FROM ea_x_budget').get().used,25000);
    assert.equal(db.prepare('SELECT used,held FROM ea_x_budget').get().held,0);
    assert.throws(()=>ledger.start({endpoint:'/users/me',maxMicroUsd:10000}),{code:'CHECKS_PAUSED'});
  }finally{db.close();}
});

test('1000 simultaneous incomplete checks collapse into one paid pass',async t=>{
  const f=await fixture(t);f.state.found=false;f.state.follow=false;
  const cookie=await f.login();
  await Promise.all(Array.from({length:1000},()=>f.request('verify',{cookie,data:{}})));
  assert.equal(f.calls.filter(u=>u.pathname==='/2/users/100').length,1);
  assert.equal(f.calls.filter(u=>u.pathname==='/2/users/1001/tweets').length,1);
  const db=new DatabaseSync(f.dbPath,{readOnly:true});
  assert.equal(db.prepare('SELECT total FROM ea_verify_usage').get().total,1);db.close();
});

test('budget rejection stops the verification pass with a generic retry-later error',async t=>{
  const f=await fixture(t,{budget:0.03}),cookie=await f.login();
  const result=await f.request('verify',{cookie,data:{like:true}});
  assert.equal(result.status,503);assert.equal(result.body.code,'CHECKS_PAUSED');
  assert.match(result.body.error,/try again later/i);
  assert.doesNotMatch(result.body.error,/budget|credit|money|payment|USD|dollar/i);
  assert.equal(f.calls.filter(u=>u.pathname==='/2/users/100').length,0);
  assert.equal(f.calls.filter(u=>u.pathname==='/2/users/1001/tweets').length,0);
});

test('before the campaign post exists an already verified follow cannot consume lifetime attempts',async t=>{
  const f=await fixture(t);f.app.close();f.settings.campaignPost=null;f.app=createEarlyAccess(f.settings);
  const cookie=await f.login();
  assert.equal((await f.request('verify',{cookie,data:{}})).status,200);
  const before=f.calls.length;
  for(let n=0;n<30;n++){f.advance(3600001);await f.request('verify',{cookie,data:{}});}
  assert.equal(f.calls.length,before);
  const db=new DatabaseSync(f.dbPath,{readOnly:true});
  assert.equal(db.prepare('SELECT total FROM ea_verify_usage').get().total,1);db.close();
});
