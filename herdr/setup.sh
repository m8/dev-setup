#!/usr/bin/env bash
# Link Herdr mods, generate layouts/essentials.json from Herdr's current main.json,
# and merge custom keybindings into ~/.config/herdr-app/keys.json.
# Skips automatically if Herdr is not installed on this machine.

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/common.sh"

MOD=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
HERDR=$HOME/.config/herdr-app

if [ ! -d "$HERDR" ]; then
  say "herdr: skipped ($HERDR not found)"
  exit 0
fi

say "herdr"
for dst in "$HERDR"/mods/* "$HERDR"/layouts/*; do
  if [ -L "$dst" ] && [ ! -e "$dst" ] && [[ "$(readlink "$dst")" == "$MOD/"* ]]; then
    rm "$dst"
    echo "removed stale $dst"
  fi
done

for m in "$MOD"/mods/*/; do
  [ -d "$m" ] || continue
  name=$(basename "$m")
  link "$HERDR/mods/$name" "$MOD/mods/$name"
done

if have python3; then
  python3 "$MOD/build-layout.py" "$HERDR/layouts/main.json" "$HERDR/layouts/essentials.json"
  python3 "$MOD/install-keys.py" "$MOD/keys.json" "$HERDR/keys.json"
else
  warn "python3 is missing: skipped building essentials layout and merging keybindings"
fi

# Switch to essentials layout if Herdr is currently running.
if [ -S "$HERDR/herdr-app.sock" ] && have herdr-app; then
  herdr-app do layout.switch --name essentials >/dev/null 2>&1 || true
fi

have pdftoppm || warn "pdftoppm (poppler-utils) is missing: essentials PDF preview needs it"
