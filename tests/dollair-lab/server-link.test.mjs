/** Moving a game to another device with a one-time code (the iPhone Home Screen app has its own cookies). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Wallet } from '../../server/node_modules/ethers/lib.esm/index.js';
import { startLabServer } from '../../server/dollair-lab/index.mjs';

const ORIGIN = 'http://127.0.0.1:18948';
const client = runtime => {
  const c = { cookie: '' };
  c.call = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`, { method: body ? 'POST' : 'GET',
      headers: { ...(body ? { Origin: ORIGIN, 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) c.cookie = set.split(';')[0];
    return { status: res.status, ...(await res.json()) };
  };
  c.sign = async wallet => {
    const { value: { message } } = await c.call('wallet/challenge', { address: wallet.address, chainId: 1 });
    return c.call('wallet/verify', { message, signature: await wallet.signMessage(message) });
  };
  return c;
};
test('a link code moves the account to a second browser once, then expires', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-link-'));
  let time = Date.parse('2026-10-14T09:00:00Z');
  const runtime = await startLabServer({ dbPath: join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, now: () => time, rateLimit: 100000 });
  const browser = () => client(runtime);
  try {
    const safari = browser(), app = browser(), other = browser();
    const a = (await safari.call('session')).value.account.id, b = (await app.call('session')).value.account.id; await other.call('session');
    assert.notEqual(a, b);
    const made = await safari.call('link/create', {});
    assert.equal(made.ok, true); assert.match(made.value.code, /^[A-HJ-NP-Z2-9]{8}$/);
    assert.equal((await app.call('link/claim', { code: 'AAAA2222' })).error.code, 'LINK_CODE_INVALID');
    assert.equal((await app.call('link/claim', { code: 'bad' })).status, 400);
    const claimed = await app.call('link/claim', { code: made.value.code });
    assert.equal(claimed.ok, true); assert.equal(claimed.value.account.id, a);
    assert.equal((await app.call('state')).value.account.id, a, 'the new cookie is the moved account');
    assert.equal((await safari.call('state')).value.account.id, a, 'the first browser keeps playing too');
    const events = id => runtime.store.identityDB.prepare('SELECT event FROM audit WHERE account_id=?').all(id).map(r => r.event);
    assert.ok(events(b).includes('lab.guest.merged'), 'the guest left behind is not a new visit');
    assert.ok(!events(a).includes('lab.guest.merged'));
    assert.equal((await other.call('link/claim', { code: made.value.code })).error.code, 'LINK_CODE_INVALID', 'one use only');
    const late = await safari.call('link/create', {}); time += 10 * 60 * 1000 + 1;
    assert.equal((await other.call('link/claim', { code: late.value.code })).error.code, 'LINK_CODE_INVALID', 'expired after 10 minutes');
    assert.notEqual((await other.call('state')).value.account.id, a);
  } finally { await runtime.close(); await rm(dir, { recursive: true, force: true }); }
});

test('a wallet sign-in on a new browser marks the guest it leaves behind, a first wallet link does not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dollair-link-'));
  const runtime = await startLabServer({ dbPath: join(dir, 'lab.sqlite'), origin: ORIGIN, port: 0, rateLimit: 100000 });
  const merged = id => runtime.store.identityDB.prepare("SELECT 1 FROM audit WHERE account_id=? AND event='lab.guest.merged'").all(id).length;
  try {
    const first = client(runtime), second = client(runtime), wallet = Wallet.createRandom();
    const a = (await first.call('session')).value.account.id, b = (await second.call('session')).value.account.id;
    assert.equal((await first.sign(wallet)).value.account.id, a, 'a guest links its first wallet and stays itself');
    assert.equal((await second.sign(wallet)).value.account.id, a, 'the second browser moves to the wallet account');
    assert.equal(merged(a), 0); assert.equal(merged(b), 1);
  } finally { await runtime.close(); await rm(dir, { recursive: true, force: true }); }
});

test('retired arena routes answer 404 at once instead of leaving the request open (audit 17.11.2026)', async () => {
  const runtime = await startLabServer({ dbPath: ':memory:', origin: ORIGIN, port: 0, rateLimit: 100000, payments: null, walletReader: null, walletProjectId: null, pioneerPass: null, poolTimer: false });
  try {
    const c = client(runtime); await c.call('session');
    for (const path of ['arena/stake', 'arena/confirm']) {
      const res = await fetch(`http://127.0.0.1:${runtime.server.address().port}/api/lab/${path}`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: c.cookie }, body: '{}', signal: AbortSignal.timeout(3000) });
      assert.equal(res.status, 404); assert.equal((await res.json()).error.code, 'NOT_FOUND');
    }
  } finally { await runtime.close(); }
});
