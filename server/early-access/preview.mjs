/** Local-only application preview. This is deliberately NOT X authentication. */
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';

const COOKIE='dl_ea_preview';
const sha=value=>createHash('sha256').update(value).digest('hex');
const fail=(status,message,code='INVALID_REQUEST')=>Object.assign(new Error(message),{status,code});
const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
const handle=value=>text(value,100).replace(/^@/,'');
export function postUrl(value,owner=null){
  try{
    const u=new URL(value),m=u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})\/?$/);
    if(u.protocol!=='https:'||!['x.com','www.x.com','twitter.com','www.twitter.com'].includes(u.hostname)||u.username||u.password||u.port||!m)throw Error();
    if(owner&&m[1].toLowerCase()!==owner.toLowerCase())throw Error();
    return `https://x.com/${m[1]}/status/${m[2]}`;
  }catch{throw fail(422,owner?'Use a link to a post by your test profile: https://x.com/your_name/status/123.':'Use a post link on x.com or twitter.com.',owner?'QUOTE_OWNER':'POST_URL');}
}
async function body(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw fail(415,'Send JSON.','JSON_REQUIRED');
  let bytes=0,parts=[];
  for await(const chunk of req){bytes+=chunk.length;if(bytes>12000)throw fail(413,'This form is too large.','BODY_TOO_LARGE');parts.push(chunk);}
  try{const data=JSON.parse(Buffer.concat(parts).toString());if(!data||Array.isArray(data)||typeof data!=='object')throw Error();return data;}catch{throw fail(400,'The form could not be read. Please try again.','INVALID_FORM');}
}
export function createEarlyPreview({enabled=false,dbPath,origin,aliases=[]}={}){
  const base=new URL(origin),local=['127.0.0.1','localhost','[::1]'].includes(base.hostname);
  if(enabled&&(!local||base.protocol!=='http:'))throw Error('Early Access preview must use a local HTTP origin.');
  const origins=new Set([origin,...aliases]);
  let db;
  if(enabled){
    mkdirSync(path.dirname(dbPath),{recursive:true});db=new DatabaseSync(dbPath);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS profiles(id INTEGER PRIMARY KEY,username TEXT NOT NULL UNIQUE COLLATE NOCASE,name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,profile INTEGER NOT NULL REFERENCES profiles(id),expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS applications(id INTEGER PRIMARY KEY,profile INTEGER NOT NULL UNIQUE REFERENCES profiles(id),code TEXT NOT NULL UNIQUE,quote TEXT NOT NULL,referrer INTEGER REFERENCES profiles(id),created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS collaborations(id INTEGER PRIMARY KEY,profile INTEGER NOT NULL REFERENCES profiles(id),nonce TEXT NOT NULL,project TEXT NOT NULL,about TEXT NOT NULL,posted INTEGER NOT NULL,url TEXT NOT NULL,method TEXT NOT NULL,contact TEXT NOT NULL,created TEXT NOT NULL,UNIQUE(profile,nonce));`);
  }
  const demoEndsAt=Date.now()+3*86400000+6*3600000+24*60000;
  const limits=new Map();
  function rate(req){
    const key=req.socket.remoteAddress,now=Date.now(),entry=limits.get(key);
    if(!entry||entry.until<now){limits.set(key,{until:now+60000,count:1});return;}
    if(++entry.count>80)throw fail(429,'Too many requests. Wait one minute and try again.','RATE_LIMIT');
    if(limits.size>1000)for(const [k,v] of limits)if(v.until<now)limits.delete(k);
  }
  function session(req){
    const token=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
    return token&&db.prepare('SELECT p.* FROM sessions s JOIN profiles p ON p.id=s.profile WHERE s.token=? AND s.expires>?').get(sha(token),Date.now());
  }
  function state(p){
    const app=db.prepare('SELECT * FROM applications WHERE profile=?').get(p.id);
    const refs=app?db.prepare('SELECT p.username,a.created FROM applications a JOIN profiles p ON p.id=a.profile WHERE a.referrer=? ORDER BY a.id DESC LIMIT 20').all(p.id):[];
    const count=app?db.prepare('SELECT count(*) AS total FROM applications WHERE referrer=?').get(p.id).total:0;
    return {preview:true,profile:{username:p.username,name:p.name},application:app?{number:app.id,code:app.code,created:app.created,status:'pending_review',quote:app.quote,referralCount:count,referrals:refs}:null};
  }
  const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Cookie'});res.end(JSON.stringify(data));};
  return {
    close(){db?.close();},
    async handle(req,res){
      if(!req.url.startsWith('/api/early/'))return false;
      try{
        const route=new URL(req.url,origin).pathname;
        if(['GET','HEAD'].includes(req.method)&&route==='/api/early/config'){
          json(res,200,{preview:enabled,oauthConfigured:false,xAccount:null,campaignPost:null,dates:{earlyAccess:null,publicLaunch:null,tokenLaunch:null},...(enabled?{demoEndsAt}: {})});return true;
        }
        if(!enabled)throw fail(503,'X sign-in is not configured. Applications are not open yet.','NOT_OPEN');
        if(req.method==='GET'&&route==='/api/early/session'){const p=session(req);json(res,200,p?state(p):{preview:true,profile:null,application:null});return true;}
        if(req.method!=='POST')throw fail(405,'Method not allowed.','METHOD');
        if(!origins.has(req.headers.origin)||req.headers['sec-fetch-site']==='cross-site')throw fail(403,'Open this form on the local DOLLAIR site.','ORIGIN');
        rate(req);const data=await body(req);
        if(route==='/api/early/preview/session'){
          const username=handle(data.username),name=text(data.name,40)||username;
          if(!/^[A-Za-z0-9_]{1,15}$/.test(username))throw fail(422,'Use 1–15 letters, numbers or underscores for the test username.','INVALID_USERNAME');
          db.prepare('INSERT INTO profiles(username,name) VALUES(?,?) ON CONFLICT(username) DO UPDATE SET name=excluded.name').run(username,name);
          const p=db.prepare('SELECT * FROM profiles WHERE username=?').get(username),token=randomBytes(32).toString('hex');
          db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
          db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha(token),p.id,Date.now()+7*86400000);
          res.setHeader('Set-Cookie',`${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/api/early; Max-Age=604800`);
          json(res,200,state(p));return true;
        }
        const p=session(req);if(!p)throw fail(401,'Choose a test profile first.','PROFILE_REQUIRED');
        if(route==='/api/early/logout'){
          const token=(req.headers.cookie||'').match(/(?:^|;\s*)dl_ea_preview=([a-f0-9]+)/)?.[1];
          if(token)db.prepare('DELETE FROM sessions WHERE token=?').run(sha(token));
          res.setHeader('Set-Cookie',`${COOKIE}=; HttpOnly; SameSite=Strict; Path=/api/early; Max-Age=0`);json(res,200,{ok:true});return true;
        }
        if(route==='/api/early/apply'){
          if(db.prepare('SELECT id FROM applications WHERE profile=?').get(p.id)){json(res,200,state(p));return true;}
          if(data.followed!==true||data.liked!==true||data.reposted!==true||data.commented!==true)throw fail(422,'Complete all four preview tasks first.','TASKS_REQUIRED');
          const quote=postUrl(data.comment,p.username),ref=text(data.ref,32);
          const referrer=ref?db.prepare('SELECT profile FROM applications WHERE code=?').get(ref)?.profile:null;
          db.prepare('INSERT INTO applications(profile,code,quote,referrer,created) VALUES(?,?,?,?,?)').run(p.id,randomBytes(6).toString('hex').toUpperCase(),quote,referrer&&referrer!==p.id?referrer:null,new Date().toISOString());
          json(res,201,state(p));return true;
        }
        if(route==='/api/early/collab'){
          const project=text(data.project,180),about=text(data.about,551),nonce=text(data.nonce,80),method=data.method;
          let contact=text(data.contact,80);
          if(!project||about.length<20||about.length>550)throw fail(422,'Add a project name and a description of 20–550 characters.','PROJECT_DESCRIPTION');
          if(!['x','discord'].includes(method))throw fail(422,'Choose X or Discord for contact.','CONTACT_METHOD');
          if(method==='x'){contact=handle(contact);if(!/^[A-Za-z0-9_]{1,15}$/.test(contact))throw fail(422,'Enter an X username (up to 15 characters).','X_CONTACT');}
          else if(!/^[a-zA-Z0-9_.]{2,32}$/.test(contact))throw fail(422,'Enter your Discord username (2–32 letters, numbers, dots or underscores).','DISCORD_CONTACT');
          if(typeof data.posted!=='boolean')throw fail(422,'Choose whether you posted about DOLLAIR.','POST_CHOICE');
          if(!/^[A-Za-z0-9_-]{8,80}$/.test(nonce))throw fail(422,'Reload the form and try again.','INVALID_NONCE');
          const url=data.posted?postUrl(data.url):'';
          db.prepare('INSERT INTO collaborations(profile,nonce,project,about,posted,url,method,contact,created) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(profile,nonce) DO NOTHING').run(p.id,nonce,project,about,data.posted?1:0,url,method,contact,new Date().toISOString());
          const row=db.prepare('SELECT id,created FROM collaborations WHERE profile=? AND nonce=?').get(p.id,nonce);
          json(res,201,{preview:true,number:row.id,created:row.created,status:'local_preview'});return true;
        }
        throw fail(404,'Not found.','NOT_FOUND');
      }catch(error){json(res,error.status||500,{error:error.status?error.message:'The local request could not be saved. Please try again.',code:error.code||'SAVE_FAILED'});}
      return true;
    }
  };
}
