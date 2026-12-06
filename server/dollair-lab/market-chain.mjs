import { AbiCoder, Interface, keccak256, toUtf8Bytes } from 'ethers';
import { STORE_MAX } from '../../src/dollair-lab/warehouse.js';

const QUOTE_FIELDS = [
  ['listingId', 'bytes32'], ['assetHash', 'bytes32'], ['seller', 'address'], ['buyer', 'address'],
  ['amount', 'uint256'], ['issuedAt', 'uint64'], ['expiresAt', 'uint64'], ['signerVersion', 'uint64'],
];
export const MARKET_QUOTE_TYPES = Object.freeze({ Quote: Object.freeze(QUOTE_FIELDS.map(([name, type]) => Object.freeze({ name, type }))) });
export const marketQuoteDomain = (chainId, market) => ({ name: 'DollairMarket', version: '1', chainId, verifyingContract: market });
const WAREHOUSE_V1 = keccak256(toUtf8Bytes('DOLLAIR warehouse lot v1'));
const coder = AbiCoder.defaultAbiCoder();
export function marketAssetHash(item, quantity) {
  if (typeof item !== 'string' || !/^[a-z0-9-]{1,64}$/.test(item) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > STORE_MAX) {
    throw new TypeError('Invalid market asset');
  }
  return keccak256(coder.encode(['bytes32', 'string', 'uint32'], [WAREHOUSE_V1, item, quantity]));
}

export const MARKET_ABI = new Interface([
  'function token() view returns (address)',
  'event Cancelled(bytes32 indexed listingId, address indexed seller)',
  'event Filled(bytes32 indexed listingId, address indexed seller, address indexed buyer, bytes32 assetHash, uint256 amount)',
]);
const hex = (value, bytes) => typeof value === 'string' && value.length === 2 + bytes * 2 && /^0x[0-9a-f]+$/i.test(value);
const same = (left, right) => typeof left === 'string' && typeof right === 'string' && left.toLowerCase() === right.toLowerCase();
const blockNumber = n => Number.isSafeInteger(n) && n >= 0;
const marketError = code => Object.assign(new Error(code), { code });

/** Read-only proof check for a persisted quote. The caller owns discovery, durable delivery and chain trust. */
export async function verifyMarketFill(provider, { chainId, market, token }, quote, txHash) {
  if (!hex(txHash, 32) || !hex(market, 20) || !hex(token, 20)) return { status: 'mismatch' };
  const [network, receipt, finalized, tokenResult] = await Promise.all([
    provider.getNetwork(), provider.getTransactionReceipt(txHash), provider.getBlock('finalized'),
    provider.call({ to: market, data: MARKET_ABI.encodeFunctionData('token'), blockTag: 'finalized' }),
  ]);
  if (network.chainId !== BigInt(chainId) || !same(MARKET_ABI.decodeFunctionResult('token', tokenResult)[0], token)) return { status: 'mismatch' };
  if (!finalized || !blockNumber(finalized.number) || !hex(finalized.hash, 32)) throw marketError('MARKET_FINALITY_UNAVAILABLE');
  if (!receipt) return { status: 'pending' };
  if (!same(receipt.hash, txHash) || !blockNumber(receipt.blockNumber) || !hex(receipt.blockHash, 32)) return { status: 'mismatch' };
  if (receipt.blockNumber > finalized.number) return { status: 'pending' };
  if (receipt.status !== 1) return { status: 'mismatch' };
  const block = await provider.getBlock(receipt.blockNumber);
  if (!block || block.number !== receipt.blockNumber || !same(block.hash, receipt.blockHash) ||
      (block.number === finalized.number && !same(block.hash, finalized.hash))) return { status: 'pending' };
  if (!Number.isSafeInteger(block.timestamp) || BigInt(block.timestamp) < BigInt(quote.issuedAt) || BigInt(block.timestamp) >= BigInt(quote.expiresAt)) {
    return { status: 'mismatch' };
  }
  const topic = MARKET_ABI.getEvent('Filled').topicHash;
  const fills = receipt.logs.filter(log => same(log.address, market) && same(log.topics[0], topic) &&
    same(log.topics[1], quote.listingId));
  if (fills.length !== 1) return { status: 'mismatch' };
  const log = fills[0];
  if (log.removed || log.blockNumber !== receipt.blockNumber || !same(log.transactionHash, txHash) ||
      !same(log.blockHash, block.hash) || !blockNumber(log.index)) return { status: 'mismatch' };
  const { seller, buyer, assetHash, amount } = MARKET_ABI.parseLog(log).args;
  if (!same(seller, quote.seller) || !same(buyer, quote.buyer) || !same(assetHash, quote.assetHash) || amount !== BigInt(quote.amount)) return { status: 'mismatch' };
  return { status: 'filled', txHash: receipt.hash, blockNumber: block.number, blockHash: block.hash, logIndex: log.index };
}

const validBlock = (block, number = block?.number) => blockNumber(number) && block?.number === number &&
  blockNumber(block.timestamp) && hex(block.hash, 32);
const disagreement = () => { throw marketError('MARKET_RPC_DISAGREEMENT'); };
const orderLogs = (a, b) => a.blockNumber - b.blockNumber || a.index - b.index;
const eventTopics = ['Filled', 'Cancelled'].map(name => MARKET_ABI.getEvent(name).topicHash);

/** Only returns a batch when two configured RPCs agree on the finalized range, logs and relevant receipts. */
export function createMarketFinalizedReader(providers, chain, ledger) {
  if (!Array.isArray(providers) || providers.length !== 2 || !providers[0] || !providers[1] || providers[0] === providers[1]) {
    throw new TypeError('Market settlement requires two distinct RPC providers');
  }
  const twice = work => Promise.all(providers.map(work));
  async function agreedBlock(number) {
    const [left, right] = await twice(p => p.getBlock(number));
    if (!validBlock(left, number) || !validBlock(right, number) || !same(left.hash, right.hash) || left.timestamp !== right.timestamp) disagreement();
    return left;
  }
  function normalize(log, from, through) {
    if (!same(log.address, chain.market) || log.removed || !blockNumber(log.blockNumber) || log.blockNumber < from || log.blockNumber > through ||
        !blockNumber(log.index) || !hex(log.blockHash, 32) || !hex(log.transactionHash, 32) || !Array.isArray(log.topics) ||
        !log.topics.every(x => hex(x, 32)) || typeof log.data !== 'string' || !/^0x(?:[0-9a-f]{2})*$/i.test(log.data)) disagreement();
    return { blockNumber: log.blockNumber, index: log.index, blockHash: log.blockHash.toLowerCase(), txHash: log.transactionHash.toLowerCase(),
      topics: log.topics.map(x => x.toLowerCase()), data: log.data.toLowerCase() };
  }
  return async function readRange(cursor) {
    const heads = await twice(p => p.getBlock('finalized'));
    if (!heads.every(head => validBlock(head))) disagreement();
    const head = Math.min(...heads.map(x => x.number));
    if (cursor.previousHash && (head < cursor.nextBlock - 1 || !same((await agreedBlock(cursor.nextBlock - 1)).hash, cursor.previousHash))) disagreement();
    if (head < cursor.nextBlock) return null;
    const through = Math.min(head, cursor.nextBlock + 999);
    const end = await agreedBlock(through);
    if (heads.some(x => x.number === through && !same(x.hash, end.hash))) disagreement();
    const logs = await twice(async provider => {
      const network = await provider.getNetwork();
      if (network.chainId !== BigInt(chain.chainId)) disagreement();
      const result = await provider.call({ to: chain.market, data: MARKET_ABI.encodeFunctionData('token'), blockTag: through });
      if (!same(MARKET_ABI.decodeFunctionResult('token', result)[0], chain.token)) disagreement();
      const filter = { address: chain.market, topics: [eventTopics], fromBlock: cursor.nextBlock, toBlock: through };
      return (await provider.getLogs(filter)).map(log => normalize(log, cursor.nextBlock, through)).sort(orderLogs);
    });
    const [left, right] = logs;
    if (JSON.stringify(left) !== JSON.stringify(right)) disagreement();
    if (left.some((log, i) => i > 0 && orderLogs(left[i - 1], log) === 0)) disagreement();

    const events = [], blocks = new Map([[through, end]]);
    for (const log of left) {
      const parsed = MARKET_ABI.parseLog(log);
      if (!parsed || (parsed.name === 'Cancelled' ? log.topics.length !== 3 || log.data !== '0x' :
        parsed.name !== 'Filled' || log.topics.length !== 4 || !hex(log.data, 64))) disagreement();
      const { listingId, seller } = parsed.args;
      const sellerAddress = seller.toLowerCase();
      if (parsed.name === 'Cancelled' && !ledger.hasListing(listingId, sellerAddress)) continue;
      let block = blocks.get(log.blockNumber);
      if (!block) { block = await agreedBlock(log.blockNumber); blocks.set(log.blockNumber, block); }
      if (!same(block.hash, log.blockHash)) disagreement();
      if (parsed.name === 'Cancelled') {
        events.push({ name: 'Cancelled', listingId, seller: sellerAddress });
        continue;
      }
      const { buyer, assetHash, amount } = parsed.args;
      const buyerAddress = buyer.toLowerCase(), quote = ledger.findQuote(listingId, sellerAddress, buyerAddress, block.timestamp);
      if (!quote) throw marketError('MARKET_QUOTE_MISSING');
      const proofs = await twice(p => verifyMarketFill(p, chain, quote, log.txHash));
      if (!proofs.every(proof => proof.status === 'filled' && proof.blockNumber === log.blockNumber && proof.logIndex === log.index &&
          same(proof.blockHash, log.blockHash) && same(proof.txHash, log.txHash))) disagreement();
      events.push({ name: 'Filled', listingId, seller: sellerAddress, buyer: buyerAddress, assetHash, amount: amount.toString(),
        blockNumber: log.blockNumber, blockHash: log.blockHash, txHash: log.txHash, logIndex: log.index, timestamp: block.timestamp });
    }
    // Detect an inconsistent read before persisting the range and releasing any goods.
    if (!same((await agreedBlock(through)).hash, end.hash)) disagreement();
    return { through, endHash: end.hash.toLowerCase(), events };
  };
}
