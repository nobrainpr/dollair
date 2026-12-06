# Isolated DOLLAIR lab API

This service implements the new PC gameplay in a separate SQLite database. It
does not open or reset the working DOLLAIR TEST database, does not serve the old
`/api/command` protocol, and does not change Agent Campus.

```js
import { startLabServer } from './server/dollair-lab/index.mjs';
const lab = await startLabServer({
  dbPath: './work/dollair-lab/preview.sqlite',
  origin: 'http://127.0.0.1:18948',
  port: 18948,
  cookieSecure: false,
});
// lab.server is a loopback HTTP server; lab.close() drains/ closes it.
```

The CLI reads `DL_LAB_DB_PATH`, `DL_LAB_ORIGIN`, and `DL_LAB_PORT`. A separate
static preview can proxy `/api/lab/*` to this loopback service; `origin` must be
that exact browser origin. No arbitrary CORS origin is accepted.

## Wire format

- `GET /api/lab/session`: create or reuse a guest, settle to server time, return
  `{ok:true,value:{account,epoch,revision,state,settings,serverTime,events}}`.
  Through the private wave gateway only, the API instead verifies a short-lived signed X identity and creates or restores that persistent game account. Its X user ID is unique in `accounts`; the game stores the X username for the account screen. Public requests cannot supply this identity directly.
- `GET /api/lab/state`: same response, requires a valid session.
- `POST /api/lab/command`: exact keys
  `{accountId,epoch,id,revision,type,payload}`. Gameplay command contains only
  `{type,payload}`. The server supplies authoritative `now` and presence.
- `POST /api/lab/presence`: exact keys
  `{accountId,epoch,id,revision,active}`. A fresh active tick grants a 20-second
  lease. A fresh inactive tick ends only that session's lease. Renew at most
  every 10 seconds while the game is visible and its monitor permits input.
- `POST /api/lab/wallet/challenge`: `{address,chainId}`.
- `POST /api/lab/wallet/verify`: `{message,signature}`.
- `POST /api/lab/logout`: `{}`; revoke the current session, create a new guest.

POST requires exact `Origin` and JSON content type. Cookies are HttpOnly,
SameSite=Lax, host scoped. HTTPS uses a `__Host-` prefix and Secure flag. The
default isolated cookie is `dl_lab_session` / `__Host-dl_lab_session`, because
different localhost ports do not isolate cookies.

Command and presence requests use one shared revision. Accepted intents
increment it; passive time settlement does not. `REVISION_CONFLICT` returns
the latest snapshot and is not receipted. The client may refresh a conflicting
envelope's revision only if its account, epoch and user intention still match.
Do not retry abandoned movement/presence/settings actions after a newer one.

An intent ID is 8–128 ASCII letters, digits, dots, hyphens or underscores.
Reusing an accepted ID with the same semantic command returns current state
and the original result without charging again. A changed revision alone does
not change semantics. A different account/epoch is rejected before receipt
lookup; reusing an ID for different payload produces `IDEMPOTENCY_CONFLICT`.
Receipts are scoped by account + gameplay epoch.

State, settings and accepted receipt are written in one SQLite transaction.
Invalid returned state, database write failure or unexpected domain error
rolls the transaction back. An early `REPAIR_NOT_READY` is retryable and has no
receipt: the same finish intent can succeed after the server's due time.
`ACTIVE_REQUIRED` is likewise unreceipted and retryable after a new active
lease; an attempt made while the monitor is off does not permanently consume
its intent ID.
Settings use the server-owned `settings.update` command with payload
`{settings:{locale,musicBps,effectsBps,reducedMotion}}`; no economic field can be
submitted as a replacement state.

## On-chain USDG shop

With `DL_PAY_STORE`, `DL_PAY_TOKEN`, `DL_PAY_CHAIN_ID`, `DL_PAY_RPC_URL` (and
optional `DL_PAY_PUBLIC_RPC_URL`, `DL_PAY_CHAIN_NAME`, `DL_PAY_EXPLORER`,
`DL_PAY_CONFIRMATIONS`, default 2) shop items are paid through
`contracts/src/DollairStore.sol` (`payments.mjs`):

- `GET /api/lab/pay/config`: chain, token, store and every price in token units.
- `POST /api/lab/pay/order` `{type,id}`: needs a wallet-signed account; checks
  ownership and that the on-chain price equals the catalogue; returns an order
  (`bytes32` id, item, amount). A retry reuses the open order.
- `POST /api/lab/pay/confirm` `{orderId,txHash|null}`: records the hash, reads the
  `Purchased` log (receipt, or `eth_getLogs` from the order's first block in
  9000-block chunks for up to 108 000 blocks), requires store address, order,
  item, amount ≥ order and confirmations, then runs the internal
  `purchase.grant` in the same SQLite transaction as the order status.
- `GET /api/lab/pay/orders`: `orders` (open and refund orders) and `history` (delivered
  purchases and refunds, newest first, up to 20). `GET /api/lab/pay/balance`.

Table `lab_payments` keeps every order and proof. A paid order for an item the
account already owns is stored as `refund`. Public `shop.*` and `demo.usdg`
commands answer `PAYMENT_REQUIRED` in on-chain mode and on MAIN even without a
configured store. Only `testSpeeds:true` without payments permits demo purchases.
The arena takes no stakes: raids move only CC between farms (`GET /api/lab/raids`, `raid.start`).

`GET /api/lab/pay/config` reports `onchain`, `demo` or `unconfigured` explicitly.
`GET /api/lab/wallet/config` exposes only the public WalletConnect project and
chosen USDG network. A read-only wallet reader supports `/pay/balance` without a
store; it checks chain ID and token decimals.

## Explicit account adapter at a future validated cutover

`identityStore` is an optional trusted in-process adapter exposing the existing
store's `db`, `account`, `authenticate`, `newSession`, `audit`, and optional
`read`. It reuses its session/account/wallet records. The lab copies only the
four validated preferences into a once-only new epoch; old TEST progress is
not copied. When injected, the default cookie is the existing
`ac_session` / `__Host-ac_session`. `settingsForAccount(id)` can supply those
preferences explicitly. Do not pass browser saves or an untrusted adapter.

The lab database must still be a different file. SQLite user_version=1 is
rejected before the lab schema is written. The test suite exercises this
adapter with a newly created synthetic old-store database; it does not access
the current public save database. Production cutover/reset is a separate
operation after the replacement runtime is validated.

Wallet signatures establish account identity only, using the existing EOA
challenge model, exact origin/account-bound message, 5-minute expiry,
one-time nonce, and session rotation. Existing wallet sign-in restores its
canonical account; a guest balance is never merged into it. No provider is
called to submit a transaction. Demo-mode `USDG` purchases are
virtual gameplay state, not blockchain payments.

## Checks

```text
node --test tests/game/server.test.mjs tests/dollair-lab/server-gameplay.mjs
```

Each run owns its temporary SQLite database and controlled server clock.
Boundary fixture tests isolate auth/CAS/transaction invariants; gameplay
tests import the actual domain. Neither is a browser/UI or production test.
