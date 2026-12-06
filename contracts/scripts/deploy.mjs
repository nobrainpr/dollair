/** Deploys DollairStore and sets every catalogue price, then prints the DL_PAY_* settings for the game server.
 *
 *   npx hardhat compile
 *   NETWORK=robinhood TREASURY=0x… [OWNER=0x…] [REFERRAL_SIGNER=0x…] DEPLOYER_KEY=0x… [RPC_URL=…] node scripts/deploy.mjs
 *   NETWORK=robinhood STORE=0x… DEPLOYER_KEY=0x… node scripts/deploy.mjs prices     # re-sync all shop prices
 *   NETWORK=robinhood STORE=0x… DEPLOYER_KEY=0x… node scripts/deploy.mjs first-drop-prices # update only First Drop prices
 *
 * TREASURY receives every payment. OWNER (default: deployer) can change prices, pause and move the treasury;
 * a different OWNER must call acceptOwnership() once. REFERRAL_SIGNER is the address of the game server's
 * DL_PAY_REFERRAL_KEY: with it the store pays an invited buyer's referrer REFERRAL_BPS of the price; without it, no share.
 * NETWORK=local deploys a mintable test USDG on a Hardhat node. */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonRpcProvider, Wallet, ContractFactory, Contract, ZeroAddress, getAddress, parseUnits } from 'ethers';
import { catalogue } from '../../src/dollair-lab/catalog.js';
import { catalogueItems, REFERRAL_BPS } from '../../server/dollair-lab/payments.mjs';

// USDG addresses: https://docs.paxos.com/guides/stablecoin/usdg/mainnet and …/testnet
export const NETWORKS = {
  robinhood: { chainId: 4663, name: 'Robinhood Chain', usdg: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', rpc: 'https://rpc.mainnet.chain.robinhood.com', explorer: 'https://robinhoodchain.blockscout.com', confirmations: 10 },
  ethereum: { chainId: 1, name: 'Ethereum', usdg: '0xe343167631d89B6Ffc58B88d6b7fB0228795491D', rpc: 'https://ethereum-rpc.publicnode.com', explorer: 'https://etherscan.io', confirmations: 3 },
  ink: { chainId: 57073, name: 'Ink', usdg: '0xe343167631d89B6Ffc58B88d6b7fB0228795491D', rpc: 'https://rpc-gel.inkonchain.com', explorer: 'https://explorer.inkonchain.com', confirmations: 10 },
  arbitrum: { chainId: 42161, name: 'Arbitrum One', usdg: '0x004B506865409877C9fA29bfb1ebA929984B9bbC', rpc: 'https://arb1.arbitrum.io/rpc', explorer: 'https://arbiscan.io', confirmations: 10 },
  sepolia: { chainId: 11155111, name: 'Sepolia', usdg: '0xfBb2A78CceEb415b00300925e464C3E44E6e06b0', rpc: 'https://ethereum-sepolia-rpc.publicnode.com', explorer: 'https://sepolia.etherscan.io', confirmations: 2 },
  'ink-sepolia': { chainId: 763373, name: 'Ink Sepolia', usdg: '0xAA6870F78AA8A3427C9fF808c5De901f08B83fcd', rpc: 'https://rpc-gel-sepolia.inkonchain.com', explorer: 'https://explorer-sepolia.inkonchain.com', confirmations: 2 },
  'robinhood-testnet': { chainId: 46630, name: 'Robinhood Chain Testnet', usdg: '0x7E955252E15c84f5768B83c41a71F9eba181802F', rpc: 'https://rpc.testnet.chain.robinhood.com', explorer: 'https://explorer.testnet.chain.robinhood.com', confirmations: 2 },
  local: { chainId: 31337, name: 'Hardhat', usdg: null, rpc: 'http://127.0.0.1:8545', explorer: null, confirmations: 1 },
};

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..');
const artifact = file => {
  const at = path.join(root, 'artifacts/src', file);
  if (!existsSync(at)) throw new Error('Compile first: npx hardhat compile');
  return JSON.parse(readFileSync(at, 'utf8'));
};
const log = (...lines) => process.stderr.write(lines.join('\n') + '\n');

export async function main(env = process.env, mode = process.argv[2] ?? 'deploy') {
  const net = NETWORKS[env.NETWORK];
  if (!net) throw new Error('NETWORK must be one of: ' + Object.keys(NETWORKS).join(', '));
  const provider = new JsonRpcProvider(env.RPC_URL || net.rpc, net.chainId, { staticNetwork: true });
  const { chainId } = await provider.getNetwork();
  if (Number(chainId) !== net.chainId) throw new Error(`RPC is on chain ${chainId}, expected ${net.chainId}`);
  // Hardhat's node unlocks its test accounts; every real network needs the deployer key.
  const signer = env.DEPLOYER_KEY ? new Wallet(env.DEPLOYER_KEY, provider) : net.chainId === 31337 ? await provider.getSigner(0) : null;
  if (!signer) throw new Error('DEPLOYER_KEY is required');
  const deployer = await signer.getAddress(), store = artifact('DollairStore.sol/DollairStore.json');
  // First Drop prices are stored under distinct contract SKUs. They are included
  // in deployment/price sync, but remain unavailable to checkout until the
  // verifiable-randomness grant flow is wired into the live game.
  const items = catalogueItems(catalogue, { includeFirstDrop: true });
  const setPrices = async (contract, rows = items) => {
    const tx = await contract.setPrices(rows.map(x => x.item), rows.map(x => x.amount)); await tx.wait();
    for (const x of rows) log(`  ${x.key.padEnd(24)} ${(Number(x.cents) / 100).toFixed(2)} USDG`);
  };

  if (mode === 'prices' || mode === 'first-drop-prices') {
    const contract = new Contract(getAddress(env.STORE), store.abi, signer);
    const rows = mode === 'first-drop-prices' ? items.filter(x => x.type === 'first-drop') : items;
    log(`Setting ${rows.length} ${mode === 'first-drop-prices' ? 'First Drop ' : ''}prices on ${await contract.getAddress()}`); await setPrices(contract, rows);
    return { store: await contract.getAddress() };
  }

  let usdg = net.usdg;
  if (!usdg) {
    const mock = artifact('test/MockUSDG.sol/MockUSDG.json');
    const token = await new ContractFactory(mock.abi, mock.bytecode, signer).deploy(); await token.waitForDeployment();
    usdg = await token.getAddress(); log('Test USDG (mintable, local only): ' + usdg);
    if (env.MINT_TO) { await (await token.mint(getAddress(env.MINT_TO), parseUnits('1000', 6))).wait(); log('Minted 1000 test USDG to ' + env.MINT_TO); }
  } else {
    const decimals = await new Contract(usdg, ['function decimals() view returns (uint8)'], provider).decimals();
    if (decimals !== 6n) throw new Error(`USDG at ${usdg} reports ${decimals} decimals, expected 6`);
  }
  const treasury = getAddress(env.TREASURY || (net.chainId === 31337 ? deployer : ''));
  const owner = env.OWNER ? getAddress(env.OWNER) : deployer;
  const referralSigner = env.REFERRAL_SIGNER ? getAddress(env.REFERRAL_SIGNER) : ZeroAddress, referralBps = env.REFERRAL_SIGNER ? REFERRAL_BPS : 0;
  log(`Deploying DollairStore on ${net.name} (${net.chainId}) from ${deployer}`, `  USDG ${usdg}`, `  treasury ${treasury}`, `  owner ${owner}`, `  referral ${referralBps ? `${referralBps / 100}% signed by ${referralSigner}` : 'off'}`);
  const contract = await new ContractFactory(store.abi, store.bytecode, signer).deploy(usdg, treasury, deployer, referralSigner, referralBps);
  const receipt = await contract.deploymentTransaction().wait();
  const address = await contract.getAddress();
  log('DollairStore ' + address + ' (block ' + receipt.blockNumber + ')');
  await setPrices(contract);
  if (owner !== deployer) { await (await contract.transferOwnership(owner)).wait(); log(`Ownership offered to ${owner}: it must call acceptOwnership() once.`); }

  const result = { network: env.NETWORK, chainId: net.chainId, store: address, usdg, treasury, owner, deployer, referralSigner, referralBps, block: receipt.blockNumber, deployedAt: new Date().toISOString() };
  mkdirSync(path.join(root, 'deployments'), { recursive: true });
  writeFileSync(path.join(root, 'deployments', `${env.NETWORK}${net.chainId === 31337 ? '.local' : ''}.json`), JSON.stringify(result, null, 2) + '\n');
  const settings = {
    DL_PAY_CHAIN_ID: net.chainId, DL_PAY_CHAIN_NAME: net.name, DL_PAY_RPC_URL: env.RPC_URL || net.rpc, DL_PAY_PUBLIC_RPC_URL: env.PUBLIC_RPC_URL || (net.chainId === 31337 ? env.RPC_URL || net.rpc : net.rpc),
    ...(net.explorer ? { DL_PAY_EXPLORER: net.explorer } : {}), DL_PAY_TOKEN: usdg, DL_PAY_STORE: address, DL_PAY_CONFIRMATIONS: net.confirmations,
  };
  log('', 'Game server settings (systemd Environment= or shell):');
  process.stdout.write(Object.entries(settings).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { log('Deploy failed: ' + (error.shortMessage || error.message)); process.exit(1); });
