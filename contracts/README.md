# DOLLAIR · USDG store contract

`src/DollairStore.sol` sells the game's shop items (packs, upgrades including
Beep the robot, skins) for **USDG** (Paxos Global Dollar, 6 decimals).

## How a purchase works

1. The game server opens an **order**: a random `bytes32` bound to the player's
   wallet-signed account and one item (`pack:garage`, `upgrade:bot`, …).
2. The player's wallet signs an EIP-2612 permit for exactly the price and sends
   one transaction: `buyWithPermit(item, order, maxAmount, …)`. Without permit
   support the page falls back to `approve` + `buy`.
3. The contract moves the price **straight from the buyer to the treasury** and
   emits `Purchased(order, buyer, item, amount)`. It never holds player funds.
4. The server reads that event with enough confirmations, checks store address,
   order, item and amount, and grants the item once (`purchase.grant`).

**Referral share (M6).** When the buyer was invited, the server adds to the
order its EIP-712 signature `Referral(order, referrer)` made with
`DL_PAY_REFERRAL_KEY`, and the wallet calls `buyReferred` /
`buyReferredWithPermit`. The contract checks the signer, refuses the buyer's own
wallet as referrer, sends `referralBps` of the price to the referrer and the rest
to the treasury in the same transaction, and emits `ReferralPaid(order,
referrer, amount)` after `Purchased`. The server signs only when the friend has a
wallet and 3 goals, the referrer has another wallet and a USDG purchase of its
own.

Guarantees in the contract: an order can be paid only once; `maxAmount` protects
the buyer from a price change; a front-run permit does not block the purchase;
the owner can set prices, move the treasury, pause and rescue tokens sent by
mistake. Ownership moves in two steps (`transferOwnership` + `acceptOwnership`).

The arena plays for no money (M7, 21.10.2026): practice against the AI and raids that move only in-game CC.
No contract holds arena stakes; the USDG duel contract `DollairArena` was removed before it was ever deployed.

## USDG addresses

From [Paxos docs](https://docs.paxos.com/guides/stablecoin/usdg/mainnet) (checked
on-chain: 6 decimals, EIP-712 domain `Global Dollar` / `1`):

| Network | Chain id | USDG |
|---|---|---|
| Robinhood Chain | 4663 | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` |
| Ink | 57073 | `0xe343167631d89B6Ffc58B88d6b7fB0228795491D` |
| Ethereum | 1 | `0xe343167631d89B6Ffc58B88d6b7fB0228795491D` |
| Arbitrum One | 42161 | `0x004B506865409877C9fA29bfb1ebA929984B9bbC` |
| Robinhood Chain Testnet (test) | 46630 | `0x7E955252E15c84f5768B83c41a71F9eba181802F` |
| Ink Sepolia (test) | 763373 | `0xAA6870F78AA8A3427C9fF808c5De901f08B83fcd` |
| Sepolia (test) | 11155111 | `0xfBb2A78CceEb415b00300925e464C3E44E6e06b0` |

Robinhood Chain is the project's network (`NETWORK=robinhood`): an Arbitrum Orbit L2,
gas in ETH, RPC `https://rpc.mainnet.chain.robinhood.com`, explorer
`https://robinhoodchain.blockscout.com`. Its USDG was checked on-chain on 16.10.2026
on both Robinhood networks: 6 decimals, same EIP-712 domain `Global Dollar` / `1`, so
permit checkout works there as on Ink. Ink is the fallback: same USDG as Ethereum, gas is cents.

## Deploy

**From a browser wallet (no private key leaves the wallet):** open
`https://<game host>/deploy-store.html`, pick the network and connect.
"Current store" reads the store the server uses (or any address typed in), shows
owner, treasury and referral share, lets the owner change the treasury and the share,
and edits prices in a table: recommended (catalogue) price, the contract's price
and the owner's own; every change goes in one `setPrices` transaction, 0 takes an
item off sale. "New contract" deploys a fresh store for a new domain with its own
treasury, owner and referral signer, sets the table's prices and prints the
`DL_PAY_*` settings for that server.

The game sells at the contract's price: catalogue prices are only the recommended
ones. The server reads the store's prices (cached 30 s) for the shop and opens every
order at the price the contract holds; an item priced 0 is not for sale.

**From the command line:**

```bash
npm ci && npm run compile
NETWORK=robinhood TREASURY=0x… DEPLOYER_KEY=0x… node scripts/deploy.mjs
NETWORK=robinhood STORE=0x… DEPLOYER_KEY=0x… node scripts/deploy.mjs prices   # after a catalogue price change
NETWORK=robinhood STORE=0x… DEPLOYER_KEY=0x… node scripts/deploy.mjs first-drop-prices # only the five First Drop prices
```

The contract price table and `/admin/store` also include `first-drop:bronze`,
`first-drop:garage`, `first-drop:lab`, `first-drop:frost`, and `first-drop:top`.
The dedicated `first-drop-prices` command changes only those five SKUs. These
price entries do not enable First Drop checkout or reward delivery; those remain
disabled until the verifiable-randomness flow is integrated with the game.

`OWNER=0x…` hands ownership to another address (it must `acceptOwnership()`).
`REFERRAL_SIGNER=0x…` is the address of the game server's `DL_PAY_REFERRAL_KEY`
(the browser page fills it from `/api/lab/pay/config`): the store then pays an
invited buyer's referrer 10% of the price (`referralBps` 1000, at most 2000) in
the same transaction. Without it the share is off; the owner can turn it on
later with `setReferral(signer, bps)` (the page's "Treasury and referrer share").
`NETWORK=local` deploys a mintable test USDG on a Hardhat node
(`npx hardhat node`, `MINT_TO=0x…`).

Then give the game server the printed settings (systemd `EnvironmentFile`
`/etc/dollair-game/payments.env`) and restart it. Without `DL_PAY_STORE` the
MAIN shop stays unconfigured and cannot grant items for virtual USDG. Only the
explicit TEST mode (`DL_TEST_SPEEDS=1`) permits demo purchases. Wallet balance
reading and WalletConnect can be configured independently.

## P2P market

`DollairMarket` settles a game-server-authorized warehouse sale directly from the buyer to the seller. Its `buy` quote binds the parties, asset, amount, deadline, signer version, chain and contract. The seller may cancel only their own listing. See the contract tests for the local demo and the requirements for real-money delivery.

## Tests

```bash
npm test                                            # Hardhat: primary store and P2P contracts
node --test ../tests/dollair-lab/payments.test.mjs    # server + chain end to end
node ../tests/game/pay-through.mjs                  # browser checkout (PLAYWRIGHT_CORE, CHROME)
```
