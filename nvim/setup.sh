#!/usr/bin/env bash
# Install pinned Neovim and lazygit releases into ~/.local, link ~/.config/nvim,
# and restore plugins pinned in config/lazy-lock.json.
#
# To update a tool, change its version and SHA-256 hashes below (from its GitHub release page).

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/common.sh"

MOD=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

NVIM_VERSION=v0.12.6
NVIM_SHA_x86_64=474430d53e6264f6d6dd18db42d6dc9df3a1b56ca9e88a325bbf860e1a811d87
NVIM_SHA_arm64=8f1f64a0bdb97247034038c3823c6cbad5bdf9ecd5751b85494b71c3ee04c815

LAZYGIT_VERSION=0.66.3
LAZYGIT_SHA_x86_64=0a23f429a95f0d09db298b3c291536d818de066aa5a85c255806f0490ff6656b
LAZYGIT_SHA_arm64=ac0b48237f3d0283813e7154ec063237e519532feb0470c0881a1793ee78fd42

require_linux
have git || die "git is missing (run ./install --packages)"

say "nvim: tools ($ARCH)"
mkdir -p "$PREFIX/opt" "$PREFIX/bin"

sha=NVIM_SHA_$ARCH
dir=$PREFIX/opt/nvim-$NVIM_VERSION
unpack "$dir" "https://github.com/neovim/neovim/releases/download/$NVIM_VERSION/nvim-linux-$ARCH.tar.gz" "${!sha}"
link "$PREFIX/bin/nvim" "$dir/bin/nvim"

sha=LAZYGIT_SHA_$ARCH
dir=$PREFIX/opt/lazygit-$LAZYGIT_VERSION
unpack "$dir" "https://github.com/jesseduffield/lazygit/releases/download/v$LAZYGIT_VERSION/lazygit_${LAZYGIT_VERSION}_linux_$ARCH.tar.gz" "${!sha}"
link "$PREFIX/bin/lazygit" "$dir/lazygit"

say "nvim: config"
link "$HOME/.config/nvim" "$MOD/config"

# True if every plugin in config/lazy-lock.json is already checked out at its pinned commit.
plugins_match() {
  local lazy_dir=${XDG_DATA_HOME:-$HOME/.local/share}/nvim/lazy name commit
  while read -r name commit; do
    [ "$(git -C "$lazy_dir/$name" rev-parse HEAD 2>/dev/null)" = "$commit" ] || return 1
  done < <(sed -n 's/^ *"\([^"]*\)": {.*"commit": "\([0-9a-f]*\)".*/\1 \2/p' "$MOD/config/lazy-lock.json")
}

say "nvim: plugins"
if plugins_match; then
  echo "plugins match nvim/config/lazy-lock.json"
else
  "$PREFIX/bin/nvim" --headless "+Lazy! restore" +qa >/dev/null 2>&1 ||
    warn "plugin install failed; open nvim and run :Lazy"
fi

say "nvim: checks"
case ":$PATH:" in
  *":$PREFIX/bin:"*) ;;
  *) warn "$PREFIX/bin is not in PATH; add it in your shell profile" ;;
esac
have rg      || warn "ripgrep is missing: Space f text search needs it (./install --packages --core)"
have latexmk || warn "latexmk is missing: compiling LaTeX needs it (./install --packages)"
"$PREFIX/bin/nvim" --version | sed -n '1p'
echo "lazygit $("$PREFIX/bin/lazygit" --version | tr ',' '\n' | sed -n 's/^ *version=//p')"
