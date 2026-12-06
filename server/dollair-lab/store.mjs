import { DatabaseSync } from 'node:sqlite';
import { randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { canonical, digest, secret, plain, exact, validId, validSettings, DEFAULT_SETTINGS, SESSION_MS, PRESENCE_MS, ok, fail } from './protocol.mjs';
import { createDemoMarket } from './market-demo.mjs';
import { createPaidMarketLedger } from './market-paid.mjs';
import { PACK_PROGRESSION_THRESHOLD_CENTS } from '../../src/dollair-lab/catalog.js';
import { POOL, distribute, estimate, emissionRate, shareCap } from '../../src/dollair-lab/pool.js';
import { STORE_MAX, storeAdd } from '../../src/dollair-lab/warehouse.js';

/** Standalone new-epoch store. Never opens an old database or imports TEST saves. */
// With on-chain payments live, the virtual-balance shop and the demo top-up are closed.
const DEMO_DROP_COMMANDS = ['demo.drop.buy', 'demo.drop.open', 'demo.drop.refill', 'demo.super.buy'];
const PAID_ONLY = Object.freeze(['shop.pack', 'shop.upgrade', 'shop.skin', 'shop.unlock', 'demo.usdg', ...DEMO_DROP_COMMANDS]);
// Cheats for the TEST island only; the main island refuses them.
const TEST_ONLY = Object.freeze(['demo.usdg', 'demo.unlockArena', ...DEMO_DROP_COMMANDS]);
/** testSpeeds: TEST island mode (DL_TEST_SPEEDS=1) — game speeds ×1/×600 and the demo tools. Players always run at ×60. */
export function openLabStore({ dbPath = ':memory:', now = () => Date.now(), domain, epoch, identityStore, settingsForAccount, paidOnly = false, testSpeeds = false, seasonStartAt = null, marketDemo = false, marketPreviewAvailable = false, marketChain = null } = {}) {
  if (!domain || !['createState', 'execute', 'advance', 'validateState'].every(key => typeof domain[key] === 'function')) throw new TypeError('A validated lab domain is required');
  if (typeof epoch !== 'string' || !/^[a-zA-Z0-9._-]{1,64}$/.test(epoch)) throw new TypeError('Invalid lab epoch');
  if (marketDemo && (paidOnly || !testSpeeds || identityStore)) throw new TypeError('Demo market requires an isolated demo lab');
  if (marketChain && (!paidOnly || marketDemo || testSpeeds || identityStore)) throw new TypeError('Paid market requires a paid-only lab database');
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  const schema = db.prepare('PRAGMA user_version').get().user_version;
  if (schema !== 0 && schema !== 2) { db.close(); throw new Error('Lab store requires its separate v2 database'); }
  const hasTable = name => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));
  if (!marketDemo && hasTable('lab_market_demo_listings')) { db.close(); throw new Error('Demo market database requires demo market mode'); }
  if (marketDemo && hasTable('lab_market_cursor')) { db.close(); throw new Error('Paid market database cannot enter demo mode'); }
  if (marketDemo && hasTable('lab_payments') && db.prepare('SELECT 1 FROM lab_payments LIMIT 1').get()) {
    db.close(); throw new Error('Demo market requires a database without payment orders');
  }
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, wallet TEXT UNIQUE, x_id TEXT UNIQUE, x_username TEXT, created_at INTEGER NOT NULL, migrated_at INTEGER);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS challenges(token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE, account_id TEXT NOT NULL REFERENCES accounts(id), address TEXT NOT NULL, message TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, account_id TEXT REFERENCES accounts(id), event TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS lab_states(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL, settings TEXT NOT NULL, settled_at INTEGER NOT NULL, PRIMARY KEY(account_id,epoch));
    CREATE TABLE IF NOT EXISTS lab_receipts(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, intent_id TEXT NOT NULL, intent_hash TEXT NOT NULL, result TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(account_id,epoch,intent_id));
    CREATE TABLE IF NOT EXISTS lab_presence(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, token_hash TEXT NOT NULL, active_until INTEGER NOT NULL, PRIMARY KEY(account_id,epoch,token_hash));
    CREATE TABLE IF NOT EXISTS lab_epochs(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(account_id,epoch));
    CREATE TABLE IF NOT EXISTS lab_payments(order_id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, type TEXT NOT NULL, item_id TEXT NOT NULL, item TEXT NOT NULL, amount TEXT NOT NULL, chain_id INTEGER NOT NULL, store TEXT NOT NULL, from_block INTEGER NOT NULL, status TEXT NOT NULL, tx_hash TEXT, buyer TEXT, paid_amount TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, granted_at INTEGER);
    CREATE INDEX IF NOT EXISTS lab_payments_account ON lab_payments(account_id, epoch, status);
    CREATE TABLE IF NOT EXISTS lab_links(code_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS lab_states_settled ON lab_states(epoch, settled_at);
    CREATE TABLE IF NOT EXISTS pool_state(epoch TEXT PRIMARY KEY, remaining REAL NOT NULL, paid REAL NOT NULL, last_block INTEGER NOT NULL, blocks INTEGER NOT NULL, miners INTEGER NOT NULL, weight REAL NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pool_accounts(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, mined REAL NOT NULL, ref_earned REAL NOT NULL, hs_mark REAL NOT NULL, born INTEGER NOT NULL, weight REAL NOT NULL, ref_weight REAL NOT NULL, last_reward REAL NOT NULL, last_seconds REAL NOT NULL, last_block INTEGER NOT NULL, live INTEGER NOT NULL, PRIMARY KEY(account_id,epoch));
    CREATE INDEX IF NOT EXISTS pool_accounts_live ON pool_accounts(epoch, live);
    CREATE TABLE IF NOT EXISTS pool_referrals(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, referrer_id TEXT NOT NULL REFERENCES accounts(id), created_at INTEGER NOT NULL, PRIMARY KEY(account_id,epoch));
    CREATE INDEX IF NOT EXISTS pool_referrals_referrer ON pool_referrals(epoch, referrer_id);
    CREATE TABLE IF NOT EXISTS pool_codes(code TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id));
    CREATE TABLE IF NOT EXISTS lab_players(num INTEGER PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id), nick TEXT, nick_key TEXT UNIQUE, hidden INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS board_power(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, power REAL NOT NULL, changed_at INTEGER NOT NULL, rank INTEGER, PRIMARY KEY(account_id,epoch));
    CREATE INDEX IF NOT EXISTS board_power_score ON board_power(epoch, power);
    CREATE TABLE IF NOT EXISTS board_ranks(board TEXT NOT NULL, epoch TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id), rank INTEGER, score REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(board,epoch,account_id,at));
    CREATE TABLE IF NOT EXISTS board_feed(order_id TEXT PRIMARY KEY REFERENCES lab_payments(order_id), rank_before INTEGER, rank_after INTEGER);
    CREATE TABLE IF NOT EXISTS board_state(epoch TEXT PRIMARY KEY, snap_at INTEGER NOT NULL);
    PRAGMA user_version=2;`);
  const accountColumns = new Set(db.prepare("PRAGMA table_info(accounts)").all().map(row => row.name));
  if (!accountColumns.has('x_id')) db.exec('ALTER TABLE accounts ADD COLUMN x_id TEXT');
  if (!accountColumns.has('x_username')) db.exec('ALTER TABLE accounts ADD COLUMN x_username TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_x_id ON accounts(x_id) WHERE x_id IS NOT NULL');
  // M7: the USDG duels and staked challenges are gone; their old tables (lab_challenges, arena_*) stay in old files, unused.
  db.exec(`CREATE TABLE IF NOT EXISTS lab_raids(id TEXT PRIMARY KEY, epoch TEXT NOT NULL, attacker TEXT NOT NULL REFERENCES accounts(id), defender TEXT NOT NULL REFERENCES accounts(id), revenge_of TEXT, plan REAL NOT NULL, loot REAL, status TEXT NOT NULL, created_at INTEGER NOT NULL, settled_at INTEGER);
    CREATE INDEX IF NOT EXISTS lab_raids_defender ON lab_raids(epoch, defender, status, settled_at);
    CREATE INDEX IF NOT EXISTS lab_raids_attacker ON lab_raids(epoch, attacker, created_at);
    CREATE INDEX IF NOT EXISTS lab_raids_open ON lab_raids(epoch, status, created_at);
    CREATE INDEX IF NOT EXISTS lab_raids_revenge ON lab_raids(revenge_of);`);
  db.exec('CREATE TABLE IF NOT EXISTS lab_season_clock(epoch TEXT PRIMARY KEY, starts_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS board_season(account_id TEXT NOT NULL REFERENCES accounts(id),epoch TEXT NOT NULL,season TEXT NOT NULL,xp INTEGER NOT NULL,power REAL NOT NULL,changed_at INTEGER NOT NULL,PRIMARY KEY(account_id,epoch,season)); CREATE INDEX IF NOT EXISTS board_season_score ON board_season(epoch,season,xp);');
  const seasonStart=seasonStartAt??Math.floor(now()/86400000)*86400000;
  if(!Number.isSafeInteger(seasonStart)||seasonStart<0||seasonStart%86400000)throw new TypeError('Season start must be a UTC midnight');
  db.prepare('INSERT OR IGNORE INTO lab_season_clock(epoch,starts_at) VALUES(?,?)').run(epoch,seasonStart);
  const seasonAnchor=db.prepare('SELECT starts_at FROM lab_season_clock WHERE epoch=?').get(epoch).starts_at;
  if(seasonStartAt!==null&&seasonAnchor!==seasonStartAt)throw new TypeError('Existing season clock cannot be rescheduled silently');
  // Fortune wheels (29.10.2026): every spin with the server's entropy, for support and audits. A paid spin's credit
  // comes from a granted lab_payments row of shop.upgrade wheel-1, wheel-10 or wheel-first.
  db.exec('CREATE TABLE IF NOT EXISTS lab_wheel(id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, wheel TEXT NOT NULL, sector TEXT NOT NULL, tier INTEGER NOT NULL, prize TEXT NOT NULL, entropy INTEGER, created_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS lab_wheel_account ON lab_wheel(account_id, epoch, created_at);');
  const wheelLog = (accountId, events, entropy, at) => { for (const e of events) if (e.type === 'wheel.spun') db.prepare('INSERT INTO lab_wheel(account_id,epoch,wheel,sector,tier,prize,entropy,created_at) VALUES(?,?,?,?,?,?,?,?)').run(accountId, epoch, e.wheel, e.id, e.tier, canonical(e.g), entropy ?? null, at); };
  let queue = Promise.resolve(), closed = false;
  const serial = work => { const pending = queue.then(() => closed ? fail('SESSION_CLOSED') : work()); queue = pending.catch(() => {}); return pending; };
  const clock = () => { const at = now(); if (!Number.isSafeInteger(at) || at < 0) throw new Error('INVALID_CLOCK'); return at; };
  const account = id => identityStore ? identityStore.account(id) : db.prepare('SELECT id,wallet,x_id,x_username FROM accounts WHERE id=?').get(id) ?? null;
  const audit = (id, event) => identityStore ? identityStore.audit(id, event) : db.prepare('INSERT INTO audit(account_id,event,created_at) VALUES(?,?,?)').run(id, event, clock());
  const newSession = id => {
    if (identityStore) return identityStore.newSession(id);
    const token = secret(); db.prepare('INSERT INTO sessions(token_hash,account_id,expires_at) VALUES(?,?,?)').run(digest(token), id, clock() + SESSION_MS);
    return { token, tokenHash: digest(token), accountId: id };
  };
  const authenticate = (token, create = false) => {
    if (identityStore) return identityStore.authenticate(token, create);
    const tokenHash = typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) ? digest(token) : null;
    const found = tokenHash ? db.prepare('SELECT account_id,expires_at FROM sessions WHERE token_hash=?').get(tokenHash) : null;
    if (found && found.expires_at > clock()) return { token: null, tokenHash, accountId: found.account_id };
    if (!create) return null;
    const id = 'account.' + secret().slice(0, 32);
    db.prepare('INSERT INTO accounts(id,created_at) VALUES(?,?)').run(id, clock()); audit(id, 'lab.guest.created'); return newSession(id);
  };
  const authenticateX = (xId, username, current = null) => {
    if (identityStore || typeof xId !== 'string' || !/^\d{1,32}$/.test(xId) || typeof username !== 'string' || !/^[A-Za-z0-9_]{1,15}$/.test(username)) return null;
    const linked = db.prepare('SELECT id FROM accounts WHERE x_id=?').get(xId);
    const currentAccount = current ? account(current.accountId) : null;
    if (currentAccount?.x_id === xId) {
      if (currentAccount.x_username !== username) db.prepare('UPDATE accounts SET x_username=? WHERE id=?').run(username, current.accountId);
      return current;
    }
    if (!linked && currentAccount && !currentAccount.x_id) {
      db.prepare('UPDATE accounts SET x_id=?,x_username=? WHERE id=? AND x_id IS NULL').run(xId, username, current.accountId);
      if (db.prepare('SELECT changes() AS n').get().n) { audit(current.accountId, 'lab.x.linked'); return newSession(current.accountId); }
    }
    if (linked) {
      db.prepare('UPDATE accounts SET x_username=? WHERE id=?').run(username, linked.id);
      return newSession(linked.id);
    }
    const id = 'account.' + secret().slice(0, 32);
    db.prepare('INSERT INTO accounts(id,x_id,x_username,created_at) VALUES(?,?,?,?)').run(id, xId, username, clock());
    audit(id, 'lab.x.created');
    return newSession(id);
  };
  const identityDB = identityStore?.db ?? db;
  identityDB.exec(`
    CREATE TABLE IF NOT EXISTS account_wallets(network TEXT NOT NULL, address TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id), PRIMARY KEY(network,address));
    CREATE INDEX IF NOT EXISTS account_wallets_owner ON account_wallets(account_id,network);
    INSERT OR IGNORE INTO account_wallets(network,address,account_id) SELECT 'robinhood',lower(wallet),id FROM accounts WHERE wallet IS NOT NULL;
    CREATE TABLE IF NOT EXISTS wallet_challenges(token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts(id), network TEXT NOT NULL, address TEXT NOT NULL, intent TEXT NOT NULL, message TEXT NOT NULL, expires_at INTEGER NOT NULL);
  `);
  const wallets = id => identityDB.prepare(`SELECT network,address FROM account_wallets WHERE account_id=?
    UNION SELECT 'robinhood',lower(wallet) FROM accounts WHERE id=? AND wallet IS NOT NULL ORDER BY network,address`).all(id, id);
  const hasWallet = id => Boolean(account(id)?.wallet || identityDB.prepare('SELECT 1 FROM account_wallets WHERE account_id=? LIMIT 1').get(id));
  const checked = (state, at) => {
    canonical(state);
    if (state?.epoch !== epoch || !Number.isSafeInteger(state?.lastAt) || state.lastAt < 0 || at !== undefined && state.lastAt !== at || !validSettings(state?.settings)) throw new Error('DOMAIN_STATE_INVALID');
    const result = domain.validateState(state);
    if (result !== true) throw new Error('DOMAIN_STATE_INVALID');
    return state;
  };
  const unpack = (result, at) => {
    if (result?.ok === false) return result;
    const value = result?.ok === true ? result.value : result;
    const state = value?.state ?? value;
    const events = value?.events ?? [];
    if (!Array.isArray(events)) throw new Error('DOMAIN_EVENTS_INVALID');
    canonical(events);
    return ok({ state: checked(state, at), events, result: value?.state ? value.result ?? null : null });
  };
  const row = id => db.prepare('SELECT * FROM lab_states WHERE account_id=? AND epoch=?').get(id, epoch);
  const loadWarehouse = id => { const saved = row(id); return saved && { state: JSON.parse(saved.body), revision: saved.revision }; };
  const saveWarehouse = (id, { state, revision }) => {
    const written = db.prepare('UPDATE lab_states SET body=?,revision=revision+1 WHERE account_id=? AND epoch=? AND revision=?')
      .run(canonical(checked(state)), id, epoch, revision);
    if (written.changes !== 1) throw new Error('MARKET_WRITE_CONFLICT');
  };
  const market = marketDemo ? createDemoMarket({ db, epoch, account, load: loadWarehouse, save: saveWarehouse }) : null;
  const paidMarket = marketChain ? createPaidMarketLedger({
    db, epoch, account, chain: marketChain,
    deliver: (id, item, quantity) => {
      ensure(id);
      const entry = loadWarehouse(id), count = Math.min(quantity, STORE_MAX - (entry.state.store?.[item] ?? 0));
      if (count > 0) { storeAdd(entry.state, item, count); saveWarehouse(id, entry); }
      return count;
    },
  }) : null;
  function marketView(id, before) {
    if (!market) return fail('MARKET_DISABLED');
    db.exec('BEGIN');
    try { const result = market.view(id, clock(), before); db.exec('COMMIT'); return result; }
    catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  function ensure(id, at = clock()) {
    const existing = row(id); if (existing) return existing;
    const owner = account(id); if (!owner) throw new Error('AUTH_REQUIRED');
    if (identityStore) db.prepare('INSERT OR IGNORE INTO accounts(id,wallet,created_at) VALUES(?,?,?)').run(id, owner.wallet, clock());
    const supplied = settingsForAccount?.(id) ?? identityStore?.read?.(id)?.settings;
    const settings = validSettings(supplied) ? structuredClone(supplied) : { ...DEFAULT_SETTINGS };
    const created = unpack(domain.createState(at, settings, seasonAnchor), at);
    if (!created.ok) throw new Error('DOMAIN_CREATE_FAILED');
    // Virtual USDG exists only on the explicitly enabled TEST island.
    if (testSpeeds && !paidOnly) created.value.state.usdg = domain.RULES?.testStartUsdg ?? 25;
    db.prepare('INSERT INTO lab_states(account_id,epoch,revision,body,settings,settled_at) VALUES(?,?,0,?,?,?)').run(id, epoch, canonical(created.value.state), canonical(settings), at);
    db.prepare('INSERT INTO lab_epochs(account_id,epoch,created_at) VALUES(?,?,?)').run(id, epoch, at);
    boardMark(id, created.value.state, at);
    return row(id);
  }
  // Arena fairness: the browser gets a commitment (sha256 of offer id + seed) instead of the seed; the seed is
  // revealed in the match history after settlement, so every match can be replayed and checked.
  const commit = (offer, seed) => digest(`${offer}:${seed}`);
  function publicView(state) {
    const pub = domain.publicState ? domain.publicState(state) : state;
    if (state.arenaOffer) pub.arenaOffer.commit = commit(state.arenaOffer.id, state.arenaOffer.seed);
    if (state.match?.offer) pub.match.commit = commit(state.match.offer, state.match.seed);
    return pub;
  }
  function view(id, events = []) {
    const saved = row(id);
    const state = JSON.parse(saved.body), serverTime = clock(), owner = account(id);
    return { account: { id: owner.id, wallet: owner.wallet, xUsername: owner.x_username ?? null, wallets: wallets(id) }, epoch, revision: saved.revision, state: publicView(state), settings: JSON.parse(saved.settings), serverTime, events, pool: poolView(id, state), limited: limitedView(serverTime), chessLobby: lobbyView(id, state), testSpeeds,
      ...(market ? { marketDemo: true, marketReserved: market.heldAt(id, serverTime) } : {}), ...(marketPreviewAvailable ? { marketPreviewAvailable: true } : {}) };
  }
  const standardSpeed = domain.RULES?.poolSpeed ?? 60;
  function settle(id, at) {
    const saved = ensure(id, at); if (at < saved.settled_at) return fail('CLOCK_ROLLBACK');
    let state = JSON.parse(saved.body), events = [];
    // a save left at a test speed continues at ×60 once test speeds are off
    if (!testSpeeds && state.speed !== standardSpeed) state.speed = standardSpeed;
    const activeUntil = db.prepare('SELECT MAX(active_until) AS until FROM lab_presence WHERE account_id=? AND epoch=?').get(id, epoch).until ?? 0;
    let advanced;
    const restorePackProgression = domain.packUnlocksProgression && state.packProgression === undefined;
    if (domain.SEASON && !state.season || restorePackProgression) {
      const paidPackProgression = restorePackProgression && Boolean(db.prepare(`
        SELECT 1 FROM lab_payments WHERE account_id=? AND epoch=? AND type='shop.pack' AND status='granted'
          AND CAST(COALESCE(paid_amount,amount) AS INTEGER)>? LIMIT 1
      `).get(id, epoch, PACK_PROGRESSION_THRESHOLD_CENTS * 10_000));
      const migrated = unpack(domain.advance(state, { now: saved.settled_at, active: false, seasonAnchor, paidPackProgression }), saved.settled_at);
      if (!migrated.ok) return migrated;
      state = migrated.value.state;
      events.push(...migrated.value.events);
    }
    const activeEnd = Math.min(at, activeUntil);
    if (activeEnd > saved.settled_at) {
      advanced = unpack(domain.advance(state, { now: activeEnd, active: true, seasonAnchor }), activeEnd); if (!advanced.ok) return advanced;
      state = advanced.value.state; events.push(...advanced.value.events);
    }
    if (at > Math.max(saved.settled_at, activeEnd)) {
      advanced = unpack(domain.advance(state, { now: at, active: false, seasonAnchor }), at); if (!advanced.ok) return advanced;
      state = advanced.value.state; events.push(...advanced.value.events);
    }
    if (at !== saved.settled_at || canonical(state) !== saved.body) {
      db.prepare('UPDATE lab_states SET body=?,settled_at=? WHERE account_id=? AND epoch=?').run(canonical(state), at, id, epoch);
      boardMark(id, state, at);
    }
    return ok({ state, events, saved });
  }

  /* ---------- leaderboards (decided 21.10.2026): farm power of every player, weekly USDG deposits, a purchase feed ----------
   * A player shows as «Player #num» or a chosen nickname, never by wallet; a hidden player keeps the place without a name.
   * A guest that moved into another account is gone from the boards. Places are logged hourly, only when they change. */
  const BOARD_TOP = 500, DEPOSIT_TOP = 100, FEED_SIZE = 30, SNAPSHOT_MS = 3600000, DAY_MS = 86400000;
  const farmPower = state => { try { return domain.farmPower?.(state) ?? 0; } catch { return 0; } };
  const player = id => { db.prepare('INSERT OR IGNORE INTO lab_players(account_id,created_at) VALUES(?,?)').run(id, clock()); return db.prepare('SELECT * FROM lab_players WHERE account_id=?').get(id); };
  // M7.2: the arena board ranks raiders by cups
  // M7.2 chess: the rating board, and the boards players fought with, met again as opponents in the same round
  db.exec('CREATE TABLE IF NOT EXISTS board_chess(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, rating INTEGER NOT NULL, changed_at INTEGER NOT NULL, PRIMARY KEY(account_id,epoch)); CREATE INDEX IF NOT EXISTS board_chess_score ON board_chess(epoch, rating);'
    + 'CREATE TABLE IF NOT EXISTS chess_ghosts(id INTEGER PRIMARY KEY, epoch TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id), round INTEGER NOT NULL, rating INTEGER NOT NULL, board TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS chess_ghosts_round ON chess_ghosts(epoch, round, rating);');
  // the AI boost the board fought with (chess.js), met again with it; older boards fought without one
  if (!db.prepare("SELECT 1 FROM pragma_table_info('chess_ghosts') WHERE name='ai'").get()) db.exec('ALTER TABLE chess_ghosts ADD COLUMN ai REAL');
  // M7.3 the live chess lobby (29.10.2026): players looking for one, and the lobbies (their pure state: src/dollair-lab/chess.js)
  db.exec('CREATE TABLE IF NOT EXISTS chess_queue(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, rating INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(account_id,epoch));'
    + 'CREATE TABLE IF NOT EXISTS chess_lobbies(id TEXT PRIMARY KEY, epoch TEXT NOT NULL, body TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, until INTEGER NOT NULL, created_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS chess_lobbies_live ON chess_lobbies(epoch, done, until);');
  db.exec('CREATE TABLE IF NOT EXISTS board_cups(account_id TEXT NOT NULL REFERENCES accounts(id), epoch TEXT NOT NULL, cups INTEGER NOT NULL, changed_at INTEGER NOT NULL, PRIMARY KEY(account_id,epoch)); CREATE INDEX IF NOT EXISTS board_cups_score ON board_cups(epoch, cups);');
  function boardMark(id, state, at) {
    const power = farmPower(state), cups = state.pvp?.cups ?? 0;
    if (cups > 0 || db.prepare('SELECT 1 FROM board_cups WHERE account_id=? AND epoch=?').get(id, epoch)) { player(id);
      db.prepare('INSERT INTO board_cups(account_id,epoch,cups,changed_at) VALUES(?,?,?,?) ON CONFLICT(account_id,epoch) DO UPDATE SET cups=excluded.cups,changed_at=excluded.changed_at WHERE cups<>excluded.cups').run(id, epoch, cups, at); }
    if (state.chess?.runs > 0) { player(id);
      db.prepare('INSERT INTO board_chess(account_id,epoch,rating,changed_at) VALUES(?,?,?,?) ON CONFLICT(account_id,epoch) DO UPDATE SET rating=excluded.rating,changed_at=excluded.changed_at WHERE rating<>excluded.rating').run(id, epoch, state.chess.rating, at); }
    if(state.season){player(id);db.prepare('INSERT INTO board_season(account_id,epoch,season,xp,power,changed_at) VALUES(?,?,?,?,?,?) ON CONFLICT(account_id,epoch,season) DO UPDATE SET changed_at=CASE WHEN board_season.xp!=excluded.xp THEN excluded.changed_at ELSE board_season.changed_at END,xp=excluded.xp,power=excluded.power').run(id,epoch,state.season.id,state.season.xp,power,at);}
    if (!(power > 0) && !db.prepare('SELECT 1 FROM board_power WHERE account_id=? AND epoch=?').get(id, epoch)) return;
    player(id);
    db.prepare('INSERT INTO board_power(account_id,epoch,power,changed_at) VALUES(?,?,?,?) ON CONFLICT(account_id,epoch) DO UPDATE SET power=excluded.power,changed_at=excluded.changed_at WHERE power<>excluded.power').run(id, epoch, power, at);
  }
  // Players from before the boards get numbers in the order they joined.
  if (!db.prepare('SELECT 1 FROM board_state WHERE epoch=?').get(epoch)) {
    db.exec('BEGIN IMMEDIATE');
    let gone = new Set(); try { gone = new Set(identityDB.prepare("SELECT DISTINCT account_id FROM audit WHERE event='lab.guest.merged'").all().map(r => r.account_id)); } catch {}
    for (const r of db.prepare('SELECT s.account_id,s.body,s.settled_at FROM lab_states s JOIN accounts a ON a.id=s.account_id WHERE s.epoch=? ORDER BY a.created_at,a.id').all(epoch)) {
      db.prepare('INSERT OR IGNORE INTO lab_players(account_id,created_at,gone) VALUES(?,?,?)').run(r.account_id, r.settled_at, gone.has(r.account_id) ? 1 : 0);
      boardMark(r.account_id, JSON.parse(r.body), r.settled_at);
    }
    db.prepare('INSERT INTO board_state(epoch,snap_at) VALUES(?,0)').run(epoch);
    db.exec('COMMIT');
  }
  const RANKED = 'FROM board_power b JOIN lab_players p ON p.account_id=b.account_id WHERE b.epoch=? AND p.gone=0 AND b.power>0';
  /** Equal scores share a place: the place is one more than the number of players above. */
  const rankOf = id => { const me = db.prepare(`SELECT b.power ${RANKED} AND b.account_id=?`).get(epoch, id); return me ? { rank: db.prepare(`SELECT COUNT(*) AS n ${RANKED} AND b.power>?`).get(epoch, me.power).n + 1, power: me.power } : null; };
  const placed = (rows, score) => { let rank = 0, prev = null; return rows.map((r, i) => { if (r[score] !== prev) { rank = i + 1; prev = r[score]; } return { r, rank }; }); };
  // a hidden player's own row still carries the name, so the player sees where they stand
  const label = (p, self) => p.hidden && !self ? { hidden: true } : { num: p.num, nick: p.nick ?? null, hidden: Boolean(p.hidden), ...(badges.has(p.account_id) ? { badge: badges.get(p.account_id) } : {}), ...(self ? { me: true } : {}) };
  /* ---------- M12 (decided 23.10.2026): Founder Pack (SKU pack:hyper) and Genesis Lab, limited by accounts ----------
   * Sold = accounts with a granted payment in any epoch, earlier Hyperscaler buyers included; an open order of another
   * account holds a slot for HOLD_MS. A late payment is granted anyway.
   * Audit E05 (26.10.2026): a client-sent tx hash alone no longer holds a slot; only a payment found on chain and
   * still confirming renews the hold (holdOrder), by HOLD_MS at a time and never past HOLD_MAX_MS after the order. */
  const LIMITED = (domain.catalogue?.packs ?? []).filter(p => p.limit), HOLD_MS = 15 * 60 * 1000, HOLD_MAX_MS = 24 * 60 * 60 * 1000;
  const limitOf = id => LIMITED.find(p => p.id === id);
  db.exec('CREATE INDEX IF NOT EXISTS lab_payments_item ON lab_payments(type, item_id, status)');
  const soldTo = id => db.prepare("SELECT DISTINCT account_id FROM lab_payments WHERE type='shop.pack' AND item_id=? AND status='granted'").all(id).map(r => r.account_id);
  const heldBy = (id, at) => db.prepare("SELECT DISTINCT account_id FROM lab_payments WHERE type='shop.pack' AND item_id=? AND status='pending' AND (expires_at>? OR sol_signed IS NOT NULL)").all(id, at).map(r => r.account_id);
  function stock(id, at, except = null) {
    const item = limitOf(id), sold = new Set(soldTo(id)), held = heldBy(id, at).filter(a => !sold.has(a) && a !== except).length;
    return { limit: item.limit, sold: sold.size, held, left: Math.max(0, item.limit - sold.size - held), mine: except !== null && sold.has(except) };
  }
  /* M14 (decided 23.10.2026): a limited GPU series (upgrade SKU with series) is counted in units, any epoch; an open order of
   * another account holds one unit like a pack. The grant numbers the GPU in the order of granted payments. */
  const SERIES = (domain.catalogue?.upgrades ?? []).filter(u => u.series), seriesOf = id => SERIES.find(u => u.id === id);
  const seriesSold = id => db.prepare("SELECT COUNT(*) AS n FROM lab_payments WHERE type='shop.upgrade' AND item_id=? AND status='granted'").get(id).n;
  function seriesStock(id, at, except = null) {
    const limit = domain.catalogue.series.find(x => x.id === seriesOf(id).series).limit, sold = seriesSold(id);
    const held = db.prepare("SELECT COUNT(DISTINCT account_id) AS n FROM lab_payments WHERE type='shop.upgrade' AND item_id=? AND status='pending' AND account_id<>? AND (expires_at>? OR sol_signed IS NOT NULL)").get(id, except ?? '', at).n;
    return { limit, sold, held, left: Math.max(0, limit - sold - held) };
  }
  const limitedView = at => Object.fromEntries([...LIMITED.map(p => { const { limit, sold, left } = stock(p.id, at); return [p.id, { limit, sold, left }]; }),
    ...SERIES.map(u => { const { limit, sold, left } = seriesStock(u.id, at); return [u.id, { limit, sold, left }]; })]);
  /** Founders in the order they joined: number, Genesis mark and farm power; the badge of everyone. */
  const founderRows = () => LIMITED.length ? db.prepare(`SELECT p.account_id,MIN(p.granted_at) AS first,MAX(p.item_id='genesis') AS genesis,l.num,l.nick,l.hidden,COALESCE(b.power,0) AS power FROM lab_payments p JOIN lab_players l ON l.account_id=p.account_id LEFT JOIN board_power b ON b.account_id=p.account_id AND b.epoch=? WHERE p.type='shop.pack' AND p.item_id IN (${LIMITED.map(() => '?').join(',')}) AND p.status='granted' AND l.gone=0 GROUP BY p.account_id ORDER BY first,l.num`).all(epoch, ...LIMITED.map(p => p.id)) : [];
  let badges = new Map();
  const loadBadges = (rows = founderRows()) => { badges = new Map(rows.map(r => [r.account_id, r.genesis ? 'genesis' : 'founder'])); return rows; };
  function foundersBoard(id, rows) {
    const byPower = list => placed([...list].sort((a, b) => b.power - a.power || a.first - b.first), 'power');
    const top = (list, n) => byPower(list).slice(0, n).map(({ r, rank }) => ({ rank, power: r.power, ...label(r, r.account_id === id) }));
    return { wall: rows.map((r, i) => ({ n: i + 1, genesis: Boolean(r.genesis), ...label(r, r.account_id === id) })), farms: top(rows, 10), genesis: top(rows.filter(r => r.genesis), 100), stock: limitedView(clock()) };
  }
  function farmers(id) {
    const rows = db.prepare(`SELECT b.account_id,b.power,p.num,p.nick,p.hidden ${RANKED} ORDER BY b.power DESC,b.changed_at,p.num LIMIT ?`).all(epoch, BOARD_TOP);
    return { top: placed(rows, 'power').map(({ r, rank }) => ({ rank, power: r.power, ...label(r, r.account_id === id) })), me: rankOf(id), players: db.prepare(`SELECT COUNT(*) AS n ${RANKED}`).get(epoch).n, size: BOARD_TOP };
  }
  /** USDG paid from Monday 00:00 UTC. */
  function deposits(id, at) {
    const d = new Date(at), from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - (d.getUTCDay() + 6) % 7 * DAY_MS, to = from + 7 * DAY_MS;
    const rows = db.prepare("SELECT p.account_id,SUM(CAST(COALESCE(p.paid_amount,p.amount) AS INTEGER)) AS units,MAX(p.granted_at) AS last,l.num,l.nick,l.hidden FROM lab_payments p JOIN lab_players l ON l.account_id=p.account_id WHERE p.epoch=? AND p.status='granted' AND COALESCE(p.currency,'USDG')!='SOL' AND p.granted_at>=? AND p.granted_at<? AND l.gone=0 GROUP BY p.account_id ORDER BY units DESC,last,l.num").all(epoch, from, to);
    const all = placed(rows, 'units'), mine = all.find(x => x.r.account_id === id);
    return { from, to, top: all.slice(0, DEPOSIT_TOP).map(({ r, rank }) => ({ rank, usdg: r.units / 1e6, ...label(r, r.account_id === id) })), me: mine ? { rank: mine.rank, usdg: mine.r.units / 1e6 } : null, size: DEPOSIT_TOP };
  }
  const feed = id => db.prepare("SELECT p.account_id,p.type,p.item_id,p.amount,p.currency,p.sol_lamports,p.granted_at,f.rank_before,f.rank_after,l.num,l.nick,l.hidden FROM lab_payments p JOIN lab_players l ON l.account_id=p.account_id LEFT JOIN board_feed f ON f.order_id=p.order_id WHERE p.epoch=? AND p.status='granted' ORDER BY p.granted_at DESC,p.rowid DESC LIMIT ?")
    .all(epoch, FEED_SIZE).map(r => ({ type: r.type, itemId: r.item_id, ...(r.currency === 'SOL' ? { lamports: r.sol_lamports } : { usdg: Number(r.amount) / 1e6 }), at: r.granted_at, before: r.rank_before, after: r.rank_after, ...label(r, r.account_id === id) }));
  const profileView = id => { const p = player(id); return { num: p.num, nick: p.nick ?? null, hidden: Boolean(p.hidden), ...(badges.has(id) ? { badge: badges.get(id) } : {}) }; };
  function seasonBoard(id,at){
    const current=domain.seasonClock?.(seasonAnchor,at);if(!current)return null;
    const from='FROM board_season b JOIN lab_players p ON p.account_id=b.account_id WHERE b.epoch=? AND b.season=? AND p.gone=0 AND b.xp>0';
    const rows=db.prepare('SELECT b.account_id,b.xp,b.power,p.num,p.nick,p.hidden '+from+' ORDER BY b.xp DESC,b.changed_at,p.num LIMIT ?').all(epoch,current.id,BOARD_TOP);
    const me=db.prepare('SELECT b.xp,b.power '+from+' AND b.account_id=?').get(epoch,current.id,id);
    return{...current,size:BOARD_TOP,players:db.prepare('SELECT COUNT(*) n '+from).get(epoch,current.id).n,
      top:placed(rows,'xp').map(({r,rank})=>({rank,xp:r.xp,power:r.power,...label(r,r.account_id===id)})),
      me:me?{rank:db.prepare('SELECT COUNT(*) n '+from+' AND b.xp>?').get(epoch,current.id,me.xp).n+1,xp:me.xp,power:me.power}:null};
  }
  /** M7.2: the top raiders by cups (league from the domain) or chess players by rating, with this player's own place.
   * 25.10.2026 (asked by the user): also the top of this player's own league (`own`, places inside it) from `mine`. */
  function scoreBoard(id, table, score, leagueOf, mine) {
    const from = `FROM ${table} b JOIN lab_players p ON p.account_id=b.account_id WHERE b.epoch=? AND p.gone=0 AND b.${score}>0`;
    const rows = db.prepare(`SELECT b.account_id,b.${score},p.num,p.nick,p.hidden ${from} ORDER BY b.${score} DESC,b.changed_at,p.num LIMIT ?`).all(epoch, DEPOSIT_TOP);
    const me = db.prepare(`SELECT b.${score} ${from} AND b.account_id=?`).get(epoch, id);
    return { size: DEPOSIT_TOP, players: db.prepare('SELECT COUNT(*) n ' + from).get(epoch).n, top: placed(rows, score).map(({ r, rank }) => ({ rank, [score]: r[score], ...label(r, r.account_id === id) })),
      me: me ? { rank: db.prepare(`SELECT COUNT(*) n ${from} AND b.${score}>?`).get(epoch, me[score]).n + 1, [score]: me[score] } : null, ...(leagueOf ? { own: ownLeague(id, from, score, leagueOf(me ? me[score] : mine)) } : {}) };
  }
  function ownLeague(id, from, score, L) {
    // the first league also holds everyone below its bound
    const top = L.next ?? Number.MAX_SAFE_INTEGER, low = L.i === 0 ? Number.MIN_SAFE_INTEGER : L.min, rows = db.prepare(`SELECT b.account_id,b.${score},p.num,p.nick,p.hidden ${from} AND b.${score}>=? AND b.${score}<? ORDER BY b.${score} DESC,b.changed_at,p.num LIMIT ?`).all(epoch, low, top, DEPOSIT_TOP);
    return { i: L.i, div: L.div, min: L.min, next: L.next, players: db.prepare(`SELECT COUNT(*) n ${from} AND b.${score}>=? AND b.${score}<?`).get(epoch, low, top).n,
      top: placed(rows, score).map(({ r, rank }) => ({ rank, [score]: r[score], ...label(r, r.account_id === id) })) };
  }
  const cupsBoard = (id, state) => scoreBoard(id, 'board_cups', 'cups', domain.league, state?.pvp?.cups ?? 0), chessBoard = (id, state) => scoreBoard(id, 'board_chess', 'rating', domain.chessLeague, state?.chess?.rating ?? domain.catalogue?.chess?.rating?.start ?? 0);
  function boards(id) {
    db.exec('BEGIN IMMEDIATE');
    try { ensure(id); const at = clock(); const advanced=settle(id,at);if(!advanced.ok){db.exec('ROLLBACK');return advanced;} raidEffects(id,advanced.value.events,at);const rows = loadBadges(); const out = { founders: foundersBoard(id, rows), season:seasonBoard(id,at), farmers: farmers(id), deposits: deposits(id, at), cups: cupsBoard(id, advanced.value.state), chess: chessBoard(id, advanced.value.state), feed: feed(id), profile: profileView(id), serverTime: at }; db.exec('COMMIT'); return ok(out); }
    catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  // ASCII only, so a look-alike letter from another alphabet cannot pass for a Latin one; no dots or slashes, so no links.
  const NICK = /^[A-Za-z0-9_]{3,16}$/, NICK_RESERVED = /^(?:0x|player)|admin|moder|support|dollair|official|system/i;
  function profileSet(id, { nick, hidden }) {
    if (nick !== null && (typeof nick !== 'string' || !NICK.test(nick) || NICK_RESERVED.test(nick)) || typeof hidden !== 'boolean') return fail('NICK_INVALID');
    db.exec('BEGIN IMMEDIATE');
    try {
      ensure(id); player(id);
      const key = nick === null ? null : nick.toLowerCase();
      if (key && db.prepare('SELECT 1 FROM lab_players WHERE nick_key=? AND account_id<>?').get(key, id)) { db.exec('ROLLBACK'); return fail('NICK_TAKEN'); }
      db.prepare('UPDATE lab_players SET nick=?,nick_key=?,hidden=? WHERE account_id=?').run(nick, key, hidden ? 1 : 0, id);
      audit(id, 'lab.profile.set');
      db.exec('COMMIT'); return ok(profileView(id));
    } catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  const playerGone = id => db.prepare('UPDATE lab_players SET gone=1 WHERE account_id=?').run(id);
  /** Logs every place that changed since the last snapshot, at most once an hour (rank null: left the board). */
  function boardTick(at) {
    if (at - (db.prepare('SELECT snap_at FROM board_state WHERE epoch=?').get(epoch)?.snap_at ?? 0) < SNAPSHOT_MS) return;
    const rows = db.prepare('SELECT b.account_id,b.power,b.rank,p.gone FROM board_power b JOIN lab_players p ON p.account_id=b.account_id WHERE b.epoch=? ORDER BY b.power DESC').all(epoch);
    const log = db.prepare("INSERT OR IGNORE INTO board_ranks(board,epoch,account_id,rank,score,at) VALUES('farmers',?,?,?,?,?)"), set = db.prepare('UPDATE board_power SET rank=? WHERE account_id=? AND epoch=?');
    let rank = 0, prev = null, n = 0;
    for (const r of rows) {
      let place = null;
      if (!r.gone && r.power > 0) { n++; if (r.power !== prev) { rank = n; prev = r.power; } place = rank; }
      if (place !== r.rank) { log.run(epoch, r.account_id, place, r.power, at); set.run(place, r.account_id, epoch); }
    }
    db.prepare('UPDATE board_state SET snap_at=? WHERE epoch=?').run(at, epoch);
  }

  /* ---------- raids (M7, decided by the user 21.10.2026): asynchronous, no money ----------
   * A raider plays the guard of another farm (its AI level) in the arena; a win takes up to RULES.raidLoot of the CC
   * that farm mined and still holds, in one transaction with the defender. lab_raids keeps every raid: it is the
   * shield, the daily loss cap, the one-target-a-day rule and the revenge list. The browser never sees account ids. */
  const R = domain.RULES ?? {}, HOUR_MS = 3600000, RAID_STALE_MS = 3 * 60000;
  // M7.1: a breach ends with stars and a percent; the defender's raid list shows them
  for (const column of ['stars', 'pct', 'cups']) if (!db.prepare("SELECT 1 FROM pragma_table_info('lab_raids') WHERE name=?").get(column)) db.exec(`ALTER TABLE lab_raids ADD COLUMN ${column} INTEGER`);
  const raidName = id => { const p = player(id); return (!p.hidden && p.nick) || '#' + p.num; };
  const activeAt = (id, at) => Boolean(db.prepare('SELECT 1 FROM lab_presence WHERE account_id=? AND epoch=? AND active_until>? LIMIT 1').get(id, epoch, at));
  const guardOf = state => ({ lvl: domain.aiLevel(state), prog: Math.min(1, Math.max(0, domain.aiProgress(state))) });
  const farmOf = state => { try { return domain.farmPower(state); } catch { return 0; } };
  const cupsOf = state => state?.pvp?.cups ?? 0;
  // M7.2 cups for a player raid: the offer comes from both farms' cups; a bot raid has none (the domain gives its own)
  const cupsFor = (aState, dState) => domain.cupOffer ? { ...domain.cupOffer(cupsOf(aState), cupsOf(dState)), op: cupsOf(dState) } : undefined;
  const raidedAnyone = id => Boolean(db.prepare("SELECT 1 FROM lab_raids WHERE epoch=? AND attacker=? AND status<>'void' LIMIT 1").get(epoch, id));
  /** Newcomers are safe for raidNewDays from their first visit, until they raid someone themselves. */
  const newUntil = id => raidedAnyone(id) ? 0 : (db.prepare('SELECT created_at FROM lab_epochs WHERE account_id=? AND epoch=?').get(id, epoch)?.created_at ?? 0) + R.raidNewDays * DAY_MS;
  const shieldUntil = id => { const t = db.prepare("SELECT MAX(settled_at) AS t FROM lab_raids WHERE epoch=? AND defender=? AND status='won'").get(epoch, id).t; return t ? t + R.raidShieldH * HOUR_MS : 0; };
  // a breach takes what it broke even with no stars, so every settled raid counts toward the day's loss
  const lostToday = (id, at) => db.prepare("SELECT COALESCE(SUM(loot),0) AS n FROM lab_raids WHERE epoch=? AND defender=? AND status IN ('won','lost','draw') AND settled_at>=?").get(epoch, id, Math.floor(at / DAY_MS) * DAY_MS).n;
  /** CC a won raid would take now: raidLoot of the mined CC, within raidDayLoss of what the farm held before today's raids. */
  function raidRoom(id, state, at) {
    const base = domain.raidBase(state), lost = lostToday(id, at);
    return Math.max(0, Math.floor(Math.min(R.raidLoot * base, R.raidDayLoss * (base + lost) - lost)));
  }
  /** Why `attacker` cannot raid `defender` now, or null. Revenge skips the free after-raid shield, the power range and the once-a-day rule; paid protection still applies. */
  function raidBlock(attacker, defender, dState, aState, at, revenge) {
    if (defender === attacker) return 'RAID_SELF';
    const wallet = account(attacker)?.wallet; if (wallet && wallet === account(defender)?.wallet) return 'RAID_SELF';
    if (domain.aiLevel(dState) < R.arenaUnlock || newUntil(defender) > at) return 'RAID_PROTECTED';
    if (db.prepare("SELECT 1 FROM lab_raids WHERE epoch=? AND defender=? AND status='playing' LIMIT 1").get(epoch, defender)) return 'RAID_BUSY';
    if ((domain.paidShieldUntil?.(dState)??0)>at) return 'RAID_PAID_SHIELD';
    if (revenge) return null;
    if (shieldUntil(defender) > at) return 'RAID_SHIELD';
    if (db.prepare("SELECT 1 FROM lab_raids WHERE epoch=? AND attacker=? AND defender=? AND status<>'void' AND created_at>? LIMIT 1").get(epoch, attacker, defender, at - R.raidAgainH * HOUR_MS)) return 'RAID_AGAIN';
    const mine = farmOf(aState), his = farmOf(dState); return his > mine * R.raidPowerX + 1e-9 || his * R.raidPowerX < mine - 1e-9 ? 'RAID_RANGE' : null;
  }
  /** A bot farm (catalogue.raidBots) plays at the raider's own AI level; its loot is that many game hours of the raider's shift income. */
  const BOTS = domain.catalogue?.raidBots ?? [];
  const botLoot = (b, state) => Math.max(R.raidBotMin, Math.floor(domain.metrics(state, { shift: true }).net * b.h));
  const botTarget = (index, aState) => { const b = BOTS[index], seed = randomInt(2147483647);
    return ok({ defender: null, revengeOf: null, target: { id: 'raid-' + secret().slice(0, 32), name: 'bot:' + b.id, seed, ...guardOf(aState), loot: botLoot(b, aState), revenge: false, bot: true, ratio: b.ratio, field: domain.botField(index, aState, guardOf(aState), true, seed) } }); };
  /* M7.2 "Attack" and "Next base" (as in Clash of Clans): the server goes through farms that may be raided now,
   * closest cups first, skipping the ones this raider saw in the last SEEN_MS; with no player farm left it offers the
   * bot farms in turn. 25.10.2026 (asked by the user): bots are not picked by hand any more; the first R.raidBotStart
   * raids of a player are bot farms (rusty, garage, tower), later a bot comes only when no farm is found.
   * 02.11.2026: both bot paths apply only below Silver; higher leagues search for players only.
   * What a raider saw lives in memory only: a restart just starts the round again. */
  const SEEN_MS = 15 * 60000, seenBy = new Map();
  // 25.10.2026 (asked by the user): rivals by cups first, the closest cups first, then by power; power only keeps them
  // within raidPowerX times of the raider's farm either way
  const rivals = (id, mine, cups) => db.prepare('SELECT b.account_id,b.power,p.num FROM board_power b JOIN lab_players p ON p.account_id=b.account_id LEFT JOIN board_cups c ON c.account_id=b.account_id AND c.epoch=b.epoch WHERE b.epoch=? AND p.gone=0 AND b.account_id<>? AND b.power BETWEEN ? AND ? ORDER BY ABS(COALESCE(c.cups,0)-?),ABS(b.power-?),p.num LIMIT 60')
    .all(epoch, id, mine / R.raidPowerX, mine * R.raidPowerX, cups, mine);
  function raidSearch(accountId, aState, at) {
    if (seenBy.size > 5000) for (const [k, v] of seenBy) if (at - v.at > SEEN_MS) seenBy.delete(k);
    let mark = seenBy.get(accountId); if (!mark || at - mark.at > SEEN_MS) mark = { at, ids: [], bot: -1 };
    const botsAllowed = domain.raidBotsAllowed(aState), done = aState.pvp?.n ?? 0; if (botsAllowed && done < R.raidBotStart) { mark.at = at; seenBy.set(accountId, mark); return { bot: Math.min(done, BOTS.length - 1) }; }
    const mine = farmOf(aState), cups = cupsOf(aState), found = [];
    for (const r of rivals(accountId, mine, cups)) {
      if (mark.ids.includes(r.account_id)) continue;
      const s = JSON.parse(row(r.account_id).body); if (raidBlock(accountId, r.account_id, s, aState, at, false) || raidRoom(r.account_id, s, at) < 1) continue;
      found.push({ id: r.account_id, d: Math.abs(cupsOf(s) - cups) });
    }
    found.sort((a, b) => a.d - b.d); mark.at = at;
    if (found.length) { mark.ids.push(found[0].id); seenBy.set(accountId, mark); return { defender: found[0].id }; }
    if (!botsAllowed) { seenBy.set(accountId, mark); return {}; }
    mark.bot = (mark.bot + 1) % BOTS.length; seenBy.set(accountId, mark); return { bot: mark.bot };
  }
  /** The target for raid.start, chosen by the server: a farm from the list (by its public number), revenge on a raider,
   * or (M7.2) the next farm of the search, which may be a bot farm. */
  function raidPick(accountId, input, aState, at) {
    if(!input||typeof input!=='object'||Array.isArray(input))return fail('RAID_UNAVAILABLE');
    if(input.breakShield!==undefined&&typeof input.breakShield!=='boolean')return fail('RAID_UNAVAILABLE');
    const consent=input.breakShield===true;input={...input};delete input.breakShield;
    let defender, revengeOf = null;
    if ((exact(input, ['find']) && input.find === true) || (exact(input, ['next']) && input.next === true)) {
      const hit = raidSearch(accountId, aState, at); if (hit.bot !== undefined) return botTarget(hit.bot, aState);
      if (!hit.defender) return fail('RAID_NO_TARGETS');
      input = { target: db.prepare('SELECT num FROM lab_players WHERE account_id=?').get(hit.defender).num };
    }
    if (exact(input, ['revenge']) && typeof input.revenge === 'string') {
      const src = db.prepare("SELECT * FROM lab_raids WHERE id=? AND epoch=? AND defender=? AND (status='won' OR loot>0)").get(input.revenge, epoch, accountId);
      if (!src || src.settled_at <= at - R.raidRevengeH * HOUR_MS) return fail('RAID_REVENGE_OVER');
      if (db.prepare("SELECT 1 FROM lab_raids WHERE revenge_of=? AND status<>'void'").get(src.id)) return fail('RAID_REVENGE_USED');
      defender = src.attacker; revengeOf = src.id;
    } else if (exact(input, ['target']) && Number.isSafeInteger(input.target)) {
      defender = db.prepare('SELECT account_id FROM lab_players WHERE num=? AND gone=0').get(input.target)?.account_id;
      if (!defender || !row(defender)) return fail('RAID_TARGET_GONE');
    } else return fail('RAID_UNAVAILABLE');
    // the defender's farm is brought up to now; its own events wait for the sweep, so this account's row stays as read
    const d = settle(defender, at); if (!d.ok) return fail('RAID_TARGET_GONE');
    const why = raidBlock(accountId, defender, d.value.state, aState, at, Boolean(revengeOf)); if (why) return fail(why);
    const ownShield=domain.paidShieldUntil?.(aState)??0;if(ownShield>at&&!consent)return fail('RAID_SHIELD_CONFIRM');
    const loot = raidRoom(defender, d.value.state, at); if (loot < 1) return fail('RAID_NOTHING');
    // M7.1: the raid is played on the defender's lab as it stands now
    const cups = cupsFor(aState, d.value.state);
    return ok({ defender, revengeOf, target: { id: 'raid-' + secret().slice(0, 32), name: raidName(defender), seed: randomInt(2147483647), ...guardOf(d.value.state), loot, revenge: Boolean(revengeOf), held: Math.floor(domain.raidBase(d.value.state)), shieldConsent:consent?ownShield:0, field: domain.raidField(d.value.state), ...(cups ? { cups } : {}) } });
  }
  /** Runs a server-only command on an account's latest saved state, inside the caller's transaction. */
  function internal(id, type, payload, at, depth) {
    const first = settle(id, at); if (!first.ok) throw new Error('RAID_SETTLE');
    raidEffects(id, first.value.events, at, depth + 1);
    const current = settle(id, at); if (!current.ok) throw new Error('RAID_SETTLE');
    const result = unpack(domain.execute(current.value.state, { type, payload }, { now: at, active: activeAt(id, at), internal: true }), at);
    if (!result.ok) throw new Error('RAID_INTERNAL');
    const written = db.prepare('UPDATE lab_states SET revision=revision+1,body=?,settled_at=? WHERE account_id=? AND epoch=? AND revision=?').run(canonical(result.value.state), at, id, epoch, current.value.saved.revision);
    if (written.changes !== 1) throw new Error('STORAGE_CONFLICT');
    boardMark(id, result.value.state, at);
    return result.value.result;
  }
  /** A finished raid, o = {r: 'w'|'l'|'d'|'x'} and for an M7.1 breach its share, stars and percent. The defender's farm
   * gives up the CC first, then the raider gets exactly that: a breach takes plan × share even with no stars and always
   * tells the defender; the M7 match took the whole plan on a win. */
  function raidResolve(r, o, at, depth) {
    let loot = 0; const breach = o.share !== undefined && o.r !== 'x';
    if (breach || o.r === 'w') {
      const d = settle(r.defender, at); if (!d.ok) throw new Error('RAID_DEFENDER');
      raidEffects(r.defender, d.value.events, at, depth + 1);
      const room = Math.max(0, Math.min(Math.floor(r.plan * (breach ? o.share : 1)), raidRoom(r.defender, settle(r.defender, at).value.state, at)));
      // M7.2: the defender's cups move the other way of the raider's
      if (room >= 1 || breach) loot = internal(r.defender, 'raid.robbed', { raid: r.id, cc: room, by: raidName(r.attacker), ...(breach ? { stars: o.stars, pct: o.pct } : {}), ...(breach && o.cups ? { cups: -o.cups } : {}), ...(breach && o.honey ? { honey: o.honey } : {}) }, at, depth).cc;
      if (loot > 0) internal(r.attacker, 'raid.loot', { raid: r.id, cc: loot }, at, depth);
    }
    const status = { w: 'won', l: 'lost', d: 'draw' }[o.r] ?? 'void';
    db.prepare('UPDATE lab_raids SET status=?,loot=?,settled_at=?,stars=?,pct=?,cups=? WHERE id=?').run(status, loot, at, breach ? o.stars : null, breach ? o.pct : null, breach ? o.cups ?? 0 : null, r.id);
    audit(r.attacker, 'lab.raid.' + status);
  }
  const OUTCOME = { me: 'w', op: 'l', draw: 'd' };
  /** What decides a raid: the settled event, the finished match or the raider's history entry. */
  const outcomeOf = x => x.breach ? (x.used === false || x.r === 'r' ? { r: 'x' } : { r: x.r ?? OUTCOME[x.winner], share: x.share, stars: x.stars, pct: x.pct, cups: x.cups ?? 0, honey: x.honey ?? 0 }) : { r: x.r ?? OUTCOME[x.winner] ?? 'x' };
  /** Applies raid events of one account (its match settled or called off), inside the caller's transaction. */
  function raidEffects(accountId, events, at, depth = 0) {
    if (depth > 4) return; // a long chain of farms settling each other waits for the sweep
    for (const e of events) {
      if (e.type !== 'raid.settled' && e.type !== 'raid.void') continue;
      const r = db.prepare("SELECT * FROM lab_raids WHERE id=? AND epoch=? AND attacker=? AND status='playing'").get(e.raid, epoch, accountId); if (!r) continue;
      raidResolve(r, e.type === 'raid.void' ? { r: 'x' } : outcomeOf(e), at, depth);
    }
  }
  /** Raids still 'playing' after the match must have ended: the raider's own record decides (a missed event, a closed tab). */
  function raidSweep(at) {
    for (const r of db.prepare("SELECT * FROM lab_raids WHERE epoch=? AND status='playing' AND created_at<? ORDER BY created_at LIMIT 20").all(epoch, at - RAID_STALE_MS)) {
      const a = settle(r.attacker, at); if (!a.ok) continue;
      raidEffects(r.attacker, a.value.events, at);
      if (db.prepare('SELECT status FROM lab_raids WHERE id=?').get(r.id).status !== 'playing') continue;
      const s = a.value.state, m = s.match, h = m?.offer === r.id && m.settled ? (m.mode === 'breach' ? { breach: true, used: m.used, winner: m.winner, ...m.res, cups: m.raid.cupsWon ?? 0 } : { winner: m.winner }) : s.pvp.hist.find(x => x.offer === r.id);
      if (m?.offer === r.id && !m.settled) continue;
      raidResolve(r, h ? outcomeOf(h) : { r: 'x' }, at, 0);
    }
  }
  /** A board another player fought with in this round, close to this player's rating; a bot board when none is saved. */
  function chessOpponent(id, state) {
    const run = state.chess?.run, round = run?.round ?? 1;
    const rows = db.prepare('SELECT account_id,board,ai FROM chess_ghosts WHERE epoch=? AND round=? AND account_id<>? ORDER BY ABS(rating-?),id DESC LIMIT 8').all(epoch, round, id, state.chess?.rating ?? 0);
    if (rows.length) { const g = rows[randomInt(rows.length)]; return { name: raidName(g.account_id), board: JSON.parse(g.board), ai: g.ai ?? 1 }; }
    return { name: 'bot:chess', board: domain.chessBot(round, randomInt(2147483647), domain.chessKinds(run)) };
  }
  // the round just fought is kept for others; at most CHESS_KEEP boards a round
  const CHESS_KEEP = 300;
  function chessKeep(id, state, at) {
    const last = state.chess?.run?.last; if (!last || !last.me.length) return;
    db.prepare('INSERT INTO chess_ghosts(epoch,account_id,round,rating,board,ai,created_at) VALUES(?,?,?,?,?,?,?)').run(epoch, id, last.round, state.chess.rating, JSON.stringify(last.me), last.ai ?? 1, at);
    db.prepare('DELETE FROM chess_ghosts WHERE epoch=? AND round=? AND id<=(SELECT id FROM chess_ghosts WHERE epoch=? AND round=? ORDER BY id DESC LIMIT 1 OFFSET ?)').run(epoch, last.round, epoch, last.round, CHESS_KEEP);
  }
  /* ---------- M7.3 the live chess lobby (decided by the user 29.10.2026) ----------
   * chess.start puts the player in the queue; a lobby opens with lobby.size players, or with whoever waits once the
   * first of them has looked for lobby.search s, bots on the seats left. The server fights every round for the whole
   * lobby at the clock (or once every player standing is ready) and hands each player its side (chess.round). */
  const LOBBY = domain.catalogue?.chess?.lobby, CHESS = domain.catalogue?.chess;
  const lobbyGet = id => { const x = db.prepare('SELECT body FROM chess_lobbies WHERE id=? AND epoch=?').get(id, epoch); return x ? JSON.parse(x.body) : null; };
  const lobbyPut = L => db.prepare('UPDATE chess_lobbies SET body=?,done=?,until=? WHERE id=?').run(JSON.stringify(L), L.done ? 1 : 0, L.until, L.id);
  const unqueue = id => db.prepare('DELETE FROM chess_queue WHERE account_id=? AND epoch=?').run(id, epoch);
  const runOf = (id, at) => { const st = settle(id, at); return st.ok ? { state: st.value.state, run: st.value.state.chess?.run ?? null } : null; };
  function lobbyOpen(list, at) {
    const id = 'L' + at.toString(36) + randomInt(2147483647).toString(36), names = [...(domain.catalogue?.opponents ?? [])];
    const seats = list.map(q => ({ id: q.account_id, name: raidName(q.account_id) }));
    while (seats.length < LOBBY.size) seats.push({ id: 'bot:' + seats.length, name: (names.splice(randomInt(Math.max(1, names.length)), 1)[0] ?? 'bot') + ' (bot)', bot: true });
    const L = domain.lobbyNew(id, seats, randomInt(2147483647), at); L.seeds = seats.map(() => randomInt(2147483647));
    db.prepare('INSERT INTO chess_lobbies(id,epoch,body,done,until,created_at) VALUES(?,?,?,?,?,?)').run(id, epoch, JSON.stringify(L), 0, L.until, at);
    for (const q of list) { unqueue(q.account_id); internal(q.account_id, 'chess.lobby', { lobby: id, until: L.until }, at, 0); }
    audit(list[0].account_id, 'lab.chess.lobby');
  }
  // the queue: players still looking, oldest first; full lobbies at once, the rest once the oldest waited long enough
  function chessMatch(at) {
    const live = [];
    for (const q of db.prepare('SELECT account_id,at FROM chess_queue WHERE epoch=? ORDER BY at').all(epoch)) { if (runOf(q.account_id, at)?.run?.lobby === 'search') live.push(q); else unqueue(q.account_id); }
    while (live.length >= LOBBY.size) lobbyOpen(live.splice(0, LOBBY.size), at);
    if (live.length && live[0].at <= at - LOBBY.search * 1000) lobbyOpen(live.splice(0), at);
  }
  // seats placed by a leave or a round: their players' runs end with that place (a player who left is already done)
  function lobbyPlaced(L, seats, at, skip = null) {
    for (const i of seats) { const x = L.p[i]; if (x.bot || i === skip) continue; const st = runOf(x.id, at)?.run; if (st?.lobby === L.id && !st.done) internal(x.id, 'chess.place', { lobby: L.id, place: x.place }, at, 0); }
  }
  /** Fights the lobby's round now (force: its clock ran out) or once every player standing is ready. */
  function lobbyTick(L, at, force) {
    if (!L || L.done) return;
    const boards = [], ais = [], gone = [];
    for (const [i, x] of L.p.entries()) {
      if (x.place !== null) continue;
      if (x.bot) { boards[i] = domain.chessBot(L.round, ((L.seeds?.[i] ?? i) + L.round * 7919) % 2147483647); ais[i] = 1; continue; }
      const got = runOf(x.id, at);
      if (!got?.run || got.run.lobby !== L.id || got.run.done) { gone.push(i); continue; }
      if (!force && got.run.ready !== L.round) return;
      boards[i] = domain.chessSnapshot(got.run); ais[i] = domain.chessAi(got.state);
    }
    for (const i of gone) lobbyPlaced(L, domain.lobbyLeave(L, i), at, i);
    if (!L.done) { const out = domain.lobbyResolve(L, boards, ais, at); for (const [i, o] of out.entries()) if (o && !L.p[i].bot) internal(L.p[i].id, 'chess.round', { lobby: L.id, ...o }, at, 0); }
    lobbyPut(L);
  }
  // the queue and the lobbies whose clock ran out (with the commands' grace), inside the caller's transaction
  function chessSafe(fn) {
    if (!LOBBY || !domain.lobbyNew) return;
    db.exec('SAVEPOINT chess');
    try { fn(); db.exec('RELEASE chess'); } catch (error) { db.exec('ROLLBACK TO chess'); db.exec('RELEASE chess'); console.error('chess lobby', error?.message); }
  }
  const chessSweep = at => chessSafe(() => {
    chessMatch(at);
    for (const x of db.prepare('SELECT id FROM chess_lobbies WHERE epoch=? AND done=0 AND until<=? ORDER BY until LIMIT 20').all(epoch, at - (CHESS.grace ?? 0) * 1000)) lobbyTick(lobbyGet(x.id), at, true);
  });
  // a player's own lobby commands: into the queue, out of it, ready (the round may go now), or gone from a seat
  function chessAfter(id, type, before, state, at) {
    if (!LOBBY || !domain.lobbyNew) return;
    const r = state.chess?.run;
    if (type === 'chess.start' && r?.lobby === 'search') { db.prepare('INSERT INTO chess_queue(account_id,epoch,rating,at) VALUES(?,?,?,?) ON CONFLICT(account_id,epoch) DO UPDATE SET at=excluded.at').run(id, epoch, state.chess.rating, at); chessMatch(at); }
    else if (before?.lobby === 'search' && r?.lobby !== 'search') unqueue(id);
    else if (before?.lobby && before.lobby !== 'search' && (type === 'chess.ready' || type === 'chess.quit')) {
      const L = lobbyGet(before.lobby), i = L ? L.p.findIndex(x => x.id === id) : -1; if (i < 0 || L.done) return;
      if (type === 'chess.quit') { lobbyPlaced(L, domain.lobbyLeave(L, i), at, i); lobbyPut(L); }
      else { L.p[i].ready = true; lobbyPut(L); lobbyTick(L, at, false); }
    }
  }
  /** What the browser sees of its lobby: the search, or the seats (no account ids), its own seat and this round's rival. */
  function lobbyView(id, state) {
    const r = state?.chess?.run; if (!LOBBY || !r?.lobby) return null;
    if (r.lobby === 'search') { const q = db.prepare('SELECT COUNT(*) AS n, MIN(at) AS first FROM chess_queue WHERE epoch=?').get(epoch); return { search: true, n: Math.min(LOBBY.size, q.n), size: LOBBY.size, fill: (q.first ?? r.startAt) + LOBBY.search * 1000 }; }
    const L = lobbyGet(r.lobby); if (!L) return null;
    const me = L.p.findIndex(x => x.id === id), rival = domain.lobbyRival(L, me);
    return { id: L.id, round: L.round, until: L.until, done: L.done, me, rival: rival?.j ?? null, ghost: rival?.ghost ?? false, p: L.p.map(x => ({ name: x.name, hp: x.hp, place: x.place, bot: x.bot, ready: x.ready })) };
  }
  /** The raid board: today's raids, three targets near this farm's power, revenge, and who came for this farm. */
  function raids(id) {
    db.exec('BEGIN IMMEDIATE');
    try {
      ensure(id); const at = clock(); raidSweep(at);
      const me = settle(id, at); if (!me.ok) { db.exec('ROLLBACK'); return me; }
      raidEffects(id, me.value.events, at);
      const state = settle(id, at).value.state, mine = farmOf(state), saved = other => JSON.parse(row(other).body), targets = [];
      const near = rivals(id, mine, cupsOf(state));
      // saved farms, not settled ones: the list is an estimate, raid.start checks the farm as it is now
      // the closest by cups come first (rivals), the saved cups sort them again
      for (const r of near) {
        if (targets.length >= R.raidTargets * 4) break;
        const s = saved(r.account_id); if (raidBlock(id, r.account_id, s, state, at, false)) continue;
        const loot = raidRoom(r.account_id, s, at), c = cupsFor(state, s);
        if (loot >= 1) targets.push({ num: r.num, name: raidName(r.account_id), power: farmOf(s), lvl: domain.aiLevel(s), loot, held: Math.floor(domain.raidBase(s)), ...(c ? { cups: c.op, win: c.win } : {}) });
      }
      targets.sort((a, b) => Math.abs((a.cups ?? 0) - cupsOf(state)) - Math.abs((b.cups ?? 0) - cupsOf(state))); targets.splice(R.raidTargets);
      const revenge = db.prepare("SELECT * FROM lab_raids r WHERE r.epoch=? AND r.defender=? AND (r.status='won' OR r.loot>0) AND r.settled_at>? AND NOT EXISTS (SELECT 1 FROM lab_raids v WHERE v.revenge_of=r.id AND v.status<>'void') ORDER BY r.settled_at DESC LIMIT 8")
        .all(epoch, id, at - R.raidRevengeH * HOUR_MS).map(r => {
          const s = saved(r.attacker), loot = raidRoom(r.attacker, s, at), why = raidBlock(id, r.attacker, s, state, at, true) ?? (loot < 1 ? 'RAID_NOTHING' : null);
          return { raid: r.id, name: raidName(r.attacker), lvl: domain.aiLevel(s), took: r.loot, at: r.settled_at, until: r.settled_at + R.raidRevengeH * HOUR_MS, loot, blocked: why };
        });
      const defense = db.prepare("SELECT attacker,status,loot,settled_at,stars,pct,cups FROM lab_raids WHERE epoch=? AND defender=? AND status IN ('won','lost','draw') ORDER BY settled_at DESC LIMIT 8").all(epoch, id)
        .map(r => ({ name: raidName(r.attacker), status: r.status, loot: r.loot, at: r.settled_at, ...(r.stars === null ? {} : { stars: r.stars, pct: r.pct }), ...(r.cups ? { cups: -r.cups } : {}) }));
      // Introductory and fallback bots are available only below Silver.
      const botsLeft = domain.raidBotsAllowed(state) ? Math.max(0, R.raidBotStart - (state.pvp?.n ?? 0)) : 0;
      const out = { targets, botsLeft, revenge, defense, today: domain.raidToday(state).n, allowance:domain.raidAllowance?.(state)??null, cups: cupsOf(state), cupsBest: state.pvp?.cupsBest ?? 0, next: domain.raidNextFee?.(state) ?? 0, paidShieldUntil:domain.paidShieldUntil?.(state)??0, shieldUntil:Math.max(shieldUntil(id),domain.paidShieldUntil?.(state)??0), newUntil: newUntil(id), lost: lostToday(id, at), room: raidRoom(id, state, at), power: mine, serverTime: at };
      db.exec('COMMIT'); return ok(out);
    } catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  /* ---------- $DOLLAIR: one finite pool shared by every account, paid in blocks (src/dollair-lab/pool.js) ---------- */
  const BLOCK_MS = POOL.blockSeconds * 1000, LINK_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  if (!db.prepare('SELECT 1 FROM pool_state WHERE epoch=?').get(epoch)) { const at = clock(); db.prepare('INSERT INTO pool_state(epoch,remaining,paid,last_block,blocks,miners,weight,created_at) VALUES(?,?,0,?,0,0,0,?)').run(epoch, POOL.total, at, at); }
  // Since 16.10.2026 the work counter (state.hs) counts $DOLLAIR the AI asked for, no longer hash-seconds.
  // ds_mark is the mark in the new units; a row from before has none and starts from its current counter.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('pool_accounts') WHERE name='ds_mark'").get()) db.exec('ALTER TABLE pool_accounts ADD COLUMN ds_mark REAL');
  const poolRow = () => db.prepare('SELECT * FROM pool_state WHERE epoch=?').get(epoch);
  const minerRow = id => db.prepare('SELECT * FROM pool_accounts WHERE account_id=? AND epoch=?').get(id, epoch) ?? null;
  const referrerOf = id => db.prepare('SELECT referrer_id FROM pool_referrals WHERE account_id=? AND epoch=?').get(id, epoch)?.referrer_id ?? null;
  // Pool work (the AI's requested $DOLLAIR) only grows at the standard game speed, in the domain's own simulation.
  const hashOf = state => state.speed === domain.RULES?.poolSpeed ? domain.metrics?.(state)?.hash ?? 0 : 0;
  // An account keeps working between requests while it is open in a tab or inside the domain's offline window.
  const liveNow = (id, state, at) => hashOf(state) > 0 && (activeAt(id, at) || state.offlineH < (domain.RULES?.offlineCapH ?? 0) - 1e-9);
  /** Closes the current block once BLOCK_MS have passed: settles every account that may have worked,
   * splits the block's emission by the work done and credits it. Runs inside the caller's transaction. */
  function poolTick(at) {
    const p = poolRow(); if (at - p.last_block < BLOCK_MS) return false;
    const seconds = (at - p.last_block) / 1000, miners = [], seen = new Map();
    // >= : an account created in the same millisecond as the last block has not been counted yet
    const ids = db.prepare('SELECT account_id FROM lab_states WHERE epoch=? AND settled_at>=? UNION SELECT account_id FROM pool_accounts WHERE epoch=? AND live=1').all(epoch, p.last_block, epoch).map(r => r.account_id);
    for (const id of ids) {
      const settled = settle(id, at); if (!settled.ok) continue;
      raidEffects(id, settled.value.events, at);
      // a progress reset (new lab, new createdAt) starts the work counter again; the mined balance stays
      const state = settled.value.state, prev = minerRow(id), hs = state.hs ?? 0, mark = prev && prev.born === state.createdAt ? (prev.ds_mark ?? hs) : 0;
      // Only wallet-signed accounts mine: a guest costs nothing to create. A guest's work still moves the mark,
      // so signing in later starts mining from the next block instead of cashing in the guest time.
      const wallet = hasWallet(id);
      miners.push({ id, work: wallet ? Math.max(0, hs - mark) : 0, referrer: referrerOf(id), refActive: wallet && state.q >= POOL.refMinQuest });
      seen.set(id, { hs, born: state.createdAt, live: liveNow(id, state, at) });
    }
    const out = distribute({ remaining: p.remaining, seconds, miners });
    const upsert = db.prepare(`INSERT INTO pool_accounts(account_id,epoch,mined,ref_earned,hs_mark,born,weight,ref_weight,last_reward,last_seconds,last_block,live,ds_mark) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(account_id,epoch) DO UPDATE SET mined=mined+excluded.mined,ref_earned=ref_earned+excluded.ref_earned,hs_mark=excluded.hs_mark,ds_mark=excluded.ds_mark,born=excluded.born,weight=excluded.weight,ref_weight=excluded.ref_weight,
      last_reward=excluded.last_reward,last_seconds=excluded.last_seconds,last_block=excluded.last_block,live=excluded.live`);
    let active = 0;
    for (const m of miners) {
      const r = out.rows.get(m.id), s = seen.get(m.id); if (r.w > 0) active++;
      upsert.run(m.id, epoch, r.total, r.ref, s.hs, s.born, r.w, r.refW, r.total, seconds, at, s.live ? 1 : 0, s.hs);
    }
    db.prepare('UPDATE pool_state SET remaining=?,paid=?,last_block=?,blocks=blocks+1,miners=?,weight=? WHERE epoch=?').run(Math.max(0, p.remaining - out.paid), p.paid + out.paid, at, active, out.weightTotal, epoch);
    return true;
  }
  // A failed block never takes a player's request down with it: its writes are rolled back and the next request retries.
  function poolSafe(at) { db.exec('SAVEPOINT pool'); try { poolTick(at); db.exec('RELEASE pool'); } catch { db.exec('ROLLBACK TO pool'); db.exec('RELEASE pool'); } }
  function poolSweep() { db.exec('BEGIN IMMEDIATE'); try { const at = clock(); raidSweep(at); poolSafe(at); boardSafe(at); chessSweep(at); market?.sweep(at); db.exec('COMMIT'); } catch { db.exec('ROLLBACK'); } }
  function boardSafe(at) { db.exec('SAVEPOINT board'); try { boardTick(at); db.exec('RELEASE board'); } catch { db.exec('ROLLBACK TO board'); db.exec('RELEASE board'); } }
  function referralCode(id) {
    const found = db.prepare('SELECT code FROM pool_codes WHERE account_id=?').get(id); if (found) return found.code;
    for (let n = 0; n < 8; n++) {
      let code = ''; for (let i = 0; i < 8; i++) code += LINK_ABC[randomInt(LINK_ABC.length)];
      if (db.prepare('INSERT OR IGNORE INTO pool_codes(code,account_id) VALUES(?,?)').run(code, id).changes === 1) return code;
    }
    return null;
  }
  function poolView(id, state) {
    const p = poolRow(), me = minerRow(id), wallet = hasWallet(id), hash = hashOf(state), mined = me?.mined ?? 0;
    const inLast = Boolean(me && me.last_block === p.last_block), refW = inLast ? me.ref_weight : 0;
    const referees = db.prepare('SELECT COUNT(*) AS n FROM pool_referrals WHERE epoch=? AND referrer_id=?').get(epoch, id).n;
    const usdg = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(CAST(ref_paid AS INTEGER)),0) AS units FROM lab_payments WHERE ref_account=? AND ref_paid IS NOT NULL').get(id);
    // E07: the last block's other requests one by one, so the estimate shares out a capped lab's part as the block does
    const others = db.prepare('SELECT weight+ref_weight AS w FROM pool_accounts WHERE epoch=? AND last_block=? AND account_id<>? AND weight+ref_weight>0').all(epoch, p.last_block, id).map(r => r.w);
    const rateWithWallet = estimate({ remaining: p.remaining, rate: hash, refW, others });
    // cap: the most one account receives per second now; atCap: this lab asks for more and is held there
    const cap = shareCap(p.remaining), atCap = rateWithWallet > 0 && rateWithWallet >= cap * (1 - 1e-9);
    return { total: POOL.total, remaining: p.remaining, paid: p.paid, blockAt: p.last_block, blockSeconds: POOL.blockSeconds, blocks: p.blocks, miners: p.miners, emission: emissionRate(p.remaining),
      mined, refEarned: me?.ref_earned ?? 0, lastReward: me?.last_reward ?? 0, hash, weight: wallet ? hash : 0, mining: state.speed === domain.RULES?.poolSpeed,
      walletRequired: !wallet, rate: wallet ? rateWithWallet : 0, rateWithWallet, cap, atCap,
      rules: { halfLifeDays: POOL.halfLifeDays, maxShare: POOL.maxShare, refShare: POOL.refShare, refCap: POOL.refCap, refMinQuest: POOL.refMinQuest, refBindHours: POOL.refBindHours },
      referral: { code: wallet ? referralCode(id) : null, invited: Boolean(referrerOf(id)), referees, refWeight: refW,
        // USDG from friends' purchases, paid by the store contract straight to this wallet
        usdg: { earned: String(usdg.units), purchases: usdg.n, bought: bought(id) } } };
  }
  /** Binds this (new) account to the owner of a referral code, once. */
  function referralBind(accountId, code) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const at = clock(); ensure(accountId, at);
      const owner = db.prepare('SELECT account_id FROM pool_codes WHERE code=?').get(code)?.account_id ?? null;
      let error = null;
      if (!owner) error = 'REF_CODE_INVALID';
      else if (owner === accountId) error = 'REF_SELF';
      else if (referrerOf(accountId)) error = 'REF_ALREADY';
      else if (at - db.prepare('SELECT created_at FROM lab_epochs WHERE account_id=? AND epoch=?').get(accountId, epoch).created_at > POOL.refBindHours * 3600000) error = 'REF_TOO_LATE';
      else { const mine = account(accountId)?.wallet; if (mine && mine === account(owner)?.wallet) error = 'REF_SELF'; }
      // no rings: the new referrer must not already be downstream of this account
      for (let x = owner, n = 0; !error && x && n < 64; n++) { if (x === accountId) error = 'REF_CYCLE'; x = referrerOf(x); }
      if (error) { db.exec('ROLLBACK'); return fail(error); }
      db.prepare('INSERT INTO pool_referrals(account_id,epoch,referrer_id,created_at) VALUES(?,?,?,?)').run(accountId, epoch, owner, at);
      audit(accountId, 'lab.ref.bound');
      db.exec('COMMIT'); return ok(view(accountId));
    } catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  function session(session) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const at = clock(); raidSweep(at); poolSafe(at); chessSweep(at);
      const result = settle(session.accountId, at);
      if (!result.ok) { db.exec('ROLLBACK'); return result; }
      raidEffects(session.accountId, result.value.events, at);
      db.exec('COMMIT');
      // A committed inbox survives an unreadable or full gameplay save and is retried on another read.
      try { paidMarket?.deliverPending(session.accountId); } catch { /* leave the inbox outstanding */ }
      return ok(view(session.accountId, result.value.events));
    } catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  function mutate(session, kind, input) {
    const names = kind === 'presence' ? ['accountId', 'epoch', 'id', 'revision', 'active'] : ['accountId', 'epoch', 'id', 'revision', 'type', 'payload'];
    if (!exact(input, names) || !validId(input.id) || !Number.isSafeInteger(input.revision) || input.revision < 0 || (kind === 'presence' ? typeof input.active !== 'boolean' : typeof input.type !== 'string' || !plain(input.payload))) return fail('REQUEST_INVALID');
    if (input.accountId !== session.accountId) return fail('ACCOUNT_CHANGED');
    if (input.epoch !== epoch) return fail('EPOCH_MISMATCH', { epoch });
    const semantic = structuredClone(input); delete semantic.revision;
    const hash = digest(canonical({ kind, input: semantic }));
    db.exec('BEGIN IMMEDIATE');
    try {
      ensure(session.accountId); if (kind === 'command' && input.type?.startsWith('chess.')) chessSweep(clock());
      const prior = db.prepare('SELECT intent_hash,result FROM lab_receipts WHERE account_id=? AND epoch=? AND intent_id=?').get(session.accountId, epoch, input.id);
      if (prior) {
        db.exec('COMMIT'); if (prior.intent_hash !== hash) return fail('IDEMPOTENCY_CONFLICT');
        const result = JSON.parse(prior.result);
        return result.ok ? ok({ ...view(session.accountId), result: result.value?.result ?? null, duplicate: true }) : { ...result, value: view(session.accountId) };
      }
      const saved = row(session.accountId);
      if (input.revision !== saved.revision) { db.exec('COMMIT'); return { ...fail('REVISION_CONFLICT', {}, true), value: view(session.accountId) }; }
      const at = clock(); poolSafe(at);
      const advanced = settle(session.accountId, at);
      if (!advanced.ok) { db.exec('ROLLBACK'); return advanced; }
      let result, raid = null, entropy = null;
      if (kind === 'presence') {
        db.prepare('INSERT INTO lab_presence(account_id,epoch,token_hash,active_until) VALUES(?,?,?,?) ON CONFLICT(account_id,epoch,token_hash) DO UPDATE SET active_until=excluded.active_until').run(session.accountId, epoch, session.tokenHash, input.active ? at + PRESENCE_MS : at);
        result = ok({ state: advanced.value.state, events: advanced.value.events });
      } else {
        const active = Boolean(db.prepare('SELECT 1 FROM lab_presence WHERE account_id=? AND epoch=? AND active_until>? LIMIT 1').get(session.accountId, epoch, at));
        if (input.type === 'settings.update') {
          if (!exact(input.payload, ['settings']) || !validSettings(input.payload.settings)) result = fail('SETTINGS_INVALID');
          else { const next = structuredClone(advanced.value.state); next.settings = structuredClone(input.payload.settings); result = ok({ state: checked(next, at), result: null, events: advanced.value.events }); }
        } else if (input.type.startsWith('market.')) {
          result = market?.command(session.accountId, input.type, input.payload, advanced.value.state, advanced.value.events, at) ?? fail('MARKET_DISABLED');
        } else if (paidOnly && PAID_ONLY.includes(input.type)) result = fail('PAYMENT_REQUIRED');
        else if (input.type === 'speed.set' && !testSpeeds && input.payload?.value !== standardSpeed) result = fail('SPEED_LOCKED');
        else if (!testSpeeds && TEST_ONLY.includes(input.type)) result = fail('TEST_ONLY');
        else {
          let executed;
          // Arena seeds and wheel spins come from the server's CSPRNG, never from the client or the predictable state RNG.
          let payload = input.payload;
          if (['arena.find', 'arena.next', 'chess.start', 'wheel.spin', 'demo.drop.buy'].includes(input.type)) payload = { ...input.payload, entropy: entropy = randomInt(2147483647), ...(input.type === 'chess.start' && LOBBY ? { lobby: true } : {}) };
          // M7.2 chess: the server picks the round's opponent, a saved board of another player or a bot board
          else if (input.type === 'chess.ready') payload = { opponent: chessOpponent(session.accountId, advanced.value.state) };
          // Raids: the server picks the target; the client names only a farm from its list or a raid to avenge.
          else if (input.type === 'raid.start' || input.type === 'raid.next') { const pick = raidPick(session.accountId, input.type === 'raid.next' ? { next: true, ...(input.payload?.breakShield === true ? { breakShield: true } : {}) } : input.payload, advanced.value.state, at); if (pick.ok) { raid = pick.value; payload = { target: raid.target }; } else result = pick; }
          if (!result) try { executed = domain.execute(advanced.value.state, { type: input.type, payload }, { now: at, active, seasonAnchor }); }
          catch (error) {
            if (typeof error.code !== 'string' || ['INVALID_STATE', 'INVALID_STATE_VERSION', 'INVALID_OCCUPANCY', 'INVALID_POSITION', 'INVALID_GPU', 'INVALID_ARENA', 'INVALID_SETTINGS'].includes(error.code)) throw error;
            result = fail(error.code, error.details ?? {}, ['REPAIR_NOT_READY', 'ACTIVE_REQUIRED'].includes(error.code));
          }
          // A domain rejection is a command result. Invalid returned state is a
          // server failure: validate outside that catch, then roll back everything.
          if (!result) {
            result = unpack(executed, at);
            if (result.ok && market?.blocksDebit(session.accountId, advanced.value.state.store, result.value.state.store, at)) result = fail('MARKET_ITEM_RESERVED');
            if (result.ok) result.value.events = [...advanced.value.events, ...result.value.events];
          }
        }
      }
      if (result.ok) {
        const nextSettings = kind === 'command' && input.type === 'settings.update' ? input.payload.settings : JSON.parse(saved.settings);
        if (!validSettings(nextSettings)) { db.exec('ROLLBACK'); return fail('SETTINGS_INVALID'); }
        const written = db.prepare('UPDATE lab_states SET revision=revision+1,body=?,settings=?,settled_at=? WHERE account_id=? AND epoch=? AND revision=?').run(canonical(result.value.state), canonical(nextSettings), at, session.accountId, epoch, saved.revision);
        if (written.changes !== 1) throw new Error('STORAGE_CONFLICT');
        boardMark(session.accountId, result.value.state, at);
        if (raid?.defender) { db.prepare("INSERT INTO lab_raids(id,epoch,attacker,defender,revenge_of,plan,status,created_at) VALUES(?,?,?,?,?,?,'playing',?)").run(raid.target.id, epoch, session.accountId, raid.defender, raid.revengeOf, raid.target.loot, at); audit(session.accountId, 'lab.raid.start'); }
        else if (raid) audit(session.accountId, 'lab.raid.bot');
        if (input.type === 'chess.ready' && !advanced.value.state.chess?.run?.lobby) chessKeep(session.accountId, result.value.state, at);
        chessSafe(() => chessAfter(session.accountId, input.type, advanced.value.state.chess?.run, result.value.state, at));
        if (input.type === 'wheel.spin') wheelLog(session.accountId, result.value.events, entropy, at);
        raidEffects(session.accountId, result.value.events, at);
      } else raidEffects(session.accountId, advanced.value.events, at); // a rejected command still settled the match
      const recorded = result.ok ? ok({ events: result.value.events, result: result.value.result ?? null }) : result;
      if (!result.error?.retryable) db.prepare('INSERT INTO lab_receipts(account_id,epoch,intent_id,intent_hash,result,created_at) VALUES(?,?,?,?,?,?)').run(session.accountId, epoch, input.id, hash, canonical(recorded), at);
      db.exec('COMMIT');
      return result.ok ? ok({ ...view(session.accountId, result.value.events), result: result.value.result ?? null }) : { ...result, value: view(session.accountId) };
    } catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }

  /* ---------- on-chain shop orders (server/dollair-lab/payments.mjs) ---------- */
  // M6: a purchase by an invited player pays its referrer a share in the store contract.
  // ref_wallet is the referrer the server vouched for at order time, ref_paid what the chain says it received.
  for (const column of ['ref_account', 'ref_wallet', 'ref_paid']) if (!db.prepare("SELECT 1 FROM pragma_table_info('lab_payments') WHERE name=?").get(column)) db.exec(`ALTER TABLE lab_payments ADD COLUMN ${column} TEXT`);
  // NULL predates M10: preserve the lifetime terms of an already opened Beep order.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('lab_payments') WHERE name='bot_service_v'").get()) db.exec('ALTER TABLE lab_payments ADD COLUMN bot_service_v INTEGER');
  // ETH checkout (25.10.2026): currency NULL is USDG; an ETH order holds its quote (pay_wei) and where it goes (pay_to)
  for (const column of ['currency', 'pay_wei', 'pay_to', 'paid_wei']) if (!db.prepare("SELECT 1 FROM pragma_table_info('lab_payments') WHERE name=?").get(column)) db.exec(`ALTER TABLE lab_payments ADD COLUMN ${column} TEXT`);
  for (const [column, type] of Object.entries({ sol_cluster: 'TEXT', sol_payer: 'TEXT', sol_lamports: 'TEXT', sol_fee: 'TEXT', sol_message: 'TEXT', sol_signed: 'TEXT', sol_last_height: 'INTEGER' })) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('lab_payments') WHERE name=?").get(column)) db.exec(`ALTER TABLE lab_payments ADD COLUMN ${column} ${type}`);
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS lab_payments_sol_signature ON lab_payments(tx_hash) WHERE currency='SOL' AND tx_hash IS NOT NULL; CREATE INDEX IF NOT EXISTS lab_payments_sol_pending ON lab_payments(sol_cluster,created_at) WHERE status='pending' AND sol_signed IS NOT NULL");
  const paymentRow = orderId => db.prepare('SELECT * FROM lab_payments WHERE order_id=?').get(orderId) ?? null;
  const orderView = p => p && { id: p.order_id, type: p.type, itemId: p.item_id, item: p.item, amount: p.currency === 'SOL' ? p.sol_lamports : p.amount, chainId: p.chain_id, store: p.store, status: p.status,
    txHash: p.tx_hash, buyer: p.buyer, createdAt: p.created_at, expiresAt: p.expires_at, grantedAt: p.granted_at, referrer: p.ref_wallet ?? null,
    currency: p.currency ?? 'USDG', wei: p.pay_wei ?? null, payTo: p.pay_to ?? null, paidWei: p.paid_wei ?? null,
    ...(p.currency === 'SOL' ? { cluster: p.sol_cluster, payer: p.sol_payer, lamports: p.sol_lamports, feeLamports: p.sol_fee, usdAmount: p.amount } : {}) };
  const bought = id => Boolean(db.prepare("SELECT 1 FROM lab_payments WHERE account_id=? AND status='granted' AND COALESCE(currency,'USDG')!='SOL' LIMIT 1").get(id));
  /** The wallet that earns a share of this account's USDG purchases, or null: the friend has a wallet and finished
   * the referral goals, the referrer has another wallet and made a USDG purchase of its own. */
  function referrerWallet(accountId, state) {
    const boss = referrerOf(accountId), mine = account(accountId)?.wallet, theirs = boss && account(boss)?.wallet;
    if (!boss || !mine || !theirs || theirs === mine || !(state.q >= POOL.refMinQuest) || !bought(boss)) return null;
    return { account: boss, wallet: theirs };
  }
  /** Reuses an open order for the same item (always one with a transaction in flight) so a player never pays twice by retrying. */
  function openOrder(accountId, { orderId, type, id, item, amount, chainId, store: storeAddress, fromBlock, ttl, referrals = false, currency = 'USDG', wei = null, payTo = null, sol = null }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const at=clock(),advanced=settle(accountId,at);if(!advanced.ok){db.exec('ROLLBACK');return advanced;}raidEffects(accountId,advanced.value.events,at);const state=JSON.parse(row(accountId).body), check=domain.purchasable(state,type,id);
      if (!check.ok) { db.exec('ROLLBACK'); return fail(check.reason); }
      if(type==='shop.upgrade'&&id==='season')id='season:'+state.season.id;
      const open = sol
        ? db.prepare("SELECT * FROM lab_payments WHERE account_id=? AND epoch=? AND type=? AND item_id=? AND sol_cluster=? AND status='pending' AND tx_hash IS NOT NULL LIMIT 1").get(accountId, epoch, type, id, sol.cluster)
        : db.prepare("SELECT * FROM lab_payments WHERE account_id=? AND epoch=? AND type=? AND item_id=? AND store=? AND COALESCE(currency,'USDG')=? AND status='pending' AND (tx_hash IS NOT NULL OR expires_at>?) ORDER BY created_at DESC LIMIT 1").get(accountId, epoch, type, id, storeAddress, currency, at);
      if (open) { db.exec('COMMIT'); return ok({ order: orderView(open), reused: true }); }
      // Only a signed order may be broadcast. Replacing an unsigned quote revokes the old message atomically.
      if (sol) db.prepare("UPDATE lab_payments SET status='failed' WHERE account_id=? AND epoch=? AND type=? AND item_id=? AND sol_cluster=? AND status='pending' AND tx_hash IS NULL").run(accountId, epoch, type, id, sol.cluster);
      const limited = type === 'shop.pack' && limitOf(id);
      if (limited) { const s = stock(id, at, accountId); if (!s.mine && s.left <= 0) { db.exec('ROLLBACK'); return fail('SOLD_OUT', { limit: s.limit }); } ttl = Math.min(ttl, HOLD_MS); }
      if (type === 'shop.upgrade' && seriesOf(id)) { const s = seriesStock(id, at, accountId); if (s.left <= 0) { db.exec('ROLLBACK'); return fail('SOLD_OUT', { limit: s.limit }); } ttl = Math.min(ttl, HOLD_MS); }
      const ref = referrals && currency === 'USDG' ? referrerWallet(accountId, state) : null;
      db.prepare('INSERT INTO lab_payments(order_id,account_id,epoch,type,item_id,item,amount,chain_id,store,from_block,status,created_at,expires_at,ref_account,ref_wallet,bot_service_v,currency,pay_wei,pay_to) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(orderId, accountId, epoch, type, id, item, amount, chainId, storeAddress, fromBlock, 'pending', at, at + ttl, ref?.account ?? null, ref?.wallet ?? null, type==='shop.upgrade'&&id==='bot'?1:null,
          currency === 'USDG' ? null : currency, wei, payTo);
      if (sol) db.prepare('UPDATE lab_payments SET sol_cluster=?,sol_payer=?,sol_lamports=?,sol_fee=?,sol_message=?,sol_last_height=? WHERE order_id=?')
        .run(sol.cluster, sol.payer, sol.lamports, sol.fee, sol.message, sol.lastHeight, orderId);
      audit(accountId, 'lab.pay.order');
      db.exec('COMMIT'); return ok({ order: orderView(paymentRow(orderId)), reused: false });
    } catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  const attachTx = (accountId, orderId, txHash) => db.prepare("UPDATE lab_payments SET tx_hash=? WHERE order_id=? AND account_id=? AND status='pending'").run(txHash, orderId, accountId);
  function attachSolana(orderId, txHash, signed) {
    const at = clock();
    const result = db.prepare(`UPDATE OR IGNORE lab_payments SET tx_hash=?,sol_signed=? WHERE order_id=? AND status='pending' AND expires_at>? AND tx_hash IS NULL`)
      .run(txHash, signed, orderId, at);
    return result.changes === 1 || paymentRow(orderId)?.tx_hash === txHash;
  }
  const pendingSolana = (cluster, after, limit) => db.prepare("SELECT rowid AS cursor,* FROM lab_payments WHERE sol_cluster=? AND status='pending' AND sol_signed IS NOT NULL AND rowid>? ORDER BY rowid LIMIT ?").all(cluster, after, limit);
  const failSolana = (id, hash) => db.prepare("UPDATE lab_payments SET status='failed',sol_signed=NULL WHERE order_id=? AND tx_hash=? AND status='pending'").run(id, hash);
  /** E05: a payment the chain shows for this order (still confirming) keeps its limited slot HOLD_MS longer, within HOLD_MAX_MS. */
  const holdOrder = (accountId, orderId, at = clock()) => db.prepare("UPDATE lab_payments SET expires_at=MIN(created_at+?,MAX(expires_at,?)) WHERE order_id=? AND account_id=? AND status='pending'").run(HOLD_MAX_MS, at + HOLD_MS, orderId, accountId);
  const payOrders = accountId => db.prepare("SELECT * FROM lab_payments WHERE account_id=? AND epoch=? AND (status='refund' OR status='pending' AND (tx_hash IS NOT NULL OR expires_at>?)) ORDER BY created_at DESC LIMIT 20")
    .all(accountId, epoch, clock()).map(orderView);
  /** What the player bought with USDG: delivered items and paid duplicates kept for a refund, newest first. */
  const payHistory = accountId => db.prepare("SELECT * FROM lab_payments WHERE account_id=? AND epoch=? AND status IN ('granted','refund') ORDER BY COALESCE(granted_at,created_at) DESC LIMIT 20")
    .all(accountId, epoch).map(orderView);
  /** Applies a verified payment once: the item, the state revision and the order status change in one transaction. */
  function grantOrder(accountId, orderId, proof) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const p = paymentRow(orderId);
      if (!p || p.account_id !== accountId || p.epoch !== epoch) { db.exec('ROLLBACK'); return fail('ORDER_NOT_FOUND'); }
      if (p.status !== 'pending') { db.exec('COMMIT'); return ok({ ...view(accountId), result: { status: p.status, order: orderView(p), duplicate: true } }); }
      if (p.currency === 'SOL' && (!p.sol_signed || p.tx_hash !== proof.txHash || p.sol_payer !== proof.buyer || p.amount !== proof.amount)) { db.exec('ROLLBACK'); return fail('SOL_ORDER_CLOSED'); }
      const at = clock(), advanced = settle(accountId, at);
      if (!advanced.ok) { db.exec('ROLLBACK'); return advanced; }
      let executed = null, status = 'granted', events = advanced.value.events;
      const before = rankOf(accountId)?.rank ?? null;
      const pack = p.type === 'shop.pack' && limitOf(p.item_id);
      const series = p.type === 'shop.upgrade' && seriesOf(p.item_id);
      const serial = series ? seriesSold(p.item_id) + 1 : null;
      const soldOut = p.currency === 'SOL' && (pack && soldTo(p.item_id).length >= pack.limit ||
        series && serial > domain.catalogue.series.find(x => x.id === series.series).limit);
      if (soldOut) status = 'refund';
      else try { executed = domain.execute(advanced.value.state, { type: 'purchase.grant', payload: { type: p.type, id: p.item_id, order: p.order_id, ...(p.type==='shop.pack'?{priceCents:Number(proof.amount)/10_000}:{}), ...(p.type==='shop.upgrade'&&p.item_id==='bot'?{botServiceVersion:p.bot_service_v??0}:{}), ...(series ? { serial } : {}) } }, { now: at, active: false, internal: true }); }
      // Paid for something the account already owns (two tabs, two orders): keep the proof for a refund.
      catch (error) { if (typeof error.code !== 'string' || error.code.startsWith('INVALID_')) throw error; status = 'refund'; }
      if (executed) {
        const result = unpack(executed, at); if (!result.ok) { db.exec('ROLLBACK'); return result; }
        events = [...events, ...result.value.events];
        const written = db.prepare('UPDATE lab_states SET revision=revision+1,body=?,settled_at=? WHERE account_id=? AND epoch=? AND revision=?').run(canonical(result.value.state), at, accountId, epoch, row(accountId).revision);
        if (written.changes !== 1) throw new Error('STORAGE_CONFLICT');
        boardMark(accountId, result.value.state, at);
      }
      // only the referrer the server vouched for is credited, with what the contract actually sent it
      const refPaid = p.ref_wallet && proof.referral?.wallet.toLowerCase() === p.ref_wallet ? proof.referral.amount : null;
      db.prepare('UPDATE lab_payments SET status=?,tx_hash=?,buyer=?,paid_amount=?,granted_at=?,ref_paid=?,paid_wei=?,sol_signed=NULL WHERE order_id=?').run(status, proof.txHash, proof.buyer, p.currency === 'SOL' ? null : proof.amount, at, refPaid, proof.wei ?? null, orderId);
      audit(accountId, status === 'granted' ? 'lab.pay.granted' : 'lab.pay.refund_needed');
      // the feed shows the place before and right after the purchase
      if (status === 'granted') { player(accountId); db.prepare('INSERT INTO board_feed(order_id,rank_before,rank_after) VALUES(?,?,?)').run(orderId, before, rankOf(accountId)?.rank ?? null); }
      raidEffects(accountId, events, at);
      db.exec('COMMIT');
      return ok({ ...view(accountId, events), result: { status, order: orderView(paymentRow(orderId)) } });
    } catch { db.exec('ROLLBACK'); return fail('SERVER_UNAVAILABLE', {}, true); }
  }
  /* Device link: a one-time 8-letter code moves an account to another browser, e.g. the iPhone
   * Home Screen app, which never shares Safari's cookies. Only the hash is stored. */
  const LINK_MS = 10 * 60 * 1000;
  const linkCreate = accountId => {
    const at = clock(); let code = '';
    for (let i = 0; i < 8; i++) code += LINK_ABC[randomInt(LINK_ABC.length)];
    db.prepare('DELETE FROM lab_links WHERE account_id=? OR expires_at<=?').run(accountId, at);
    db.prepare('INSERT INTO lab_links(code_hash,account_id,expires_at) VALUES(?,?,?)').run(digest(code), accountId, at + LINK_MS);
    audit(accountId, 'lab.link.created'); return { code, expiresAt: at + LINK_MS };
  };
  const linkTake = code => {
    const hash = digest(code), row = db.prepare('SELECT account_id,expires_at FROM lab_links WHERE code_hash=?').get(hash);
    if (!row) return null; db.prepare('DELETE FROM lab_links WHERE code_hash=?').run(hash);
    return row.expires_at > clock() ? row.account_id : null;
  };

  return { db, identityDB, domain, epoch, serial, account, wallets, hasWallet, audit, newSession, authenticate, authenticateX, ensure, view, session, mutate,
    raids, raidSweep, marketView, paidMarket,
    paymentRow, orderView, openOrder, attachTx, attachSolana, pendingSolana, failSolana, holdOrder, payOrders, payHistory, grantOrder, linkCreate, linkTake, poolTick, poolSweep, referralBind,
    boards, profileSet, playerGone, boardTick,
    revokePresence: session => db.prepare('DELETE FROM lab_presence WHERE account_id=? AND epoch=? AND token_hash=?').run(session.accountId, epoch, session.tokenHash),
    close: () => { if (!closed) { closed = true; db.close(); } },
  };
}
