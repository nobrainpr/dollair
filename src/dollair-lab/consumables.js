/** M9, approved 22 October 2026. Wall-clock expiries are server timestamps, never game hours. */
export const HOUR_MS=3600000,DAY_MS=86400000,PAID_RAIDS_PER_DAY=3;
export const CONSUMABLES=Object.freeze([
 ...[[1,99],[6,499],[12,899],[24,1499]].map(([h,p])=>Object.freeze({id:'train-'+h+'h',n:'Training ×1.5 · '+h+' h',effect:'training',h,p,x:1.5})),
 ...[[6,199],[12,299],[24,499]].map(([h,p])=>Object.freeze({id:'shield-'+h+'h',n:'Raid shield · '+h+' h',effect:'shield',h,p})),
 // M7.2: raids have no daily limit any more; the extra raid gave way to an instant army (the factory queue at once)
 Object.freeze({id:'army-rush',n:'Instant army build',effect:'rush',p:99})
]);
// The deployed store sells one SKU per payment. Bundles bind both quantity and total price to that SKU.
export const SHIELD_BUNDLE_MAX=30;
export const SHIELD_BUNDLES=Object.freeze(CONSUMABLES.filter(x=>x.effect==='shield').flatMap(item=>
 Array.from({length:SHIELD_BUNDLE_MAX-1},(_,i)=>Object.freeze({...item,id:item.id+'-x'+(i+2),n:item.n+' ×'+(i+2),count:i+2,p:item.p*(i+2)}))));
export const freshConsumables=at=>({trainingUntil:0,shieldUntil:0,day:Math.floor(at/DAY_MS),bought:0,used:0,credits:0});
export function consumablesAt(s,at=s.lastAt){const c=s.consumables??freshConsumables(at),day=Math.floor(at/DAY_MS);return{...c,day,bought:c.day===day?c.bought:0,used:c.day===day?c.used:0};}
export function syncConsumables(s,at=s.lastAt){s.consumables=consumablesAt(s,at);return s.consumables;}
export const paidShieldUntil=s=>s.consumables?.shieldUntil??0;
export const realTrainingActive=(s,at=s.lastAt)=>(s.consumables?.trainingUntil??0)>at;
export function validConsumables(c){const int=(v,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=0&&v<=max;return c&&['trainingUntil','shieldUntil'].every(k=>Number.isFinite(c[k])&&c[k]>=0)&&int(c.day)&&int(c.bought,PAID_RAIDS_PER_DAY)&&int(c.used,PAID_RAIDS_PER_DAY)&&int(c.credits);}
export function grantConsumable(s,item,events){const c=syncConsumables(s);if(item.effect==='training')c.trainingUntil=Math.max(s.lastAt,c.trainingUntil)+item.h*HOUR_MS;
 else if(item.effect==='shield')c.shieldUntil=Math.max(s.lastAt,c.shieldUntil)+item.h*HOUR_MS;
 events.push({type:'consumable.activated',item:item.id,effect:item.effect,until:item.effect==='training'?c.trainingUntil:c.shieldUntil});}
export function consumableStatus(s,at=s.lastAt){const c=consumablesAt(s,at);return{...c,trainingActive:c.trainingUntil>at,shieldActive:c.shieldUntil>at,paidAvailable:Math.min(c.credits,PAID_RAIDS_PER_DAY-c.used),purchasesLeft:PAID_RAIDS_PER_DAY-c.bought};}
