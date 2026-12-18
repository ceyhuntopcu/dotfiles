#!/usr/bin/env bash
# Lists installed Homebrew packages that aren't in the Brewfile. Read-only: without --force, cleanup only reports.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
command -v brew >/dev/null || { echo 'Homebrew is not installed.' >&2; exit 1; }
HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_ENV_HINTS=1 brew bundle cleanup --file="$ROOT/Brewfile" 2>&1 |
  # Cache and log files are brew cleanup noise, not drift.
  grep -v -e "^Would remove: " -e "^Would \`brew cleanup\`:" -e "^Run \`brew bundle cleanup --force\`" || true
