import { createPublicKey, verify } from 'node:crypto';
import { catalogueItems } from './payments.mjs';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const SYSTEM = '11111111111111111111111111111111';
const RATE_TTL_MS = 30_000;
const MAX_LAMPORTS = 2n ** 64n - 1n;
export const SOLANA_MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const SOLANA_NETWORKS = Object.freeze({
  devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
});

function fromBase58(value, size) {
  if (typeof value !== 'string' || value.length < size || value.length > Math.ceil(size * 1.38)) return null;
  let number = 0n;
  for (const char of value) {
    const digit = ALPHABET.indexOf(char); if (digit < 0) return null;
    number = number * 58n + BigInt(digit);
  }
  const zeroes = value.match(/^1*/)[0].length;
  const hex = number.toString(16);
  const tail = number ? Buffer.from(hex.padStart(hex.length + hex.length % 2, '0'), 'hex') : Buffer.alloc(0);
  return zeroes + tail.length === size ? Buffer.concat([Buffer.alloc(zeroes), tail]) : null;
}

function toBase58(bytes) {
  let number = BigInt('0x' + bytes.toString('hex')), result = '';
  while (number) { result = ALPHABET[Number(number % 58n)] + result; number /= 58n; }
  for (const byte of bytes) { if (byte !== 0) break; result = '1' + result; }
  return result;
}

export const solanaAddress = value => Boolean(fromBase58(value, 32));
const fromBase64 = (value, limit) => {
  if (typeof value !== 'string' || !value || value.length > limit) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.toString('base64') === value ? bytes : null;
};

export function verifySolana(address, message, signature) {
  const key = fromBase58(address, 32);
  const bytes = Buffer.isBuffer(signature) ? signature : fromBase64(signature, 88);
  if (!key || bytes?.length !== 64) return false;
  const publicKey = createPublicKey({ format: 'der', type: 'spki', key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key]) });
  return verify(null, Buffer.from(message), publicKey, bytes);
}

export function solanaConfig(env = process.env) {
  const cluster = env.DL_SOLANA_CLUSTER;
  if (!cluster) return null;
  if (!Object.hasOwn(SOLANA_NETWORKS, cluster)) throw new TypeError('DL_SOLANA_CLUSTER must be devnet or mainnet');
  const prefix = 'DL_SOLANA_' + cluster.toUpperCase() + '_';
  const url = env[prefix + 'RPC_URL'];
  const treasury = env[prefix + 'TREASURY'] || null;
  const checkout = env[prefix + 'CHECKOUT'] === '1';
  if (url) {
    let rpc;
    try { rpc = new URL(url); } catch { throw new TypeError('Invalid Solana RPC URL'); }
    if (rpc.protocol !== 'https:' || /(?:^|\.)solana\.com$/i.test(rpc.hostname)) throw new TypeError('Solana RPC must be dedicated and use HTTPS');
  }
  if (checkout && (!url || !treasury) || treasury && (!solanaAddress(treasury) || [SYSTEM, SOLANA_MEMO].includes(treasury))) {
    throw new TypeError('Solana checkout needs a dedicated RPC and a valid treasury');
  }
  return { cluster, url, treasury, checkout };
}

// Keep exchange decimals exact. Rates use 8 decimals and USDG amounts use 6.
function rateUnits(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(?:\.\d{1,8})?$/.test(value)) throw new TypeError('Invalid SOL/USD rate');
  const [whole, fraction = ''] = value.split('.');
  const units = BigInt(whole + fraction.padEnd(8, '0'));
  if (units < 1_000_000n || units > 100_000_000_000_000n) throw new TypeError('Invalid SOL/USD rate');
  return units;
}

export async function marketSolUsdUnits(fetchImpl = fetch) {
  const sources = [
    ['https://api.coinbase.com/v2/prices/SOL-USD/spot', body => body.data?.currency === 'USD' && body.data.amount],
    ['https://api.kraken.com/0/public/Ticker?pair=SOLUSD', body => body.error?.length === 0 && body.result?.SOLUSD?.c?.[0]],
  ];
  for (const [url, read] of sources) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(5000), redirect: 'error', headers: { accept: 'application/json' } });
      if (!response.ok) continue;
      return rateUnits(read(await response.json()));
    } catch {}
  }
  throw new TypeError('SOL/USD rate unavailable');
}

function lamportsFor(usdg, usdRate) {
  const amount = BigInt(usdg) * 100_000_000_000n;
  const lamports = (amount + usdRate - 1n) / usdRate;
  return lamports > 0n && lamports <= MAX_LAMPORTS ? lamports.toString() : null;
}

// Legacy Solana wire message with exactly one signer, two writable accounts, and two instructions.
// Both instruction data lengths fit one compact-u16 byte. The fee payer also funds the transfer.
function paymentMessage({ payer, treasury, lamports, blockhash, cluster, orderId, key }) {
  const transfer = Buffer.alloc(12);
  transfer.writeUInt32LE(2);
  transfer.writeBigUInt64LE(BigInt(lamports), 4);
  const memo = Buffer.from(`dollair:solana:${cluster}:${orderId}:${key}`);
  if (memo.length >= 128) throw new Error('Solana memo exceeds the message limit');
  return Buffer.concat([Buffer.from([1, 0, 2, 4]), ...[payer, treasury, SYSTEM, SOLANA_MEMO, blockhash].map(address => fromBase58(address, 32)),
    Buffer.from([2, 2, 2, 0, 1, transfer.length]), transfer, Buffer.from([3, 0, memo.length]), memo]);
}

export function createSolana({ config, catalogue, rpc: injectedRpc, fetchImpl = fetch, now = Date.now }) {
  const { cluster, treasury } = config;
  const chain = 'solana:' + cluster;
  const items = catalogueItems(catalogue);
  const canSettle = Boolean(config.url || injectedRpc), canCheckout = Boolean(config.checkout && canSettle && treasury);
  let rate = null, rateLoading = null;
  const cachedRate = async () => {
    if (rate && now() - rate.at < RATE_TTL_MS) return rate.units;
    rateLoading ??= marketSolUsdUnits(fetchImpl).then(units => { rate = { at: now(), units }; return units; })
      .finally(() => { rateLoading = null; });
    return rateLoading;
  };
  const rpc = injectedRpc ?? (async (method, params) => {
    try {
      const response = await fetchImpl(config.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      if (!response.ok) throw new Error();
      const body = await response.json();
      if (body.id !== 1 || body.error || !Object.hasOwn(body, 'result')) throw new Error();
      return body.result;
    } catch { throw new Error('Solana RPC unavailable'); }
  });
  async function checkNetwork() {
    if (await rpc('getGenesisHash', []) !== SOLANA_NETWORKS[cluster]) throw new Error('Unexpected Solana RPC cluster');
  }
  function verifyTransaction(order, signed) {
    const bytes = fromBase64(signed, 1024);
    if (!bytes || bytes[0] !== 1 || !bytes.subarray(65).equals(Buffer.from(order.sol_message, 'base64'))) return null;
    const signature = bytes.subarray(1, 65);
    return verifySolana(order.sol_payer, bytes.subarray(65), signature) ? toBase58(signature) : null;
  }
  const finalized = { commitment: 'finalized' };
  return {
    chain, cluster, canSettle, canCheckout,
    publicConfig: () => ({ chain, cluster, checkout: canCheckout }),
    async prices(usdgPrices) {
      const usdRate = await cachedRate(), prices = {};
      for (const { key } of items) {
        const usdg = usdgPrices[key];
        if (usdg == null) continue;
        const lamports = lamportsFor(usdg, usdRate);
        if (lamports) prices[key] = { lamports, usdAmount: String(usdg) };
      }
      return { prices };
    },
    async quote(usdg) { return lamportsFor(usdg, await cachedRate()); },
    async prepare(orderId, item, payer, lamports) {
      if (payer === treasury || [SYSTEM, SOLANA_MEMO].includes(payer)) return null;
      await checkNetwork();
      const recent = await rpc('getLatestBlockhash', [finalized]);
      if (!solanaAddress(recent?.value?.blockhash) || !Number.isSafeInteger(recent.value.lastValidBlockHeight) || !Number.isSafeInteger(recent.context?.slot)) throw new Error('Invalid Solana blockhash response');
      const message = paymentMessage({ payer, treasury, lamports, blockhash: recent.value.blockhash, cluster, orderId, key: item.key });
      const fee = await rpc('getFeeForMessage', [message.toString('base64'), { ...finalized, minContextSlot: recent.context.slot }]);
      if (!Number.isSafeInteger(fee?.value) || fee.value < 0) throw new Error('Invalid Solana fee response');
      return { cluster, payer, treasury, lamports, message: message.toString('base64'),
        fee: String(fee.value), slot: recent.context.slot, lastHeight: recent.value.lastValidBlockHeight };
    },
    unsigned: order => Buffer.concat([Buffer.from([1]), Buffer.alloc(64), Buffer.from(order.sol_message, 'base64')]).toString('base64'),
    verifyTransaction,
    async settle(order) {
      await checkNetwork();
      const tx = await rpc('getTransaction', [order.tx_hash, { ...finalized, encoding: 'base64', maxSupportedTransactionVersion: 0 }]);
      if (tx) {
        if (!tx.meta || !Object.hasOwn(tx.meta, 'err') || !Number.isSafeInteger(tx.slot) || tx.slot < order.from_block || tx.transaction?.[1] !== 'base64' ||
            verifyTransaction(order, tx.transaction[0]) !== order.tx_hash) throw new Error('Unexpected Solana transaction proof');
        if (tx.meta.err !== null) return { status: 'failed' };
        return { status: 'paid', txHash: order.tx_hash, buyer: order.sol_payer, amount: order.amount };
      }
      const height = await rpc('getBlockHeight', [{ ...finalized, minContextSlot: order.from_block }]);
      if (!Number.isSafeInteger(height)) throw new Error('Invalid Solana block height');
      if (height > order.sol_last_height) {
        // Give the archival RPC time to index slots at the end of the blockhash window before releasing the order.
        if (height <= order.sol_last_height + 32) return { status: 'pending' };
        const status = (await rpc('getSignatureStatuses', [[order.tx_hash], { searchTransactionHistory: true }]))?.value;
        if (!Array.isArray(status) || status.length !== 1 || status[0] === undefined) throw new Error('Invalid Solana signature status');
        return { status: status[0] === null ? 'failed' : 'pending' };
      }
      try { await rpc('sendTransaction', [order.sol_signed, { encoding: 'base64', preflightCommitment: 'finalized', minContextSlot: order.from_block, maxRetries: 0 }]); } catch {}
      return { status: 'pending' };
    },
  };
}
