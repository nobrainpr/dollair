/** Finding a purchase without a tx hash: chunked eth_getLogs from the order's first block.
 * Robinhood Chain makes ~10 blocks a second, so 9000 blocks are only ~15 minutes of a 2 h order. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Interface, getAddress } from '../../server/node_modules/ethers/lib.esm/index.js';
import { createPayments, itemBytes, STORE_ABI, TOKEN_ABI, PURCHASED_TOPIC, REFERRAL_TOPIC, LOG_CHUNK, ORDER_SCAN_BLOCKS } from '../../server/dollair-lab/payments.mjs';
import * as domain from '../../src/dollair-lab/domain.js';

const TOKEN = getAddress('0x5fc5360d0400a0fd4f2af552add042d716f1d168'), STORE = getAddress('0x2222222222222222222222222222222222222222');
const BUYER = getAddress('0x3333333333333333333333333333333333333333');
const config = { chainId: 4663, confirmations: 10, rpcUrl: 'https://rpc.example/', publicRpcUrl: null, chainName: 'Robinhood Chain', nativeSymbol: 'ETH', explorer: null, token: TOKEN, store: STORE };
const storeAbi = new Interface(STORE_ABI), tokenAbi = new Interface(TOKEN_ABI);
const FROM = 90_000_000, item = itemBytes('shop.upgrade', 'bot'), amount = 20_000_000n;
const order = { order_id: '0x' + 'ab'.repeat(32), item, amount: amount.toString(), from_block: FROM, tx_hash: null };

/** A chain that answers the store checks and serves Purchased logs by block range, recording every getLogs range. */
function fakeChain({ head, logs, rpcChainId = config.chainId, tokenDecimals = 6n, storeToken = TOKEN }) {
  const ranges = [];
  const provider = {
    async send(method) { assert.equal(method, 'eth_chainId'); return '0x' + rpcChainId.toString(16); },
    async call({ to, data }) {
      if (to === TOKEN) return tokenAbi.encodeFunctionResult('decimals', [tokenDecimals]);
      assert.equal(storeAbi.parseTransaction({ data }).name, 'token'); return storeAbi.encodeFunctionResult('token', [storeToken]);
    },
    async getBlockNumber() { return head; },
    async getTransactionReceipt() { return null; },
    async getLogs({ address, topics, fromBlock, toBlock }) {
      assert.equal(address, STORE); assert.deepEqual(topics, [[PURCHASED_TOPIC, REFERRAL_TOPIC], order.order_id]); assert.ok(fromBlock <= toBlock);
      ranges.push([fromBlock, toBlock]);
      return logs.filter(log => log.blockNumber >= fromBlock && log.blockNumber <= toBlock && log.topics[1] === topics[1]);
    },
  };
  return { ranges, payments: createPayments({ config, catalogue: domain.catalogue, provider }) };
}
const purchase = (blockNumber, { forItem = item, paid = amount } = {}) => ({ address: STORE, blockNumber, transactionHash: '0x' + blockNumber.toString(16).padStart(64, '0'),
  ...storeAbi.encodeEventLog('Purchased', [order.order_id, BUYER, forItem, paid]) });
const spans = ranges => ranges.map(([from, to]) => to - from + 1);

test('a purchase 20 000 blocks after the order (≈33 min on Robinhood Chain) is found without a tx hash', async () => {
  const paidAt = FROM + 20_000, { ranges, payments } = fakeChain({ head: FROM + 72_000, logs: [purchase(paidAt)] });
  const proof = await payments.find(order);
  assert.equal(proof.status, 'paid'); assert.equal(proof.block, paidAt); assert.equal(proof.buyer, BUYER); assert.equal(proof.amount, amount.toString());
  assert.deepEqual(ranges, [[FROM, FROM + 8999], [FROM + 9000, FROM + 17_999], [FROM + 18_000, FROM + 26_999]], 'oldest chunk first, stops once found');
  assert.ok(spans(ranges).every(span => span <= LOG_CHUNK));
});

test('the search spans the whole order lifetime in ≤9000-block requests and no further', async () => {
  const lastBlock = FROM + ORDER_SCAN_BLOCKS - 1;
  assert.ok(ORDER_SCAN_BLOCKS >= 72_000, '2 h at 0.1 s per block');
  let chain = fakeChain({ head: FROM + 500_000, logs: [purchase(lastBlock + 1)] });
  assert.equal((await chain.payments.find(order)).status, 'pending', 'a purchase after the scanned span is left to the tx hash');
  assert.equal(chain.ranges.length, ORDER_SCAN_BLOCKS / LOG_CHUNK); assert.ok(spans(chain.ranges).every(span => span === LOG_CHUNK));
  chain.ranges.forEach(([from], i) => assert.equal(from, FROM + i * LOG_CHUNK, 'contiguous chunks'));
  assert.equal(chain.ranges.at(-1)[1], lastBlock);
  chain = fakeChain({ head: FROM + 500_000, logs: [purchase(lastBlock)] });
  assert.equal((await chain.payments.find(order)).status, 'paid', 'the last scanned block still counts');
});

test('a fresh order costs one request; a foreign or underpaid log does not stop the search', async () => {
  let chain = fakeChain({ head: FROM + 50, logs: [] });
  assert.deepEqual(await chain.payments.find(order), { status: 'pending' }); assert.deepEqual(chain.ranges, [[FROM, FROM + 50]]);
  const real = FROM + 30_000;
  chain = fakeChain({ head: FROM + 40_000, logs: [purchase(FROM + 10, { forItem: itemBytes('shop.skin', 'light') }), purchase(FROM + 9500, { paid: amount - 1n }), purchase(real)] });
  const proof = await chain.payments.find(order);
  assert.equal(proof.status, 'paid'); assert.equal(proof.block, real); assert.equal(chain.ranges.length, 4);
});

test('a found purchase still waits for its confirmations', async () => {
  const paidAt = FROM + 20_000, { payments } = fakeChain({ head: paidAt + 3, logs: [purchase(paidAt)] });
  const proof = await payments.find(order);
  assert.equal(proof.status, 'confirming'); assert.equal(proof.confirmations, 4); assert.equal(proof.txHash, purchase(paidAt).transactionHash);
});

for (const scenario of [
  { name: 'a different chain', settings: { rpcChainId: 1 }, error: /RPC chain mismatch/ },
  { name: 'a token with different decimals', settings: { tokenDecimals: 18n }, error: /must have 6 decimals/ },
  { name: 'a store using another token', settings: { storeToken: BUYER }, error: /Store USDG token mismatch/ },
]) test(`payment proof search refuses ${scenario.name} before inspecting purchase logs`, async () => {
  const chain = fakeChain({ head: FROM + 100, logs: [purchase(FROM + 1)], ...scenario.settings });
  await assert.rejects(() => chain.payments.find(order), scenario.error);
  assert.deepEqual(chain.ranges, [], 'a plausible Purchased event cannot override a configuration mismatch');
});
