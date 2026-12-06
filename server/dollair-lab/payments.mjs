/** On-chain USDG payments for the DOLLAIR shop (contracts/src/DollairStore.sol).
 *
 * The server opens an order (random bytes32 bound to the player's account),
 * the player's wallet pays it through the store contract, and the server
 * grants the item only after it reads the matching `Purchased` event with
 * enough confirmations. Nothing the browser says about a payment is trusted.
 * An invited player's order carries the referrer the server vouches for, signed
 * with DL_PAY_REFERRAL_KEY: the store contract then pays that wallet its share. */
import { Interface, JsonRpcProvider, Wallet, getAddress, encodeBytes32String } from 'ethers';
import { FIRST_DROP_TIERS } from '../../src/dollair-lab/first-drop.js';

export const STORE_ABI = Object.freeze([
  'event Purchased(bytes32 indexed order, address indexed buyer, bytes32 indexed item, uint256 amount)',
  'event ReferralPaid(bytes32 indexed order, address indexed referrer, uint256 amount)',
  'function referralSigner() view returns (address)',
  'function referralBps() view returns (uint16)',
  'function price(bytes32 item) view returns (uint256)',
  'function paused() view returns (bool)',
  'function token() view returns (address)',
  'function treasury() view returns (address)',
  'function buy(bytes32 item, bytes32 order, uint256 maxAmount)',
  'function buyWithPermit(bytes32 item, bytes32 order, uint256 maxAmount, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function buyReferred(bytes32 item, bytes32 order, uint256 maxAmount, (address referrer, bytes signature) referral)',
  'function buyReferredWithPermit(bytes32 item, bytes32 order, uint256 maxAmount, (address referrer, bytes signature) referral, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
]);
export const TOKEN_ABI = Object.freeze(['function balanceOf(address owner) view returns (uint256)', 'function decimals() view returns (uint8)']);
const storeAbi = new Interface(STORE_ABI), tokenAbi = new Interface(TOKEN_ABI);
export const PURCHASED_TOPIC = storeAbi.getEvent('Purchased').topicHash;
export const REFERRAL_TOPIC = storeAbi.getEvent('ReferralPaid').topicHash;
/** The referrer's share of an invited player's USDG purchase (M6): 10%, set in the store contract. */
export const REFERRAL_BPS = 1000;
const REFERRAL_TYPES = { Referral: [{ name: 'order', type: 'bytes32' }, { name: 'referrer', type: 'address' }] };
/** How long the store's referral settings are trusted before they are read again. */
const REFERRAL_TTL_MS = 60_000;
/** How long the shop shows the store's prices before it reads them again: an owner's new price reaches players within it. */
const PRICES_TTL_MS = 30_000;
const PRICE_BATCH = 10;

export const SHOP_KINDS = Object.freeze({ 'shop.pack': 'pack', 'shop.upgrade': 'upgrade', 'shop.skin': 'skin', 'shop.unlock': 'unlock' });
export const itemKey = (type, id) => SHOP_KINDS[type] + ':' + id;
export const itemBytes = (type, id) => encodeBytes32String(itemKey(type, id));
/** Catalogue prices are USDG cents; USDG has 6 decimals. */
export const units = cents => BigInt(cents) * 10_000n;
export const ORDER_TTL_MS = 2 * 3600 * 1000;
/** One eth_getLogs request spans at most LOG_CHUNK blocks: hosted RPCs cap the range. */
export const LOG_CHUNK = 9000;
/** Without a tx hash the purchase is looked for from the order's first block up to this many blocks later:
 * 2 h of Robinhood Chain (~0.1 s per block, the fastest supported chain) is 72 000 blocks, plus a margin. */
export const ORDER_SCAN_BLOCKS = 12 * LOG_CHUNK;
export const isOrderId = value => typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value);
export const isTxHash = value => typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);

/* ETH checkout (decided 25.10.2026): the same USDG price, paid in the chain's native ETH at the market rate.
 * The wallet sends the quoted wei straight to the store's treasury with the order id as calldata; the server grants
 * the item after it reads that transaction with enough confirmations. No contract change: native transfers carry
 * no log, so an ETH order is found only by its tx hash. Referral shares stay with USDG purchases. */
export const CURRENCIES = Object.freeze(['USDG', 'ETH']);
/** An ETH quote holds this long: the rate moves, the order must not. */
export const ETH_ORDER_TTL_MS = 30 * 60 * 1000;
const ETH_PRICE_TTL_MS = 60_000;
/** Wei are rounded up to 1e12 (0.000001 ETH, well under a cent) so the wallet shows a short amount. */
const WEI_STEP = 10n ** 12n;
/** USDG units (6 decimals) → wei at `usd` dollars per ETH, rounded up. */
export function weiFor(amount, usd) {
  if (!(Number.isFinite(usd) && usd > 0)) throw new TypeError('ETH price must be positive');
  const micro = BigInt(Math.round(usd * 1e6)), wei = (BigInt(amount) * 10n ** 18n + micro - 1n) / micro;
  return (wei + WEI_STEP - 1n) / WEI_STEP * WEI_STEP;
}
/** ETH/USD from two public exchanges, the first that answers with a sane number. */
export async function marketEthUsd(fetchImpl = fetch) {
  const sources = [
    ['https://api.coinbase.com/v2/prices/ETH-USD/spot', r => Number(r.data.amount)],
    ['https://api.kraken.com/0/public/Ticker?pair=ETHUSD', r => Number(Object.values(r.result)[0].c[0])],
  ];
  for (const [url, read] of sources) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
      const usd = response.ok ? read(await response.json()) : NaN;
      if (Number.isFinite(usd) && usd >= 100 && usd <= 1e6) return usd;
    } catch {}
  }
  throw new TypeError('ETH price unavailable');
}

/** Every item the store can sell. Catalogue prices are the recommended ones the deploy tools offer; the owner may set
 * others in the contract, and the shop then sells at the contract's price (0 there = not for sale). */
export function catalogueItems(catalogue, { includeFirstDrop = false } = {}) {
  const rows = [];
  for (const [type, list] of [['shop.pack', catalogue.packs], ['shop.upgrade', catalogue.upgrades], ['shop.skin', catalogue.skins], ['shop.unlock', catalogue.unlocks]])
    for (const item of list) if (item.p > 0) rows.push({ type, id: item.id, key: itemKey(type, item.id), item: itemBytes(type, item.id), cents: item.p, amount: units(item.p) });
  if (includeFirstDrop) for (const tier of FIRST_DROP_TIERS) if (tier.price > 0) {
    const key = `first-drop:${tier.id}`;
    rows.push({ type: 'first-drop', id: tier.id, key, item: encodeBytes32String(key), cents: tier.price, amount: units(tier.price) });
  }
  return rows;
}

function chainConfig(env, prefix) {
  const required = ['CHAIN_ID', 'TOKEN', 'RPC_URL'];
  if (!required.some(key => env[prefix + key])) return null;
  for (const key of required) if (!env[prefix + key]) throw new TypeError(prefix + key + ' is required for the USDG network');
  const chainId = Number(env[prefix + 'CHAIN_ID']);
  if (!Number.isSafeInteger(chainId) || chainId < 1 || chainId > 2147483647) throw new TypeError(prefix + 'CHAIN_ID must be a chain id');
  const url = value => { const parsed = new URL(value); if (!['http:', 'https:'].includes(parsed.protocol)) throw new TypeError('RPC URL must be HTTP(S)'); return parsed.href; };
  return {
    chainId, rpcUrl: url(env[prefix + 'RPC_URL']),
    // Deliberately separate from the private server RPC; only this field is public.
    publicRpcUrl: env[prefix + 'PUBLIC_RPC_URL'] ? url(env[prefix + 'PUBLIC_RPC_URL']) : null,
    chainName: env[prefix + 'CHAIN_NAME'] || 'Chain ' + chainId, nativeSymbol: env[prefix + 'NATIVE_SYMBOL'] || 'ETH',
    explorer: env[prefix + 'EXPLORER'] ? url(env[prefix + 'EXPLORER']).replace(/\/$/, '') : null,
    token: getAddress(env[prefix + 'TOKEN']),
  };
}

/** A balance reader needs an explicitly selected network, never an assumed mainnet. */
export function walletConfig(env = process.env) {
  const prefix = ['CHAIN_ID', 'TOKEN', 'RPC_URL'].some(key => env['DL_WALLET_' + key]) ? 'DL_WALLET_' : 'DL_PAY_';
  const config = chainConfig(env, prefix);
  return config && Object.freeze(config);
}

export function walletConnectProjectId(env = process.env) {
  const id = env.DL_WALLETCONNECT_PROJECT_ID || null;
  if (id && !/^[a-fA-F0-9]{32}$/.test(id)) throw new TypeError('DL_WALLETCONNECT_PROJECT_ID must be a Reown project id');
  return id;
}

export function publicWalletConfig(config) {
  if (!config?.chainId) return null;
  const { chainId, chainName, nativeSymbol, publicRpcUrl, explorer, token } = config;
  return { chainId, chainName, nativeSymbol, publicRpcUrl, explorer, token, symbol: 'USDG', decimals: 6 };
}

export function createWalletReader({ config, provider }) {
  if (!config?.chainId) return null;
  provider ??= new JsonRpcProvider(config.rpcUrl, config.chainId, { staticNetwork: true, cacheTimeout: -1 });
  return {
    config, publicConfig: () => publicWalletConfig(config),
    async balance(wallet) {
      // staticNetwork alone does not establish the RPC's actual chain.
      if (BigInt(await provider.send('eth_chainId', [])) !== BigInt(config.chainId)) throw new TypeError('USDG RPC chain mismatch');
      const decimals = tokenAbi.decodeFunctionResult('decimals', await provider.call({ to: config.token, data: tokenAbi.encodeFunctionData('decimals') }))[0];
      if (decimals !== 6n) throw new TypeError('USDG must have 6 decimals');
      return tokenAbi.decodeFunctionResult('balanceOf', await provider.call({ to: config.token, data: tokenAbi.encodeFunctionData('balanceOf', [wallet]) }))[0];
    },
  };
}

/** A missing store disables checkout; only the explicit TEST island may use demo purchases. */
export function paymentConfig(env = process.env) {
  if (!env.DL_PAY_STORE) return null;
  const network = chainConfig(env, 'DL_PAY_'), confirmations = Number(env.DL_PAY_CONFIRMATIONS ?? 2);
  if (!network) throw new TypeError('DL_PAY_CHAIN_ID, DL_PAY_TOKEN and DL_PAY_RPC_URL are required with DL_PAY_STORE');
  if (!Number.isSafeInteger(confirmations) || confirmations < 1 || confirmations > 100) throw new TypeError('DL_PAY_CONFIRMATIONS must be 1-100');
  const referralKey = env.DL_PAY_REFERRAL_KEY || null;
  if (referralKey && !/^0x[0-9a-fA-F]{64}$/.test(referralKey)) throw new TypeError('DL_PAY_REFERRAL_KEY must be a 32-byte hex private key');
  return Object.freeze({ ...network, confirmations, store: getAddress(env.DL_PAY_STORE), referralKey });
}

export function createPayments({ config, catalogue, provider, ethUsd = marketEthUsd }) {
  provider ??= new JsonRpcProvider(config.rpcUrl, config.chainId, { staticNetwork: true, cacheTimeout: -1 });
  const items = catalogueItems(catalogue), priceItems = catalogueItems(catalogue, { includeFirstDrop: true }), byKey = new Map(items.map(row => [row.key, row]));
  const call = async (to, abi, name, args) => abi.decodeFunctionResult(name, await provider.call({ to, data: abi.encodeFunctionData(name, args) }))[0];
  const head = () => provider.getBlockNumber();
  const reader = createWalletReader({ config, provider });
  // the referral key signs which wallet invited an order's buyer; the store only accepts its own signer
  const signer = config.referralKey ? new Wallet(config.referralKey) : null;
  const referralDomain = { name: 'DollairStore', version: '1', chainId: config.chainId, verifyingContract: config.store };
  let referralCache = null, pricesCache = null, pricesLoad = null, ethCache = null;
  const rate = async () => {
    if (ethCache && Date.now() - ethCache.at < ETH_PRICE_TTL_MS) return ethCache.usd;
    const usd = await ethUsd(); ethCache = { at: Date.now(), usd }; return usd;
  };
  const verifyStore = async () => {
    if (BigInt(await provider.send('eth_chainId', [])) !== BigInt(config.chainId)) throw new TypeError('Store RPC chain mismatch');
    if (await call(config.token, tokenAbi, 'decimals', []) !== 6n) throw new TypeError('USDG must have 6 decimals');
    if (getAddress(await call(config.store, storeAbi, 'token', [])) !== config.token) throw new TypeError('Store USDG token mismatch');
  };
  /** A purchase log for this order, or null. Checks address, topics, item and the agreed amount. */
  function match(log, order) {
    if (getAddress(log.address) !== config.store || log.topics[0] !== PURCHASED_TOPIC || log.topics[1] !== order.order_id) return null;
    const event = storeAbi.parseLog(log);
    if (event.args.item !== order.item || event.args.amount < BigInt(order.amount)) return null;
    return { txHash: log.transactionHash, block: log.blockNumber, buyer: getAddress(event.args.buyer), amount: event.args.amount.toString() };
  }
  /** The purchase of this order among logs, with the referral share its transaction paid, if any. */
  function paidIn(logs, order) {
    const paid = logs.map(log => match(log, order)).find(Boolean); if (!paid) return null;
    const ref = logs.find(log => log.transactionHash === paid.txHash && getAddress(log.address) === config.store && log.topics[0] === REFERRAL_TOPIC && log.topics[1] === order.order_id);
    const event = ref && storeAbi.parseLog(ref);
    return { ...paid, referral: event ? { wallet: getAddress(event.args.referrer), amount: event.args.amount.toString() } : null };
  }
  /** An ETH order: a successful transaction to the order's treasury, with the order id as its whole calldata and at
   * least the quoted wei. The browser's tx hash is the only way to it; everything about it is read from the chain. */
  async function findEth(order) {
    if (BigInt(await provider.send('eth_chainId', [])) !== BigInt(config.chainId)) throw new TypeError('Store RPC chain mismatch');
    if (!order.tx_hash) return { status: 'pending' };
    const [tx, receipt] = await Promise.all([provider.getTransaction(order.tx_hash), provider.getTransactionReceipt(order.tx_hash)]);
    if (!tx || !receipt) return { status: 'pending' };
    const right = tx.to && getAddress(tx.to) === getAddress(order.pay_to) && String(tx.data).toLowerCase() === order.order_id && BigInt(tx.value) >= BigInt(order.pay_wei)
      && receipt.blockNumber >= order.from_block;
    if (receipt.status === 0 || !right) return { status: 'failed', txHash: order.tx_hash };
    const confirmations = (await head()) - receipt.blockNumber + 1;
    if (confirmations < config.confirmations) return { status: 'confirming', confirmations, txHash: order.tx_hash };
    // paid_amount stays in USDG units, so the boards add ETH and USDG purchases alike; the wei go beside it
    return { status: 'paid', txHash: order.tx_hash, block: receipt.blockNumber, buyer: getAddress(tx.from), amount: order.amount, wei: BigInt(tx.value).toString(), referral: null };
  }
  return {
    config, items,
    /** USD per ETH as the shop quotes it now (cached a minute). */
    ethUsd: rate,
    /** {wei, usd} for a price in USDG units. */
    ethQuote: async amount => { const usd = await rate(); return { wei: weiFor(amount, usd), usd }; },
    treasury: async () => getAddress(await call(config.store, storeAbi, 'treasury', [])),
    item: (type, id) => byKey.get(itemKey(type, id)) ?? null,
    head,
    price: async item => {
      await verifyStore(); const amount = await call(config.store, storeAbi, 'price', [item]);
      // an order reads the live price: the shop's list takes it at once instead of after its TTL
      const row = items.find(x => x.item === item); if (pricesCache && row) pricesCache.value = { ...pricesCache.value, [row.key]: amount.toString() };
      return amount;
    },
    paused: () => call(config.store, storeAbi, 'paused', []),
    /** {key: amount} as the store sells now. Ethers batches parallel reads into one request; hosted RPCs stall on
     * large eth_call batches (Robinhood Chain on 65), so they go PRICE_BATCH at a time. */
    // A stale list is served at once while one fresh read runs behind it: the shop never waits on a slow RPC twice.
    async prices({ fresh = false } = {}) {
      if (fresh) await verifyStore();
      if (pricesCache && Date.now() - pricesCache.at < PRICES_TTL_MS) return pricesCache.value;
      pricesLoad ??= (async () => {
        const amounts = [];
        for (let i = 0; i < priceItems.length; i += PRICE_BATCH) amounts.push(...await Promise.all(priceItems.slice(i, i + PRICE_BATCH).map(row => call(config.store, storeAbi, 'price', [row.item]))));
        pricesCache = { at: Date.now(), value: Object.fromEntries(priceItems.map((row, i) => [row.key, amounts[i].toString()])) };
        return pricesCache.value;
      })().finally(() => { pricesLoad = null; });
      if (pricesCache && !fresh) { pricesLoad.catch(() => {}); return pricesCache.value; }
      return pricesLoad;
    },
    /** {signer, bps} while the store pays referrers and trusts this server's key, else null (no key, an older store, referrals off). */
    async referral() {
      if (!signer) return null;
      if (referralCache && Date.now() - referralCache.at < REFERRAL_TTL_MS) return referralCache.value;
      let value = null;
      try {
        const [onChain, bps] = await Promise.all([call(config.store, storeAbi, 'referralSigner', []), call(config.store, storeAbi, 'referralBps', [])]);
        if (getAddress(onChain) === signer.address && bps > 0n) value = { signer: signer.address, bps: Number(bps) };
      } catch (error) {
        // a store from before M6 has no referral functions and reverts; a network failure is not cached
        if (error?.code !== 'CALL_EXCEPTION' && error?.code !== 'BAD_DATA') throw error;
      }
      referralCache = { at: Date.now(), value }; return value;
    },
    /** The server's word that `referrer` invited this order's buyer, for buyReferred / buyReferredWithPermit. */
    referralSignature: (orderId, referrer) => signer.signTypedData(referralDomain, REFERRAL_TYPES, { order: orderId, referrer }),
    balance: reader.balance,
    publicConfig: () => ({ enabled: true, chainId: config.chainId, chainName: config.chainName, nativeSymbol: config.nativeSymbol, publicRpcUrl: config.publicRpcUrl,
      explorer: config.explorer, token: config.token, store: config.store, symbol: 'USDG', decimals: 6, confirmations: config.confirmations,
      referralSigner: signer?.address ?? null, referralBps: REFERRAL_BPS, currencies: CURRENCIES,
      items: Object.fromEntries(priceItems.map(row => [row.key, row.amount.toString()])) }),
    /** pending | failed | confirming | paid. A client-sent tx hash only narrows the search; its logs are still verified. */
    async find(order) {
      if (order.currency === 'ETH') return findEth(order);
      await verifyStore();
      let failed = false, paid = null;
      if (order.tx_hash) {
        const receipt = await provider.getTransactionReceipt(order.tx_hash);
        if (receipt && receipt.status === 0) failed = true;
        else if (receipt) paid = paidIn(receipt.logs, order);
      }
      if (!paid) {
        // Oldest chunk first: a purchase lands soon after its order opens, so a late check still costs one request.
        const last = Math.min(await head(), order.from_block + ORDER_SCAN_BLOCKS - 1);
        for (let from = order.from_block; !paid && from <= last; from += LOG_CHUNK) {
          const logs = await provider.getLogs({ address: config.store, topics: [[PURCHASED_TOPIC, REFERRAL_TOPIC], order.order_id], fromBlock: from, toBlock: Math.min(last, from + LOG_CHUNK - 1) });
          paid = paidIn(logs, order);
        }
      }
      if (!paid) return failed ? { status: 'failed', txHash: order.tx_hash } : { status: 'pending' };
      const confirmations = (await head()) - paid.block + 1;
      return confirmations >= config.confirmations ? { status: 'paid', ...paid } : { status: 'confirming', confirmations, txHash: paid.txHash };
    },
  };
}
