# Bruno collection

Setup and tokens: [README.md](README.md). The contract is [`openapi.yml`](../openapi.yml).

- `bruno/` is a Bruno workspace, and `collections/firefox-api/` is its only collection. Servers are collection environments, accounts are global environments in `bruno/environments/`.
- Run requests from `collections/firefox-api/` with `npx @usebruno/cli@4.4.0 run <path> --env <server> --global-env <account> --sandbox=developer`. Not a global `bru`, which may be too old for `--global-env`. Without `--sandbox=developer`, the collection script can't fetch tokens.
- `opencollection.yml` fetches tokens before each request by running `get-token.py`. It derives the `.env` key from the server's environment name and the `account` variable.
- Never read or print any `.env` here. They hold live tokens.
- Every `folder.yml` needs `request: auth: inherit`. Without it, the Bruno app sends no token, though the CLI does.
- The app and CLI can differ. To see what the app sends, temporarily set `baseUrl` in a server environment to a local server that logs headers, with tokens redacted.
- `src/app/api/firefox/v1/bruno.test.ts` checks this folder against `openapi.yml` and [`personas.json`](../src/app/functions/server/synthetic/personas.json).
- `personas.json` is the only persona list. The app, `get-token.py` and `persona-check` all read it.
