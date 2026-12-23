#!/bin/sh
# Test Lab's watchdog for macOS: says "Test Lab is not running while auto-run is on", once, and nothing else. Test Lab
# cannot say that itself. It reads one small file in Test Lab's data folder and no project.
# You install it yourself; Test Lab never does:  sh scripts/watchdog.sh install   (and: uninstall)
PATH="${TEST_LAB_WATCHDOG_PATH:+$TEST_LAB_WATCHDOG_PATH:}/usr/bin:/bin:/usr/sbin:/sbin"; export PATH
LC_ALL=C; export LC_ALL
name=dev.testlab.watchdog
data="$HOME/Library/Application Support/Test Lab"
here="$HOME/Library/Application Support/Test Lab Watchdog" # not in Documents: macOS keeps launch agents out of there
agent="$HOME/Library/LaunchAgents/$name.plist"
told="$here/told"

case "${1:-}" in
check)
  [ -f "$data/alive.txt" ] || exit 0
  { read -r on; read -r pid; read -r started; } < "$data/alive.txt"
  case "$pid" in ''|*[!0-9]*) exit 0;; esac
  [ "$on" = on ] || { rm -f "$told"; exit 0; }
  now=$(ps -o lstart= -p "$pid" 2>/dev/null | tr -d ' ')
  if [ -n "$now" ] && [ "$now" = "$(printf '%s' "$started" | tr -d ' ')" ]; then rm -f "$told"; exit 0; fi
  [ -f "$told" ] && exit 0
  mkdir -p "$here"; : > "$told"
  osascript -e 'display notification "Open Test Lab to go on testing." with title "Test Lab is not running while auto-run is on"'
  ;;
install)
  mkdir -p "$here" "$HOME/Library/LaunchAgents"
  cp "$0" "$here/watchdog.sh"
  cat > "$agent" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$name</string>
<key>ProgramArguments</key><array><string>/bin/sh</string><string>$here/watchdog.sh</string><string>check</string></array>
<key>RunAtLoad</key><true/>
<key>StartInterval</key><integer>300</integer>
</dict></plist>
PLIST
  launchctl bootout "gui/$(id -u)/$name" 2>/dev/null
  launchctl bootstrap "gui/$(id -u)" "$agent" && echo "The watchdog is on. Off again: sh \"$here/watchdog.sh\" uninstall"
  ;;
uninstall)
  launchctl bootout "gui/$(id -u)/$name" 2>/dev/null
  rm -f "$agent"; rm -rf "$here"; echo "The watchdog is off."
  ;;
*) echo "usage: sh watchdog.sh install | uninstall | check" >&2; exit 2;;
esac
