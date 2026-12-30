#!/usr/bin/env bash
set -euo pipefail
LABEL="com.sinter.self-improve"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
RUNNER="$REPO/scripts/quality/self-improve-daemon.sh"
LOG="$REPO/.quality/self-improve-daemon.log"
DOMAIN="gui/$(id -u)"
unload() {
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || launchctl unload "$PLIST" 2>/dev/null || true
}
if [[ "${1:-}" == "--uninstall" ]]; then
  unload
  rm -f "$PLIST"
  echo "uninstalled $LABEL"
  exit 0
fi
if crontab -l 2>/dev/null | grep -q 'sinter-self-improve'; then
  crontab -l > "$HOME/.sinter/crontab.bak-$(date +%Y%m%d%H%M%S)" 2>/dev/null || true
  crontab -l 2>/dev/null | grep -v 'sinter-self-improve' | crontab -
  echo "removed legacy sinter-self-improve cron (backed up)"
fi
chmod +x "$RUNNER"
mkdir -p "$REPO/.quality"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${RUNNER}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>Nice</key><integer>10</integer>
  <key>LowPriorityIO</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>WorkingDirectory</key><string>${REPO}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>${HOME}</string>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string>
    <!-- Operator tuning (was a hand-edit silently lost on every reinstall; encoded 2026-07-06). -->
    <key>SINTER_CYCLE_INTERVAL</key><string>1200</string>
    <key>LIMINAL_REPAIR_MODE</key><string>single-round</string>
  </dict>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
</dict>
</plist>
PLIST_EOF
unload
launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"
launchctl enable "$DOMAIN/$LABEL" 2>/dev/null || true
echo "installed + loaded $LABEL"
echo "  runner: $RUNNER"
echo "  log:    $LOG"
launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -iE "state|pid|program =" | head -5 || launchctl list | grep "$LABEL" || true
