-- Fork the agent session running in the focused pane into a new pane, adapted from simonayotte/dotfiles.
local home = os.getenv("HOME")

-- The focused pane's foreground process, if any
local function foreground(ctx)
	if not ctx.block_id then
		return nil
	end
	local p = rex.block.call("com.superlogical.terminal", "process", { block_id = ctx.block_id })
	return p and p.foreground
end

-- The session ID an agent recorded for this pane in ~/.local/state/rex-agents/<block>.<agent>,
-- written by ~/.pi/agent/extensions/rex-agent-session.ts and dotfiles/scripts/rex-codex-session.sh
local function recorded(ctx, agent)
	local f = io.open(home .. "/.local/state/rex-agents/" .. ctx.block_id:gsub("^block:", "") .. "." .. agent)
	if not f then
		return nil
	end
	local id = f:read("*a"):gsub("%s+$", "")
	f:close()
	return id ~= "" and id or nil
end

-- The command that forks each agent's session, keyed by the pane's foreground program
local agents = {
	claude = function(ctx, fg)
		-- Claude Code records each running instance in ~/.claude/sessions/<pid>.json
		local f = io.open(home .. "/.claude/sessions/" .. fg.pid .. ".json")
		if not f then
			return nil
		end
		local s = rex.json.decode(f:read("*a"))
		f:close()
		return s and s.sessionId and ("claude --resume " .. s.sessionId .. " --fork-session")
	end,
	codex = function(ctx)
		local id = recorded(ctx, "codex")
		return id and ("codex fork " .. id)
	end,
	pi = function(ctx)
		local id = recorded(ctx, "pi")
		return id and ("pi --fork " .. id)
	end,
}

-- Shell options that fork the focused pane's agent session, or a plain shell in its folder
local function fork_options(ctx)
	local fg = foreground(ctx)
	local options = { cwd = fg and fg.cwd or home }

	-- Node CLIs like pi run as node, so name them by their script
	local program = fg and (fg.script or fg.argv0 or ""):match("[^/]+$")
	local fork = agents[program]
	local command = fork and fork(ctx, fg)
	if command then
		-- Typed into the user's shell so aliases and mise shims apply
		options.initial_input = command .. "\n"
	end
	return options
end

local function split_right(ctx, options)
	local r, err = rex.session.new_split({
		anchor_id = ctx.block_id,
		direction = "horizontal",
		side = "after",
		focus = true,
		layout = rex.layout.block({ flavor = "com.superlogical.terminal.shell", options = options }),
	})
	if err ~= nil then
		error(err, 0)
	end
	return { block_id = r.block_ids[1] }
end

-- Floating pane bounds: x, y, width, height as fractions of the window
local bottom_right = { 0.6, 0.2, 0.4, 0.8 }

local function float(bounds, options)
	local r, err = rex.session.new_layer({
		bounds = bounds,
		focus = true,
		layout = rex.layout.block({ flavor = "com.superlogical.terminal.shell", options = options }),
	})
	if err ~= nil then
		error(err, 0)
	end
	return { block_id = r.block_ids[1] }
end

rex.action({
	name = "fork_agent_split",
	title = "Fork Agent in Pane",
	keywords = "agent fork claude codex pi split pane",
	run = function(ctx)
		return split_right(ctx, fork_options(ctx))
	end,
})

rex.action({
	name = "fork_agent_float",
	title = "Fork Agent in Floating Pane",
	keywords = "agent fork claude codex pi float floating pane",
	run = function(ctx)
		return float(bottom_right, fork_options(ctx))
	end,
})

rex.bind("shift+cmd+f", "fork_agent_float")
