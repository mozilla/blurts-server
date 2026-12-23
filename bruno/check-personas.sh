#!/usr/bin/env bash
# Check each persona on one env against docs/synthetic-personas.md.
# Usage: bruno/check-personas.sh <dev|stage|prod>
set -uo pipefail
cd "$(dirname "$0")/collections/firefox-api"
case ${1:-} in
  dev | stage | prod) env=$1 ;;
  *) echo "usage: check-personas.sh <dev|stage|prod>" >&2; exit 2 ;;
esac
personas=$(uv run get-token.py --env "$env" --list) || exit 2

failed=()
for persona in $personas; do
  echo "== $persona on $env"
  # Developer mode lets the collection fetch tokens
  npx -y @usebruno/cli@4.4.0 run flows/persona-check --env "$env" \
    --global-env "$persona" --sandbox=developer || failed+=("$persona")
done

if [ ${#failed[@]} -gt 0 ]; then
  echo "Failed: ${failed[*]}" >&2
  exit 1
fi
echo "All personas on $env match the docs."
