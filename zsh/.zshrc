# Agents and pipes get only .zshenv; everything below is for a person at a terminal.
[[ -t 0 && -t 1 && -z $CLAUDECODE ]] || return

export STARSHIP_CONFIG=~/.config/starship/starship.toml
eval "$(starship init zsh)"

# macOS-standard line/word editing
bindkey "^[[1;9D" beginning-of-line       # cmd+left
bindkey "^[[1;9C" end-of-line             # cmd+right
bindkey "^[^?"    backward-kill-word      # option+backspace
bindkey "^[d"     kill-word               # option+delete (fn+option+backspace)
bindkey "^U"      backward-kill-line      # cmd+backspace (kill to line start)

# CLI tool aliases
alias cat='bat --paging=never'
alias ls='eza'
alias ll='eza -la --git'
alias lt='eza --tree --level=2'

### Zinit plugin manager (auto-installs on first run)
if [[ ! -f $HOME/.local/share/zinit/zinit.git/zinit.zsh ]]; then
    print -P "%F{33} %F{220}Installing %F{33}ZDHARMA-CONTINUUM%F{220} Initiative Plugin Manager (%F{33}zdharma-continuum/zinit%F{220})…%f"
    command mkdir -p "$HOME/.local/share/zinit" && command chmod g-rwX "$HOME/.local/share/zinit"
    command git clone https://github.com/zdharma-continuum/zinit "$HOME/.local/share/zinit/zinit.git" && \
        print -P "%F{33} %F{34}Installation successful.%f%b" || \
        print -P "%F{160} The clone has failed.%f%b"
fi

source "$HOME/.local/share/zinit/zinit.git/zinit.zsh"
autoload -Uz _zinit
(( ${+_comps} )) && _comps[zinit]=_zinit

# Plugins (fzf-tab must load after compinit and before autosuggestions;
# syntax-highlighting is sourced last, at the end of this file)
zinit light zsh-users/zsh-completions
autoload -Uz compinit
# Rebuild the completion dump at most once a day; otherwise trust the cache
zmodload zsh/datetime zsh/stat
_zcompdump=${ZDOTDIR:-$HOME}/.zcompdump
if [[ -f $_zcompdump ]] && (( EPOCHSECONDS - $(zstat +mtime $_zcompdump) < 86400 )); then
  compinit -C
else
  compinit
fi
unset _zcompdump
zinit light Aloxaf/fzf-tab
zinit light zsh-users/zsh-autosuggestions

# fzf shell integration (Ctrl+T file picker, Alt+C cd — atuin takes over Ctrl+R below)
source <(fzf --zsh)

# zoxide (smarter cd — use `z <partial>`)
eval "$(zoxide init zsh)"

# mise (runtime version manager — reads .nvmrc / .tool-versions / mise.toml)
eval "$(mise activate zsh)"

alias cc='claude'

# atuin (searchable synced shell history — owns Ctrl+R; must init after fzf)
eval "$(atuin init zsh)"

if command -v wt >/dev/null 2>&1; then eval "$(command wt config shell init zsh)"; fi

# Planned: refresh daily local-dev auth (Vercel env + gcloud)
# Usage: planned-auth  -> refresh creds only
PLANNED_REPO="$HOME/Documents/GitHub/entr-clients-cloudfunctions"

planned-auth() {
  # Vercel: link + pull env (both non-interactive)
  ( cd "$PLANNED_REPO" \
      && vercel link -y -p planned-ui -S planned \
      && vercel env pull ) || return 1

  # gcloud: only re-login if the current token is missing/expired (skips the browser)
  if gcloud auth print-access-token >/dev/null 2>&1; then
    echo "gcloud auth still valid ✓"
  else
    gcloud auth login || return 1
  fi
}

# Codex reads its GitHub MCP token from this env var. Reuse gh CLI's stored token,
# scoped to Codex only so it isn't in every shell's environment.
# Codex: launch with the OpenCode theme matching the current macOS appearance.
# (Codex has no native light/dark auto-switch, so we pick at launch. Exact
#  OpenCode colors live in ~/.codex/themes/OpenCode-{Dark,Light}.tmTheme.)
codex() {
  local theme=OpenCode-Light
  [[ "$(defaults read -g AppleInterfaceStyle 2>/dev/null)" == Dark ]] && theme=OpenCode-Dark
  GITHUB_PERSONAL_ACCESS_TOKEN="$(gh auth token 2>/dev/null)" command codex -c tui.theme="$theme" "$@"
}

alias lg="lazygit"

# Must be sourced last so it can highlight widgets bound by everything above
zinit light zsh-users/zsh-syntax-highlighting
