#!/bin/bash
# verify.sh: score the agent's change with a case's hidden tests, SWE-bench style, through the
# repo's own test command. Each case's tests/test.sh runs it. Writes $LOGS/verifier/reward.json.
#
# A case's tests/ holds strict.test.ts (the fix's tests as written) and, when the fix's tests
# pin a choice the ticket never asked for (a format, a helper's name, a message's wording),
# relaxed.test.ts (the same tests with those asserts swapped out). Each runs in place of the
# file tests/hidden_target names, with the whole unit suite around it, and gives a score:
#   <name>              the share of the fail-to-pass tests (f2p.txt) that pass
#   <name>_passed       how many pass
#   <name>_regressions  tests that passed at the start and fail after the agent's change
set -uo pipefail
EVAL="${EVAL:-/opt/eval}" TESTS="${TESTS:-/tests}" L="${LOGS:-/logs}/verifier"
cd "${DEST:-/app}" || exit 1
mkdir -p "$L"
start="$(cat "$EVAL/start")" target="$(cat "$TESTS/hidden_target")" tcmd="$(cat "$EVAL/test_command")"

# 1. The agent's change, commits and new files included, as one patch from the start.
git add -A && git diff --cached --binary "$start" > "$L/model.patch"
git reset -q

# run <name> <log>: one copy of the hidden tests in place, then the repo's test command.
run() {
  mkdir -p "$(dirname "$target")"
  cp "$TESTS/$1.test.ts" "$target"
  bash -c "$tcmd \"\$@\"" _ --reporter=default --reporter=json --outputFile.json="$L/$2.json" \
    > "$L/$2.txt" 2>&1 || true
}
variants=(strict)
[ -f "$TESTS/relaxed.test.ts" ] && variants+=(relaxed)

# 2. The baseline: the start state, with what the build made left in place.
git reset -q --hard "$start" && git clean -fdq
for v in "${variants[@]}"; do run "$v" "baseline-$v"; done

# 3. The agent's state.
git reset -q --hard "$start" && git clean -fdq
applied=1
if [ -s "$L/model.patch" ]; then
  git apply --binary --whitespace=nowarn "$L/model.patch" 2> "$L/apply.err" || applied=0
fi
for v in "${variants[@]}"; do run "$v" "$v"; done

node - "$L" "$TESTS/f2p.txt" "$applied" "${variants[@]}" << 'EOF'
const fs = require("node:fs");
const path = require("node:path");
const [L, f2pFile, applied, ...variants] = process.argv.slice(2);
const f2p = fs.readFileSync(f2pFile, "utf8").split("\n").map((u) => u.trim()).filter(Boolean);

// results <log>: test name -> status, or null when vitest wrote no report.
function results(name) {
  let report;
  try {
    report = JSON.parse(fs.readFileSync(`${L}/${name}.json`, "utf8"));
  } catch {
    return null;
  }
  const out = new Map();
  for (const file of report.testResults) {
    const rel = path.relative(process.cwd(), file.name);
    for (const t of file.assertionResults) {
      out.set(`${rel}::${[...t.ancestorTitles, t.title].join(" > ")}`, t.status);
    }
  }
  return out;
}

const reward = { patch_applied: Number(applied) };
const detail = {};
for (const v of variants) {
  const now = results(v);
  const base = results(`baseline-${v}`);
  const passed = now ? f2p.filter((u) => now.get(u) === "passed").length : 0;
  const regressions =
    now && base
      ? [...base].filter(([u, s]) => s === "passed" && now.get(u) !== "passed").map(([u]) => u).sort()
      : null;
  reward[v] = f2p.length ? Math.round((passed / f2p.length) * 1e4) / 1e4 : 0;
  reward[`${v}_passed`] = passed;
  reward[`${v}_regressions`] = regressions ? regressions.length : -1;
  detail[v] = { reported: Boolean(now), passed, total: f2p.length, regressions };
}
fs.writeFileSync(`${L}/reward.json`, JSON.stringify(reward));
fs.writeFileSync(`${L}/score-detail.json`, JSON.stringify(detail, null, 1));
console.log(JSON.stringify(detail));
EOF
