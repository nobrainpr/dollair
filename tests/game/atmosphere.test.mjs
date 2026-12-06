import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=(await readFile(new URL('../../web/landing/site-motion.js',import.meta.url),'utf8')).split('/* BEGIN LANDING ATMOSPHERE')[1];
const code='/* BEGIN LANDING ATMOSPHERE'+source;
async function page({reduced=false,original=false,failed=false}={}){
  let landing=true,frameId=0,loaded=0,draws=0;
  const intersections=[],frames=new Map(),events={},media={},windowEvents={},store=new Map(),canvases=[];
  const style={setProperty(){},removeProperty(){}};
  const button={hidden:true,disabled:false,attrs:{},setAttribute(k,v){this.attrs[k]=v;}};
  const ctx={setTransform(){},clearRect(){},scale(){},fillRect(){},drawImage(){draws++;},createRadialGradient(){return{addColorStop(){}};}};
  const picture={src:'/assets/landing/campus-welcome.png'};
  const host={isConnected:true,dataset:{},querySelector:()=>picture,append(c){canvases.push(c);},getBoundingClientRect:()=>({width:800})};
  let mutation;
  const document={hidden:false,body:{dataset:{},style,classList:{contains:()=>landing}},createElement:()=>({className:'',setAttribute(){},getContext:()=>ctx,remove(){this.removed=true;}}),querySelector:()=>host,querySelectorAll:()=>[button],addEventListener:(n,f)=>events[n]=f};
  const preference={matches:reduced,addEventListener:(n,f)=>media[n]=f};
  const window={DV:{},requestAnimationFrame:f=>{frames.set(++frameId,f);return frameId;},cancelAnimationFrame:id=>frames.delete(id),addEventListener:(n,f)=>windowEvents[n]=f};
  class Image{set src(s){this.url=s;loaded++;queueMicrotask(()=>failed?this.onerror():this.onload());}}
  class MutationObserver{constructor(f){mutation=f;}observe(){}}
  class Observer{observe(){}disconnect(){}}
  class VisibilityObserver extends Observer{constructor(callback){super();intersections.push(callback);}}
  const localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
  vm.runInNewContext(code,{window,document,matchMedia:q=>q.includes('reduced-motion')?preference:{matches:false},Image,MutationObserver,ResizeObserver:Observer,IntersectionObserver:VisibilityObserver,URL,location:{href:'http://localhost/'+(original?'?scene=original':'')},localStorage,devicePixelRatio:1,innerWidth:1280,innerHeight:900,Promise,Math});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));await settle();
  function navigate(isLanding){landing=isLanding;mutation([{addedNodes:[{nodeType:1,id:'site-content'}],removedNodes:[]}]);}
  return {window,document,button,picture,frames,intersections,events,media,preference,store,canvases,navigate,settle,get loaded(){return loaded;},get draws(){return draws;}};
}
test('ambient canvas keeps a static scene under reduced motion, stops when hidden, and resumes one loop',async()=>{
  const p=await page({reduced:true});assert.equal(p.frames.size,0);assert.ok(p.draws>=2);assert.match(p.picture.src,/campus-base/);assert.equal(p.button.disabled,true);
  p.preference.matches=false;p.media.change();assert.equal(p.frames.size,1);
  const [id,frame]=[...p.frames][0];p.frames.delete(id);const before=p.draws;frame(1000);assert.ok(p.draws>before);assert.equal(p.frames.size,1);
  p.document.hidden=true;p.events.visibilitychange();assert.equal(p.frames.size,0);assert.equal(p.document.body.dataset.ambientMotion,'off');
  p.document.hidden=false;p.events.visibilitychange();assert.equal(p.frames.size,1);
  p.intersections.at(-1)([{isIntersecting:false}]);assert.equal(p.frames.size,0);
  p.intersections.at(-1)([{isIntersecting:true}]);assert.equal(p.frames.size,1);
});
test('user scenery pause persists and Home/Papers remounts do not leak canvases or animation loops',async()=>{
  const p=await page();assert.equal(p.frames.size,1);
  p.events.click({target:{closest:()=>p.button}});assert.equal(p.frames.size,0);assert.equal(p.store.get('dl-landing-motion'),'off');assert.equal(p.button.attrs['aria-pressed'],'false');
  p.events.click({target:{closest:()=>p.button}});assert.equal(p.frames.size,1);
  p.navigate(false);await p.settle();assert.equal(p.frames.size,0);assert.equal(p.canvases.filter(c=>!c.removed).length,0);
  p.navigate(true);await p.settle();p.navigate(true);await p.settle();assert.equal(p.canvases.filter(c=>!c.removed).length,1);assert.equal(p.frames.size,1);
});
test('failed ambient assets leave a visible still fallback; original comparison creates no ambient canvas or image loader',async()=>{
  const failed=await page({failed:true});assert.match(failed.picture.src,/campus-still/);assert.equal(failed.frames.size,0);assert.equal(failed.canvases.filter(c=>!c.removed).length,0);
  const original=await page({original:true});assert.equal(original.loaded,0);assert.equal(original.canvases.length,0);assert.equal(original.document.body.dataset.ambience,undefined);assert.match(original.picture.src,/campus-welcome/);
});
