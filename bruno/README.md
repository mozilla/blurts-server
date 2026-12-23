# Bruno collection for the Firefox API

Requests for Monitor's Firefox API (`/api/firefox/v1`) in [Bruno](https://www.usebruno.com/), an open source API client that stores collections as plain files. Think of this as an alternative to Postman. This README covers Bruno setup and tokens only:

- The API contract (endpoints, fields, error codes) is in [`openapi.yml`](../openapi.yml).
- The test accounts (personas), their breaches and envs are in [`docs/synthetic-personas.md`](../docs/synthetic-personas.md).

The Firefox AI team uses the same setup for their API, see [MLPA Access](https://mozilla-hub.atlassian.net/wiki/spaces/FAAMT/pages/2104721409/MLPA+Access).

## Quick start

Once per machine, from the root of your `blurts-server` checkout:

1. **Install Bruno** 4.4 or later, from [usebruno.com/downloads](https://www.usebruno.com/downloads) or with `brew install --cask bruno`.
2. **Install `uv` and the 1Password CLI:** `brew install uv 1password-cli`. In the 1Password app, turn on **Settings > Developer > Integrate with 1Password CLI**, so `op` signs in through the app.
3. **Get access to two 1Password vaults.** Ask the Monitor team. "Firefox Monitor Personas" holds the persona logins, and "Firefox Monitor" holds the FxA CI WAF token.
4. **Open the workspace.** In Bruno, click the workspace name at the top left, e.g. **My Workspace**, then **Open workspace**, and pick this `bruno/` folder. Then click `Monitor Firefox API` in the sidebar. Don't use **Open collection**, which leaves out the accounts.

   Free Bruno opens one workspace besides **My Workspace**. If you have another one open, close it first. That keeps its files.

5. **Turn on Developer Mode.** Click the shield icon at the top right of the collection and pick **Developer Mode**. This lets the collection fetch tokens for you, see [Tokens](#tokens).

6. **Pick a server and an account.** Click the environment dropdown at the top right. Pick a server in the **Collection** tab, e.g. `stage`, then an account in the **Global** tab, e.g. `some`. See [Servers and accounts](#servers-and-accounts).

7. **Send a request.** Open `breaches/List breaches` and click **Send**. The first request pauses while it logs in, and 1Password may ask you to approve. You should get `200` and the breaches listed for that persona in [`docs/synthetic-personas.md`](../docs/synthetic-personas.md).

8. **Switch accounts.** Pick `one` in the **Global** tab and send again. The server stays `stage`, and the breaches change.

### Your own account

The `me` account uses your own FxA account. For each server you use:

1. **Save your FxA login in 1Password** and put its title or item ID in your `.env`. Create that file with `cp bruno/collections/firefox-api/.env.example bruno/collections/firefox-api/.env`, or edit it if it exists. Stage and prod are separate FxA accounts: local, dev and stage use your FxA stage account (`FXA_ME_OP_ITEM_STAGE`), prod uses your FxA prod account (`FXA_ME_OP_ITEM_PROD`).
2. **Sign in to that server's Monitor website once,** so you have a Monitor account. Without one, every call returns `403 no-monitor-account`.
3. **Get your email onto the server's `FirefoxApi` feature flag**, at `/admin/feature-flags` on that server, e.g. `https://monitor-stage.allizom.org/admin/feature-flags`. Only Monitor admins can open it, so otherwise ask the Monitor team. Without it, every call returns `503 unavailable` with no `Retry-After` header.

| Server  | Monitor website                                      | FxA account |
| ------- | ---------------------------------------------------- | ----------- |
| `local` | `http://localhost:6060`                              | stage       |
| `dev`   | `https://dev.monitor.nonprod.webservices.mozgcp.net` | stage       |
| `stage` | `https://monitor-stage.allizom.org`                  | stage       |
| `prod`  | `https://monitor.mozilla.org`                        | prod        |

### Troubleshooting

| You see                                      | Cause and fix                                                                                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Pick an account in the Global tab`          | Pick one at the top right. If the tab is empty, you opened the collection without its workspace, see step 4 of [Quick start](#quick-start).                        |
| `No ... persona on FxA prod`                 | Prod has fewer personas, see [Servers and accounts](#servers-and-accounts).                                                                                        |
| `No valid FXA_TOKEN_...`                     | The collection is in Safe Mode. Turn on Developer Mode, or run the `get-token.py` command in the message.                                                          |
| `Set FXA_ME_OP_ITEM_STAGE in ...`            | Add your FxA login's 1Password title or ID to `.env`, see [Your own account](#your-own-account).                                                                   |
| `Could not read ... from 1Password vault`    | Check that you can open that vault in 1Password, see step 3 of [Quick start](#quick-start).                                                                        |
| `FxA blocked the login`                      | `get-token.py` couldn't read the FxA CI WAF token. Check your vault access, or use the [fallback](#fallback-copy-a-token-from-firefox).                            |
| `FxA rejected the login ... errno 125`       | FxA wants an unblock code. It goes to the account's inbox, for personas the `monitor-personas@` Google Group. Rerun `get-token.py` with `FXA_UNBLOCK_CODE=<code>`. |
| `401 token-invalid`                          | The token was revoked or came from the wrong FxA env. Delete its line from `.env`, restart Bruno, and send again.                                                  |
| `403 no-monitor-account`                     | Expected for `nothing`. For your account, sign in to that server's Monitor website once.                                                                           |
| `503 unavailable`, no `Retry-After`          | Expected for `incorrect`. Otherwise the account is missing from the `FirefoxApi` flag.                                                                             |
| Plain text `503 unconditional drop overload` | The server is redeploying. Retry in a few minutes.                                                                                                                 |

## Servers and accounts

The dropdown at the top right has two tabs, and every request uses one pick from each:

- **Collection** is the server: `local`, `dev`, `stage` or `prod`.
- **Global** is the account: `me` for your own, or a persona. What each persona returns, and which servers have it, is in [`docs/synthetic-personas.md`](../docs/synthetic-personas.md).

If a persona has no account for that server, e.g. `nothing` on `prod`, the request stops with an error that lists the ones you can use. In Safe Mode, you see that list when you run the suggested command.

## Tokens

Every call needs an FxA access token with the Monitor scope. Before each request, the collection checks `bruno/collections/firefox-api/.env` for a token for the selected server and account, e.g. `FXA_TOKEN_STAGE_SOME`. If it is missing or expires within 5 minutes, it runs `get-token.py`, which logs in to FxA with credentials from 1Password and saves a new token. Tokens last several hours.

This needs Developer Mode, which lets collection scripts run commands on your machine, with your 1Password session. So before sending a request from a branch you don't trust, review its changes under `bruno/`. In Safe Mode, a missing token stops the request with the `get-token.py` command to run yourself:

```sh
uv run bruno/collections/firefox-api/get-token.py --env stage --persona some   # a persona
uv run bruno/collections/firefox-api/get-token.py --env prod --me              # your own account
```

- `local`, `dev` and `stage` use FxA stage and share tokens. `prod` uses FxA prod.

### WAF token

FxA sits behind a web application firewall (WAF) that blocks scripted logins. FxA gives teams a shared secret, the CI WAF token, which lets a script through. PyFxA sends it as the `fxa-ci` header when `CI_WAF_TOKEN` is set ([PyFxA README](https://github.com/mozilla/PyFxA#readme)).

`get-token.py` reads it from the `FxA CI WAF token (FxA stage)` or `(FxA prod)` item in the "Firefox Monitor" vault, or from `CI_WAF_TOKEN`. Without it, FxA blocks the login, and the script points you to the fallback below.

The prod item does not exist yet, so on `prod` use the fallback for now.

### Fallback: copy a token from Firefox

When the script fails, have Firefox mint the token:

1. Follow [How To Get An FxA Access Token](../docs/synthetic-personas.md#how-to-get-an-fxa-access-token) to copy a token.
2. Save it from the clipboard, with the same `--env` and `--persona` or `--me` you would use above:

   ```sh
   pbpaste | uv run bruno/collections/firefox-api/get-token.py --env stage --persona some --paste
   ```

## Requests

- `breaches/` has one request per operation in `openapi.yml`. `domain` is a variable on each server.
- **Warning:** `Resolve breaches` on a real account cannot be undone. Only personas can reset.

## Flows

Flows are folders of requests that run in order and check each response. In Bruno, right click a flow folder, then Run.

### The `some` persona flow

`flows/some-persona/` resets `some`, checks that only Alpha is resolved and that `?domain=example.com` returns only Alpha, resolves Bravo, checks it, then resets again. It is a smoke test that one env works end to end, with real FxA, feature flags and persona seeds. The unit tests mock those out. It does not cover error cases, which stay in the unit tests.

Pick a server and the `some` account. From a terminal, in `bruno/collections/firefox-api/`:

```sh
npx @usebruno/cli@4.4.0 run flows/some-persona --env stage --global-env some --sandbox=developer
```

### The persona check

`flows/persona-check/` sends one read-only `List breaches` and checks the response matches what [`docs/synthetic-personas.md`](../docs/synthetic-personas.md) says for the selected persona, e.g. `nothing` gets `403 no-monitor-account`.

After setting up or changing personas on an env, run this from the repo root to check them all, to catch a missed step such as a persona left off a feature flag:

```sh
bruno/check-personas.sh stage
```
