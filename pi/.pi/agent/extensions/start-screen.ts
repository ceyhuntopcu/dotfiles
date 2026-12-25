/**
 * Start screen of a new chat, in place of Pi's header: the logo's three pieces drop into place once, above the
 * last three chats in this folder, which open with 1, 2, 3 or a click. It goes away with the first message.
 */

import { CustomEditor, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";

import { type Chat, formatAge, recentChats } from "./shared/recent-chats.ts";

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

export default function (pi: ExtensionAPI) {
	let screen: StartScreen | undefined;
	let stopListening: (() => void) | undefined;
	const openChat = (chat: Chat) => pi.sendUserMessage(`/open-chat ${chat.path}`, { expandPromptTemplates: true });

	pi.on("session_start", (event, ctx) => {
		if (ctx.mode !== "tui") return;
		const isNew = !ctx.sessionManager.getEntries().some((entry) => entry.type === "message");
		ctx.ui.setHeader((tui, theme) => {
			screen = new StartScreen(tui, theme, isNew, isNew && event.reason !== "reload", openChat);
			return screen;
		});
		if (!isNew) return;
		const target = screen;
		stopListening = ctx.ui.onTerminalInput((data) => {
			const chat = /^[1-9]$/.test(data) && ctx.ui.getEditorText() === "" ? target?.pickableChat(Number(data)) : undefined;
			if (!chat) return undefined;
			openChat(chat);
			return { consume: true };
		});
		void recentChats(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionFile(), MAX_CHATS)
			.then((chats) => target?.setChats(chats))
			.catch(() => {});
	});

	pi.on("before_agent_start", () => screen?.hide());
	pi.on("session_shutdown", () => stopListening?.());
}

class StartScreen implements Component {
	private chats: Chat[] = [];
	private frame = TOTAL_FRAMES;
	private timer: NodeJS.Timeout | undefined;
	private firstChatRow = 0;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private visible: boolean,
		animate: boolean,
		private readonly openChat: (chat: Chat) => void,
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

	/** The chat with this number, while the prompt has the focus: menus and dialogs need the number keys themselves. */
	pickableChat(number: number): Chat | undefined {
		// Pi's TUI has this method, but its public type leaves it out
		const tui: TUI & { getFocusedComponent?(): Component | null } = this.tui;
		return this.visible && tui.getFocusedComponent?.() instanceof CustomEditor ? this.chats[number - 1] : undefined;
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		const chat = event.type === "click" && this.visible ? this.chats[event.y - this.firstChatRow] : undefined;
		if (!chat) return undefined;
		this.openChat(chat);
		return { handled: true };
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
		this.firstChatRow = above + LOGO_HEIGHT + 1;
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
		const lines = this.chats.map((chat, index) => {
			const key = `${this.theme.fg("accent", String(index + 1))}  `;
			const age = formatAge(chat.modifiedAt);
			const name = truncateToWidth(chat.name, Math.max(1, listWidth - age.length - 5), "…");
			const gap = " ".repeat(Math.max(1, listWidth - visibleWidth(name) - age.length - 3));
			return center(key + name + gap + this.theme.fg("dim", age), width);
		});
		return ["", ...lines, "", center(this.theme.fg("dim", "press a number or click · ") + this.theme.fg("accent", "/resume") + this.theme.fg("dim", " for all"), width)];
	}
}

function center(line: string, width: number): string {
	return truncateToWidth(" ".repeat(Math.max(0, Math.floor((width - visibleWidth(line)) / 2))) + line, width, "");
}
