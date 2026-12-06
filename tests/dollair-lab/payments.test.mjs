/** End-to-end USDG payment: a local Hardhat chain, the real DollairStore and a
 * permit-signing player against the real lab HTTP server. Skips when the
 * contracts workspace is not installed (cd contracts && npm ci). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonRpcProvider, ContractFactory, Contract, Signature, Wallet, ZeroAddress, parseUnits, hexlify, randomBytes } from '../../server/node_modules/ethers/lib.esm/index.js';
import { startLabServer } from '../../server/dollair-lab/index.mjs';
import { createPayments, catalogueItems, itemBytes, STORE_ABI } from '../../server/dollair-lab/payments.mjs';
import { MARKET_QUOTE_TYPES, marketQuoteDomain } from '../../server/dollair-lab/market-chain.mjs';
import * as domain from '../../src/dollair-lab/domain.js';
import { STORE_MAX } from '../../src/dollair-lab/warehouse.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), contracts = path.join(root, 'contracts');
const cli = path.join(contracts, 'node_modules/hardhat/internal/cli/bootstrap.js');
const ORIGIN = 'http://127.0.0.1:18948', usdg = n => parseUnits(String(n), 6);
const artifact = name => JSON.parse(readFileSync(path.join(contracts, `artifacts/src/${name === 'MockUSDG' ? 'test/' : ''}${name}.sol/${name}.json`)));

async function chain(required = 'DollairStore') {
  if (!existsSync(path.join(contracts, `artifacts/src/${required}.sol`))) spawnSync(process.execPath, [cli, 'compile', '--quiet'], { cwd: contracts, stdio: 'ignore' });
  // a random port can be taken by another test run: try a few
  let node, port;
  for (let attempt = 0; attempt < 4 && !node; attempt++) {
    port = 20000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, [cli, 'node', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: contracts, stdio: ['ignore', 'pipe', 'pipe'] });
    node = await new Promise(resolve => {
      let out = ''; const timer = setTimeout(() => { child.kill(); resolve(null); }, 60000);
      child.stdout.on('data', chunk => { out += chunk; if (out.includes('Started HTTP')) { clearTimeout(timer); resolve(child); } });
      child.on('exit', () => { clearTimeout(timer); resolve(null); });
    });
  }
  if (!node) throw new Error('hardhat node did not start');
  const rpcUrl = `http://127.0.0.1:${port}`, provider = new JsonRpcProvider(rpcUrl, 31337, { staticNetwork: true, polling: true, pollingInterval: 50, cacheTimeout: -1 });
  return { node, rpcUrl, provider };
}

test('P2P discovers a final fill and delivers it once through a failed write, a full warehouse and restart', { skip: !existsSync(cli) && 'contracts workspace not installed' }, async () => {
  const { node, rpcUrl, provider } = await chain('DollairMarket');
  const dir = await mkdtemp(path.join(tmpdir(), 'dl-market-settlement-'));
  const second = new JsonRpcProvider(rpcUrl, 31337, { staticNetwork: true, cacheTimeout: -1 });
  let runtime, cappedAt = null, omitLogs = false;
  try {
    const [owner, seller, buyer] = await Promise.all([0, 1, 2].map(i => provider.getSigner(i)));
    const issuer = Wallet.createRandom();
    const deploy = async (name, args) => {
      const artifactData = artifact(name);
      const contract = await new ContractFactory(artifactData.abi, artifactData.bytecode, owner).deploy(...args);
      await contract.waitForDeployment();
      return contract;
    };
    const token = await deploy('MockUSDG', []), tokenAddress = await token.getAddress();
    const market = await deploy('DollairMarket', [tokenAddress, owner.address, issuer.address]), marketAddress = await market.getAddress();
    const startBlock = (await market.deploymentTransaction().wait()).blockNumber;
    const rpc = { getNetwork: () => second.getNetwork(), call: args => second.call(args), getTransactionReceipt: hash => second.getTransactionReceipt(hash),
      getBlock: tag => second.getBlock(tag === 'finalized' && cappedAt !== null ? cappedAt : tag),
      getLogs: args => omitLogs ? [] : second.getLogs(args) };
    const options = { dbPath: path.join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, payments: null, walletReader: null, poolTimer: false,
      marketSettlement: { chainId: 31337, market: marketAddress, token: tokenAddress, startBlock, providers: [provider, rpc], pollMs: false } };
    runtime = await startLabServer(options);
    async function client(wallet) {
      let cookie;
      const call = async (route, body) => {
        const response = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${route}`, {
          method: body === undefined ? 'GET' : 'POST', headers: { ...(body === undefined ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }),
            ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
        return response.json();
      };
      assert.equal((await call('session')).ok, true);
      const { value: { message } } = await call('wallet/challenge', { address: wallet.address, chainId: 31337 });
      const { value: { account } } = await call('wallet/verify', { message, signature: await wallet.signMessage(message) });
      return { call, id: account.id };
    }
    const a = await client(seller), b = await client(buyer);
    let ledger = runtime.store.paidMarket;
    const item = 'shield-6h', grantId = 'test-paid-issue:1', price = usdg(7).toString();
    const lot = id => ({ id, grantId, accountId: a.id, quantity: 2, amount: price });
    const id = hexlify(randomBytes(32)), cancelledId = hexlify(randomBytes(32));
    assert.equal(ledger.recordGrant({ grantId, accountId: a.id, item, quantity: 4 }), true);
    assert.throws(() => ledger.recordGrant({ grantId: 'test-paid-issue:2', accountId: a.id, item: 'drop-genesis', quantity: 1 }), /MARKET_INVALID_GRANT/);
    assert.equal(ledger.recordGrant({ grantId, accountId: a.id, item, quantity: 4 }), false);
    assert.throws(() => ledger.recordGrant({ grantId, accountId: a.id, item, quantity: 5 }), /MARKET_GRANT_CONFLICT/);
    assert.throws(() => ledger.reserve({ ...lot(id), accountId: b.id }), /MARKET_STOCK_UNAVAILABLE/);
    assert.equal(ledger.reserve(lot(id)), true);
    assert.equal(ledger.reserve(lot(id)), false);
    assert.equal(ledger.reserve(lot(cancelledId)), true);
    assert.throws(() => ledger.reserve(lot(hexlify(randomBytes(32)))), /MARKET_STOCK_UNAVAILABLE/);
    runtime.store.db.prepare(`UPDATE lab_states SET body=json_set(body,'$.store."shield-6h"',?) WHERE account_id=?`).run(STORE_MAX - 1, b.id);

    await (await market.connect(owner).cancel(id)).wait();
    await (await market.connect(seller).cancel(cancelledId)).wait();
    await (await token.mint(buyer.address, usdg(100))).wait();
    await (await token.connect(buyer).approve(marketAddress, price)).wait();
    const { timestamp } = await provider.getBlock('latest');
    const quoteRequest = { id, buyerId: b.id, issuedAt: timestamp, expiresAt: timestamp + 120, signerVersion: 1 };
    assert.throws(() => ledger.reserveQuote({ ...quoteRequest, buyerId: a.id }), /MARKET_LISTING_UNAVAILABLE/);
    const quote = ledger.reserveQuote(quoteRequest);
    assert.deepEqual(ledger.reserveQuote({ ...quoteRequest, issuedAt: timestamp + 1, expiresAt: timestamp + 200 }), quote);
    const signature = await issuer.signTypedData(marketQuoteDomain(31337, marketAddress), MARKET_QUOTE_TYPES, quote);
    const receipt = await (await market.connect(buyer).buy(quote, signature)).wait();
    cappedAt = receipt.blockNumber - 1;
    assert.equal(await runtime.marketScan(), true);
    assert.equal(ledger.cursor().nextBlock, receipt.blockNumber);
    assert.equal(runtime.store.db.prepare('SELECT available FROM lab_market_grants').get().available, 2);
    assert.equal(runtime.store.db.prepare('SELECT COUNT(*) n FROM lab_market_deliveries').get().n, 0);
    assert.equal(await runtime.marketScan(), false);

    cappedAt = null; omitLogs = true;
    await assert.rejects(runtime.marketScan(), /MARKET_RPC_DISAGREEMENT/);
    assert.equal(ledger.cursor().nextBlock, receipt.blockNumber);
    omitLogs = false;
    runtime.store.db.exec(`CREATE TEMP TRIGGER interrupted_delivery BEFORE INSERT ON lab_market_deliveries
      BEGIN SELECT RAISE(ABORT,'fixture write failure'); END`);
    await assert.rejects(runtime.marketScan(), /fixture write failure/);
    assert.equal(ledger.cursor().nextBlock, receipt.blockNumber);
    assert.equal(runtime.store.db.prepare('SELECT status FROM lab_market_listings WHERE id=?').get(id).status, 'open');
    assert.equal((await b.call('state')).value.state.store[item], STORE_MAX - 1);

    await runtime.close(); runtime = await startLabServer(options); ledger = runtime.store.paidMarket;
    const delivery = () => runtime.store.db.prepare('SELECT tx_hash,remaining FROM lab_market_deliveries').all().map(x => ({ ...x }));
    runtime.store.db.exec(`CREATE TEMP TRIGGER interrupted_warehouse BEFORE UPDATE OF revision ON lab_states
      WHEN OLD.account_id='${b.id}' BEGIN SELECT RAISE(ABORT,'fixture warehouse failure'); END`);
    assert.equal(await runtime.marketScan(), true);
    assert.equal(ledger.cursor().nextBlock, receipt.blockNumber + 1);
    assert.deepEqual(delivery(), [{ tx_hash: receipt.hash, remaining: 2 }]);
    runtime.store.db.exec('DROP TRIGGER interrupted_warehouse');
    assert.equal(await runtime.marketScan(), false);
    let buyerState = (await b.call('state')).value;
    assert.equal(buyerState.state.store[item], STORE_MAX);
    assert.deepEqual(delivery(), [{ tx_hash: receipt.hash, remaining: 1 }]);
    const used = await b.call('command', { accountId: b.id, epoch: buyerState.epoch, revision: buyerState.revision, id: 'free-market-space-01', type: 'store.use', payload: { item } });
    assert.equal(used.ok, true);
    buyerState = (await b.call('state')).value;
    assert.equal(buyerState.state.store[item], STORE_MAX);
    assert.deepEqual(delivery(), [{ tx_hash: receipt.hash, remaining: 0 }]);
    assert.equal(await token.balanceOf(seller.address), BigInt(price));
    assert.equal(await market.status(seller.address, id), 1n);
    assert.equal((await b.call('market')).error.code, 'NOT_FOUND');
  } finally {
    await runtime?.close(); second.destroy(); provider.destroy(); node.kill(); await rm(dir, { recursive: true, force: true });
  }
});

test('USDG payment: order → permit + buyWithPermit → confirmations → item granted once; a purchase 10 000 blocks old is found without a tx hash', { skip: !existsSync(cli) && 'contracts workspace not installed' }, async () => {
  const { node, rpcUrl, provider } = await chain(), dir = await mkdtemp(path.join(tmpdir(), 'dl-pay-'));
  let runtime;
  try {
    const [owner, treasury, player] = await Promise.all([0, 1, 2].map(i => provider.getSigner(i)));
    const deploy = async (name, args, signer) => { const a = artifact(name); const c = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args); await c.waitForDeployment(); return c; };
    const token = await deploy('MockUSDG', [], owner), tokenAddress = await token.getAddress();
    const shop = await deploy('DollairStore', [tokenAddress, await treasury.getAddress(), await owner.getAddress(), ZeroAddress, 0], owner), storeAddress = await shop.getAddress();
    const items = catalogueItems(domain.catalogue);
    await (await shop.setPrices(items.map(x => x.item), items.map(x => x.amount))).wait();
    await (await token.mint(await player.getAddress(), usdg(100))).wait();

    const config = { chainId: 31337, confirmations: 2, rpcUrl, publicRpcUrl: null, chainName: 'Hardhat', nativeSymbol: 'ETH', explorer: null, token: tokenAddress, store: storeAddress };
    runtime = await startLabServer({ dbPath: path.join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, payments: createPayments({ config, catalogue: domain.catalogue, provider }) });
    const client = { cookie: '' };
    const call = async (route, body) => {
      const response = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${route}`, { method: body === undefined ? 'GET' : 'POST',
        headers: { ...(body === undefined ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }), ...(client.cookie ? { Cookie: client.cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = response.headers.get('set-cookie'); if (set) client.cookie = set.split(';')[0];
      return response.json();
    };
    const order = body => call('pay/order', body), confirm = (orderId, txHash = null) => call('pay/confirm', { orderId, txHash });

    const cfg = await call('pay/config');
    assert.equal(cfg.value.enabled, true); assert.equal(cfg.value.items['upgrade:bot'], usdg(20).toString()); assert.equal(cfg.value.store, storeAddress);
    assert.equal(cfg.value.referralActive, 0, 'no referral key: no referral share');
    let session = await call('session');
    assert.equal((await order({ type: 'shop.upgrade', id: 'bot' })).error.code, 'WALLET_REQUIRED');
    const command = (type, payload = {}) => call('command', { accountId: session.value.account.id, epoch: session.value.epoch, id: 'cmd-' + hexlify(randomBytes(6)).slice(2), revision: session.value.revision, type, payload });
    assert.equal((await command('shop.upgrade', { id: 'bot' })).error.code, 'PAYMENT_REQUIRED');
    assert.equal((await command('demo.usdg')).error.code, 'PAYMENT_REQUIRED');

    // wallet sign-in links the guest account to the player's address
    const wallet = await player.getAddress(), { value: { message } } = await call('wallet/challenge', { address: wallet, chainId: 31337 });
    session = await call('wallet/verify', { message, signature: await player.signMessage(message) });
    assert.equal(session.value.account.wallet, wallet.toLowerCase());
    assert.equal((await call('pay/balance')).value.balance, usdg(100).toString());

    const opened = (await order({ type: 'shop.upgrade', id: 'bot' })).value.order;
    assert.equal((await order({ type: 'shop.upgrade', id: 'bot' })).value.order.id, opened.id, 'a retry reuses the open order');
    assert.equal(opened.item, itemBytes('shop.upgrade', 'bot')); assert.equal(opened.amount, usdg(20).toString());
    assert.equal((await confirm(opened.id)).value.result.status, 'pending');

    // a payment for another item under this order id is not accepted
    const asPlayer = new Contract(storeAddress, STORE_ABI, player), playerToken = token.connect(player);
    await (await playerToken.approve(storeAddress, usdg(100))).wait();
    const decoy = hexlify(randomBytes(32));
    await (await asPlayer.buy(itemBytes('shop.skin', 'light'), decoy, usdg(100))).wait();
    assert.equal((await confirm(decoy)).error.code, 'ORDER_NOT_FOUND');
    await (await playerToken.approve(storeAddress, 0n)).wait();

    // the real flow: one permit signature and one transaction
    const deadline = BigInt((await provider.getBlock('latest')).timestamp + 3600), amount = BigInt(opened.amount);
    const domainData = { name: await token.name(), version: '1', chainId: 31337n, verifyingContract: tokenAddress };
    const types = { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] };
    const sig = Signature.from(await player.signTypedData(domainData, types, { owner: wallet, spender: storeAddress, value: amount, nonce: await token.nonces(wallet), deadline }));
    const tx = await asPlayer.buyWithPermit(opened.item, opened.id, amount, deadline, sig.v, sig.r, sig.s); await tx.wait();
    const early = await confirm(opened.id, tx.hash);
    assert.equal(early.value.result.status, 'confirming'); assert.equal(early.value.result.confirmations, 1);
    // A separate valid session must neither discover the owner's order nor replace its transaction hash.
    const endpoint = `http://127.0.0.1:${runtime.server.address().port}/api/lab/`;
    const intruderSession = await fetch(endpoint + 'session');
    const intruderCookie = intruderSession.headers.get('set-cookie').split(';')[0];
    const intrusion = await fetch(endpoint + 'pay/confirm', { method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: intruderCookie },
      body: JSON.stringify({ orderId: opened.id, txHash: hexlify(randomBytes(32)) }) });
    assert.equal(intrusion.status, 404);
    assert.equal((await intrusion.json()).error.code, 'ORDER_NOT_FOUND');
    assert.equal(runtime.store.paymentRow(opened.id).tx_hash, tx.hash.toLowerCase());
    const intruderOrders = await (await fetch(endpoint + 'pay/orders', { headers: { Cookie: intruderCookie } })).json();
    assert.deepEqual(intruderOrders.value, { orders: [], history: [] });
    await provider.send('evm_mine', []);
    const confirmations = await Promise.all(Array.from({ length: 8 }, () => confirm(opened.id, null)));
    assert.ok(confirmations.every(result => result.ok && result.value.result.status === 'granted'));
    assert.equal(runtime.store.identityDB.prepare("SELECT count(*) AS n FROM audit WHERE account_id=? AND event='lab.pay.granted'").get(session.value.account.id).n, 1);
    assert.equal(runtime.store.identityDB.prepare('SELECT count(*) AS n FROM board_feed WHERE order_id=?').get(opened.id).n, 1, 'concurrent confirmations publish one purchase');
    const granted = confirmations[0];
    assert.equal(granted.ok, true, JSON.stringify(granted.error)); assert.equal(granted.value.result.status, 'granted');
    assert.equal(granted.value.result.order.txHash, tx.hash.toLowerCase()); assert.equal(granted.value.result.order.buyer, wallet);
    assert.equal(granted.value.state.bot.on, true); assert.equal(domain.onShift(granted.value.state), true);
    assert.equal(granted.value.state.bot.care.until,granted.value.state.lastAt+7*domain.BOT_SERVICE.dayMs);
    assert.deepEqual(granted.value.state.orders, [opened.id]);
    assert.equal(await token.balanceOf(await treasury.getAddress()), usdg('21.49'), 'decoy skin 1.49 + robot 20'); assert.equal(await token.balanceOf(storeAddress), 0n);

    const again = await confirm(opened.id, tx.hash);
    assert.equal(again.value.result.status, 'granted'); assert.equal(again.value.revision, granted.value.revision, 'confirming twice changes nothing');
    assert.equal((await order({ type: 'shop.upgrade', id: 'bot' })).error.code, 'ALREADY_OWNED');
    assert.deepEqual((await call('pay/orders')).value.orders, []);
    const history = (await call('pay/orders')).value.history;
    assert.equal(history.length, 1); assert.equal(history[0].status, 'granted'); assert.equal(history[0].itemId, 'bot'); assert.equal(history[0].txHash, tx.hash.toLowerCase());

    // a tab closed before the tx hash reached the server: the purchase is found 10 000 blocks later
    // (≈17 min on Robinhood Chain at ~0.1 s per block) by searching from the order's first block
    const skin = (await order({ type: 'shop.skin', id: 'light' })).value.order;
    await (await playerToken.approve(storeAddress, BigInt(skin.amount))).wait();
    const skinTx = await asPlayer.buy(skin.item, skin.id, BigInt(skin.amount)); await skinTx.wait();
    await provider.send('hardhat_mine', ['0x2710']);
    const late = await confirm(skin.id, null);
    assert.equal(late.ok, true, JSON.stringify(late.error)); assert.equal(late.value.result.status, 'granted');
    assert.equal(late.value.result.order.txHash, skinTx.hash.toLowerCase());
    assert.deepEqual((await call('pay/orders')).value.history.map(o => o.itemId), ['light', 'bot'], 'purchase history, newest first');

    // M10: both service durations use the real order/contract/confirmation path, with one delivery per order.
    let careUntil=granted.value.state.bot.care.until;
    for(const [id,days,price] of [['bot-care-7d',7,'2.99'],['bot-care-21d',21,'9.99']]){
      const renewal=(await order({type:'shop.upgrade',id})).value.order;assert.equal(renewal.amount,usdg(price).toString());
      await(await playerToken.approve(storeAddress,usdg(price))).wait();
      const paid=await asPlayer.buy(renewal.item,renewal.id,usdg(price));await paid.wait();await provider.send('evm_mine',[]);
      const delivered=await confirm(renewal.id,paid.hash);assert.equal(delivered.value.result.status,'granted');careUntil+=days*domain.BOT_SERVICE.dayMs;assert.equal(delivered.value.state.bot.care.until,careUntil);
      const replay=await confirm(renewal.id,paid.hash);assert.equal(replay.value.state.bot.care.until,careUntil);
    }

    // A month is one SKU, one payment transaction, thirty stored shields and one activation command.
    await(await token.mint(wallet,usdg(200))).wait();
    const monthly=(await order({type:'shop.upgrade',id:'shield-24h-x30'})).value.order;
    assert.equal(monthly.amount,usdg('149.70').toString());assert.equal(monthly.item,itemBytes('shop.upgrade','shield-24h-x30'));
    await assert.rejects(()=>asPlayer.buy(monthly.item,monthly.id,usdg('4.99')));
    const monthDeadline=BigInt((await provider.getBlock('latest')).timestamp+3600),monthAmount=BigInt(monthly.amount);
    const monthSig=Signature.from(await player.signTypedData(domainData,types,{owner:wallet,spender:storeAddress,value:monthAmount,nonce:await token.nonces(wallet),deadline:monthDeadline}));
    const monthTx=await asPlayer.buyWithPermit(monthly.item,monthly.id,monthAmount,monthDeadline,monthSig.v,monthSig.r,monthSig.s);await monthTx.wait();await provider.send('evm_mine',[]);
    const monthGranted=await confirm(monthly.id,monthTx.hash);assert.equal(monthGranted.value.result.status,'granted');assert.equal(monthGranted.value.state.store['shield-24h'],30);assert.equal(monthGranted.value.state.consumables.shieldUntil,0);
    session=monthGranted;const activated=await command('store.use',{item:'shield-24h',count:30});assert.equal(activated.ok,true,JSON.stringify(activated.error));
    const protectedUntil=activated.value.state.lastAt+30*86400000;assert.equal(activated.value.state.consumables.shieldUntil,protectedUntil);assert.equal(activated.value.state.store['shield-24h'],undefined);
    const monthReplay=await confirm(monthly.id,monthTx.hash);assert.equal(monthReplay.value.state.store['shield-24h'],undefined);assert.equal(monthReplay.value.state.consumables.shieldUntil,protectedUntil);
    await(await shop.setPrices([monthly.item],[0n])).wait();assert.equal((await order({type:'shop.upgrade',id:'shield-24h-x30'})).error.code,'NOT_FOR_SALE');

    // the owner's own price in the contract is the one the shop sells at; 0 takes the item off sale
    await (await shop.setPrices([itemBytes('shop.pack', 'garage')], [usdg(1)])).wait();
    assert.equal((await order({ type: 'shop.pack', id: 'garage' })).value.order.amount, usdg(1).toString());
    assert.equal((await call('pay/config')).value.items['pack:garage'], usdg(1).toString());
    await (await shop.setPrices([itemBytes('shop.pack', 'garage')], [0n])).wait();
    assert.equal((await order({ type: 'shop.pack', id: 'garage' })).error.code, 'NOT_FOR_SALE');
  } finally {
    if (runtime) await runtime.close();
    node.kill(); await rm(dir, { recursive: true, force: true });
  }
});

test('referral share: an invited friend’s order carries the signed referrer and the store pays it 10% once both sides qualify', { skip: !existsSync(cli) && 'contracts workspace not installed' }, async () => {
  const { node, rpcUrl, provider } = await chain(), dir = await mkdtemp(path.join(tmpdir(), 'dl-ref-'));
  let runtime;
  try {
    const [owner, treasury, friendSigner, bossSigner] = await Promise.all([0, 1, 2, 3].map(i => provider.getSigner(i)));
    const deploy = async (name, args, signer) => { const a = artifact(name); const c = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args); await c.waitForDeployment(); return c; };
    const key = Wallet.createRandom(), token = await deploy('MockUSDG', [], owner), tokenAddress = await token.getAddress();
    const shop = await deploy('DollairStore', [tokenAddress, await treasury.getAddress(), await owner.getAddress(), key.address, 1000], owner), storeAddress = await shop.getAddress();
    const items = catalogueItems(domain.catalogue);
    await (await shop.setPrices(items.map(x => x.item), items.map(x => x.amount))).wait();
    for (const s of [friendSigner, bossSigner]) await (await token.mint(await s.getAddress(), usdg(100))).wait();
    const config = { chainId: 31337, confirmations: 1, rpcUrl, publicRpcUrl: null, chainName: 'Hardhat', nativeSymbol: 'ETH', explorer: null, token: tokenAddress, store: storeAddress, referralKey: key.privateKey };
    runtime = await startLabServer({ dbPath: path.join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, payments: createPayments({ config, catalogue: domain.catalogue, provider }) });
    const db = runtime.store.db;
    const player = async signer => {
      const c = { cookie: '' };
      c.call = async (route, body) => {
        const response = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${route}`, { method: body === undefined ? 'GET' : 'POST',
          headers: { ...(body === undefined ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }), ...(c.cookie ? { Cookie: c.cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
        const set = response.headers.get('set-cookie'); if (set) c.cookie = set.split(';')[0];
        return response.json();
      };
      c.id = (await c.call('session')).value.account.id;
      c.signIn = async () => { const { value: { message } } = await c.call('wallet/challenge', { address: await signer.getAddress(), chainId: 31337 }); assert.equal((await c.call('wallet/verify', { message, signature: await signer.signMessage(message) })).ok, true); };
      c.store = new Contract(storeAddress, STORE_ABI, signer);
      // pays an order the way the game client does: buyReferred when the server signed a referrer, plain buy otherwise
      c.pay = async (type, id) => {
        const o = (await c.call('pay/order', { type, id })).value.order;
        await (await token.connect(signer).approve(storeAddress, BigInt(o.amount))).wait();
        const tx = o.referral ? await c.store.buyReferred(o.item, o.id, BigInt(o.amount), [o.referral.referrer, o.referral.signature]) : await c.store.buy(o.item, o.id, BigInt(o.amount));
        await tx.wait(); const r = await c.call('pay/confirm', { orderId: o.id, txHash: tx.hash }); assert.equal(r.value.result.status, 'granted', JSON.stringify(r)); return o;
      };
      return c;
    };
    assert.equal((await (await player(friendSigner)).call('pay/config')).value.referralActive, 1000);

    const boss = await player(bossSigner); await boss.signIn();
    const code = (await boss.call('state')).value.pool.referral.code;
    const friend = await player(friendSigner); assert.equal((await friend.call('referral/bind', { code })).ok, true); await friend.signIn();
    const refOf = async (type, id) => (await friend.call('pay/order', { type, id })).value.order.referral ?? null;
    assert.equal(await refOf('shop.skin', 'case'), null, 'friend has not finished the referral goals');
    db.prepare("UPDATE lab_states SET body=json_set(body,'$.q',3) WHERE account_id=?").run(friend.id);
    assert.equal(await refOf('shop.skin', 'polar'), null, 'the referrer has not bought anything itself');
    await boss.pay('shop.skin', 'light');
    const bossWallet = (await bossSigner.getAddress()).toLowerCase(), before = await token.balanceOf(bossWallet);
    const paid = await friend.pay('shop.upgrade', 'bot');
    assert.equal(paid.referral.referrer, bossWallet);
    assert.equal(await token.balanceOf(bossWallet) - before, usdg(2), '10% of the 20 USDG robot straight to the referrer');
    const usdgStats = (await boss.call('state')).value.pool.referral.usdg;
    assert.deepEqual(usdgStats, { earned: usdg(2).toString(), purchases: 1, bought: true });
    assert.deepEqual((await friend.call('state')).value.pool.referral.usdg, { earned: '0', purchases: 0, bought: true });
    // the order opened before the referrer qualified keeps no referrer: a plain purchase pays the treasury in full
    await friend.pay('shop.skin', 'case');
    assert.equal((await boss.call('state')).value.pool.referral.usdg.purchases, 1);
    // a forged signature or another referrer is refused by the contract itself
    const o = (await friend.call('pay/order', { type: 'shop.pack', id: 'garage' })).value.order;
    assert.equal(o.referral.referrer, bossWallet);
    await (await token.connect(friendSigner).approve(storeAddress, BigInt(o.amount))).wait();
    await assert.rejects(friend.store.buyReferred.staticCall(o.item, o.id, BigInt(o.amount), [await owner.getAddress(), o.referral.signature]));
    await assert.rejects(friend.store.buyReferred.staticCall(o.item, o.id, BigInt(o.amount), [o.referral.referrer, await key.signMessage('x')]));
  } finally {
    if (runtime) await runtime.close();
    node.kill(); await rm(dir, { recursive: true, force: true });
  }
});

test('ETH payment (25.10.2026): the USDG price at the market rate, sent to the treasury with the order id as calldata', { skip: !existsSync(cli) && 'contracts workspace not installed' }, async () => {
  const { node, rpcUrl, provider } = await chain(), dir = await mkdtemp(path.join(tmpdir(), 'dl-pay-eth-'));
  let runtime;
  try {
    const [owner, treasury, player] = await Promise.all([0, 1, 2].map(i => provider.getSigner(i)));
    const deploy = async (name, args, signer) => { const a = artifact(name); const c = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args); await c.waitForDeployment(); return c; };
    const token = await deploy('MockUSDG', [], owner), tokenAddress = await token.getAddress(), treasuryAddress = await treasury.getAddress();
    const shop = await deploy('DollairStore', [tokenAddress, treasuryAddress, await owner.getAddress(), ZeroAddress, 0], owner), storeAddress = await shop.getAddress();
    const items = catalogueItems(domain.catalogue);
    await (await shop.setPrices(items.map(x => x.item), items.map(x => x.amount))).wait();
    const config = { chainId: 31337, confirmations: 2, rpcUrl, publicRpcUrl: null, chainName: 'Hardhat', nativeSymbol: 'ETH', explorer: null, token: tokenAddress, store: storeAddress };
    runtime = await startLabServer({ dbPath: path.join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, payments: createPayments({ config, catalogue: domain.catalogue, provider, ethUsd: async () => 2500 }) });
    const client = { cookie: '' };
    const call = async (route, body) => {
      const response = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${route}`, { method: body === undefined ? 'GET' : 'POST',
        headers: { ...(body === undefined ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }), ...(client.cookie ? { Cookie: client.cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = response.headers.get('set-cookie'); if (set) client.cookie = set.split(';')[0];
      return response.json();
    };
    const cfg = (await call('pay/config')).value;
    assert.deepEqual(cfg.currencies, ['USDG', 'ETH']); assert.equal(cfg.ethUsd, 2500);
    await call('session');
    const wallet = await player.getAddress(), { value: { message } } = await call('wallet/challenge', { address: wallet, chainId: 31337 });
    await call('wallet/verify', { message, signature: await player.signMessage(message) });
    assert.equal((await call('pay/order', { type: 'shop.upgrade', id: 'bot', currency: 'BTC' })).error.code, 'REQUEST_INVALID');

    const usdgOrder = (await call('pay/order', { type: 'shop.upgrade', id: 'bot' })).value.order;
    const o = (await call('pay/order', { type: 'shop.upgrade', id: 'bot', currency: 'ETH' })).value.order;
    assert.notEqual(o.id, usdgOrder.id, 'an open USDG order is not reused for ETH');
    assert.equal(o.currency, 'ETH'); assert.equal(o.payTo, treasuryAddress); assert.equal(o.amount, usdg(20).toString());
    assert.equal(o.wei, (8n * 10n ** 15n).toString(), '20 USD at 2500 USD/ETH = 0.008 ETH');
    assert.equal((await call('pay/order', { type: 'shop.upgrade', id: 'bot', currency: 'ETH' })).value.order.id, o.id, 'a retry reuses the ETH order');
    assert.equal((await call('pay/confirm', { orderId: o.id, txHash: null })).value.result.status, 'pending', 'no hash, no ETH search');

    // too little, or another order's id: refused, the hash is released for a real payment
    const short = await player.sendTransaction({ to: treasuryAddress, value: BigInt(o.wei) - 1n, data: o.id }); await short.wait(); await provider.send('evm_mine', []);
    assert.equal((await call('pay/confirm', { orderId: o.id, txHash: short.hash })).value.result.status, 'failed');
    const wrong = await player.sendTransaction({ to: treasuryAddress, value: BigInt(o.wei), data: usdgOrder.id }); await wrong.wait(); await provider.send('evm_mine', []);
    assert.equal((await call('pay/confirm', { orderId: o.id, txHash: wrong.hash })).value.result.status, 'failed');

    const before = await provider.getBalance(treasuryAddress);
    const tx = await player.sendTransaction({ to: o.payTo, value: BigInt(o.wei), data: o.id }); await tx.wait();
    assert.equal((await call('pay/confirm', { orderId: o.id, txHash: tx.hash })).value.result.status, 'confirming');
    await provider.send('evm_mine', []);
    const granted = await call('pay/confirm', { orderId: o.id, txHash: null });
    assert.equal(granted.ok, true, JSON.stringify(granted.error)); assert.equal(granted.value.result.status, 'granted');
    assert.equal(granted.value.state.bot.on, true); assert.equal(granted.value.result.order.paidWei, o.wei);
    assert.equal(await provider.getBalance(treasuryAddress) - before, BigInt(o.wei));
    assert.equal((await call('pay/orders')).value.history[0].currency, 'ETH');
  } finally {
    if (runtime) await runtime.close();
    node.kill(); await rm(dir, { recursive: true, force: true });
  }
});
