#!/usr/bin/env bash
# flakiness.sh — runs a BDD suite N times and aggregates pass/fail/flaky results.
# Usage: cd packages/bdd && RUNS=5 SUITE="pnpm --filter @paprika/bdd test" bash flakiness.sh
#   RUNS  number of runs (default 5)
#   SUITE command to run per iteration (default: the @paprika/bdd test script —
#         works from the package dir; the root-only alias `pnpm test:bdd` does not)
set -uo pipefail
RUNS="${RUNS:-5}"
SUITE="${SUITE:-pnpm --filter @paprika/bdd test}"
cd "$(dirname "$0")"
total=*** pass=0 fail=0 flaky=0; flaky_names=""
for i in $(seq 1 "$RUNS"); do
  echo "=== run $i/$RUNS — $(date -u +%FT%TZ) ==="
  out=$(timeout 900 bash -lc "$SUITE" 2>&1); code=$?
  if [ $code -eq 0 ]; then pass=$((pass+1)); echo "run $i: PASS (exit 0)"
  elif [ $code -eq 124 ]; then fail=$((fail+1)); flaky=$((flaky+1)); flaky_names="$flaky_names run$i:TIMEOUT"; echo "run $i: TIMEOUT (exit 124)"
  else
    failed=$(printf '%s\n' "$out" | grep -oE '[0-9]+ scenarios? \([0-9]+ failed' | grep -oE '[0-9]+ failed' | head -1 | grep -oE '[0-9]+')
    if [ "${failed:-0}" -gt 0 ]; then fail=$((fail+1)); flaky=$((flaky+1)); flaky_names="$flaky_names run$i:$failed-failed"; echo "run $i: FAIL ($failed scenarios failed)"
    else fail=$((fail+1)); echo "run $i: FAIL (exit $code, no scenarios marked as failed — infra error)"; printf '%s\n' "$out" | tail -5 | sed 's/^/    | /'; fi
  fi
done
echo
echo "=== flakiness summary: $RUNS runs — stable=$pass  failed/flaky=$flaky ==="
[ -n "$flaky_names" ] && echo "flaky details:$flaky_names"
[ $((pass+fail)) -eq "$RUNS" ] || { echo "harness error: incomplete run"; exit 2; }