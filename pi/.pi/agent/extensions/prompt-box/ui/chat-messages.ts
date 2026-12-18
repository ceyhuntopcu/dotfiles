/**
 * Pi's chat messages restyled: user messages drawn as prompt boxes, and Pi's thinking level status hidden;
 * see doc/ui.md.
 */

import { SkillInvocationMessageComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, Spacer, stripTerminalSequences } from "@earendil-works/pi-tui";

import type { PromptStyle } from "../config.ts";
import type { BoxColors, ReadBoxColors } from "./colors.ts";
import type { ParentComponent } from "./padded-containers.ts";
import { BAR_WIDTH, INNER_PADDING, renderBoxRow } from "./prompt-box-editor.ts";
import { LEADING_PROMPT_MARKS, PROMPT_MARK } from "./prompt-marks.ts";

// Pi's chat status after a thinking level change; the user message boxes show the level by their color
const THINKING_LEVEL_STATUS = /^Thinking level: \S+$/;
// Fields of Pi's Markdown that draw the padding and the background of a user message
const MARKDOWN_BLOCK_FIELDS = ["paddingX", "paddingY", "defaultTextStyle"] as const;
// Fields of Pi's Box that draw the padding and the background of a skill invocation message
const SKILL_BOX_FIELDS = ["paddingX", "paddingY", "bgFn"] as const;
// Mark of the prompt start, which goes on the first row; the other marks go on the last row
const PROMPT_START_MARK = "\x1b]133;A";

/**
 * Look of the restyled chat messages.
 */
export interface ChatMessageStyle {
	/** Look of the prompt box; in the console style the user messages get only the bar, without background. */
	promptStyle: PromptStyle;
	/** Called on every render, so the user message boxes follow the terminal background like the prompt box. */
	readBoxColors: ReadBoxColors;
	/**
	 * Returns the accent bar color of a user message. Called once per message, when it is styled, with the
	 * session entry id Pi gave it; a message sent in this session has none. The returned color is called on
	 * every render.
	 */
	resolveBarColor: (messageId: string | undefined) => (text: string) => string;
	/** Accent bar color of skill invocation boxes; called on every render. */
	skillBarColor: (text: string) => string;
}

/**
 * Restyles the messages of Pi's `chat` container: the ones it holds now and every one Pi adds later.
 *
 * User messages are drawn as prompt boxes, see {@link boxUserMessage}. Pi's thinking level status is hidden,
 * see {@link hideThinkingLevelStatus}. Only the `chat` instance and the message instances are changed, not
 * their classes.
 *
 * @returns A function that restores `chat` and the messages it still holds, or `undefined` when `chat` is
 *          already restyled.
 */
export function styleChatMessages(chat: ParentComponent, style: ChatMessageStyle): (() => void) | undefined {
	if (Object.hasOwn(chat, "addChild"))
		return undefined;

	const restoreFunctions = new WeakMap<Component, () => void>();
	const styleMessage = (message: Component, previous: Component | undefined) => {
		const restore = message instanceof UserMessageComponent
			? boxUserMessage(message, style)
			: message instanceof SkillInvocationMessageComponent
				? boxSkillMessage(message, style)
				: hideThinkingLevelStatus(message, previous);
		if (restore)
			restoreFunctions.set(message, restore);
	};
	chat.children.forEach((message, index) => styleMessage(message, chat.children[index - 1]));

	const addChild = chat.addChild.bind(chat);
	chat.addChild = (message: Component): void => {
		styleMessage(message, chat.children.at(-1));
		addChild(message);
	};

	return () => {
		Reflect.deleteProperty(chat, "addChild");
		for (const message of chat.children)
			restoreFunctions.get(message)?.();
	};
}

/**
 * Makes the user `message` render as a prompt box: accent bar, and the text lines between a top and a bottom
 * padding row on the box background; see doc/ui.md. In the console style the
 * padding rows are empty and only the text lines get the bar.
 *
 * Pi's Markdown inside the message keeps rendering the text, without its own padding and background. Pi's prompt
 * marks are moved to the start of the first and the last row, see {@link takePromptMarks}. Pi
 * replaces it when the `outputPad` setting changes, so it is looked up on every render. When it is not found,
 * or below the box minimum width, the message renders as Pi draws it.
 *
 * @returns A function that restores Pi's rendering.
 */
function boxUserMessage(message: UserMessageComponent, style: ChatMessageStyle): () => void {
	const render = message.render.bind(message);
	const barColor = style.resolveBarColor(readMessageId(message));
	const margins = { left: 0, right: 0 };
	const boxed = new BoxedLinesCache();
	let unpadded: { markdown: Markdown; restore: () => void } | undefined;
	const restoreMarkdown = () => {
		unpadded?.restore();
		unpadded = undefined;
	};

	message.render = (width: number): readonly string[] => {
		const textWidth = width - margins.left - BAR_WIDTH - 2 * INNER_PADDING;
		const markdown = textWidth < 1 ? undefined : findMarkdown(message);
		if (!markdown) {
			restoreMarkdown();
			return render(width);
		}

		if (unpadded?.markdown !== markdown)
			unpadded = { markdown, restore: unpadMarkdown(markdown) };

		const renderedLines = render(textWidth);
		if (renderedLines.length === 0)
			return renderedLines;

		const colors = style.promptStyle === "console" ? undefined : style.readBoxColors();
		return boxed.get(renderedLines, width, barColor, colors, () => {
			const { textLines, startMarks, endMarks } = takePromptMarks(renderedLines);
			const boxStyle = { margins, barColor, colors };
			const paddingRow = colors ? renderBoxRow("", textWidth, boxStyle) : " ".repeat(width);

			return [
				startMarks + paddingRow,
				...textLines.map((line) => renderBoxRow(line, textWidth, boxStyle)),
				endMarks + paddingRow,
			];
		});
	};

	return () => {
		Reflect.deleteProperty(message, "render");
		restoreMarkdown();
	};
}

/**
 * Makes the skill `message` render as a prompt box with the skill bar color, like {@link boxUserMessage}.
 * Pi draws it as a `Box` with its own padding and background; both are dropped while it renders inside the box.
 *
 * @returns A function that restores Pi's rendering.
 */
function boxSkillMessage(message: SkillInvocationMessageComponent, style: ChatMessageStyle): () => void {
	const render = message.render.bind(message);
	const fields = SKILL_BOX_FIELDS.map((name) => [name, Reflect.get(message, name) as unknown] as const);
	const margins = { left: 0, right: 0 };
	const boxed = new BoxedLinesCache();
	const unpad = () => {
		Reflect.set(message, "paddingX", 0);
		Reflect.set(message, "paddingY", 0);
		Reflect.set(message, "bgFn", undefined);
	};
	unpad();
	message.invalidate();

	message.render = (width: number): readonly string[] => {
		const textWidth = width - margins.left - BAR_WIDTH - 2 * INNER_PADDING;
		if (textWidth < 1)
			return render(width);

		// Pi resets the padding when the outputPad setting changes
		unpad();
		const textLines = render(textWidth);
		if (textLines.length === 0)
			return textLines;

		const colors = style.promptStyle === "console" ? undefined : style.readBoxColors();
		return boxed.get(textLines, width, style.skillBarColor, colors, () => {
			const boxStyle = { margins, barColor: style.skillBarColor, colors };
			const paddingRow = colors ? renderBoxRow("", textWidth, boxStyle) : " ".repeat(width);

			return [paddingRow, ...textLines.map((line) => renderBoxRow(line, textWidth, boxStyle)), paddingRow];
		});
	};

	return () => {
		Reflect.deleteProperty(message, "render");
		for (const [name, value] of fields)
			Reflect.set(message, name, value);

		message.invalidate();
	};
}

/**
 * Boxed rows of one message, kept while Pi returns the same lines and the width and colors are unchanged, so the
 * rows are not rebuilt on every frame. The bar color is compared by its output, which changes with the theme.
 */
class BoxedLinesCache {
	private source: readonly string[] | undefined;
	private key = "";
	private lines: readonly string[] = [];

	get(
		source: readonly string[],
		width: number,
		barColor: (text: string) => string,
		colors: BoxColors | undefined,
		build: () => readonly string[],
	): readonly string[] {
		const key = `${width}\0${barColor("┃")}\0${colors?.background ?? ""}`;
		if (this.source !== source || this.key !== key) {
			this.source = source;
			this.key = key;
			this.lines = build();
		}

		return this.lines;
	}
}

/**
 * Text lines of a user message without Pi's OSC 133 prompt marks, and the marks for the first and last box row.
 */
interface PromptMarks {
	textLines: string[];
	/** The prompt start mark. */
	startMarks: string;
	/** The marks of the prompt end and the command start. */
	endMarks: string;
}

/**
 * Takes Pi's OSC 133 prompt marks off the start of the user message `lines`, so they can go at the start of the
 * box rows; see prompt-marks.ts.
 */
function takePromptMarks(lines: readonly string[]): PromptMarks {
	let startMarks = "";
	let endMarks = "";
	const textLines = lines.map((line) => {
		const marks = LEADING_PROMPT_MARKS.exec(line)?.[0] ?? "";
		for (const mark of marks.match(PROMPT_MARK) ?? []) {
			if (mark.startsWith(PROMPT_START_MARK))
				startMarks += mark;
			else
				endMarks += mark;
		}

		return line.slice(marks.length);
	});

	return { textLines, startMarks, endMarks };
}

/**
 * Returns the session entry id of the user `message`, which Pi's types mark private, or `undefined` for a
 * message sent in this session.
 */
function readMessageId(message: UserMessageComponent): string | undefined {
	const messageId: unknown = Reflect.get(message, "messageId");

	return typeof messageId === "string" ? messageId : undefined;
}

/**
 * Finds Pi's Markdown that renders the text of the user `message`, or returns `undefined` when the message
 * has another shape.
 */
function findMarkdown(message: UserMessageComponent): Markdown | undefined {
	const markdown = message.children[0];
	if (!(markdown instanceof Markdown) || typeof Reflect.get(markdown, "paddingX") !== "number")
		return undefined;

	return markdown;
}

/**
 * Removes the padding and the background of `markdown`, so it renders only the text lines. Pi's types mark
 * these fields private.
 *
 * @returns A function that sets them back.
 */
function unpadMarkdown(markdown: Markdown): () => void {
	const fields = MARKDOWN_BLOCK_FIELDS.map((name) => [name, Reflect.get(markdown, name) as unknown] as const);
	const textStyle = Reflect.get(markdown, "defaultTextStyle") as unknown;

	Reflect.set(markdown, "paddingX", 0);
	Reflect.set(markdown, "paddingY", 0);
	Reflect.set(markdown, "defaultTextStyle", { ...(isObject(textStyle) ? textStyle : {}), bgColor: undefined });
	markdown.invalidate();

	return () => {
		for (const [name, value] of fields)
			Reflect.set(markdown, name, value);

		markdown.invalidate();
	};
}

/**
 * Hides Pi's `Thinking level: <level>` chat status: the `status` text and the `spacer` Pi adds before it.
 *
 * Pi shows later statuses in the same text component, so the text is checked on every render and only the
 * thinking level status is hidden. Pi does not export its status text class, so it is matched by its `build`
 * method; other components are left unchanged.
 *
 * @returns A function that shows the status again, or `undefined` when `status` is not a status text.
 */
function hideThinkingLevelStatus(status: Component, spacer: Component | undefined): (() => void) | undefined {
	if (!isStatusText(status))
		return undefined;

	// Pi rebuilds the text only when it changes, so the check runs once per text instead of on every frame
	let checked: { text: string; hidden: boolean } | undefined;
	const isHidden = () => {
		const text = status.build();
		if (checked?.text !== text)
			checked = { text, hidden: THINKING_LEVEL_STATUS.test(stripTerminalSequences(text).trim()) };
		return checked.hidden;
	};
	const showStatus = hideWhile(status, isHidden);
	const showSpacer = spacer instanceof Spacer ? hideWhile(spacer, isHidden) : undefined;

	return () => {
		showStatus();
		showSpacer?.();
	};
}

/**
 * Pi's status text, which builds its themed text on demand.
 */
interface StatusText extends Component {
	build: () => string;
}

/**
 * Checks if `component` has a `build` method, as Pi's status text has.
 */
function isStatusText(component: Component): component is StatusText {
	return "build" in component && typeof component.build === "function";
}

/**
 * Makes `component` render no lines while `isHidden()` returns `true`.
 *
 * @returns A function that removes the check.
 */
function hideWhile(component: Component, isHidden: () => boolean): () => void {
	const render = component.render.bind(component);
	component.render = (width: number): readonly string[] => (isHidden() ? [] : render(width));

	return () => {
		Reflect.deleteProperty(component, "render");
	};
}

/**
 * Checks if `value` is a non-null object.
 */
function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null;
}
