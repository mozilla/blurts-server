# Synthetic personas

Test accounts for teams that build on the Firefox API (`/api/firefox/v1`, see [`openapi.yml`](../openapi.yml)). Each persona returns a known, fake set of breaches, so you can exercise every state your UI renders against the real backend and real Firefox accounts (FxA). Why it works this way: [ADR 0009](adr/0009-synthetic-breaches.md).

The breaches are synthetic. They exist only in the Monitor code, never in HIBP, and only personas get them. They show up in the Firefox API only, not on the Monitor website.

## Personas

There is one persona per [design state](https://css-tricks.com/the-nine-states-of-design/). Each persona's primary email is `monitor-personas+<persona>@mozilla.com`, e.g. `monitor-personas+one@mozilla.com`.

| Design state  | Persona     | What you get                                                                                                                |
| ------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| Nothing       | `nothing`   | Has a Firefox account but never signed up for Monitor. Every call returns `403` `no-monitor-account`.                       |
| None          | `none`      | Signed up, no breaches. `GET` returns `[]`.                                                                                 |
| One           | `one`       | One email with one breach (Alpha).                                                                                          |
| Some          | `some`      | Several emails and breaches, one already resolved. See below.                                                               |
| Too many      | `too-many`  | 50 breaches (Bulk01 to Bulk50), for long lists.                                                                             |
| Done          | `done`      | The same breaches as `some`, all resolved.                                                                                  |
| Incorrect     | `incorrect` | Every call returns `503` `unavailable`, as during an outage, but without `Retry-After`. Use it for your error and retry UI. |
| (not for you) | `canary`    | The inbox for our breach alert monitoring job. Ignore it.                                                                   |

The other design states need no persona:

- Correct: `POST /user/breaches/resolutions` returns `204` on any persona except `nothing` and `incorrect`.
- Loading: use your browser's network throttling.

Each persona's envs, emails, breaches and seeds (`seedResolutions`, the breaches resolved after a [reset](#reset)) are in [`personas.json`](../src/app/functions/server/synthetic/personas.json). The app and Bruno both read that file.

`some` covers the most cases in one login: a breach on the primary email only, on a secondary only, on both, on an unverified email (so not returned), and one already resolved.

## Synthetic breaches

| Breach `id`                          | Domain      | Data classes                   |
| ------------------------------------ | ----------- | ------------------------------ |
| `MonitorSyntheticAlpha`              | example.com | `email-addresses`, `passwords` |
| `MonitorSyntheticBravo`              | example.org | `email-addresses`              |
| `MonitorSyntheticCharlie`            | example.net | `passwords`                    |
| `MonitorSyntheticDelta`              | example.com | `email-addresses`, `passwords` |
| `MonitorSyntheticBulk01` to `Bulk50` | example.org | `email-addresses`              |

Lists come newest first: Charlie, Bravo, Alpha, and Bulk50 down to Bulk01.

The domains are IANA reserved. You can visit them, HIBP never lists them, and you can save a fake login for them in Firefox, e.g. to test `?domain=example.com`.

Firefox looks breach ids up in Remote Settings, which has no records for synthetic breaches, so Firefox may not render them.

## Sign in

- Credentials for each persona's Firefox account are in a shared 1Password vault. Ask the Monitor team for access.
- Dev and stage both use FxA stage, so one account signs in to both. Each env keeps its own Monitor state.
- Prod uses FxA prod, with separate accounts.
- To send requests as a persona from Bruno, see [`bruno/README.md`](../bruno/README.md).

## How To Get An FxA Access Token

Every call needs an FxA access token with the `https://identity.mozilla.com/apps/monitor` scope, the same kind your client sends.

With `uv`, the 1Password CLI and access to the vault ([setup](../bruno/README.md#quick-start), steps 2 and 3), a script can log in for you. You don't need Bruno. From the root of your `blurts-server` checkout:

```sh
export FXA_ACCESS_TOKEN=$(uv run bruno/collections/firefox-api/get-token.py --env stage --persona some --print)
```

If the script fails, Firefox can mint a token for the account it's signed in to:

1. Use a separate Firefox profile, so your own stays signed in. For dev or stage, set `identity.fxaccounts.autoconfig.uri` to `https://accounts.stage.mozaws.net` in `about:config`, then restart.
2. In `about:config`, set `devtools.chrome.enabled` to `true`.
3. Sign in to Firefox, not the Monitor website, as the persona.
4. Open the Browser Console (Cmd+Shift+J or Ctrl+Shift+J) and run:

   ```js
   const { getFxAccountsSingleton } = ChromeUtils.importESModule(
     "resource://gre/modules/FxAccounts.sys.mjs",
   );
   await getFxAccountsSingleton().getOAuthToken({
     scope: "https://identity.mozilla.com/apps/monitor",
   });
   ```

5. Copy the string it returns, then `export FXA_ACCESS_TOKEN='<token>'`.

A `401` means the token expired, or came from the other FxA env: stage tokens only work on dev and stage, prod tokens only on prod. Get a new one for the right env.

## Inbox

All persona addresses deliver to one Google Group, `monitor-personas@mozilla.com`. Members read it at [groups.google.com](https://groups.google.com) with their own login. Ask the Monitor team to add you. The `From:` address tells you which env sent an email.

## Reset

`DELETE /user/breaches/resolutions` returns a persona to its starting state, so you can run a flow again. It clears every resolution, then resolves the persona's seeds: Alpha for `some`, everything for `done`. It returns `204`. For any other account it changes nothing and returns `403` `persona-only`, so it is not a way to unresolve breaches.

```sh
curl -i -X DELETE \
  -H "Authorization: Bearer $FXA_ACCESS_TOKEN" \
  https://monitor-stage.allizom.org/api/firefox/v1/user/breaches/resolutions
```

For `$FXA_ACCESS_TOKEN`, see [How To Get An FxA Access Token](#how-to-get-an-fxa-access-token). Swap the host for the env you test against, from `servers` in `openapi.yml`.

### Example: a flow on `some`

Run these in one shell:

```sh
H="Authorization: Bearer $FXA_ACCESS_TOKEN"
API=https://monitor-stage.allizom.org/api/firefox/v1
```

1. After a reset (step 4), Alpha is resolved, Bravo and Charlie are not:

   ```sh
   curl -s -H "$H" $API/user/breaches | jq
   ```

   ```json
   [
     {
       "id": "MonitorSyntheticCharlie",
       "breachedAccounts": [
         {
           "email": "monitor-personas+some@mozilla.com",
           "resolvedDataClasses": []
         },
         {
           "email": "monitor-personas+some-2@mozilla.com",
           "resolvedDataClasses": []
         }
       ]
     },
     {
       "id": "MonitorSyntheticBravo",
       "breachedAccounts": [
         {
           "email": "monitor-personas+some-2@mozilla.com",
           "resolvedDataClasses": []
         }
       ]
     },
     {
       "id": "MonitorSyntheticAlpha",
       "breachedAccounts": [
         {
           "email": "monitor-personas+some@mozilla.com",
           "resolvedDataClasses": ["passwords", "email-addresses"]
         }
       ]
     }
   ]
   ```

2. Resolve Bravo. This returns `204`:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -X POST -H "$H" -H 'Content-Type: application/json' \
     -d '[{"breachId":"MonitorSyntheticBravo"}]' $API/user/breaches/resolutions
   ```

3. Bravo is now resolved:

   ```sh
   curl -s -H "$H" $API/user/breaches | jq '.[] | select(.id == "MonitorSyntheticBravo")'
   ```

   ```json
   {
     "id": "MonitorSyntheticBravo",
     "breachedAccounts": [
       {
         "email": "monitor-personas+some-2@mozilla.com",
         "resolvedDataClasses": ["email-addresses"]
       }
     ]
   }
   ```

4. Reset back to step 1. This returns `204`:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -X DELETE -H "$H" $API/user/breaches/resolutions
   ```

## No network

To work without Monitor or FxA, run a mock server against `openapi.yml`. It serves the examples in that file, not the personas.

```sh
npx @stoplight/prism-cli mock openapi.yml
```

## For the Monitor team: setup

Once per env:

1. Create the Google Group and check that `+` addresses deliver.
2. Create the FxA accounts for each persona in [`personas.json`](../src/app/functions/server/synthetic/personas.json). In each of its `envs`, sign in to Monitor, except `nothing`. Add its secondary emails and verify them, except those with `verified: false`.
3. In `/admin/feature-flags`, add each persona's primary email to the `FirefoxApi` and `SyntheticBreaches` allow lists. Leave `nothing` and `incorrect` off `FirefoxApi`. The allow lists match case exactly, so add each address exactly as the persona signed up. A persona missing from `SyntheticBreaches` falls back to HIBP and logs `synthetic_breach_flag_off`.
4. Reset each persona once, so `some` and `done` get their seed resolutions.
5. Store the credentials in 1Password.
6. Run `bruno/check-personas.sh <env>` to check the result.

## For the Monitor team: change a persona

[`personas.json`](../src/app/functions/server/synthetic/personas.json) is the source of truth for personas. Don't copy its facts elsewhere, read the file instead:

- The app, cron jobs and tests use `PERSONAS` from [`personas.ts`](../src/app/functions/server/synthetic/personas.ts), which imports it and adds types.
- Bruno's persona check and `get-token.py` read it directly.

It is JSON because Bruno scripts and Python can't import TypeScript. We used to keep separate lists for each, and they drifted. The tradeoff is that TypeScript can't catch typos in JSON values, so `personas.test.ts` checks them.

To add a persona:

1. Add it to `personas.json`.
2. Add its account file in `bruno/environments/`, and its slug to the list in `personas.test.ts`. Tests fail without them.
3. Add it to the [table above](#personas).
4. Follow the [setup steps](#for-the-monitor-team-setup) in each of its `envs`.

To add a breach, edit [`breaches.ts`](../src/app/functions/server/synthetic/breaches.ts), and the [breach table](#synthetic-breaches).

The file says how each env should be set up. To check how it is set up, run `bruno/check-personas.sh <env>`.
