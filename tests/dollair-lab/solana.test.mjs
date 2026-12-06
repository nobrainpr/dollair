import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Wallet, encodeBase58 } from '../../server/node_modules/ethers/lib.esm/index.js';
import { startLabServer } from '../../server/dollair-lab/index.mjs';
import { createSolana, marketSolUsdUnits, solanaConfig, SOLANA_MEMO, SOLANA_NETWORKS } from '../../server/dollair-lab/solana.mjs';
import { catalogueItems, itemKey } from '../../server/dollair-lab/payments.mjs';
import { catalogue } from '../../src/dollair-lab/catalog.js';
import { canPaySolana, discoverSolanaWallets, solAmount, solanaAccounts } from '../../src/dollair-lab/solana-wallet.js';

const origin = 'http://127.0.0.1:18948';
const chain = 'solana:devnet';
const keypair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const bytes = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  return { bytes, address: encodeBase58(bytes), sign: message => sign(null, Buffer.from(message), privateKey) };
};
const treasury = keypair(), payer = keypair(), another = keypair();
const configuredItems = catalogueItems(catalogue);
const usdPrices = { 'pack:dc': '89990000', 'skin:light': '1490000', 'skin:case': '1990000' };

function rpcFixture() {
  const fixture = { genesis: SOLANA_NETWORKS.devnet, height: 100, proof: null, broadcasts: [], rate: '100.00', usd: { ...usdPrices }, paused: false };
  fixture.fetchRate = async () => Response.json({ data: { currency: 'USD', amount: fixture.rate } });
  fixture.payments = {
    item: (type, id) => configuredItems.find(item => item.key === itemKey(type, id)),
    price: async item => BigInt(fixture.usd[configuredItems.find(row => row.item === item).key] ?? 0),
    paused: async () => fixture.paused,
    prices: async () => fixture.usd,
    publicConfig: () => ({ enabled: true, chainId: 4663, chainName: 'Robinhood Chain' }),
  };
  const blockhash = encodeBase58(Buffer.alloc(32, 99));
  fixture.rpc = async (method, params) => {
    switch (method) {
      case 'getGenesisHash': return fixture.genesis;
      case 'getLatestBlockhash': return { context: { slot: 900 }, value: { blockhash, lastValidBlockHeight: 150 } };
      case 'getFeeForMessage': return { value: 5000 };
      case 'getBlockHeight': return fixture.height;
      case 'getSignatureStatuses': return { value: [null] };
      case 'getTransaction':
        assert.deepEqual(params[1], { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 0 });
        return fixture.proof;
      case 'sendTransaction':
        fixture.broadcasts.push(params[0]);
        return encodeBase58(Buffer.from(params[0], 'base64').subarray(1, 65));
      default: assert.fail(method);
    }
  };
  return fixture;
}

function browser(runtime, initialCookie = '') {
  const client = { cookie: initialCookie };
  client.call = async (path, body) => {
    const url = `http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`;
    const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: {
      ...(body && { Origin: origin, 'Content-Type': 'application/json' }), ...(client.cookie && { Cookie: client.cookie }),
    }, body: body && JSON.stringify(body) });
    const cookie = res.headers.get('set-cookie');
    if (cookie) client.cookie = cookie.split(';')[0];
    return res.json();
  };
  client.evm = async (wallet, intent) => {
    const { value: { message } } = await client.call('wallet/challenge', { address: wallet.address, chainId: 4663, ...(intent && { intent }) });
    return client.call('wallet/verify', { message, signature: await wallet.signMessage(message) });
  };
  client.challenge = (wallet, intent = 'sign-in') => client.call('wallet/solana/challenge', { address: wallet.address, intent, chain });
  client.sol = async (wallet, intent) => {
    const { value: { message } } = await client.challenge(wallet, intent);
    return client.call('wallet/solana/verify', { message, signature: wallet.sign(message).toString('base64') });
  };
  return client;
}

const start = (dbPath, fixture, now = Date.now) => startLabServer({ dbPath, origin, now, port: 0, poolTimer: false,
  payments: fixture.payments,
  solana: createSolana({ config: { cluster: 'devnet', treasury: treasury.address, checkout: true }, catalogue, rpc: fixture.rpc, fetchImpl: fixture.fetchRate, now }),
});

test('startup migration, Robinhood and Solana proofs, profile preferences, and explicit linking preserve the same save', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-solana-'));
  const dbPath = join(dir, 'lab.sqlite');
  let time = Date.parse('2026-12-01T10:00:00Z');
  let runtime = await start(dbPath, rpcFixture(), () => time);
  t.after(async () => { await runtime.close(); await rm(dir, { recursive: true, force: true }); });
  const first = browser(runtime);
  await first.call('session');
  const evm = Wallet.createRandom();
  const before = (await first.evm(evm)).value;
  const command = await first.call('command', {
    accountId: before.account.id, epoch: before.epoch, id: 'preferences.01', revision: before.revision, type: 'settings.update',
    payload: { settings: { ...before.settings, walletPreferences: { network: 'solana', robinhood: 'MetaMask', solana: 'Test Solana' } } },
  });
  assert.equal(command.ok, true);
  const preserved = command.value.state;
  const originalCookie = first.cookie;
  // Recreate the schema from the release before wallet identities were introduced.
  runtime.store.identityDB.exec('DROP TABLE account_wallets; DROP TABLE wallet_challenges;');
  await runtime.close();
  runtime = await start(dbPath, rpcFixture(), () => time);
  const user = browser(runtime, originalCookie);
  const migrated = (await user.call('state')).value;
  assert.deepEqual(migrated.account.wallets, [{ network: 'robinhood', address: evm.address.toLowerCase() }]);
  assert.equal(migrated.state.cc, preserved.cc);
  assert.deepEqual(migrated.settings, preserved.settings);
  assert.equal((await user.call('wallet/solana/challenge', { address: payer.address, intent: 'link', chain: 'solana:mainnet' })).error.code, 'WALLET_NETWORK_UNAVAILABLE');
  const { value: { message } } = await user.challenge(payer, 'link');
  for (const match of [new URL(origin).host, payer.address, chain, 'Nonce:', 'Expiration Time:', 'Link this wallet']) assert.ok(message.includes(match));
  assert.equal((await user.call('wallet/solana/verify', { message, signature: another.sign(message).toString('base64') })).error.code, 'WALLET_SIGNATURE_INVALID');
  const proof = { message, signature: payer.sign(message).toString('base64') };
  const linked = await user.call('wallet/solana/verify', proof);
  assert.equal(linked.value.account.id, migrated.account.id);
  assert.equal(linked.value.account.wallets.length, 2);
  assert.equal((await user.call('wallet/solana/verify', proof)).error.code, 'WALLET_CHALLENGE_INVALID');
  assert.equal((await browser(runtime, originalCookie).call('wallet/solana/verify', proof)).ok, false);

  const secondEvm = Wallet.createRandom();
  assert.equal((await user.evm(secondEvm, 'link')).value.account.wallet, evm.address.toLowerCase());
  const solLogin = browser(runtime), evmLogin = browser(runtime);
  await solLogin.call('session'); await evmLogin.call('session');
  const reopened = (await solLogin.sol(payer)).value;
  assert.equal(reopened.account.id, migrated.account.id);
  assert.equal(reopened.state.cc, preserved.cc);
  assert.equal(reopened.settings.walletPreferences.network, 'solana');
  assert.equal(reopened.pool.walletRequired, false);
  assert.equal((await evmLogin.evm(secondEvm)).value.account.id, migrated.account.id);
  const other = browser(runtime);
  const otherAccount = (await other.call('session')).value.account.id;
  assert.equal((await other.sol(payer, 'link')).error.code, 'WALLET_ALREADY_LINKED');
  assert.equal((await other.call('state')).value.account.id, otherAccount);
  const expiring = (await other.challenge(another)).value.message;
  time += 300001;
  assert.equal((await other.call('wallet/solana/verify', { message: expiring, signature: another.sign(expiring).toString('base64') })).error.code, 'WALLET_CHALLENGE_INVALID');
});

const signWire = (bytes, wallet = payer) => { wallet.sign(bytes.subarray(65)).copy(bytes, 1); return bytes.toString('base64'); };
const finalized = (signed, err = null) => ({ slot: 901, meta: { err }, transaction: [signed, 'base64'] });

test('SOL order binds payer, lamports, recipients and instructions and delivers once after restart and finalization', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-sol-pay-')), dbPath = join(dir, 'lab.sqlite');
  const rpc = rpcFixture();
  let runtime = await start(dbPath, rpc);
  t.after(async () => { await runtime.close(); await rm(dir, { recursive: true, force: true }); });
  let client = browser(runtime);
  await client.call('session');
  const before = (await client.sol(payer)).value;
  assert.equal(before.account.wallet, null);
  const quote = { type: 'shop.pack', id: 'dc', address: payer.address };
  const callOrder = request => client.call('pay/solana/order', request);
  assert.equal((await callOrder({ ...quote, lamports: '1' })).error.code, 'REQUEST_INVALID');
  assert.equal((await callOrder({ ...quote, address: another.address })).error.code, 'WALLET_REQUIRED');
  assert.equal((await callOrder({ ...quote, id: 'garage' })).error.code, 'NOT_FOR_SALE');
  rpc.genesis = SOLANA_NETWORKS.mainnet;
  assert.equal((await callOrder(quote)).error.code, 'CHAIN_UNAVAILABLE');
  rpc.genesis = SOLANA_NETWORKS.devnet;
  const { order, transaction } = (await callOrder(quote)).value;
  assert.equal(order.usdAmount, usdPrices['pack:dc']);
  assert.equal(order.lamports, '899900000');
  assert.equal(order.feeLamports, '5000');
  const bytes = Buffer.from(transaction, 'base64');
  assert.deepEqual([...bytes.subarray(65, 69)], [1, 0, 2, 4]);
  assert.deepEqual(bytes.subarray(69, 101), payer.bytes);
  assert.deepEqual(bytes.subarray(101, 133), treasury.bytes);
  assert.ok(bytes.subarray(133, 165).equals(Buffer.alloc(32)));
  assert.equal(encodeBase58(bytes.subarray(165, 197)), SOLANA_MEMO);
  assert.deepEqual([...bytes.subarray(229, 239)], [2, 2, 2, 0, 1, 12, 2, 0, 0, 0]);
  assert.equal(bytes.readBigUInt64LE(239), BigInt(order.lamports));
  assert.equal(bytes.subarray(250).toString(), `dollair:solana:devnet:${order.id}:pack:dc`);
  const submit = transaction => client.call('pay/solana/submit', { orderId: order.id, transaction });
  for (const index of [101, 165, 239, 251]) {
    const changed = Buffer.from(bytes); changed[index] ^= 1;
    assert.equal((await submit(signWire(changed))).error.code, 'WALLET_SIGNATURE_INVALID');
  }
  assert.equal((await submit(signWire(Buffer.from(bytes), another))).error.code, 'WALLET_SIGNATURE_INVALID');
  const signed = signWire(Buffer.from(bytes));
  const pending = (await submit(signed)).value.result;
  assert.equal(pending.status, 'pending');
  assert.equal(pending.txHash, encodeBase58(Buffer.from(signed, 'base64').subarray(1, 65)));
  assert.deepEqual(rpc.broadcasts, [signed]);
  assert.ok(!(await client.call('state')).value.state.packs.dc);

  const cookie = client.cookie;
  await runtime.close();
  runtime = await start(dbPath, rpc);
  client = browser(runtime, cookie);
  const confirm = () => client.call('pay/confirm', { orderId: order.id, txHash: null });
  assert.equal((await confirm()).value.result.status, 'pending');
  assert.deepEqual(rpc.broadcasts, [signed, signed], 'recovery broadcasts the same signature and message');
  const changedTx = Buffer.from(bytes); changedTx[239] ^= 1;
  rpc.proof = finalized(signWire(changedTx));
  assert.equal((await confirm()).error.code, 'CHAIN_UNAVAILABLE');
  rpc.proof = finalized(signed);
  const results = await Promise.all([confirm(), confirm(), submit(signed)]);
  assert.ok(results.every(response => response.value.result.status === 'granted'));
  const saved = (await client.call('state')).value;
  assert.equal(saved.state.packs.dc, true);
  assert.equal(saved.state.packProgression, true);
  assert.equal(saved.state.cc, before.state.cc + catalogue.packs.find(item => item.id === 'dc').cc);
  const orders = (await client.call('pay/orders')).value.history;
  assert.deepEqual(orders.map(o => o.id), [order.id]);
  assert.equal(runtime.store.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE event='lab.pay.granted'").get().n, 1);
  assert.equal(runtime.store.paymentRow(order.id).sol_signed, null);
  const next = (await callOrder({ type: 'shop.skin', id: 'light', address: payer.address })).value.order;
  assert.equal((await client.call('pay/solana/submit', { orderId: next.id, transaction: signed })).error.code, 'WALLET_SIGNATURE_INVALID');
  assert.equal((await client.call('pay/confirm', { orderId: next.id, txHash: '0x' + '1'.repeat(64) })).error.code, 'ORDER_NOT_FOUND');
});

test('a failed or expired SOL transfer never delivers and a signed order remains reusable until its fate is known', async t => {
  const rpc = rpcFixture(), runtime = await start(':memory:', rpc);
  t.after(() => runtime.close());
  const client = browser(runtime);
  await client.call('session'); await client.sol(payer);
  const open = () => client.call('pay/solana/order', { type: 'shop.skin', id: 'light', address: payer.address });
  const abandoned = (await open()).value;
  const first = (await open()).value;
  assert.equal((await client.call('pay/solana/submit', { orderId: abandoned.order.id, transaction: signWire(Buffer.from(abandoned.transaction, 'base64')) })).error.code, 'SOL_ORDER_CLOSED');
  async function check(quote, proof, height) {
    const transaction = signWire(Buffer.from(quote.transaction, 'base64'));
    rpc.proof = null; rpc.height = 100;
    const { value } = await client.call('pay/solana/submit', { orderId: quote.order.id, transaction });
    assert.equal(value.result.status, 'pending');
    const repeated = (await open()).value;
    assert.equal(repeated.order.id, quote.order.id);
    assert.equal(repeated.transaction, undefined);
    rpc.proof = proof(transaction); rpc.height = height;
    const result = await client.call('pay/confirm', { orderId: quote.order.id, txHash: null });
    assert.equal(result.value.result.status, 'failed');
    assert.ok(!(await client.call('state')).value.state.skins.includes('light'));
  }
  await check(first, transaction => finalized(transaction, { InstructionError: [0, 'InsufficientFunds'] }), 100);
  await check((await open()).value, () => null, 233);
});

test('Wallet Standard tracks registration and cluster support, and formats the exact lamport amount', () => {
  const host = new EventTarget();
  const added = [];
  let remove;
  const account = { address: payer.address, chains: [chain], features: ['solana:signMessage', 'solana:signTransaction'] };
  const features = { 'standard:connect': {}, 'standard:events': {}, 'solana:signMessage': {},
    'solana:signTransaction': { supportedTransactionVersions: ['legacy'] } };
  const wallet = { name: 'Dev wallet', chains: [chain], features, accounts: [account] };
  host.addEventListener('wallet-standard:app-ready', ({ detail }) => { remove = detail.register(wallet); });
  const registry = discoverSolanaWallets(host, () => added.push(true));
  const mainnet = { ...wallet, name: 'Mainnet wallet', chains: ['solana:mainnet'] };
  host.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: api => api.register(mainnet) }));
  assert.deepEqual(registry.list(chain), [wallet]);
  assert.deepEqual(registry.list('solana:mainnet'), [mainnet]);
  remove();
  assert.equal(registry.list(chain).length, 0);
  assert.equal(added.length, 3);
  registry.close();
  assert.deepEqual(solanaAccounts([account], 'solana:mainnet'), []);
  assert.equal(canPaySolana(wallet, account), true);
  assert.equal(canPaySolana(wallet, { ...account, features: ['solana:signMessage'] }), false);
  assert.equal(solAmount('1'), '0.000000001 SOL');
  assert.equal(solAmount('18446744073709551615'), '18446744073.709551615 SOL');
});

test('config separates clusters and keeps private RPC and treasury server-side', () => {
  const env = { DL_SOLANA_CLUSTER: 'devnet', DL_SOLANA_DEVNET_RPC_URL: 'https://dedicated.example/private-key',
    DL_SOLANA_DEVNET_TREASURY: treasury.address, DL_SOLANA_DEVNET_CHECKOUT: '1',
    DL_SOLANA_MAINNET_TREASURY: '3Ek9uWM2G9Pu5UJzAEqR5VqiMySyc9FWv7htw6B5pKWP' };
  const config = solanaConfig(env);
  const sol = createSolana({ config, catalogue });
  assert.deepEqual(sol.publicConfig(), { chain, cluster: 'devnet', checkout: true });
  assert.equal(solanaConfig({ ...env, DL_SOLANA_CLUSTER: 'mainnet' }).treasury, env.DL_SOLANA_MAINNET_TREASURY);
  assert.equal(solanaConfig({ DL_SOLANA_CLUSTER: 'devnet' }).checkout, false);
  assert.throws(() => solanaConfig({ ...env, DL_SOLANA_DEVNET_RPC_URL: 'https://api.devnet.solana.com' }), /dedicated/);
  assert.throws(() => solanaConfig({ ...env, DL_SOLANA_DEVNET_TREASURY: '' }), /treasury/);
});

test('SOL uses the live Robinhood USD price, rounds up one lamport and keeps a submitted order fixed', async t => {
  const rpc = rpcFixture();
  let time = Date.now();
  const runtime = await start(':memory:', rpc, () => time);
  t.after(() => runtime.close());
  const client = browser(runtime);
  await client.call('session'); await client.sol(payer);
  const catalogueQuote = (await client.call('pay/solana/prices')).value.prices;
  assert.deepEqual(catalogueQuote['skin:light'], { usdAmount: '1490000', lamports: '14900000' });
  assert.equal(catalogueQuote['pack:garage'], undefined);
  rpc.usd['skin:light'] = '1990000';
  rpc.rate = '125.50';
  time += 30_001;
  const request = { type: 'shop.skin', id: 'light', address: payer.address };
  rpc.paused = true;
  assert.equal((await client.call('pay/solana/order', request)).error.code, 'STORE_PAUSED');
  rpc.paused = false;
  const { order, transaction } = (await client.call('pay/solana/order', request)).value;
  assert.equal(order.usdAmount, '1990000');
  assert.equal(order.lamports, '15856574');
  const signed = signWire(Buffer.from(transaction, 'base64'));
  assert.equal((await client.call('pay/solana/submit', { orderId: order.id, transaction: signed })).value.result.status, 'pending');
  rpc.usd['skin:light'] = '2990000';
  rpc.rate = 'unknown';
  time += 30_001;
  assert.equal((await client.call('pay/solana/prices')).error.code, 'SOL_PRICE_UNAVAILABLE');
  assert.equal((await client.call('pay/solana/order', request)).error.code, 'SOL_PRICE_UNAVAILABLE');
  rpc.proof = finalized(signed);
  const result = (await client.call('pay/confirm', { orderId: order.id, txHash: null })).value.result;
  assert.equal(result.status, 'granted');
  assert.equal(result.order.usdAmount, '1990000');
  assert.equal(result.order.lamports, '15856574');
});

test('market rate validates decimal USD quotes and falls back from Coinbase to Kraken', async () => {
  const called = [];
  const fromKraken = await marketSolUsdUnits(async url => {
    called.push(new URL(url).hostname);
    if (url.includes('coinbase')) return Response.json({ data: { currency: 'USD', amount: '1e100' } });
    return Response.json({ error: [], result: { SOLUSD: { c: ['125.50000001'] } } });
  });
  assert.deepEqual(called, ['api.coinbase.com', 'api.kraken.com']);
  assert.equal(fromKraken, 12550000001n);
  await assert.rejects(marketSolUsdUnits(async () => Response.json({ error: ['rate unavailable'] })), /rate unavailable/);
});
