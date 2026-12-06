/** $DOLLAIR mining pool: one finite pool shared by every player, paid out in blocks.
 *
 * The lab's AI mines (decided 16.10.2026): every account asks for its own rate, set by its AI level
 * with a hardware bonus that only grows large near the top AI levels (domain metrics().hash, $DOLLAIR
 * per real second; RULES.off of it off shift). A block pays every request in full while it can:
 *  1. Fixed supply, decaying emission. A block emits remaining·(1−e^(−λ·Δt)); the half-life is
 *     halfLifeDays. More players never speed it up, they split the same stream.
 *  2. When the requests of a block exceed its emission, everyone receives the same fraction of
 *     their request. Whatever nobody asked for stays in the pool.
 *  3. No account receives more than maxShare of a block (decided 17.10.2026), so a lone top lab cannot
 *     drain the pool. What a capped account cannot take goes to the others, still at one equal fraction
 *     of their requests; whatever nobody can take stays in the pool.
 *  4. Referrals come out of the same block, never on top: a referrer's request grows by refShare of
 *     each qualified referee's request (at most refCap × its own) and counts towards its cap.
 *  The rate itself guards against farming many accounts: a new lab starts at the Script level and
 *  has to train its AI on shifts to mine faster. */
export const POOL = Object.freeze({
  total: 100_000_000, halfLifeDays: 120, blockSeconds: 60, maxShare: .2,
  refShare: .1, refCap: 1, refMinQuest: 3, refBindHours: 72,
});
export const LAMBDA = Math.LN2 / (POOL.halfLifeDays * 86400);
/** $DOLLAIR a block of `seconds` releases from what is left in the pool. */
export const emission = (remaining, seconds) => remaining > 0 && seconds > 0 ? remaining * -Math.expm1(-LAMBDA * seconds) : 0;
/** Emission per second at this pool level (for display). */
export const emissionRate = remaining => Math.max(0, remaining) * LAMBDA;
/** Most $DOLLAIR per second one account can receive at this pool level. */
export const shareCap = remaining => POOL.maxShare * emissionRate(remaining);

/** One fraction f for everyone below the cap: sum of min(ask·f, cap) = E, or 1 if E covers every ask. */
function shareFraction(list, E, cap) {
  const asks = list.filter(a => a > 0).sort((a, b) => b - a);
  if (!(asks.reduce((n, a) => n + Math.min(a, cap), 0) > E)) return 1;
  let rest = asks.reduce((n, a) => n + a, 0), k = 0, fraction;
  for (;;) { fraction = (E - k * cap) / rest; if (k < asks.length - 1 && asks[k] * fraction > cap) { rest -= asks[k++]; continue; } break; }
  return Math.min(1, fraction);
}
/** Splits one block. miners: [{id, work, referrer?, refActive?}] where work is the $DOLLAIR the account's
 * AI asked for during the block. Returns {emitted, paid, weightTotal, fraction, cap, rows: Map(id → {own, ref,
 * total, w, refW, capped, atCap})}; w and refW are requested rates per second, cap is the most one account
 * receives, capped marks a row paid less than it asked and atCap one held at the cap. */
export function distribute({ remaining, seconds, miners }) {
  const E = emission(remaining, seconds), cap = POOL.maxShare * E, rows = new Map();
  for (const m of miners) rows.set(m.id, { w: seconds > 0 && m.work > 0 ? m.work / seconds : 0, refW: 0, own: 0, ref: 0, total: 0, capped: false, atCap: false });
  // referral requests: only for a referrer that mines itself, capped by its own request
  for (const m of miners) {
    const self = rows.get(m.id), boss = m.referrer != null ? rows.get(m.referrer) : null;
    if (!m.refActive || !boss || m.referrer === m.id || !(self.w > 0) || !(boss.w > 0)) continue;
    boss.refW += POOL.refShare * self.w;
  }
  for (const r of rows.values()) r.refW = Math.min(r.refW, POOL.refCap * r.w);
  let weightTotal = 0; for (const r of rows.values()) weightTotal += r.w + r.refW;
  if (!(E > 0) || !(weightTotal > 0)) return { emitted: E, paid: 0, weightTotal, fraction: 0, cap, rows };
  const fraction = shareFraction([...rows.values()].map(r => (r.w + r.refW) * seconds), E, cap);
  let paid = 0;
  for (const r of rows.values()) {
    const ask = (r.w + r.refW) * seconds; if (!(ask > 0)) continue;
    r.total = Math.min(ask * fraction, cap); r.atCap = ask * fraction >= cap; r.capped = r.total < ask * (1 - 1e-12);
    r.own = r.total * r.w / (r.w + r.refW); r.ref = r.total - r.own; paid += r.total;
  }
  return { emitted: E, paid: Math.min(paid, E), weightTotal, fraction, cap, rows };
}
/** Live estimate of an account's $DOLLAIR per second against the last block's other requests, never above the cap.
 * others: those requests one by one (per second), split as distribute() splits a block, so a capped account's share
 * goes to the rest (audit E07, 26.10.2026); without them othersWeight, their sum, gives a rougher figure. */
export function estimate({ remaining, rate, refW = 0, othersWeight = 0, others }) {
  const want = Math.max(0, rate) + Math.max(0, refW), stream = emissionRate(remaining), cap = POOL.maxShare * stream;
  if (!(want > 0) || !(stream > 0)) return 0;
  if (Array.isArray(others)) return Math.min(want * shareFraction([...others, want], stream, cap), cap);
  return Math.min(want * Math.min(1, stream / (Math.max(0, othersWeight) + want)), cap);
}
