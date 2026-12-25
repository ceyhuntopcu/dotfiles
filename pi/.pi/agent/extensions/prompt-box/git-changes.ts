/**
 * Uncommitted changes of the working folder's repository, for the footer.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export interface GitChanges {
	/** Changed and new files. */
	files: number;
	/** Lines of tracked files; new files count only in `files`. */
	added: number;
	removed: number;
}

const TIMEOUT_MS = 5_000;
const STATUS_KEY = "git-changes";
// Sent by the terminal when its pane gets the focus back
const FOCUS_IN = "\x1b[I";

/**
 * Counts the changes when a chat starts, after every turn, and when the terminal gets the focus back.
 *
 * @returns A function that returns the last count.
 */
export function watchGitChanges(pi: ExtensionAPI): () => GitChanges | undefined {
	let changes: GitChanges | undefined;
	let isCounting = false;
	let isStale = false;
	let isClosed = false;
	let stopListening: (() => void) | undefined;

	const refresh = async (ctx: ExtensionContext): Promise<void> => {
		if (isCounting) {
			isStale = true;
			return;
		}

		isCounting = true;
		const counted = await countChanges(pi, ctx.cwd).catch(() => undefined);
		isCounting = false;
		// The context of a closed chat throws
		if (isClosed)
			return;

		changes = counted;
		// Only redraws the footer
		ctx.ui.setStatus(STATUS_KEY, undefined);
		if (isStale) {
			isStale = false;
			void refresh(ctx);
		}
	};

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui")
			return;

		stopListening = ctx.ui.onTerminalInput((data) => {
			if (data === FOCUS_IN)
				void refresh(ctx);
			return undefined;
		});
		void refresh(ctx);
	});
	pi.on("turn_end", (_event, ctx) => {
		if (ctx.mode === "tui")
			void refresh(ctx);
	});
	pi.on("session_shutdown", () => {
		isClosed = true;
		stopListening?.();
	});

	return () => changes;
}

async function countChanges(pi: ExtensionAPI, cwd: string): Promise<GitChanges | undefined> {
	// Without optional locks, so a commit running in another pane never finds the index locked
	const git = (...args: string[]) => pi.exec("git", ["--no-optional-locks", ...args], { cwd, timeout: TIMEOUT_MS });
	const [status, diff] = await Promise.all([git("status", "--porcelain"), git("diff", "HEAD", "--numstat")]);
	if (status.code !== 0)
		return undefined;

	const changes = { files: status.stdout.split("\n").filter(Boolean).length, added: 0, removed: 0 };
	for (const line of diff.stdout.split("\n")) {
		// Binary files have `-` instead of numbers
		const [added, removed] = line.split("\t");
		changes.added += Number(added) || 0;
		changes.removed += Number(removed) || 0;
	}
	return changes;
}
