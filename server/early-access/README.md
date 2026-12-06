# Early Access X verification — cost controls

Owner-approved flow, 2 November 2026:
- X OAuth 2.0 PKCE; read-only tweet.read/users.read/follows.read, plus offline.access for refreshing the existing session. No like.read or write permissions.
- A like remains in the task list with an Open X link, without a checkbox or verification badge. It is not checked or required as an API result for submission. Return not_checked; ignore legacy acknowledgements. Neither like lookup endpoint is called.
- One GET /2/users/:id/tweets with max_results=5 and since_id=<campaign post ID> checks BOTH the ordinary repost and the reply. No pagination or expansions. This narrow exception replaces the earlier blanket ban on user timelines at the owner's explicit request.
- If an optional own reply link is supplied and the reply is still missing, one GET /2/tweets/:id is the fallback. If the reply was already confirmed, this read is skipped. A link can avoid reading the list when only the reply remains.
- Subscription: GET /2/users/:project_id?user.fields=connection_status with the player's token, requiring following. No following-list fallback.
- The immutable official account/post identity check is single-flight, cached in SQLite and shared across players/restarts.
- All three server confirmations persist permanently for the relevant campaign; follow also survives connecting the campaign post later. A completed task is never rechecked, including after a successful application or the next UTC day.
- Missing results are not proof that an action was not done. Only the newest five posts are searched; another check can be requested later, or a reply link supplied. No timers call X.

## Budget and abuse protection

DL_EARLY_DAILY_BUDGET_USD defaults to 5 USD per **UTC day**. The budget is shared by OAuth identity reads and all verification calls. Before starting a request, SQLite atomically reserves its maximum resource cost. Completed calls consume their full estimated object cost; transport uncertainty consumes the full reservation. X dedup discounts do **not** increase this allowance. Outstanding reservations survive crashes/restarts conservatively.

A zero/exhausted budget prevents X calls; players receive only a generic retry-later message, never billing/payment/configuration details. Set the independent spending cap in X Developer Console too.

DL_EARLY_HOURLY_CHECKS=6 and DL_EARLY_LIFETIME_CHECKS=20 are persisted by stable X user ID, not cookie. The 30-second retry cooldown is written before provider work and covers failures. Concurrent checks for the same player share one pass. Already confirmed tasks can be submitted without any paid read. The existing 60 requests/minute per visitor limit remains.

Audit event early.x.request includes normalized endpoint, object count, estimatedMicroUsd (gross conservative cost), deduplicatedForecastMicroUsd, HTTP status and uncertainty. No tokens, OAuth codes, post contents, usernames or full provider errors are logged. Daily dedup keys in SQLite are hashes.

## Provider contract and prices

Sources checked on 2026-11-02:
- https://docs.x.com/x-api/getting-started/pricing — returned Post 0.005 USD; User 0.010 USD. Daily resource dedup resets at midnight UTC and is a **soft guarantee**.
- https://docs.x.com/x-api/users/get-posts — max_results is 5–100; since_id is supported.
- https://docs.x.com/x-api/users/get-user-by-id — connection_status is supported.
- https://docs.x.com/x-api/posts/likes/introduction#important-notes — liking_users has an all-time 100-user-per-post limit. It is not used in this flow.

The generated current reference names post.fields/referenced_posts; the running API also accepted the legacy metadata-only query tweet.fields=author_id,referenced_tweets,in_reply_to_user_id in a single bounded live probe on 2026-11-02: HTTP200, five returned posts, author_id present, **no includes**. Runtime uses that tested query and accepts either reference property spelling. The probe had no repost/reply in those five records: actual campaign matching remains pending the owner's published post. An ordinary personal post is never treated as proof of a repost.

Neither liking_users nor retweeted_by is used now. Their exact per-endpoint billing was not established, and the Like:Read tariff must not be substituted for a returned-User tariff without evidence.

OAuth token exchange is not an identity assertion. One /users/me at sign-in establishes the stable identity; it is not repeated by Check tasks.

## Reproducible acceptance model

Run node --test tests/game/early-access-budget.test.mjs. The real service, X client, encryption and SQLite ledger use a simulated provider; this is **not** a measurement of 100 real X players or real invoices.

Scenario: 100 different players; one UTC day; two fresh matching posts each; one successful check; all actions already done; no fallback comment reads; setup identity check included:

| Endpoint | Calls | Objects | Gross USD | Daily-dedup forecast USD |
|---|---:|---:|---:|---:|
| POST /2/oauth2/token | 100 | 0 | 0 | 0 |
| GET /2/users/me | 100 | 100 | 1.000 | 1.000 |
| GET /2/users/by/username/dollair_app | 1 | 1 | 0.010 | 0.010 |
| GET /2/tweets/:campaign_id | 1 | 1 | 0.005 | 0.005 |
| GET /2/users/:project_id | 100 | 100 | 1.000 | 0 |
| GET /2/users/:player_id/tweets | 100 | 200 | 1.000 | 1.000 |
| **Total** | **402** | **402** | **3.015** | **2.015** |

The forecast is below 3 USD, but it depends on X deduplicating the same project User, as documented. The code caps the conservative **3.015 USD**, not the forecast. There is no unconditional promise that 100 players always cost <=3 USD.

If all five list items are returned for every player, the corresponding totals are **4.515 USD gross / 3.515 USD daily-dedup forecast**. Fallbacks, missing actions, retries and new UTC days can add cost. A hard <=0.03 USD/player for every scenario was not promised in the final owner-approved five-post plan.

Additional tests: 1000 repeated completed clicks produce zero extra X calls; 1000 simultaneous incomplete checks collapse to one pass; confirmations, hourly/lifetime limits and budget survive restart; partial/provider failures consume cooldown; old v2 records migrate; no API call checks likes.

## Release boundary

Only the public Early Access runtime may be updated for this change. Keep the private game/database, loopback bindings, Access/Tunnel, existing encrypted tokens and payment configuration intact. Use an online backup of the EA database before schema migration. No campaign post is invented: final application submission stays closed until the real post URL is configured.

Active public release: early-access-20261102-like-link-8701e8f. Full490/490 and applicable Linux EA candidate31/31 passed; live owner session and follow were preserved. No like checkbox or API lookup. The unchanged standalone egress module is absent from the web release, so its test is covered in the full local suite rather than the web candidate. The counter starts with calls made by this new runtime; it does not import earlier X invoices. X Console Spending Limit must still be set independently by the owner. Rollback of this schema migration requires restoring the consistent pre-switch EA snapshot, not just switching the code pointer.
