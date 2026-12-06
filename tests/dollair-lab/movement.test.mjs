import test from 'node:test';
import assert from 'node:assert/strict';
import {execute,advance,validateState,LabError} from '../../src/dollair-lab/domain.js';
import {legacyState as createState} from './legacy-fixture.mjs';
import {MOTION_RULES,normalizeControl,isMotionBlocked,advanceTechnician,rectDistance,travelSpeed} from '../../src/dollair-lab/motion.js';

// Pure unit/model fixtures. No live account, API seed, browser state or clock
// override. `now` below is the reducer's explicit authoritative clock port.
const run=(s,type,payload={},now=s.lastAt,active=true)=>execute(s,{type,payload},{now,active});
const apply=(...args)=>run(...args).state;
const control=(s,p,now=s.lastAt,active=true)=>apply(s,'technician.control',p,now,active);
const near=(a,b,tol=1e-8)=>assert(Math.abs(a-b)<=tol,`${a} vs ${b}`);
const rejected=(fn,code)=>assert.throws(fn,e=>e instanceof LabError&&e.code===code);
const economic=s=>Object.fromEntries(['cc','hs','usdg','tp','gameH','activeSeconds','offlineH','rng','q','flags','objs','inv','pvp'].map(k=>[k,s[k]]));
const moveTo=(s,x,z)=>{s.technician.x=x;s.technician.z=z;s.pos=[x,z];assert.equal(validateState(s),true);return s;};
// Garage walk speed in source units/s; ms(d) is how long walking d units takes. z=15 is a free corridor from x=1.6 to 52.4.
const W=travelSpeed(MOTION_RULES.manualSpeed),ms=d=>d/W*1000;
const deepFreeze=o=>{if(o&&typeof o==='object'){Object.values(o).forEach(deepFreeze);Object.freeze(o);}return o;};

test('legacy saves with no control field remain valid, JSON reload preserves accepted input',()=>{
  const old=createState(1000);delete old.technician.control;assert.equal(validateState(old),true);
  const s=control(old,{x:1,z:1});assert.equal(s.technician.path.length,0);near(Math.hypot(s.technician.control.x,s.technician.control.z),1);
  assert.equal(s.technician.control.until,2000);assert.equal(s.technician.speed,10);
  const a=advance(JSON.parse(JSON.stringify(s)),{now:1000+ms(6),active:true}).state;
  near(Math.hypot(a.pos[0]-old.pos[0],a.pos[1]-old.pos[1]),6);assert.equal(validateState(a),true);
});
test('manual and mouse walk at the campus screen pace in every room, Shift 1.7x, keeping old nominal save speeds',()=>{
  // 280 stage px/s on screen: source units/s x (4*sqrt(5)/3 px per unit) x the room's render scale.
  [3,3,2.5,2.5,2,2].forEach((scale,dc)=>near(travelSpeed(MOTION_RULES.manualSpeed,dc)*4*Math.sqrt(5)/3*scale,280,1e-9));
  near(travelSpeed(MOTION_RULES.pathSpeed),W);near(travelSpeed(MOTION_RULES.runSpeed),1.7*W);
  let s=createState(0),a=advance(control(s,{x:0,z:-1}),{now:ms(6),active:true}).state;near(a.pos[1],21);assert.equal(a.technician.speed,10);
  a=advance(control(s,{x:0,z:-1,run:true}),{now:ms(6),active:true}).state;near(a.pos[1],16.8);assert.equal(a.technician.mode,'run');assert.equal(a.technician.speed,17);
  a=apply(s,'technician.move',{x:21,z:33});assert.equal(a.technician.speed,14);
  a=advance(a,{now:ms(3),active:true}).state;near(a.pos[1],30);
});
test('equally long manual and mouse movements have equal distance in walk and run, including legacy JSON paths',()=>{
  for(const running of [false,true]){const s=createState(0),manual=control(s,{x:0,z:1,run:running}),mouse=apply(s,'technician.move',{x:21,z:33,run:running});
    const a=advance(manual,{now:ms(3),active:true}).state,b=advance(JSON.parse(JSON.stringify(mouse)),{now:ms(3),active:true}).state;
    near(a.pos[1]-27,running?5.1:3);near(b.pos[1]-27,running?5.1:3);near(a.pos[1],b.pos[1]);assert.equal(validateState(b),true);}
});
test('normal and diagonal manual inputs have equal speed independent of economic 1/60/600 clock',()=>{
  for(const speed of [1,60,600])for(const direction of [{x:0,z:-1},{x:-1,z:-1}]){
    const s=apply(createState(0),'speed.set',{value:speed});const a=advance(control(s,direction),{now:ms(6),active:true}).state;
    near(Math.hypot(a.pos[0]-21,a.pos[1]-27),6);near(a.gameH,ms(6)/1000*speed/3600);
  }
});
test('dead-man lease expires at one real second and cannot move through reconnect downtime',()=>{
  const s=control(moveTo(createState(0),2,15),{x:1,z:0});
  for(const now of [1000,1001,20000,3600000]){const a=advance(s,{now,active:true}).state;near(a.pos[0],2+W);assert.equal(a.technician.control,null);assert.equal(a.technician.mode,'idle');}
  const a=advance(s,{now:500,active:false}).state;assert.deepEqual(a.pos,[2,15]);assert.equal(a.technician.control,null);
  const b=advance(a,{now:1000,active:true}).state;assert.deepEqual(b.pos,[2,15]);
});
test('heartbeats settle the old interval then renew lease, never restart from an old position',()=>{
  let s=control(moveTo(createState(0),2,15),{x:1,z:0});s=control(s,{x:1,z:0},350);near(s.pos[0],2+.35*W);assert.equal(s.technician.control.until,1350);
  s=control(s,{x:1,z:0},700);near(s.pos[0],2+.7*W);assert.equal(s.technician.control.until,1700);
  s=advance(s,{now:1100,active:true}).state;near(s.pos[0],2+1.1*W);
});
test('release zero immediately stops accepted manual or click path and remains stopped after reload',()=>{
  for(const make of [s=>control(s,{x:0,z:-1}),s=>apply(s,'technician.move',{x:21,z:33})]){
    let s=make(createState(0));s=control(s,{x:0,z:0},200);const pos=[...s.pos];assert.equal(s.technician.path.length,0);assert.equal(s.technician.control,null);
    s=advance(JSON.parse(JSON.stringify(s)),{now:10000,active:true}).state;assert.deepEqual(s.pos,pos);assert.equal(s.technician.mode,'idle');
  }
});
test('inactive zero is accepted, inactive nonzero rejected, forged direction/lease cannot teleport',()=>{
  let s=control(createState(0),{x:0,z:-1});const stopped=control(s,{x:0,z:0},250,false);assert.deepEqual(stopped.pos,[21,27]);assert.equal(stopped.technician.control,null);
  rejected(()=>control(stopped,{x:1,z:0},250,false),'ACTIVE_REQUIRED');
  for(const p of [{x:NaN,z:0},{x:Infinity,z:0},{x:1.01,z:0},{x:0,z:0,run:'yes'},{x:0}])rejected(()=>control(createState(0),p),'INVALID_ARGUMENT');
  s=control(createState(0),{x:0,z:-1,until:1e20,position:[0,0],seconds:1e20});assert.equal(s.technician.control.until,1000);assert.deepEqual(s.pos,[21,27]);
});
test('manual wall slide reaches contact, remains outside equipment, and stops gait against a wall',()=>{
  const start=moveTo(createState(0),9,21),c=control(start,{x:-1,z:1});
  const a=advance(c,{now:ms(3.6),active:true}).state;near(a.pos[0],7.6,2e-8);near(a.pos[1],21+3.6/Math.sqrt(2));assert.equal(isMotionBlocked(a,...a.pos),false);
  let b=control(start,{x:-1,z:0});b=advance(b,{now:500,active:true}).state;near(b.pos[0],7.6,2e-8);
  b=advance(b,{now:700,active:true}).state;assert.equal(b.technician.mode,'idle');assert(b.technician.control);assert.equal(isMotionBlocked(b,...b.pos),false);
});
test('large delayed manual advance cannot tunnel through obstacles or room boundaries',()=>{
  for(const [x,z,dir] of [[21,15,{x:0,z:-1}],[9,21,{x:-1,z:0}],[21,39,{x:0,z:1}],[2,15,{x:-1,z:0}]]){
    const s=control(moveTo(createState(0),x,z),{...dir,run:true});const a=advance(s,{now:20000,active:true}).state;
    assert.equal(isMotionBlocked(a,...a.pos),false);assert.equal(a.technician.control,null);
    if(z===15&&x===21)assert(a.pos[1]>=13.6-1e-8);if(z===39)near(a.pos[1],40.4,2e-8);if(x===2)near(a.pos[0],1.6,2e-8);
  }
});
test('wall contact is independent of 30/60/120Hz prediction partitions',()=>{
  const s=control(moveTo(createState(0),9,21),{x:-1,z:0}),expected=advance(s,{now:700,active:true}).state;
  for(const fps of [30,60,120]){let t=s.technician,at=0;while(at<700-1e-8){const next=Math.min(700,at+1000/fps);t=advanceTechnician(t,s,{startAt:at,seconds:(next-at)/1000});at=next;}
    near(t.x,expected.technician.x,2e-8);near(t.z,expected.technician.z);assert.equal(isMotionBlocked(s,t.x,t.z),false);
  }
});
test('shared predictor equals server checkpoint advance and never mutates frozen canonical state',()=>{
  for(const start of [control(createState(1000),{x:-1,z:-1}),apply(createState(1000),'technician.approach',{id:5})]){
    const canonical=deepFreeze(structuredClone(start)),before=JSON.stringify(canonical);
    for(const elapsed of [0,.1,.35,.6,1,2]){
      const prediction=advanceTechnician(canonical.technician,canonical,{seconds:elapsed,startAt:1000}),server=advance(canonical,{now:1000+1000*elapsed,active:true}).state.technician;
      assert.deepEqual(prediction,server);assert.equal(JSON.stringify(canonical),before);
    }
  }
});
test('local manual override replaces path for display only; zero and lease are honored',()=>{
  const s=apply(createState(0),'technician.approach',{id:5}),before=JSON.stringify(s);
  const a=advanceTechnician(s.technician,s,{seconds:ms(3)/1000,control:{x:0,z:-1}});near(a.z,24);assert.equal(a.path.length,0);
  const b=advanceTechnician(s.technician,s,{seconds:1,control:{x:0,z:0}});assert.deepEqual([b.x,b.z],s.pos);assert.equal(b.mode,'idle');
  const c=moveTo(createState(0),2,15),expired=advanceTechnician(c.technician,c,{seconds:2,control:{x:1,z:0}});near(expired.x,2+W);assert.equal(expired.control,null);
  assert.equal(JSON.stringify(s),before);const diagonal=normalizeControl({x:1,z:1,run:true});near(diagonal.x,Math.SQRT1_2);near(diagonal.z,Math.SQRT1_2);assert.equal(diagonal.run,true);
});
test('mouse replacement and service approach clear manual input; path still validates reach',()=>{
  const manual=control(createState(0),{x:0,z:-1});let s=apply(manual,'technician.move',{x:21,z:33});assert.equal(s.technician.control,null);
  s=apply(manual,'technician.approach',{id:5});assert.equal(s.technician.control,null);assert(s.technician.path.length);
  rejected(()=>apply(s,'shift.start'),'TECHNICIAN_TOO_FAR');s=advance(s,{now:10000,active:true}).state;
  assert(rectDistance(s.objs.find(o=>o.k==='term'),...s.pos)<=4.6);assert.equal(apply(s,'shift.start').flags.shift,true);
});
test('repair keeps authority, timing and once-only charge; zero stop does not cancel the job',()=>{
  let s=createState(0);s.objs[0].alarm=true;s.objs[0].alarmAt=0;s=apply(s,'technician.approach',{id:1});s=advance(s,{now:10000,active:true}).state;
  s=control(s,{x:0,z:1});s=apply(s,'repair.start',{rackId:1});const id=s.repairJob.id,position=[...s.pos],cc=s.cc;
  assert.equal(s.technician.control,null);rejected(()=>control(s,{x:1,z:0}),'REPAIR_BUSY');
  s=control(s,{x:0,z:0},10000,false);assert.equal(s.repairJob.id,id);assert.equal(s.technician.mode,'repair');assert.equal(s.cc,cc);
  s=advance(s,{now:12999,active:true}).state;assert.deepEqual(s.pos,position);rejected(()=>apply(s,'repair.finish',{jobId:id}),'REPAIR_NOT_READY');
  const result=run(s,'repair.finish',{jobId:id},13000);near(result.result.cost,.663);s=result.state;
  const repeat=run(s,'repair.finish',{jobId:id});assert.equal(repeat.result.replayed,true);assert.equal(repeat.state.cc,s.cc);assert.equal(s.repairReceipts.length,1);
});
test('arena transition clears farm motion; zero does not alter match escrow or result',()=>{
  let s=control(createState(0),{x:0,z:-1});s=apply(s,'demo.unlockArena');s=apply(s,'arena.find');s=apply(s,'arena.queue',{stakeIndex:2,offerId:s.arenaOffer.id});
  assert.equal(s.technician.control,null);assert.equal(s.technician.path.length,0);const match=structuredClone(s.match),usdg=s.usdg;
  s=control(s,{x:0,z:0},0,false);assert.deepEqual(s.match,match);assert.equal(s.usdg,usdg);
  rejected(()=>control(s,{x:1,z:0}),'ARENA_BUSY');
});
test('movement commands and their lease do not change economic formulas or transactions',()=>{
  for(const speed of [1,60,600]){
    const idle=apply(createState(0),'speed.set',{value:speed}),moving=control(idle,{x:0,z:-1});
    assert.deepEqual(economic(moving),economic(idle));
    assert.deepEqual(economic(advance(moving,{now:20000,active:true}).state),economic(advance(idle,{now:20000,active:true}).state));
  }
});
test('analog joystick preserves magnitude below one while diagonal keyboard remains bounded',()=>{
  const direction=normalizeControl({x:.3,z:.4});assert.deepEqual(direction,{x:.3,z:.4,run:false});
  const a=advance(control(createState(0),{x:-.3,z:-.4}),{now:ms(6),active:true}).state;
  near(Math.hypot(a.pos[0]-21,a.pos[1]-27),3);assert.equal(validateState(a),true);
  assert.deepEqual(normalizeControl({x:1e-12,z:0,run:true}),{x:0,z:0,run:false});
});
test('optional control state rejects invalid durable lease and oversized direction',()=>{
  for(const mutate of [s=>s.technician.control.until=Infinity,s=>s.technician.control.x=2,s=>s.technician.control.run='yes',s=>s.technician.path=[[21,33]],s=>s.technician.speed=14]){
    const s=control(createState(0),{x:0,z:-1});mutate(s);assert.throws(()=>validateState(s),LabError);
  }
  assert.equal(MOTION_RULES.controlLeaseMs,1000);assert.throws(()=>advanceTechnician(createState(0).technician,createState(0),{seconds:-1}),TypeError);
});
