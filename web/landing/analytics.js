/* Explicit opt-in events. No DOM autocapture, X identity, replay or remote SDK. */
(()=>{
 'use strict';
 if(window.DLAnalytics)return;
 const allowed=new Set(['$pageview','$pageleave','ea_open','ea_x_start','ea_x_connected','ea_task_open','ea_check_started','ea_check_result','ea_follow_verified','ea_repost_verified','ea_comment_verified','ea_tasks_complete','ea_application_started','ea_application_submitted','ea_error','ea_closed']);
 const choiceKey='dl.analytics.choice.v1',visitorKey='dl.analytics.visitor.v1',sessionKey='dl.analytics.session.v1',sourceKey='dl.analytics.source.v1',ttl=90*86400000;
 let config=null,choice=null,visitor=null,session=null,banner=null,stage=null,lastPath='',pageStarted=Date.now(),sent=0;
 const once=new Set(),originalReferrer=document.referrer;
 const blocked=()=>navigator.globalPrivacyControl===true||navigator.doNotTrack==='1';
 function read(key,storage=null){try{return JSON.parse((storage==='session'?window.sessionStorage:window.localStorage).getItem(key)||'null');}catch{return null;}}
 function save(key,value,storage=null){try{(storage==='session'?window.sessionStorage:window.localStorage).setItem(key,JSON.stringify(value));}catch{}}
 function remove(key,storage=null){try{(storage==='session'?window.sessionStorage:window.localStorage).removeItem(key);}catch{}}
 function consent(){return choice?.value==='granted'&&Date.now()-choice.at<ttl&&!blocked();}
 function route(){return ['/','/index.html','/whitepaper','/terms','/privacy'].includes(location.pathname)?location.pathname.replace('/index.html','/'):'/';}
 function clean(v){return typeof v==='string'&&/^[A-Za-z0-9 _.-]{1,80}$/.test(v)?v:undefined;}
 function referrer(){try{const u=new URL(originalReferrer);return ['http:','https:'].includes(u.protocol)?u.hostname:'';}catch{return '';}}
 function identity(){
  if(!visitor||Date.now()-visitor.at>=ttl){visitor={id:crypto.randomUUID(),at:Date.now()};save(visitorKey,visitor);}
  if(!session||Date.now()-session.last>=1800000){session={id:crypto.randomUUID(),window:crypto.randomUUID(),last:Date.now()};once.clear();}
  session.last=Date.now();save(sessionKey,session, 'session');
 }
 function properties(extra){
  const q=new URL(location.href).searchParams,p={$process_person_profile:false,$geoip_disable:true,$ip:'0.0.0.0',$current_url:location.origin+route(),$pathname:route(),$host:location.hostname,$referring_domain:referrer(),$session_id:session.id,$window_id:session.window,environment:config.environment,country:config.country,$geoip_country_code:config.country,$device_type:/iPad|Tablet/i.test(navigator.userAgent)?'Tablet':/Mobile|Android|iPhone/i.test(navigator.userAgent)?'Mobile':'Desktop'};
  for(const k of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term']){const v=clean(q.get(k));if(v)p[k]=v;}
  const stored=read(sourceKey, 'session');
  if(!stored)save(sourceKey,{...Object.fromEntries(Object.entries(p).filter(([k])=>k.startsWith('utm_'))),$referring_domain:p.$referring_domain}, 'session');
  else for(const[k,v]of Object.entries(stored))if(k.startsWith('utm_')&&clean(v)||k==='$referring_domain'&&typeof v==='string'&&/^[A-Za-z0-9.-]{0,253}$/.test(v))p[k]=v;
  for(const k of ['task','stage','code','follow','repost','comment','complete','duration_seconds']){
   const v=extra?.[k];
   if(k==='task'&&['follow','like','repost','comment'].includes(v)||k==='stage'&&['profile','tasks','application','auth','open','verify','apply','config','session'].includes(v)||k==='code'&&typeof v==='string'&&/^[A-Z_]{1,40}$/.test(v))p[k]=v;
   else if(['follow','repost','comment','complete'].includes(k)&&typeof v==='boolean')p[k]=v;
   else if(k==='duration_seconds'&&Number.isFinite(v))p[k]=Math.max(0,Math.min(86400,Math.round(v)));
  }
  return p;
 }
 function track(event,extra={},unique=false){
  if(!config||!consent()||!allowed.has(event)||sent>=200)return;
  identity();const key=event+':'+(extra.task||'');
  if(unique&&once.has(key))return;if(unique)once.add(key);
  const payload={api_key:config.projectToken,event,distinct_id:visitor.id,uuid:crypto.randomUUID(),timestamp:new Date().toISOString(),properties:properties(extra)};sent++;
  try{Promise.resolve(fetch(config.apiHost+'/i/v0/e/',{method:'POST',mode:'cors',credentials:'omit',keepalive:true,referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})).catch(()=>{});}catch{}
 }
 function page(){if(!config||!consent())return;const path=route();if(path===lastPath)return;if(lastPath)track('$pageleave',{duration_seconds:(Date.now()-pageStarted)/1000});lastPath=path;pageStarted=Date.now();track('$pageview');}
 function hide(){banner?.remove();banner=null;}
 function controls(){
  if(!config)return;const footer=document.querySelector('footer');
  if(footer&&!footer.querySelector('[data-dl-analytics-settings]')){
   const b=document.createElement('button');b.type='button';b.className='dl-analytics-settings';b.dataset.dlAnalyticsSettings='';b.textContent='Analytics settings';b.addEventListener('click',()=>show());footer.append(b);
  }
 }
 function show(){
  if(!config)return;
  if(!banner){banner=document.createElement('aside');banner.className='dl-analytics-choice';banner.setAttribute('aria-label','Site analytics');
   banner.innerHTML='<div><strong>Help us improve DOLLAIR?</strong><p>Allow anonymous visit and registration statistics with PostHog. No X usernames, wallet details or session recordings. <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a></p></div><div class="dl-analytics-actions"><button type="button" data-choice="granted">Allow analytics</button><button type="button" data-choice="denied">Decline</button></div>';
   banner.addEventListener('click',e=>{const b=e.target.closest('[data-choice]');if(b)setConsent(b.dataset.choice);});
  }
  const content=document.querySelector('.ea-dialog[open] .ea-content');
  if(content){banner.classList.add('in-dialog');if(!content.contains(banner))content.prepend(banner);}
  else{banner.classList.remove('in-dialog');if(banner.parentElement!==document.body)document.body.append(banner);}
  banner.querySelector('[data-choice=granted]').disabled=blocked();
  if(blocked())banner.querySelector('p').textContent='Analytics is disabled by your browser privacy preference. Registration works without it.';
 }
 function setConsent(value){
  if(!['granted','denied'].includes(value)||value==='granted'&&blocked())return;
  choice={value,at:Date.now()};save(choiceKey,choice);
  if(value==='denied'){visitor=null;session=null;remove(visitorKey);remove(sessionKey, 'session');remove(sourceKey, 'session');once.clear();lastPath='';}
  hide();if(consent()){page();if(stage){track('ea_open',{},true);if(stage!=='profile')track('ea_x_connected',{},true);}}
 }
 function configure(value){
  if(config||!value)return;
  if(!/^phc_[A-Za-z0-9_-]{20,160}$/.test(value.projectToken||'')||!['https://eu.i.posthog.com','https://us.i.posthog.com'].includes(value.apiHost)||!['production','qa'].includes(value.environment))return;
  config={projectToken:value.projectToken,apiHost:value.apiHost,environment:value.environment,country:/^[A-Z]{2}$/.test(value.country||'')?value.country:'Unknown'};
  choice=read(choiceKey);visitor=read(visitorKey);session=read(sessionKey, 'session');
  const valid=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
  if(!visitor||!valid(visitor.id)||!Number.isFinite(visitor.at))visitor=null;
  if(!session||!valid(session.id)||!valid(session.window)||!Number.isFinite(session.last))session=null;if(choice&&Date.now()-choice.at>=ttl)choice=null;
  controls();if(!choice&&!blocked())show();page();
 }
 function mount(nextStage){stage=nextStage;controls();if(banner)show();page();}
 function closed(){stage=null;if(banner)show();}
 window.addEventListener('pagehide',()=>{if(lastPath)track('$pageleave',{duration_seconds:(Date.now()-pageStarted)/1000});});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){controls();page();}});
 window.DLAnalytics={configure,track,mount,closed,setConsent};
})();
