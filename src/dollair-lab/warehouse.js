import {FIRST_DROP_UNLOCKS,firstDropHardware} from './first-drop.js';

/** The warehouse (asked by the user 29.10.2026): everything a player gets that is used up waits here until the player
 * uses it, whether bought in the shop, won on a wheel or claimed in the season: training and raid-shield supplies,
 * training accelerators (game hours) and the season's free levels for racks, GPUs, robots and defence. GPUs keep their own
 * list (state.inv) and instant armies their counter (army.rush); permanent things (level steps, slots, skins, the robot,
 * automation) are owned for good and only shown. state.store maps an item key to how many the player keeps. */
export const STORE_MAX=9999;
const MARKET_ITEMS = new Set([
  'train-1h', 'train-6h', 'train-24h', 'shield-6h', 'repair-all', 'up-rack-1',
  'drop-garage', 'drop-lab', 'drop-dc', 'drop-frost', 'drop-bot', 'drop-super-power', 'drop-super-cool',
]);
export const marketableWarehouseItem = item => MARKET_ITEMS.has(item);
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const hoursKey=h=>h<1?Math.round(h*60)+'m':h+'h';
export const STORE_UP=Object.freeze(['rack','gpu','robot','def']);
/** The item a key names, or null: train-30m … train-24h (×1.5 real-time training), shield-2h … shield-24h,
 * repair-all (every broken or worn rack repaired at once), accel-<game hours> (the in-game training accelerator), up-<kind>-<n> (n free levels for every one of a kind). */
export function storeItem(key){
  if(typeof key!=='string')return null;let m;
  if((m=/^(train|shield)-(30m|[1-9][0-9]?h)$/.exec(key))){const h=m[2]==='30m'?.5:Number(m[2].slice(0,-1));if(h>48)return null;
    return freeze(m[1]==='train'?{key,effect:'training',h,x:1.5}:{key,effect:'shield',h});}
  if(key==='repair-all')return freeze({key,effect:'repair'});
  if(key.startsWith('drop-unlock-')){const id=key.slice(12);const item=FIRST_DROP_UNLOCKS.find(x=>x.id===id);if(item)return freeze({key,effect:'drop-unlock',id,kind:item.kind,step:item.step});}
  if(key.startsWith('drop-')){const id=key.slice(5),item=firstDropHardware(id);if(item)return freeze(item.superUnit
    ?{key,effect:'super-unit',id,kind:item.superUnit}:{key,effect:'drop-kit',id});}
  if((m=/^accel-([1-9][0-9]?)$/.exec(key)))return freeze({key,effect:'accel',gh:Number(m[1])});
  if((m=/^up-(rack|gpu|robot|def)-([1-9])$/.exec(key)))return freeze({key,effect:'up',kind:m[1],n:Number(m[2])});
  return null;}
export const supplyKey=(effect,h)=>effect==='repair'?'repair-all':(effect==='training'?'train-':'shield-')+hoursKey(h);
export const freshStore=()=>({});
export const validStore=v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.entries(v).every(([k,n])=>storeItem(k)&&Number.isSafeInteger(n)&&n>=1&&n<=STORE_MAX);
/** Puts n of an item into the warehouse and returns its key. */
export function storeAdd(s,key,n=1,events){if(!storeItem(key))throw Object.assign(Error('INVALID_ARGUMENT'),{code:'INVALID_ARGUMENT'});s.store??=freshStore();
  s.store[key]=Math.min(STORE_MAX,(s.store[key]??0)+n);events?.push({type:'store.added',item:key,n,count:s.store[key]});return key;}
/** Takes one of an item out of the warehouse; false when there is none. */
export function storeTake(s,key,count=1){const n=s.store?.[key]??0;if(!Number.isSafeInteger(count)||count<1||n<count)return false;if(n===count)delete s.store[key];else s.store[key]=n-count;return true;}
/** The warehouse as the browser lists it (count: how many are kept), longest supplies first within a kind. */
export function storeList(s){const order={training:0,shield:1,accel:2,repair:3,up:4,'drop-kit':5,'drop-unlock':6,'super-unit':7};
  return Object.entries(s.store??{}).map(([key,count])=>({...storeItem(key),count})).sort((a,b)=>order[a.effect]-order[b.effect]||(a.kind??'').localeCompare(b.kind??'')||(b.h??b.gh??b.n)-(a.h??a.gh??a.n));}
