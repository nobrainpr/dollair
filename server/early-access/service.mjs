/** Real Early Access identity and applications, isolated from game accounts/state. */
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync} from 'node:fs';
import path from 'node:path';
import {isIP} from 'node:net';
import {randomBytes,createHash,createHmac,createCipheriv,createDecipheriv,timingSafeEqual} from 'node:crypto';
import {createXClient,xError} from './x-client.mjs';
import {createCostLedger} from './cost-ledger.mjs';
import {postUrl} from './preview.mjs';
import {analyticsConfig} from './analytics-config.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const random=()=>randomBytes(32).toString('base64url');
const DAY=86400000,TASKS=['follow','like','repost','comment'];
export const EARLY_ROUTES=new Set(['/api/early/config','/api/early/session','/api/early/x/start','/api/early/x/callback','/api/early/verify','/api/early/apply','/api/early/logout']);
const fail=(status,code,message)=>xError(code,message,status);
const cookieValue=(req,name)=>(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='))?.slice(name.length+1)||'';
const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
async function readBody(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw fail(415,'JSON_REQUIRED','Send JSON.');
  let size=0,parts=[];for await(const part of req){size+=part.length;if(size>12000)throw fail(413,'BODY_TOO_LARGE','The form is too large.');parts.push(part);}
  try{const value=JSON.parse(Buffer.concat(parts).toString());if(!value||Array.isArray(value)||typeof value!=='object')throw Error();return value;}catch{throw fail(400,'INVALID_FORM','The form could not be read.');}
}
export function earlyOptionsFromEnv(env=process.env){return {enabled:env.DL_EARLY_ENABLED==='1',clientId:env.DL_X_CLIENT_ID,clientSecret:env.DL_X_CLIENT_SECRET,tokenKey:env.DL_EARLY_TOKEN_KEY,gameIdentityKey:env.DL_EARLY_GAME_IDENTITY_KEY,campaignPost:env.DL_EARLY_POST_URL||null,dbPath:env.DL_EARLY_DB_PATH,trustProxy:env.DL_EARLY_TRUST_PROXY==='1',waveSize:Number(env.DL_EARLY_WAVE_SIZE??50),openWaves:Number(env.DL_EARLY_OPEN_WAVES??1),analyticsToken:env.DL_ANALYTICS_PROJECT_TOKEN||'',analyticsHost:env.DL_ANALYTICS_API_HOST||'',dailyBudgetUsd:Number(env.DL_EARLY_DAILY_BUDGET_USD??5),hourlyCheckLimit:Number(env.DL_EARLY_HOURLY_CHECKS??6),lifetimeCheckLimit:Number(env.DL_EARLY_LIFETIME_CHECKS??20)};}
export function createEarlyAccess({origin,aliases=[],dbPath,enabled=false,clientId='',clientSecret='',tokenKey='',gameIdentityKey='',campaignPost=null,analyticsToken='',analyticsHost='',client=null,fetchImpl=fetch,now=Date.now,trustProxy=false,waveSize=50,openWaves=1,dailyBudgetUsd=5,hourlyCheckLimit=6,lifetimeCheckLimit=20,log=entry=>console.warn(JSON.stringify(entry))}={}){
  const base=new URL(origin),secure=base.protocol==='https:',local=['127.0.0.1','localhost','[::1]'].includes(base.hostname);
  if(enabled&&!secure&&!local)throw Error('Early Access requires HTTPS or local loopback.');
  let key;
  if(tokenKey){if(!/^[a-f0-9]{64}$/i.test(tokenKey))throw Error('DL_EARLY_TOKEN_KEY must contain 64 hexadecimal characters.');key=Buffer.from(tokenKey,'hex');}
  let identityKey;
  if(gameIdentityKey){if(!/^[a-f0-9]{64}$/i.test(gameIdentityKey))throw Error('DL_EARLY_GAME_IDENTITY_KEY must contain 64 hexadecimal characters.');identityKey=Buffer.from(gameIdentityKey,'hex');}
  if(enabled&&(!clientId||!clientSecret||!key||!dbPath))throw Error('Early Access requires X credentials, a token key and a separate database path.');
  const post=campaignPost?postUrl(campaignPost,'dollair_app'):null,postId=post?new URL(post).pathname.split('/').pop():null;
  const analytics=analyticsConfig({token:analyticsToken,host:analyticsHost,origin});
  const sessionName=secure?'__Host-dl_ea':'dl_ea',flowName=secure?'__Host-dl_ea_flow':'dl_ea_flow',waveName=secure?'__Host-dl_wave':'dl_wave';
  if(!Number.isFinite(dailyBudgetUsd)||dailyBudgetUsd<0||dailyBudgetUsd>1000||![hourlyCheckLimit,lifetimeCheckLimit].every(n=>Number.isSafeInteger(n)&&n>0)||!Number.isSafeInteger(waveSize)||waveSize<1||waveSize>100000||!Number.isSafeInteger(openWaves)||openWaves<0||openWaves>100000)throw Error('Invalid Early Access budget, wave or attempt limits.');
  const origins=new Set([origin,...aliases]);let x=client;
  const seal=value=>{const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),data=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');};
  const unseal=value=>{const bytes=Buffer.from(value,'base64'),cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString());};
  let db,campaignFlight;const limits=new Map(),inFlight=new Map();
  if(enabled){mkdirSync(path.dirname(dbPath),{recursive:true,mode:0o700});db=new DatabaseSync(dbPath);if(process.platform!=='win32')chmodSync(dbPath,0o600);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS ea_profiles(id TEXT PRIMARY KEY,username TEXT NOT NULL,tokens TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ea_sessions(token TEXT PRIMARY KEY,profile TEXT NOT NULL REFERENCES ea_profiles(id),expires INTEGER NOT NULL,ref TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS ea_flows(state TEXT PRIMARY KEY,binding TEXT NOT NULL,verifier TEXT NOT NULL,expires INTEGER NOT NULL,ref TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ea_checks(profile TEXT PRIMARY KEY REFERENCES ea_profiles(id),campaign TEXT NOT NULL,results TEXT NOT NULL,checked INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ea_applications(id INTEGER PRIMARY KEY,profile TEXT NOT NULL UNIQUE REFERENCES ea_profiles(id),code TEXT NOT NULL UNIQUE,campaign TEXT NOT NULL,referrer TEXT REFERENCES ea_profiles(id),created TEXT NOT NULL,access_status TEXT NOT NULL DEFAULT 'waitlist',wave INTEGER);
      CREATE TABLE IF NOT EXISTS ea_verify_usage(profile TEXT PRIMARY KEY REFERENCES ea_profiles(id),started INTEGER NOT NULL,count INTEGER NOT NULL);`);
  }
  if(enabled){
    const applicationColumns=new Set(db.prepare('PRAGMA table_info(ea_applications)').all().map(row=>row.name));
    if(!applicationColumns.has('access_status'))db.exec("ALTER TABLE ea_applications ADD COLUMN access_status TEXT NOT NULL DEFAULT 'waitlist'");
    if(!applicationColumns.has('wave'))db.exec('ALTER TABLE ea_applications ADD COLUMN wave INTEGER');
    db.exec('CREATE TABLE IF NOT EXISTS ea_confirmations(profile TEXT NOT NULL REFERENCES ea_profiles(id),campaign TEXT NOT NULL,task TEXT NOT NULL,confirmed INTEGER NOT NULL,PRIMARY KEY(profile,campaign,task));'+
      'CREATE TABLE IF NOT EXISTS ea_campaign_cache(campaign TEXT PRIMARY KEY,account_id TEXT NOT NULL,checked INTEGER NOT NULL);');
    const columns=new Set(db.prepare('PRAGMA table_info(ea_verify_usage)').all().map(row=>row.name));
    if(!columns.has('total')){db.exec('ALTER TABLE ea_verify_usage ADD COLUMN total INTEGER NOT NULL DEFAULT 0');db.exec('UPDATE ea_verify_usage SET total=count');}
    if(!columns.has('last_attempt'))db.exec('ALTER TABLE ea_verify_usage ADD COLUMN last_attempt INTEGER NOT NULL DEFAULT 0');
    // Preserve authentic confirmations already saved by the previous public release.
    for(const task of TASKS)db.prepare('INSERT OR IGNORE INTO ea_confirmations SELECT profile,CASE WHEN ?=? THEN ? ELSE campaign END,?,checked FROM ea_checks WHERE json_valid(results) AND json_extract(results,?)=?')
      .run(task,'follow','account:dollair_app',task,'$.'+task,'verified');
    const ledger=createCostLedger({db,dailyMicroUsd:Math.round(dailyBudgetUsd*1000000),now,log});
    if(!x)x=createXClient({clientId,clientSecret,redirectUri:origin+'/api/early/x/callback',fetchImpl,beforeRequest:meta=>ledger.start(meta),afterRequest:(id,result)=>ledger.finish(id,result)});
  }
  const confirmationKey=task=>task==='follow'?'account:dollair_app':postId||'';
  function confirm(p,task){db.prepare('INSERT OR IGNORE INTO ea_confirmations VALUES(?,?,?,?)').run(p.id,confirmationKey(task),task,now());}
  function complete(v){return ['follow','repost','comment'].every(task=>v[task]==='verified');}
  async function campaign(token){
    const key=postId||'';
    const cached=db.prepare('SELECT account_id AS accountId FROM ea_campaign_cache WHERE campaign=?').get(key);
    if(cached)return cached;
    if(campaignFlight)return campaignFlight;
    campaignFlight=(async()=>{
      const known=db.prepare('SELECT account_id FROM ea_campaign_cache ORDER BY checked DESC LIMIT 1').get()?.account_id;
      const result=await x.campaign(token,postId,known);
      db.prepare('INSERT OR REPLACE INTO ea_campaign_cache VALUES(?,?,?)').run(key,result.accountId,now());
      return result;
    })();
    try{return await campaignFlight;}finally{campaignFlight=null;}
  }
  function cookies(res,values){res.setHeader('Set-Cookie',values.map(([name,value,age])=>`${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure?'; Secure':''}`));}
  function json(res,status,data){const value=JSON.stringify(data);res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Cookie','Content-Length':Buffer.byteLength(value)});res.end(value);}
  function rate(req){const stamp=now(),peer=req.socket.remoteAddress||'local',forwarded=req.headers['cf-connecting-ip'];const loopback=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer);const id=trustProxy&&loopback&&typeof forwarded==='string'&&isIP(forwarded)?forwarded:peer;let row=limits.get(id);if(!row||row.until<stamp){row={until:stamp+60000,count:0};limits.set(id,row);}if(++row.count>60)throw fail(429,'RATE_LIMIT','Too many requests. Wait a minute and try again.');if(limits.size>1000)for(const [id,row]of limits)if(row.until<stamp)limits.delete(id);}
  function session(req){return db.prepare('SELECT p.*,s.ref FROM ea_sessions s JOIN ea_profiles p ON p.id=s.profile WHERE s.token=? AND s.expires>?').get(sha(cookieValue(req,sessionName)),now());}
  function checks(p){
    const row=db.prepare('SELECT * FROM ea_checks WHERE profile=? AND campaign=?').get(p.id,postId||'');
    const result=row?{...JSON.parse(row.results),checkedAt:row.checked}:{...Object.fromEntries(TASKS.map(t=>[t,t==='follow'||postId?'pending':'unconfigured'])),checkedAt:null};
    for(const task of ['follow','repost','comment'])if(db.prepare('SELECT 1 FROM ea_confirmations WHERE profile=? AND campaign=? AND task=?').get(p.id,confirmationKey(task),task))result[task]='verified';
    result.like=postId?'not_checked':'unconfigured';
    return result;
  }
  let admissionSyncCount=-1;
  function syncAdmissions(){
    if(!db)return;
    const count=db.prepare('SELECT COUNT(*) AS total FROM ea_applications').get().total;
    if(count===admissionSyncCount)return;
    const rows=db.prepare('SELECT id FROM ea_applications ORDER BY id').all();
    const update=db.prepare('UPDATE ea_applications SET access_status=?,wave=? WHERE id=?');
    rows.forEach((row,index)=>{const rank=index+1,wave=Math.floor((rank-1)/waveSize)+1,admitted=wave<=openWaves;update.run(admitted?'admitted':'waitlist',admitted?wave:null,row.id);});
    admissionSyncCount=count;
  }
  function waveCookie(p){
    const app=db.prepare("SELECT access_status FROM ea_applications WHERE profile=?").get(p.id);
    if(!app||app.access_status!=='admitted')return null;
    const payload=Buffer.from(JSON.stringify({profile:p.id,expires:now()+30*DAY})).toString('base64url');
    const signature=createHmac('sha256',key).update('game-access\\0'+payload).digest('base64url');
    return [waveName,payload+'.'+signature,30*86400];
  }
  function waveProfile(req){
    syncAdmissions();
    const raw=cookieValue(req,waveName),dot=raw.lastIndexOf('.');if(dot<1||raw.length>1024)return false;
    const payload=raw.slice(0,dot),signature=raw.slice(dot+1),expected=createHmac('sha256',key).update('game-access\\0'+payload).digest('base64url');
    if(!safeEqual(signature,expected))return false;
    let value;try{value=JSON.parse(Buffer.from(payload,'base64url').toString());}catch{return false;}
    if(typeof value.profile!=='string'||!Number.isSafeInteger(value.expires)||value.expires<=now())return false;
    const app=db.prepare("SELECT a.access_status,p.username FROM ea_applications a JOIN ea_profiles p ON p.id=a.profile WHERE a.profile=?").get(value.profile);
    return app?.access_status==='admitted'?{profile:value.profile,username:app.username}:false;
  }
  function gameAccess(req){return Boolean(waveProfile(req));}
  function gameIdentity(req){
    const user=waveProfile(req);if(!user)return null;
    const payload=Buffer.from(JSON.stringify({profile:user.profile,username:user.username,origin,expires:now()+60000})).toString('base64url');
    const signature=createHmac('sha256',identityKey).update('game-identity\\0'+payload).digest('base64url');
    return payload+'.'+signature;
  }
  function state(p){syncAdmissions();const app=db.prepare('SELECT * FROM ea_applications WHERE profile=?').get(p.id);const referrals=app?db.prepare('SELECT p.username,a.created FROM ea_applications a JOIN ea_profiles p ON p.id=a.profile WHERE a.referrer=? ORDER BY a.id DESC LIMIT 20').all(p.id):[];
    return {preview:false,profile:{username:p.username},verification:checks(p),application:app?{number:app.id,code:app.code,created:app.created,status:'pending_review',accessStatus:app.access_status,wave:app.wave,referralCount:db.prepare('SELECT count(*) AS total FROM ea_applications WHERE referrer=?').get(p.id).total,referrals}:null};}
  async function accessToken(p){const tokens=unseal(p.tokens);if(tokens.expiresAt>now()+30000)return tokens.accessToken;if(!tokens.refreshToken)throw fail(401,'X_RECONNECT','Please reconnect your X account.');const refreshed=await x.refresh(tokens.refreshToken);db.prepare('UPDATE ea_profiles SET tokens=? WHERE id=?').run(seal({...refreshed,refreshToken:refreshed.refreshToken||tokens.refreshToken}),p.id);return refreshed.accessToken;}
  async function verify(p,data){
    const initial=checks(p);
    let replyId=null;
    if(initial.comment!=='verified'&&data.comment){try{replyId=new URL(postUrl(data.comment,p.username)).pathname.split('/').pop();}catch{throw fail(422,'COMMENT_URL','Use the link to your own reply on X.');}}
    if((postId?['follow','repost','comment']:['follow']).every(task=>checks(p)[task]==='verified'))return;
    if(inFlight.has(p.id))return inFlight.get(p.id);
    const work=(async()=>{
      const usage=db.prepare('SELECT * FROM ea_verify_usage WHERE profile=?').get(p.id);
      if(usage?.last_attempt&&now()-usage.last_attempt<30000)return;
      if(usage?.total>=lifetimeCheckLimit)throw fail(429,'CHECK_LIMIT','You have reached the check limit. Please try again later.');
      const freshHour=!usage||now()-usage.started>=3600000;
      if(!freshHour&&usage.count>=hourlyCheckLimit)throw fail(429,'CHECK_LIMIT','You have reached the hourly check limit. Please try again later.');
      db.prepare('INSERT INTO ea_verify_usage(profile,started,count,total,last_attempt) VALUES(?,?,1,1,?) ON CONFLICT(profile) DO UPDATE SET started=excluded.started,count=?,total=total+1,last_attempt=excluded.last_attempt')
        .run(p.id,freshHour?now():usage.started,now(),freshHour?1:usage.count+1);
      const results=checks(p);
      const save=()=>db.prepare('INSERT INTO ea_checks VALUES(?,?,?,?) ON CONFLICT(profile) DO UPDATE SET campaign=excluded.campaign,results=excluded.results,checked=excluded.checked')
        .run(p.id,postId||'',JSON.stringify(results),now());
      async function check(fn,keys){
        const needed=keys.filter(task=>results[task]!=='verified');
        if(!needed.length)return;
        try{
          const next=await fn();
          for(const task of needed){results[task]=next[task];if(next[task]==='verified')confirm(p,task);}
        }catch(error){
          for(const task of needed)results[task]='unavailable';
          if(error.code==='CHECKS_PAUSED'||error.code==='X_RECONNECT'){save();throw error;}
        }
      }
      try{
        const token=await accessToken(p);
        const target=postId||results.follow!=='verified'?await campaign(token):null;
        if(results.follow!=='verified')await check(()=>x.follow(token,p.id,target.accountId),['follow']);
        if(postId){
          if(results.repost!=='verified'||results.comment!=='verified'&&!replyId)await check(()=>x.posts(token,p.id,postId),['repost','comment']);
          if(replyId&&results.comment!=='verified')await check(async()=>({comment:await x.reply(token,p.id,postId,replyId)}),['comment']);
        }
      }catch(error){save();throw error;}
      save();
    })();
    inFlight.set(p.id,work);try{await work;}finally{inFlight.delete(p.id);}
  }
  function redirect(res,error=null){res.writeHead(303,{Location:'/?early=1'+(error?'&ea_error='+encodeURIComponent(error):''),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();}
  return {analytics,close(){db?.close();},async handle(req,res){
    const url=new URL(req.url,origin),route=url.pathname;if(!route.startsWith('/api/early/'))return false;
    try{
      if(['GET','HEAD'].includes(req.method)&&route==='/api/early/config'){json(res,200,{preview:false,oauthConfigured:enabled,xAccount:'https://x.com/dollair_app',campaignPost:post,applicationsOpen:enabled&&!!postId,...(analytics?{analytics:{...analytics,country:trustProxy&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&/^[A-Z]{2}$/.test(req.headers['cf-ipcountry']||'')?req.headers['cf-ipcountry']:'Unknown'}}:{}),dates:{earlyAccess:null,publicLaunch:null,tokenLaunch:null}});return true;}
      if(!enabled)throw fail(503,'NOT_OPEN','X sign-in is not configured. Applications are not open yet.');
      rate(req);
      if(req.method==='GET'&&route==='/api/early/x/callback'){
        const flowState=url.searchParams.get('state')||'',binding=cookieValue(req,flowName),stored=db.prepare('SELECT * FROM ea_flows WHERE state=? AND expires>?').get(sha(flowState),now());
        if(!stored||!binding||!safeEqual(stored.binding,sha(binding)))throw fail(400,'OAUTH_STATE','Your sign-in expired. Please start again.');
        db.prepare('DELETE FROM ea_flows WHERE state=?').run(sha(flowState));cookies(res,[[flowName,'',0]]);
        if(url.searchParams.has('error')){redirect(res,'denied');return true;}
        const code=url.searchParams.get('code');if(!code||code.length>4096)throw fail(400,'OAUTH_CODE','Please start X sign-in again.');
        let stage='token';
        try{
          const tokens=await x.exchange({code,verifier:unseal(stored.verifier)});stage='profile';const profile=await x.me(tokens.accessToken),token=random();stage='store';
          db.prepare('INSERT INTO ea_profiles VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET username=excluded.username,tokens=excluded.tokens').run(profile.id,profile.username,seal(tokens),now());
          db.prepare('DELETE FROM ea_sessions WHERE token=? OR expires<?').run(sha(cookieValue(req,sessionName)),now());db.prepare('INSERT INTO ea_sessions VALUES(?,?,?,?)').run(sha(token),profile.id,now()+7*DAY,stored.ref);
          cookies(res,[[flowName,'',0],[sessionName,token,7*86400]]);redirect(res);return true;
        }catch(error){try{log({event:'early.x.callback_failed',stage,code:['X_UNAVAILABLE','X_RECONNECT','X_SCOPE','X_CREDITS','X_RATE_LIMIT'].includes(error.code)?error.code:'INTERNAL',upstreamStatus:Number.isInteger(error.upstreamStatus)?error.upstreamStatus:null,networkCode:['ENETUNREACH','EAI_AGAIN','ENOTFOUND','ETIMEDOUT','ECONNREFUSED','ECONNRESET','UND_ERR_CONNECT_TIMEOUT','OTHER'].includes(error.networkCode)?error.networkCode:null});}catch{}redirect(res,'unavailable');return true;}
      }
      if(req.method==='GET'&&route==='/api/early/session'){const p=session(req);if(p)syncAdmissions();const token=p&&waveCookie(p);if(token)cookies(res,[token]);json(res,200,p?state(p):{preview:false,profile:null,application:null});return true;}
      if(req.method!=='POST')throw fail(405,'METHOD','Method not allowed.');
      if(!origins.has(req.headers.origin)||req.headers['sec-fetch-site']==='cross-site')throw fail(403,'ORIGIN','Open this form on the DOLLAIR website.');
      const data=await readBody(req);
      if(route==='/api/early/x/start'){
        const state=random(),binding=random(),verifier=randomBytes(48).toString('base64url'),ref=/^[A-F0-9]{12}$/.test(data.ref||'')?data.ref:'';
        db.prepare('DELETE FROM ea_flows WHERE expires<?').run(now());db.prepare('INSERT INTO ea_flows VALUES(?,?,?,?,?)').run(sha(state),sha(binding),seal(verifier),now()+600000,ref);
        cookies(res,[[flowName,binding,600]]);json(res,200,{url:x.authorizationUrl({state,challenge:createHash('sha256').update(verifier).digest('base64url')})});return true;
      }
      if(route==='/api/early/preview/session')throw fail(404,'NOT_FOUND','Not found.');
      const p=session(req);if(!p)throw fail(401,'PROFILE_REQUIRED','Sign in with X first.');
      if(route==='/api/early/logout'){db.prepare('DELETE FROM ea_sessions WHERE token=?').run(sha(cookieValue(req,sessionName)));cookies(res,[[sessionName,'',0],[waveName,'',0]]);json(res,200,{ok:true});return true;}
      if(route==='/api/early/verify'){await verify(p,data);json(res,200,state(p));return true;}
      if(route==='/api/early/apply'){
        if(db.prepare('SELECT id FROM ea_applications WHERE profile=?').get(p.id)){syncAdmissions();const token=waveCookie(p);if(token)cookies(res,[token]);json(res,200,state(p));return true;}
        if(!postId)throw fail(409,'CAMPAIGN_PENDING','The launch post has not been published yet. Your X sign-in is saved.');
        const v=checks(p);if(!complete(v))throw fail(422,'TASKS_REQUIRED','Complete the X tasks before submitting.');
        const ref=p.ref||(/^[A-F0-9]{12}$/.test(data.ref||'')?data.ref:''),referrer=ref?db.prepare('SELECT profile FROM ea_applications WHERE code=?').get(ref)?.profile:null;
        db.prepare('INSERT INTO ea_applications(profile,code,campaign,referrer,created) VALUES(?,?,?,?,?) ON CONFLICT(profile) DO NOTHING').run(p.id,randomBytes(6).toString('hex').toUpperCase(),postId,referrer&&referrer!==p.id?referrer:null,new Date(now()).toISOString());
        syncAdmissions();const token=waveCookie(p);if(token)cookies(res,[token]);
        json(res,201,state(p));return true;
      }
      throw fail(404,'NOT_FOUND','Not found.');
    }catch(error){if(route==='/api/early/x/callback'){cookies(res,[[flowName,'',0]]);redirect(res,'expired');}else json(res,error.status||500,{error:error.status?error.message:'Your request could not be saved. Please try again.',code:error.status?error.code:'SAVE_FAILED'});}
    return true;
  },gameAccess,gameIdentity};
}
