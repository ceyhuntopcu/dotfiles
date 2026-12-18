local home = os.getenv("HOME")

require("live-diff")
require("fork_agent")
require("keybinds")
require("golden_ratio_action")

-- rex-undo: reopen closed panes, tabs and sessions; cloned at a pinned commit (see README)
do
	local dir = home .. "/.local/share/rex-undo-extension/rex-undo"
	local ok, err = pcall(function()
		dofile(dir .. "/undo.lua").setup({
			dir = dir,
			-- The Rex server's PATH doesn't include the rex CLI
			rex = home .. "/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex",
			key = "cmd+shift+t",
			history = 50,
		})
	end)
	if not ok then
		rex.log("rex-undo: not loaded: " .. tostring(err))
	end
end
