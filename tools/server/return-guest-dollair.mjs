/** One-off database change for the release that mines $DOLLAIR only with a wallet (c42c696).
 *
 * $DOLLAIR mined by guests goes back to the pool: for every account of the epoch without a wallet,
 * pool_accounts.mined, ref_earned and last_reward become 0, and their sum moves from pool_state.paid
 * back to pool_state.remaining. hs_mark is kept, so nothing is mined again for past guest work.
 * Each changed account gets an audit row 'lab.pool.guest_returned'. One transaction; it checks that
 * remaining + paid is unchanged and that no guest balance is left before it commits.
 *
 * Run with the game service stopped, after the final backup:
 *   node tools/server/return-guest-dollair.mjs <lab.sqlite>            report only, nothing is written
 *   node tools/server/return-guest-dollair.mjs <lab.sqlite> --apply    change the database
 * The JSON report on stdout lists every changed account and amount: keep it next to the backup,
 * it is what an exact undo needs. */
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const EVENT = 'lab.pool.guest_returned';

export function returnGuestDollair(db, { epoch = 'dollair-pc-v1', apply = false, at = Date.now() } = {}) {
  const sumMined = () => db.prepare('SELECT COALESCE(SUM(mined),0) AS n FROM pool_accounts WHERE epoch=?').get(epoch).n;
  db.exec('BEGIN IMMEDIATE');
  try {
    const before = db.prepare('SELECT remaining,paid FROM pool_state WHERE epoch=?').get(epoch);
    if (!before) throw new Error('No $DOLLAIR pool for epoch ' + epoch);
    const minedBefore = sumMined();
    const rows = db.prepare(`SELECT p.account_id AS id, p.mined, p.ref_earned AS ref, p.last_reward AS last FROM pool_accounts p JOIN accounts a ON a.id=p.account_id
      WHERE p.epoch=? AND a.wallet IS NULL AND (p.mined<>0 OR p.ref_earned<>0 OR p.last_reward<>0) ORDER BY p.mined DESC, p.account_id`).all(epoch);
    const returned = rows.reduce((sum, row) => sum + row.mined, 0);
    if (rows.some(row => row.mined < 0)) throw new Error('A guest has a negative $DOLLAIR balance');
    if (returned > before.paid + 1e-6) throw new Error(`Guests hold ${returned}, more than the pool ever paid (${before.paid})`);
    const zero = db.prepare('UPDATE pool_accounts SET mined=0,ref_earned=0,last_reward=0 WHERE account_id=? AND epoch=?');
    const log = db.prepare('INSERT INTO audit(account_id,event,created_at) VALUES(?,?,?)');
    for (const row of rows) { zero.run(row.id, epoch); log.run(row.id, EVENT, at); }
    const after = { remaining: before.remaining + returned, paid: Math.max(0, before.paid - returned) };
    db.prepare('UPDATE pool_state SET remaining=?,paid=? WHERE epoch=?').run(after.remaining, after.paid, epoch);

    const left = db.prepare('SELECT COUNT(*) AS n FROM pool_accounts p JOIN accounts a ON a.id=p.account_id WHERE p.epoch=? AND a.wallet IS NULL AND p.mined<>0').get(epoch).n;
    const conserved = Math.abs(after.remaining + after.paid - (before.remaining + before.paid)) <= 1e-6 * Math.max(1, before.remaining + before.paid);
    const minedAfter = sumMined();
    if (left !== 0 || !conserved || Math.abs(minedBefore - minedAfter - returned) > 1e-6) throw new Error('Check failed: guest balances left ' + left + ', pool total conserved ' + conserved);
    db.exec(apply ? 'COMMIT' : 'ROLLBACK');
    return { epoch, applied: apply, at, accounts: rows.length, returned, before, after, minedBefore, minedAfter,
      paidMinusMined: { before: before.paid - minedBefore, after: after.paid - minedAfter }, rows };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dbPath, flag] = process.argv.slice(2);
  if (!dbPath || (flag && flag !== '--apply')) { process.stderr.write('Usage: node tools/server/return-guest-dollair.mjs <lab.sqlite> [--apply]\n'); process.exit(2); }
  const db = new DatabaseSync(dbPath);
  try { process.stdout.write(JSON.stringify(returnGuestDollair(db, { apply: flag === '--apply' }), null, 2) + '\n'); }
  finally { db.close(); }
}
