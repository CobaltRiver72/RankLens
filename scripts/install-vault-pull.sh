#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Install the daily off-Hostinger vault pull as a macOS launchd job.
#
# The credentials go into the plist under ~/Library/LaunchAgents, which is
# outside the repo and never committed. Re-run this to change them.
#
#   ./scripts/install-vault-pull.sh https://your-host 'your-password'
#
# Then:  launchctl list | grep ranklens     (is it loaded?)
#        tail -f ~/.ranklens/vault-pull.log (what did it do?)
#        ./scripts/install-vault-pull.sh --uninstall
# ---------------------------------------------------------------------------
set -euo pipefail

LABEL="com.ranklens.vault-pull"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG="$HOME/.ranklens/vault-pull.log"

if [ "${1:-}" = "--uninstall" ]; then
  launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  echo "uninstalled $LABEL"
  exit 0
fi

URL="${1:-}"
PASSWORD="${2:-}"
if [ -z "$URL" ]; then
  echo "usage: $0 <https://your-host> [password]"
  echo "       (omit the password to be prompted for it — it then stays out of shell history)"
  echo "       $0 --uninstall"
  exit 1
fi
if [ -z "$PASSWORD" ]; then
  read -r -s -p "RankLens site password: " PASSWORD
  echo
fi
if [ -z "$PASSWORD" ]; then
  echo "no password given"
  exit 1
fi
case "$URL" in
  https://*) ;;
  *) echo "warning: $URL is not https:// — the password would travel unencrypted" >&2 ;;
esac

# Both values go into XML. Unescaped, a password containing & or < made the
# plist invalid — launchd refused it and the "daily backup" never ran once.
xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e "s/'/\&apos;/g"
}
URL_XML="$(xml_escape "$URL")"
PASSWORD_XML="$(xml_escape "$PASSWORD")"
REPO_XML="$(xml_escape "$REPO")"

NODE_BIN="$(command -v node)"
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/.ranklens"

umask 077   # the plist holds the password: never world-readable, not even briefly
cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$REPO_XML/scripts/vault-pull.mjs</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>RANKLENS_URL</key><string>$URL_XML</string>
    <key>RANKLENS_PASSWORD</key><string>$PASSWORD_XML</string>
  </dict>
  <!-- Daily at 19:00. RunAtLoad so an install is proven immediately rather
       than a day later, and so a Mac that was asleep at 19:00 still pulls. -->
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>19</integer><key>Minute</key><integer>0</integer></dict>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST_EOF

chmod 600 "$PLIST"   # it holds the password
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"

echo "installed $LABEL — runs daily at 19:00, and once now"
echo "  log:     $LOG"
echo "  copies:  ~/.ranklens/hosted-backups"
sleep 3
echo "--- first run ---"
tail -n 8 "$LOG" 2>/dev/null || echo "(no output yet — check $LOG in a moment)"
