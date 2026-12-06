import test from 'node:test';
import assert from 'node:assert/strict';
import { Interface, Wallet } from '../../server/node_modules/ethers/lib.esm/index.js';
import { createPioneerPass } from '../../server/dollair-lab/pioneer.mjs';
import { startLabServer } from '../../server/dollair-lab/index.mjs';
import { walletConfig, paymentConfig, publicWalletConfig, createWalletReader, walletConnectProjectId, TOKEN_ABI } from '../../server/dollair-lab/payments.mjs';
import { createWalletConnectBridge } from '../../tools/server/walletconnect-bridge.mjs';

const ORIGIN = 'http://127.0.0.1:18948';
const TOKEN = '0x1111111111111111111111111111111111111111';
const PROJECT = 'ab'.repeat(16);
const chain = { chainId: 1, token: TOKEN, rpcUrl: 'https://private.example/key-not-public', publicRpcUrl: 'https://public.example/', chainName: 'Configured chain', nativeSymbol: 'ETH', explorer: 'https://explorer.example' };
const publicChain = publicWalletConfig(chain);

test('USDG network is explicit; wallet reading does not require a shop contract and never publishes private RPC', () => {
  assert.equal(walletConfig({}), null); assert.equal(paymentConfig({}), null);
  const env = { DL_PAY_CHAIN_ID: '1', DL_PAY_TOKEN: TOKEN, DL_PAY_RPC_URL: chain.rpcUrl };
  assert.equal(walletConfig(env).chainId, 1); assert.equal(paymentConfig(env), null);
  assert.equal(publicWalletConfig(walletConfig(env)).publicRpcUrl, null);
  assert.equal(JSON.stringify(publicWalletConfig(walletConfig(env))).includes('key-not-public'), false);
  const wallet = walletConfig({ ...env, DL_WALLET_CHAIN_ID: '42161', DL_WALLET_TOKEN: TOKEN, DL_WALLET_RPC_URL: 'https://wallet.example/' });
  assert.equal(wallet.chainId, 42161);
  assert.throws(() => walletConfig({ DL_WALLET_CHAIN_ID: '1' }), /TOKEN/);
  assert.throws(() => walletConfig({ ...env, DL_PAY_RPC_URL: 'file:///private' }), /HTTP/);
  assert.throws(() => paymentConfig({ DL_PAY_STORE: TOKEN }), /required/);
  assert.throws(() => walletConnectProjectId({ DL_WALLETCONNECT_PROJECT_ID: 'invalid' }), /project id/);
  assert.equal(walletConnectProjectId({ DL_WALLETCONNECT_PROJECT_ID: PROJECT }), PROJECT);
});

test('USDG reader checks the actual chain and decimals, preserving an exact zero balance', async () => {
  const abi = new Interface(TOKEN_ABI), requested = [];
  let chainId = '0x1', decimals = 6n;
  const reader = createWalletReader({ config: chain, provider: {
    async send(method, args) { assert.equal(method, 'eth_chainId'); assert.deepEqual(args, []); return chainId; },
    async call(input) {
      assert.equal(input.to, TOKEN); const request = abi.parseTransaction(input); requested.push(request.name);
      return abi.encodeFunctionResult(request.name, [request.name === 'decimals' ? decimals : 0n]);
    },
  } });
  assert.equal(await reader.balance(TOKEN), 0n); assert.deepEqual(requested, ['decimals', 'balanceOf']);
  chainId = '0xa'; await assert.rejects(() => reader.balance(TOKEN), /chain mismatch/);
  chainId = '0x1'; decimals = 18n; await assert.rejects(() => reader.balance(TOKEN), /6 decimals/);
});

async function withServer(run, options = {}) {
  const runtime = await startLabServer({ port: 0, origin: ORIGIN, poolTimer: false, payments: null, walletReader: null, walletProjectId: null, ...options });
  let cookie = '', snapshot = null, serial = 0;
  async function call(route, input, extra = {}) {
    const response = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${route}`, {
      method: input === undefined ? 'GET' : 'POST', headers: { ...(input === undefined ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...extra },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
    const set = response.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const body = await response.json(); if (body.value?.account) snapshot = body.value;
    return { status: response.status, setCookie: set, ...body };
  }
  const command = (type, payload = {}) => call('command', { accountId: snapshot.account.id, epoch: snapshot.epoch, revision: snapshot.revision, id: 'wallet-test-' + ++serial, type, payload });
  const signIn = async (wallet = Wallet.createRandom()) => {
    const challenge = await call('wallet/challenge', { address: wallet.address, chainId: 1 });
    return call('wallet/verify', { message: challenge.value.message, signature: await wallet.signMessage(challenge.value.message) });
  };
  try { await run({ runtime, call, command, signIn }); } finally { await runtime.close(); }
}

test('MAIN without payment config remains closed to virtual purchases; public config creates no account', async () => withServer(async ({ runtime, call, command }) => {
  const cfg = await call('pay/config'); assert.equal(cfg.value.enabled, false); assert.equal(cfg.value.mode, 'unconfigured'); assert.equal(cfg.value.wallet, null); assert.equal(cfg.setCookie, null);
  const wallet = await call('wallet/config'); assert.deepEqual(wallet.value, { enabled: false, projectId: null, chain: null });
  assert.equal(runtime.store.identityDB.prepare('SELECT count(*) AS n FROM accounts').get().n, 0);
  assert.equal((await call('wallet/config', undefined, { Origin: 'https://foreign.example' })).status, 403);
  await call('session');
  for (const [type, payload] of [['shop.upgrade', { id: 'bot' }], ['shop.pack', { id: 'garage' }], ['shop.skin', { id: 'light' }], ['demo.usdg', {}]])
    assert.equal((await command(type, payload)).error.code, 'PAYMENT_REQUIRED');
  assert.equal((await call('pay/balance')).error.code, 'WALLET_UNCONFIGURED');
}));

test('only explicit TEST mode retains demo purchases', async () => withServer(async ({ call, command }) => {
  assert.equal((await call('pay/config')).value.mode, 'demo');
  await call('session'); const bought = await command('shop.upgrade', { id: 'bot' });
  assert.equal(bought.ok, true); assert.equal(bought.value.state.bot.on, true); assert.equal(bought.value.result.demo, true);
}, { testSpeeds: true }));

test('wallet-only network reads signed-account USDG without enabling store or leaking server RPC', async () => withServer(async ({ call, signIn }) => {
  const cfg = await call('wallet/config'); assert.deepEqual(cfg.value, { enabled: true, projectId: PROJECT, chain: publicChain }); assert.equal(cfg.setCookie, null);
  assert.equal(JSON.stringify(cfg).includes('key-not-public'), false);
  const pay = await call('pay/config'); assert.equal(pay.value.mode, 'unconfigured'); assert.deepEqual(pay.value.wallet, publicChain);
  assert.equal((await call('pay/balance')).status, 401);
  await call('session'); assert.deepEqual((await call('pay/balance')).value, { wallet: null, balance: null });
  const account = await signIn(); assert.equal(account.ok, true);
  const read = await call('pay/balance'); assert.equal(read.value.balance, '0'); assert.equal(read.value.wallet, account.value.account.wallet);
}, { walletReader: { publicConfig: () => publicChain, async balance(wallet) { assert.match(wallet, /^0x[0-9a-f]{40}$/); return 0n; } }, walletProjectId: PROJECT }));

test('wallet reader outage stays unavailable instead of silently using demo USDG', async () => withServer(async ({ call, signIn }) => {
  await call('session'); await signIn(); const read = await call('pay/balance');
  assert.equal(read.status, 503); assert.equal(read.error.code, 'CHAIN_UNAVAILABLE'); assert.equal(read.error.retryable, true);
  assert.equal((await call('pay/config')).value.mode, 'unconfigured');
}, { walletReader: { publicConfig: () => publicChain, async balance() { throw Error('RPC down'); } } }));

test('on-chain mode keeps checkout enabled independently of the wallet balance', async () => withServer(async ({ call }) => {
  const cfg = await call('pay/config'); assert.equal(cfg.value.mode, 'onchain'); assert.equal(cfg.value.enabled, true); assert.equal(cfg.value.items['upgrade:bot'], '20000000');
}, { payments: { publicConfig: () => ({ ...publicChain, enabled: true, store: TOKEN, confirmations: 2, items: { 'upgrade:bot': '20000000' } }) } }));

test('an injected payment balance reader is reused instead of opening a different RPC connection', async () => {
  let reads = 0;
  const runtime = await startLabServer({ port: 0, origin: ORIGIN, poolTimer: false, walletProjectId: null,
    payments: { config: { ...chain, store: TOKEN }, publicConfig: () => ({ ...publicChain, enabled: true, store: TOKEN }),
      async balance() { reads++; return 1000000n; } } });
  try {
    const wallet = Wallet.createRandom(), port = runtime.server.address().port;
    let cookie = '';
    const call = async (route, body) => {
      const response = await fetch(`http://127.0.0.1:${port}/api/lab/${route}`, { method: body ? 'POST' : 'GET',
        headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { Origin: ORIGIN, 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return response.json();
    };
    await call('session'); const challenge = await call('wallet/challenge', { address: wallet.address, chainId: 1 });
    await call('wallet/verify', { message: challenge.value.message, signature: await wallet.signMessage(challenge.value.message) });
    assert.equal((await call('pay/balance')).value.balance, '1000000'); assert.equal(reads, 1);
  } finally { await runtime.close(); }
});

test('WalletConnect bridge refuses missing config and restores one provider without a second pairing', async () => {
  let initialised = 0, enabled = 0, disconnected = 0, options;
  const provider = { session: { topic: 'test-session' }, async enable() { enabled++; }, async disconnect() { disconnected++; } };
  const bridge = createWalletConnectBridge({ async init(input) { initialised++; options = input; return provider; } }, { location: { origin: 'https://game.example' } });
  await assert.rejects(() => bridge.connect({ enabled: false }), /UNCONFIGURED/); assert.equal(initialised, 0);
  const config = { enabled: true, projectId: PROJECT, chain: publicChain };
  assert.equal(await bridge.reconnect(config), provider); assert.equal(enabled, 0);
  assert.equal(await bridge.connect(config), provider); assert.equal(initialised, 1); assert.equal(enabled, 1);
  assert.deepEqual(options.optionalChains, [1]); assert.equal(options.metadata.url, 'https://game.example'); assert.equal(options.showQrModal, true);
  assert.equal(options.telemetryEnabled, false); assert.equal(options.rpcMap[1], publicChain.publicRpcUrl);
  await bridge.disconnect(); assert.equal(disconnected, 1);
});

test('Pioneer perks follow the signed owner and Island Lights follow the event windows', async () => {
  const first = Wallet.createRandom(), second = Wallet.createRandom();
  const early = Date.UTC(2026, 10, 6), open = early + 60000, end = open + 60000;
  let owner = first.address, at = early - 1, network = '0x1237';
  const abi = new Interface([
    'function supportsInterface(bytes4 interfaceId) view returns (bool)',
    'function balanceOf(address owner) view returns (uint256)',
  ]);
  const pioneerPass = createPioneerPass({
    env: {
      DL_PIONEER_COLLECTION: TOKEN,
      DL_PIONEER_LIGHTS_EARLY_AT: new Date(early).toISOString(),
      DL_PIONEER_LIGHTS_PUBLIC_AT: new Date(open).toISOString(),
      DL_PIONEER_LIGHTS_END_AT: new Date(end).toISOString(),
    },
    chain: { ...chain, chainId: 4663 },
    provider: {
      async send(method) { assert.equal(method, 'eth_chainId'); return network; },
      async call({ to, data }) {
        assert.equal(to, TOKEN);
        const { name, args } = abi.parseTransaction({ data });
        if (name === 'supportsInterface') assert.equal(args[0], '0x80ac58cd');
        return abi.encodeFunctionResult(name, [name === 'supportsInterface' ? true : Number(args[0] === owner)]);
      },
    },
  });
  await withServer(async ({ call, signIn }) => {
    assert.equal((await call('pioneer')).status, 401);
    await call('session');
    assert.deepEqual((await call('pioneer')).value, { holder: false, lights: false });
    assert.equal((await signIn(first)).ok, true);
    assert.deepEqual((await call('pioneer')).value, { holder: true, lights: false });
    at = early;
    assert.deepEqual((await call('pioneer')).value, { holder: true, lights: true });
    owner = second.address;
    assert.deepEqual((await call('pioneer')).value, { holder: false, lights: false });
    assert.equal((await call('logout', {})).ok, true);
    assert.equal((await signIn(second)).ok, true);
    assert.deepEqual((await call('pioneer')).value, { holder: true, lights: true });
    network = '0x1';
    assert.equal((await call('pioneer')).error.code, 'CHAIN_UNAVAILABLE');
    network = '0x1237';
    await call('logout', {});
    at = open;
    assert.deepEqual((await call('pioneer')).value, { holder: false, lights: true });
    at = end;
    assert.deepEqual((await call('pioneer')).value, { holder: false, lights: false });
  }, { now: () => at, pioneerPass });
});
