import * as domain from '../../src/dollair-lab/domain.js';

// Historical, already-started account for economy/movement compatibility tests.
// New-player behavior is exercised separately with the real createState factory.
export function legacyState(now, settings) {
  const state = domain.createState(now, settings);
  state.setupStep = 2;
  state.usdg = 25;
  // accounts started before 26.10.2026 keep the starter machines on the outer row, where new labs no longer put them
  const at={power:[0,1],cool:[0,3],term:[8,5]};for(const o of state.objs)if(at[o.k])[o.i,o.j]=at[o.k];
  state.objs.unshift({id:1,k:'rack',i:3,j:1,r:0,L:1,cond:100,gpus:[{t:0,L:1}],spent:120,alarm:false});
  return state;
}
export const legacyDomain = {...domain, createState: legacyState};
