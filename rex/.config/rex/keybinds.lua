-- A key as macOS menus write it: shift+cmd+h is ⇧⌘H
local function glyphs(key)
	local mods = { ctrl = "⌃", alt = "⌥", shift = "⇧", cmd = "⌘" }
	local out = ""
	for part in key:gmatch("[^+]+") do
		out = out .. (mods[part] or part:upper())
	end
	return out
end

rex.action({
	name = "keybinds",
	title = "Keybinds…",
	description = "List the custom actions and their keys, and run the one you pick.",
	keywords = "keybinds keybindings shortcuts keys keymap custom actions",
	run = function(ctx, args)
		local map, err = rex.call("client.keymap", {})
		if map == nil then
			error(err, 0)
		end
		local keys = {}
		for _, b in ipairs(map.bindings or {}) do
			local seq = {}
			for i, k in ipairs(b.keys) do
				seq[i] = glyphs(k)
			end
			keys[b.action] = (keys[b.action] and keys[b.action] .. ", " or "") .. table.concat(seq, " ")
		end
		local items = {}
		for _, a in ipairs(map.actions) do
			if a.kind == "lua" and a.name ~= "keybinds" then
				items[#items + 1] = { id = a.name, title = a.title, subtitle = a.description, detail = keys[a.name] }
			end
		end
		-- Bound actions first, then by title
		table.sort(items, function(a, b)
			if (a.detail == nil) ~= (b.detail == nil) then
				return a.detail ~= nil
			end
			return a.title < b.title
		end)
		local name = rex.ui.pick({ title = "Keybinds", placeholder = "Filter custom actions", items = items })
		if name == nil then
			return
		end
		local result, failed = rex.invoke(name)
		if failed ~= nil then
			error(failed, 0)
		end
		return result
	end,
})

