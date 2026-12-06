/** Local demo marketplace smoke test. Use PLAYWRIGHT_CORE and CHROME to select an existing runner. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Wallet } from '../../server/node_modules/ethers/lib.esm/index.js';
import { startGame } from '../../tools/server/server.mjs';

const { chromium, devices } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_CORE ?? 'node_modules/playwright-core', 'index.mjs')).href);
const dir = await mkdtemp(join(tmpdir(), 'dollair-market-browser-'));
let game, browser, seller;
const diagnostics = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const run = (page, fn) => page.evaluate(`(() => {
  const canvas = [...document.querySelectorAll('canvas')].find(node => !node.parentElement.tagName.startsWith('PX-'));
  let fiber = canvas[Object.keys(canvas).find(key => key.startsWith('__reactFiber'))];
  while (fiber && !fiber.stateNode?.logic) fiber = fiber.return;
  return (${fn})(fiber.stateNode.logic);
})()`);
async function clickMarket(page, profile, demo) {
  const roof = await run(page, g => {
    g.closePanel(true);
    const rect = g.canvasRef.current.getBoundingClientRect(), scale = g.state.scale * g.zoomValue;
    const p = g.info.project(25.2, 50.55, 6.25);
    const x = rect.left + scale * p.x, y = rect.top + scale * p.y;
    return { x, y, spot: g.spotAt({ clientX: x, clientY: y })?.id, demo: g.snap.marketDemo === true };
  });
  assert.equal(roof.spot, 'market');
  assert.equal(roof.demo, demo);
  await (profile.hasTouch ? page.touchscreen.tap(roof.x, roof.y) : page.mouse.click(roof.x, roof.y));
}

async function verifyComingSoon(profile) {
  const page = await browser.newPage(profile);
  try {
    await page.goto(new URL('/play', game.url).href);
    await button(page, 'Let’s build').waitFor({ timeout: 25000 });
    await clickMarket(page, profile, false);
    const panel = page.locator('[data-window="market"]');
    await panel.getByText('Coming Soon', { exact: true }).waitFor({ timeout: 25000 });
    assert.equal(new URL(page.url()).searchParams.has('market'), false);
    await button(panel, 'Got it').click();
    await panel.waitFor({ state: 'hidden' });
  } finally {
    await page.context().close();
  }
}

async function prepare(profile) {
  const page = await browser.newPage(profile), wallet = Wallet.createRandom();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => diagnostics.push(error.message));
  page.on('requestfailed', request => diagnostics.push(`${request.failure()?.errorText} ${new URL(request.url()).origin}`));
  await page.exposeFunction('__marketSign', message => wallet.signMessage(message));
  await page.addInitScript(address => {
    window.ethereum = { request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts') return [address];
      if (method === 'eth_chainId') return '0x1237';
      if (method === 'personal_sign') return window.__marketSign(params[0]);
      throw new Error(`Unexpected wallet request ${method}`);
    } };
  }, wallet.address);
  await page.goto(new URL('/play?market=demo', game.url).href);
  await button(page, 'Sign in with your wallet').waitFor({ timeout: 25000 });
  await clickMarket(page, profile, true);
  await button(page, 'Sign in with your wallet').waitFor({ timeout: 25000 });
  await button(page, 'Sign in with your wallet').click();
  await button(page, 'Browse').waitFor();
  return page;
}

try {
  game = await startGame({ port: 0, dbPath: join(dir, 'lab.sqlite'), marketPreviewDbPath: join(dir, 'market.sqlite') });
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
  const desktop = { viewport: { width: 1440, height: 900 } };
  const mobile = { ...devices['iPhone 13'], defaultBrowserType: undefined };
  await verifyComingSoon(desktop);
  await verifyComingSoon(mobile);
  seller = await prepare(desktop);
  const buyer = await prepare(mobile);
  await run(seller, async g => {
    const pack = await g.command('demo.drop.buy', { tier: 'bronze' });
    if (!pack.ok) throw Error(pack.error.code);
    const opened = await g.command('demo.drop.open', { tier: 'bronze', id: pack.value.result.id });
    if (!opened.ok) throw Error(opened.error.code);
    await g.loadMarket();
  });
  async function list(price) {
    await button(seller, 'Create listing').click();
    const shield = seller.getByText('Raid shield · 6 h', { exact: true });
    const row = seller.locator('[data-window="market"] [data-font-block="rows"] > div').filter({ has: shield });
    await row.getByRole('button', { name: 'Select', exact: true }).click();
    await seller.getByRole('textbox', { name: 'Total price in USDG' }).fill(price);
    await button(seller, 'List item').click();
    await seller.getByText('Create this listing?', { exact: true }).waitFor();
    await button(seller, 'List item').last().click();
    await seller.getByText('Listing created', { exact: true }).waitFor();
    await run(seller, g => g.loadMarket());
  }
  await list('7,14');
  assert.equal(await run(seller, g => g.snap.marketReserved['shield-6h']), 1);
  await button(seller, 'My trades').click();
  await button(seller, 'Cancel').click();
  await button(seller, 'Cancel listing').click();
  await seller.getByText('Listing cancelled', { exact: true }).waitFor();
  assert.equal(await run(seller, g => g.snap.marketReserved['shield-6h'] ?? 0), 0);
  await list('7.14');

  await button(buyer, 'Refresh').click();
  await button(buyer, 'Buy').click();
  await buyer.getByText('Buy this listing?', { exact: true }).waitFor();
  await button(buyer, 'Buy').last().click();
  await buyer.getByText('Added to warehouse', { exact: true }).waitFor();
  await button(buyer, 'My trades').click();
  await buyer.locator('.dl-scroll').getByText('Bought', { exact: true }).waitFor();
  assert.equal(await run(buyer, g => g.snap.state.store['shield-6h']), 1);
  await run(seller, async g => { await g.api('state'); await g.loadMarket(); });
  assert.equal(await run(seller, g => g.snap.state.store['shield-6h'] ?? 0), 0);
  assert.equal(await run(seller, g => g.state.marketList.data.balanceCents), 50_714);
  assert.equal(await run(buyer, g => g.state.marketList.data.balanceCents), 49_286);
  console.log('P2P browser smoke passed on desktop and mobile layouts');
} catch (error) {
  console.error(diagnostics.slice(0, 15).join('\n'));
  if (seller) console.error(await seller.locator('[data-window]').allTextContents());
  throw error;
} finally {
  await browser?.close(); await game?.close(); await rm(dir, { recursive: true, force: true });
}
