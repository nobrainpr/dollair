import { getAddress } from 'ethers';
import { marketAssetHash } from './market-chain.mjs';
import { STORE_MAX, marketableWarehouseItem } from '../../src/dollair-lab/warehouse.js';

const int = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const hash = value => typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value);
const address = value => getAddress(value).toLowerCase();
const limit = (1n << 256n) - 1n;
const invalid = code => { throw Object.assign(new Error(code), { code }); };

// These methods are in-process only. The primary-issuance service must establish provenance before recording a grant.
export function createPaidMarketLedger({ db, epoch, chain, account, deliver }) {
  const { chainId, market, token, startBlock } = chain;
  const scope = [chainId, market];
  db.exec(`
    CREATE TABLE IF NOT EXISTS lab_market_cursor (
      chain_id INTEGER NOT NULL, market TEXT NOT NULL, token TEXT NOT NULL, epoch TEXT NOT NULL,
      start_block INTEGER NOT NULL, next_block INTEGER NOT NULL, previous_hash TEXT,
      PRIMARY KEY(chain_id,market)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lab_market_grants (
      epoch TEXT NOT NULL, id TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id), item TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND ${STORE_MAX}),
      available INTEGER NOT NULL CHECK(available BETWEEN 0 AND quantity), PRIMARY KEY(epoch,id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lab_market_listings (
      chain_id INTEGER NOT NULL, market TEXT NOT NULL, id TEXT NOT NULL, epoch TEXT NOT NULL, grant_id TEXT NOT NULL,
      seller TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND ${STORE_MAX}), amount TEXT NOT NULL,
      asset_hash TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','sold','cancelled')), PRIMARY KEY(chain_id,market,id),
      FOREIGN KEY(epoch,grant_id) REFERENCES lab_market_grants(epoch,id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lab_market_quotes (
      chain_id INTEGER NOT NULL, market TEXT NOT NULL, listing_id TEXT NOT NULL, buyer TEXT NOT NULL,
      buyer_id TEXT NOT NULL REFERENCES accounts(id), issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      signer_version INTEGER NOT NULL CHECK(signer_version>0), CHECK(expires_at-issued_at BETWEEN 1 AND 300),
      PRIMARY KEY(chain_id,market,listing_id,buyer,issued_at,signer_version),
      FOREIGN KEY(chain_id,market,listing_id) REFERENCES lab_market_listings(chain_id,market,id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lab_market_deliveries (
      chain_id INTEGER NOT NULL, market TEXT NOT NULL, listing_id TEXT NOT NULL, epoch TEXT NOT NULL,
      buyer_id TEXT NOT NULL REFERENCES accounts(id), item TEXT NOT NULL, quantity INTEGER NOT NULL,
      remaining INTEGER NOT NULL CHECK(remaining BETWEEN 0 AND quantity),
      tx_hash TEXT NOT NULL, log_index INTEGER NOT NULL, block_number INTEGER NOT NULL, block_hash TEXT NOT NULL,
      PRIMARY KEY(chain_id,market,listing_id), UNIQUE(chain_id,tx_hash,log_index),
      FOREIGN KEY(chain_id,market,listing_id) REFERENCES lab_market_listings(chain_id,market,id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS lab_market_inbox ON lab_market_deliveries(epoch,buyer_id) WHERE remaining>0;
  `);
  const stream = db.prepare('SELECT * FROM lab_market_cursor WHERE chain_id=? AND market=?');
  db.prepare(`INSERT INTO lab_market_cursor(chain_id,market,token,epoch,start_block,next_block) VALUES(?,?,?,?,?,?)
    ON CONFLICT(chain_id,market) DO NOTHING`).run(...scope, token, epoch, startBlock, startBlock);
  const existing = stream.get(...scope);
  if (existing.token !== token || existing.epoch !== epoch || existing.start_block !== startBlock) invalid('MARKET_STREAM_CHANGED');

  const transaction = work => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const cursor = () => {
    const row = stream.get(...scope);
    return { nextBlock: row.next_block, previousHash: row.previous_hash };
  };
  const walletOf = id => {
    const wallet = account(id)?.wallet;
    if (!wallet) invalid('MARKET_WALLET_REQUIRED');
    return address(wallet);
  };
  const grant = db.prepare('SELECT * FROM lab_market_grants WHERE epoch=? AND id=?');
  const listing = db.prepare(`SELECT l.*,g.account_id AS seller_id,g.item FROM lab_market_listings l
    JOIN lab_market_grants g ON g.epoch=l.epoch AND g.id=l.grant_id WHERE l.chain_id=? AND l.market=? AND l.id=?`);
  const quoteAt = db.prepare(`SELECT * FROM lab_market_quotes WHERE chain_id=? AND market=? AND listing_id=? AND buyer=?
    AND issued_at<=? AND expires_at>? ORDER BY issued_at DESC,signer_version DESC LIMIT 1`);
  const makeQuote = (lot, quote) => ({ listingId: lot.id, assetHash: lot.asset_hash, seller: lot.seller, buyer: quote.buyer,
    amount: lot.amount, issuedAt: quote.issued_at, expiresAt: quote.expires_at, signerVersion: quote.signer_version });
  function findQuote(id, seller, buyer, at) {
    const lot = listing.get(...scope, id);
    if (lot?.seller !== seller) return null;
    const quote = quoteAt.get(...scope, id, buyer, at, at);
    return quote ? makeQuote(lot, quote) : null;
  }

  function recordGrant({ grantId, accountId, item, quantity }) {
    if (typeof grantId !== 'string' || !/^[a-zA-Z0-9._:-]{8,128}$/.test(grantId) || !marketableWarehouseItem(item) || !int(quantity, 1) || quantity > STORE_MAX) invalid('MARKET_INVALID_GRANT');
    walletOf(accountId);
    return transaction(() => {
      const prior = grant.get(epoch, grantId);
      if (prior) {
        if (prior.account_id !== accountId || prior.item !== item || prior.quantity !== quantity) invalid('MARKET_GRANT_CONFLICT');
        return false;
      }
      db.prepare('INSERT INTO lab_market_grants(epoch,id,account_id,item,quantity,available) VALUES(?,?,?,?,?,?)')
        .run(epoch, grantId, accountId, item, quantity, quantity);
      return true;
    });
  }
  function reserve({ id, grantId, accountId, quantity, amount }) {
    if (!hash(id) || /^0x0+$/.test(id) || !int(quantity, 1) || quantity > STORE_MAX ||
        typeof amount !== 'string' || !/^[1-9][0-9]{0,77}$/.test(amount) || BigInt(amount) > limit) invalid('MARKET_INVALID_LOT');
    return transaction(() => {
      const stock = grant.get(epoch, grantId), seller = walletOf(accountId);
      const prior = listing.get(...scope, id);
      if (prior) {
        if (prior.grant_id !== grantId || prior.seller !== seller || prior.quantity !== quantity || prior.amount !== amount) invalid('MARKET_LOT_CONFLICT');
        return false;
      }
      if (!stock || stock.account_id !== accountId || stock.available < quantity) invalid('MARKET_STOCK_UNAVAILABLE');
      db.prepare('UPDATE lab_market_grants SET available=available-? WHERE epoch=? AND id=?').run(quantity, epoch, grantId);
      db.prepare(`INSERT INTO lab_market_listings(chain_id,market,id,epoch,grant_id,seller,quantity,amount,asset_hash,status)
        VALUES(?,?,?,?,?,?,?,?,?,'open')`).run(...scope, id, epoch, grantId, seller, quantity, amount, marketAssetHash(stock.item, quantity));
      return true;
    });
  }
  function reserveQuote({ id, buyerId, issuedAt, expiresAt, signerVersion }) {
    if (!int(issuedAt) || !int(expiresAt) || expiresAt - issuedAt < 1 || expiresAt - issuedAt > 300 || !int(signerVersion, 1)) invalid('MARKET_INVALID_QUOTE');
    return transaction(() => {
      const lot = listing.get(...scope, id), buyer = walletOf(buyerId);
      if (lot?.status !== 'open' || lot.seller === buyer || lot.seller_id === buyerId) invalid('MARKET_LISTING_UNAVAILABLE');
      const prior = quoteAt.get(...scope, id, buyer, issuedAt, issuedAt);
      if (prior && prior.signer_version === signerVersion) return makeQuote(lot, prior);
      db.prepare(`INSERT INTO lab_market_quotes(chain_id,market,listing_id,buyer,buyer_id,issued_at,expires_at,signer_version)
        VALUES(?,?,?,?,?,?,?,?)`).run(...scope, id, buyer, buyerId, issuedAt, expiresAt, signerVersion);
      return makeQuote(lot, { buyer, issued_at: issuedAt, expires_at: expiresAt, signer_version: signerVersion });
    });
  }

  const deliverable = `FROM lab_market_deliveries d
    LEFT JOIN lab_states s ON s.account_id=d.buyer_id AND s.epoch=d.epoch
    WHERE d.epoch=? AND d.remaining>0 AND CASE WHEN s.body IS NULL THEN 1
      WHEN json_valid(s.body) THEN COALESCE(json_extract(s.body,'$.store."'||d.item||'"'),0)<${STORE_MAX}
      ELSE 0 END`;
  const nextDeliveries = db.prepare(`SELECT d.* ${deliverable} AND d.buyer_id=? ORDER BY d.rowid LIMIT 20`);
  const updateDelivery = db.prepare('UPDATE lab_market_deliveries SET remaining=remaining-? WHERE chain_id=? AND market=? AND listing_id=?');
  const pendingBuyers = db.prepare(`SELECT d.buyer_id ${deliverable} GROUP BY d.buyer_id ORDER BY MIN(d.rowid) LIMIT 25`);
  function deliverPending(buyerId) {
    if (!nextDeliveries.get(epoch, buyerId)) return;
    transaction(() => {
      for (const row of nextDeliveries.all(epoch, buyerId)) {
        const count = deliver(buyerId, row.item, row.remaining);
        if (!int(count) || count > row.remaining) invalid('MARKET_INVALID_DELIVERY');
        if (count) updateDelivery.run(count, row.chain_id, row.market, row.listing_id);
      }
    });
  }
  function applyRange(from, through, endHash, events) {
    return transaction(() => {
      const current = cursor();
      if (current.nextBlock !== from.nextBlock || current.previousHash !== from.previousHash) return false;
      if (!int(through, from.nextBlock) || through === Number.MAX_SAFE_INTEGER || !hash(endHash)) invalid('MARKET_RANGE_INVALID');
      const buyers = new Set();
      for (const event of events) {
        const lot = listing.get(...scope, event.listingId);
        if (event.name === 'Cancelled' && lot?.seller !== event.seller) continue;
        if (!lot || lot.status !== 'open' || lot.seller !== event.seller) invalid('MARKET_EVENT_CONFLICT');
        if (event.name === 'Cancelled') {
          db.prepare("UPDATE lab_market_listings SET status='cancelled' WHERE chain_id=? AND market=? AND id=?").run(...scope, lot.id);
          db.prepare('UPDATE lab_market_grants SET available=available+? WHERE epoch=? AND id=?').run(lot.quantity, epoch, lot.grant_id);
          continue;
        }
        const q = event.name === 'Filled' && quoteAt.get(...scope, lot.id, event.buyer, event.timestamp, event.timestamp);
        if (!q || event.amount !== lot.amount || event.assetHash !== lot.asset_hash ||
            !int(event.blockNumber, from.nextBlock) || event.blockNumber > through || !int(event.logIndex) ||
            !hash(event.txHash) || !hash(event.blockHash)) invalid('MARKET_FILL_CONFLICT');
        db.prepare("UPDATE lab_market_listings SET status='sold' WHERE chain_id=? AND market=? AND id=?").run(...scope, lot.id);
        db.prepare(`INSERT INTO lab_market_deliveries(chain_id,market,listing_id,epoch,buyer_id,item,quantity,remaining,
          tx_hash,log_index,block_number,block_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(...scope, lot.id, epoch, q.buyer_id, lot.item, lot.quantity, lot.quantity, event.txHash, event.logIndex, event.blockNumber, event.blockHash);
        buyers.add(q.buyer_id);
      }
      db.prepare('UPDATE lab_market_cursor SET next_block=?,previous_hash=? WHERE chain_id=? AND market=?').run(through + 1, endHash, ...scope);
      return [...buyers];
    });
  }

  return { cursor, recordGrant, reserve, reserveQuote, findQuote, applyRange, deliverPending,
    readyBuyers: () => pendingBuyers.all(epoch).map(row => row.buyer_id),
    hasListing: (id, seller) => listing.get(...scope, id)?.seller === seller };
}
