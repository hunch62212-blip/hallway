#!/bin/bash
# Puts the medic on this Mac. Run again after changing it. Remove: launchctl bootout gui/$(id -u)/com.hallway.medic
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$HOME/.hallway-medic"; PLIST="$HOME/Library/LaunchAgents/com.hallway.medic.plist"
mkdir -p "$ROOT/reports"
cp medic.mjs ship "$ROOT/"
# Outside iCloud: background jobs are not allowed to read iCloud Drive.
[ -d "$ROOT/repo/.git" ] || git clone -q --branch dell-hosting https://github.com/hunch62212-blip/hallway.git "$ROOT/repo"
(cd "$ROOT/repo" && git pull -q --ff-only || true; npm ci --no-audit --no-fund >/dev/null)
[ -d ../../.vercel ] && cp -R ../../.vercel "$ROOT/repo/"
cat > "$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.hallway.medic</string>
  <key>ProgramArguments</key><array><string>/opt/homebrew/bin/node</string><string>$ROOT/medic.mjs</string></array>
  <key>EnvironmentVariables</key><dict><key>USER</key><string>$USER</string></dict>
  <key>StartInterval</key><integer>60</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardErrorPath</key><string>$ROOT/medic.log</string>
</dict></plist>
P
launchctl bootout "gui/$(id -u)/com.hallway.medic" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Medic installed. Log: $ROOT/medic.log"
