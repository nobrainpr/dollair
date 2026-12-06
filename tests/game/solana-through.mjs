/** Browser exercise with injected wallets, real Ed25519 signatures and a controlled Solana RPC. */
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Interface, encodeBase58 } from '../../server/node_modules/ethers/lib.esm/index.js';
import { SOLANA_NETWORKS } from '../../server/dollair-lab/solana.mjs';
import { itemBytes, STORE_ABI, TOKEN_ABI } from '../../server/dollair-lab/payments.mjs';
import { startGame } from '../../tools/server/server.mjs';

const keypair = name => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const bytes = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  return { name, privateKey, bytes: [...bytes], address: encodeBase58(bytes) };
};
const treasury = keypair('Test treasury');
const rpcUrl = 'https://dollair-solana-test.example';
const chain = 'solana:devnet', sent = new Map(), validBlockhash = encodeBase58(Buffer.alloc(32, 99));
const storeToken = '0x' + '1'.repeat(40), storeContract = '0x' + '2'.repeat(40);
const tokenAbi = new Interface(TOKEN_ABI), storeAbi = new Interface(STORE_ABI);
const payItem = itemBytes('shop.skin', 'light');
const evm = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const payload = JSON.parse(Buffer.concat(chunks).toString());
  const reply = ({ id, method, params }) => {
    let result;
    if (method === 'eth_chainId') result = '0x1237';
    else if (method === 'eth_call') {
      const { to, data } = params[0];
      const abi = to === storeToken ? tokenAbi : storeAbi;
      const call = abi.parseTransaction({ data });
      const values = {
        decimals: () => 6, token: () => storeToken, paused: () => false,
        price: () => call.args[0] === payItem ? 1490000n : 0n,
      };
      result = abi.encodeFunctionResult(call.name, [values[call.name]()]);
    } else assert.fail(method);
    return { jsonrpc: '2.0', id, result };
  };
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(Array.isArray(payload) ? payload.map(reply) : reply(payload)));
});
await new Promise(resolve => evm.listen(0, '127.0.0.1', resolve));
const fallback = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (url === 'https://api.coinbase.com/v2/prices/SOL-USD/spot') return Response.json({ data: { currency: 'USD', amount: '100' } });
  if (url === 'https://api.coinbase.com/v2/prices/ETH-USD/spot') return Response.json({ data: { currency: 'USD', amount: '1500' } });
  if (url !== rpcUrl) return fallback(url, opts);
  const { method, params, id } = JSON.parse(opts.body);
  let result;
  if (method === 'getGenesisHash') result = SOLANA_NETWORKS.devnet;
  else if (method === 'getLatestBlockhash') result = { context: { slot: 900 }, value: { blockhash: validBlockhash, lastValidBlockHeight: 200 } };
  else if (method === 'getFeeForMessage') result = { value: 5000 };
  else if (method === 'getBlockHeight') result = 100;
  else if (method === 'getTransaction') result = sent.get(params[0]) ?? null;
  else if (method === 'sendTransaction') {
    result = encodeBase58(Buffer.from(params[0], 'base64').subarray(1, 65));
    sent.set(result, { slot: 901, meta: { err: null }, transaction: [params[0], 'base64'] });
  } else assert.fail(method);
  return Response.json({ jsonrpc: '2.0', id, result });
};
Object.assign(process.env, { DL_SOLANA_CLUSTER: 'devnet', DL_SOLANA_DEVNET_RPC_URL: rpcUrl,
  DL_SOLANA_DEVNET_TREASURY: treasury.address, DL_SOLANA_DEVNET_CHECKOUT: '1',
  DL_PAY_RPC_URL: `http://127.0.0.1:${evm.address().port}`, DL_PAY_CHAIN_ID: '4663',
  DL_PAY_CHAIN_NAME: 'Robinhood Chain', DL_PAY_TOKEN: storeToken, DL_PAY_STORE: storeContract });
const dir = await mkdtemp(path.join(tmpdir(), 'dollair-solana-browser-'));
let game, browser;
try {
  game = await startGame({ port: 0, dbPath: path.join(dir, 'lab.sqlite') });
  const location = path.resolve(process.env.PLAYWRIGHT_CORE ?? 'node_modules/playwright-core', 'index.mjs');
  const { chromium } = await import(pathToFileURL(location).href);
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME && { executablePath: process.env.CHROME }) });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const wallets = [keypair('Dev Wallet A'), keypair('Dev Wallet B')];
    const page = await browser.newPage({ viewport, isMobile: viewport.width < 400, hasTouch: viewport.width < 400 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.exposeFunction('signDevWallet', (index, bytes) => [...sign(null, Buffer.from(bytes), wallets[index].privateKey)]);
    await page.addInitScript(({ entries, chain }) => {
      window.walletTest = { switchAfterSigning: false, connects: 0 };
      for (const [index, entry] of entries.entries()) {
        const account = { address: entry.address, publicKey: new Uint8Array(entry.bytes), chains: [chain], features: ['solana:signMessage', 'solana:signTransaction'] };
        let accounts = [], listener = () => {};
        const wallet = { name: entry.name, version: '1.0.0', chains: [chain], get accounts() { return accounts; }, features: {
          'standard:events': { on(event, callback) { listener = callback; return () => { listener = () => {}; }; } },
          'standard:connect': { connect() { window.walletTest.connects++; accounts = [account]; listener({ accounts }); return { accounts }; } },
          'solana:signMessage': { async signMessage({ message }) { return [{ signedMessage: message, signature: new Uint8Array(await window.signDevWallet(index, [...message])) }]; } },
          'solana:signTransaction': { supportedTransactionVersions: ['legacy'], async signTransaction({ transaction, chain: requested }) {
            if (requested !== chain) throw new Error('Wrong cluster');
            const signedTransaction = transaction.slice();
            signedTransaction.set(await window.signDevWallet(index, [...transaction.subarray(65)]), 1);
            if (window.walletTest.switchAfterSigning) { accounts = []; listener({ accounts }); }
            return [{ signedTransaction }];
          } },
        } };
        window.addEventListener('wallet-standard:app-ready', event => event.detail.register(wallet));
      }
    }, { entries: wallets.map(({ name, address, bytes }) => ({ name, address, bytes })), chain });
    const logic = fn => page.evaluate(`(() => {
      const canvas = [...document.querySelectorAll('canvas')].find(c => !c.parentElement.tagName.startsWith('PX-'));
      let fiber = canvas[Object.keys(canvas).find(k => k.startsWith('__reactFiber'))];
      while (fiber && !fiber.stateNode?.logic) fiber = fiber.return;
      return (${fn})(fiber.stateNode.logic);
    })()`);
    const until = async predicate => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        const ready = await logic(predicate).catch(() => false);
        if (ready) return ready;
        await page.waitForTimeout(100);
      }
      assert.fail(String(predicate) + ': ' + JSON.stringify(errors));
    };
    await page.goto(new URL('/play?nosw=1', game.url).href);
    await until(L => !L.state.loading && L.solana);
    await until(L => L.state.panel === 'help');
    await logic(L => L.closePanel(true));
    await until(L => !L.snap.state.help);
    await logic(L => { L.richSelect('profileView', 'account'); L.open('profile'); });
    await page.getByRole('button', { name: 'Solana devnet', exact: true }).click();
    await until(L => L.checkoutNetwork() === 'solana' && L.solPrice('shop.skin', 'light'));
    assert.equal(await page.evaluate(() => window.walletTest.connects), 0);
    await page.getByRole('button', { name: 'Sign in with wallet', exact: true }).click();
    await page.getByText('Dev Wallet A', { exact: true }).click();
    await until(L => L.walletPreferences().solana === 'Dev Wallet A' && L.snap.account.wallets.length === 1);
    await page.getByRole('button', { name: 'Choose or link wallet', exact: true }).click();
    await page.getByText('Dev Wallet B', { exact: true }).click();
    await until(L => L.walletPreferences().solana === 'Dev Wallet B' && L.snap.account.wallets.length === 2);
    await page.getByRole('button', { name: 'Robinhood Chain', exact: true }).click();
    await until(L => L.checkoutNetwork() === 'robinhood');
    await page.getByRole('button', { name: 'Solana devnet', exact: true }).click();
    await until(L => L.checkoutNetwork() === 'solana');

    await logic(L => { L.open('skins'); L.setState({ preview: L.DL.catalogue.skins.find(item => item.id === 'light').tech }); });
    await page.evaluate(() => { window.walletTest.switchAfterSigning = true; });
    const buyButton = page.getByRole('button', { name: /1\.49 USD.*0\.0149 SOL/ });
    await buyButton.click();
    await page.getByText(/1\.49 USD.*0\.0149 SOL.*0\.000005 SOL network fee/).waitFor();
    await page.getByRole('button', { name: 'Open wallet', exact: true }).click();
    await until(L => L.state.toasts.some(toast => toast.title === 'Payment not completed'));
    const before = sent.size;
    await page.evaluate(() => { window.walletTest.switchAfterSigning = false; });
    await buyButton.click();
    await page.getByRole('button', { name: 'Open wallet', exact: true }).click();
    await until(L => L.snap.state.skins.includes('light') && L.state.panel === 'purchases');
    assert.equal(sent.size, before + 1);
    await page.reload();
    await until(L => !L.state.loading && L.solana && L.checkoutNetwork() === 'solana' && L.walletPreferences().solana === 'Dev Wallet B' && L.snap.state.skins.includes('light'));
    assert.deepEqual(errors, []);
    console.log(`SOL checkout passed at ${viewport.width}px`);
    await page.close();
  }
} finally {
  await browser?.close();
  await game?.close();
  await new Promise(resolve => evm.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
