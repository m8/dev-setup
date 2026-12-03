#!/usr/bin/env bash
# Link Herdr mods and layouts, and merge custom keybindings into ~/.config/herdr-app/keys.json.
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

for l in "$MOD"/layouts/*.json; do
  [ -e "$l" ] || continue
  name=$(basename "$l")
  link "$HERDR/layouts/$name" "$l"
done

if have python3; then
  python3 "$MOD/install-keys.py" "$MOD/keys.json" "$HERDR/keys.json"
else
  warn "python3 is missing: skipped merging Herdr keybindings"
fi

have pdftoppm || warn "pdftoppm (poppler-utils) is missing: essentials PDF preview needs it"
