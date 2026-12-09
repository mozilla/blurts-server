# Synthetic personas

Test accounts for teams that build on the Firefox API (`/api/firefox/v1`, see [`openapi.yml`](../openapi.yml)). Each persona returns a known, fake set of breaches, so you can exercise every state your UI renders against the real backend and real Firefox accounts (FxA). Why it works this way: [ADR 0009](adr/0009-synthetic-breaches.md).

The breaches are synthetic. They exist only in the Monitor code, never in HIBP, and only personas get them. They show up in the Firefox API only, not on the Monitor website.

## Personas

There is one persona per [design state](https://css-tricks.com/the-nine-states-of-design/). Each persona's primary email is `monitor-personas+<persona>@mozilla.com`, e.g. `monitor-personas+one@mozilla.com`.

| Design state  | Persona     | What you get                                                                                                                | Envs        |
| ------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Nothing       | `nothing`   | Has a Firefox account but never signed up for Monitor. Every call returns `403` `no-monitor-account`.                       | dev, stage  |
| None          | `none`      | Signed up, no breaches. `GET` returns `[]`.                                                                                 | all         |
| One           | `one`       | One email with one breach (Alpha).                                                                                          | all         |
| Some          | `some`      | Several emails and breaches, one already resolved. See below.                                                               | all         |
| Too many      | `too-many`  | 50 breaches (Bulk01 to Bulk50), for long lists.                                                                             | dev, stage  |
| Done          | `done`      | The same breaches as `some`, all resolved.                                                                                  | dev, stage  |
| Incorrect     | `incorrect` | Every call returns `503` `unavailable`, as during an outage, but without `Retry-After`. Use it for your error and retry UI. | dev, stage  |
| (not for you) | `canary`    | The inbox for our breach alert monitoring job. Ignore it.                                                                   | stage, prod |

The other design states need no persona:

- Correct: `POST /user/breaches/resolutions` returns `204` on any persona except `nothing` and `incorrect`.
- Loading: use your browser's network throttling.

### `some`

`some` has three emails:

- `monitor-personas+some@mozilla.com`, the primary
- `monitor-personas+some-2@mozilla.com`, verified
- `monitor-personas+some-3@mozilla.com`, never verified

| Breach  | Hits which emails | In the response?                      | Resolved after a reset?             |
| ------- | ----------------- | ------------------------------------- | ----------------------------------- |
| Alpha   | primary           | yes                                   | yes, so the list starts partly done |
| Bravo   | `-2`              | yes                                   | no                                  |
| Charlie | primary and `-2`  | yes, listing both emails              | no                                  |
| Delta   | `-3` only         | no, the API ignores unverified emails | n/a                                 |

So one login covers primary only, secondary only, both, unverified, and partly resolved.

### `done` and `too-many`

`done` has two emails:

- `monitor-personas+done@mozilla.com`, the primary
- `monitor-personas+done-2@mozilla.com`, verified

| Breach  | Hits which emails | Resolved after a reset? |
| ------- | ----------------- | ----------------------- |
| Alpha   | primary           | yes                     |
| Bravo   | `-2`              | yes                     |
| Charlie | primary and `-2`  | yes                     |

The same breaches as `some`, without `-3`, and all resolved.

### `too-many`

`too-many` has two emails:

- `monitor-personas+too-many@mozilla.com`, the primary
- `monitor-personas+too-many-2@mozilla.com`, verified

| Breach           | Hits which emails |
| ---------------- | ----------------- |
| Bulk01 to Bulk25 | primary           |
| Bulk26 to Bulk50 | `-2`              |

50 breaches, none resolved. The Bulk breaches differ only in name and date, and exist only to make a long list.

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
- Prod uses FxA prod, with separate accounts for `none`, `one`, `some` and `canary`.

## Inbox

All persona addresses deliver to one Google Group, `monitor-personas@mozilla.com`. Members read it at [groups.google.com](https://groups.google.com) with their own login. Ask the Monitor team to add you. The `From:` address tells you which env sent an email.

## Reset

`DELETE /user/breaches/resolutions` returns a persona to its starting state, so you can run a flow again. It clears every resolution, then resolves the persona's seeds: Alpha for `some`, everything for `done`. It returns `204`. For any other account it changes nothing and returns `403` `persona-only`, so it is not a way to unresolve breaches.

```sh
curl -i -X DELETE \
  -H "Authorization: Bearer $FXA_ACCESS_TOKEN" \
  https://monitor-stage.allizom.org/api/firefox/v1/user/breaches/resolutions
```

`$FXA_ACCESS_TOKEN` is an access token for the persona's Firefox account with the `https://identity.mozilla.com/apps/monitor` scope, the same kind your client sends. Swap the host for the env you test against, from `servers` in `openapi.yml`.

## No network

To work without Monitor or FxA, run a mock server against `openapi.yml`. It serves the examples in that file, not the personas.

```sh
npx @stoplight/prism-cli mock openapi.yml
```

## For the Monitor team: setup

Once per env:

1. Create the Google Group and check that `+` addresses deliver.
2. Create the FxA accounts: 8 on FxA stage, 4 on FxA prod. In each env a persona covers, sign in to Monitor, except `nothing`. Add and verify `-2` emails, but leave `some`'s `-3` unverified.
3. In `/admin/feature-flags`, add each persona's primary email to the `FirefoxApi` and `SyntheticBreaches` allow lists. Leave `nothing` and `incorrect` off `FirefoxApi`. The allow lists match case exactly, so add each address exactly as the persona signed up. A persona missing from `SyntheticBreaches` falls back to HIBP and logs `synthetic_breach_flag_off`.
4. Reset each persona once, so `some` and `done` get their seed resolutions.
5. Store the credentials in 1Password.

To add a persona or breach, edit `src/app/functions/server/synthetic/` in a PR, and update this guide.
