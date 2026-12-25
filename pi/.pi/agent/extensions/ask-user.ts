/**
 * `ask_user` tool: the model asks one question with a few answers, picked with the arrow keys, a number or a click.
 * The last answer is always free text.
 */

import type { ExtensionAPI, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	Container,
	type Focusable,
	Input,
	Text,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
	truncateToWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";

type Option = { label: string; description?: string };
type Details = { answer?: string };

const OTHER_LABEL = "Something else…";
const BAR = "┃";
// Columns of the bar and the padding on each side of the text
const MARGIN = 6;
const LABEL_INDENT = 5;
// Keys typed for the prompt just before the question took its place must not answer it
const GUARD_MS = 700;

const Parameters = Type.Object({
	question: Type.String({ description: "One short question" }),
	options: Type.Array(
		Type.Object({
			label: Type.String({ description: "The answer, in a few words" }),
			description: Type.Optional(Type.String({ description: "What it means or its trade-off, in one short line" })),
		}),
		{ minItems: 2, maxItems: 6, description: "The answers, your pick first. A free-text answer is added for you." },
	),
});

export default function askUser(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "ask_user",
		label: "Question",
		description: "Ask the user one question with a few answers to pick from, and wait for the answer.",
		promptSnippet: "Ask the user to pick between a few answers",
		promptGuidelines: [
			"Ask the user through ask_user on your own initiative, never as text in your reply. This covers unclear requests, choices between options, and a plan or next step that needs a yes (\"Want me to…?\"). Write any findings first, then call it. Ask one thing at a time, and do not ask what you can check or decide yourself.",
		],
		parameters: Parameters,
		executionMode: "sequential",
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (ctx.mode !== "tui")
				return { content: [{ type: "text", text: "Nobody can answer here. Ask in your reply instead." }], details: {} satisfies Details };

			const answer = await ctx.ui.custom<string | undefined>(
				(tui, theme, keybindings, done) => {
					signal?.addEventListener("abort", () => done(undefined), { once: true });
					return new Question(tui, theme, keybindings, params.question, params.options, done);
				},
				// Makes the terminal alert the user when they are elsewhere
				{ blocked: { kind: "question", message: params.question } },
			);
			const text = answer === undefined
				? "The user closed the question without answering. Do not assume an answer."
				: `The user answered: ${answer}`;
			return { content: [{ type: "text", text }], details: { answer } satisfies Details };
		},
		// The open question shows itself; the chat keeps it with its answer
		renderShell: "self",
		renderCall: () => new Container(),
		renderResult(result, _options, theme, context) {
			const { answer } = (result.details ?? {}) as Details;
			const reply = answer === undefined ? theme.fg("warning", "Not answered") : `${theme.fg("success", "✓")} ${answer}`;
			return new Text(`\n${theme.fg("muted", context.args.question)}\n${reply}`, 1, 0);
		},
	});
}

class Question implements Component, Focusable {
	private readonly input: Input;
	private readonly options: Option[];
	private selected = 0;
	private _focused = false;
	private readonly shownAt = Date.now();
	// Option index of each rendered row, for clicks
	private rowOptions: (number | undefined)[] = [];

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly keybindings: KeybindingsManager,
		private readonly question: string,
		options: Option[],
		private readonly done: (answer: string | undefined) => void,
	) {
		this.options = [...options, { label: OTHER_LABEL }];
		this.input = new Input({
			prompt: "",
			placeholder: "Type your answer",
			placeholderStyle: (text) => theme.fg("dim", text),
		});
	}

	get focused(): boolean {
		return this._focused;
	}

	set focused(value: boolean) {
		this._focused = value;
		this.updateInputFocus();
	}

	private get isTyping(): boolean {
		return this.selected === this.options.length - 1;
	}

	handleInput(data: string): void {
		if (Date.now() - this.shownAt < GUARD_MS)
			return;

		const { keybindings } = this;
		if (keybindings.matches(data, "tui.select.cancel"))
			return this.done(undefined);

		if (keybindings.matches(data, "tui.select.confirm"))
			return this.confirm();

		if (keybindings.matches(data, "tui.select.up"))
			this.select(Math.max(0, this.selected - 1));
		else if (keybindings.matches(data, "tui.select.down"))
			this.select(Math.min(this.options.length - 1, this.selected + 1));
		else if (this.isTyping)
			this.input.handleInput(data);
		else if (/^[1-9]$/.test(data) && Number(data) <= this.options.length)
			return this.pick(Number(data) - 1);

		this.tui.requestRender();
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		const option = event.type === "click" ? this.rowOptions[event.y] : undefined;
		if (option === undefined)
			return undefined;

		this.pick(option);
		return { handled: true };
	}

	private pick(index: number): void {
		this.select(index);
		if (!this.isTyping)
			this.confirm();
	}

	private confirm(): void {
		const answer = this.isTyping ? this.input.getValue().trim() : this.options[this.selected]?.label;
		if (answer)
			this.done(answer);
	}

	private select(index: number): void {
		this.selected = index;
		this.updateInputFocus();
		this.tui.requestRender();
	}

	private updateInputFocus(): void {
		this.input.focused = this._focused && this.isTyping;
	}

	invalidate(): void {
		this.input.invalidate();
	}

	render(width: number): string[] {
		const { theme } = this;
		const inner = Math.max(1, width - MARGIN);
		const lines: string[] = [];
		this.rowOptions = [];
		const add = (line: string, option?: number) => {
			this.rowOptions[lines.length] = option;
			lines.push(truncateToWidth(` ${theme.fg("accent", BAR)}  ${line}`, width, "…"));
		};

		for (const line of wrapTextWithAnsi(theme.bold(this.question), inner))
			add(line);
		add("");
		this.options.forEach((option, index) => {
			const isSelected = index === this.selected;
			const marker = isSelected ? theme.fg("accent", "›") : " ";
			const number = theme.fg(isSelected ? "accent" : "dim", String(index + 1));
			if (isSelected && this.isTyping) {
				add(`${marker} ${number}  ${this.input.render(Math.max(1, inner - LABEL_INDENT))[0] ?? ""}`, index);
				return;
			}
			add(`${marker} ${number}  ${isSelected ? theme.fg("accent", option.label) : option.label}`, index);
			for (const line of option.description ? wrapTextWithAnsi(option.description, Math.max(1, inner - LABEL_INDENT)) : [])
				add(" ".repeat(LABEL_INDENT) + theme.fg("muted", line), index);
		});
		add("");
		add(theme.fg("dim", this.isTyping ? "enter send · ↑ back · esc skip" : "↑↓ or click · enter pick · esc skip"));
		return lines;
	}
}
