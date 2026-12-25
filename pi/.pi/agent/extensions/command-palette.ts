/**
 * Command palette on ctrl+p: one fuzzy-searched list of actions, recent chats, models and skills in an overlay.
 * Picking an action runs it, a chat opens and a model is switched to; a skill puts `/skill:name ` in the prompt.
 */

import type { ExtensionAPI, ExtensionContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	type Focusable,
	fuzzyFilter,
	Input,
	type TUI,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";

import { formatAge, recentChats } from "./shared/recent-chats.ts";

type Model = NonNullable<ExtensionContext["model"]>;

type Entry =
	| { kind: "action" | "chat"; label: string; detail: string; command: string }
	| { kind: "model"; label: string; detail: string; model: Model }
	| { kind: "skill"; label: string; detail: string };

const MAX_VISIBLE = 12;
const KIND_WIDTH = 8;
const MAX_CHATS = 5;

const ACTIONS: Entry[] = [
	{ kind: "action", label: "New chat", detail: "Start fresh in this folder", command: "/open-chat new" },
	{ kind: "action", label: "Usage limits", detail: "/usage", command: "/usage" },
	{ kind: "action", label: "Check for updates", detail: "/updates", command: "/updates" },
];

export default function commandPalette(pi: ExtensionAPI): void {
	pi.registerShortcut("ctrl+p", {
		description: "Open command palette",
		handler: async (ctx) => {
			if (!ctx.hasUI)
				return;

			const chats = await recentChats(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionFile(), MAX_CHATS)
				.catch(() => []);
			const entries = [
				...ACTIONS,
				...chats.map((chat): Entry => (
					{ kind: "chat", label: chat.name, detail: formatAge(chat.modifiedAt), command: `/open-chat ${chat.path}` }
				)),
				...listEntries(pi, ctx),
			];
			const picked = await ctx.ui.custom<Entry | undefined>(
				(tui, theme, keybindings, done) => new Palette(tui, theme, keybindings, entries, done),
				{ overlay: true, overlayOptions: { anchor: "top-center", width: "60%", minWidth: 50, offsetY: 2 } },
			);

			if (picked?.kind === "model") {
				if (!await pi.setModel(picked.model))
					ctx.ui.notify(`No API key for ${picked.model.provider}/${picked.model.id}`, "error");
			} else if (picked?.kind === "skill") {
				ctx.ui.setEditorText(`/${picked.label} `);
			} else if (picked) {
				pi.sendUserMessage(picked.command, { expandPromptTemplates: true, deliverAs: "followUp" });
			}
		},
	});
}

/**
 * Lists the scoped models (or every available model without scoping), then the skills.
 */
function listEntries(pi: ExtensionAPI, ctx: ExtensionContext): Entry[] {
	const models = ctx.scopedModels.length > 0
		? ctx.scopedModels.map(({ model }) => model)
		: ctx.modelRegistry.getAvailable();
	const current = ctx.model;

	return [
		...models.map((model): Entry => ({
			kind: "model",
			label: model.name || model.id,
			detail: `${model.provider}/${model.id}${model === current || (model.provider === current?.provider && model.id === current.id) ? "  ✓" : ""}`,
			model,
		})),
		...pi.getCommands()
			.filter((command) => command.source === "skill")
			.map((command): Entry => ({ kind: "skill", label: command.name, detail: command.description ?? "" })),
	];
}

class Palette implements Component, Focusable {
	private readonly input: Input;
	private filtered: Entry[];
	private selected = 0;
	private _focused = false;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly keybindings: KeybindingsManager,
		private readonly entries: Entry[],
		private readonly done: (entry: Entry | undefined) => void,
	) {
		this.filtered = entries;
		this.input = new Input({
			prompt: "",
			placeholder: "Search actions, chats, models and skills",
			placeholderStyle: (text) => theme.fg("dim", text),
		});
	}

	get focused(): boolean {
		return this._focused;
	}

	set focused(value: boolean) {
		this._focused = value;
		this.input.focused = value;
	}

	handleInput(data: string): void {
		const { keybindings } = this;
		if (keybindings.matches(data, "tui.select.cancel"))
			return this.done(undefined);

		if (keybindings.matches(data, "tui.select.confirm"))
			return this.done(this.filtered[this.selected]);

		if (keybindings.matches(data, "tui.select.up"))
			this.move(-1);
		else if (keybindings.matches(data, "tui.select.down"))
			this.move(1);
		else if (keybindings.matches(data, "tui.select.pageUp"))
			this.move(-MAX_VISIBLE);
		else if (keybindings.matches(data, "tui.select.pageDown"))
			this.move(MAX_VISIBLE);
		else {
			this.input.handleInput(data);
			this.filtered = fuzzyFilter(this.entries, this.input.getValue(), (entry) => `${entry.label} ${entry.detail}`);
			this.selected = 0;
		}

		this.tui.requestRender();
	}

	private move(delta: number): void {
		const last = this.filtered.length - 1;
		this.selected = Math.max(0, Math.min(last, this.selected + delta));
	}

	invalidate(): void {
		this.input.invalidate();
	}

	render(width: number): string[] {
		const { theme } = this;
		const inner = width - 4;
		const border = (text: string) => theme.fg("borderAccent", text);
		const row = (content: string) => {
			const fitted = truncateToWidth(content, inner, "…");
			return `${border("│")} ${fitted}${" ".repeat(Math.max(0, inner - visibleWidth(fitted)))} ${border("│")}`;
		};

		const start = Math.max(0, Math.min(this.selected - Math.floor(MAX_VISIBLE / 2), this.filtered.length - MAX_VISIBLE));
		const visible = this.filtered.slice(start, start + MAX_VISIBLE);
		const items = visible.map((entry, index) => {
			const isSelected = start + index === this.selected;
			const kind = theme.fg("dim", entry.kind.padEnd(KIND_WIDTH));
			const label = isSelected ? theme.fg("accent", theme.bold(entry.label)) : theme.fg("text", entry.label);
			const line = `${isSelected ? theme.fg("accent", "› ") : "  "}${kind}${label}  ${theme.fg("muted", entry.detail)}`;
			return isSelected ? theme.bg("selectedBg", truncateToWidth(line, inner, "…", true)) : line;
		});

		return [
			border(`╭${"─".repeat(width - 2)}╮`),
			row(`${theme.fg("accent", "❯ ")}${this.input.render(inner - 2)[0] ?? ""}`),
			border(`├${"─".repeat(width - 2)}┤`),
			...(items.length > 0 ? items : [theme.fg("muted", "  No matches")]).map(row),
			row(theme.fg("dim", `${this.filtered.length}/${this.entries.length}  ↑↓ move · enter pick · esc close`)),
			border(`╰${"─".repeat(width - 2)}╯`),
		];
	}
}
