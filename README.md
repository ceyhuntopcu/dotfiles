# dotfiles

Personal macOS dotfiles managed with [GNU Stow](https://www.gnu.org/software/stow/).

## Layout

```
zsh/        # ~/.zshrc — starship, fzf, zoxide, mise, atuin, aliases
starship/   # Starship prompt
ghostty/    # Ghostty config
zed/        # Zed editor settings (settings, keymap, themes)
agents/     # Shared agent skills + commands + global AGENTS.md (~/.agents; used by Claude Code)
git/        # ~/.gitconfig (delta pager) + global gitignore
lazygit/    # lazygit config + delta split script
mise/       # mise global tools (node lts)
television/ # television config + cable channels
claude/     # Claude Code (~/.claude: explorer subagent + Twilight themes — settings stay local for secrets)
rex/        # Rex terminal (~/.config/rex: live diff, fork agent, rex-undo, golden ratio, keybinds)
pi/         # Pi coding agent (~/.pi/agent: settings, keybindings, extensions, MCP; rules link to ~/.agents/AGENTS.md)
rectangle/  # Rectangle window manager (exported config, not stowed — import via app)
scripts/    # Helper scripts (Biome format hook used by Claude Code settings)
Brewfile    # Homebrew packages and casks (`brew bundle dump` output)
```

## Setup on a new machine

```bash
brew bundle            # install everything in Brewfile
stow zsh starship ghostty zed agents claude git lazygit mise television pi rex

# Claude Code shares the same global rules — point its file at the stowed one:
ln -sf ~/.agents/AGENTS.md ~/.claude/CLAUDE.md
```

### Pi

```bash
npm install -g @earendil-works/pi-coding-agent
(cd pi/.pi/agent/extensions/subagents && npm ci)   # extension dependencies
pi                                                 # installs the packages in settings.json
```

Inside Pi, run `/login` for openai-codex. Claude models go through Claude Code's own login.
`chrome-real` in `mcp.json` is off by default: turn on remote debugging at
`chrome://inspect/#remote-debugging`, then enable it with `/mcp`.

### Rex

| Key | Action |
| --- | --- |
| `⌥⌘H` | Toggle a live Hunk diff beside the pane |
| `⇧⌘F` | Fork the agent (Claude Code or Pi) in this pane into a floating pane; "Fork Agent in Pane" splits instead |
| `⇧⌘T` | Reopen the last closed pane, tab or session (rex-undo) |
| palette | "Keybinds…" lists custom actions; "Toggle Golden Ratio Panes" grows the focused pane |

rex-undo is cloned at a pinned commit, and adds a Claude Code `SessionStart` hook so
reopened Claude panes resume the same conversation:

```bash
git clone https://github.com/lakshaybhushan/rex-undo-extension.git ~/.local/share/rex-undo-extension
git -C ~/.local/share/rex-undo-extension checkout e74f488ef040ae792f8d437698d55fe09f28ac15
# then add hooks/claude-session-start.sh as a SessionStart hook in ~/.claude/settings.json
```

Rectangle isn't stow-shaped — import `rectangle/RectangleConfig.json` from the app's settings.

## Usage

From the repo root, `stow <name>` symlinks a package into `$HOME`
(e.g. `stow ghostty` → `~/.config/ghostty/*`). Remove with `stow -D <name>`.

After installing/removing brew packages, refresh the Brewfile:

```bash
brew bundle dump --file=Brewfile --force
```

## CLI stack

- **Prompt/shell**: starship, fzf (Ctrl+T files, Alt+C cd), zoxide (`z`), atuin (Ctrl+R history)
- **Runtimes**: mise (reads `.nvmrc` / `mise.toml`), bun
- **Git**: gh, lazygit, git-delta, graphite, worktrunk (`wt`)
- **Modern coreutils**: ripgrep, fd, bat (`cat`), eza (`ls`/`ll`/`lt`)
- **Multiplexer**: zellij
- **Editor**: Zed (`$EDITOR`)
