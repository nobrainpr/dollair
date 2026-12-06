/** DOLLAIR game: the island design page + the authoritative lab API.
 * Static files come straight from the repository; /api/lab/* goes to the same
 * server/dollair-lab runtime the DOLLAIR laboratory uses (own SQLite file).
 *
 * Local:      node tools/server/server.mjs            -> http://127.0.0.1:18950/
 * Production: DL_GAME_ORIGIN=https://host node tools/server/server.mjs
 *             behind a TLS reverse proxy that forwards that host to 127.0.0.1:18950. */
import http from 'node:http';
import {isIP} from 'node:net';
import path from 'node:path';
import {readFile,realpath,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PRIVATE_GAME_ORIGIN,startLabServer} from '../../server/dollair-lab/index.mjs';
import {createEarlyPreview} from '../../server/early-access/preview.mjs';
import {createEarlyAccess,earlyOptionsFromEnv,EARLY_ROUTES} from '../../server/early-access/service.mjs';
import {publicPath,publicHTML,PUBLIC_WORKER,PUBLIC_ROBOTS,PUBLIC_CSP} from './public-site.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const design=path.join(root,'web');
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml','.ogg':'audio/ogg','.wav':'audio/wav','.webmanifest':'application/manifest+json'};
// Public URL -> repository file. Anything else is 404.
/** The game page names this deploy's build in its lab module addresses (mapPath /lab/<build>/). */
export const BUILD_TOKEN='__DOLLAIR_BUILD__';
export const LAB_MODULES=['catalog.js','domain.js','motion.js','control-channel.js','season.js','breach.js','consumables.js','chess.js','bot-service.js','wheel.js','warehouse.js','first-drop.js','solana-wallet.js'];
// Public papers: whitepaper, terms of use and privacy policy, in English.
export const PAPERS=['whitepaper','terms','privacy'];
export const AUDIO_FILES=['cosmic-playlist/orbital-morning.ogg','cosmic-playlist/cloud-lab.ogg','cosmic-playlist/starlight-workshop.ogg','cozy-feedback/tap.wav','cozy-feedback/open.wav','cozy-feedback/close.wav'];
export const ADMIN_CSP="default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// the store page signs and reads the chain through the wallet extension, which needs no connect-src of the page
export const ADMIN_STORE_CSP="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";
export const GAME_CSP="default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://unpkg.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://unpkg.com; worker-src 'self' blob:; media-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";
export const GAME_FONT_FILES=['game.css',...['pressstart','onest','pixelify'].flatMap(name=>['latin'].map(part=>name+'-'+part+'.woff2'))];
export function mapPath(pathname){
  if(pathname.startsWith('/assets/fonts/'))return GAME_FONT_FILES.includes(pathname.slice(14))?path.join(design,pathname.slice(1)):null;
  if(pathname==='/'||pathname==='/index.html')return path.join(design,'landing/index.html');
  if(pathname==='/play')return path.join(design,'DOLLAIR Game.dc.html');
  if(['/landing/landing.css','/landing/landing.js','/landing/early-access.js','/landing/analytics.js','/landing/early-access.css','/landing/motion-14.3.0.js','/landing/site-motion.js','/landing/MOTION-LICENSE.md','/landing/motion-source.json'].includes(pathname))return path.join(design,pathname.slice(1));
  // /lab/<build>/name is the same module under this deploy's address: a browser never mixes a new page with cached old rules
  if(pathname.startsWith('/lab/')){const name=pathname.slice(5).replace(/^[0-9a-f]{12}\//,'');return LAB_MODULES.includes(name)?path.join(root,'src/dollair-lab',name):null;}
  if(pathname.startsWith('/audio/')){const name=pathname.slice(7);return AUDIO_FILES.includes(name)?path.join(root,'assets/audio',name):null;}
  if(pathname==='/favicon.ico')return path.join(design,'assets/dollair-emblem.svg');
  if(PAPERS.includes(pathname.slice(1)))return path.join(design,'papers',pathname.slice(1)+'.html');
  if(pathname==='/papers/papers.css'||pathname==='/papers/papers.js')return path.join(design,pathname.slice(1));
  // installable web app: manifest + service worker at the root so its scope is the whole game
  if(pathname==='/manifest.webmanifest'||pathname==='/sw.js')return path.join(design,pathname.slice(1));
  // the wallet checkout loads the exact ethers build the server verifies payments with
  if(pathname==='/vendor/ethers.umd.min.js')return path.join(root,'server/node_modules/ethers/dist/ethers.umd.min.js');
  if(pathname==='/vendor/walletconnect.js')return path.join(root,'server/vendor/walletconnect.js');
  if(pathname==='/vendor/walletconnect.js.LEGAL.txt')return path.join(root,'server/vendor/walletconnect.js.LEGAL.txt');
  // owner panel: the page and its script are public, every byte of data comes from /api/lab/admin/* after a wallet sign-in
  if(pathname==='/admin')return path.join(root,'tools/server/admin.html');
  if(pathname==='/admin/admin.js'||pathname==='/admin/admin.css')return path.join(root,'tools/server',pathname.slice(7));
  // owner tool: deploy the USDG store contract from a browser wallet (no private key leaves the wallet); admin session only
  if(pathname==='/admin/store')return path.join(root,'tools/server/deploy-store.html');
  if(pathname==='/deploy/DollairStore.json')return path.join(root,'contracts/build/DollairStore.json');
  if(/^\/(support\.js|voxel\.js|atmosphere\.js|DOLLAIR (Game|Prototype|Design Bible)\.dc\.html|assets\/[\w./-]+\.(png|svg))$/.test(pathname)&&!pathname.includes('..'))return path.join(design,pathname.slice(1));
  return null;
}
function gameStaticPath(pathname){
  return pathname==='/play'||pathname.startsWith('/lab/')||pathname.startsWith('/audio/')||
    pathname.startsWith('/assets/fonts/')||pathname==='/manifest.webmanifest'||pathname==='/vendor/ethers.umd.min.js'||
    pathname==='/vendor/walletconnect.js'||pathname==='/vendor/walletconnect.js.LEGAL.txt';
}

// testSpeeds is the TEST island mode (DL_TEST_SPEEDS=1): game speeds ×1/×600 and the demo tools; never on the main island.
// Fingerprint of the client code. A page left open across a deploy sees a new value in
// API replies and reloads, so it never runs old game rules against new server state.
export async function clientBuild(){
  const hash=createHash('sha256');
  for(const file of [mapPath('/play'),mapPath('/voxel.js'),mapPath('/atmosphere.js'),...LAB_MODULES.map(name=>mapPath('/lab/'+name)),...GAME_FONT_FILES.map(name=>mapPath('/assets/fonts/'+name))])hash.update(await readFile(file));
  return hash.digest('hex').slice(0,12);
}

const LAB_PREFIX='/api/lab/', MARKET_PREVIEW_PREFIX='/api/lab-preview/';
const MARKET_PREVIEW_ROUTES=new Set(['session','state','command','presence','logout','wallet/config','wallet/challenge','wallet/verify',
  'pay/config','boards','profile','raids','pioneer','market','report','link/create','link/claim']);
async function independentDatabase(left,right){
  if(right===':memory:')return true;
  if(path.resolve(left)===path.resolve(right))return false;
  const info=file=>stat(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  const [a,b]=await Promise.all([info(left),info(right)]);
  return !a||!b||a.dev!==b.dev||a.ino!==b.ino;
}

export async function startGame({port=18950,host='127.0.0.1',dbPath,publicOrigin=null,siteMode='game',testSpeeds=false,marketDemo=false,marketPreviewDbPath=null,earlyPreview=false,earlyDbPath=path.join(root,'work/early-access-preview/requests.sqlite'),earlyAccess={}}={}){
  if(!['game','public'].includes(siteMode))throw Error('Invalid DL_GAME_SITE_MODE; expected game or public.');
  if(siteMode==='public'&&(testSpeeds||marketDemo||marketPreviewDbPath||earlyPreview))throw Error('Public site mode cannot enable game test tools or preview profiles.');
  if(marketDemo&&(!dbPath||!['127.0.0.1','localhost'].includes(host)))throw Error('Demo market requires loopback and an explicit demo database.');
  dbPath??=path.join(root,'work/game/lab.sqlite');
  if(marketPreviewDbPath&&(testSpeeds||marketDemo||host!=='127.0.0.1'||(publicOrigin&&publicOrigin!==PRIVATE_GAME_ORIGIN)||!await independentDatabase(dbPath,marketPreviewDbPath)))throw Error('Player market preview needs an isolated database and the private game origin.');
  if(earlyPreview&&(publicOrigin||!['127.0.0.1','localhost','::1'].includes(host)))throw Error('Early Access preview is local only.');
  const earlySettings={...earlyOptionsFromEnv(),...earlyAccess};
  if(earlyPreview&&earlySettings.enabled)throw Error('Real Early Access cannot use preview authentication.');
  const realEarlyDb=earlySettings.dbPath||path.join(root,'work/early-access/requests.sqlite');
  if(earlySettings.enabled&&path.resolve(realEarlyDb)===path.resolve(dbPath))throw Error('Early Access requires a separate database.');
  if(marketPreviewDbPath&&(earlySettings.enabled||earlyPreview)&&!await independentDatabase(earlyPreview?earlyDbPath:realEarlyDb,marketPreviewDbPath))throw Error('Player market preview and Early Access require separate databases.');
  let api,marketPreviewApi,origin,early;const build=await clientBuild();
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    const local=`${host}:${server.address().port}`;
    const hosts=publicOrigin?[new URL(publicOrigin).host]:[local,'localhost:'+server.address().port];
    if(!hosts.includes(req.headers.host)){res.writeHead(403);res.end();return;}
    if(siteMode==='public'){
      res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()');
      if(publicOrigin?.startsWith('https:'))res.setHeader('Strict-Transport-Security','max-age=31536000');
      let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://'+local).pathname);}catch{res.writeHead(400);res.end();return;}
      const gamePage=pathname==='/play',gameApi=pathname.startsWith(LAB_PREFIX),gameStatic=gameStaticPath(pathname)&&Boolean(mapPath(pathname));
      res.setHeader('Content-Security-Policy',gamePage?GAME_CSP:PUBLIC_CSP.replace("connect-src 'self'","connect-src 'self'"+(early?.analytics?.apiHost?' '+early.analytics.apiHost:'')));
      if(earlySettings.enabled&&EARLY_ROUTES.has(pathname)&&req.url.split('?')[0]===pathname){await early.handle(req,res);return;}
      if(pathname.startsWith('/api/lab/admin/')){res.writeHead(404,{'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, noarchive'});res.end();return;}
      if(gamePage){
        if(!earlySettings.enabled||!early.gameAccess(req)){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, noarchive'});res.end(req.method==='HEAD'?undefined:'Not found');return;}
        const target=new URL(req.url,'http://'+local);if(target.searchParams.has('market')){res.writeHead(404,{'X-Robots-Tag':'noindex, nofollow, noarchive'});res.end();return;}
        if(!target.searchParams.has('nosw')){target.searchParams.set('nosw','1');res.writeHead(302,{'Location':target.pathname+target.search,'Cache-Control':'no-store'});res.end();return;}
      }
      if(gameStatic&&!gamePage&&(!earlySettings.enabled||!early.gameAccess(req))){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, noarchive'});res.end(req.method==='HEAD'?undefined:'Not found');return;}
      if(gameApi&&(!earlySettings.enabled||!early.gameAccess(req))){res.writeHead(404,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, noarchive'});res.end(JSON.stringify({ok:false,error:{code:'WAVE_ACCESS_REQUIRED'}}));return;}
      if(!publicPath(pathname)&&!gameStatic&&!gameApi){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','X-Robots-Tag':'noindex, nofollow, noarchive'});res.end(req.method==='HEAD'?undefined:'Not found');return;}
      if(!['GET','HEAD'].includes(req.method)&&!gameApi){res.writeHead(405,{'Allow':'GET, HEAD'});res.end();return;}
      if(pathname==='/sw.js'||pathname==='/robots.txt'){const body=pathname==='/sw.js'?PUBLIC_WORKER:PUBLIC_ROBOTS;res.writeHead(200,{'Content-Type':pathname==='/sw.js'?'text/javascript; charset=utf-8':'text/plain; charset=utf-8'});res.end(req.method==='HEAD'?undefined:body);return;}
    }
    if(req.url.startsWith('/api/early/')){await early.handle(req,res);return;}
    const previewRequest=req.url.startsWith(MARKET_PREVIEW_PREFIX);
    if(previewRequest||req.url.startsWith(LAB_PREFIX)){
      const waveRequest=siteMode==='public'&&req.url.startsWith(LAB_PREFIX);
      const previewRoute=previewRequest?req.url.slice(MARKET_PREVIEW_PREFIX.length):'';
      const targetApi=previewRequest?marketPreviewApi:api;
      const targetPort=waveRequest?Number(process.env.DL_EARLY_GAME_API_PORT??19001):targetApi?.server.address().port;
      if(waveRequest&&(!earlySettings.enabled||!early.gameAccess(req))){res.writeHead(403,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify({ok:false,error:{code:'WAVE_ACCESS_REQUIRED'}}));return;}
      if(!Number.isSafeInteger(targetPort)||targetPort<1||targetPort>65535||!waveRequest&&!targetApi||previewRequest&&!MARKET_PREVIEW_ROUTES.has(previewRoute.split('?')[0])){res.writeHead(404);res.end();return;}
      // The lab API checks Origin exactly. Locally only the localhost alias of
      // this same port is mapped onto it; foreign origins stay foreign and fail.
      const headers={...req.headers};
      if(waveRequest){
        const identity=early.gameIdentity(req);if(!identity){res.writeHead(503,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify({ok:false,error:{code:'GAME_IDENTITY_UNAVAILABLE'}}));return;}
        headers.host=new URL(PRIVATE_GAME_ORIGIN).host;headers.origin=publicOrigin||origin;headers['x-dollair-proxy-origin']=publicOrigin||origin;
        headers['x-dollair-x-identity']=identity;
        const clientIp=req.headers['cf-connecting-ip'];if(typeof clientIp==='string'&&isIP(clientIp))headers['x-forwarded-for']=clientIp;else delete headers['x-forwarded-for'];
      }else if(!publicOrigin){headers.host=local;if(headers.origin==='http://localhost:'+server.address().port)headers.origin=origin;}
      let upstream;
      const failed=()=>{if(res.destroyed||res.writableEnded)return;if(res.headersSent)res.destroy();else{res.writeHead(503);res.end();}};
      const proxy=http.request({hostname:'127.0.0.1',port:targetPort,path:previewRequest?LAB_PREFIX+previewRoute:req.url,method:req.method,headers},reply=>{
        upstream=reply;reply.on('error',failed);reply.on('aborted',failed);
        if(res.destroyed){reply.destroy();return;}
        res.writeHead(reply.statusCode,{...reply.headers,'x-dollair-build':build});reply.pipe(res);
      });
      proxy.on('error',failed);
      const cancelled=()=>{proxy.destroy();upstream?.destroy();};
      req.on('aborted',cancelled);req.on('error',cancelled);
      res.on('close',()=>{if(!res.writableFinished)cancelled();});
      req.pipe(proxy);return;
    }
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
    try{
      const target=new URL(req.url,'http://'+local),pathname=decodeURIComponent(target.pathname);
      if(pathname==='/play'&&target.searchParams.get('market')==='demo'&&!marketPreviewApi)throw Error('PATH');
      // The game resolves relative assets from /play; a trailing slash would
      // turn support.js into /play/support.js. Keep referral/search parameters.
      if(pathname==='/play/'){res.writeHead(308,{'Location':'/play'+target.search});res.end();return;}
      if(pathname==='/deploy-store.html'||pathname==='/admin/'){res.writeHead(308,{'Location':pathname==='/admin/'?'/admin':'/admin/store'});res.end();return;}
      if(pathname==='/admin'||pathname.startsWith('/admin/')){
        if(siteMode!=='game')throw Error('PATH');
        // the owner pages never render inside another site and load nothing from outside but fonts (the store page also its own inline module)
        res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Robots-Tag','noindex, nofollow');
        res.setHeader('Content-Security-Policy',pathname==='/admin/store'?ADMIN_STORE_CSP:ADMIN_CSP);
        if(pathname==='/admin/store'&&!api.admin.check(req)){res.writeHead(303,{'Location':'/admin#store','Cache-Control':'no-store'});res.end();return;}
      }
      const file=!publicOrigin&&pathname==='/atmosphere-study'?path.join(root,'tools/art/game-atmosphere-comparison.html'):mapPath(pathname);if(!file)throw Error('PATH');
      const real=await realpath(file);if(!real.startsWith(await realpath(root)+path.sep))throw Error('PATH');
      let source=await readFile(real);if(real===await realpath(mapPath('/play')))source=Buffer.from(source.toString('utf8').replace(BUILD_TOKEN,build));
      const body=siteMode==='public'&&!gameStaticPath(pathname)&&path.extname(real)==='.html'?Buffer.from(publicHTML(source.toString('utf8'))):source;
      const previewPage=pathname==='/play'&&target.searchParams.get('market')==='demo';
      res.writeHead(200,{'Content-Type':types[path.extname(real)]??'application/octet-stream','Content-Length':body.length,'Cache-Control':siteMode==='public'||previewPage?'no-store':publicOrigin?'no-cache':'no-store',...(previewPage?{'X-Robots-Tag':'noindex, nofollow, noarchive'}:{})});
      res.end(req.method==='HEAD'?undefined:body);
    }catch{res.writeHead(404,{'Content-Type':'text/plain',...(siteMode==='public'?{'X-Robots-Tag':'noindex, nofollow, noarchive'}:{})});res.end('Not found');}
  });
  if(siteMode==='public'){server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=5000;server.maxRequestsPerSocket=100;}
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
  origin=publicOrigin??`http://${host}:${server.address().port}`;
  try{
    const aliases=publicOrigin?[]:[`http://localhost:${server.address().port}`];
    early=earlyPreview?createEarlyPreview({enabled:true,dbPath:earlyDbPath,origin,aliases}):createEarlyAccess({...earlySettings,dbPath:realEarlyDb,origin,aliases});
    api=siteMode==='public'?null:await startLabServer({dbPath,origin,port:0,cookieSecure:origin.startsWith('https:'),testSpeeds,marketDemo,marketPreviewAvailable:Boolean(marketPreviewDbPath),trustedProxyOrigin:process.env.DL_GAME_TRUSTED_PROXY_ORIGIN||null,trustedProxyKey:process.env.DL_GAME_TRUSTED_PROXY_KEY||null});
    if(marketPreviewDbPath){
      if(!await independentDatabase(dbPath,marketPreviewDbPath))throw Error('Player market preview requires a different database file.');
      marketPreviewApi=await startLabServer({dbPath:marketPreviewDbPath,origin,port:0,testSpeeds:true,marketDemo:true,
        hostedMarketPreview:origin===PRIVATE_GAME_ORIGIN,cookieName:(origin.startsWith('https:')?'__Host-':'')+'dl_market_preview',
        payments:null,walletReader:null,walletProjectId:null,admins:[],poolTimer:false,pioneerPass:null});
    }
  }catch(error){early?.close();await api?.close();await new Promise(resolve=>server.close(resolve));throw error;}
  const url=publicOrigin?publicOrigin+'/':`http://${host}:${server.address().port}/`;
  return {server,api,url,build,close:async()=>{await new Promise(r=>server.close(r));early.close();await Promise.all([api?.close(),marketPreviewApi?.close()]);}};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const game=await startGame({port:Number(process.env.DL_GAME_PORT??18950),publicOrigin:process.env.DL_GAME_ORIGIN||null,siteMode:process.env.DL_GAME_SITE_MODE||'game',testSpeeds:process.env.DL_TEST_SPEEDS==='1',marketDemo:process.env.DL_MARKET_DEMO==='1',marketPreviewDbPath:process.env.DL_MARKET_PREVIEW_DB_PATH||null,...(process.env.DL_GAME_DB_PATH?{dbPath:path.resolve(process.env.DL_GAME_DB_PATH)}:{})});
  console.log('DOLLAIR Game: '+game.url+(process.env.DL_TEST_SPEEDS==='1'?' (test mode: speeds ×1/×600, demo tools)':''));
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await game.close();process.exit(0);});
}
