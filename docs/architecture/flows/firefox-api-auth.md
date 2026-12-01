# Flow: Firefox API Auth

How Firefox authenticates to Monitor's Firefox API (`/api/firefox/v1`, see [`openapi.yml`](../../../openapi.yml)). Firefox sends an FxA access token carrying the `https://identity.mozilla.com/apps/monitor` scope, and Monitor introspects it with FxA on every request.

"Legacy" and "New" FxA auth differ only in how Firefox learns whether the user is connected to Monitor. "Legacy" holds a session token, which can mint any scope, so Firefox first checks the account's attached OAuth clients for a Monitor refresh token. "New" holds a refresh token, and FxA's token endpoint returns 403 for the Monitor scope if the user hasn't authorized Monitor. Monitor web sign-in [requests the Monitor scope](../../../src/app/api/utils/auth.tsx#L50), so FxA records the authorization. Users who last signed in before that need [FXA-14086](https://mozilla-hub.atlassian.net/browse/FXA-14086) (authorization table backfill). Monitor's side is the same.

Today Desktop uses "Legacy" and Mobile uses "New". Desktop should switch to "New" by the end of Q4 2026.

## Two sign-ins

A person can be signed in to FxA in two separate places, possibly as different accounts.

|               | Firefox (browser)            | Monitor website                  |
| ------------- | ---------------------------- | -------------------------------- |
| Signed in via | Firefox                      | "Sign in" on monitor.mozilla.org |
| Holds         | FxA session or refresh token | Monitor session cookie           |
| Used by       | `/api/firefox/v1`            | The website and `/api/v1`        |

**The Firefox API uses the Firefox sign-in only. It maps the token's FxA uid to a subscriber with [`getSubscriberByFxaUid`](../../../src/db/tables/subscribers.ts#L55), and ignores any Monitor website session. Below, "has Monitor" means a subscriber row exists for the Firefox account's FxA uid, created the first time that account signed in to the Monitor website. This is separate from FxA's view of whether Monitor is connected (the connected services check in "Legacy", the authorization table is read in "New").**

## Flows

Diagrams show `GET /user/breaches`. `POST` and `DELETE /user/breaches/resolutions` authenticate the same way.

After the scope check, [`checkRateLimit`](../../../src/app/api/utils/withFxaUser.ts#L89) allows each FxA uid `FIREFOX_API_RATE_LIMIT_PER_HOUR` requests an hour (default 60) across both endpoints, counted in Redis. Past that it returns `429` with `Retry-After`, the seconds until the window resets. `0` disables the limit. If Redis fails, the request goes through and Sentry gets an event.

After the subscriber lookup, the [`FirefoxApi` feature flag](../../../src/app/api/utils/withFxaUser.ts#L204) gates every endpoint until launch. It's on for a subscriber when the flag is enabled, or when their primary email is in its allow list, both set at `/admin/feature-flags`. When it's off, Monitor returns `503` without `Retry-After`.

Persona test accounts ([ADR 0009](../../adr/0009-synthetic-breaches.md)) on the [`SyntheticBreaches` flag](../../../src/app/functions/server/firefoxApiBreaches.ts#L88) get breaches from the synthetic catalog instead of HIBP, so HIBP outages don't affect them. They can also reset their resolutions to a seed state with `DELETE /user/breaches/resolutions`, which changes nothing and returns `403` for every other account.

If FxA fails to introspect the token, or HIBP fails while answering ([`searchHibpRange`](../../../src/utils/hibp.ts#L388) throws), `withFxaUser` [returns `503`](../../../src/app/api/utils/withFxaUser.ts#L227) with `Retry-After: 300`. A failed lookup never returns a partial or empty `200`, so Firefox keeps the breaches it already holds.

|                                | "Legacy" auth           | "New" auth              |
| ------------------------------ | ----------------------- | ----------------------- |
| Firefox account has Monitor    | [1a](#1a-1b-signed-in)  | [2a](#2a-2b-signed-in)  |
| Firefox account has no Monitor | [1b](#1a-1b-signed-in)  | [2b](#2a-2b-signed-in)  |
| Not signed in to Firefox       | [1c](#1c-not-signed-in) | [2c](#2c-not-signed-in) |

1a and 1b share one diagram. 1b is either path to "Show Monitor sign up". Same for 2a and 2b.

## "Legacy" Auth

### 1a, 1b. Signed in

```mermaid
sequenceDiagram
    participant FE as Firefox
    participant FxA
    participant BE as Monitor

    Note over FE: User signed in,<br/>has verified session token
    FE->>FxA: Session token, list attached OAuth clients [1]
    FxA-->>FE: Attached OAuth clients
    alt Monitor not connected
        Note over FE: Show Monitor sign up.<br/>Milestones 2-3, not milestone 1
    else Monitor connected
        FE->>FxA: Session token, ask for Monitor scope [2]
        FxA-->>FE: Access token
        FE->>BE: GET /user/breaches + access token [3]
        BE->>FxA: Is this token valid? [4]
        FxA-->>BE: Yes, FxA uid + scopes
        Note over BE: Has Monitor scope?<br/>Under rate limit?<br/>Find subscriber by FxA uid<br/>FirefoxApi flag on?
        BE-->>FE: 200, user's breaches,<br/>or 403, no-monitor-account [5],<br/>or 429, rate-limited [6],<br/>or 503, unavailable [7]
    end

    Note over FE,BE: [1] GET /v1/account/attached_clients, which Desktop already fetches, or the newer /attached_oauth_clients. Includes Monitor's client_id only while it holds a refresh token. On FxA error, Firefox treats Monitor as not connected<br/>[2] POST /v1/oauth/token, scope apps/monitor. Firefox caches the token<br/>[3] Bearer header. On 401 Firefox silently gets a new token, retries once<br/>[4] POST /v1/introspect<br/>[5] Rare, no subscriber for this FxA uid. Deleting the account in Monitor settings revokes its FxA tokens, so [1] stops listing Monitor. Firefox shows sign up, no retry<br/>[6] Firefox waits Retry-After seconds<br/>[7] Flag off, FxA down, or HIBP down. Firefox keeps its breaches, waits Retry-After if sent, else its next poll
```

### 1c. Not signed in

TODO

## "New" Auth

### 2a, 2b. Signed in

TODO

### 2c. Not signed in

TODO
