/**
 * Recent chats of a folder, for the start screen and the command palette.
 */

import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export type Chat = { path: string; name: string; modifiedAt: number };

// Subagents' chats are skipped, so a few more files than asked for may be read.
const MAX_FILES_READ = 20;

// Not SessionManager.list(): it parses every chat of the folder in full, which gets slow with many long ones.
export async function recentChats(dir: string, currentFile: string | undefined, max: number): Promise<Chat[]> {
	const paths = (await readdir(dir)).filter((file) => file.endsWith(".jsonl")).map((file) => join(dir, file));
	const files = await Promise.all(paths.map(async (path) => ({ path, modifiedAt: (await stat(path)).mtimeMs })));
	files.sort((a, b) => b.modifiedAt - a.modifiedAt);

	const chats: Chat[] = [];
	for (const { path, modifiedAt } of files.slice(0, MAX_FILES_READ)) {
		if (path === currentFile) continue;
		const name = await chatName(path);
		if (!name || name.startsWith("subagent: ")) continue;
		chats.push({ path, name, modifiedAt });
		if (chats.length === max) break;
	}
	return chats;
}

// The last name wins. grep keeps files of tens of megabytes out of Pi's memory.
function chatName(path: string): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile("grep", ["^{\"type\":\"session_info\"", path], { env: { ...process.env, LC_ALL: "C" } }, (error, stdout) => {
			const last = stdout.trim().split("\n").pop();
			try {
				resolve(error || !last ? undefined : JSON.parse(last).name?.trim());
			} catch {
				resolve(undefined);
			}
		});
	});
}

export function formatAge(time: number): string {
	const minutes = Math.floor((Date.now() - time) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	return days === 1 ? "yesterday" : `${days} days ago`;
}
