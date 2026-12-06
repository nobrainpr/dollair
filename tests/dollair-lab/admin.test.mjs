/** Owner panel: wallet-allowlisted sign-in, read-only data views, and text-only player reports. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Wallet } from '../../server/node_modules/ethers/lib.esm/index.js';
import { startLabServer } from '../../server/dollair-lab/index.mjs';
import { cleanText } from '../../server/dollair-lab/admin.mjs';

const ORIGIN = 'http://127.0.0.1:18948';
const client = runtime => {
  const jar = new Map(), c = {};
  c.raw = (path, { body, headers = {} } = {}) => fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`, { method: body !== undefined ? 'POST' : 'GET',
    headers: { ...(body !== undefined ? { Origin: ORIGIN, 'Content-Type': 'application/json' } : {}), ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  c.call = async (path, body, headers) => {
    const res = await c.raw(path, { body, headers });
    for (const set of res.headers.getSetCookie()) { const [pair] = set.split(';'), at = pair.indexOf('='); const v = pair.slice(at + 1); if (v) jar.set(pair.slice(0, at), v); else jar.delete(pair.slice(0, at)); }
    return { status: res.status, ...(await res.json()) };
  };
  c.admin = async wallet => {
    const { value: { message } } = await c.call('admin/challenge', { address: wallet.address });
    return c.call('admin/verify', { message, signature: await wallet.signMessage(message) });
  };
  c.jar = jar;
  return c;
};

test('server diagnostics never persist raw exception credentials or return them through HTTP', async () => {
  const owner = Wallet.createRandom();
  const secrets = ['SYNTHETIC_RPC_SECRET', 'SYNTHETIC_ACCESS_TOKEN', 'SYNTHETIC_PASSWORD'];
  const failure = Object.assign(new Error(`RPC https://user:${secrets[2]}@rpc.invalid/?api_key=${secrets[0]} Authorization: Bearer ${secrets[1]}`), { code: 'NETWORK_ERROR' });
  const runtime = await startLabServer({ dbPath: ':memory:', origin: ORIGIN, port: 0, poolTimer: false,
    admins: new Set([owner.address.toLowerCase()]), payments: { publicConfig() { throw failure; } } });
  try {
    const caller = client(runtime);
    const response = await caller.call('pay/config');
    assert.equal(response.status, 503);
    assert.equal(response.error.code, 'SERVER_UNAVAILABLE');
    for (const secret of secrets) assert.equal(JSON.stringify(response).includes(secret), false);
    // A different raw message in the same safe category is still deduplicated.
    runtime.admin.serverError('/api/lab/pay/config?api_key=SYNTHETIC_RPC_SECRET', Object.assign(new Error(secrets.join(' ')), { code: 'NETWORK_ERROR' }));
    runtime.admin.serverError('/api/lab/SYNTHETIC_RPC_SECRET', { name: secrets[0], code: secrets[1], stack: secrets[2] });
    const rows = runtime.store.db.prepare("SELECT text,count FROM lab_reports WHERE kind='server' ORDER BY id").all();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].text, '/api/lab/pay/config\nError: NETWORK_ERROR');
    assert.equal(rows[0].count, 2);
    assert.equal(rows[1].text, '[unknown API route]\nError: UNCLASSIFIED');
    assert.equal((await caller.admin(owner)).ok, true);
    const reports = await caller.call('admin/reports');
    assert.equal(reports.ok, true);
    for (const secret of secrets) {
      assert.equal(JSON.stringify(rows).includes(secret), false);
      assert.equal(JSON.stringify(reports).includes(secret), false);
    }
  } finally { await runtime.close(); }
});

test('only an allowlisted wallet opens the admin API, with its own cookie', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-admin-'));
  const owner = Wallet.createRandom(), stranger = Wallet.createRandom();
  const runtime = await startLabServer({ dbPath: join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, rateLimit: 100000, admins: new Set([owner.address.toLowerCase()]) });
  try {
    const player = client(runtime), boss = client(runtime);
    await player.call('session');
    // a game session is not an admin session
    assert.equal((await player.call('admin/overview')).status, 401);
    assert.equal((await player.call('admin/me')).error.code, 'ADMIN_REQUIRED');
    // a wallet outside the list signs fine but is refused
    const denied = await player.admin(stranger);
    assert.equal(denied.status, 403); assert.equal(denied.error.code, 'ADMIN_DENIED');
    // a signature for someone else's challenge is refused
    const { value: { message } } = await boss.call('admin/challenge', { address: owner.address });
    assert.equal((await boss.call('admin/verify', { message, signature: await stranger.signMessage(message) })).status, 403);
    assert.equal((await boss.call('admin/verify', { message, signature: await owner.signMessage(message) })).error.code, 'ADMIN_CHALLENGE_INVALID', 'a challenge is used once');
    const signed = await boss.admin(owner);
    assert.equal(signed.ok, true); assert.equal(signed.value.wallet, owner.address.toLowerCase());
    assert.ok(boss.jar.has('dl_admin')); assert.ok(!boss.jar.has('dl_lab_session'), 'signing in to the panel creates no game session');
    assert.equal((await boss.call('admin/me')).value.wallet, owner.address.toLowerCase());
    for (const path of ['overview', 'payments?state=failed', 'referrals', 'players?q=%231', 'reports', 'audit']) assert.equal((await boss.call('admin/' + path)).ok, true, path);
    assert.equal((await boss.call('admin/player?id=nobody')).status, 404);
    // cross-site and wrong-origin requests are refused before any admin logic
    assert.equal((await boss.call('admin/overview', undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await boss.raw('admin/logout', { body: {}, headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await boss.call('admin/logout', {})).ok, true);
    assert.equal((await boss.call('admin/overview')).status, 401);
  } finally { await runtime.close(); await rm(dir, { recursive: true, force: true }); }
});

test('players send text-only reports; the admin sees them as data and closes them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-report-'));
  const owner = Wallet.createRandom();
  const runtime = await startLabServer({ dbPath: join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, rateLimit: 100000, admins: new Set([owner.address.toLowerCase()]) });
  try {
    const player = client(runtime), boss = client(runtime), nobody = client(runtime);
    const id = (await player.call('session')).value.account.id;
    assert.equal((await nobody.call('report', { kind: 'bug', text: 'no session here' })).status, 401);
    const hostile = '<img src=x onerror=alert(1)>‮gnp.exe\u0000 still text';
    const sent = await player.call('report', { kind: 'bug', text: hostile, contact: '@me', context: { build: 'abc', screen: '390x844', line: 3 } });
    assert.equal(sent.ok, true);
    // shapes outside the contract are refused: unknown kinds, keys, nested objects, files, oversize text
    for (const body of [{ kind: 'exe', text: 'hello there' }, { kind: 'bug', text: 'hello there', file: 'TVqQAAMAAAAEAAAA' }, { kind: 'bug', text: 'hello there', context: { path: '/etc/passwd' } },
      { kind: 'bug', text: 'hello there', context: { build: { nested: 1 } } }, { kind: 'bug', text: 'x'.repeat(4001) }, { kind: 'bug', text: 'hi' }, { kind: 'bug', text: 42 }])
      assert.equal((await player.call('report', body)).status, 400, JSON.stringify(body).slice(0, 60));
    assert.equal((await player.raw('report', { body: 'x'.repeat(70000) })).status, 413);
    // five reports an hour per player, then a pause
    for (let n = 0; n < 4; n++) assert.equal((await player.call('report', { kind: 'idea', text: 'idea number ' + n })).ok, true);
    assert.equal((await player.call('report', { kind: 'idea', text: 'one too many' })).status, 429);
    // a repeating client error is one row with a count
    for (let n = 0; n < 3; n++) assert.equal((await player.call('report', { kind: 'error', text: 'TypeError: x is undefined\n at play:10', context: { source: '/play', line: 10 } })).ok, true);

    await boss.admin(owner);
    const list = await boss.call('admin/reports?status=all');
    const bug = list.value.reports.find(r => r.kind === 'bug'), err = list.value.reports.find(r => r.kind === 'error');
    assert.equal(bug.text, '<img src=x onerror=alert(1)>gnp.exe still text', 'kept as text with control and bidi characters removed');
    assert.equal(bug.accountId, id); assert.equal(bug.contact, '@me'); assert.deepEqual(bug.context, { build: 'abc', line: 3, screen: '390x844' });
    assert.equal(err.count, 3);
    assert.equal((await boss.call('admin/reports?kind=errors')).value.reports.length, 1);
    assert.equal((await boss.call('admin/report', { id: bug.id, status: 'done', note: 'fixed' })).ok, true);
    assert.equal((await boss.call('admin/report', { id: bug.id, status: 'deleted' })).status, 400);
    const done = (await boss.call('admin/reports?status=done')).value.reports;
    assert.equal(done.length, 1); assert.equal(done[0].note, 'fixed');
    // the player cannot change report status
    assert.equal((await player.call('admin/report', { id: bug.id, status: 'spam' })).status, 401);
    const card = await boss.call('admin/player?id=' + encodeURIComponent(id));
    assert.equal(card.value.reports.length, 6);
  } finally { await runtime.close(); await rm(dir, { recursive: true, force: true }); }
});

test('report text cleaning', () => {
  assert.equal(cleanText('  a\r\nb​‮c\u0007 ', 10), 'a\nbc');
  assert.equal(cleanText('ab', 1), null);
  assert.equal(cleanText(5, 10), null);
});

test('the /admin pages: strict CSP, the store tool only for a signed-in admin, nothing on the public site', async () => {
  const { startGame } = await import('../../tools/server/server.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'dollair-admin-pages-'));
  const game = await startGame({ port: 0, dbPath: join(dir, 'lab.sqlite') });
  const site = await startGame({ port: 0, siteMode: 'public', dbPath: join(dir, 'public.sqlite') });
  const get = (g, path, headers = {}) => fetch(new URL(path, g.url), { redirect: 'manual', headers });
  try {
    const page = await get(game, '/admin');
    assert.equal(page.status, 200); assert.match(await page.text(), /admin\.js/);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self';/); assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal((await get(game, '/admin/admin.js')).status, 200);
    assert.equal((await get(game, '/admin/admin.mjs')).status, 404);
    const locked = await get(game, '/admin/store');
    assert.equal(locked.status, 303); assert.equal(locked.headers.get('location'), '/admin#store');
    assert.equal((await get(game, '/admin/store', { Cookie: 'dl_admin=' + 'a'.repeat(64) })).status, 303, 'an unknown admin cookie is no session');
    assert.equal((await get(game, '/deploy-store.html')).headers.get('location'), '/admin/store');
    for (const path of ['/admin', '/admin/admin.js', '/admin/store']) assert.equal((await get(site, path)).status, 404, path);
  } finally { await game.close(); await site.close(); await rm(dir, { recursive: true, force: true }); }
});
