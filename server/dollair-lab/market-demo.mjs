import { exact, fail, ok, secret } from './protocol.mjs';
import { STORE_MAX, marketableWarehouseItem, storeAdd, storeTake } from '../../src/dollair-lab/warehouse.js';
const DAY = 86_400_000;
const MAX_OPEN = 20;
const MAX_DAILY = 60;
const PAGE_SIZE = 50;
const INITIAL_CENTS = 50_000;
const MAX_PRICE_CENTS = 1_000_000;
const MAX_BALANCE_CENTS = 1_000_000_000_000;
const int = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const listingId = id => typeof id === 'string' && /^0x[0-9a-f]{64}$/.test(id);

// All commands run in the same write transaction as the caller's gameplay receipt and state.
export function createDemoMarket({ db, epoch, account, load, save }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lab_market_demo_wallets (
      epoch TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id),
      balance_cents INTEGER NOT NULL CHECK(balance_cents BETWEEN 0 AND ${MAX_BALANCE_CENTS}), PRIMARY KEY(epoch, account_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lab_market_demo_listings (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, epoch TEXT NOT NULL,
      seller TEXT NOT NULL REFERENCES accounts(id), buyer TEXT REFERENCES accounts(id), item TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND ${STORE_MAX}),
      price_cents INTEGER NOT NULL CHECK(price_cents BETWEEN 1 AND ${MAX_PRICE_CENTS}),
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
      status TEXT NOT NULL CHECK(status IN ('open','sold','cancelled','expired')), closed_at INTEGER,
      CHECK(buyer IS NULL OR buyer <> seller), CHECK((buyer IS NOT NULL) = (status = 'sold')),
      CHECK((closed_at IS NULL) = (status = 'open'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS lab_market_demo_feed ON lab_market_demo_listings(epoch, status, seq DESC);
    CREATE INDEX IF NOT EXISTS lab_market_demo_seller ON lab_market_demo_listings(epoch, seller, created_at DESC);
    CREATE INDEX IF NOT EXISTS lab_market_demo_open_seller ON lab_market_demo_listings(epoch, seller, seq DESC) WHERE status='open';
    CREATE INDEX IF NOT EXISTS lab_market_demo_expiry ON lab_market_demo_listings(epoch, expires_at) WHERE status='open';
    CREATE INDEX IF NOT EXISTS lab_market_demo_history ON lab_market_demo_listings(epoch, seller, seq DESC);
    CREATE INDEX IF NOT EXISTS lab_market_demo_buyer ON lab_market_demo_listings(epoch, buyer, seq DESC) WHERE buyer IS NOT NULL;
  `);

  const fetch = db.prepare('SELECT * FROM lab_market_demo_listings WHERE id=? AND epoch=?');
  const sellerLots = db.prepare("SELECT * FROM lab_market_demo_listings WHERE epoch=? AND seller=? AND status='open' ORDER BY seq DESC");
  const expire = db.prepare("UPDATE lab_market_demo_listings SET status='expired',closed_at=expires_at WHERE epoch=? AND seller=? AND status='open' AND expires_at<=?");
  const expiredBatch = db.prepare(`UPDATE lab_market_demo_listings SET status='expired',closed_at=expires_at WHERE seq IN (
    SELECT seq FROM lab_market_demo_listings WHERE epoch=? AND status='open' AND expires_at<=? ORDER BY expires_at LIMIT 200
  )`);
  const close = db.prepare("UPDATE lab_market_demo_listings SET status=?,buyer=?,closed_at=? WHERE id=? AND epoch=? AND status='open' AND expires_at>?");
  const cachedBalance = db.prepare('SELECT balance_cents FROM lab_market_demo_wallets WHERE epoch=? AND account_id=?');
  const setBalance = db.prepare(`INSERT INTO lab_market_demo_wallets(epoch,account_id,balance_cents) VALUES(?,?,?)
    ON CONFLICT(epoch,account_id) DO UPDATE SET balance_cents=excluded.balance_cents`);
  const balance = id => cachedBalance.get(epoch, id)?.balance_cents ?? INITIAL_CENTS;
  const reserved = rows => {
    const totals = Object.create(null);
    for (const row of rows) totals[row.item] = (totals[row.item] ?? 0) + row.quantity;
    return totals;
  };
  const heldAt = (id, at) => reserved(sellerLots.all(epoch, id).filter(row => row.expires_at > at));
  const summary = (row, id, at) => ({
    id: row.id, item: row.item, quantity: row.quantity, priceCents: row.price_cents,
    status: row.status === 'open' && row.expires_at <= at ? 'expired' : row.status,
    mine: row.seller === id, bought: row.buyer === id, expiresAt: row.expires_at,
  });

  function view(id, at, before = null) {
    if (!account(id)?.wallet) return fail('WALLET_REQUIRED');
    const rows = db.prepare(`SELECT * FROM lab_market_demo_listings
      WHERE epoch=? AND status='open' AND expires_at>? AND seq<? ORDER BY seq DESC LIMIT ?`)
      .all(epoch, at, before ?? Number.MAX_SAFE_INTEGER, PAGE_SIZE + 1);
    const history = db.prepare(`SELECT * FROM (
      SELECT * FROM (SELECT * FROM lab_market_demo_listings WHERE epoch=? AND seller=? ORDER BY seq DESC LIMIT ?)
      UNION ALL
      SELECT * FROM (SELECT * FROM lab_market_demo_listings WHERE epoch=? AND buyer=? ORDER BY seq DESC LIMIT ?)
    ) ORDER BY seq DESC LIMIT ?`).all(epoch, id, PAGE_SIZE, epoch, id, PAGE_SIZE, PAGE_SIZE);
    const state = load(id)?.state;
    const held = heldAt(id, at);
    return ok({
      mode: 'demo', balanceCents: balance(id), listings: rows.slice(0, PAGE_SIZE).map(row => summary(row, id, at)),
      nextBefore: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1].seq : null,
      history: history.map(row => summary(row, id, at)), stock: Object.entries(state?.store ?? {})
        .filter(([item]) => marketableWarehouseItem(item)).map(([item, count]) => ({ item, count, reserved: held[item] ?? 0 })),
    });
  }

  function command(id, type, payload, state, events, at) {
    if (!account(id)?.wallet) return fail('WALLET_REQUIRED');
    const done = row => ok({ state, events, result: { listing: summary(row, id, at), balanceCents: balance(id) } });
    if (type === 'market.list') {
      const { item, quantity, priceCents } = payload;
      if (!exact(payload, ['item', 'quantity', 'priceCents']) || !marketableWarehouseItem(item) ||
          !int(quantity, 1, STORE_MAX) || !int(priceCents, 1, MAX_PRICE_CENTS)) return fail('INVALID_ARGUMENT');
      expire.run(epoch, id, at);
      const lots = sellerLots.all(epoch, id);
      if (lots.length >= MAX_OPEN) return fail('MARKET_LISTING_LIMIT');
      const recent = db.prepare('SELECT COUNT(*) AS n FROM lab_market_demo_listings WHERE epoch=? AND seller=? AND created_at>?').get(epoch, id, at - DAY);
      if (recent.n >= MAX_DAILY) return fail('MARKET_LISTING_LIMIT');
      if ((state.store?.[item] ?? 0) - (reserved(lots)[item] ?? 0) < quantity) return fail('MARKET_STOCK_UNAVAILABLE');
      const lotId = '0x' + secret();
      db.prepare(`INSERT INTO lab_market_demo_listings(id,epoch,seller,item,quantity,price_cents,created_at,expires_at,status)
        VALUES(?,?,?,?,?,?,?,?,'open')`).run(lotId, epoch, id, item, quantity, priceCents, at, at + 7 * DAY);
      return done(fetch.get(lotId, epoch));
    }

    if (type !== 'market.cancel' && type !== 'market.buy') return fail('UNKNOWN_COMMAND');
    const buying = type === 'market.buy';
    if (!exact(payload, buying ? ['listingId', 'priceCents'] : ['listingId']) || !listingId(payload.listingId) ||
        (buying && !int(payload.priceCents, 1, MAX_PRICE_CENTS))) return fail('INVALID_ARGUMENT');
    const lot = fetch.get(payload.listingId, epoch);
    if (!lot || lot.status !== 'open' || (!buying && lot.seller !== id)) return fail('MARKET_LISTING_UNAVAILABLE');
    expire.run(epoch, lot.seller, at);
    if (lot.expires_at <= at) return fail('MARKET_LISTING_UNAVAILABLE');
    if (!buying) {
      if (close.run('cancelled', null, at, lot.id, epoch, at).changes !== 1) throw new Error('MARKET_WRITE_CONFLICT');
      return done(fetch.get(lot.id, epoch));
    }
    if (lot.seller === id) return fail('MARKET_SELF_PURCHASE');
    if (lot.price_cents !== payload.priceCents) return fail('MARKET_PRICE_CHANGED');
    if ((state.store?.[lot.item] ?? 0) + lot.quantity > STORE_MAX) return fail('MARKET_WAREHOUSE_FULL');
    const buyerBalance = balance(id), sellerBalance = balance(lot.seller);
    if (buyerBalance < lot.price_cents) return fail('MARKET_INSUFFICIENT_FUNDS');
    if (sellerBalance + lot.price_cents > MAX_BALANCE_CENTS) return fail('MARKET_SELLER_BALANCE_FULL');

    const seller = load(lot.seller);
    // A sale must preserve every other lot's reservation as well as delivering the full quantity.
    const allHeld = reserved(sellerLots.all(epoch, lot.seller));
    if (!seller || (seller.state.store?.[lot.item] ?? 0) < allHeld[lot.item] || !storeTake(seller.state, lot.item, lot.quantity)) {
      throw new Error('MARKET_RESERVATION_MISSING');
    }
    storeAdd(state, lot.item, lot.quantity, events);
    save(lot.seller, seller);
    setBalance.run(epoch, id, buyerBalance - lot.price_cents);
    setBalance.run(epoch, lot.seller, sellerBalance + lot.price_cents);
    if (close.run('sold', id, at, lot.id, epoch, at).changes !== 1) throw new Error('MARKET_WRITE_CONFLICT');
    return done(fetch.get(lot.id, epoch));
  }

  function blocksDebit(id, before, after, at) {
    const removed = Object.keys(before ?? {}).filter(item => (after?.[item] ?? 0) < before[item]);
    if (!removed.length) return false;
    // Record expiry before a later gameplay action can consume the formerly reserved stock.
    expire.run(epoch, id, at);
    const held = reserved(sellerLots.all(epoch, id));
    return removed.some(item => (after?.[item] ?? 0) < (held[item] ?? 0));
  }

  return { view, command, blocksDebit, heldAt, sweep: at => expiredBatch.run(epoch, at) };
}
