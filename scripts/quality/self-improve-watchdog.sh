#!/usr/bin/env bash
set -u
LABEL="com.sinter.self-improve"
REPO="${SINTER_REPO:-$HOME/workspaces/liminal}"
DAEMON_LOG="$REPO/.quality/self-improve-daemon.log"
WATCH_LOG="$REPO/.quality/self-improve-watchdog.log"
STALL_SECS="${STALL_SECS:-3600}"   # 3x the 1200s cadence — no log progress in 1h = stalled
DOMAIN="gui/$(id -u)"
ts() { date -u +%FT%TZ; }
wlog() { printf '[watchdog %s] %s\n' "$(ts)" "$*" >> "$WATCH_LOG"; }
[ -f "$WATCH_LOG" ] && { tail -n 2000 "$WATCH_LOG" > "$WATCH_LOG.tmp" 2>/dev/null && mv "$WATCH_LOG.tmp" "$WATCH_LOG"; } || true
if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
  loaded=1
else
  loaded=0
fi
progress="ok"
if [ -f "$DAEMON_LOG" ]; then
  now=$(date +%s)
  mtime=$(stat -f %m "$DAEMON_LOG" 2>/dev/null || stat -c %Y "$DAEMON_LOG" 2>/dev/null || echo 0)
  age=$(( now - mtime ))
  [ "$age" -gt "$STALL_SECS" ] && progress="stale-${age}s"
else
  progress="no-log"
fi
if [ "$loaded" -eq 1 ] && [ "$progress" = "ok" ]; then
  exit 0
fi
wlog "reload: loaded=$loaded progress=$progress — running install-self-improve-daemon.sh"
if bash "$REPO/scripts/quality/install-self-improve-daemon.sh" >> "$WATCH_LOG" 2>&1; then
  wlog "reload ok"
else
  wlog "reload FAILED rc=$? (will retry next interval)"
fi
exit 0
