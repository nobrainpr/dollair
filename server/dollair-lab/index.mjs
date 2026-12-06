import http from 'node:http';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { getAddress, verifyMessage } from 'ethers';
import { createPioneerPass } from './pioneer.mjs';
import { openLabStore } from './store.mjs';
import { paymentConfig, createPayments, walletConfig, createWalletReader, walletConnectProjectId, ORDER_TTL_MS, ETH_ORDER_TTL_MS, isOrderId, isTxHash } from './payments.mjs';
import { createSolana, solanaConfig, solanaAddress, verifySolana, SOLANA_MEMO } from './solana.mjs';
import { canonical, exact, ok, fail, MAX_BODY_BYTES } from './protocol.mjs';
import { createAdmin, adminWallets } from './admin.mjs';
import { createMarketFinalizedReader } from './market-chain.mjs';
import { POOL } from '../../src/dollair-lab/pool.js';
import { BOT_CARE } from '../../src/dollair-lab/bot-service.js';

export const PRIVATE_GAME_ORIGIN = 'https://dev.dollair.app';

/** Explicit injection can reuse the original trusted account store at a future cutover.
 * Without that hook this server has its own database AND its own preview cookie. */
export function createLabServer({ dbPath = ':memory:', origin = 'http://127.0.0.1:18948', cookieSecure = new URL(origin).protocol === 'https:',
  cookieName, now = () => Date.now(), rateLimit = 500, domain, epoch = domain?.LAB_EPOCH ?? 'dollair-pc-v1', identityStore, settingsForAccount, payments = null, solana = null, walletReader = null, walletProjectId = null, poolTimer = true, testSpeeds = false, seasonStartAt = null, admins, pioneerPass = null, marketDemo = false, hostedMarketPreview = false, marketPreviewAvailable = false, marketSettlement = null, trustedProxyOrigin = null, trustedProxyKey = null } = {}) {
  const configured = new URL(origin);
  if (configured.origin !== origin || !['http:', 'https:'].includes(configured.protocol)) throw new TypeError('Lab origin must be an exact HTTP(S) origin');
  if(trustedProxyOrigin&&(new URL(trustedProxyOrigin).origin!==trustedProxyOrigin||new URL(trustedProxyOrigin).protocol!=='https:'))throw new TypeError('Trusted game proxy origin must be an exact HTTPS origin');
  if(trustedProxyKey&&!/^[a-f0-9]{64}$/i.test(trustedProxyKey))throw new TypeError('Trusted game proxy key must contain 64 hexadecimal characters');
  if(trustedProxyOrigin&&!trustedProxyKey)throw new TypeError('Trusted game proxy origin requires its identity signing key');
  if (hostedMarketPreview && (!marketDemo || origin !== PRIVATE_GAME_ORIGIN || !cookieSecure || cookieName !== '__Host-dl_market_preview')) throw new TypeError('Invalid private market preview');
  if (marketDemo && !hostedMarketPreview && !['127.0.0.1', '[::1]', 'localhost'].includes(configured.hostname) && !configured.hostname.endsWith('.localhost')) throw new TypeError('Demo market origin must be local');
  if (typeof cookieSecure !== 'boolean' || !Number.isSafeInteger(rateLimit) || rateLimit < 1) throw new TypeError('Invalid lab transport options');
  cookieName ??= `${cookieSecure ? '__Host-' : ''}${identityStore ? 'ac_session' : 'dl_lab_session'}`;
  if (!/^(?:__Host-)?[A-Za-z0-9_-]+$/.test(cookieName) || cookieName.startsWith('__Host-') && !cookieSecure) throw new TypeError('Invalid lab cookie name');
  let marketChain = null;
  if (marketSettlement) {
    const { chainId, market, token, startBlock, providers, pollMs = 10000 } = marketSettlement;
    if (!Number.isSafeInteger(chainId) || chainId < 1 || !Number.isSafeInteger(startBlock) || startBlock < 0 ||
        !(pollMs === false || Number.isSafeInteger(pollMs) && pollMs >= 1000 && pollMs <= 600_000) || marketDemo || testSpeeds) {
      throw new TypeError('Invalid paid market settlement settings');
    }
    marketChain = { chainId, market: getAddress(market).toLowerCase(), token: getAddress(token).toLowerCase(), startBlock };
    if ([marketChain.market, marketChain.token].some(address => /^0x0+$/.test(address)) || marketChain.market === marketChain.token ||
        !Array.isArray(providers) || providers.length !== 2 || !providers[0] || !providers[1] || providers[0] === providers[1]) {
      throw new TypeError('Invalid paid market contracts or RPC providers');
    }
  }
  const store = openLabStore({ dbPath, now, domain, epoch, identityStore, settingsForAccount, paidOnly: Boolean(payments || solana?.canSettle) || !testSpeeds, testSpeeds, seasonStartAt, marketDemo, marketPreviewAvailable, marketChain });
  const balanceReader = walletReader ?? payments;
  const walletChain = () => balanceReader?.publicConfig ? (() => {
    const { chainId, chainName, nativeSymbol, publicRpcUrl, explorer, token, symbol, decimals } = balanceReader.publicConfig();
    return { chainId, chainName, nativeSymbol, publicRpcUrl, explorer, token, symbol, decimals };
  })() : null;
  const authDB = store.identityDB, buckets = new Map();
  const trustedProxyRequest = request => Boolean(trustedProxyOrigin&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(request.socket.remoteAddress)&&request.headers.origin===trustedProxyOrigin&&request.headers['x-dollair-proxy-origin']===trustedProxyOrigin);
  const trustedProxyIdentity = request => {
    if(!trustedProxyKey||!trustedProxyRequest(request))return null;
    const raw=request.headers['x-dollair-x-identity'];if(typeof raw!=='string'||raw.length>2048)return null;
    const dot=raw.lastIndexOf('.');if(dot<1)return null;
    const payload=raw.slice(0,dot),signature=raw.slice(dot+1),expected=createHmac('sha256',Buffer.from(trustedProxyKey,'hex')).update('game-identity\\0'+payload).digest('base64url');
    if(Buffer.byteLength(signature)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))return null;
    let value;try{value=JSON.parse(Buffer.from(payload,'base64url').toString());}catch{return null;}
    if(value?.origin!==trustedProxyOrigin||typeof value.profile!=='string'||!/^\d{1,32}$/.test(value.profile)||typeof value.username!=='string'||! /^[A-Za-z0-9_]{1,15}$/.test(value.username)||!Number.isSafeInteger(value.expires)||value.expires<=now()||value.expires>now()+120000)return null;
    return {id:value.profile,username:value.username};
  };
  const cookie = token => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${cookieSecure ? '; Secure' : ''}`;
  const getToken = request => request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  // Behind the local reverse proxy the client is the last X-Forwarded-For hop; a direct peer is itself.
  const clientIp = request => {
    const remote = request.socket.remoteAddress, forwarded = request.headers['x-forwarded-for']?.split(',').at(-1)?.trim();
    return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote) && isIP(forwarded ?? '') ? forwarded : remote;
  };
  function limited(request, path) {
    const ip = clientIp(request);
    const strict = path.includes('/wallet/') || path.includes('/pay/solana/') || path.includes('/link/') || path.includes('/referral/') || path === '/api/lab/admin/challenge' || path === '/api/lab/admin/verify' || path === '/api/lab/report' || path === '/api/lab/pioneer', key = `${ip}:${strict ? 'wallet' : 'all'}`, at = now(), previous = buckets.get(key);
    const row = previous && at - previous.at < 60000 ? previous : { at, count: 0 };
    buckets.set(key, row); row.count++;
    if (buckets.size > 10000) for (const [id, value] of buckets) if (at - value.at >= 60000) buckets.delete(id);
    return row.count > (strict ? Math.min(rateLimit, 40) : rateLimit);
  }
  // owner panel and player reports (server/dollair-lab/admin.mjs); DL_ADMIN_WALLETS lists who may sign in
  const admin = createAdmin({ store, origin, cookieSecure, now, clientIp, wallets: admins ?? adminWallets(), payments, dbPath, testSpeeds });
  const send = (response, result, status = 200, token = null, headers = {}) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(token ? { 'Set-Cookie': cookie(token) } : {}), ...headers });
    response.end(JSON.stringify(result));
  };
  const codeStatus = result => result.ok ? 200 : ['REVISION_CONFLICT', 'IDEMPOTENCY_CONFLICT', 'ACCOUNT_CHANGED', 'EPOCH_MISMATCH'].includes(result.error.code) ? 409 : result.error.retryable ? 503 : 400;

  const settlingSolana = new Map();
  function signInWallet(session, challenge) {
    authDB.exec('BEGIN IMMEDIATE');
    try {
      const { network, address, intent } = challenge;
      const consumed = authDB.prepare('DELETE FROM wallet_challenges WHERE token_hash=? AND account_id=? AND message=? AND expires_at>?')
        .run(session.tokenHash, session.accountId, challenge.message, now());
      if (!consumed.changes ||
          !authDB.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND account_id=? AND expires_at>?').get(session.tokenHash, session.accountId, now())) {
        authDB.exec('ROLLBACK'); return fail('WALLET_CHALLENGE_INVALID');
      }
      const current = store.account(session.accountId), linked = store.hasWallet(session.accountId);
      const target = authDB.prepare(`SELECT a.id,a.x_id FROM accounts a WHERE a.id=(SELECT account_id FROM account_wallets WHERE network=? AND address=?)
        OR (?='robinhood' AND a.wallet=?) LIMIT 1`).get(network, address, network, address);
      const conflict = target && target.id !== current.id && (intent === 'link' || current.x_id && target.x_id !== current.x_id);
      const needsLink = !target && linked && intent !== 'link';
      if (conflict || needsLink) { authDB.exec('ROLLBACK'); return fail('WALLET_ALREADY_LINKED'); }
      const accountId = target?.id ?? current.id;
      if (!target) {
        authDB.prepare('INSERT INTO account_wallets(network,address,account_id) VALUES(?,?,?)').run(network, address, accountId);
        if (network === 'robinhood' && !current.wallet) authDB.prepare('UPDATE accounts SET wallet=? WHERE id=?').run(address, accountId);
      }
      authDB.prepare('DELETE FROM sessions WHERE token_hash=?').run(session.tokenHash);
      const replacement = store.newSession(accountId);
      store.audit(accountId, target ? 'lab.wallet.signed_in' : 'lab.wallet.linked');
      if (accountId !== current.id && !linked && !current.x_id) { store.audit(current.id, 'lab.guest.merged'); store.playerGone(current.id); }
      authDB.exec('COMMIT');
      return ok(replacement);
    } catch { authDB.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  function reconcileSolana(order) {
    if (settlingSolana.has(order.order_id)) return settlingSolana.get(order.order_id);
    const work = (async () => {
      if (order.status === 'pending' && order.tx_hash) {
        const proof = await solana.settle(order).catch(() => null);
        if (!proof) return fail('CHAIN_UNAVAILABLE', {}, true);
        if (proof.status === 'paid') return store.serial(() => store.grantOrder(order.account_id, order.order_id, proof));
        if (proof.status === 'failed') await store.serial(() => store.failSolana(order.order_id, order.tx_hash));
      }
      return store.serial(() => {
        const row = store.paymentRow(order.order_id);
        const result = { status: row.status, order: store.orderView(row), txHash: row.tx_hash };
        return ok(row.status === 'granted' ? { ...store.view(row.account_id), result } : { result });
      });
    })().finally(() => settlingSolana.delete(order.order_id));
    settlingSolana.set(order.order_id, work);
    return work;
  }

  /* On-chain shop: RPC calls run outside the store queue, every DB step inside it. */
  async function payRoute(request, response, path, input) {
    if (path === '/api/lab/pay/solana/prices') {
      if (!solana?.canCheckout || !payments) return send(response, fail('PAYMENTS_DISABLED'), 400);
      try {
        return send(response, ok(await solana.prices(await payments.prices({ fresh: true }))));
      } catch {
        return send(response, fail('SOL_PRICE_UNAVAILABLE', {}, true), 503);
      }
    }
    if (path === '/api/lab/pay/config') {
      // referralActive: the share the store pays referrers now, 0 while it does not (older store, no key, chain down)
      const referral = payments?.referral ? await payments.referral().catch(() => null) : null;
      // the contract's prices, not the catalogue's: the owner sets them; with the chain down the catalogue's stay
      const prices = payments?.prices ? await payments.prices().catch(() => null) : null;
      // ETH checkout shows an approximate amount from this rate; the order fixes the exact wei
      const ethUsd = payments?.ethUsd ? await payments.ethUsd().catch(() => null) : null;
      return send(response, ok({ ...(payments ? payments.publicConfig() : { enabled: false }), ...(prices ? { items: prices, pricesLive: true } : {}), ethUsd, referralActive: referral?.bps ?? 0, mode: payments ? 'onchain' : testSpeeds && !solana?.canSettle ? 'demo' : 'unconfigured', wallet: walletChain(), solana: solana?.publicConfig() ?? null }));
    }
    const who = await store.serial(() => { const session = store.authenticate(getToken(request), false); return session && { session, wallet: store.account(session.accountId)?.wallet ?? null }; });
    if (!who) return send(response, fail('AUTH_REQUIRED'), 401);
    const { session, wallet } = who, chain = async work => { try { return await work(); } catch { return null; } };
    const chainDown = () => send(response, fail('CHAIN_UNAVAILABLE', {}, true), 503);
    if (path === '/api/lab/pay/orders') return send(response, ok(await store.serial(() => ({ orders: store.payOrders(session.accountId), history: store.payHistory(session.accountId) }))));
    if (path === '/api/lab/pay/balance') {
      if (!balanceReader) return send(response, fail('WALLET_UNCONFIGURED'), 503);
      if (!wallet) return send(response, ok({ wallet: null, balance: null }));
      const balance = await chain(() => balanceReader.balance(wallet)); if (balance === null) return chainDown();
      return send(response, ok({ wallet, balance: balance.toString() }));
    }
    if (path === '/api/lab/pay/solana/order') {
      if (!solana?.canCheckout || !payments) return send(response, fail('PAYMENTS_DISABLED'), 400);
      if (!exact(input, ['type', 'id', 'address']) || typeof input.type !== 'string' || typeof input.id !== 'string' || !solanaAddress(input.address)) return send(response, fail('REQUEST_INVALID'), 400);
      const linked = await store.serial(() => store.wallets(session.accountId).some(w => w.network === solana.chain && w.address === input.address));
      if (!linked) return send(response, fail('WALLET_REQUIRED'), 400);
      const item = payments.item(input.type, input.id);
      if (!item) return send(response, fail('NOT_FOR_SALE'), 400);
      const live = await chain(async () => ({ amount: await payments.price(item.item), paused: await payments.paused() }));
      if (!live) return chainDown();
      if (live.paused) return send(response, fail('STORE_PAUSED', {}, true), 503);
      if (live.amount === 0n) return send(response, fail('NOT_FOR_SALE'), 400);
      if (item.type === 'shop.upgrade' && item.id === 'bot') {
        const renewable = await chain(beepRenewable);
        if (renewable === null) return chainDown();
        if (!renewable) return send(response, fail('BOT_RENEWAL_UNAVAILABLE'), 400);
      }
      const lamports = await chain(() => solana.quote(live.amount));
      if (!lamports) return send(response, fail('SOL_PRICE_UNAVAILABLE', {}, true), 503);
      const orderId = '0x' + randomBytes(32).toString('hex');
      let prepared;
      try { prepared = await solana.prepare(orderId, item, input.address, lamports); } catch { return chainDown(); }
      if (!prepared) return send(response, fail('WALLET_INVALID'), 400);
      const result = await store.serial(() => {
        if (store.authenticate(getToken(request), false)?.accountId !== session.accountId) return fail('ACCOUNT_CHANGED');
        const opened = store.openOrder(session.accountId, { orderId, type: item.type, id: item.id, item: item.item, amount: live.amount.toString(),
          chainId: 0, store: SOLANA_MEMO, fromBlock: prepared.slot, ttl: 120000, currency: 'SOL', payTo: prepared.treasury, sol: prepared });
        if (opened.ok && !opened.value.reused) opened.value.transaction = solana.unsigned(store.paymentRow(orderId));
        return opened;
      });
      return send(response, result, codeStatus(result));
    }
    if (path === '/api/lab/pay/solana/submit') {
      if (!solana?.canSettle) return send(response, fail('PAYMENTS_DISABLED'), 400);
      if (!exact(input, ['orderId', 'transaction']) || !isOrderId(input.orderId) || typeof input.transaction !== 'string' || input.transaction.length > 1024) return send(response, fail('REQUEST_INVALID'), 400);
      const accepted = await store.serial(() => {
        if (store.authenticate(getToken(request), false)?.accountId !== session.accountId) return fail('ACCOUNT_CHANGED');
        const order = store.paymentRow(input.orderId);
        if (order?.account_id !== session.accountId || order.epoch !== epoch || order.sol_cluster !== solana.cluster) return fail('ORDER_NOT_FOUND');
        const hash = solana.verifyTransaction(order, input.transaction);
        if (!hash) return fail('WALLET_SIGNATURE_INVALID');
        if (!store.attachSolana(order.order_id, hash, input.transaction)) return fail('SOL_ORDER_CLOSED');
        return ok(store.paymentRow(order.order_id));
      });
      if (!accepted.ok) return send(response, accepted, codeStatus(accepted));
      const result = await reconcileSolana(accepted.value);
      return send(response, result, codeStatus(result));
    }
    if (path === '/api/lab/pay/order') {
      if (!payments) return send(response, fail('PAYMENTS_DISABLED'), 400);
      const currency = input?.currency ?? 'USDG';
      if (!(exact(input, ['type', 'id']) || exact(input, ['type', 'id', 'currency'])) || typeof input.id !== 'string' || !['USDG', 'ETH'].includes(currency)) return send(response, fail('REQUEST_INVALID'), 400);
      if (currency === 'ETH' && !payments.ethQuote) return send(response, fail('CURRENCY_UNAVAILABLE'), 400);
      const item = payments.item(input.type, input.id); if (!item) return send(response, fail('ITEM_NOT_FOUND'), 400);
      // Paying needs a wallet-signed account: a guest cookie can be lost, a purchase must not be.
      if (!wallet) return send(response, fail('WALLET_REQUIRED'), 400);
      const onChain = await chain(async () => ({ price: await payments.price(item.item), paused: await payments.paused(), head: await payments.head(), referral: payments.referral ? await payments.referral() : null }));
      if (!onChain) return chainDown();
      if (onChain.paused) return send(response, fail('STORE_PAUSED', {}, true), 503);
      // the owner sets prices in the contract: the order takes the price it holds now, 0 means not for sale
      if (onChain.price === 0n) return send(response, fail('NOT_FOR_SALE'), 400);
      // E04 (26.10.2026): a new Beep's care runs out after its included days, so it is sold only while care can be renewed
      if (item.type === 'shop.upgrade' && item.id === 'bot') {
        const renewable = await chain(beepRenewable);
        if (renewable === null) return chainDown();
        if (!renewable) return send(response, fail('BOT_RENEWAL_UNAVAILABLE'), 400);
      }
      // ETH: the USDG price at the market rate, sent straight to the store's treasury
      const eth = currency === 'ETH' ? await chain(async () => ({ ...(await payments.ethQuote(onChain.price)), payTo: await payments.treasury() })) : null;
      if (currency === 'ETH' && !eth) return chainDown();
      const result = await store.serial(() => store.openOrder(session.accountId, { orderId: '0x' + randomBytes(32).toString('hex'), type: item.type, id: item.id, item: item.item,
        amount: onChain.price.toString(), chainId: payments.config.chainId, store: payments.config.store, fromBlock: Math.max(0, onChain.head - 2), ttl: eth ? ETH_ORDER_TTL_MS : ORDER_TTL_MS, referrals: !eth && Boolean(onChain.referral),
        currency, wei: eth ? eth.wei.toString() : null, payTo: eth ? eth.payTo : null }));
      // an invited player's order goes with the server's signature naming the referrer the contract pays
      const order = result.ok ? result.value.order : null;
      if (order?.referrer && onChain.referral) order.referral = { referrer: order.referrer, signature: await payments.referralSignature(order.id, order.referrer) };
      return send(response, result, codeStatus(result));
    }
    if (path === '/api/lab/pay/confirm') {
      if (!exact(input, ['orderId', 'txHash']) || !isOrderId(input.orderId) || !(input.txHash === null || isTxHash(input.txHash))) return send(response, fail('REQUEST_INVALID'), 400);
      const order = await store.serial(() => {
        const found = store.paymentRow(input.orderId); if (!found || found.account_id !== session.accountId || found.epoch !== epoch) return null;
        if (found.currency === 'SOL') return input.txHash === null ? found : null;
        if (input.txHash) store.attachTx(session.accountId, input.orderId, input.txHash.toLowerCase());
        return store.paymentRow(input.orderId);
      });
      if (!order) return send(response, fail('ORDER_NOT_FOUND'), 404);
      if (order.currency === 'SOL') {
        if (!solana?.canSettle || order.sol_cluster !== solana.cluster) return send(response, fail('CHAIN_UNAVAILABLE', {}, true), 503);
        const result = await reconcileSolana(order);
        return send(response, result, codeStatus(result));
      }
      if (!payments) return send(response, fail('PAYMENTS_DISABLED'), 400);
      if (order.status !== 'pending') return send(response, await store.serial(() => ok({ ...store.view(session.accountId), result: { status: order.status, order: store.orderView(order) } })));
      const proof = await chain(() => payments.find(order)); if (!proof) return chainDown();
      if (proof.status !== 'paid') {
        if (proof.status === 'failed') await store.serial(() => store.attachTx(session.accountId, order.order_id, null));
        // E05: only a payment found on chain renews the order's hold on a limited item
        if (proof.status === 'confirming') await store.serial(() => store.holdOrder(session.accountId, order.order_id));
        return send(response, ok({ result: { status: proof.status, confirmations: proof.confirmations ?? 0, needed: payments.config.confirmations, txHash: proof.txHash ?? order.tx_hash } }));
      }
      const result = await store.serial(() => store.grantOrder(session.accountId, order.order_id, proof));
      return send(response, result, codeStatus(result));
    }
  }

  async function beepRenewable() {
    for (const service of BOT_CARE) {
      const item = payments.item('shop.upgrade', service.id);
      if (item && await payments.price(item.item) > 0n) return true;
    }
    return false;
  }

  const server = http.createServer(async (request, response) => {
    let url;
    try { url = new URL(request.url, 'http://loopback'); }
    catch { return send(response, fail('REQUEST_INVALID'), 400); }
    const path = url.pathname;
    try {
      if (limited(request, path)) return send(response, fail('RATE_LIMIT', {}, true), 429);
      if (!['GET', 'POST'].includes(request.method)) return send(response, fail('METHOD_NOT_ALLOWED'), 405);
      if (request.method === 'GET' && path === '/api/lab/health') return send(response, ok({ status: 'ready', epoch, schema: 2 }));
      const post = request.method === 'POST';
      const requestOrigin=trustedProxyRequest(request)?trustedProxyOrigin:origin;
      if (post && (request.headers.origin !== requestOrigin || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '') || request.headers['sec-fetch-site'] === 'cross-site')) return send(response, fail('ORIGIN_REJECTED'), 403);
      if (!post && (request.headers['sec-fetch-site'] === 'cross-site' || request.headers.origin && request.headers.origin !== requestOrigin)) return send(response, fail('ORIGIN_REJECTED'), 403);
      const route = post ? ['/api/lab/command', '/api/lab/presence', '/api/lab/logout', '/api/lab/wallet/challenge', '/api/lab/wallet/verify', '/api/lab/wallet/solana/challenge', '/api/lab/wallet/solana/verify', '/api/lab/link/create', '/api/lab/link/claim', '/api/lab/referral/bind', '/api/lab/profile', '/api/lab/pay/order', '/api/lab/pay/confirm', '/api/lab/pay/solana/order', '/api/lab/pay/solana/submit', '/api/lab/report', ...admin.POST].includes(path)
        : ['/api/lab/session', '/api/lab/state', '/api/lab/wallet/config', '/api/lab/pay/config', '/api/lab/pay/solana/prices', '/api/lab/pay/orders', '/api/lab/pay/balance', '/api/lab/boards', '/api/lab/raids', '/api/lab/pioneer', ...admin.GET].includes(path) || marketDemo && path === '/api/lab/market';
      if (!route) return send(response, fail('NOT_FOUND'), 404);
      let input;
      if (post) {
        let bytes = 0; const chunks = [];
        for await (const chunk of request) { bytes += chunk.length; if (bytes > MAX_BODY_BYTES) return send(response, fail('REQUEST_TOO_LARGE'), 413); chunks.push(chunk); }
        try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); canonical(input); } catch { return send(response, fail('REQUEST_INVALID'), 400); }
      }
      if (path === '/api/lab/wallet/config') return send(response, ok({ enabled: Boolean(walletProjectId && walletChain()), projectId: walletProjectId, chain: walletChain(), ...(solana ? { solana: solana.publicConfig() } : {}) }));
      if (path === '/api/lab/pioneer') {
        const account = await store.serial(() => {
          const session = store.authenticate(getToken(request), false);
          return session && store.account(session.accountId);
        });
        if (!account) return send(response, fail('AUTH_REQUIRED'), 401);
        if (!pioneerPass) return send(response, ok({ holder: false, lights: false }));
        try {
          return send(response, ok(await pioneerPass.status(account.wallet, now())));
        } catch {
          return send(response, fail('CHAIN_UNAVAILABLE', {}, true), 503);
        }
      }
      if (path.startsWith('/api/lab/pay/')) return await payRoute(request, response, path, input);
      if (path.startsWith('/api/lab/admin/')) return await store.serial(() => { const [result, status, headers] = admin.route(request, path, input); send(response, result, status, null, headers); });
      await store.serial(async () => {
        let session = store.authenticate(getToken(request), false);
        const xIdentity=path==='/api/lab/session'?trustedProxyIdentity(request):null;
        if(xIdentity&&(!session||store.account(session.accountId)?.x_id!==xIdentity.id)){
          const previous=session;session=store.authenticateX(xIdentity.id,xIdentity.username,previous);
          if(!session)return send(response,fail('AUTH_REQUIRED'),401);
          if(previous&&previous.accountId!==session.accountId)store.revokePresence(previous);
        }
        if(!session&&path==='/api/lab/session'&&!xIdentity)session=store.authenticate(getToken(request),true);
        if (!session) return send(response, fail('AUTH_REQUIRED'), 401);
        if (path === '/api/lab/session' || path === '/api/lab/state') {
          const result = store.session(session); return send(response, result, codeStatus(result), session.token);
        }
        if (path === '/api/lab/market') {
          const entries = [...url.searchParams];
          const before = entries.length === 1 && entries[0][0] === 'before' && /^[1-9][0-9]{0,15}$/.test(entries[0][1]) ? Number(entries[0][1]) : null;
          if (entries.length && !Number.isSafeInteger(before)) return send(response, fail('REQUEST_INVALID'), 400);
          const result = store.marketView(session.accountId, before); return send(response, result, codeStatus(result));
        }
        if (path === '/api/lab/command' || path === '/api/lab/presence') {
          const result = store.mutate(session, path.endsWith('presence') ? 'presence' : 'command', input); return send(response, result, codeStatus(result));
        }
        if (path === '/api/lab/logout') {
          if (!exact(input, [])) return send(response, fail('REQUEST_INVALID'), 400);
          const settled = store.session(session); if (!settled.ok) return send(response, settled, codeStatus(settled));
          store.revokePresence(session);
          authDB.prepare('DELETE FROM sessions WHERE token_hash=?').run(session.tokenHash);
          const guest = store.authenticate(null, true), result = store.session(guest);
          return send(response, result, codeStatus(result), guest.token);
        }
        if (path === '/api/lab/link/create') {
          if (!exact(input, [])) return send(response, fail('REQUEST_INVALID'), 400);
          return send(response, ok(store.linkCreate(session.accountId)));
        }
        if (path === '/api/lab/referral/bind') {
          if (!exact(input, ['code']) || typeof input.code !== 'string' || !/^[A-Z2-9]{8}$/.test(input.code)) return send(response, fail('REF_CODE_INVALID'), 400);
          const result = store.referralBind(session.accountId, input.code); return send(response, result, codeStatus(result));
        }
        if (path === '/api/lab/report') { const result = admin.report(request, session.accountId, input); return send(response, result, result.ok ? 200 : result.error.code === 'RATE_LIMIT' ? 429 : 400); }
        if (path === '/api/lab/boards') { const result = store.boards(session.accountId); return send(response, result, codeStatus(result)); }
        if (path === '/api/lab/raids') { const result = store.raids(session.accountId); return send(response, result, codeStatus(result)); }
        if (path === '/api/lab/profile') {
          if (!exact(input, ['nick', 'hidden'])) return send(response, fail('REQUEST_INVALID'), 400);
          const result = store.profileSet(session.accountId, input); return send(response, result, codeStatus(result));
        }
        if (path === '/api/lab/link/claim') {
          if (!exact(input, ['code']) || typeof input.code !== 'string' || !/^[A-Z2-9]{8}$/.test(input.code)) return send(response, fail('LINK_CODE_INVALID'), 400);
          const accountId = store.linkTake(input.code);
          if (!accountId) return send(response, fail('LINK_CODE_INVALID'), 400);
          if (accountId === session.accountId) { const result = store.session(session); return send(response, result, codeStatus(result)); }
          const settled = store.session(session); if (!settled.ok) return send(response, settled, codeStatus(settled));
          authDB.exec('BEGIN IMMEDIATE');
          let replacement;
          try {
            authDB.prepare('DELETE FROM sessions WHERE token_hash=?').run(session.tokenHash);
            replacement = store.newSession(accountId); store.audit(accountId, 'lab.link.claimed');
            // the guest this browser leaves behind was an existing player, not a new visit (tools/server/analytics.mjs)
            if (!store.hasWallet(session.accountId)) { store.audit(session.accountId, 'lab.guest.merged'); store.playerGone(session.accountId); }
            authDB.exec('COMMIT');
          } catch { authDB.exec('ROLLBACK'); return send(response, fail('SERVER_UNAVAILABLE', {}, true), 503); }
          store.revokePresence(session);
          const result = store.session(replacement); return send(response, result, codeStatus(result), replacement.token);
        }
        if (path === '/api/lab/wallet/challenge' || path === '/api/lab/wallet/solana/challenge') {
          const isSol = path.includes('/solana/'), keys = isSol ? ['address', 'chain', 'intent'] : ['address', 'chainId'];
          const intent = input?.intent ?? 'sign-in';
          if (!(exact(input, keys) || !isSol && exact(input, [...keys, 'intent'])) || !['sign-in', 'link'].includes(intent) ||
              (!isSol && (!Number.isSafeInteger(input.chainId) || input.chainId < 1 || input.chainId > 2147483647))) return send(response, fail('REQUEST_INVALID'), 400);
          if (isSol && (!solana || input.chain !== solana.chain)) return send(response, fail('WALLET_NETWORK_UNAVAILABLE'), 400);
          let address;
          try { address = isSol ? (solanaAddress(input.address) ? input.address : null) : getAddress(input.address); } catch {}
          if (!address) return send(response, fail('WALLET_INVALID'), 400);
          const at = now(), expiry = at + 300000, nonce = randomBytes(16).toString('hex');
          const chainId = isSol ? solana.chain : input.chainId, network = isSol ? solana.chain : 'robinhood';
          const action = intent === 'link' ? 'Link this wallet to your current DOLLAIR account.' : 'Sign in to DOLLAIR.';
          const message = `${new URL(requestOrigin).host} wants you to sign in with your ${isSol ? 'Solana' : 'Ethereum'} account:\n${address}\n\n${action} This signature does not authorize a transaction or payment.\n\nURI: ${requestOrigin}/\nVersion: 1\nChain ID: ${chainId}\nNonce: ${nonce}\nIssued At: ${new Date(at).toISOString()}\nExpiration Time: ${new Date(expiry).toISOString()}\nRequest ID: ${session.accountId}`;
          authDB.prepare(`INSERT INTO wallet_challenges VALUES(?,?,?,?,?,?,?) ON CONFLICT(token_hash) DO UPDATE SET account_id=excluded.account_id,
            network=excluded.network,address=excluded.address,intent=excluded.intent,message=excluded.message,expires_at=excluded.expires_at`)
            .run(session.tokenHash, session.accountId, network, isSol ? address : address.toLowerCase(), intent, message, expiry);
          return send(response, ok({ message }));
        }
        if (path === '/api/lab/wallet/verify' || path === '/api/lab/wallet/solana/verify') {
          const network = path.includes('/solana/') ? solana?.chain : 'robinhood';
          if (!exact(input, ['message', 'signature']) || typeof input.message !== 'string' || typeof input.signature !== 'string' || input.signature.length > 512) return send(response, fail('REQUEST_INVALID'), 400);
          const challenge = authDB.prepare('SELECT * FROM wallet_challenges WHERE token_hash=?').get(session.tokenHash);
          if (!challenge || challenge.network !== network || challenge.account_id !== session.accountId || challenge.expires_at <= now() || challenge.message !== input.message) return send(response, fail('WALLET_CHALLENGE_INVALID'), 400);
          let verified = false;
          try { verified = network === 'robinhood' ? verifyMessage(input.message, input.signature).toLowerCase() === challenge.address : verifySolana(challenge.address, input.message, input.signature); } catch {}
          if (!verified) return send(response, fail('WALLET_SIGNATURE_INVALID'), 400);
          const settled = store.session(session); if (!settled.ok) return send(response, settled, codeStatus(settled));
          const signedIn = signInWallet(session, challenge);
          if (!signedIn.ok) return send(response, signedIn, signedIn.error.code === 'WALLET_ALREADY_LINKED' ? 409 : codeStatus(signedIn));
          const replacement = signedIn.value;
          store.revokePresence(session);
          const result = store.session(replacement); return send(response, result, codeStatus(result), replacement.token);
        }
        // a listed route without a handler must still answer, never leave the request open until the timeout
        return send(response, fail('NOT_FOUND'), 404);
      });
    } catch (error) { admin.serverError(path, error); if (!response.headersSent) send(response, fail('SERVER_UNAVAILABLE', {}, true), 503); else response.end(); }
  });
  server.requestTimeout = 30000; server.headersTimeout = 15000;
  // $DOLLAIR blocks close on schedule even when nobody sends a request.
  const blocks = poolTimer ? setInterval(() => { store.serial(() => store.poolSweep()).catch(() => {}); }, POOL.blockSeconds * 250) : null;
  blocks?.unref();
  let solanaScan = null, solanaCursor = 0;
  const solanaTimer = solana?.canSettle ? setInterval(() => {
    if (solanaScan) return;
    solanaScan = store.serial(() => store.pendingSolana(solana.cluster, solanaCursor, 8)).then(async orders => {
      solanaCursor = orders.length === 8 ? orders.at(-1).cursor : 0;
      await Promise.allSettled(orders.map(reconcileSolana));
    }).catch(() => {}).finally(() => { solanaScan = null; });
  }, 6000) : null;
  solanaTimer?.unref();
  let marketScan = null, marketTimer = null, marketScanPending = null, closing = false;
  if (marketChain) {
    const ledger = store.paidMarket;
    const read = createMarketFinalizedReader(marketSettlement.providers, marketChain, ledger);
    const deliverBuyers = buyers => {
      for (const buyer of buyers) {
        try { ledger.deliverPending(buyer); }
        catch (error) { admin.serverError('/internal/market-delivery', error); }
      }
    };
    marketScan = () => {
      if (closing) return Promise.resolve(false);
      marketScanPending ??= (async () => {
        await store.serial(() => deliverBuyers(ledger.readyBuyers()));
        if (closing) return false;
        const from = ledger.cursor(), range = await read(from);
        if (!range || closing) return false;
        return store.serial(() => {
          const buyers = ledger.applyRange(from, range.through, range.endHash, range.events);
          if (!buyers) return false;
          deliverBuyers(buyers);
          return true;
        });
      })().finally(() => { marketScanPending = null; });
      return marketScanPending;
    };
    if (marketSettlement.pollMs !== false) {
      marketTimer = setInterval(() => marketScan().catch(error => admin.serverError('/internal/market-settlement', error)), marketSettlement.pollMs ?? 10000);
      marketTimer.unref();
    }
  }
  let closePending;
  const close = () => closePending ??= (async () => {
    closing = true; clearInterval(blocks); clearInterval(marketTimer); clearInterval(solanaTimer);
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await marketScanPending?.catch(() => {});
    await solanaScan;
    store.close();
  })();
  return { server, store, admin, epoch, cookieName, marketScan, close };
}
export async function startLabServer(options = {}) {
  if (options.marketDemo && !['127.0.0.1', '::1', 'localhost'].includes(options.host ?? '127.0.0.1')) throw new TypeError('Demo market must bind to loopback');
  const domain = options.domain ?? await import('../../src/dollair-lab/domain.js');
  // DL_PAY_* switches the shop to on-chain USDG (see server/dollair-lab/payments.mjs).
  const config = options.payments === undefined ? paymentConfig() : null;
  const payments = options.payments !== undefined ? options.payments : config && createPayments({ config, catalogue: domain.catalogue });
  // Reuse an injected payment reader/provider; do not replace it with a second RPC connection.
  const readerConfig = options.walletReader === undefined && !payments ? walletConfig() : null;
  const walletReader = options.walletReader !== undefined ? options.walletReader : payments ?? (readerConfig && createWalletReader({ config: readerConfig }));
  const walletProjectId = options.walletProjectId !== undefined ? options.walletProjectId : walletConnectProjectId();
  const pioneerPass = options.pioneerPass === undefined ? createPioneerPass({ chain: walletReader?.config }) : options.pioneerPass;
  const solConfig = options.solana === undefined && !options.marketDemo ? solanaConfig() : null;
  const solana = options.solana !== undefined ? options.solana : solConfig && createSolana({ config: solConfig, catalogue: domain.catalogue });
  const runtime = createLabServer({ ...options, domain, payments, walletReader, walletProjectId, pioneerPass, solana });
  try { await new Promise((resolve, reject) => { runtime.server.once('error', reject); runtime.server.listen(options.port ?? Number(process.env.DL_LAB_PORT ?? 18948), options.host ?? '127.0.0.1', resolve); }); }
  catch (error) { await runtime.close(); throw error; }
  return runtime;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const marketDemo = process.env.DL_MARKET_DEMO === '1';
  if (marketDemo && !process.env.DL_LAB_DB_PATH) throw new Error('Set DL_LAB_DB_PATH to a dedicated demo market database');
  const runtime = await startLabServer({ dbPath: process.env.DL_LAB_DB_PATH ?? './work/dollair-lab/lab.sqlite', origin: process.env.DL_LAB_ORIGIN ?? 'http://127.0.0.1:18948', testSpeeds: process.env.DL_TEST_SPEEDS === '1', marketDemo });
  process.stdout.write(`DOLLAIR lab API ${runtime.epoch} loopback:${runtime.server.address().port}\n`);
  for (const event of ['SIGINT', 'SIGTERM']) process.on(event, async () => { await runtime.close(); process.exit(0); });
}
