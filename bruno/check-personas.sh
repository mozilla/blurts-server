#!/usr/bin/env bash
# Check each persona on one env against docs/synthetic-personas.md.
# Usage: bruno/check-personas.sh <dev|stage|prod>
set -uo pipefail
cd "$(dirname "$0")"
env=${1:?usage: check-personas.sh <dev|stage|prod>}
shopt -s nullglob
files=(environments/"$env"-*.yml)
[ ${#files[@]} -gt 0 ] || { echo "No environments for $env." >&2; exit 2; }

failed=()
checked=0
for f in "${files[@]}"; do
  name=$(basename "$f" .yml)
  [ "$name" = "$env-me" ] && continue
  echo "== $name"
  checked=$((checked + 1))
  # Developer mode lets the collection fetch tokens
  npx -y @usebruno/cli@4.4.0 run flows/persona-check --env "$name" --sandbox=developer \
    || failed+=("$name")
done

if [ "$checked" -eq 0 ]; then
  echo "No personas on $env, only $env-me." >&2
  exit 2
fi
if [ ${#failed[@]} -gt 0 ]; then
  echo "Failed: ${failed[*]}" >&2
  exit 1
fi
echo "All personas on $env match the docs."
