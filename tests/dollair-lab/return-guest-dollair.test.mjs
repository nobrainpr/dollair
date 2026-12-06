/** The one-off change that returns guest-mined $DOLLAIR to the pool (tools/server/return-guest-dollair.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLabStore } from '../../server/dollair-lab/store.mjs';
import { returnGuestDollair, EVENT } from '../../tools/server/return-guest-dollair.mjs';
import { POOL } from '../../src/dollair-lab/pool.js';
import { legacyDomain } from './legacy-fixture.mjs';

const epoch = legacyDomain.LAB_EPOCH;
const near = (a, b) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${a} != ${b}`);

async function withPool(run) {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-return-')), dbPath = join(dir, 'lab.sqlite');
  openLabStore({ dbPath, domain: legacyDomain, epoch }).close();
  const db = new DatabaseSync(dbPath);
  const account = (id, wallet, mined, ref = 0) => {
    db.prepare('INSERT INTO accounts(id,wallet,created_at) VALUES(?,?,0)').run(id, wallet);
    db.prepare('INSERT INTO pool_accounts(account_id,epoch,mined,ref_earned,hs_mark,born,weight,ref_weight,last_reward,last_seconds,last_block,live) VALUES(?,?,?,?,1234,0,0,0,?,60,0,1)')
      .run(id, epoch, mined, ref, mined ? 1.5 : 0);
  };
  account('guest-a', null, 7860.8); account('guest-b', null, 2292.4); account('guest-idle', null, 0);
  account('wallet-a', '0x' + 'a'.repeat(40), 5880.7, 120); account('other-epoch-guest', null, 0);
  db.prepare("INSERT INTO pool_accounts(account_id,epoch,mined,ref_earned,hs_mark,born,weight,ref_weight,last_reward,last_seconds,last_block,live) VALUES('other-epoch-guest','old-epoch',500,0,0,0,0,0,0,60,0,0)").run();
  const paid = 7860.8 + 2292.4 + 5880.7;
  db.prepare('UPDATE pool_state SET remaining=?,paid=? WHERE epoch=?').run(POOL.total - paid, paid, epoch);
  try { await run({ db, dbPath, paid }); } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
}
const mined = (db, id, e = epoch) => db.prepare('SELECT mined,ref_earned,last_reward,hs_mark FROM pool_accounts WHERE account_id=? AND epoch=?').get(id, e);
const pool = db => db.prepare('SELECT remaining,paid FROM pool_state WHERE epoch=?').get(epoch);

test('report only: lists the guest balances and changes nothing', async () => withPool(async ({ db, paid }) => {
  const report = returnGuestDollair(db, { epoch });
  assert.equal(report.applied, false); assert.equal(report.accounts, 2); near(report.returned, 7860.8 + 2292.4);
  assert.deepEqual(report.rows.map(r => r.id), ['guest-a', 'guest-b']);
  near(report.after.remaining, POOL.total - 5880.7); near(report.after.paid, 5880.7);
  near(mined(db, 'guest-a').mined, 7860.8); near(pool(db).paid, paid);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit').get().n, 0);
}));

test('apply: guest balances return to the pool, wallet accounts and other epochs keep theirs', async () => withPool(async ({ db, dbPath }) => {
  const report = returnGuestDollair(db, { epoch, apply: true, at: 42 });
  assert.equal(report.applied, true);
  for (const id of ['guest-a', 'guest-b']) { const row = mined(db, id); assert.equal(row.mined, 0); assert.equal(row.ref_earned, 0); assert.equal(row.last_reward, 0); assert.equal(row.hs_mark, 1234, 'the work mark stays'); }
  near(mined(db, 'wallet-a').mined, 5880.7); near(mined(db, 'wallet-a').ref_earned, 120);
  near(mined(db, 'other-epoch-guest', 'old-epoch').mined, 500);
  const p = pool(db); near(p.paid, 5880.7); near(p.remaining, POOL.total - 5880.7); near(p.remaining + p.paid, POOL.total);
  assert.deepEqual(db.prepare('SELECT account_id,event,created_at FROM audit ORDER BY account_id').all().map(r => ({ ...r })),
    [{ account_id: 'guest-a', event: EVENT, created_at: 42 }, { account_id: 'guest-b', event: EVENT, created_at: 42 }]);
  assert.equal(returnGuestDollair(db, { epoch, apply: true }).accounts, 0, 'a second run finds nothing');
  const store = openLabStore({ dbPath, domain: legacyDomain, epoch });
  assert.equal(store.db.prepare('pragma integrity_check').get().integrity_check, 'ok'); store.close();
}));
