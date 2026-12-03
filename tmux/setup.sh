#!/usr/bin/env bash
# Link tmux config to ~/.config/tmux/tmux.conf (tmux reads it after ~/.tmux.conf).

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/common.sh"

MOD=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

say "tmux"
link "$HOME/.config/tmux/tmux.conf" "$MOD/tmux.conf"
