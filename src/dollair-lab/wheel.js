/** Fortune wheels (decided by the user 29.10.2026). A free wheel spins once a UTC day; the paid wheel spins on credits
 * bought in the shop (wheel-1 for 1.00, wheel-10 for 9.00, once an account wheel-first for 0.10, which always lands on
 * +1 rack slot). Weights are in hundredths of a percent and add up to 10000 on each wheel. A sector lists its prizes in
 * order: the first one the player can still use is given; a sector with none left is dropped and its weight shared by
 * the others of its tier, so the tier's odds stay as published (a whole tier gone hands its weight to the tier below).
 * Prizes: cc game hours of the shift income (at least min CC), use a wheel-only real-time supply, buy a shop item,
 * any one shop item of a list, next the next paid level step of a family, skin a skin the shop does not sell.
 * The paid wheel's 10th spin in a row without an epic or better is an epic or better (Genesis has no guarantee).
 * Genesis Lab is 0.1% (decided by the user 29.10.2026; its other 0.3% went to the legendary tier).
 * Wins are game items only: no $DOLLAIR, no USDG. */
export const WHEEL_TIERS = Object.freeze(['common', 'rare', 'epic', 'legend', 'mythic']);
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const up = id => ({ buy: ['shop.upgrade', id] }), slot = k => ({ buy: ['shop.unlock', 'slot-' + k] });
export const WHEEL = freeze({
  pity: 10, pityTier: 2, log: 20,
  free: [
    { id: 'cc-s', tier: 0, w: 3000, prize: [{ cc: .5, min: 50 }] },
    // Repair all racks, 5% (decided by the user 30.10.2026), its weight taken from cc-s
    { id: 'repair-all', tier: 0, w: 500, prize: [{ use: { effect: 'repair' } }] },
    { id: 'cc-m', tier: 0, w: 2500, prize: [{ cc: 1, min: 100 }] },
    { id: 'cc-l', tier: 0, w: 1200, prize: [{ cc: 3, min: 300 }] },
    { id: 'shield-2h', tier: 0, w: 800, prize: [{ use: { effect: 'shield', h: 2 } }] },
    { id: 'train-30m', tier: 0, w: 500, prize: [{ use: { effect: 'training', h: .5, x: 1.5 } }] },
    { id: 'train-1h', tier: 1, w: 500, prize: [up('train-1h')] },
    { id: 'army-rush', tier: 1, w: 400, prize: [up('army-rush'), up('train-1h')] },
    { id: 'shield-6h', tier: 1, w: 300, prize: [up('shield-6h')] },
    { id: 'slot-rack', tier: 1, w: 150, prize: [slot('rack'), slot('power'), slot('cool')] },
    { id: 'slot-pc', tier: 1, w: 100, prize: [{ any: [['shop.unlock', 'slot-power'], ['shop.unlock', 'slot-cool']] }] },
    { id: 'skin', tier: 2, w: 40, prize: [{ buy: ['shop.skin', 'light'] }, { any: [['shop.skin', 'case'], ['shop.skin', 'polar']] }] },
    { id: 'train-6h', tier: 2, w: 10, prize: [up('train-6h')] }],
  paid: [
    { id: 'train-1h', tier: 0, w: 1800, prize: [up('train-1h')] },
    { id: 'army-rush', tier: 0, w: 1400, prize: [up('army-rush'), up('train-1h')] },
    { id: 'shield-6h', tier: 0, w: 1400, prize: [up('shield-6h')] },
    { id: 'cc-l', tier: 0, w: 1400, prize: [{ cc: 3, min: 300 }] },
    { id: 'slot-rack', tier: 1, w: 800, prize: [slot('rack')] },
    { id: 'slot-power', tier: 1, w: 500, prize: [slot('power')] },
    { id: 'slot-cool', tier: 1, w: 500, prize: [slot('cool')] },
    { id: 'train-6h', tier: 1, w: 400, prize: [up('train-6h')] },
    { id: 'shield-24h', tier: 1, w: 400, prize: [up('shield-24h')] },
    { id: 'skin', tier: 1, w: 400, prize: [{ any: [['shop.skin', 'case'], ['shop.skin', 'light'], ['shop.skin', 'polar']] }] },
    { id: 'level', tier: 2, w: 400, prize: [{ next: 'kind' }] },
    { id: 'boost', tier: 2, w: 250, prize: [{ next: 'boost' }] },
    { id: 'robot', tier: 2, w: 150, prize: [{ next: 'robot' }] },
    { id: 'train-24h', tier: 2, w: 50, prize: [up('train-24h')] },
    { id: 'bot', tier: 3, w: 40, prize: [up('bot')] },
    { id: 'season', tier: 3, w: 40, prize: [up('season')] },
    { id: 'ic', tier: 3, w: 25, prize: [up('ic')] },
    { id: 'auto', tier: 3, w: 25, prize: [up('auto')] },
    { id: 'frost', tier: 3, w: 10, prize: [up('frost')] },
    { id: 'genesis', tier: 4, w: 10, prize: [{ buy: ['shop.pack', 'genesis'] }, { skin: 'legend' }, { ccFix: 1e6, use: { effect: 'training', h: 24, x: 1.5 } }] }],
  first: { id: 'first', tier: 1, w: 0, prize: [slot('rack'), slot('power'), slot('cool'), up('train-1h')] },
});
export const freshWheel = () => ({ day: -1, credits: 0, first: 0, pity: 0, n: 0, log: [] });
const int = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= -1 && v <= max;
export const validWheel = w => !!w && typeof w === 'object' && int(w.day) && int(w.credits) && w.credits >= 0 && [0, 1, 2].includes(w.first) && int(w.pity, WHEEL.pity) && w.pity >= 0 && int(w.n) && w.n >= 0 &&
  Array.isArray(w.log) && w.log.length <= WHEEL.log && w.log.every(e => e && int(e.at) && ['free', 'paid', 'first'].includes(e.w) && typeof e.id === 'string' && int(e.tier, 4) && e.g && typeof e.g === 'object');
/** The prize of a sector this player gets now, or null when none of its prizes is of use. pick(n) chooses among n. */
export function sectorPrize(sector, usable, pick = () => 0) {
  for (const alt of sector.prize) {
    if (alt.any) { const open = alt.any.filter(([type, id]) => usable({ buy: [type, id] })); if (open.length) return { buy: open[pick(open.length)] }; continue; }
    if (alt.next) { const open = usable(alt); if (open && open.length) return { buy: open[pick(open.length)] }; continue; }
    if (usable(alt)) return alt;
  }
  return null;
}
/** Sectors of a wheel with this player's weights: unusable ones at 0, their weight shared within the tier (pro rata). */
export function wheelOdds(kind, usable) {
  const rows = WHEEL[kind].map(x => ({ ...x, open: !!sectorPrize(x, usable) })), out = rows.map(x => ({ id: x.id, tier: x.tier, base: x.w, w: 0 }));
  let carry = 0;
  for (let t = WHEEL_TIERS.length - 1; t >= 0; t--) {
    const all = rows.filter(x => x.tier === t), open = all.filter(x => x.open), total = all.reduce((n, x) => n + x.w, 0) + carry, base = open.reduce((n, x) => n + x.w, 0);
    if (!all.length && !carry) continue;
    if (!base) { carry = total; continue; }
    carry = 0; for (const x of open) out[rows.indexOf(x)].w = x.w * total / base;
  }
  return out;
}
/** One sector of the odds for a uniform r in [0, 1); floor limits it to tiers ≥ floor (the paid wheel's guarantee). */
export function wheelPick(odds, r, floor = 0) {
  const rows = odds.filter(x => x.w > 0 && x.tier >= floor), total = rows.reduce((n, x) => n + x.w, 0);
  let at = r * total; for (const x of rows) { if (at < x.w) return x; at -= x.w; }
  return rows[rows.length - 1];
}
export const wheelDay = at => Math.floor(at / 86400000);
