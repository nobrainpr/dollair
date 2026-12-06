import {catalogue,RULES} from './catalog.js';

// Physical source units and REAL seconds only. The economic 1/60/600 clock
// never enters this module. Shared by the authoritative reducer and display.
export const MOTION_RULES=Object.freeze({
  // Nominal speeds stay compatible with already persisted v1 checkpoints.
  manualSpeed:10,pathSpeed:14,runSpeed:17,controlLeaseMs:1000,maxStepSeconds:.05,
});
// Walking keeps the campus pace on screen: 280 stage px/s (DOLLAIR Game.dc.html).
// A voxel is 3 source units and 4*sqrt(5) px along a grid axis per unit of
// render scale; the page draws rooms 0-5 at ROOM_SCALE.
const CAMPUS_PX=280,VOXEL_PX=4*Math.sqrt(5),ROOM_SCALE=[3,3,2.5,2.5,2,2];
// Mouse paths and manual walking travel equally fast; running keeps the old run/walk ratio.
export const travelSpeed=(nominal,dc=0)=>CAMPUS_PX*3/(VOXEL_PX*ROOM_SCALE[dc])*(nominal===MOTION_RULES.runSpeed?MOTION_RULES.runSpeed/MOTION_RULES.manualSpeed:1);
const EPS=1e-9;
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const size=kind=>kind==='holo'?[2,2]:[1,1];

export function rectDistance(o,x,z){
  const [w,d]=size(o.k),cell=RULES.cell;
  return Math.hypot(Math.max(o.i*cell-x,0,x-(o.i+w)*cell),Math.max(o.j*cell-z,0,z-(o.j+d)*cell));
}
export function isMotionBlocked(world,x,z){
  if(!finite(x)||!finite(z))return true;
  const [W,D]=catalogue.grid[world.dc],r=RULES.technicianRadius,cell=RULES.cell;
  if(x<r||z<r||x>W*cell-r||z>D*cell-r)return true;
  // the technician walks through containment panels (a curtain for him, a wall for raiding robots)
  if(world.objs.some(o=>o.k!=='wall'&&rectDistance(o,x,z)<r-EPS))return true;
  // The reserved doorway uses exactly the placement/domain footprint.
  for(let n=0;n<(world.dc===2?2:1);n++)if(rectDistance({i:W-1-n,j:0,k:'term'},x,z)<r-EPS)return true;
  return false;
}
export function normalizeControl({x,z,run=false}){
  if(!finite(x)||!finite(z)||typeof run!=='boolean')throw new TypeError('INVALID_CONTROL');
  const length=Math.hypot(x,z);
  return length>EPS?{x:x/Math.max(1,length),z:z/Math.max(1,length),run}:{x:0,z:0,run:false};
}

function copyTechnician(t){return{...t,path:t.path.map(p=>[...p]),control:t.control?{...t.control}:null};}
function stop(t,{clearPath=true,repair=false}={}){
  t.control=null;if(clearPath)t.path=[];t.mode=repair?'repair':'idle';return t;
}
function moveAxis(t,world,axis,distance){
  if(Math.abs(distance)<=EPS)return false;
  const from=t[axis],target=from+distance;
  const blocked=value=>axis==='x'?isMotionBlocked(world,value,t.z):isMotionBlocked(world,t.x,value);
  if(!blocked(target)){t[axis]=target;return true;}
  // Reach the contact instead of discarding a full frame's displacement.
  // This removes the otherwise FPS/request-size dependent gap at a wall.
  let low=0,high=1;
  for(let n=0;n<32;n++){const middle=(low+high)/2;if(blocked(from+distance*middle))high=middle;else low=middle;}
  t[axis]=from+distance*low;return Math.abs(t[axis]-from)>EPS;
}
function moveManual(t,world,seconds,control){
  // Small physical steps prevent crossing a solid cell in a late request.
  // X then Z is the source PC wall-slide rule, shared with local prediction.
  const steps=Math.max(1,Math.ceil(seconds/MOTION_RULES.maxStepSeconds)),dt=seconds/steps;
  const speed=control.run?MOTION_RULES.runSpeed:MOTION_RULES.manualSpeed;
  const dx=control.x*travelSpeed(speed,world.dc)*dt,dz=control.z*travelSpeed(speed,world.dc)*dt;
  let moved=false;
  for(let n=0;n<steps;n++){
    const movedX=moveAxis(t,world,'x',dx),movedZ=moveAxis(t,world,'z',dz);moved||=movedX||movedZ;
  }
  t.speed=speed;t.mode=moved?(control.run?'run':'walk'):'idle';
}
function movePath(t,world,seconds){
  let distance=travelSpeed(t.speed,world.dc)*seconds;
  while(t.path.length){
    const [x,z]=t.path[0],dx=x-t.x,dz=z-t.z,d=Math.hypot(dx,dz);
    if(d<=EPS){t.x=x;t.z=z;t.path.shift();continue;}
    if(distance<=EPS)break;
    const travel=Math.min(d,distance),steps=Math.max(1,Math.ceil(travel/.5));
    const fromX=t.x,fromZ=t.z;
    for(let n=1;n<=steps;n++){
      const length=travel*n/steps,nx=fromX+dx/d*length,nz=fromZ+dz/d*length;
      // A newly placed obstacle may invalidate a formerly accepted path.
      if(isMotionBlocked(world,nx,nz))return stop(t);
      t.x=nx;t.z=nz;
    }
    distance-=travel;
    if(d<=travel+EPS){t.x=x;t.z=z;t.path.shift();}
  }
  t.mode=t.path.length?(t.speed===MOTION_RULES.runSpeed?'run':'walk'):'idle';
  return t;
}

// Pure checkpoint simulation. `control` is an optional DISPLAY override;
// the server persists its own accepted direction/until and never trusts a
// client's timestamp or predicted position. Passing null clears the intent.
export function advanceTechnician(technician,world,{seconds=0,startAt=world.lastAt,active=true,control}={}){
  if(!finite(seconds)||seconds<0||!finite(startAt)||typeof active!=='boolean')throw new TypeError('INVALID_MOTION_TIME');
  const t=copyTechnician(technician);
  if(control!==undefined){
    if(control===null)stop(t);
    else{const direction=normalizeControl(control);t.path=[];t.control=Math.hypot(direction.x,direction.z)>EPS?{...direction,until:control.until??startAt+MOTION_RULES.controlLeaseMs}:null;
      if(!t.control)t.mode='idle';}
  }
  if(world.repairJob)return stop(t,{repair:true});
  if(world.match)return stop(t);
  if(!active)return stop(t,{clearPath:Boolean(t.control)});
  if(t.control){
    const duration=Math.max(0,Math.min(seconds,(t.control.until-startAt)/1000));
    if(duration>0)moveManual(t,world,duration,t.control);
    if(t.control.until<=startAt+seconds*1000+EPS)stop(t);
    return t;
  }
  return movePath(t,world,seconds);
}
