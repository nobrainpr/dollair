import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import {analyticsConfig} from '../../server/early-access/analytics-config.mjs';
import {startGame} from '../../tools/server/server.mjs';
import http from 'node:http';
const code=await readFile(new URL('../../web/landing/analytics.js',import.meta.url),'utf8');
const settings={projectToken:'phc_'+'a'.repeat(40),apiHost:'https://eu.i.posthog.com',environment:'qa',country:'NL'};
const store=()=>{const m=new Map();return {m,getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
class Element{
 constructor(){this.children=[];this.dataset={};this.classList={add(){},remove(){}};this.grant={disabled:false};this.paragraph={};}
 append(e){e.remove();this.children.push(e);e.parent=this;}
 prepend(e){this.append(e);}
 contains(e){return this.children.includes(e);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(e=>e!==this);this.parent=null;}
 setAttribute(){}
 addEventListener(){}
 querySelector(q){if(q==='[data-choice=granted]')return this.grant;if(q==='p')return this.paragraph;if(q==='[data-dl-analytics-settings]')return this.children.find(e=>'dlAnalyticsSettings'in e.dataset)||null;return null;}
}
function browser({local=store(),session=store(),href='https://dollair.app/?utm_source=twitter&utm_campaign=early&code=SECRET&state=SECRET&ea_ref=SECRET',blockedStorage=false,dnt=false,gpc=false,offline=false}={}){
 const calls=[],body=new Element(),footer=new Element(),listeners={};
 const document={referrer:'https://x.com/private/status/123?token=SECRET',body,querySelector:q=>q==='footer'?footer:null,createElement:()=>new Element(),addEventListener(){}};
 const window={addEventListener:(k,fn)=>listeners[k]=fn};
 Object.defineProperties(window,{localStorage:{get:()=>{if(blockedStorage)throw Error('disabled');return local;}},sessionStorage:{get:()=>{if(blockedStorage)throw Error('disabled');return session;}}});
 const context=vm.createContext({window,document,navigator:{userAgent:'Mobile browser',doNotTrack:dnt?'1':'0',globalPrivacyControl:gpc},location:new URL(href),URL,crypto:{randomUUID},Date,fetch:(url,options)=>{calls.push({url,options,payload:JSON.parse(options.body)});return offline?Promise.reject(Error('offline')):Promise.resolve({ok:true});}});
 new vm.Script(code).runInContext(context);
 return {a:window.DLAnalytics,calls,local,session,body,footer,context};
}
test('analytics is absent without explicit public config; secret keys and arbitrary hosts are rejected',()=>{
 assert.equal(analyticsConfig({origin:'https://dollair.app'}),null);
 assert.throws(()=>analyticsConfig({origin:'https://dollair.app',token:'phx_personal_secret',host:settings.apiHost}),/Invalid public/);
 assert.throws(()=>analyticsConfig({origin:'https://dollair.app',token:settings.projectToken,host:'https://evil.example'}),/Invalid public/);
 assert.equal(analyticsConfig({origin:'https://dollair.app',token:settings.projectToken,host:settings.apiHost}).environment,'production');
 const b=browser();b.a.track('$pageview');assert.equal(b.calls.length,0);assert.equal(b.local.m.size,0);
});
test('no capture or new identifiers before consent; decline keeps the flow available and sends nothing',()=>{
 const b=browser();b.a.configure(settings);b.a.track('ea_open');assert.equal(b.calls.length,0);assert.equal(b.local.m.size,0);
 b.a.setConsent('denied');b.a.track('ea_x_connected');assert.equal(b.calls.length,0);assert.equal(b.local.m.size,1);assert.equal(b.body.children.length,0);
});
test('opt-in captures only allowlisted fields and strips OAuth secrets, identities, raw referrer path and URLs',()=>{
 const b=browser();b.a.configure(settings);b.a.setConsent('granted');
 b.a.track('ea_error',{stage:'verify',code:'X_UNAVAILABLE',username:'SECRET',tokens:'SECRET',comment:'SECRET',wallet:'SECRET'});
 b.a.track('ea_like_verified');assert.equal(b.calls.length,2);
 const p=b.calls[1].payload;assert.equal(p.properties.$process_person_profile,false);assert.equal(p.properties.$ip,'0.0.0.0');assert.equal(p.properties.$geoip_disable,true);assert.equal(p.properties.$geoip_country_code,'NL');
 assert.equal(p.properties.$current_url,'https://dollair.app/');assert.equal(p.properties.$referring_domain,'x.com');assert.equal(p.properties.utm_source,'twitter');
 assert.match(p.distinct_id,/^[a-f0-9-]{36}$/);assert.doesNotMatch(JSON.stringify(b.calls),/SECRET|private\/status/);
 assert.equal(b.calls[0].options.credentials,'omit');assert.equal(b.calls[0].options.referrerPolicy,'no-referrer');assert.equal(b.calls[0].options.keepalive,true);
});
test('same anonymous identity, session and campaign attribution survive the OAuth page round trip',()=>{
 const a=browser();a.a.configure(settings);a.a.setConsent('granted');a.a.track('ea_x_start');
 const b=browser({local:a.local,session:a.session,href:'https://dollair.app/?early=1'});b.a.configure(settings);b.a.track('ea_x_connected');
 assert.equal(a.calls[0].payload.distinct_id,b.calls[1].payload.distinct_id);
 assert.equal(a.calls[0].payload.properties.$session_id,b.calls[1].payload.properties.$session_id);
 assert.equal(b.calls[1].payload.properties.utm_campaign,'early');
});
test('consent withdrawal removes identifiers, stops all requests and creates a new visitor only after renewed opt-in',()=>{
 const b=browser();b.a.configure(settings);b.a.setConsent('granted');const old=b.calls[0].payload.distinct_id,n=b.calls.length;
 b.a.setConsent('denied');b.a.track('ea_application_submitted');assert.equal(b.calls.length,n);assert.equal(b.local.m.has('dl.analytics.visitor.v1'),false);assert.equal(b.session.m.size,0);
 b.a.setConsent('granted');assert.notEqual(b.calls.at(-1).payload.distinct_id,old);
});
test('DNT and GPC prevent analytics even when consent was previously granted',()=>{
 for(const option of ['dnt','gpc']){const local=store();local.setItem('dl.analytics.choice.v1',JSON.stringify({value:'granted',at:Date.now()}));const b=browser({local,[option]:true});b.a.configure(settings);b.a.setConsent('granted');b.a.track('ea_open');assert.equal(b.calls.length,0);}
});
test('blocked storage and an offline analytics destination never throw into the application',async()=>{
 const b=browser({blockedStorage:true,offline:true});assert.doesNotThrow(()=>{b.a.configure(settings);b.a.setConsent('granted');b.a.track('ea_application_submitted');});await new Promise(resolve=>setImmediate(resolve));assert.equal(b.calls.length,2);
});
test('milestones deduplicate and one page cannot generate unlimited ingestion requests',()=>{
 const b=browser();b.a.configure(settings);b.a.setConsent('granted');for(let i=0;i<1000;i++)b.a.track('ea_tasks_complete',{},true);
 assert.equal(b.calls.length,2);for(let i=0;i<1000;i++)b.a.track('ea_check_started');assert.equal(b.calls.length,200);
});
test('public HTML loads analytics exactly once; CSP allows only configured regional ingestion and never private keys',async t=>{
 const app=await startGame({port:0,siteMode:'public',publicOrigin:'https://dollair.example',earlyAccess:{analyticsToken:settings.projectToken,analyticsHost:settings.apiHost}});t.after(()=>app.close());
 const get=route=>new Promise((resolve,reject)=>{http.get({hostname:'127.0.0.1',port:app.server.address().port,path:route,headers:{Host:'dollair.example'}},res=>{let body='';res.on('data',x=>body+=x);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));}).on('error',reject);});
 for(const route of ['/','/privacy','/terms','/whitepaper']){const p=await get(route);assert.equal(p.status,200);assert.equal((p.body.match(/src="\/landing\/analytics.js"/g)||[]).length,1);assert.match(p.headers['content-security-policy'],/connect-src 'self' https:\/\/eu.i.posthog.com;/);assert.doesNotMatch(p.headers['content-security-policy'],/us.i.posthog|unsafe-eval|\*/);}
 assert.equal((await get('/landing/analytics.js')).status,200);assert.equal((await get('/play')).status,404);assert.equal((await get('/api/lab/health')).status,404);
 const c=JSON.parse((await get('/api/early/config')).body);assert.equal(c.analytics.projectToken,settings.projectToken);assert.equal(c.analytics.environment,'qa');assert.equal(c.analytics.country,'Unknown');
});
