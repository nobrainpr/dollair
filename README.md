# Dollair

Dollair is an on-chain game about GPU islands. You build and run a small compute lab, keep your racks cool and repaired, raid other labs, and compete for a share of a points pool called $DOLLAIR.

**Status:** live on Robinhood Chain mainnet (chain ID 4663). Early stage: the game is in active development and has few players so far.

- Game and site: https://dollair.app
- Whitepaper: https://dollair.app/whitepaper
- X: https://x.com/dollair_app

## $DOLLAIR is not a token

$DOLLAIR is an in-game points balance. It is not a token, has no monetary value, and cannot be bought, sold, or withdrawn. Paid items in the shop are bought with USDG through the store contract below.

## Contracts (Robinhood Chain mainnet)

| Contract | Address |
| --- | --- |
| DollairStore | [`0x9d11bcB1AF5C45C6a2C2740ba2491C7DF1965875`](https://robinhoodchain.blockscout.com/address/0x9d11bcB1AF5C45C6a2C2740ba2491C7DF1965875) |
| Treasury | [`0x1A512182601Af522851Df114Df831CC814c4075d`](https://robinhoodchain.blockscout.com/address/0x1A512182601Af522851Df114Df831CC814c4075d) |
| USDG (payment token) | [`0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`](https://robinhoodchain.blockscout.com/address/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168) |

`DollairStore` sells game items for USDG in one transaction (including EIP-2612 permit checkout), with a configurable treasury, an optional referral share, and owner-managed prices. `DollairMarket` settles server-authorized player-to-player sales. See [contracts/README.md](contracts/README.md).

## Architecture

- `web/` – the browser game (single-page client), landing page, whitepaper, terms and privacy pages, fonts and art.
- `src/dollair-lab/` – game rules shared by client and server (economy, raids, chess mode, pool, catalogue).
- `server/dollair-lab/` – the authoritative game server: accounts, SQLite storage, payments watcher, leaderboards, admin API. The server owns the economy; the client only sends intents.
- `server/early-access/` – optional X (Twitter) OAuth early-access service.
- `tools/server/` – HTTP entry point (`server.mjs`), balance simulators and utilities.
- `contracts/` – Solidity contracts (Hardhat), tests, deploy scripts.
- `tests/` – unit, server and UI tests.

## Run locally

Requires Node.js 24+.

```bash
npm run setup      # installs server dependencies
cp .env.example .env
npm start          # http://127.0.0.1:18950/
```

Set `DL_TEST_SPEEDS=1` in `.env` to get a test mode with fast speeds and demo tools. Payments stay off unless the `DL_PAY_*` settings are configured (see `contracts/README.md`).

## Tests

```bash
npm run test:game              # game rules, server and public-site tests
npm run test:contracts         # needs: cd contracts && npm ci
```

Known issue: 6 warehouse / market-demo / server-gameplay tests fail at the moment (the other ~550 pass).

## Roadmap

1. Grow the player base beyond early access.
2. Player-to-player market for warehouse items (`DollairMarket`).
3. Verifiable randomness for the limited First Drop packs.
4. Fix the failing warehouse and market-demo tests.

## License

All rights reserved. No license is granted to use, copy, modify, or distribute this code until a license file is added. Vendored and third-party files keep their own licenses (fonts: SIL OFL, `web/landing/MOTION-LICENSE.md`, `server/vendor/walletconnect.js.LEGAL.txt`).
