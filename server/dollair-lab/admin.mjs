import { randomBytes, createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { getAddress, verifyMessage } from 'ethers';
import { analyticsReport } from '../../tools/server/analytics.mjs';
import { ok, fail, exact, plain, digest, canonical } from './protocol.mjs';

/** Owner admin panel (/admin) and player reports.
 *
 * Admin: a wallet from DL_ADMIN_WALLETS signs a one-time message; the server keeps only the hash of a separate
 * admin cookie (__Host-dl_admin, SameSite=Strict, 12 h). The game session never grants admin rights.
 *
 * Reports: players send TEXT only (JSON, 64 KB request cap, 4000 characters). No files are accepted, nothing
 * from a report is executed, parsed as HTML, written to disk or used as a path: it is stored through bound
 * SQLite parameters and the admin page shows it with textContent. Control and bidi-override characters are
 * removed so a report cannot disguise itself in the panel. */
export const ADMIN_SESSION_MS = 12 * 3600000;
export const REPORT_KINDS = ['bug', 'payment', 'idea', 'other', 'error'];
export const REPORT_STATUSES = ['new', 'progress', 'done', 'spam'];
export const REPORT_TEXT_MAX = 4000;
const CONTEXT_KEYS = ['build', 'screen', 'panel', 'ua', 'locale', 'url', 'source', 'line', 'col', 'order'];
const HOUR = 3600000, DAY = 86400000;
// Exception messages/stacks can contain RPC credentials, auth headers or wallet material.
// Persist only bounded classifications, never arbitrary properties of an exception.
const ERROR_NAMES = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'URIError', 'EvalError', 'AggregateError']);
const ERROR_CODES = new Set(['NETWORK_ERROR', 'TIMEOUT', 'CALL_EXCEPTION', 'BAD_DATA', 'INVALID_ARGUMENT', 'NUMERIC_FAULT',
  'UNSUPPORTED_OPERATION', 'ECONNRESET', 'ECONNREFUSED', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE',
  'SQLITE_BUSY', 'SQLITE_LOCKED', 'SQLITE_ERROR', 'ERR_SQLITE_ERROR', 'SERVER_UNAVAILABLE', 'MARKET_FINALITY_UNAVAILABLE',
  'MARKET_RPC_DISAGREEMENT', 'MARKET_QUOTE_MISSING', 'MARKET_EVENT_CONFLICT', 'MARKET_FILL_CONFLICT', 'MARKET_INVALID_DELIVERY']);
const LAB_ERROR_ROUTES = new Set(['session', 'state', 'command', 'presence', 'logout', 'profile', 'report', 'boards', 'raids',
  'wallet/config', 'wallet/challenge', 'wallet/verify', 'link/create', 'link/claim', 'referral/bind',
  'pay/config', 'pay/order', 'pay/confirm', 'pay/orders', 'pay/balance', 'market'].map(route => '/api/lab/' + route)
  .concat('/internal/market-settlement', '/internal/market-delivery'));

/** Keeps printable text and line breaks only: no control, zero-width-joiner tricks or bidi overrides. */
export function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F​-‏‪-‮⁠-⁯﻿￹-￻]/g, '')
    .replace(/\n{4,}/g, '\n\n\n').trim();
  return [...text].length > max ? null : text;
}
export function adminWallets(raw = process.env.DL_ADMIN_WALLETS ?? '') {
  const list = new Set();
  for (const part of raw.split(/[\s,]+/).filter(Boolean)) list.add(getAddress(part).toLowerCase());
  return list;
}

export function createAdmin({ store, origin, cookieSecure, now, clientIp, wallets = adminWallets(), payments = null, dbPath = null, testSpeeds = false, startedAt = Date.now() }) {
  const db = store.db, host = new URL(origin).host;
  // node:sqlite rejects named values a statement does not use; filters share one argument object, so drop the extras
  const prep = text => {
    const st = db.prepare(text), names = new Set((text.match(/:[A-Za-z]\w*/g) ?? []).map(m => m.slice(1)));
    const bind = a => a.length === 1 && plain(a[0]) ? [Object.fromEntries(Object.entries(a[0]).filter(([k]) => names.has(k)))] : a;
    return { all: (...a) => st.all(...bind(a)), get: (...a) => st.get(...bind(a)), run: (...a) => st.run(...bind(a)) };
  };
  const cookieName = `${cookieSecure ? '__Host-' : ''}dl_admin`;
  db.exec(`CREATE TABLE IF NOT EXISTS admin_sessions(token_hash TEXT PRIMARY KEY, wallet TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS lab_reports(id INTEGER PRIMARY KEY, account_id TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '{}',
      ip_hash TEXT, fingerprint TEXT, count INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'new', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS lab_reports_status ON lab_reports(status, updated_at);
    CREATE INDEX IF NOT EXISTS lab_reports_account ON lab_reports(account_id, kind, created_at);
    CREATE INDEX IF NOT EXISTS lab_reports_fingerprint ON lab_reports(fingerprint, updated_at);
    CREATE INDEX IF NOT EXISTS audit_event ON audit(event, created_at);`);
  // IPs are kept only as a salted hash: enough to see one source flooding, not who it is
  const salt = randomBytes(16).toString('hex'), ipHash = request => createHash('sha256').update(salt + clientIp(request)).digest('hex').slice(0, 16);
  const challenges = new Map();
  const cookie = (token, age) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${cookieSecure ? '; Secure' : ''}`;
  const tokenOf = request => request.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1);

  /** The signed-in admin wallet, or null. A wallet removed from DL_ADMIN_WALLETS loses access at once. */
  function check(request) {
    const token = tokenOf(request); if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const row = prep('SELECT wallet,expires_at FROM admin_sessions WHERE token_hash=?').get(digest(token));
    return row && row.expires_at > now() && wallets.has(row.wallet) ? row.wallet : null;
  }

  /* ---------- reports ---------- */
  function cleanContext(value) {
    if (value === undefined || value === null) return {};
    if (!plain(value)) return null;
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      if (!CONTEXT_KEYS.includes(key)) return null;
      if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
      else { const s = cleanText(v, 300); if (s === null) return null; out[key] = s; }
    }
    return out;
  }
  /** One player report or client error. Errors repeat: the same one within a day only raises its count. */
  function report(request, accountId, input) {
    if (!(exact(input, ['kind', 'text']) || exact(input, ['kind', 'text', 'contact']) || exact(input, ['kind', 'text', 'context']) || exact(input, ['kind', 'text', 'contact', 'context']))) return fail('REQUEST_INVALID');
    if (!REPORT_KINDS.includes(input.kind)) return fail('REPORT_KIND_INVALID');
    const text = cleanText(input.text, REPORT_TEXT_MAX), contact = cleanText(input.contact ?? '', 120), context = cleanContext(input.context);
    if (!text || text.length < (input.kind === 'error' ? 1 : 5)) return fail('REPORT_TEXT_INVALID', { min: 5, max: REPORT_TEXT_MAX });
    if (contact === null || context === null) return fail('REQUEST_INVALID');
    const at = now(), ip = ipHash(request);
    // whole-site brake: a flood cannot grow the database without bound
    if (prep('SELECT COUNT(*) n FROM lab_reports WHERE created_at>?').get(at - HOUR).n >= 600) return fail('RATE_LIMIT', {}, true);
    if (input.kind === 'error') {
      const fingerprint = digest(`${text.slice(0, 600)}|${context.source ?? ''}|${context.line ?? ''}`);
      const seen = prep("SELECT id FROM lab_reports WHERE fingerprint=? AND kind='error' AND updated_at>? ORDER BY id DESC LIMIT 1").get(fingerprint, at - DAY);
      if (seen) { prep("UPDATE lab_reports SET count=count+1,updated_at=?,status=CASE WHEN status='done' THEN 'new' ELSE status END WHERE id=?").run(at, seen.id); return ok({ id: seen.id, repeated: true }); }
      if (prep("SELECT COUNT(*) n FROM lab_reports WHERE kind='error' AND (account_id=? OR ip_hash=?) AND created_at>?").get(accountId, ip, at - DAY).n >= 30) return fail('RATE_LIMIT', {}, true);
      const id = prep("INSERT INTO lab_reports(account_id,kind,text,contact,context,ip_hash,fingerprint,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(accountId, 'error', text, '', canonical(context), ip, fingerprint, at, at).lastInsertRowid;
      return ok({ id: Number(id), repeated: false });
    }
    if (prep("SELECT COUNT(*) n FROM lab_reports WHERE kind<>'error' AND (account_id=? OR ip_hash=?) AND created_at>?").get(accountId, ip, at - HOUR).n >= 5) return fail('RATE_LIMIT', {}, true);
    const id = prep('INSERT INTO lab_reports(account_id,kind,text,contact,context,ip_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(accountId, input.kind, text, contact, canonical(context), ip, at, at).lastInsertRowid;
    store.audit(accountId, 'lab.report.sent');
    return ok({ id: Number(id) });
  }
  /** A request the server could not answer: kept as a 'server' error for the admin, deduplicated per day. */
  function serverError(path, error) {
    try {
      let route;
      try { route = new URL(path, origin).pathname; } catch {}
      if (!LAB_ERROR_ROUTES.has(route) && !GET.includes(route) && !POST.includes(route)) route = '[unknown API route]';
      const suppliedName = error?.name, suppliedCode = error?.code;
      const name = ERROR_NAMES.has(suppliedName) ? suppliedName : 'Error';
      const code = ERROR_CODES.has(suppliedCode) ? suppliedCode : 'UNCLASSIFIED';
      const text = `${route}\n${name}: ${code}`, at = now(), fingerprint = digest('server|' + text);
      const seen = prep("SELECT id FROM lab_reports WHERE fingerprint=? AND updated_at>? LIMIT 1").get(fingerprint, at - DAY);
      if (seen) prep('UPDATE lab_reports SET count=count+1,updated_at=? WHERE id=?').run(at, seen.id);
      else prep("INSERT INTO lab_reports(account_id,kind,text,context,fingerprint,created_at,updated_at) VALUES(NULL,'server',?,'{}',?,?,?)").run(text, fingerprint, at, at);
    } catch {}
  }

  /* ---------- admin queries (read-only, except report status) ---------- */
  const PLAYER = 'LEFT JOIN lab_players l ON l.account_id=p.account_id LEFT JOIN accounts a ON a.id=p.account_id';
  const who = r => ({ accountId: r.account_id, num: r.num ?? null, nick: r.nick ?? null, wallet: r.wallet ?? null });
  const int = (v, d, lo, hi) => { const n = Number.parseInt(v ?? '', 10); return Number.isSafeInteger(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const like = q => '%' + q.replace(/[\\%_]/g, m => '\\' + m) + '%';
  const usdg = units => units == null ? null : Number(units) / 1e6;
  /** Order outcome as the owner reads it: delivered, awaiting refund, paid but not confirmed yet, waiting for payment, abandoned. */
  const stateOf = (r, at) => r.status === 'granted' ? 'granted' : r.status === 'refund' ? 'refund' : r.status !== 'pending' ? r.status : r.tx_hash ? 'confirming' : r.expires_at > at ? 'waiting' : 'expired';
  const PAY_FILTER = { granted: "p.status='granted'", refund: "p.status='refund'", confirming: "p.status='pending' AND p.tx_hash IS NOT NULL", waiting: "p.status='pending' AND p.tx_hash IS NULL AND p.expires_at>:at",
    expired: "p.status='pending' AND p.tx_hash IS NULL AND p.expires_at<=:at", failed: "(p.status IN ('refund','failed') OR p.status='pending' AND (p.tx_hash IS NOT NULL OR p.expires_at<=:at))", all: '1' };
  const orderRow = (r, at) => ({ orderId: r.order_id, ...who(r), state: stateOf(r, at), type: r.type, item: r.item_id,
    amount: r.currency === 'SOL' ? null : usdg(r.amount), paid: usdg(r.paid_amount), currency: r.currency ?? 'USDG',
    ...(r.currency === 'SOL' ? { cluster: r.sol_cluster, lamports: r.sol_lamports, treasury: r.pay_to } : {}),
    wei: r.paid_wei ?? r.pay_wei ?? null, txHash: r.tx_hash, buyer: r.buyer, chainId: r.chain_id, store: r.store, createdAt: r.created_at, expiresAt: r.expires_at, grantedAt: r.granted_at,
    referrer: r.ref_account, refPaid: usdg(r.ref_paid) });

  function overview() {
    const at = now(), sum = since => prep("SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN currency IS NULL OR currency!='SOL' THEN CAST(COALESCE(paid_amount,amount) AS INTEGER) END),0) u FROM lab_payments WHERE status='granted' AND granted_at>?").get(since);
    const day = sum(at - DAY), week = sum(at - 7 * DAY);
    const count = (sql, ...a) => prep(sql).get(...a).n;
    const config = payments?.publicConfig?.() ?? null;
    let dbBytes = null; try { if (dbPath && dbPath !== ':memory:') dbBytes = ['', '-wal'].reduce((n, s) => { try { return n + statSync(dbPath + s).size; } catch { return n; } }, 0); } catch {}
    return {
      analytics: analyticsReport(db, { now: at }),
      today: { orders: day.n, usdg: usdg(day.u), newPlayers: count("SELECT COUNT(*) n FROM accounts WHERE created_at>?", at - DAY),
        active: count('SELECT COUNT(DISTINCT account_id) n FROM lab_receipts WHERE created_at>?', at - DAY), online: count('SELECT COUNT(DISTINCT account_id) n FROM lab_presence WHERE active_until>?', at) },
      week: { orders: week.n, usdg: usdg(week.u), active: count('SELECT COUNT(DISTINCT account_id) n FROM lab_receipts WHERE created_at>?', at - 7 * DAY) },
      attention: { reports: count("SELECT COUNT(*) n FROM lab_reports WHERE status='new' AND kind NOT IN ('error','server')"), errors: count("SELECT COUNT(*) n FROM lab_reports WHERE status='new' AND kind IN ('error','server')"),
        confirming: count("SELECT COUNT(*) n FROM lab_payments WHERE status='pending' AND tx_hash IS NOT NULL"), refund: count("SELECT COUNT(*) n FROM lab_payments WHERE status='refund'") },
      referrals: { bound: count('SELECT COUNT(*) n FROM pool_referrals WHERE epoch=?', store.epoch), referrers: count('SELECT COUNT(DISTINCT referrer_id) n FROM pool_referrals WHERE epoch=?', store.epoch),
        paid: usdg(prep('SELECT COALESCE(SUM(CAST(ref_paid AS INTEGER)),0) u FROM lab_payments WHERE ref_paid IS NOT NULL').get().u) },
      system: { epoch: store.epoch, testSpeeds, node: process.version, uptimeSec: Math.round((Date.now() - startedAt) / 1000), memoryMb: Math.round(process.memoryUsage().rss / 1048576), dbBytes,
        payments: config ? { chainId: config.chainId, chainName: config.chainName, store: config.store, token: config.token, explorer: config.explorer, confirmations: config.confirmations } : null, admins: wallets.size },
      serverTime: at,
    };
  }
  function paymentsList(q) {
    const at = now(), filter = PAY_FILTER[q.get('state') ?? 'all'] ?? PAY_FILTER.all, search = (q.get('q') ?? '').trim().slice(0, 100), limit = int(q.get('limit'), 100, 1, 500), offset = int(q.get('offset'), 0, 0, 1e6);
    const where = `WHERE ${filter}` + (search ? " AND (p.order_id LIKE :s ESCAPE '\\' OR p.tx_hash LIKE :s ESCAPE '\\' OR p.buyer LIKE :s ESCAPE '\\' OR a.wallet LIKE :s ESCAPE '\\' OR p.account_id LIKE :s ESCAPE '\\' OR p.item_id LIKE :s ESCAPE '\\' OR l.nick LIKE :s ESCAPE '\\' OR CAST(l.num AS TEXT)=:raw)" : '');
    const args = { at, ...(search ? { s: like(search), raw: search.replace(/^#/, '') } : {}) };
    const rows = prep(`SELECT p.*,l.num,l.nick,a.wallet FROM lab_payments p ${PLAYER} ${where} ORDER BY COALESCE(p.granted_at,p.created_at) DESC LIMIT ${limit} OFFSET ${offset}`).all(args);
    const total = prep(`SELECT COUNT(*) n FROM lab_payments p ${PLAYER} ${where}`).get(args).n;
    const counts = Object.fromEntries(Object.entries(PAY_FILTER).map(([k, f]) => [k, prep(`SELECT COUNT(*) n FROM lab_payments p WHERE ${f}`).get(f.includes(':at') ? { at } : {}).n]));
    return { orders: rows.map(r => orderRow(r, at)), total, counts, explorer: payments?.publicConfig?.().explorer ?? null };
  }
  function referrals(q) {
    const search = (q.get('q') ?? '').trim().slice(0, 100);
    const top = prep(`SELECT r.referrer_id AS account_id, COUNT(*) AS referees, l.num, l.nick, a.wallet, c.code,
        (SELECT COUNT(DISTINCT x.account_id) FROM lab_payments x JOIN pool_referrals y ON y.account_id=x.account_id AND y.epoch=r.epoch WHERE y.referrer_id=r.referrer_id AND x.status='granted') AS buyers,
        (SELECT COALESCE(SUM(CAST(x.paid_amount AS INTEGER)),0) FROM lab_payments x JOIN pool_referrals y ON y.account_id=x.account_id AND y.epoch=r.epoch WHERE y.referrer_id=r.referrer_id AND x.status='granted') AS volume,
        (SELECT COALESCE(SUM(CAST(ref_paid AS INTEGER)),0) FROM lab_payments WHERE ref_account=r.referrer_id AND ref_paid IS NOT NULL) AS usdg,
        (SELECT ref_earned FROM pool_accounts WHERE account_id=r.referrer_id AND epoch=r.epoch) AS points
      FROM pool_referrals r LEFT JOIN lab_players l ON l.account_id=r.referrer_id LEFT JOIN accounts a ON a.id=r.referrer_id LEFT JOIN pool_codes c ON c.account_id=r.referrer_id
      WHERE r.epoch=? GROUP BY r.referrer_id ORDER BY referees DESC, usdg DESC LIMIT 200`).all(store.epoch);
    const bindings = prep(`SELECT r.account_id, r.referrer_id, r.created_at, l.num, l.nick, a.wallet, rl.num AS rnum, rl.nick AS rnick,
        (SELECT COUNT(*) FROM lab_payments x WHERE x.account_id=r.account_id AND x.status='granted') AS orders,
        (SELECT COALESCE(SUM(CAST(x.paid_amount AS INTEGER)),0) FROM lab_payments x WHERE x.account_id=r.account_id AND x.status='granted') AS units
      FROM pool_referrals r LEFT JOIN lab_players l ON l.account_id=r.account_id LEFT JOIN accounts a ON a.id=r.account_id LEFT JOIN lab_players rl ON rl.account_id=r.referrer_id
      WHERE r.epoch=:epoch ${search ? "AND (r.account_id LIKE :s ESCAPE '\\' OR r.referrer_id LIKE :s ESCAPE '\\' OR l.nick LIKE :s ESCAPE '\\' OR rl.nick LIKE :s ESCAPE '\\' OR a.wallet LIKE :s ESCAPE '\\')" : ''}
      ORDER BY r.created_at DESC LIMIT 300`).all({ epoch: store.epoch, ...(search ? { s: like(search) } : {}) });
    const payouts = prep(`SELECT p.*, l.num, l.nick, a.wallet FROM lab_payments p ${PLAYER} WHERE p.ref_account IS NOT NULL ORDER BY COALESCE(p.granted_at,p.created_at) DESC LIMIT 200`).all();
    const at = now();
    return {
      top: top.map(r => ({ ...who(r), code: r.code, referees: r.referees, buyers: r.buyers, volume: usdg(r.volume), usdg: usdg(r.usdg), points: r.points ?? 0 })),
      bindings: bindings.map(r => ({ ...who(r), referrer: { accountId: r.referrer_id, num: r.rnum, nick: r.rnick }, createdAt: r.created_at, orders: r.orders, usdg: usdg(r.units) })),
      payouts: payouts.map(r => orderRow(r, at)),
    };
  }
  function players(q) {
    const search = (q.get('q') ?? '').trim().slice(0, 100), limit = int(q.get('limit'), 100, 1, 500), offset = int(q.get('offset'), 0, 0, 1e6);
    const sort = { new: 'a.created_at DESC', spent: 'spent DESC, a.created_at DESC', active: 'seen DESC', power: 'power DESC' }[q.get('sort')] ?? 'a.created_at DESC';
    const where = search ? "WHERE (a.id LIKE :s ESCAPE '\\' OR a.wallet LIKE :s ESCAPE '\\' OR l.nick LIKE :s ESCAPE '\\' OR CAST(l.num AS TEXT)=:raw OR c.code=:up)" : '';
    const args = search ? { s: like(search), raw: search.replace(/^#/, ''), up: search.toUpperCase() } : {};
    const rows = prep(`SELECT a.id AS account_id, a.wallet, a.created_at, l.num, l.nick, l.hidden, l.gone, c.code,
        (SELECT COALESCE(SUM(CAST(COALESCE(paid_amount,amount) AS INTEGER)),0) FROM lab_payments WHERE account_id=a.id AND status='granted' AND COALESCE(currency,'USDG')!='SOL') AS spent,
        (SELECT COUNT(*) FROM lab_payments WHERE account_id=a.id AND status='granted') AS orders,
        (SELECT MAX(settled_at) FROM lab_states WHERE account_id=a.id) AS seen,
        (SELECT power FROM board_power WHERE account_id=a.id AND epoch=:epoch) AS power,
        (SELECT referrer_id FROM pool_referrals WHERE account_id=a.id AND epoch=:epoch) AS referrer
      FROM accounts a LEFT JOIN lab_players l ON l.account_id=a.id LEFT JOIN pool_codes c ON c.account_id=a.id ${where}
      ORDER BY ${sort} LIMIT ${limit} OFFSET ${offset}`).all({ epoch: store.epoch, ...args });
    const total = prep(`SELECT COUNT(*) n FROM accounts a LEFT JOIN lab_players l ON l.account_id=a.id LEFT JOIN pool_codes c ON c.account_id=a.id ${where}`).get(args).n;
    return { total, players: rows.map(r => ({ ...who(r), hidden: Boolean(r.hidden), gone: Boolean(r.gone), code: r.code, createdAt: r.created_at, seenAt: r.seen, spent: usdg(r.spent), orders: r.orders, power: r.power ?? 0, referrer: r.referrer })) };
  }
  function player(q) {
    const id = q.get('id') ?? ''; if (!/^[\w.:-]{1,128}$/.test(id)) return fail('REQUEST_INVALID');
    const a = prep('SELECT a.id AS account_id,a.wallet,a.created_at,l.num,l.nick,l.hidden,l.gone,c.code FROM accounts a LEFT JOIN lab_players l ON l.account_id=a.id LEFT JOIN pool_codes c ON c.account_id=a.id WHERE a.id=?').get(id);
    if (!a) return fail('NOT_FOUND');
    const at = now(), s = prep('SELECT revision,body,settled_at FROM lab_states WHERE account_id=? AND epoch=?').get(id, store.epoch);
    let state = null; try { state = s ? JSON.parse(s.body) : null; } catch {}
    const ref = prep('SELECT r.referrer_id,r.created_at,l.num,l.nick FROM pool_referrals r LEFT JOIN lab_players l ON l.account_id=r.referrer_id WHERE r.account_id=? AND r.epoch=?').get(id, store.epoch);
    const pool = prep('SELECT mined,ref_earned FROM pool_accounts WHERE account_id=? AND epoch=?').get(id, store.epoch);
    return ok({
      player: { ...who(a), hidden: Boolean(a.hidden), gone: Boolean(a.gone), code: a.code, createdAt: a.created_at, seenAt: s?.settled_at ?? null, revision: s?.revision ?? null,
        online: Boolean(prep('SELECT 1 FROM lab_presence WHERE account_id=? AND active_until>? LIMIT 1').get(id, at)),
        pool: pool ? { mined: pool.mined, refEarned: pool.ref_earned } : null,
        sessions: prep('SELECT COUNT(*) n FROM sessions WHERE account_id=? AND expires_at>?').get(id, at).n },
      summary: state && { setupStep: state.setupStep ?? null, quest: state.q ?? null, cc: state.cc ?? null, usdg: state.usdg ?? null, speed: state.speed ?? null, cups: state.pvp?.cups ?? null, chess: state.chess?.rating ?? null, season: state.season?.id ?? null },
      state,
      referrer: ref ? { accountId: ref.referrer_id, num: ref.num, nick: ref.nick, createdAt: ref.created_at } : null,
      referees: prep('SELECT r.account_id,r.created_at,l.num,l.nick,a.wallet FROM pool_referrals r LEFT JOIN lab_players l ON l.account_id=r.account_id LEFT JOIN accounts a ON a.id=r.account_id WHERE r.referrer_id=? AND r.epoch=? ORDER BY r.created_at DESC LIMIT 200').all(id, store.epoch).map(r => ({ ...who(r), createdAt: r.created_at })),
      orders: prep(`SELECT p.*,l.num,l.nick,a.wallet FROM lab_payments p ${PLAYER} WHERE p.account_id=? ORDER BY p.created_at DESC LIMIT 200`).all(id).map(r => orderRow(r, at)),
      reports: prep('SELECT id,kind,text,status,count,created_at,updated_at FROM lab_reports WHERE account_id=? ORDER BY updated_at DESC LIMIT 50').all(id).map(r => ({ id: r.id, kind: r.kind, text: r.text, status: r.status, count: r.count, createdAt: r.created_at, updatedAt: r.updated_at })),
      audit: prep('SELECT event,created_at FROM audit WHERE account_id=? ORDER BY id DESC LIMIT 200').all(id).map(r => ({ event: r.event, at: r.created_at })),
    });
  }
  function reports(q) {
    const status = q.get('status') ?? 'open', kind = q.get('kind') ?? 'all', search = (q.get('q') ?? '').trim().slice(0, 100), limit = int(q.get('limit'), 100, 1, 500), offset = int(q.get('offset'), 0, 0, 1e6);
    const parts = [], args = {};
    if (status === 'open') parts.push("r.status IN ('new','progress')"); else if (REPORT_STATUSES.includes(status)) { parts.push('r.status=:status'); args.status = status; }
    if (kind === 'errors') parts.push("r.kind IN ('error','server')"); else if (kind === 'players') parts.push("r.kind NOT IN ('error','server')"); else if ([...REPORT_KINDS, 'server'].includes(kind)) { parts.push('r.kind=:kind'); args.kind = kind; }
    if (search) { parts.push("(r.text LIKE :s ESCAPE '\\' OR r.contact LIKE :s ESCAPE '\\' OR r.account_id LIKE :s ESCAPE '\\' OR CAST(r.id AS TEXT)=:raw)"); args.s = like(search); args.raw = search.replace(/^#/, ''); }
    const where = parts.length ? 'WHERE ' + parts.join(' AND ') : '';
    const rows = prep(`SELECT r.*,l.num,l.nick,a.wallet FROM lab_reports r LEFT JOIN lab_players l ON l.account_id=r.account_id LEFT JOIN accounts a ON a.id=r.account_id ${where} ORDER BY r.updated_at DESC LIMIT ${limit} OFFSET ${offset}`).all(args);
    const counts = Object.fromEntries(prep('SELECT status,COUNT(*) n FROM lab_reports GROUP BY status').all().map(r => [r.status, r.n]));
    return { total: prep(`SELECT COUNT(*) n FROM lab_reports r ${where}`).get(args).n, counts, reports: rows.map(r => {
      let context = {}; try { context = JSON.parse(r.context); } catch {}
      return { id: r.id, ...(r.account_id ? who(r) : { accountId: null }), kind: r.kind, text: r.text, contact: r.contact, context, count: r.count, status: r.status, note: r.note, source: r.ip_hash, createdAt: r.created_at, updatedAt: r.updated_at };
    }) };
  }
  function reportUpdate(input, wallet) {
    if (!(exact(input, ['id', 'status']) || exact(input, ['id', 'status', 'note'])) || !Number.isSafeInteger(input.id) || !REPORT_STATUSES.includes(input.status)) return fail('REQUEST_INVALID');
    const note = input.note === undefined ? null : cleanText(input.note, 2000); if (note === null && input.note !== undefined) return fail('REQUEST_INVALID');
    const changed = prep('UPDATE lab_reports SET status=?,note=COALESCE(?,note),updated_at=? WHERE id=?').run(input.status, note, now(), input.id).changes;
    if (!changed) return fail('NOT_FOUND');
    store.audit(null, `admin.report.${input.status}:${wallet.slice(0, 10)}`);
    return ok({ id: input.id, status: input.status });
  }
  function auditLog(q) {
    const event = (q.get('event') ?? '').trim().slice(0, 80), limit = int(q.get('limit'), 200, 1, 1000), before = int(q.get('before'), 0, 0, Number.MAX_SAFE_INTEGER);
    const parts = [], args = {};
    if (event) { parts.push("u.event LIKE :e ESCAPE '\\'"); args.e = like(event); }
    if (before) { parts.push('u.id<:before'); args.before = before; }
    const rows = prep(`SELECT u.id,u.account_id,u.event,u.created_at,l.num,l.nick,a.wallet FROM audit u LEFT JOIN lab_players l ON l.account_id=u.account_id LEFT JOIN accounts a ON a.id=u.account_id ${parts.length ? 'WHERE ' + parts.join(' AND ') : ''} ORDER BY u.id DESC LIMIT ${limit}`).all(args);
    const events = prep('SELECT event,COUNT(*) n,MAX(created_at) last FROM audit GROUP BY event ORDER BY n DESC LIMIT 200').all().map(r => ({ event: r.event, n: r.n, last: r.last }));
    return { rows: rows.map(r => ({ id: r.id, ...(r.account_id ? who(r) : { accountId: null }), event: r.event, at: r.created_at })), events };
  }

  /* ---------- routes ---------- */
  const GET = ['/api/lab/admin/me', '/api/lab/admin/overview', '/api/lab/admin/payments', '/api/lab/admin/referrals', '/api/lab/admin/players', '/api/lab/admin/player', '/api/lab/admin/reports', '/api/lab/admin/audit'];
  const POST = ['/api/lab/admin/challenge', '/api/lab/admin/verify', '/api/lab/admin/logout', '/api/lab/admin/report'];
  /** Returns [result, status, extra headers]. */
  function route(request, path, input) {
    const at = now();
    if (path === '/api/lab/admin/challenge') {
      if (!exact(input, ['address'])) return [fail('REQUEST_INVALID'), 400];
      let address; try { address = getAddress(input.address); } catch { return [fail('WALLET_INVALID'), 400]; }
      // the same answer for any address: the page does not reveal which wallets are admins
      for (const [k, c] of challenges) if (c.expires <= at) challenges.delete(k);
      if (challenges.size > 1000) return [fail('RATE_LIMIT', {}, true), 429];
      const nonce = randomBytes(16).toString('hex');
      const message = `${host} admin sign-in\n\nWallet: ${address}\nThis signature only opens the DOLLAIR admin panel. It does not authorize a transaction or payment.\n\nNonce: ${nonce}\nIssued At: ${new Date(at).toISOString()}\nExpiration Time: ${new Date(at + 300000).toISOString()}`;
      challenges.set(nonce, { address: address.toLowerCase(), message, expires: at + 300000 });
      return [ok({ message }), 200];
    }
    if (path === '/api/lab/admin/verify') {
      if (!exact(input, ['message', 'signature']) || typeof input.message !== 'string' || typeof input.signature !== 'string' || input.signature.length > 512) return [fail('REQUEST_INVALID'), 400];
      const nonce = /\nNonce: ([a-f0-9]{32})\n/.exec(input.message)?.[1], c = nonce && challenges.get(nonce);
      if (!c || c.message !== input.message || c.expires <= at) return [fail('ADMIN_CHALLENGE_INVALID'), 400];
      challenges.delete(nonce);
      let address; try { address = verifyMessage(input.message, input.signature).toLowerCase(); } catch { return [fail('ADMIN_DENIED'), 403]; }
      if (address !== c.address || !wallets.has(address)) return [fail('ADMIN_DENIED'), 403];
      const token = randomBytes(32).toString('hex');
      prep('DELETE FROM admin_sessions WHERE expires_at<=?').run(at);
      prep('INSERT INTO admin_sessions(token_hash,wallet,created_at,expires_at) VALUES(?,?,?,?)').run(digest(token), address, at, at + ADMIN_SESSION_MS);
      store.audit(null, `admin.signed_in:${address.slice(0, 10)}`);
      return [ok({ wallet: address, expiresAt: at + ADMIN_SESSION_MS }), 200, { 'Set-Cookie': cookie(token, ADMIN_SESSION_MS / 1000) }];
    }
    if (path === '/api/lab/admin/logout') {
      const token = tokenOf(request); if (token) prep('DELETE FROM admin_sessions WHERE token_hash=?').run(digest(token));
      return [ok({}), 200, { 'Set-Cookie': cookie('', 0) }];
    }
    const wallet = check(request);
    if (!wallet) return [fail('ADMIN_REQUIRED'), 401];
    const q = new URL(request.url, 'http://loopback').searchParams;
    if (path === '/api/lab/admin/me') return [ok({ wallet }), 200];
    if (path === '/api/lab/admin/overview') return [ok(overview()), 200];
    if (path === '/api/lab/admin/payments') return [ok(paymentsList(q)), 200];
    if (path === '/api/lab/admin/referrals') return [ok(referrals(q)), 200];
    if (path === '/api/lab/admin/players') return [ok(players(q)), 200];
    if (path === '/api/lab/admin/player') { const r = player(q); return [r, r.ok ? 200 : r.error.code === 'NOT_FOUND' ? 404 : 400]; }
    if (path === '/api/lab/admin/reports') return [ok(reports(q)), 200];
    if (path === '/api/lab/admin/audit') return [ok(auditLog(q)), 200];
    if (path === '/api/lab/admin/report') { const r = reportUpdate(input, wallet); return [r, r.ok ? 200 : 400]; }
    return [fail('NOT_FOUND'), 404];
  }
  return { GET, POST, route, check, report, serverError, cookieName };
}
