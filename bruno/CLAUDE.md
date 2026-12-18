# Bruno collection

Setup and tokens: [README.md](README.md). The contract is [`openapi.yml`](../openapi.yml).

- Run requests from `bruno/` with `npx @usebruno/cli@4.4.0 run <path> --env <server>-<account> --sandbox=developer`. Not a global `bru`, which may predate `extends` (4.2). Without `--sandbox=developer`, the collection script can't fetch tokens.
- `opencollection.yml` fetches tokens before each request by running `get-token.py`. It derives the `.env` key from the environment name, so keep names `<server>-<account>`.
- Never read or print `bruno/.env`. It holds live tokens.
- Every `folder.yml` needs `request: auth: inherit`. Without it, the Bruno app sends no token, though the CLI does.
- The app and CLI can differ. To see what the app sends, add a temporary environment that `extends` the one in use and sets `baseUrl` to a local server that logs headers, with tokens redacted.
- `src/app/api/firefox/v1/bruno.test.ts` checks this folder against `openapi.yml`.
