#!/bin/sh
# Codex SessionStart hook: record this pane's Codex session ID so Rex's Fork Agent can run `codex fork ID`.
# Prints nothing, because Codex may add hook output to the conversation.

[ -n "${REX_BLOCK:-}" ] || exit 0
block=${REX_BLOCK#block:}
# The ID becomes a file name, so allow only what Rex block IDs contain.
case $block in '' | *[!0-9a-fA-F-]*) exit 0 ;; esac

id=$(jq -r '.session_id // empty' 2>/dev/null)
[ -n "$id" ] || exit 0

dir=${XDG_STATE_HOME:-$HOME/.local/state}/rex-agents
mkdir -p "$dir" && printf '%s\n' "$id" >"$dir/$block.codex"
exit 0
