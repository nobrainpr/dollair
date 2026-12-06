/** Latest input wins. Movement never waits behind purchases or presence polling. */
export function createControlChannel({send,now=()=>performance.now(),onError=()=>{},heartbeatMs=350,inputIntervalMs=180,retryMs=350}={}) {
 let desired={x:0,z:0,run:false},version=0,sentVersion=-1,lastSent=-Infinity,inFlight=null,disposed=false,retryVersion=-1,retryAt=0,failures=0;
 const normalize=value=>{const length=Math.hypot(value.x??0,value.z??0),scale=length>1?1/length:1;
  return{x:(value.x??0)*scale,z:(value.z??0)*scale,run:Boolean(value.run)&&length>0};};
 const moving=()=>Math.hypot(desired.x,desired.z)>0;
 function pump(force=false){
  if(disposed||inFlight||(retryVersion===version&&now()<retryAt)||(!force&&moving()&&now()-lastSent<inputIntervalMs)||(!force&&version===sentVersion&&(!moving()||now()-lastSent<heartbeatMs)))return inFlight;
  const current=version,payload={...desired};sentVersion=current;lastSent=now();
  const failed=error=>{if(!disposed&&version===current){sentVersion=-1;retryVersion=current;retryAt=now()+Math.min(2000,retryMs*2**Math.min(failures++,3));onError(error);}};
  inFlight=Promise.resolve().then(()=>send(payload,{isCurrent:()=>!disposed&&version===current})).then(result=>{
   if(result?.ok===false)failed(result.error);else if(!disposed&&version===current){retryVersion=-1;failures=0;}
  }).catch(failed).finally(()=>{
   inFlight=null;if(!disposed&&version!==current)pump();
  });return inFlight;
 }
 return {
  set(value){const next=normalize(value);if(next.x!==desired.x||next.z!==desired.z||next.run!==desired.run){desired=next;version++;pump();}},
  stop(){desired={x:0,z:0,run:false};version++;pump();},
  pulse(){pump();},
  async flush(){while(inFlight||sentVersion!==version){const pending=inFlight??pump(true);if(pending)await pending;else break;}return !disposed&&sentVersion===version;},
  reset(){version++;desired={x:0,z:0,run:false};sentVersion=version;lastSent=-Infinity;retryVersion=-1;failures=0;},
  dispose(){disposed=true;version++;},
 };
}
