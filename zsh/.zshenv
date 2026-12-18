# Read by every zsh, including the non-interactive shells agents and scripts run, so keep it to environment only.
typeset -U path

export DOTENV_ENV=development
export PNPM_HOME="$HOME/Library/pnpm"
export BUN_INSTALL="$HOME/.bun"

# mise shims give agent shells the project's Node etc. without `mise activate`.
path=(
  "$HOME/.local/bin"
  "$PNPM_HOME"
  "$BUN_INSTALL/bin"
  "$HOME/.local/share/mise/shims"
  $path
)
export PATH

# macOS hands each process only 256 open files. The dev servers watch thousands of
# folders, so they intermittently die with "EMFILE: too many open files".
ulimit -n 65536

export EDITOR="/Applications/Zed.app/Contents/MacOS/cli --wait"
export VISUAL="$EDITOR"
