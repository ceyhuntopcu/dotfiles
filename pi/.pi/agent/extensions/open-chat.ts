/**
 * /open-chat <file>|new: opens a chat. Only commands may switch chats, so the start screen and the command palette
 * run this one.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function openChat(pi: ExtensionAPI): void {
	pi.registerCommand("open-chat", {
		description: "Open a chat file, or a new chat with `new`",
		handler: async (args, ctx) => {
			const target = args.trim();
			if (!target)
				return ctx.ui.notify("Usage: /open-chat <file>|new", "warning");
			// Switching would stop the reply
			if (!ctx.isIdle())
				return ctx.ui.notify("Pi is still working. Wait or press esc first.", "warning");

			if (target === "new")
				await ctx.newSession();
			else
				await ctx.switchSession(target);
		},
	});
}
