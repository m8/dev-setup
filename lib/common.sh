#!/usr/bin/env bash
# Shared helpers for dev-setup module scripts.

if [ -n "${_DEV_SETUP_COMMON_LOADED:-}" ]; then
  return 0
fi
_DEV_SETUP_COMMON_LOADED=1

DEV_SETUP=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PREFIX=${PREFIX:-$HOME/.local}
BACKUP=${BACKUP:-$HOME/.dev-setup-backup/$(date +%Y%m%d-%H%M%S)}

_DEV_SETUP_TMP=""
_dev_setup_cleanup() {
  if [ -n "$_DEV_SETUP_TMP" ]; then
    rm -rf "$_DEV_SETUP_TMP"
  fi
}
trap _dev_setup_cleanup EXIT

say()  { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

require_linux() {
  [ "$(uname -s)" = Linux ] || die "only Linux is supported"
  case $(uname -m) in
    x86_64)          ARCH=x86_64 ;;
    aarch64 | arm64) ARCH=arm64 ;;
    *) die "unsupported CPU: $(uname -m)" ;;
  esac
}

# link <target> <source>: make <target> a symlink to <source>, backing up any real file it replaces.
link() {
  local dst=$1 src=$2
  if [ -L "$dst" ]; then
    [ "$(readlink "$dst")" = "$src" ] && return 0
    rm "$dst"
  elif [ -e "$dst" ]; then
    mkdir -p "$BACKUP"
    mv "$dst" "$BACKUP/"
    warn "moved old $dst to $BACKUP/"
  fi
  mkdir -p "$(dirname "$dst")"
  ln -s "$src" "$dst"
  echo "linked $dst -> $src"
}

# unpack <dir> <url> <sha256>: download a .tar.gz or .zip release, verify SHA-256, and unpack into <dir>.
# Skips if <dir> already exists. Unwraps a single top-level directory automatically.
unpack() {
  local dir=$1 url=$2 sha=$3 work file got
  [ -d "$dir" ] && return 0
  have curl || die "curl is missing (run ./install --packages)"
  [ -n "$_DEV_SETUP_TMP" ] || _DEV_SETUP_TMP=$(mktemp -d)
  work=$(mktemp -d "$_DEV_SETUP_TMP/unpack.XXXXXX")
  file=$work/${url##*/}
  echo "downloading $url"
  curl -fsSL --connect-timeout 20 --retry 3 -o "$file" "$url" || die "download failed: $url"
  got=$(sha256sum "$file" | cut -d' ' -f1)
  [ "$got" = "$sha" ] || die "SHA-256 mismatch for $url (got $got)"
  mkdir "$work/x"
  case $file in
    *.zip)
      if have unzip; then
        unzip -q "$file" -d "$work/x"
      elif have python3; then
        python3 -m zipfile -e "$file" "$work/x"
      else
        die "unzip or python3 is required to unpack $file"
      fi
      ;;
    *) tar -xzf "$file" -C "$work/x" ;;
  esac
  local top=("$work/x"/*)
  if [ ${#top[@]} -eq 1 ] && [ -d "${top[0]}" ]; then
    mv "${top[0]}" "$dir"
  else
    mv "$work/x" "$dir"
  fi
  rm -rf "$work"
}
