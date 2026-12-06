/** Browser checkout of Beep for 20 USDG against a local Hardhat chain.
 * Usage: PLAYWRIGHT_CORE=<path to playwright-core> CHROME=<chromium binary> node tests/game/pay-through.mjs [outDir]
 * Needs `npm ci` in server/ and contracts/. The page's window.ethereum forwards
 * every request to the Hardhat node, whose unlocked test account signs for real:
 * sign-in, the EIP-2612 permit and the buyWithPermit transaction. */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { JsonRpcProvider, ContractFactory, parseUnits } from '../../server/node_modules/ethers/lib.esm/index.js';
import { catalogueItems } from '../../server/dollair-lab/payments.mjs';
import { catalogue } from '../../src/dollair-lab/catalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), contracts = path.join(root, 'contracts');
const out = path.resolve(process.argv[2] ?? 'work/game/pay-through'); await mkdir(out, { recursive: true });
const artifact = async file => JSON.parse(await readFile(path.join(contracts, 'artifacts/src', file)));

const port = 18900 + Math.floor(Math.random() * 40), rpcUrl = `http://127.0.0.1:${port}`;
const node = spawn(process.execPath, [path.join(contracts, 'node_modules/hardhat/internal/cli/bootstrap.js'), 'node', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: contracts, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => { let text = ''; node.stdout.on('data', c => { text += c; if (text.includes('Started HTTP')) resolve(); }); node.on('exit', reject); });
const provider = new JsonRpcProvider(rpcUrl, 31337, { staticNetwork: true, cacheTimeout: -1 });
const [owner, treasury, player] = await Promise.all([0, 1, 2].map(i => provider.getSigner(i)));
const deploy = async (file, args) => { const a = await artifact(file); const c = await new ContractFactory(a.abi, a.bytecode, owner).deploy(...args); await c.waitForDeployment(); return c; };
const token = await deploy('test/MockUSDG.sol/MockUSDG.json', []), store = await deploy('DollairStore.sol/DollairStore.json', [await token.getAddress(), await treasury.getAddress(), await owner.getAddress(), '0x0000000000000000000000000000000000000000', 0]);
const items = catalogueItems(catalogue); await (await store.setPrices(items.map(x => x.item), items.map(x => x.amount))).wait();
const wallet = await player.getAddress(); await (await token.mint(wallet, parseUnits('50', 6))).wait();
const mining = setInterval(() => provider.send('evm_mine', []).catch(() => {}), 600);

Object.assign(process.env, { DL_PAY_CHAIN_ID: '31337', DL_PAY_CHAIN_NAME: 'Hardhat', DL_PAY_RPC_URL: rpcUrl, DL_PAY_TOKEN: await token.getAddress(), DL_PAY_STORE: await store.getAddress(), DL_PAY_CONFIRMATIONS: '2' });
const { startGame } = await import('../../tools/server/server.mjs');
const dir = await mkdtemp(path.join(tmpdir(), 'game-pay-'));
const game = await startGame({ port: 0, dbPath: path.join(dir, 'lab.sqlite') });
const { chromium } = await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE ?? 'node_modules/playwright-core', 'index.mjs')).href);
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [], calls = [];
let rejectPayment = false, expectedConfirmFailure = false;
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('404') && !(expectedConfirmFailure && m.text().includes('net::ERR_FAILED'))) errors.push('console: ' + m.text()); });
await page.exposeFunction('__rpc', async (method, params) => {
  calls.push(method);
  if (method === 'eth_sendTransaction' && rejectPayment) return { error: { code: 4001, message: 'Rejected in test wallet' } };
  if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { result: [wallet.toLowerCase()] };
  if (method === 'wallet_switchEthereumChain') return { result: null };
  // wallets accept a UTF-8 message for personal_sign; Hardhat wants hex
  if (method === 'personal_sign' && !/^0x[0-9a-f]*$/i.test(params[0])) params = ['0x' + Buffer.from(params[0], 'utf8').toString('hex'), params[1]];
  const reply = await fetch(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params ?? [] }) }).then(r => r.json());
  return reply.error ? { error: reply.error } : { result: reply.result };
});
await page.addInitScript(() => { window.ethereum = { isMetaMask: true, on() {}, removeListener() {}, request: async ({ method, params }) => { const r = await window.__rpc(method, params); if (r.error) throw Object.assign(new Error(r.error.message), r.error); return r.result; } }; });

const L = fn => page.evaluate(`(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>!c.parentElement.tagName.startsWith('PX-'));let f=c[Object.keys(c).find(k=>k.startsWith('__reactFiber'))];while(f&&!(f.stateNode&&f.stateNode.logic))f=f.return;return (${fn})(f.stateNode.logic);})()`);
const until = async (fn, label, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await L(fn)) return; } catch {} await page.waitForTimeout(200); } throw Error('Timed out: ' + label); };
const shot = name => page.screenshot({ path: path.join(out, name + '.png') });
try {
  await page.goto(new URL('/play',game.url).href);
  await until(L => !L.state.loading && L.pay, 'game with payments');
  await L(L => L.closePanel()); await shot('p1-campus');
  await L(L => L.wallet()); await until(L => L.snap.account.wallet && L.walletUsdg === 50, 'wallet sign-in and balance');
  await L(L => L.enter('lab')); await until(L => L.scr === 'lab' && !L.entering, 'lab'); await page.waitForTimeout(800);
  await L(L => L.open('bot')); await page.getByRole('button', { name: /^Hire Beep · 20 USDG$/ }).click();
  // the checkout asks how to pay: ETH at the market rate or USDG
  await page.getByRole('button', { name: 'Pay 20 USDG', exact: true }).click();
  await until(L => L.state.pay, 'payment status bar'); await shot('p2-paying');
  assert.equal(await L(L=>!!L.view.bot),false,'an open order does not grant the item');
  await until(L => L.view.bot && L.view.bot.on && !L.state.pay, 'Beep granted after confirmations', 60000); await page.waitForTimeout(600); await shot('p3-paid');
  await until(L => L.walletUsdg === 30, 'wallet balance after purchase');
  assert.equal(await token.balanceOf(await treasury.getAddress()), parseUnits('20', 6));
  assert.ok(calls.includes('eth_signTypedData_v4'), 'paid with a permit signature'); assert.ok(calls.includes('eth_sendTransaction'));
  assert.equal(await page.getByRole('button', { name: /^Hire Beep/ }).count(), 0, 'no second purchase button');
  // Empty the test account's token balance. The active buy button must still
  // reach eth_sendTransaction; the wallet is allowed to reject the transaction.
  await (await token.connect(player).transfer(await owner.getAddress(), parseUnits('30',6))).wait();
  await L(L=>L.refreshBalance());await until(L=>L.walletUsdg===0,'actual zero token balance');
  rejectPayment=true;const sentBefore=calls.filter(x=>x==='eth_sendTransaction').length;
  await L(L=>L.open('packs'));
  const buy=page.getByRole('button',{name:'4.99 USDG',exact:true});assert.equal(await buy.isEnabled(),true);await buy.click();await page.getByRole('button',{name:'Pay 4.99 USDG',exact:true}).click();
  await until(L=>!L.state.pay&&L.state.toasts.some(t=>JSON.stringify(t).includes('Cancelled in the wallet')),'wallet cancellation');
  assert.equal(calls.filter(x=>x==='eth_sendTransaction').length,sentBefore+1,'zero balance still opens the wallet transaction');
  assert.equal(await L(L=>!!L.view.packs.garage),false,'rejected payment grants nothing');
  await shot('p4-zero-balance-wallet-rejected');
  // A sent payment whose confirm POST is lost is recovered by order ID after
  // reload; the server finds the matching event without trusting the browser.
  rejectPayment=false;await (await token.mint(wallet,parseUnits('10',6))).wait();
  let lostConfirm=false;
  const dropConfirm=async route=>{const body=route.request().postDataJSON();if(body?.txHash&&!lostConfirm){lostConfirm=true;expectedConfirmFailure=true;await route.abort('failed');}else await route.continue();};
  await page.route('**/api/lab/pay/confirm',dropConfirm);
  await L(L=>L.payWith('shop.skin','light','USDG'));
  assert.equal(lostConfirm,true,'simulate the lost transaction hash');
  await page.unroute('**/api/lab/pay/confirm',dropConfirm);await page.reload();
  await until(L=>L.view&&L.view.skins.includes('light'),'paid item recovered after reload',60000);
  assert.equal(await token.balanceOf(await treasury.getAddress()),parseUnits('21.49',6));
  await shot('p5-reload-recovered');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, walletCalls: [...new Set(calls)], out }, null, 1));
} catch (error) { await shot('pz-failure').catch(() => {}); console.log(JSON.stringify({ ok: false, error: String(error.stack || error), errors }, null, 1)); process.exitCode = 1; }
finally { clearInterval(mining); await browser.close(); await game.close(); node.kill(); }
