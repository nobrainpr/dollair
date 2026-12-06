/** Funnel, revenue and retention report from the game's own SQLite (M1). Read-only. No cookies, trackers or
 * third-party services: only what the server already keeps to run the game.
 *
 * Every player account walks the funnel
 *   visit  — the game opened in a new browser and got a guest account. A guest left behind when a wallet
 *            sign-in or a transfer code moved that browser to an existing player ('lab.guest.merged') is no visit;
 *   start  — built the first rack (setupStep ≥ 1) or bought something;
 *   wallet — signed in with a wallet;
 *   buyer, repeat — one, two or more granted on-chain orders (lab_payments.status='granted').
 * Revenue is what those orders paid, in USDG. ARPU is revenue per started player, ARPPU per buyer.
 * Retention DN: a started player is back if a command or presence tick of theirs is receipted (lab_receipts) on
 * the N-th UTC day after the visit. Cohorts are UTC weeks (from Monday) of the visit; a cohort counts for DN only
 * the players whose day N is over.
 *
 *   node tools/server/analytics.mjs <lab.sqlite>          text report
 *   node tools/server/analytics.mjs <lab.sqlite> --json   the same numbers as JSON */
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const MERGED = 'lab.guest.merged';
export const RETENTION = [1, 7, 30];
// Targets from the growth plan, M1).
export const TARGETS = { buy: [0.04, 0.08], repeat: [0.2, 0.4], d1: [0.2, null], d7: [0.07, 0.15], d30: [0.03, 0.08] };
const DAY = 86400000;
const share = (part, whole) => whole ? part / whole : null;
const usdg = units => Number(units) / 1e6;
const monday = day => new Date((day - (day + 3) % 7) * DAY).toISOString().slice(0, 10);

export function analyticsReport(db, { now = Date.now() } = {}) {
  const today = Math.floor(now / DAY);
  const accounts = db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
  const hasLinks = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_wallets'").get();
  const linked = hasLinks ? ' OR EXISTS(SELECT 1 FROM account_wallets w WHERE w.account_id=a.id)' : '';
  const solana = db.prepare("SELECT 1 FROM pragma_table_info('lab_payments') WHERE name='sol_lamports'").get() ? "CASE WHEN currency='SOL' THEN NULL ELSE COALESCE(paid_amount,amount) END" : 'COALESCE(paid_amount,amount)';
  const players = db.prepare(`SELECT a.id, a.created_at AS at, (a.wallet IS NOT NULL${linked}) AS wallet,
      EXISTS(SELECT 1 FROM lab_states s WHERE s.account_id=a.id AND COALESCE(json_extract(s.body,'$.setupStep'),2)>=1) AS built
    FROM accounts a WHERE NOT EXISTS(SELECT 1 FROM audit u WHERE u.account_id=a.id AND u.event=?) ORDER BY a.created_at, a.id`).all(MERGED);
  const orders = db.prepare(`SELECT account_id AS id, type, item_id AS item, ${solana} AS units FROM lab_payments WHERE status='granted' ORDER BY granted_at, order_id`).all();
  const open = Object.fromEntries(db.prepare("SELECT status, COUNT(*) AS n FROM lab_payments WHERE status IN ('pending','refund') GROUP BY status").all().map(r => [r.status, r.n]));

  const bought = new Map(), skus = new Map();
  let total = 0n;
  for (const o of orders) {
    const units = BigInt(o.units ?? 0), key = `${o.type}:${o.item}`, sku = skus.get(key) ?? { sku: key, orders: 0, buyers: new Set(), units: 0n };
    sku.orders++; sku.buyers.add(o.id); sku.units += units; skus.set(key, sku); total += units;
    bought.set(o.id, [...bought.get(o.id) ?? [], o.units === null ? null : units]);
  }
  const started = players.filter(p => p.built || bought.has(p.id));
  const buyers = players.filter(p => bought.has(p.id)), repeat = buyers.filter(p => bought.get(p.id).length > 1);
  const funnel = { visits: players.length, starts: started.length, wallets: players.filter(p => p.wallet).length, buyers: buyers.length, repeat: repeat.length };

  const active = new Map();
  for (const r of db.prepare('SELECT DISTINCT account_id AS id, created_at/86400000 AS day FROM lab_receipts').iterate()) {
    if (!active.has(r.id)) active.set(r.id, new Set()); active.get(r.id).add(r.day);
  }
  const cohort = week => ({ week, players: 0, ...Object.fromEntries(RETENTION.map(n => ['d' + n, { due: 0, back: 0 }])) });
  const weeks = new Map(), all = cohort('all');
  for (const p of started) {
    const day = Math.floor(p.at / DAY), key = monday(day);
    if (!weeks.has(key)) weeks.set(key, cohort(key));
    for (const c of [weeks.get(key), all]) {
      c.players++;
      for (const n of RETENTION) if (day + n < today) { c['d' + n].due++; if (active.get(p.id)?.has(day + n)) c['d' + n].back++; }
    }
  }
  const rated = c => ({ ...c, ...Object.fromEntries(RETENTION.map(n => ['d' + n, { ...c['d' + n], rate: share(c['d' + n].back, c['d' + n].due) }])) });

  const firsts = buyers.map(p => bought.get(p.id)[0]).filter(units => units !== null);
  return {
    at: new Date(now).toISOString(),
    accounts: { total: accounts, merged: accounts - players.length },
    funnel,
    rates: { start: share(funnel.starts, funnel.visits), wallet: share(funnel.wallets, funnel.starts), buy: share(funnel.buyers, funnel.starts), repeat: share(funnel.repeat, funnel.buyers) },
    revenue: {
      usdg: usdg(total), orders: orders.length,
      firstCheck: firsts.length ? usdg(firsts.reduce((a, b) => a + b, 0n)) / firsts.length : null,
      arpu: share(usdg(total), funnel.starts), arppu: share(usdg(total), funnel.buyers),
      pending: open.pending ?? 0, refund: open.refund ?? 0,
      skus: [...skus.values()].map(s => ({ sku: s.sku, orders: s.orders, buyers: s.buyers.size, usdg: usdg(s.units) })).sort((a, b) => b.usdg - a.usdg || a.sku.localeCompare(b.sku)),
    },
    retention: { cohorts: [...weeks.values()].map(rated), all: rated(all) },
  };
}

const pct = x => x === null ? '—' : (x * 100).toFixed(1) + '%';
const money = x => x === null ? '—' : x.toFixed(2) + ' USDG';
const range = ([lo, hi]) => hi === null ? `${Math.round(lo * 100)}%+` : `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`;
const pad = (text, width, left = false) => left ? String(text).padEnd(width) : String(text).padStart(width);

export function formatReport(r) {
  const f = r.funnel, steps = [['visit (new browser)', f.visits], ['start (first rack)', f.starts], ['wallet', f.wallets], ['first purchase', f.buyers], ['repeat purchase', f.repeat]];
  const day = d => d.due ? `${pct(d.rate)} (${d.back}/${d.due})` : '—';
  const all = r.retention.all;
  return [
    `DOLLAIR — funnel, revenue, retention as of ${r.at} (UTC days)`,
    `Accounts ${r.accounts.total}; ${r.accounts.merged} of them are guests who signed in to an existing account and are not counted as visits.`,
    '',
    `${pad('Funnel', 24, true)}${pad('players', 9)}${pad('of step', 10)}${pad('of visits', 12)}`,
    ...steps.map(([name, n], i) => `${pad(name, 24, true)}${pad(n, 9)}${pad(i ? pct(share(n, steps[i - 1][1])) : '', 10)}${pad(i ? pct(share(n, f.visits)) : '', 12)}`),
    '',
    'Key rates (plan target):',
    `  start → first purchase  ${pct(r.rates.buy)} (${range(TARGETS.buy)})`,
    `  repeat buyers           ${pct(r.rates.repeat)} (${range(TARGETS.repeat)})`,
    `  D1 / D7 / D30           ${pct(all.d1.rate)} / ${pct(all.d7.rate)} / ${pct(all.d30.rate)} (${range(TARGETS.d1)} / ${range(TARGETS.d7)} / ${range(TARGETS.d30)})`,
    '',
    `Revenue ${money(r.revenue.usdg)}; orders: ${r.revenue.orders}, buyers: ${f.buyers}.`,
    `  average first check ${money(r.revenue.firstCheck)} · ARPU ${money(r.revenue.arpu)} per started player · ARPPU ${money(r.revenue.arppu)}`,
    `  awaiting payment ${r.revenue.pending} · awaiting refund ${r.revenue.refund}`,
    ...(r.revenue.skus.length ? [`${pad('  item', 26, true)}${pad('orders', 9)}${pad('buyers', 13)}${pad('revenue', 16)}`,
      ...r.revenue.skus.map(s => `${pad('  ' + s.sku, 26, true)}${pad(s.orders, 9)}${pad(s.buyers, 13)}${pad(money(s.usdg), 16)}`)] : ['  no purchases yet']),
    '',
    'Retention of started players by visit week (returned / could return):',
    `${pad('  week of', 14, true)}${pad('players', 9)}${pad('D1', 18)}${pad('D7', 18)}${pad('D30', 18)}`,
    ...[...r.retention.cohorts, all].map(c => `${pad('  ' + (c.week === 'all' ? 'all' : c.week), 14, true)}${pad(c.players, 9)}${pad(day(c.d1), 18)}${pad(day(c.d7), 18)}${pad(day(c.d30), 18)}`),
  ].join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dbPath, flag] = process.argv.slice(2);
  if (!dbPath || (flag && flag !== '--json')) { process.stderr.write('Usage: node tools/server/analytics.mjs <lab.sqlite> [--json]\n'); process.exit(2); }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try { const report = analyticsReport(db); process.stdout.write(flag ? JSON.stringify(report, null, 2) + '\n' : formatReport(report)); }
  finally { db.close(); }
}
