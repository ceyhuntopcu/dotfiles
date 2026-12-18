local home = os.getenv("HOME")
local config = home .. "/.config/rex/"
-- Off unless this file exists, so a new machine starts off, as no watcher runs there yet
local enabled_path = config .. "golden_ratio.enabled"
local script = config .. "golden_ratio.lua"
local rex_cli = home .. "/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex"

local function is_enabled()
  local file = io.open(enabled_path, "r")
  if file then file:close() end
  return file ~= nil
end

-- Keep at most one watcher, including one started manually with rex do.
local function start_watcher()
  local check, err = rex.exec({ "/usr/bin/pgrep", "-f", "[r]ex do .*golden_ratio[.]lua --all" })
  if not check then error(err, 0) end
  if not check.ok and check.code ~= 1 then error(check.stderr, 0) end
  if not check.ok then
    local process, start_error = rex.exec.start({ rex_cli, "do", script, "--all" }, {
      detach = true, stdout = false, stderr = false,
    })
    if not process then error(start_error, 0) end
  end
end

-- Nothing restarts the watcher after Rex or the Mac restarts, so start it whenever the config loads.
if is_enabled() then
  local ok, err = pcall(start_watcher)
  if not ok then rex.log("golden ratio: watcher didn't start: " .. tostring(err)) end
end

rex.action({
  name = "toggle_golden_ratio",
  title = "Toggle Golden Ratio Panes",
  keywords = "golden ratio resize pane focus toggle",
  run = function()
    if is_enabled() then
      local removed, remove_error = os.remove(enabled_path)
      if not removed then error(remove_error, 0) end
      return { enabled = false }
    end

    start_watcher()
    local file, open_error = io.open(enabled_path, "w")
    if not file then error(open_error, 0) end
    file:close()
    return { enabled = true }
  end,
})
