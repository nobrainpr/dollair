import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('class Component extends DCLogic'),html.lastIndexOf('</script>'));
const context={window:{},HTMLElement:class{},customElements:{get:()=>true},DCLogic:class{setState(p){this.state={...this.state,...p};}},React:{createRef:()=>({current:null})},localStorage:{getItem:()=>null},W0:1440,H0:900};
vm.createContext(context);
vm.runInContext(await readFile(new URL('../../web/voxel.js',import.meta.url),'utf8'),context);
const Component=vm.runInContext(`${html.match(/const ZOOMS = \[[^\]]+\];/)[0]}\n${source}\nComponent`,context);
const campus=context.window.DV.scenes.campus();
const xy=p=>({x:p[0],y:p[1]}),plain=p=>JSON.parse(JSON.stringify(p));
function game(scene=campus,screen='campus'){
 const g=new Component();g.scene=scene;g.scr=screen;g.state.loading=false;g.pos=xy(campus.meta.start);
 g.px=(x,y)=>({x:(x-y)*8,y:(x+y)*4});g.closePanel=()=>{};g.sfx=()=>{};g.act=id=>{g.arrived=id;};
 return g;
}
function clearRoute(g,start,route){
 assert.ok(route?.length,'destination must be reachable');let a=start;
 for(const b of route){
  const n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])*40));
  for(let i=0;i<=n;i++)assert.ok(g.walkable(a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n),`blocked segment ${a} -> ${b}`);
  a=b;
 }
}
function finish(g){let frames=0;while(g.lw&&frames++<1800)g.stepLocal(1/60);assert.ok(frames<1800,'route must finish');}

test('nearby entrance is reached directly from the actual position, without the fountain waypoint',()=>{
 const g=game();g.pos={x:15,y:35.5};const start=[g.pos.x,g.pos.y],door=campus.meta.spots.lab.door;
 g.spotClick({id:'lab',stand:door});assert.deepEqual(plain(g.lw.pts),[plain(door)]);
 g.stepLocal(1/120);assert.equal(g.pos.x,start[0]);assert.ok(g.pos.y<start[1]);finish(g);assert.equal(g.arrived,'lab');
});

test('neighbouring building uses its short unobstructed route rather than returning to the plaza',()=>{
 const g=game();g.pos=xy(campus.meta.spots.board.door);const goal=campus.meta.spots.shop.door;
 g.spotClick({id:'shop',stand:goal});assert.deepEqual(plain(g.lw.pts),[plain(goal)]);finish(g);assert.equal(g.arrived,'shop');
});

test('every campus entrance can reach every other entrance without crossing buildings, fountain or water',()=>{
 const g=game(),doors=Object.entries(campus.meta.spots);
 for(const [from,a]of doors)for(const [to,b]of doors){
  const route=g.localRoute(a.door,b.door);clearRoute(g,a.door,route);assert.deepEqual(plain(route.at(-1)),plain(b.door),`${from} -> ${to}`);
 }
});

test('round island: the avenue runs straight to both bridges, and the permafrost lot on the glacier is reached over its bridge but never walked over',()=>{
 const g=game();for(let y=12;y<=55;y++)if(y<34||y>39)for(const x of[27,28])assert.ok(g.walkable(x+.5,y+.5),`avenue ${x},${y}`);
 for(let x=24;x<32;x++)for(let y=5;y<11;y++)assert.ok(!g.walkable(x+.5,y+.5),`lot ${x},${y}`);
 g.pos=xy(campus.meta.spots.lab.door);g.spotClick({id:'frost',stand:campus.meta.spots.frost.door});clearRoute(g,campus.meta.spots.lab.door,g.lw.pts);finish(g);assert.equal(g.arrived,'frost');
});

test('P2P Market sits on its reserved lot and opens from the walkable avenue beside it',()=>{
 const DV=context.window.DV,scene=DV.scenes.campus(0,'',null,'',false,true),g=game(scene);
 const market=scene.meta.spots.market,terrain=DV.campusVoxels(true).terrain;
 assert.equal(campus.meta.spots.market,undefined);
 assert.equal(DV.scenes.campus(0,'',null,'',false,true),scene);
 for(let x=23;x<27;x++)for(let y=48;y<53;y++){
  assert.ok(terrain.land(x,y)<=.9&&!terrain.isP(x,y));
  assert.equal(g.walkable(x+.5,y+.5),false);
 }
 for(let y=46;y<=55;y++)assert.ok(g.walkable(27.5,y+.5),`arena avenue ${y}`);
 assert.ok(terrain.isP(...market.door.map(Math.floor)));
 const sign=[...scene.v.values()].find(v=>v.pick==='market'&&v.sign);
 assert.equal(sign.sign.text,'P2P MARKET');assert.equal(sign.sign.face,'x');
 const {project}=DV.render(null,scene,{measure:true});
 const a=project(sign.x+sign.w,sign.y,sign.z),b=project(sign.x+sign.w,sign.y+sign.d,sign.z);
 const c=project(27,46,2),d=project(27,55,2);
 assert.ok(Math.abs((b.x-a.x)*(d.y-c.y)-(b.y-a.y)*(d.x-c.x))<.001);
 for(const [id,spot] of Object.entries(scene.meta.spots))if(id!=='market'){
  clearRoute(g,spot.door,g.localRoute(spot.door,market.door));
  clearRoute(g,market.door,g.localRoute(market.door,spot.door));
 }
 g.spotClick({id:'market',stand:market.door});finish(g);assert.equal(g.arrived,'market');
});

test('a new destination during walking replaces the old callback and starts exactly where Pip is now',()=>{
 const g=game();g.pos=xy(campus.meta.spots.lab.door);g.spotClick({id:'factory',stand:campus.meta.spots.factory.door});
 g.stepLocal(.1);const here={...g.pos};g.spotClick({id:'shop',stand:campus.meta.spots.shop.door});
 assert.deepEqual(plain(g.pos),here,'no teleport to a route origin');clearRoute(g,[here.x,here.y],g.lw.pts);finish(g);assert.equal(g.arrived,'shop');assert.equal(g.target,null);
});

test('ground click cancels the building action and allows selecting that building again',()=>{
 const g=game();g.pos=xy(campus.meta.spots.lab.door);const sp={id:'shop',stand:campus.meta.spots.shop.door};g.spotClick(sp);
 g.info={};g.spotAt=()=>null;g.unproj=()=>({x:24.5,y:33.5});g.floorClick({});assert.equal(g.target,null);finish(g);assert.equal(g.arrived,undefined);
 g.spotClick(sp);finish(g);assert.equal(g.arrived,'shop');
});

test('blocked and disconnected goals never trigger arrival or cut diagonally through corners',()=>{
 const g=game();g.pos=xy(campus.meta.spots.lab.door);g.spotClick({id:'bad',stand:[27.5,36.5]});assert.equal(g.lw,null);assert.equal(g.target,null);assert.equal(g.arrived,undefined);
 g.walkable=(x,y)=>new Set(['0,0','1,1','4,4']).has(Math.floor(x)+','+Math.floor(y));
 assert.equal(g.localClear([.5,.5],[1.5,1.5]),false);assert.equal(g.localRoute([.5,.5],[1.5,1.5]),null);assert.equal(g.localRoute([.5,.5],[4.5,4.5]),null);
});

test('exact grid-boundary destinations and same-position clicks arrive once at every frame rate',()=>{
 for(const hz of[30,60,144]){
  const g=game();g.walkable=(x,y)=>x>=0&&y>=0&&x<10&&y<10;assert.equal(g.localClear([3.5,1.5],[2,3]),true);
  for(const dest of[[2,3],[2,3],[7.1,4.5]]){let called=0;g.pos={x:3.5,y:1.5};assert.ok(g.walkLocal([dest],()=>called++));let n=0;while(g.lw&&n++<hz*10)g.stepLocal(1/hz);assert.equal(called,1);assert.deepEqual(plain(g.pos),xy(dest));g.stepLocal(1/hz);assert.equal(called,1);}
 }
});

test('shop stations keep their real stand positions and route around display footprints',()=>{
 const scene=context.window.DV.scenes.shop(),g=game(scene,'shop');
 for(const a of scene.meta.objs)for(const b of scene.meta.objs)clearRoute(g,a.stand,g.localRoute(a.stand,b.stand));
});

test('the permafrost lot shows the bought base in each look with its racks, and walking stays the same',()=>{
 const DV=context.window.DV,frostParts=s=>[...s.v.values()].filter(v=>v.pick==='frost'&&v.cuboid),walk=s=>[...s.v.values()].filter(v=>v.collisionOnly).map(v=>v.x+','+v.y+','+v.z).sort().join(';');
 const lot=frostParts(campus).length;
 for(const look of ['station','island','bunker']){
  const none=DV.scenes.campus(0,'',{look,racks:[]}),full=DV.scenes.campus(0,'',{look,racks:[true,true,true,false,true,true,true,true]});
  assert.notEqual(frostParts(none).length,lot,look+' replaces the empty lot');
  assert.ok(frostParts(full).length>frostParts(none).length,look+' draws its racks');
  assert.equal(walk(full),walk(campus),look+' keeps the walkable island');
  assert.equal(DV.scenes.campus(0,'',{look,racks:[true,true,true,false,true,true,true,true]}),full,'the scene is cached per look and racks');
 }
 const g=game();g.view={dc:0,frost:true,frostSkin:'bunker',frostObjs:[{k:'rack',gpus:[]},{k:'rack',gpus:[{t:0,L:1}]}]};g.DL={catalogue:{frost:{skins:['station','island','bunker']}}};
 assert.deepEqual(plain(g.campusFrost()),{look:'bunker',racks:[false,true]});
 g.view={dc:0,frost:false};assert.equal(g.campusFrost(),null);
});
