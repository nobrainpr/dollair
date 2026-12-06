import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('class Component extends DCLogic'),html.lastIndexOf('</script>'));
const zooms=html.match(/const ZOOMS = \[[^\]]+\];/)[0];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
function setup(mobile=false){
 let clock=10000;const particles=[],timers=new Map();let id=0;
 const document={createElement:()=>({style:{},setAttribute(){},getContext:()=>({fillRect(){},fillStyle:''}),remove(){const i=particles.indexOf(this);if(i>=0)particles.splice(i,1);}})};
 class Logic{setState(p,done){this.state={...this.state,...p};done?.();}}
 const context={DCLogic:Logic,React:{createRef:()=>({current:null})},localStorage:{getItem:()=>null,setItem(){}},W0:1440,H0:900,window:{matchMedia:()=>({matches:false})},document,
 Date:class extends Date{static now(){return clock;}},setTimeout:fn=>{timers.set(++id,fn);return id;},clearTimeout:n=>timers.delete(n)};
 const Component=vm.runInNewContext(`${zooms}\n${source}\nComponent`,context),g=new Component();
 g.mob=mobile;g.W=mobile?430:1440;g.H=mobile?932:900;g.state.loading=false;g.state.scale=.8;g.scene={};g.info={width:2400,height:1600,unproject:(x,y)=>({x,y})};g.off={l:-250,t:-300};
 g.cam={x:30,y:-40};g.camX=30;g.camY=-40;g.camSnap=false;g.follow=false;
 g.camRef.current={style:{},parentNode:{getBoundingClientRect:()=>({left:20,top:10}),contains:()=>true}};
 g.canvasRef.current={getBoundingClientRect:()=>({left:20+(g.off.l*g.zoomValue+g.camX)*g.state.scale,top:10+(g.off.t*g.zoomValue+g.camY)*g.state.scale})};
 g.relayout=()=>assert.fail('Zoom must not relayout or reset a path');g.build=()=>assert.fail('Zoom must not rebuild a scene');
 return {g,particles,timers,tick:()=>{clock+=220;},document};
}
function settle(g,seconds=1){for(let i=0;i<seconds*120;i++)g.camStep(1/120);}

test('desktop zoom keeps the exact world point under the cursor at every frame and preserves walking',()=>{
 const {g}=setup();const pos=g.pos,path={pts:[[20,22]],done(){}};g.lw=path;
 const event={clientX:660,clientY:370},p=g.cameraPoint(event),wx=(p.x-g.camX)/g.zoomValue,wy=(p.y-g.camY)/g.zoomValue;
 g.setZoom(1.6,event);
 assert.equal(g.zoomValue,1,'no one-frame jump on input');
 for(let i=0;i<150;i++){g.camStep(1/120);near(wx*g.zoomValue+g.camX,p.x);near(wy*g.zoomValue+g.camY,p.y);}
 assert.equal(g.pos,pos);assert.equal(g.lw,path);assert.equal(g.follow,false);near(g.zoomValue,1.6);
});

test('mobile pinch is continuous and anchored to the screen centre',()=>{
 const {g}=setup(true),cx=g.W/2,cy=g.H/2,wx=cx-g.camX,wy=cy-g.camY;
 g.touches.set(1,{x:10,y:20});g.touches.set(2,{x:110,y:20});g.pinch={d:100,zoom:1};
 assert.equal(g.pinchMove({pointerId:2,clientX:147,clientY:20}),true);
 near(g.zoomTarget,1.37);
 for(let i=0;i<120;i++){g.camStep(1/120);near(wx*g.zoomValue+g.camX,cx);near(wy*g.zoomValue+g.camY,cy);}
 g.pinchUp({pointerId:2});assert.equal(g.pinch,null);assert.equal(g.pan,null);assert.ok(g.dragDone>0);
});

test('picking and floor unprojection use the same affine transform while the camera is between zoom levels',()=>{
 const {g}=setup();g.setZoom(1.6,{clientX:900,clientY:400});g.camStep(.035);
 const x=410,y=380,r=g.canvasRef.current.getBoundingClientRect(),k=g.state.scale*g.zoomValue;
 const event={clientX:r.left+x*k,clientY:r.top+y*k};
 const floor=g.unproj(event);near(floor.x,x);near(floor.y,y);
 g.info.pick=(px,py)=>{near(px,x);near(py,y);return 'rack';};g.state.spots=[{id:'rack'}];
 assert.equal(g.spotAt(event).id,'rack');
});

test('smoothing is independent of frame rate and repeated zoom reversals remain bounded',()=>{
 const a=setup().g,b=setup().g;a.setZoom(2);b.setZoom(2);
 for(let i=0;i<30;i++)a.camStep(1/30);for(let i=0;i<144;i++)b.camStep(1/144);
 near(a.zoomValue,b.zoomValue);
 a.setZoom(100);near(a.zoomTarget,2);a.camStep(.02);a.setZoom(-20);near(a.zoomTarget,.6);settle(a);near(a.zoomValue,.6);
});

test('wheel zoom accepts small deltas without a threshold or scene rebuild',()=>{
 const {g}=setup();let prevented=false;
 g.wheel({target:{closest:()=>false},deltaY:-8,deltaMode:0,clientX:800,clientY:360,preventDefault(){prevented=true;}});
 assert.equal(prevented,true);assert.ok(g.zoomTarget>1&&g.zoomTarget<1.25);assert.equal(g.zoomValue,1);
});

test('petting Kelvin creates bounded rose pixel particles without moving or commanding the technician',()=>{
 const {g,particles,tick}=setup();g.scr='lab';g.view={objs:[]};g.command=()=>assert.fail('Petting must be visual only');const pos=g.pos;
 g.catRef.current={querySelector:()=>({getBoundingClientRect:()=>({left:100,top:100,width:40,height:30})})};
 g.fxRef.current={getBoundingClientRect:()=>({left:0,top:0}),appendChild:e=>particles.push(e),querySelectorAll:()=>particles,querySelector:()=>particles[0]};
 let stopped=false;const event={preventDefault(){},stopPropagation(){stopped=true;}};
 for(let i=0;i<8;i++){g.petCat(event);tick();}
 assert.equal(stopped,true);assert.equal(g.pos,pos);assert.equal(particles.length,20);assert.equal(g.state.catEmo,'happy');
 assert.ok(particles.every(p=>p.width===7&&p.height===6));
});

test('reduced motion uses one static fading heart and active pinch never pets',()=>{
 const {g,particles}=setup(true);g.scr='lab';g.rm=true;
 g.catRef.current={querySelector:()=>({getBoundingClientRect:()=>({left:0,top:0,width:40})})};
 g.fxRef.current={getBoundingClientRect:()=>({left:0,top:0}),appendChild:e=>particles.push(e),querySelectorAll:()=>particles};
 g.pinch={};g.petCat();assert.equal(particles.length,0);g.pinch=null;g.petCat();assert.equal(particles.length,1);assert.equal(particles[0].style.animationName,'dlpetstill');
});
