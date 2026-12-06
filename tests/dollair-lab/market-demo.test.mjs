import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createLabServer, startLabServer } from '../../server/dollair-lab/index.mjs';
import * as domain from '../../src/dollair-lab/domain.js';
import { STORE_MAX } from '../../src/dollair-lab/warehouse.js';

const { Wallet } = createRequire(new URL('../../server/package.json', import.meta.url))('ethers');
const ORIGIN = 'http://p2p.localhost:18948';
const ITEM = 'shield-6h';
const options = { origin: ORIGIN, port: 0, payments: null, walletReader: null, poolTimer: false, testSpeeds: true, marketDemo: true, domain };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dollair-market-'));
  const dbPath = join(directory, 'lab.sqlite');
  let time = Date.parse('2026-11-26T09:00:00Z');
  const config = { ...options, dbPath, now: () => time };
  let runtime = await startLabServer(config), serial = 0;
  t.after(async () => { await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  async function client(withWallet = true) {
    let cookie, latest;
    async function call(path, payload) {
      const response = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`, {
        method: payload === undefined ? 'GET' : 'POST',
        headers: { ...(payload === undefined ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      });
      const setCookie = response.headers.get('Set-Cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const body = await response.json();
      if (body.value?.account) latest = body.value;
      return body;
    }
    assert.equal((await call('session')).ok, true);
    if (withWallet) {
      const wallet = Wallet.createRandom();
      const { value: { message } } = await call('wallet/challenge', { address: wallet.address, chainId: 4663 });
      assert.equal((await call('wallet/verify', { message, signature: await wallet.signMessage(message) })).ok, true);
    }
    const envelope = (type, payload) => ({ accountId: latest.account.id, epoch: latest.epoch, revision: latest.revision,
      id: `market.intent.${++serial}`, type, payload });
    const command = (type, payload) => call('command', envelope(type, payload));
    async function run(type, payload) {
      const response = await command(type, payload);
      assert.equal(response.ok, true, JSON.stringify(response.error));
      return response.value;
    }
    async function bronze() {
      const { result } = await run('demo.drop.buy', { tier: 'bronze' });
      await run('demo.drop.open', { tier: 'bronze', id: result.id });
    }
    return { call, command, run, envelope, bronze, id: () => latest.account.id };
  }
  return { config, client, db: () => runtime.store.db,
    moveTo: at => { time = at; }, restart: async () => { await runtime.close(); runtime = await startLabServer(config); } };
}

test('live P2P routes stay off and demo mode is isolated', async t => {
  assert.throws(() => createLabServer({ ...options, origin: 'https://dev.example.com' }), /origin must be local/);
  assert.throws(() => createLabServer({ ...options, testSpeeds: false }), /isolated demo lab/);
  assert.throws(() => createLabServer({ ...options, payments: {} }), /isolated demo lab/);
  await assert.rejects(startLabServer({ ...options, host: '0.0.0.0' }), /must bind to loopback/);
  const demo = await fixture(t);
  assert.throws(() => createLabServer({ ...demo.config, marketDemo: false }), /requires demo market mode/);
  const runtime = await startLabServer({ ...options, marketDemo: false });
  t.after(() => runtime.close());
  const response = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/market`);
  assert.equal(response.status, 404);
  const guest = await demo.client(false);
  assert.equal((await guest.call('market')).error.code, 'WALLET_REQUIRED');
  assert.equal((await guest.command('market.list', { item: ITEM, quantity: 1, priceCents: 500 })).error.code, 'WALLET_REQUIRED');
});

test('a warehouse lot stays reserved through reset, restart and stale requests until cancellation', async t => {
  const api = await fixture(t);
  const seller = await api.client(), other = await api.client();
  await seller.bronze();
  const { result: { listing } } = await seller.run('market.list', { item: ITEM, quantity: 1, priceCents: 500 });
  assert.equal((await seller.call('market')).value.stock.find(x => x.item === ITEM).reserved, 1);
  assert.equal((await seller.command('market.list', { item: ITEM, quantity: 1, priceCents: 500 })).error.code, 'MARKET_STOCK_UNAVAILABLE');
  assert.equal((await seller.command('market.list', { item: 'drop-genesis', quantity: 1, priceCents: 500 })).error.code, 'INVALID_ARGUMENT');
  assert.equal((await seller.command('market.buy', { listingId: listing.id, priceCents: 500 })).error.code, 'MARKET_SELF_PURCHASE');
  assert.equal((await other.command('market.cancel', { listingId: listing.id })).error.code, 'MARKET_LISTING_UNAVAILABLE');
  assert.equal((await seller.command('store.use', { item: ITEM })).error.code, 'MARKET_ITEM_RESERVED');
  await seller.run('progress.reset', { confirmed: true });
  await api.restart();
  assert.equal((await seller.command('store.use', { item: ITEM })).error.code, 'MARKET_ITEM_RESERVED');
  await seller.run('market.cancel', { listingId: listing.id });
  assert.equal((await other.command('market.buy', { listingId: listing.id, priceCents: 500 })).error.code, 'MARKET_LISTING_UNAVAILABLE');
  assert.equal((await seller.run('store.use', { item: ITEM })).state.store[ITEM], undefined);
});

test('two buyers race for one lot and a retried request preserves balances and goods', async t => {
  const api = await fixture(t);
  const seller = await api.client(), a = await api.client(), b = await api.client();
  await seller.bronze();
  const priceCents = 714;
  const { result: { listing } } = await seller.run('market.list', { item: ITEM, quantity: 1, priceCents });
  assert.equal((await a.command('market.buy', { listingId: listing.id, priceCents: priceCents + 1 })).error.code, 'MARKET_PRICE_CHANGED');
  const pendingSellerCommand = seller.envelope('market.cancel', { listingId: listing.id });
  const buyers = [a, b];
  const inputs = buyers.map(buyer => buyer.envelope('market.buy', { listingId: listing.id, priceCents }));
  const results = await Promise.all(buyers.map((buyer, i) => buyer.call('command', inputs[i])));
  assert.equal(results.filter(result => result.ok).length, 1);
  const winner = results.findIndex(result => result.ok), loser = 1 - winner;
  assert.equal(results[loser].error.code, 'MARKET_LISTING_UNAVAILABLE');
  assert.equal(results[winner].value.state.store[ITEM], 1);
  assert.equal((await seller.call('command', pendingSellerCommand)).error.code, 'REVISION_CONFLICT');
  assert.equal((await seller.call('state')).value.state.store[ITEM], undefined);
  await api.restart();
  const replay = await buyers[winner].call('command', inputs[winner]);
  assert.equal(replay.value.duplicate, true);
  assert.equal(replay.value.state.store[ITEM], 1);
  const changed = { ...inputs[winner], payload: { ...inputs[winner].payload, priceCents: priceCents + 1 } };
  assert.equal((await buyers[winner].call('command', changed)).error.code, 'IDEMPOTENCY_CONFLICT');
  const balances = await Promise.all([seller, buyers[winner], buyers[loser]].map(client => client.call('market')));
  assert.deepEqual(balances.map(result => result.value.balanceCents), [50_000 + priceCents, 50_000 - priceCents, 50_000]);
  assert.equal(balances[0].value.history[0].status, 'sold');
  assert.equal(balances[1].value.history[0].bought, true);
  assert.equal(balances[2].value.history.length, 0);
});

test('a full warehouse or an interrupted write keeps the lot and both balances intact', async t => {
  const api = await fixture(t);
  const seller = await api.client(), buyer = await api.client();
  await seller.bronze();
  const priceCents = 200;
  const { result: { listing } } = await seller.run('market.list', { item: ITEM, quantity: 1, priceCents });
  const setStock = quantity => {
    const state = (quantity ? `json_set(body,'$.store."${ITEM}"',${quantity})` : `json_remove(body,'$.store."${ITEM}"')`);
    api.db().prepare(`UPDATE lab_states SET body=${state} WHERE account_id=?`).run(buyer.id());
  };
  setStock(STORE_MAX);
  assert.equal((await buyer.command('market.buy', { listingId: listing.id, priceCents })).error.code, 'MARKET_WAREHOUSE_FULL');
  setStock(0);
  const input = buyer.envelope('market.buy', { listingId: listing.id, priceCents });
  api.db().exec(`CREATE TEMP TRIGGER fail_buyer_state BEFORE UPDATE ON lab_states WHEN old.account_id='${buyer.id()}'
    AND new.revision>old.revision BEGIN SELECT RAISE(ABORT,'fixture write failure'); END`);
  assert.equal((await buyer.call('command', input)).error.code, 'SERVER_UNAVAILABLE');
  assert.equal((await seller.call('state')).value.state.store[ITEM], 1);
  assert.equal((await seller.call('market')).value.balanceCents, 50_000);
  const market = (await buyer.call('market')).value;
  assert.equal(market.balanceCents, 50_000);
  assert.equal(market.listings[0].status, 'open');
  api.db().exec('DROP TRIGGER fail_buyer_state');
  assert.equal((await buyer.call('command', input)).value.state.store[ITEM], 1);
});

test('expiry releases a lot durably at the exact deadline', async t => {
  const api = await fixture(t);
  const seller = await api.client(), buyer = await api.client();
  await seller.bronze();
  const { result: { listing } } = await seller.run('market.list', { item: ITEM, quantity: 1, priceCents: 700 });
  api.moveTo(listing.expiresAt);
  assert.equal((await buyer.call('market')).value.listings.length, 0);
  assert.equal((await buyer.command('market.buy', { listingId: listing.id, priceCents: 700 })).error.code, 'MARKET_LISTING_UNAVAILABLE');
  assert.equal((await seller.run('store.use', { item: ITEM })).state.store[ITEM], undefined);
  await api.restart();
  assert.equal((await seller.call('market')).value.history[0].status, 'expired');
  assert.equal((await buyer.call('market?before=0')).error.code, 'REQUEST_INVALID');
});
