import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../../web/landing/site-motion.js',import.meta.url),'utf8');
function scene({reduced=false,hidden=false,broken=false}={}){
  const listeners={},media={},calls=[];
  const element=()=>{
    const values=new Map();return {style:{getPropertyValue:n=>values.get(n)||'',getPropertyPriority:()=>'',setProperty:(n,v)=>values.set(n,v),removeProperty:n=>values.delete(n)},values};
  };
  const content=element(),heading=element(),island=element();
  content.querySelector=selector=>selector==='.welcome-island'?island:selector==='.welcome-copy'?{children:[heading]}:null;
  content.querySelectorAll=()=>[];
  const document={hidden,body:{classList:{contains:()=>true}},querySelector:()=>content,addEventListener:(name,fn)=>listeners[name]=fn};
  const preference={matches:reduced,addEventListener:(name,fn)=>media[name]=fn};
  const animate=(target,keyframes)=>{
    if(broken)throw Error('unsupported animation');
    let complete;const promise=new Promise(resolve=>complete=resolve);
    const call={target,keyframes,complete,cancelled:false};calls.push(call);
    for(const [name,values] of Object.entries(keyframes))target.style.setProperty(name,String(values[0]));
    return {then:(...args)=>promise.then(...args),cancel:()=>{call.cancelled=true;complete();}};
  };
  const window={Motion:{animate}};
  vm.runInNewContext(source,{window,document,matchMedia:()=>preference,Promise,Set,Map});
  return {api:window.DollairSiteMotion,content,island,heading,preference,media,listeners,calls,document};
}

test('interrupted page exits settle immediately and restore visible content',async()=>{
  const s=scene();s.content.style.setProperty('opacity','.9');
  const first=s.api.leave();assert.equal(s.content.values.get('opacity'),'1');
  s.api.cancel();await first;
  assert.equal(s.content.values.get('opacity'),'.9');assert.equal(s.content.values.has('transform'),false);
  const second=s.api.leave();s.calls.at(-1).complete();await second;
  assert.equal(s.content.values.get('opacity'),'.9');assert.ok(s.calls.every(c=>c.cancelled));
});

test('reduced motion and hidden tabs expose all content without animations',async()=>{
  for(const options of [{reduced:true},{hidden:true}]){
    const s=scene(options);s.api.enter({initial:true});await s.api.leave();
    assert.equal(s.calls.length,0);assert.equal(s.content.values.size,0);assert.equal(s.island.values.size,0);
  }
});

test('changing motion preference or hiding the tab cancels entrance effects',async()=>{
  for(const event of ['preference','visibility']){
    const s=scene();s.api.enter({initial:true});assert.ok(s.calls.length>=2);
    if(event==='preference'){s.preference.matches=true;s.media.change();}
    else{s.document.hidden=true;s.listeners.visibilitychange();}
    await Promise.resolve();
    assert.ok(s.calls.every(c=>c.cancelled));assert.equal(s.island.values.size,0);assert.equal(s.heading.values.size,0);
  }
});

test('failed Motion support does not hide the page or block navigation',async()=>{
  const s=scene({broken:true});s.api.enter({initial:true});await s.api.leave();
  assert.equal(s.content.values.size,0);assert.equal(s.island.values.size,0);
});

test('restored scroll position does not replay the welcome sequence',()=>{
  const s=scene();s.api.enter({initial:false,position:{y:700}});
  assert.equal(s.calls.length,1);assert.equal(s.calls[0].target,s.content);
});
