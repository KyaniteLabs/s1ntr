#!/usr/bin/env bash
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
failed=()
skipped=()
run() {
  local name=$1; shift
  local t0=$SECONDS
  if "$@" >".preflight-$$.log" 2>&1; then
    printf 'ok    %-34s %ds\n' "$name" $((SECONDS - t0))
  else
    printf 'FAIL  %-34s %ds\n' "$name" $((SECONDS - t0))
    sed 's/\x1b\[[0-9;]*m//g' ".preflight-$$.log" | tail -n 25 | sed 's/^/      /'
    failed+=("$name")
  fi
  rm -f ".preflight-$$.log"
}
[ -d node_modules ] || { echo "node_modules missing: run pnpm install --frozen-lockfile first" >&2; exit 2; }
pdir=$(mktemp -d "${TMPDIR:-/tmp}/preflight-$$.XXXXXX")
trap 'rm -rf "$pdir"' EXIT
bg_names=()
bg_pids=()
detect_preflight_jobs() {
  local raw=${LIMINAL_PREFLIGHT_JOBS:-}
  if [[ "$raw" =~ ^[1-9][0-9]*$ ]]; then
    echo "$raw"
    return
  fi
  local cpus=4
  cpus=$(getconf _NPROCESSORS_ONLN 2>/dev/null || nproc 2>/dev/null || echo 4)
  [[ "$cpus" =~ ^[1-9][0-9]*$ ]] || cpus=4
  if [ "$cpus" -gt 4 ]; then cpus=4; fi
  echo "$cpus"
}
MAX_BG_JOBS=$(detect_preflight_jobs)
run_bg() {
  local name=$1; shift
  local idx=${#bg_names[@]}
  if [ "$idx" -ge "$MAX_BG_JOBS" ]; then
    wait "${bg_pids[$((idx - MAX_BG_JOBS))]}" 2>/dev/null || true
  fi
  bg_names+=("$name")
  (
    t0=$SECONDS
    if "$@" >"$pdir/$idx.log" 2>&1; then
      echo "0 $((SECONDS - t0))" >"$pdir/$idx.rc"
    else
      echo "1 $((SECONDS - t0))" >"$pdir/$idx.rc"
    fi
  ) &
  bg_pids+=($!)
}
run_bg "orphan source check"        pnpm check:orphans
run_bg "package script targets"     pnpm check:script-targets
run_bg "CLI entrypoint parse"       pnpm check:cli-parse
run_bg "doc links"                  pnpm check:doc-links
run_bg "stage-1 engineering checks" pnpm check:stage1
run_bg "compound loop contract"     pnpm run check:compound-loop
run_bg "mece manifest"              pnpm run check:mece-manifest
run_bg "organ registry"             pnpm check:organs
run_bg "public mirror policy"       python3 test/test_public_mirror_policy.py
run_bg "test quality (strict)"      pnpm test:quality:strict
for idx in "${!bg_pids[@]}"; do
  wait "${bg_pids[$idx]}"
  read -r rc dt <"$pdir/$idx.rc"
  if [ "$rc" -eq 0 ]; then
    printf 'ok    %-34s %ds\n' "${bg_names[$idx]}" "$dt"
  else
    printf 'FAIL  %-34s %ds\n' "${bg_names[$idx]}" "$dt"
    sed 's/\x1b\[[0-9;]*m//g' "$pdir/$idx.log" | tail -n 25 | sed 's/^/      /'
    failed+=("${bg_names[$idx]}")
  fi
done
PY_LEARNING=""
for cand in "${PYTHON:-}" python3 python3.13 python3.12 python3.11 /opt/homebrew/bin/python3.11; do
  [ -n "$cand" ] && command -v "$cand" >/dev/null 2>&1 || continue
  if "$cand" -I -c 'import pytest, numpy, PIL' 2>/dev/null; then
    PY_LEARNING=$(command -v "$cand")
    break
  fi
done
if [ -n "$PY_LEARNING" ]; then
  run "learning pytest"          env REQUIRE_NUMPY=1 "$PY_LEARNING" -I -m pytest -q test/learning
  run "art-batch prompt lint"    "$PY_LEARNING" -I scripts/art-batch/lint_prompts.py scripts/art-batch/prompts-*.json
  run "art-batch runner pytest"  "$PY_LEARNING" -I -m pytest -q test/art-batch/test_run_batch_loop_cap.py test/art-batch/test_run_batch_native_retry.py
else
  skipped+=("learning pytest (needs python3 pytest numpy pillow; CI runs it)")
fi
run "art-batch corpus lock"      python3 -I test/art-batch/test_corpus_idempotent.py
run "contract tests"             env LIMINAL_CI_FAST=1 pnpm exec vitest run --coverage=false --pool=forks --maxWorkers=2 \
  test/integration/production-authority-registry.test.ts test/unit/scripts/mece-manifest.test.ts \
  test/unit/packaging/no-owner-identifiers.test.ts test/scripts/final-qa-ledger.test.ts \
  test/unit/runtime-core/DomainContractFacts.test.ts test/unit/creative-vocabulary/LibraryCards.test.ts
if [ "${PREFLIGHT_FULL:-0}" = "1" ]; then
  run "lint (all of src/)"       pnpm lint
  run "typecheck GUI"            bash -c 'pnpm --filter @sinter/audio-core build && pnpm --dir gui exec tsc --noEmit'
else
  base=""
  for ref in forgejo-private/main forgejo-ssh/main origin/main; do
    base=$(git merge-base HEAD "$ref" 2>/dev/null || true)
    [ -n "$base" ] && break
  done
  changed=()
  if [ -n "$base" ]; then
    while IFS= read -r f; do [ -f "$f" ] && changed+=("$f"); done < <(
      { git diff --name-only "$base" -- 'src/*.ts' 'src/**/*.ts' 'src/*.tsx' 'src/**/*.tsx'; \
        git ls-files --others --exclude-standard -- 'src/*.ts' 'src/**/*.ts'; } | sort -u)
  fi
  if [ "${#changed[@]}" -gt 0 ]; then
    run "lint (${#changed[@]} changed files)" pnpm exec eslint "${changed[@]}"
  else
    echo "ok    lint (no changed src files)"
  fi
fi
echo
for s in "${skipped[@]:-}"; do [ -n "$s" ] && echo "SKIPPED: $s"; done
if [ "${#failed[@]}" -gt 0 ]; then
  echo "PREFLIGHT FAILED: ${failed[*]}"
  exit 1
fi
echo "PREFLIGHT OK (CI still runs the full gate: build, typecheck, full test suite)"
