#!/usr/bin/env bash
# Install pinned delta, diffnav, jj, and jjui releases into ~/.local, and link
# portable configs from vcs/config/<tool>/ without touching personal [user]
# settings or credentials.
#
# Layout:
#   vcs/config/git/delta.gitconfig  -> included from ~/.gitconfig
#   vcs/config/jj/diffnav.toml      -> ~/.config/jj/conf.d/diffnav.toml
#   vcs/config/jjui/config.toml     -> ~/.config/jjui/config.toml
#   vcs/config/lazygit/config.yml   -> ~/.config/lazygit/config.yml

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/common.sh"

MOD=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

DELTA_VERSION=0.23.0
DELTA_URL_x86_64="https://github.com/dandavison/delta/releases/download/$DELTA_VERSION/delta-$DELTA_VERSION-x86_64-unknown-linux-musl.tar.gz"
DELTA_SHA_x86_64=1472cad04c27ef25e986a04bdec77f8eb0c2ba3b1a8c9c0a5ac5440e2a10c17a
DELTA_URL_arm64="https://github.com/dandavison/delta/releases/download/$DELTA_VERSION/delta-$DELTA_VERSION-aarch64-unknown-linux-gnu.tar.gz"
DELTA_SHA_arm64=372f3247b8a53201f254a914afebf168e56428d2bb4a2066c6cdf917c6a2ba21

DIFFNAV_VERSION=0.14.0
DIFFNAV_URL_x86_64="https://github.com/dlvhdr/diffnav/releases/download/v$DIFFNAV_VERSION/diffnav_Linux_x86_64.tar.gz"
DIFFNAV_SHA_x86_64=3ed8f2a7111e5c8e2ff241b119e857809dff26802a4206558872e7e88206a160
DIFFNAV_URL_arm64="https://github.com/dlvhdr/diffnav/releases/download/v$DIFFNAV_VERSION/diffnav_Linux_arm64.tar.gz"
DIFFNAV_SHA_arm64=e6feb81920791ed11cdd0c57c8d525abb1b1167126951da3a294110f2a75fbf2

JJ_VERSION=0.48.0
JJ_URL_x86_64="https://github.com/jj-vcs/jj/releases/download/v$JJ_VERSION/jj-v$JJ_VERSION-x86_64-unknown-linux-musl.tar.gz"
JJ_SHA_x86_64=8b9f6a597d9c06a6e12cc4462438ce0b19c8bf493344423f8d66a099601ffd2e
JJ_URL_arm64="https://github.com/jj-vcs/jj/releases/download/v$JJ_VERSION/jj-v$JJ_VERSION-aarch64-unknown-linux-musl.tar.gz"
JJ_SHA_arm64=70e76772b37f5ef6bab8f896958b9bff9c9ace880b7219f7ca22a31887603dd9

JJUI_VERSION=0.10.14
JJUI_URL_x86_64="https://github.com/idursun/jjui/releases/download/v$JJUI_VERSION/jjui-$JJUI_VERSION-linux-amd64.zip"
JJUI_SHA_x86_64=9ba18912b31792387ea1b7cd71689d5f2bd69c9dd3010fd83907d4dfa3bf0654
JJUI_URL_arm64="https://github.com/idursun/jjui/releases/download/v$JJUI_VERSION/jjui-$JJUI_VERSION-linux-arm64.zip"
JJUI_SHA_arm64=b565615e2b55fd7c2551ad0108d3356387c907d57696b6f805e29fa1dd8e4475

require_linux

say "vcs: tools ($ARCH)"
mkdir -p "$PREFIX/opt" "$PREFIX/bin"

install_tool() {
  local name=$1 ver=$2 url=$3 sha=$4 pattern=${5:-$1}
  local dir=$PREFIX/opt/$name-$ver bin
  unpack "$dir" "$url" "$sha"
  bin=$(find "$dir" -maxdepth 2 -type f -name "$pattern" | head -n 1)
  [ -n "$bin" ] || die "$name binary not found in $dir"
  chmod +x "$bin"
  link "$PREFIX/bin/$name" "$bin"
}

url=DELTA_URL_$ARCH;   sha=DELTA_SHA_$ARCH;   install_tool delta   "$DELTA_VERSION"   "${!url}" "${!sha}"
url=DIFFNAV_URL_$ARCH; sha=DIFFNAV_SHA_$ARCH; install_tool diffnav "$DIFFNAV_VERSION" "${!url}" "${!sha}"
url=JJ_URL_$ARCH;      sha=JJ_SHA_$ARCH;      install_tool jj      "$JJ_VERSION"      "${!url}" "${!sha}"
url=JJUI_URL_$ARCH;    sha=JJUI_SHA_$ARCH;    install_tool jjui    "$JJUI_VERSION"    "${!url}" "${!sha}" 'jjui*'

say "vcs: config"
# Include config/git/delta.gitconfig from ~/.gitconfig (idempotent; replaces older path if present).
if have git; then
  target="$MOD/config/git/delta.gitconfig"
  old_target="$MOD/delta.gitconfig"
  if git config --global --get-all include.path 2>/dev/null | grep -Fxq "$old_target"; then
    git config --global --unset-all include.path "^$(printf '%s' "$old_target" | sed 's/[.[\*^$()+?{|]/\\&/g')$" || true
  fi
  if ! git config --global --get-all include.path 2>/dev/null | grep -Fxq "$target"; then
    git config --global --add include.path "$target"
    echo "added include.path $target to ~/.gitconfig"
  fi
fi

# Clean up older symlink name if present, then link portable configs.
old_jj_link="$HOME/.config/jj/conf.d/delta.toml"
if [ -L "$old_jj_link" ] && [[ "$(readlink "$old_jj_link")" == "$MOD/"* ]]; then
  rm "$old_jj_link"
fi

link "$HOME/.config/jj/conf.d/diffnav.toml" "$MOD/config/jj/diffnav.toml"
link "$HOME/.config/jjui/config.toml"       "$MOD/config/jjui/config.toml"
link "$HOME/.config/lazygit/config.yml"     "$MOD/config/lazygit/config.yml"

say "vcs: checks"
"$PREFIX/bin/delta"   --version
"$PREFIX/bin/diffnav" --version 2>/dev/null || echo "diffnav $DIFFNAV_VERSION"
"$PREFIX/bin/jj"      --version
"$PREFIX/bin/jjui"    --version 2>/dev/null || echo "jjui $JJUI_VERSION"
