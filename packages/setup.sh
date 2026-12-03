#!/usr/bin/env bash
# Install apt packages on Debian/Ubuntu (requires sudo).
#
# Usage: ./packages/setup.sh [--core]
#   --core  install core CLI tools only (skip TeX Live)

set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/common.sh"

CORE_PACKAGES=(
  git curl tmux ripgrep fd-find poppler-utils
)

LATEX_PACKAGES=(
  latexmk biber
  texlive-latex-extra texlive-fonts-extra texlive-science texlive-bibtex-extra
)

CORE_ONLY=0
for arg in "$@"; do
  case $arg in
    --core) CORE_ONLY=1 ;;
    -h | --help) sed -n '2,5p' "$0"; exit 0 ;;
    *) die "unknown argument: $arg (see ./packages/setup.sh --help)" ;;
  esac
done

have apt-get || die "apt-get not found (packages/setup.sh supports Debian/Ubuntu)"

pkgs=("${CORE_PACKAGES[@]}")
if [ "$CORE_ONLY" = 0 ]; then
  pkgs+=("${LATEX_PACKAGES[@]}")
fi

say "packages: apt (${#pkgs[@]} packages, sudo)"
sudo apt-get update -qq
sudo apt-get install -y -qq "${pkgs[@]}"
