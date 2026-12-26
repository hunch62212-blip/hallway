#!/bin/sh
# Runs on the Dell every 5 minutes (crontab). Checks the public site the way a student reaches it, and sends a phone alert
# after two failures in a row, then one message when it is back. ALERT_URL comes from ~/hallway.env.
. "$HOME/hallway.env"
STATE="$HOME/.hallway-monitor"
fails=$(cat "$STATE" 2>/dev/null || echo 0)
HOUR=$(TZ=America/Chicago date +%H)
case "$HOUR" in 08|09) QUIET=1;; *) QUIET=;; esac
say() { curl -s -m 10 -o /dev/null -H "Title: Hallway" -H "Priority: $([ -n "$QUIET" ] && echo min || echo "$2")" -d "$1" "$ALERT_URL"; }
if curl -s -m 15 https://hallwayalpha.vercel.app/api/ready | grep -q '"ok":true'; then
  [ "$fails" -ge 2 ] && say "Hallway is working again." default
  echo 0 > "$STATE"
else
  fails=$((fails + 1)); echo "$fails" > "$STATE"
  # Alert on the second failure, then every hour while it lasts.
  [ $((fails % 12)) -eq 2 ] && say "Hallway is not working. It has failed $fails checks in a row." urgent
fi
# A backup that quietly stops is as bad as none. Checked once a day.
if [ "$(date +%H%M)" = 1500 ] && [ -z "$(find "$HOME/hallway-backups/last-ok" -mmin -1800 2>/dev/null)" ]; then
  say "Hallway has had no good backup for over a day. See ~/hallway-backups/backup.log on the Dell." high
fi
# 8 to 10am Central: no ringing. Alerts arrive silently and Nyx texts them instead.
SEEN="$HOME/.hallway-texted"
last=$(cat "$SEEN" 2>/dev/null); [ -n "$last" ] || last=$(date +%s)
now=$(date +%s)
if [ -n "$QUIET" ]; then
  text=$(curl -s -m 15 "$ALERT_URL/json?poll=1&since=$last" | jq -r 'select(.event=="message" and (.title|startswith("Hallway"))) | "• " + .message' | sort -u | head -8)
  if [ -z "$text" ] || printf '*Hallway, while you sleep*\n%s\n' "$text" | sh "$(dirname "$0")/nyx-text.sh"; then echo "$now" > "$SEEN"; fi
else
  echo "$now" > "$SEEN"
fi
exit 0
