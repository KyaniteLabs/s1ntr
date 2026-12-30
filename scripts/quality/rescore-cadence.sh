#!/usr/bin/env bash
set -u
REPO="${SINTER_REPO:-$HOME/workspaces/liminal}"
export PATH="/opt/homebrew/bin:/usr/bin:/bin:${PATH:-}"
cd "$REPO" || { echo "[rescore] FATAL: repo not found at $REPO"; exit 1; }
REPORT_DIR="docs/validation/rescore"
LOG=".quality/rescore-cadence.log"
mkdir -p "$REPORT_DIR" .quality
DATE="$(date -u +%Y-%m-%d)"
REPORT="$REPORT_DIR/rescore-$DATE.jsonl"
echo "[rescore $(date -u +%FT%TZ)] start — read-only top-2/domain re-score → $REPORT"
if [ ! -d dist ]; then
  echo "[rescore $(date -u +%FT%TZ)] dist missing — building"
  pnpm build || { echo "[rescore $(date -u +%FT%TZ)] build FAILED — aborting"; exit 1; }
fi
if node scripts/quality/rescore-tops.mjs > "$REPORT" 2>>"$LOG"; then
  count="$(grep -c . "$REPORT" 2>/dev/null || echo 0)"
  echo "[rescore $(date -u +%FT%TZ)] ok — $count records written to $REPORT (read-only; archive untouched)"
else
  rc=$?
  echo "[rescore $(date -u +%FT%TZ)] FAILED (rc=$rc) — see $LOG"
  exit "$rc"
fi
