/** M1 funnel, revenue and retention report (tools/server/analytics.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as domain from '../../src/dollair-lab/domain.js';
import { openLabStore } from '../../server/dollair-lab/store.mjs';
import { analyticsReport, formatReport, MERGED } from '../../tools/server/analytics.mjs';

const epoch = domain.LAB_EPOCH, now = Date.parse('2026-10-21T12:00:00Z');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

async function withGame(run) {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-analytics-')), dbPath = join(dir, 'lab.sqlite');
  openLabStore({ dbPath, domain, epoch }).close();
  const db = new DatabaseSync(dbPath);
  let n = 0;
  const player = (id, created, { wallet = null, body = { setupStep: 0 }, back = [] } = {}) => {
    const at = Date.parse(created);
    db.prepare('INSERT INTO accounts(id,wallet,created_at) VALUES(?,?,?)').run(id, wallet, at);
    db.prepare("INSERT INTO lab_states(account_id,epoch,revision,body,settings,settled_at) VALUES(?,?,0,?,'{}',?)").run(id, epoch, JSON.stringify(body), at);
    // a presence tick on the visit day and on each day the player came back
    for (const day of [0, ...back]) db.prepare("INSERT INTO lab_receipts(account_id,epoch,intent_id,intent_hash,result,created_at) VALUES(?,?,?,'h','{}',?)").run(id, epoch, 'intent-' + ++n, at + day * 86400000 + 3600000);
  };
  const order = (id, type, item, cents, status, { paid = true } = {}) => db.prepare(`INSERT INTO lab_payments(order_id,account_id,epoch,type,item_id,item,amount,chain_id,store,from_block,status,paid_amount,created_at,expires_at,granted_at)
    VALUES(?,?,?,?,?,'0x',?,1,'0x',0,?,?,?,?,?)`).run('order-' + ++n, id, epoch, type, item, String(cents * 10000), status, paid && status === 'granted' ? String(cents * 10000) : null, now - 86400000 + n, now, status === 'granted' ? now - 86400000 + n : null);
  player('bounce', '2026-10-01T09:00:00Z');
  player('p1', '2026-10-01T10:00:00Z', { wallet: '0x' + '1'.repeat(40), body: { setupStep: 2 }, back: [1, 7, 20] });
  player('p2', '2026-10-01T11:00:00Z', { body: {}, back: [1] }); // a save from before setupStep counts as started
  player('p3', '2026-10-14T08:00:00Z', { wallet: '0x' + '3'.repeat(40), back: [7] });
  player('merged', '2026-10-14T09:00:00Z', { body: { setupStep: 2 }, back: [1] });
  db.prepare('INSERT INTO audit(account_id,event,created_at) VALUES(?,?,?)').run('merged', MERGED, now);
  order('p1', 'pack', 'p5', 499, 'granted', { paid: false });
  order('p1', 'pack', 'p20', 1999, 'granted');
  order('p3', 'upgrade', 'ic', 999, 'granted');
  order('p3', 'upgrade', 'ic', 999, 'refund');
  order('p3', 'pack', 'p50', 4999, 'pending');
  try { await run({ db, dbPath }); } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
}

test('funnel: visits without merged guests, start by the first rack or a purchase, buyers and repeat buyers', () => withGame(({ db }) => {
  const r = analyticsReport(db, { now });
  assert.deepEqual(r.accounts, { total: 5, merged: 1 });
  assert.deepEqual(r.funnel, { visits: 4, starts: 3, wallets: 2, buyers: 2, repeat: 1 });
  near(r.rates.start, 3 / 4); near(r.rates.buy, 2 / 3); near(r.rates.repeat, 1 / 2);
}));

test('revenue: by SKU, first check, ARPU and ARPPU from granted orders only', () => withGame(({ db }) => {
  const { revenue } = analyticsReport(db, { now });
  near(revenue.usdg, 34.97); assert.equal(revenue.orders, 3);
  near(revenue.firstCheck, (4.99 + 9.99) / 2); near(revenue.arpu, 34.97 / 3); near(revenue.arppu, 34.97 / 2);
  assert.equal(revenue.pending, 1); assert.equal(revenue.refund, 1);
  assert.deepEqual(revenue.skus.map(s => [s.sku, s.orders, s.buyers]), [['pack:p20', 1, 1], ['upgrade:ic', 1, 1], ['pack:p5', 1, 1]]);
}));

test('retention: exact UTC day N after the visit, only for days that are over, by week of the visit', () => withGame(({ db }) => {
  const { retention } = analyticsReport(db, { now });
  const view = c => [c.week, c.players, c.d1.back, c.d1.due, c.d7.back, c.d7.due, c.d30.due];
  assert.deepEqual(retention.cohorts.map(view), [['2026-09-28', 2, 2, 2, 1, 2, 0], ['2026-10-12', 1, 0, 1, 0, 0, 0]]);
  assert.deepEqual(view(retention.all), ['all', 3, 2, 3, 1, 2, 0]);
  near(retention.all.d1.rate, 2 / 3); assert.equal(retention.all.d30.rate, null);
  const text = formatReport(analyticsReport(db, { now }));
  for (const line of ['start → first purchase  66.7%', 'Revenue 34.97 USDG', '2026-09-28', 'D30']) assert.ok(text.includes(line), line);
}));

test('the script reads a database file without changing it', () => withGame(async ({ db, dbPath }) => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM audit').get().n;
  const { stdout } = await promisify(execFile)(process.execPath, ['tools/server/analytics.mjs', dbPath, '--json']);
  assert.deepEqual(JSON.parse(stdout).funnel, { visits: 4, starts: 3, wallets: 2, buyers: 2, repeat: 1 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit').get().n, before);
}));
