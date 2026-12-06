import vm from 'node:vm';import {readFile} from 'node:fs/promises';
import base from'node:test';import assert from'node:assert/strict';import{createHash}from'node:crypto';
import{runtime,render,createCanvas,canvasMissing,baselineMissing}from'../../tools/art/game-atmosphere-fixtures.mjs';
// on the server (no @napi-rs/canvas, no git history) the drawing and baseline tests skip with the reason; the rest still run
const test=(name,fn,{canvas=true,baseline=false}={})=>base(name,{skip:canvas&&canvasMissing||baseline&&baselineMissing||false},fn);
const fresh=await runtime(),old=baselineMissing?null:await runtime({baseline:true}),sha=c=>createHash('sha256').update(c.toBuffer('image/png')).digest('hex');
const shape=s=>JSON.stringify([...s.v].map(([key,v])=>[key,...['x','y','z','w','d','h','collisionOnly','pick','rise'].map(k=>v[k]),typeof v.c==='function'?v.c.toString():v.c]));
for(const name of['campus','shop','lab'])test(name+': original mode is byte-identical to the previous native renderer; only warm pixels change',()=>{
 const a=old.scene(name),b=fresh.scene(name);assert.equal(shape(a),shape(b));
 const before=render(old.D,a,{warm:false}),off=render(fresh.D,b,{warm:false}),on=render(fresh.D,b,{warm:true});
 assert.equal(sha(before.canvas),sha(off.canvas));assert.notEqual(sha(off.canvas),sha(on.canvas));
 assert.deepEqual([on.info.width,on.info.height],[off.info.width,off.info.height]);
 for(const[x,y,z]of[[0,0,1],[5,5,2],[20,12,1]]){const p=off.info.project(x,y,z),q=on.info.project(x,y,z);assert.deepEqual(q,p);assert.equal(on.info.pick(p.x,p.y),off.info.pick(p.x,p.y));const w=on.info.unproject(p.x,p.y,z);assert.ok(Math.abs(w.x-x)<1e-8&&Math.abs(w.y-y)<1e-8);}
},{baseline:true});
test('all six labs and four turns retain geometry, walking blockers and valid floor lighting',()=>{
 for(let dc=0;dc<6;dc++)for(let rot=0;rot<4;rot++){
  const s=fresh.scene('lab',dc,rot),baseline=old.scene('lab',dc,rot),identity=shape(s);
  assert.equal(identity,shape(baseline));const meta=s.meta.atmosphere;assert.ok(meta.floor.length&&meta.casters.length&&meta.lights.length);
  const r=render(fresh.D,s,{warm:true,scale:.7});assert.ok(r.canvas.width>0&&r.canvas.height>0);assert.equal(shape(s),identity);
  for(let x=0;x<s.meta.FW;x++)for(let y=0;y<s.meta.FD;y++)assert.equal(s.has(x,y,1),baseline.has(x,y,1));
 }
},{baseline:true});
test('visible-floor mask hides shadows under furniture and caches the static light layer',()=>{
 const s=fresh.scene('shop'),r=render(fresh.D,s,{warm:true,scale:2,ambient:false}),data=fresh.D.GameAtmosphere.prepare(s,s.artOrder.values),layer=data.layer;
 assert.ok(layer,'shop lights exist even when the final floor prism is last in painter order');
 render(fresh.D,s,{warm:true,scale:2,ambient:false});assert.equal(data.layer,layer);
 const ctx=layer.getContext('2d');let lit=0;
 for(let y=0;y<layer.height;y+=3)for(let x=0;x<layer.width;x+=3)if(ctx.getImageData(x,y,1,1).data[3])lit++;
 assert.ok(lit>10,'not an empty nominal shadow pass');
 const p=r.info.project(14,4,8);assert.equal(ctx.getImageData(Math.round(p.x),Math.round(p.y),1,1).data[3],0,'ground layer cannot paint over the GPU sign');
});
test('reduced/static ambient rendering is stable across time, while decorative motion is visible and bounded',()=>{
 const s=fresh.scene('campus'),{info}=render(fresh.D,s,{warm:false}),c=createCanvas(1,1);c.style={};
 fresh.D.GameAtmosphere.drawAmbient(c,s,info,{t:0,motion:false});const a=sha(c);fresh.D.GameAtmosphere.drawAmbient(c,s,info,{t:99,motion:false});assert.equal(a,sha(c));
 fresh.D.GameAtmosphere.drawAmbient(c,s,info,{t:99,motion:true});assert.notEqual(a,sha(c));assert.ok(c.width<=1800&&c.height<=1400);
});
test('warming never recolours emissive state indicators or changes native material arrays',()=>{
 const color=[35,80,90],copy=color.slice();fresh.D.GameAtmosphere.shade(color,'campus');assert.deepEqual(color,copy);
 const s=fresh.scene('lab'),identity=shape(s);render(fresh.D,s,{warm:true});assert.equal(shape(s),identity);
 const sample=new fresh.D.Scene();sample.cuboid(0,0,0,4,4,1,'#909090');const floor=[...sample.v.values()];sample.cuboid(1,1,1,1,1,1,'#8ff0d6',true);sample.meta.atmosphere={kind:'lab',z:1,floor,casters:[],lights:[]};
 const off=render(fresh.D,sample,{warm:false,ambient:false}),on=render(fresh.D,sample,{warm:true,ambient:false}),p=on.info.project(1.5,1.5,2),pixel=c=>[...c.getContext('2d').getImageData(Math.round(p.x),Math.round(p.y),1,1).data];assert.deepEqual(pixel(on.canvas),pixel(off.canvas));
});

const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8');
const componentSource=html.slice(html.indexOf('class Component extends DCLogic'),html.lastIndexOf('</script>')),zooms=html.match(/const ZOOMS = \[[^\]]+\];/)[0];
function presentation(){
 let now=1000,reduced=false;const doc={hidden:false},calls=[];
 class Logic{setState(p,done){this.state={...this.state,...p};done?.();}}
 const window={location:{search:'?atmosphere=compare'},devicePixelRatio:1,matchMedia:()=>({get matches(){return reduced;}}),DV:{GameAtmosphere:{drawAmbient:(c,s,i,o)=>calls.push(o)}}};
 const Game=vm.runInNewContext(zooms+'\n'+componentSource+'\nComponent',{DCLogic:Logic,React:{createRef:()=>({current:null})},W0:1440,H0:900,window,document:doc,localStorage:{getItem:()=>null},performance:{now:()=>now}});
 const g=new Game();g.scene={};g.info={};g.atmosphereRef.current={hidden:false};
 return{g,calls,doc,tick:ms=>{now+=ms;},reduce:v=>{reduced=v;}};
}
test('actual component scenery clock freezes on pause, reduced motion and hidden pages, then resumes without a jump',()=>{
 const{g,calls,doc,tick,reduce}=presentation();g.drawAtmosphere();tick(100);g.drawAtmosphere();assert.ok(Math.abs(calls.at(-1).t-.1)<1e-8);
 g.state.pauseAtmosphere=true;tick(9000);g.drawAtmosphere();assert.ok(Math.abs(calls.at(-1).t-.1)<1e-8);
 g.state.pauseAtmosphere=false;reduce(true);tick(9000);g.drawAtmosphere();assert.ok(Math.abs(calls.at(-1).t-.1)<1e-8);
 reduce(false);doc.hidden=true;tick(9000);g.drawAtmosphere();assert.ok(Math.abs(calls.at(-1).t-.1)<1e-8);
 doc.hidden=false;tick(100);g.drawAtmosphere();assert.ok(Math.abs(calls.at(-1).t-.2)<1e-8);
},{canvas:false});
test('actual before/after action changes only presentation; it never rebuilds a world or resets movement/zoom',()=>{
 const{g}=presentation(),pos=g.pos,path={pts:[[5,6]]};g.lw=path;g.zoomValue=1.3;g.zoomTarget=1.6;g.cam={x:50,y:-20};
 let paints=0;g.paint=()=>paints++;g.build=()=>assert.fail('World rebuilt');g.command=()=>assert.fail('Simulation command');
 g.setWorldLook(false);assert.equal(g.state.warmWorld,false);g.setWorldLook(true);assert.equal(g.state.warmWorld,true);
 assert.equal(paints,2);assert.equal(g.pos,pos);assert.equal(g.lw,path);assert.equal(g.zoomValue,1.3);assert.equal(g.zoomTarget,1.6);assert.deepEqual(g.cam,{x:50,y:-20});
},{canvas:false});

test('native idle blinks and four-pixel cat tail retain sprite dimensions and reset outside the warm scene',()=>{
 for(const name of ['tech','cat']){const neutral=fresh.D.spriteRows({name}),blink=fresh.D.spriteRows({name,blink:true});assert.equal(blink.length,neutral.length);assert.deepEqual(blink.map(r=>r.length),neutral.map(r=>r.length));assert.notDeepEqual(blink,neutral);}
 const oldTail=fresh.D.spriteRows({name:'cat'}),newTail=fresh.D.spriteRows({name:'cat',tail:true});assert.notDeepEqual(oldTail,newTail);assert.deepEqual(oldTail.map(r=>r.slice(0,12)),newTail.map(r=>r.slice(0,12)));
 let draws=0;const sprite={getAttribute:k=>k==='name'?'cat':'neutral',hasAttribute:()=>false,draw(){draws++;}},host={querySelector:()=>sprite};
 fresh.D.GameAtmosphere.actor(host,3.6,true);assert.equal(sprite.ambientPose.tail,true);fresh.D.GameAtmosphere.actor(host,3.6,false);assert.equal(sprite.ambientPose.blink,false);assert.equal(sprite.ambientPose.tail,false);assert.equal(draws,2);
},{canvas:false});

// CSS stays attached to the same foot anchor as the sprite, under every camera transform.
test('character contact shadow stays centred and never receives the old detached projection',()=>{
 assert.match(html, /data-character-shadow="" aria-hidden="true"/);
 const css=html.match(/\.dl-stage\[data-world-light=warm\] \[data-character-shadow\]\{([^}]+)\}/)[1];
 assert.match(css,/transform:translateX\(-50%\)!important/);assert.match(css,/box-shadow:none/);assert.doesNotMatch(css,/skew|rotate|translate\(-30%/);
 assert.match(html,/top:-6px;width:{{ shadowW }}px;height:12px/);
},{canvas:false});
test('approved warm lighting is on for normal play; original mode is an explicit comparison override',()=>{
 const initial=html.match(/warmWorld: ([^,]+), pauseAtmosphere/)[1];
 const enabled=search=>vm.runInNewContext(initial,{window:{location:{search}}});
 assert.equal(enabled(''),true);assert.equal(enabled('?nosw'),true);assert.equal(enabled('?atmosphere=compare'),true);assert.equal(enabled('?atmosphere=before'),false);
},{canvas:false});
