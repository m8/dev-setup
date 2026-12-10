#!/usr/bin/env bash
# Install pinned delta, jj, and jjui releases into ~/.local, and configure
# GitHub-dark side-by-side delta diffs for git, jj, and lazygit without
# touching personal [user] settings or credentials.

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/common.sh"

MOD=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

DELTA_VERSION=0.23.0
DELTA_URL_x86_64="https://github.com/dandavison/delta/releases/download/$DELTA_VERSION/delta-$DELTA_VERSION-x86_64-unknown-linux-musl.tar.gz"
DELTA_SHA_x86_64=1472cad04c27ef25e986a04bdec77f8eb0c2ba3b1a8c9c0a5ac5440e2a10c17a
DELTA_URL_arm64="https://github.com/dandavison/delta/releases/download/$DELTA_VERSION/delta-$DELTA_VERSION-aarch64-unknown-linux-gnu.tar.gz"
DELTA_SHA_arm64=372f3247b8a53201f254a914afebf168e56428d2bb4a2066c6cdf917c6a2ba21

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

url=DELTA_URL_$ARCH; sha=DELTA_SHA_$ARCH
dir=$PREFIX/opt/delta-$DELTA_VERSION
unpack "$dir" "${!url}" "${!sha}"
chmod +x "$dir/delta"
link "$PREFIX/bin/delta" "$dir/delta"

url=JJ_URL_$ARCH; sha=JJ_SHA_$ARCH
dir=$PREFIX/opt/jj-$JJ_VERSION
unpack "$dir" "${!url}" "${!sha}"
chmod +x "$dir/jj"
link "$PREFIX/bin/jj" "$dir/jj"

url=JJUI_URL_$ARCH; sha=JJUI_SHA_$ARCH
dir=$PREFIX/opt/jjui-$JJUI_VERSION
unpack "$dir" "${!url}" "${!sha}"
jjui_bin=$(find "$dir" -maxdepth 2 -type f -name 'jjui*' | head -n 1)
[ -n "$jjui_bin" ] || die "jjui binary not found in $dir"
chmod +x "$jjui_bin"
link "$PREFIX/bin/jjui" "$jjui_bin"

say "vcs: config"
# Include delta.gitconfig from ~/.gitconfig (idempotent; leaves [user] and credentials intact).
if have git; then
  target="$MOD/delta.gitconfig"
  if ! git config --global --get-all include.path 2>/dev/null | grep -Fxq "$target"; then
    git config --global --add include.path "$target"
    echo "added include.path $target to ~/.gitconfig"
  fi
fi

# jj loads ~/.config/jj/conf.d/*.toml alongside ~/.config/jj/config.toml.
link "$HOME/.config/jj/conf.d/delta.toml" "$MOD/jj-delta.toml"
link "$HOME/.config/lazygit/config.yml" "$MOD/lazygit.yml"

say "vcs: checks"
"$PREFIX/bin/delta" --version
"$PREFIX/bin/jj" --version
"$PREFIX/bin/jjui" --version 2>/dev/null || echo "jjui $JJUI_VERSION"
