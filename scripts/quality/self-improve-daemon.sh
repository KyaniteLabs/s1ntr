#!/usr/bin/env bash
set -u
REPO="${SINTER_REPO:-$HOME/workspaces/liminal}"
COUNT="${SINTER_CYCLE_COUNT:-3}"
INTERVAL="${SINTER_CYCLE_INTERVAL:-3600}"   # seconds between cycles (default: 1h)
MAX_ITERATIONS="${SINTER_MAX_ITERATIONS:-0}"  # 0 = unbounded (launchd-supervised mode)
iteration=0
export SINTER_PROGRESS_LEDGER_PATH="${SINTER_PROGRESS_LEDGER_PATH:-$HOME/.sinter/quality/self-improve-ledger.jsonl}"
export PATH="${PATH:-}:/opt/homebrew/bin:/usr/bin:/bin"
cd "$REPO" || { echo "[daemon] FATAL: repo not found at $REPO"; exit 1; }
SCRIPT_PATH="$0"
script_mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1"; }
SCRIPT_MTIME="$(script_mtime "$SCRIPT_PATH")"
echo "[daemon $(date -u +%FT%TZ)] started — repo=$REPO count=$COUNT interval=${INTERVAL}s (GLM)"
while true; do
  iteration=$((iteration + 1))
  current_mtime="$(script_mtime "$SCRIPT_PATH")"
  if [ "$current_mtime" != "$SCRIPT_MTIME" ]; then
    echo "[daemon $(date -u +%FT%TZ)] script changed on disk — re-exec"
    exec "$SCRIPT_PATH" "$@"
  fi
  mkdir -p .quality
  head_sha="$(git rev-parse HEAD 2>/dev/null || true)"
  build_marker=".quality/last-build-sha"
  if [ -n "$head_sha" ]; then
    last_build_sha="$(cat "$build_marker" 2>/dev/null || true)"
    if [ "$head_sha" != "$last_build_sha" ]; then
      echo "[daemon $(date -u +%FT%TZ)] HEAD moved ${last_build_sha:-none}→${head_sha} — rebuilding dist"
      if pnpm build; then
        printf '%s\n' "$head_sha" > "$build_marker"
      else
        rc=$?
        echo "[daemon $(date -u +%FT%TZ)] build FAILED (rc=$rc) — SKIPPING iteration (dist is stale for HEAD ${head_sha}); will retry build"
        if [ "$MAX_ITERATIONS" -gt 0 ] && [ "$iteration" -ge "$MAX_ITERATIONS" ]; then
          echo "[daemon $(date -u +%FT%TZ)] reached SINTER_MAX_ITERATIONS=$MAX_ITERATIONS — exiting"
          exit 0
        fi
        echo "[daemon $(date -u +%FT%TZ)] sleeping ${INTERVAL}s"
        sleep "$INTERVAL"
        continue
      fi
    fi
  fi
  echo "[daemon $(date -u +%FT%TZ)] garden tend"
  node bin/sinter garden tend || echo "[daemon $(date -u +%FT%TZ)] tend FAILED (rc=$?) — continuing"
  echo "[daemon $(date -u +%FT%TZ)] preferences train"
  node bin/sinter preferences train || echo "[daemon $(date -u +%FT%TZ)] preferences train FAILED (rc=$?) — continuing"
  echo "[daemon $(date -u +%FT%TZ)] chat reflect"
  node bin/sinter chat reflect || echo "[daemon $(date -u +%FT%TZ)] chat reflect FAILED (rc=$?) — continuing"
  echo "[daemon $(date -u +%FT%TZ)] cycle start"
  if node scripts/quality/self-improve-cycle.mjs "$COUNT"; then
    echo "[daemon $(date -u +%FT%TZ)] cycle ok"
  else
    echo "[daemon $(date -u +%FT%TZ)] cycle FAILED (rc=$?) — continuing"
  fi
  if [ "$MAX_ITERATIONS" -gt 0 ] && [ "$iteration" -ge "$MAX_ITERATIONS" ]; then
    echo "[daemon $(date -u +%FT%TZ)] reached SINTER_MAX_ITERATIONS=$MAX_ITERATIONS — exiting"
    exit 0
  fi
  echo "[daemon $(date -u +%FT%TZ)] sleeping ${INTERVAL}s"
  sleep "$INTERVAL"
done
