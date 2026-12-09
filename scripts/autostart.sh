#!/bin/sh
# Runs the backend (8787) and the frontend (5173) as macOS launchd agents:
# they start at login, come back after a crash and restart when the backend code changes.
#
#   scripts/autostart.sh install    register and start both
#   scripts/autostart.sh uninstall  stop and remove both
#   scripts/autostart.sh restart    restart both
#   scripts/autostart.sh status     show whether they run and answer
#   scripts/autostart.sh logs       follow both logs
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
NODE=$(command -v node)
AGENTS="$HOME/Library/LaunchAgents"
LOGS="$HOME/Library/Logs/ai-agents-hse"
DOMAIN="gui/$(id -u)"
SERVICES="backend frontend"

label() { echo "ru.ai-agents-hse.$1"; }
plist() { echo "$AGENTS/$(label "$1").plist"; }

write_plist() {
  cat > "$(plist "$1")" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$(label "$1")</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$ROOT/scripts/supervise.mjs</string>
    <string>$1</string>
  </array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(dirname "$NODE"):/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>HOME</key><string>$HOME</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOGS/$1.supervisor.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$1.supervisor.log</string>
</dict>
</plist>
EOF
}

port_of() { [ "$1" = backend ] && echo 8787 || echo 5173; }
url_of() { [ "$1" = backend ] && echo "http://127.0.0.1:8787/api/health" || echo "http://127.0.0.1:5173/"; }

case "${1:-}" in
  install)
    mkdir -p "$AGENTS" "$LOGS"
    for s in $SERVICES; do
      launchctl bootout "$DOMAIN/$(label "$s")" 2>/dev/null || true
      if lsof -nP -iTCP:"$(port_of "$s")" -sTCP:LISTEN >/dev/null 2>&1; then
        echo "Port $(port_of "$s") is taken by another process; stop it first (lsof -iTCP:$(port_of "$s"))." >&2
        exit 1
      fi
      write_plist "$s"
      launchctl bootstrap "$DOMAIN" "$(plist "$s")"
      echo "started $(label "$s")"
    done
    echo "Logs: $LOGS"
    ;;
  uninstall)
    for s in $SERVICES; do
      launchctl bootout "$DOMAIN/$(label "$s")" 2>/dev/null || true
      rm -f "$(plist "$s")"
      echo "removed $(label "$s")"
    done
    ;;
  restart)
    for s in $SERVICES; do launchctl kickstart -k "$DOMAIN/$(label "$s")"; echo "restarted $(label "$s")"; done
    ;;
  status)
    for s in $SERVICES; do
      pid=$(launchctl print "$DOMAIN/$(label "$s")" 2>/dev/null | awk '/^\tpid =/ {print $3}')
      code=$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$(url_of "$s")" || true)
      echo "$s: supervisor pid ${pid:-not running}, $(url_of "$s") -> HTTP ${code:-000}"
    done
    ;;
  logs)
    exec tail -n 40 -F "$LOGS/backend.log" "$LOGS/frontend.log"
    ;;
  *)
    echo "Usage: $0 install|uninstall|restart|status|logs" >&2
    exit 2
    ;;
esac
