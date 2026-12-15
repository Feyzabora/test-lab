#!/bin/bash
# Test Lab Launcher: opens the latest published Test Lab.
#
# Each launch asks the npm registry for the newest @civitas-cerebrum/test-lab, installs it next to the copies it
# already has when it is newer, and starts it. Offline, it starts the newest copy it has. When Test Lab is already
# open (from this launcher, the .dmg app or npx), it brings that window back instead of starting a second copy.
# It needs Node.js and npm, which Test Lab needs anyway to run its tests.
#
#   TEST_LAB_LAUNCHER_DIR   where copies are installed (default: ~/Library/Application Support/Test Lab Launcher)
#   --no-open               install or update only; used by CI
set -u
PKG='@civitas-cerebrum/test-lab'
DIR="${TEST_LAB_LAUNCHER_DIR:-$HOME/Library/Application Support/Test Lab Launcher}"
LOG="$HOME/Library/Logs/Test Lab Launcher.log"
OPEN=1; [ "${1:-}" = "--no-open" ] && OPEN=0
mkdir -p "$DIR" "$(dirname "$LOG")"
[ -t 1 ] || exec >>"$LOG" 2>&1
echo "--- $(date '+%F %T') launch"

say() { osascript -e "display notification \"$1\" with title \"Test Lab\"" >/dev/null 2>&1 || true; echo "$1"; }
# the alert closes by itself after a minute, and never shows in --no-open (CI) mode
fail() { echo "error: $1"; [ "$OPEN" = 1 ] && { osascript -e "display alert \"Test Lab\" message \"$1\" giving up after 60" >/dev/null 2>&1 || true; }; exit 1; }

# Apps opened from Finder get a minimal PATH: add the usual Node.js places and the login shell's PATH.
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.local/node/bin:$HOME/.local/bin:$PATH"
LOGIN_PATH=$("${SHELL:-/bin/zsh}" -lic 'printf %s "$PATH"' 2>/dev/null | tail -1) && [ -n "$LOGIN_PATH" ] && export PATH="$PATH:$LOGIN_PATH"

# Already open: bring the window back (macOS reopens a window when the app is activated).
if [ "$OPEN" = 1 ]; then
  # matched on each process's executable (comm), not its command line: a shell or editor command that merely
  # mentions the app's path is not a running Test Lab
  while read -r PID EXE; do
    case "$EXE" in
      */Test\ Lab.app/Contents/MacOS/Test\ Lab|*test-lab/node_modules/electron/dist/*.app/Contents/MacOS/Electron) ;;
      *) continue ;;
    esac
    BUNDLE=$(printf %s "$EXE" | sed -E 's#(\.app)/Contents/MacOS/[^/]*$#\1#')
    echo "already open ($PID): $BUNDLE"; open "$BUNDLE"; exit 0
  done < <(ps -axo pid=,comm=)
fi

command -v npm >/dev/null 2>&1 || fail "Test Lab needs Node.js 20 or newer. Install it from https://nodejs.org, then open Test Lab again."

installed() { ls -1 "$DIR" 2>/dev/null | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -t. -k1,1n -k2,2n -k3,3n | tail -1; }
LATEST=$(npm view "$PKG" version --fetch-timeout=8000 --fetch-retries=0 2>/dev/null | tail -1)
HAVE=$(installed)
if [ -n "$LATEST" ] && [ ! -x "$DIR/$LATEST/node_modules/.bin/test-lab" ]; then
  say "Installing Test Lab ${LATEST}…"
  # install into its own folder, so a failed or partial install never replaces the copy that works
  TMP="$DIR/.installing-$LATEST"; rm -rf "$TMP"; mkdir -p "$TMP"
  # a package.json of its own: npm init would take the folder name (.installing-…), which npm refuses
  if (cd "$TMP" && printf '{ "name": "test-lab-launcher-copy", "private": true }\n' > package.json && npm install "$PKG@$LATEST" --no-audit --no-fund --loglevel=error); then
    rm -rf "$DIR/$LATEST"; mv "$TMP" "$DIR/$LATEST"; HAVE="$LATEST"
    # keep the newest two copies
    ls -1 "$DIR" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -t. -k1,1n -k2,2n -k3,3n | sed '$d' | sed '$d' | while read -r OLD; do rm -rf "${DIR:?}/$OLD"; done
  else
    rm -rf "$TMP"; echo "install of $LATEST failed; using ${HAVE:-nothing}"
  fi
elif [ -z "$LATEST" ]; then
  echo "npm registry not reachable; using ${HAVE:-nothing}"
fi
[ -n "$HAVE" ] && [ -x "$DIR/$HAVE/node_modules/.bin/test-lab" ] || fail "Test Lab could not be installed. Check the internet connection and open Test Lab again. Details: ~/Library/Logs/Test Lab Launcher.log"

echo "version $HAVE"
[ "$OPEN" = 1 ] || exit 0
cd "$DIR/$HAVE" && nohup ./node_modules/.bin/test-lab >/dev/null 2>&1 &
exit 0
