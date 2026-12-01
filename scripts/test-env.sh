#!/usr/bin/env bash
# One test entry point for developers, agents and evals.
#
#   scripts/test-env.sh [vitest args...]   set up if needed, then run the unit tests
#   scripts/test-env.sh --setup            set up only
#   scripts/test-env.sh --check            check that the tests can load Monitor's config
#
# Evals copy this script onto old commits, so it reads only files every commit
# has: package.json, package-lock.json and src/config.ts.
#
# The tests read their settings from the committed .env and .env.test files,
# through src/config.ts. Many agent sandboxes deny reading .env files. When
# that happens, --check says so instead of letting each test fail on its own.
set -euo pipefail

cd "$(dirname "$0")/.."
STAMP=node_modules/.test-env-stamp

die() {
  echo "test-env.sh: $*" >&2
  exit 1
}

check_node() {
  command -v node > /dev/null \
    || die "needs Node. package.json names the version: $(sed -n 's/.*"node": "\(.*\)".*/\1/p' package.json)"
  local want have
  want="$(node -p 'require("./package.json").engines.node.split(".")[0]')"
  have="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$want" = "$have" ] \
    || die "needs Node $want (package.json engines), but node is $(node --version). Switch with nvm, n or fnm."
}

setup_node_modules() {
  local stamp
  stamp="$(node --version) $(git hash-object package-lock.json)"
  if [ -d node_modules ] && [ "$(cat "$STAMP" 2> /dev/null)" = "$stamp" ]; then
    return
  fi
  echo "test-env.sh: running npm ci" >&2
  npm ci --no-audit --no-fund
  echo "$stamp" > "$STAMP"
}

setup_generated() {
  # The same steps CI runs before the tests. Glean's CLI builds a Python venv in .venv.
  if [ -z "$(ls -A src/telemetry/generated 2> /dev/null)" ]; then
    echo "test-env.sh: generating the Glean metrics code" >&2
    npm run --silent build-glean > /dev/null \
      || die "npm run build-glean failed; it needs python3 with the venv module"
  fi
  npm run --silent build-nimbus > /dev/null
}

setup() {
  check_node
  setup_node_modules
  setup_generated
}

check() {
  check_node
  [ -f "$STAMP" ] || die "node_modules is not set up; run scripts/test-env.sh --setup first"
  # src/config.ts throws on the first setting it cannot find. If it cannot load,
  # every test that imports it fails with the same error.
  local out
  # tsx as a loader, not its CLI: the CLI opens a socket, which some sandboxes block.
  # With NODE_ENV=test, src/config.ts loads the .env files only when VITEST=true,
  # which vitest sets.
  out="$(VITEST=true node --import tsx -e 'import("./src/config.ts").catch((e) => { console.error(e.message); process.exit(1); })' 2>&1)" || {
    echo "$out" >&2
    if ! head -c 0 .env 2> /dev/null; then
      die "cannot read .env; the tests need .env and .env.test, and a sandbox may be blocking them"
    fi
    die "src/config.ts did not load"
  }
  echo "test-env.sh: ready" >&2
}

# vitest sets NODE_ENV=test only when it is unset. A shell that exports
# NODE_ENV=development (FxA's does) makes the config tests fail.
export NODE_ENV=test

case "${1:-}" in
  --setup)
    setup
    ;;
  --check)
    check
    ;;
  *)
    setup
    exec npx --no-install vitest run "$@"
    ;;
esac
