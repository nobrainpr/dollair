import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKET_ABI, MARKET_QUOTE_TYPES, marketAssetHash, marketQuoteDomain, verifyMarketFill } from '../../server/dollair-lab/market-chain.mjs';

const word = (digit, size = 32) => `0x${digit.repeat(size * 2)}`;
const chainId = 4663;
const config = { chainId, market: word('1', 20), token: word('2', 20) };
const quote = { listingId: word('a'), assetHash: marketAssetHash('shield-6h', 2), seller: word('3', 20), buyer: word('4', 20),
  amount: '7140000', issuedAt: 100, expiresAt: 200, signerVersion: 1 };
const txHash = word('b'), blockHash = word('c');
const block = { number: 30, hash: blockHash, timestamp: 101 };
const encoded = MARKET_ABI.encodeEventLog('Filled', [quote.listingId, quote.seller, quote.buyer, quote.assetHash, quote.amount]);
const log = { address: config.market, blockNumber: block.number, blockHash, transactionHash: txHash, index: 4, ...encoded };
const receipt = { hash: txHash, blockNumber: block.number, blockHash, status: 1, logs: [log] };
const finalized = { number: 31, hash: word('d'), timestamp: 102 };

function provider({ proof = receipt, head = finalized, canonical = block, network = chainId, token = config.token } = {}) {
  return {
    getNetwork: async () => ({ chainId: BigInt(network) }),
    getTransactionReceipt: async hash => { assert.equal(hash, txHash); return proof; },
    getBlock: async tag => tag === 'finalized' ? head : canonical,
    call: async ({ to, data, blockTag }) => {
      assert.deepEqual([to, data, blockTag], [config.market, MARKET_ABI.encodeFunctionData('token'), 'finalized']);
      return MARKET_ABI.encodeFunctionResult('token', [token]);
    },
  };
}

test('quote domain and warehouse hash bind exact lot terms', () => {
  assert.deepEqual(marketQuoteDomain(chainId, config.market), { name: 'DollairMarket', version: '1', chainId, verifyingContract: config.market });
  assert.equal(MARKET_QUOTE_TYPES.Quote.map(field => `${field.type} ${field.name}`).join(','),
    'bytes32 listingId,bytes32 assetHash,address seller,address buyer,uint256 amount,uint64 issuedAt,uint64 expiresAt,uint64 signerVersion');
  assert.notEqual(quote.assetHash, marketAssetHash('shield-6h', 1));
  assert.notEqual(quote.assetHash, marketAssetHash('train-6h', 2));
  assert.throws(() => marketAssetHash('shield-6h', 0), /Invalid market asset/);
});

test('finalized proof must match the exact persisted quote, contract, token and successful transaction', async () => {
  const verify = (rpc = provider(), expected = quote, hash = txHash) => verifyMarketFill(rpc, config, expected, hash);
  assert.deepEqual(await verify(), { status: 'filled', txHash, blockNumber: block.number, blockHash, logIndex: 4 });
  for (const changed of [{ listingId: word('9') }, { assetHash: word('9') }, { seller: word('9', 20) }, { buyer: word('9', 20) },
    { amount: '7139999' }, { expiresAt: block.timestamp }]) {
    assert.deepEqual(await verify(provider(), { ...quote, ...changed }), { status: 'mismatch' });
  }
  for (const rpc of [provider({ network: 1 }), provider({ token: word('9', 20) }), provider({ proof: { ...receipt, status: 0 } }),
    provider({ proof: { ...receipt, logs: [{ ...log, address: word('9', 20) }] } }),
    provider({ proof: { ...receipt, logs: [log, { ...log, index: 5 }] } }),
    provider({ proof: { ...receipt, logs: [{ ...log, removed: true }] } })]) {
    assert.deepEqual(await verify(rpc), { status: 'mismatch' });
  }
});

test('a provisional or reorganized receipt cannot authorize delivery', async () => {
  for (const rpc of [provider({ proof: null }), provider({ head: { ...finalized, number: block.number - 1 } }),
    provider({ canonical: { ...block, hash: word('9') } }), provider({ head: { ...finalized, number: block.number } })]) {
    assert.deepEqual(await verifyMarketFill(rpc, config, quote, txHash), { status: 'pending' });
  }
  await assert.rejects(verifyMarketFill(provider({ head: null }), config, quote, txHash), /MARKET_FINALITY_UNAVAILABLE/);
});
