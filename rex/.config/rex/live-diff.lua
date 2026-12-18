local diff_label = "Live Git diff"

local function close_diff(ctx, block)
  local result, err = rex.call("block.close", {
    session_id = ctx.session_id,
    block_id = block.block_id,
    keep_last = true,
  })
  if not result then error(err, 0) end
  return result
end

rex.action({
  name = "toggle_live_diff",
  title = "Toggle Live Git Diff",
  description = "Open or close a live Hunk diff beside the current pane.",
  keywords = "hunk git diff watch split",
  run = function(ctx)
    if not ctx.block_id then error("Focus a terminal pane first.", 0) end
    local listing, list_err = rex.call("session.list_blocks", { session_id = ctx.session_id })
    if not listing then error(list_err, 0) end

    local window
    for _, block in ipairs(listing.blocks or {}) do
      if block.block_id == ctx.block_id then window = block.window_id; break end
    end
    if not window then error("Focus a terminal pane in a Rex window.", 0) end
    for _, block in ipairs(listing.blocks or {}) do
      if block.window_id == window and block.label == diff_label then
        return close_diff(ctx, block)
      end
    end

    local terminal = rex.block.call("com.superlogical.terminal", "process", { block_id = ctx.block_id })
    local cwd = terminal and terminal.foreground and terminal.foreground.cwd
    if not cwd then error("Could not determine the focused pane’s working directory.", 0) end
    local result, err = rex.session.new_split({
      anchor_id = ctx.block_id,
      direction = "horizontal",
      side = "after",
      focus = true,
      layout = {
        block = {
          flavor = "com.superlogical.terminal.shell",
          label = diff_label,
          options = {
            cwd = cwd,
            command = {
              "/opt/homebrew/bin/hunk", "diff", "--watch", "--exclude-untracked", "--theme", "terminal",
              "--", ".", ":(exclude,glob)**/*.env.keys",
            },
          },
        },
      },
    })
    if not result then error(err, 0) end
    return { block_id = result.block_ids[1] }
  end,
})

rex.bind("alt+cmd+h", "toggle_live_diff")
