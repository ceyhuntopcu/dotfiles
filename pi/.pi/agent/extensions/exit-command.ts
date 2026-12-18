import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Without this, /exit reaches the model, and Claude Code quits on it mid-turn.
export default function (pi: ExtensionAPI) {
	pi.registerCommand("exit", {
		description: "Quit Pi",
		handler: async (_args, ctx) => ctx.shutdown(),
	});
}
