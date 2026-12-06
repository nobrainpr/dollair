import test from 'node:test';
import assert from 'node:assert/strict';
import {createControlChannel} from '../../src/dollair-lab/control-channel.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('slow connection retains only latest direction and immediate release',async()=>{
 const calls=[],releases=[];const channel=createControlChannel({send:(value,context)=>{calls.push({value,context});return new Promise(resolve=>releases.push(resolve));}});
 channel.set({x:1,z:0});await tick();
 for(let n=0;n<30;n++)channel.set({x:n%2,z:1});
 channel.set({x:0,z:0});assert.equal(calls.length,1);assert.equal(calls[0].context.isCurrent(),false);
 releases.shift()();await tick();assert.equal(calls.length,2);assert.deepEqual(calls[1].value,{x:0,z:0,run:false});
 releases.shift()();await channel.flush();assert.equal(calls.length,2);
});
test('held direction has bounded heartbeat; idle does not flood commands',async()=>{
 let at=0;const values=[];const channel=createControlChannel({now:()=>at,send:async value=>values.push(value)});
 channel.set({x:1,z:1,run:true});await channel.flush();assert.ok(Math.abs(Math.hypot(values[0].x,values[0].z)-1)<1e-12);
 at=349;channel.pulse();await tick();assert.equal(values.length,1);
 at=350;channel.pulse();await channel.flush();assert.equal(values.length,2);
 channel.set({x:0,z:0});await channel.flush();at=10000;channel.pulse();await tick();assert.equal(values.length,3);
});
test('identity reset invalidates old intent and does not resend it',async()=>{
 let context,release,count=0;const channel=createControlChannel({send:(_,c)=>{context=c;count++;return new Promise(resolve=>release=resolve);}});
 channel.set({x:1,z:0});await tick();channel.reset();assert.equal(context.isCurrent(),false);release();await tick();assert.equal(count,1);
});
test('rapid joystick/camera changes are bounded, while stop bypasses the throttle',async()=>{
 let at=0;const values=[];const channel=createControlChannel({now:()=>at,send:async value=>values.push(value)});
 channel.set({x:1,z:0});await channel.flush();
 for(let n=1;n<=10;n++){at=n*10;channel.set({x:1,z:n/20});await tick();}
 assert.equal(values.length,1);at=180;channel.pulse();await tick();assert.equal(values.length,2);
 at=181;channel.set({x:0,z:0});await tick();assert.equal(values.length,3);assert.deepEqual(values[2],{x:0,z:0,run:false});
});
test('failed zero is retried with bounded backoff, not lost or busy-looped',async()=>{
 let at=0,count=0;const errors=[];const channel=createControlChannel({now:()=>at,onError:error=>errors.push(error),send:async()=>{if(++count<3)throw Error('network');return{ok:true};}});
 channel.stop();assert.equal(await channel.flush(),false);assert.equal(count,1);
 for(let n=0;n<20;n++){channel.pulse();await tick();}assert.equal(count,1);
 at=350;channel.pulse();assert.equal(await channel.flush(),false);assert.equal(count,2);
 at=1049;channel.pulse();await tick();assert.equal(count,2);
 at=1050;channel.pulse();assert.equal(await channel.flush(),true);assert.equal(count,3);
 at=10000;channel.pulse();await tick();assert.equal(count,3);assert.equal(errors.length,2);
});
test('CAS exhaustion retries the latest zero; identity reset discards failed intent',async()=>{
 let at=0,count=0;const channel=createControlChannel({now:()=>at,send:async()=>++count===1?{ok:false,error:{code:'REVISION_CONFLICT'}}:{ok:true}});
 channel.stop();assert.equal(await channel.flush(),false);at=350;channel.pulse();assert.equal(await channel.flush(),true);assert.equal(count,2);
 const failed=createControlChannel({now:()=>at,send:async()=>{count++;throw Error('network');}});
 failed.stop();await failed.flush();failed.reset();at=10000;failed.pulse();await tick();assert.equal(count,3);
});
test('forced stop cancels a mouse route even when manual direction is already zero',async()=>{
 const values=[];const channel=createControlChannel({send:async value=>{values.push(value);return{ok:true};}});
 await channel.flush();channel.stop();assert.equal(await channel.flush(),true);assert.equal(values.length,2);assert.deepEqual(values[1],{x:0,z:0,run:false});
});
