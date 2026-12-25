/**
 * Start screen of a new chat, in place of Pi's header: the logo's three pieces drop into place once, above the
 * last three chats in this folder. It goes away with the first message.
 */

import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, type TUI, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

type Chat = { name: string; modifiedAt: number };
type Piece = { color: string; cells: [row: number, column: number][] };

// In drop order; the colors are those of Pi's own logo.
const PIECES: Piece[] = [
	{ color: "95;143;181", cells: [[1, 0], [2, 0], [2, 1], [3, 0]] },
	{ color: "226;184;102", cells: [[2, 3], [3, 3]] },
	{ color: "217;140;126", cells: [[0, 0], [0, 1], [0, 2], [1, 2]] },
];
const LOGO_CELLS = 4;
// Terminal cells are about twice as tall as wide, so this keeps the blocks square.
const CELL_WIDTH = 4;
const CELL_HEIGHT = 2;
const LOGO_HEIGHT = LOGO_CELLS * CELL_HEIGHT;

const FRAME_MS = 40;
const DROP_FRAMES = 9;
const TOTAL_FRAMES = DROP_FRAMES * PIECES.length;

// Rows below the start screen: Pi's spacers, the prompt box and the footer.
const RESERVED_ROWS = 11;
const LIST_WIDTH = 56;
const MAX_CHATS = 3;
// Subagents' chats are skipped, so a few more files than shown may be read.
const MAX_FILES_READ = 20;

export default function (pi: ExtensionAPI) {
	let screen: StartScreen | undefined;

	pi.on("session_start", (event, ctx) => {
		if (ctx.mode !== "tui") return;
		const isNew = !ctx.sessionManager.getEntries().some((entry) => entry.type === "message");
		ctx.ui.setHeader((tui, theme) => {
			screen = new StartScreen(tui, theme, isNew, isNew && event.reason !== "reload");
			return screen;
		});
		if (!isNew) return;
		const target = screen;
		void recentChats(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionFile())
			.then((chats) => target?.setChats(chats))
			.catch(() => {});
	});

	pi.on("before_agent_start", () => screen?.hide());
}

class StartScreen implements Component {
	private chats: Chat[] = [];
	private frame = TOTAL_FRAMES;
	private timer: NodeJS.Timeout | undefined;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private visible: boolean,
		animate: boolean,
	) {
		if (!animate) return;
		this.frame = 0;
		this.timer = setInterval(() => {
			this.frame++;
			if (this.frame >= TOTAL_FRAMES) this.dispose();
			this.tui.requestRender();
		}, FRAME_MS);
	}

	setChats(chats: Chat[]): void {
		this.chats = chats;
		this.tui.requestRender();
	}

	hide(): void {
		if (!this.visible) return;
		this.visible = false;
		this.dispose();
		this.tui.requestRender();
	}

	dispose(): void {
		clearInterval(this.timer);
	}

	invalidate(): void {}

	render(width: number): string[] {
		if (!this.visible) return [];
		// Room for all the chats is kept while they load, so the logo doesn't jump when they arrive.
		const height = LOGO_HEIGHT + 1 + MAX_CHATS + 2;
		const above = Math.max(0, Math.floor((this.tui.terminal.rows - RESERVED_ROWS - height) / 2));
		return [...this.renderLogo(above, width), ...this.renderChats(width)];
	}

	private renderLogo(above: number, width: number): string[] {
		const rows = Array.from({ length: above + LOGO_HEIGHT }, () => Array<string | undefined>(LOGO_CELLS).fill(undefined));
		PIECES.forEach((piece, index) => {
			const progress = Math.min(1, Math.max(0, (this.frame - index * DROP_FRAMES) / DROP_FRAMES));
			// Squared, so the piece speeds up as it falls.
			const lift = Math.round((above + LOGO_HEIGHT) * (1 - progress ** 2));
			for (const [row, column] of piece.cells) {
				for (let i = 0; i < CELL_HEIGHT; i++) {
					const line = rows[above + row * CELL_HEIGHT + i - lift];
					if (line) line[column] = piece.color;
				}
			}
		});
		return rows.map((row) => {
			const line = row.map((color) => (color ? `\x1b[48;2;${color}m${" ".repeat(CELL_WIDTH)}\x1b[49m` : " ".repeat(CELL_WIDTH))).join("");
			return center(line, width);
		});
	}

	private renderChats(width: number): string[] {
		if (this.chats.length === 0) return [];
		const listWidth = Math.min(LIST_WIDTH, width - 4);
		const lines = this.chats.map((chat) => {
			const age = formatAge(chat.modifiedAt);
			const name = truncateToWidth(chat.name, Math.max(1, listWidth - age.length - 2), "…");
			const gap = " ".repeat(Math.max(1, listWidth - visibleWidth(name) - age.length));
			return center(name + gap + this.theme.fg("dim", age), width);
		});
		return ["", ...lines, "", center(this.theme.fg("accent", "/resume") + this.theme.fg("dim", " to open one"), width)];
	}
}

function center(line: string, width: number): string {
	return truncateToWidth(" ".repeat(Math.max(0, Math.floor((width - visibleWidth(line)) / 2))) + line, width, "");
}

// Not SessionManager.list(): it parses every chat of the folder in full, which gets slow with many long ones.
async function recentChats(dir: string, currentFile: string | undefined): Promise<Chat[]> {
	const paths = (await readdir(dir)).filter((file) => file.endsWith(".jsonl")).map((file) => join(dir, file));
	const files = await Promise.all(paths.map(async (path) => ({ path, modifiedAt: (await stat(path)).mtimeMs })));
	files.sort((a, b) => b.modifiedAt - a.modifiedAt);

	const chats: Chat[] = [];
	for (const { path, modifiedAt } of files.slice(0, MAX_FILES_READ)) {
		if (path === currentFile) continue;
		const name = await chatName(path);
		if (!name || name.startsWith("subagent: ")) continue;
		chats.push({ name, modifiedAt });
		if (chats.length === MAX_CHATS) break;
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

function formatAge(time: number): string {
	const minutes = Math.floor((Date.now() - time) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	return days === 1 ? "yesterday" : `${days} days ago`;
}
