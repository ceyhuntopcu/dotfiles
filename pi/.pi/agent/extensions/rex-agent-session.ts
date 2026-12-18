// Records pi's session ID for the Rex pane it runs in, so Rex's fork agent actions can fork it.
// session_start also fires after /new, /resume and /fork, so the record follows the current session.
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const block = process.env.REX_BLOCK?.replace(/^block:/u, "");
const dir = join(homedir(), ".local/state/rex-agents");

export default function (pi: ExtensionAPI) {
	if (!block) return;

	pi.on("session_start", (_event, ctx) => {
		try {
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, `${block}.pi`), ctx.sessionManager.getSessionId());
		} catch {
			// Never the reason a session failed to start
		}
	});
}
