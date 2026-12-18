/**
 * Main editor drawn as a filled box; the layout is specified in doc/ui.md.
 */

import { CustomEditor, type KeybindingsManager } from "@earendil-works/pi-coding-agent";
import {
	type EditorTheme,
	truncateToWidth,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
	visibleWidth,
} from "@earendil-works/pi-tui";

import type { PromptStyle } from "../config.ts";
import { type BoxColors, type ReadBoxColors, RESET } from "./colors.ts";
import type { ReadRightPadding } from "./scrollbar-padding.ts";
import type { BashMode } from "./status-line.ts";

/**
 * Terminal columns left empty on each side of the box; the chat and the footer use them too.
 * Pi's editor `paddingX` setting adds to them only for the box.
 */
export const LEFT_MARGIN = 1;
export const RIGHT_MARGIN = 0;
export const INNER_PADDING = 2;
export const BAR_WIDTH = 1;
// Pi's select list starts every item with a 2-column prefix (`→ ` or spaces); the list is moved left by it,
// so the item text starts in the same column as the input text
const SELECT_PREFIX_WIDTH = 2;
// Columns between the left margin and the input text
const TEXT_OFFSET = BAR_WIDTH + INNER_PADDING;
// Box rows between the text lines and the autocomplete lines (blank, status, half row), where the base
// editor has only its bottom border
const ROWS_AFTER_TEXT = 3;
const BASE_ROWS_AFTER_TEXT = 1;
// Base editor row of its top border; mouse events on box rows without text are passed on this row
const BASE_BORDER_ROW = 0;
// Scroll indicator arrows, as Pi shows them in its borders
const SCROLL_UP = "↑";
const SCROLL_DOWN = "↓";
// Columns between a scroll indicator and the right edge of the box; it extends into the inner padding
const SCROLL_INDICATOR_GAP = 1;
// In the console style the up indicator ends the top line with ` ─`, so both indicators leave two columns
const CONSOLE_SCROLL_INDICATOR_GAP = 2;

// Accent bars of the box style and of the console style, whose fonts have only the light box drawing glyphs
const BOX_BAR = "┃";
const CONSOLE_BAR = "│";
const CONSOLE_LINE = "─";

// Returned by renderBottomBorder() so render() can find where the text lines end
const BOTTOM_BORDER_MARKER = "\x00prompt-box-bottom-border\x00";

/**
 * Builds the status line on every render from the editor state Pi does not expose elsewhere.
 */
export type RenderStatus = (barColor: (text: string) => string, bashMode: BashMode) => string;

/**
 * Returns the color of Pi's busy indicator when it differs from the accent bar: the routed thinking level
 * color. Returns `undefined` to use the accent bar color.
 */
export type ReadBusyColor = () => ((text: string) => string) | undefined;

// Pi does not export the StatusIndicator type
type StatusIndicator = NonNullable<Parameters<CustomEditor["setWorkingStatusIndicator"]>[0]>;

/**
 * Box geometry of the last render, used to map mouse events to the base editor layout.
 */
interface BoxLayout {
	leftMargin: number;
	textWidth: number;
	textLineCount: number;
}

/**
 * Terminal columns left empty on each side of the box.
 */
interface BoxMargins {
	left: number;
	right: number;
}

/**
 * Shared look of the box rows of one render.
 */
export interface BoxStyle {
	margins: BoxMargins;
	barColor: (text: string) => string;
	/** Box background; without it the rows are drawn in the console style: a thin bar and no background. */
	colors: BoxColors | undefined;
}

/**
 * Main editor drawn as a filled box with a left accent bar and a status line inside.
 *
 * The base editor renders the text lines; this class replaces its borders and
 * wraps every line in the box background. `renderStatus` is called on every
 * render, so the status line always shows the current state. The accent bar
 * uses the `borderColor` Pi sets from the thinking level and bash mode.
 * Pi colors its working and compaction indicators with the `borderColor` it reads back, so reading it
 * returns `readBusyColor()` when set, except in bash mode; the bar keeps the color Pi set.
 * With `embedWorkingStatus`, Pi passes its busy indicators (working, retry,
 * compaction, branch summary) to the editor, which shows them in the status line.
 * `readBoxColors` is called on every render, so the box follows the terminal background.
 * `readRightPadding` is called on every render and adds columns to the right margin.
 * Pi's editor `paddingX` setting adds columns to both margins of the box and moves the autocomplete list
 * with it; the text padding inside the box stays the same.
 * Pi's scroll indicators (`N ↑`, `N ↓`) go right-aligned into the padding rows
 * around the text, in the theme `borderColor` (Pi's `borderMuted`).
 * In the console style (`setPromptStyle`), the box has no background: a thin bar, and lines in the theme
 * `borderColor` in place of the top padding row and the half row.
 */
export class PromptBoxEditor extends CustomEditor {
	private readonly renderStatus: RenderStatus;
	// The base class keeps the theme private; its borderColor stays Pi's `borderMuted` while Pi changes the
	// editor borderColor for the thinking level and bash mode
	private readonly editorTheme: EditorTheme;
	private readonly readBoxColors: ReadBoxColors;
	private readonly readRightPadding: ReadRightPadding;
	private readonly readBusyColor: ReadBusyColor;
	// The borderColor Pi set; the `borderColor` property itself returns the busy indicator color
	private barColor: (text: string) => string;
	private statusIndicator: StatusIndicator | undefined;
	// Pi's editor paddingX setting; the base editor keeps 0, so its text indent inside the box stays the same
	private boxPaddingX = 0;
	private promptStyle: PromptStyle = "box";
	// Text lines hidden above and below the visible ones, set by the base render through the border methods
	private hiddenAbove = 0;
	private hiddenBelow = 0;
	// Undefined when the last render fell back to the base editor layout
	private boxLayout: BoxLayout | undefined;
	// Set while the base editor renders its own layout below the box minimum width, so it keeps Pi's borders
	private renderingFallback = false;

	constructor(
		tui: TUI,
		theme: EditorTheme,
		keybindings: KeybindingsManager,
		renderStatus: RenderStatus,
		readBoxColors: ReadBoxColors,
		readRightPadding: ReadRightPadding = () => 0,
		readBusyColor: ReadBusyColor = () => undefined,
	) {
		super(tui, theme, keybindings, { paddingX: 0, embedWorkingStatus: true });
		this.renderStatus = renderStatus;
		this.editorTheme = theme;
		this.readBoxColors = readBoxColors;
		this.readRightPadding = readRightPadding;
		this.readBusyColor = readBusyColor;

		// The base class declares borderColor as a field, so the accessor is defined on the instance
		this.barColor = this.borderColor;
		Object.defineProperty(this, "borderColor", {
			configurable: true,
			enumerable: true,
			get: () => this.readIndicatorColor(),
			set: (color: (text: string) => string) => {
				this.barColor = color;
			},
		});
	}

	// The base class keeps the indicator private, so keep a copy for the status line
	override setWorkingStatusIndicator(indicator: StatusIndicator | undefined): void {
		super.setWorkingStatusIndicator(indicator);
		this.statusIndicator = indicator;
	}

	// Pi copies its editor paddingX setting here; it widens the box margins instead of the base text indent
	override getPaddingX(): number {
		return this.boxPaddingX;
	}

	override setPaddingX(padding: number): void {
		const boxPaddingX = Number.isFinite(padding) ? Math.max(0, Math.floor(padding)) : 0;
		if (this.boxPaddingX === boxPaddingX)
			return;

		this.boxPaddingX = boxPaddingX;
		this.tui.requestRender();
	}

	/**
	 * Sets the look of the box; the config is read after Pi builds the editor.
	 */
	setPromptStyle(style: PromptStyle): void {
		if (this.promptStyle === style)
			return;

		this.promptStyle = style;
		this.tui.requestRender();
	}

	// In the box layout the base top border is dropped; only its hidden line count is kept
	protected override renderTopBorder(width: number, hiddenLineCount: number): string {
		if (this.renderingFallback)
			return super.renderTopBorder(width, hiddenLineCount);

		this.hiddenAbove = hiddenLineCount;
		return "";
	}

	protected override renderBottomBorder(width: number, hiddenLineCount: number): string {
		if (this.renderingFallback)
			return super.renderBottomBorder(width, hiddenLineCount);

		this.hiddenBelow = hiddenLineCount;
		return BOTTOM_BORDER_MARKER;
	}

	override render(width: number): string[] {
		const margins = {
			left: LEFT_MARGIN + this.boxPaddingX,
			right: RIGHT_MARGIN + this.boxPaddingX + this.readRightPadding(),
		};
		const textWidth = width - margins.left - margins.right - BAR_WIDTH - 2 * INNER_PADDING;
		if (textWidth < 1) {
			this.boxLayout = undefined;
			return this.renderFallback(width);
		}

		// Base layout: top border, text lines, bottom border, autocomplete lines
		const baseLines = super.render(textWidth);
		const bottomBorderIndex = baseLines.indexOf(BOTTOM_BORDER_MARKER);
		const textLines = baseLines.slice(1, bottomBorderIndex);
		const autocompleteLines = baseLines.slice(bottomBorderIndex + 1);
		this.boxLayout = { leftMargin: margins.left, textWidth, textLineCount: textLines.length };

		const boxWidth = width - margins.left - margins.right - BAR_WIDTH;
		const barColor = this.barColor;
		const isConsole = this.promptStyle === "console";
		const colors = isConsole ? undefined : this.readBoxColors();
		const status = this.renderStatusLine(textWidth, barColor);

		const indicatorGap = isConsole ? CONSOLE_SCROLL_INDICATOR_GAP : SCROLL_INDICATOR_GAP;
		const scrollDown = this.renderScrollIndicator(SCROLL_DOWN, this.hiddenBelow, textWidth, indicatorGap);

		const autocompleteIndent = " ".repeat(margins.left + TEXT_OFFSET - SELECT_PREFIX_WIDTH);

		const style = { margins, barColor, colors };
		const lineWidth = BAR_WIDTH + boxWidth;
		const topRow = colors
			? renderBoxRow(this.renderScrollIndicator(SCROLL_UP, this.hiddenAbove, textWidth, indicatorGap), textWidth, style)
			: renderLineRow(this.renderTopLine(lineWidth), margins);
		const bottomRow = colors
			? renderHalfRow("╹", "▀", boxWidth, { ...style, colors })
			: renderLineRow(this.editorTheme.borderColor(CONSOLE_LINE.repeat(lineWidth)), margins);

		return [
			topRow,
			...textLines.map((line) => renderBoxRow(line, textWidth, style)),
			renderBoxRow(scrollDown, textWidth, style),
			renderBoxRow(status, textWidth, style),
			bottomRow,
			...autocompleteLines.map((line) => padToWidth(autocompleteIndent + line, width)),
		];
	}

	/**
	 * Passes the mouse event to the base editor in its own layout, so clicks place the cursor under the pointer
	 * and select autocomplete items. Box rows without text (top padding, blank, status, half row) are passed on
	 * the base top border row, so the box takes focus there as on Pi's borders.
	 */
	override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		const layout = this.boxLayout;
		if (!layout)
			return super.handleMouse(event);

		const autocompleteRow = 1 + layout.textLineCount + ROWS_AFTER_TEXT;
		const rowShift = ROWS_AFTER_TEXT - BASE_ROWS_AFTER_TEXT;
		const baseEvent = { ...event, width: layout.textWidth, height: event.height - rowShift };
		const textIndent = layout.leftMargin + TEXT_OFFSET;
		if (event.y >= autocompleteRow) {
			const x = event.x - textIndent + SELECT_PREFIX_WIDTH;
			return super.handleMouse({ ...baseEvent, x, y: event.y - rowShift });
		}

		const y = event.y <= layout.textLineCount ? event.y : BASE_BORDER_ROW;

		return super.handleMouse({ ...baseEvent, x: event.x - textIndent, y });
	}

	/**
	 * Returns the color Pi's busy indicator gets when it reads `borderColor`. In bash mode, and for the base
	 * editor borders of the fallback layout, it is the accent bar color.
	 */
	private readIndicatorColor(): (text: string) => string {
		if (this.renderingFallback || detectBashMode(this.getText()) !== "off")
			return this.barColor;

		return this.readBusyColor() ?? this.barColor;
	}

	/**
	 * Renders the base editor layout with Pi's borders, for widths below the box minimum.
	 */
	private renderFallback(width: number): string[] {
		this.renderingFallback = true;
		try {
			return super.render(width);
		} finally {
			this.renderingFallback = false;
		}
	}

	/**
	 * Renders Pi's scroll indicator (`N ↑`) right-aligned `gap` columns before the box edge, so it extends into
	 * the inner padding, or an empty row content when no lines are hidden. The label is cut from the right when
	 * the box is too narrow.
	 */
	private renderScrollIndicator(direction: string, hiddenLineCount: number, textWidth: number, gap: number): string {
		if (hiddenLineCount < 1)
			return "";

		const indicatorWidth = textWidth + INNER_PADDING - gap;
		const label = truncateToWidth(`${hiddenLineCount} ${direction}`, indicatorWidth, "");

		return " ".repeat(indicatorWidth - visibleWidth(label)) + this.editorTheme.borderColor(label);
	}

	/**
	 * Renders the top line of the console style, `lineWidth` columns wide, with Pi's scroll indicator (`N ↑`)
	 * before its last ` ─`, so it ends in the same column as the indicator below the text.
	 */
	private renderTopLine(lineWidth: number): string {
		if (this.hiddenAbove < 1)
			return this.editorTheme.borderColor(CONSOLE_LINE.repeat(lineWidth));

		const ending = ` ${CONSOLE_LINE}`;
		// One line glyph stays before the label, after it a space
		const labelWidth = Math.max(0, lineWidth - ending.length - 2);
		const label = truncateToWidth(`${this.hiddenAbove} ${SCROLL_UP}`, labelWidth, "");
		const lineStart = CONSOLE_LINE.repeat(lineWidth - visibleWidth(label) - ending.length - 1);

		return this.editorTheme.borderColor(`${lineStart} ${label}${ending}`);
	}

	private renderStatusLine(textWidth: number, barColor: (text: string) => string): string {
		return truncateToWidth(this.renderStatus(barColor, detectBashMode(this.getText())), textWidth, "");
	}

	/**
	 * Returns the busy message, or `undefined` when Pi is idle. Pi's own messages, like a retry or a compaction,
	 * replace the working message.
	 */
	readBusyMessage(readWorkingMessage: () => string): string | undefined {
		const indicator = this.statusIndicator;
		if (!indicator)
			return undefined;

		return indicator.kind === "working" ? readWorkingMessage() : readMessage(indicator);
	}
}

/**
 * Returns the message of the indicator without Pi's own spinner. Pi keeps the message private, so it is read
 * from the rendered indicator.
 */
function readMessage(indicator: StatusIndicator): string {
	// Wide enough for any message; Pi pads the rendered indicator to this width
	const width = 500;
	const spinner = indicator.renderSpinnerInBorder(width);
	const rendered = indicator.renderInBorder(width);

	return spinner && rendered.startsWith(`${spinner} `) ? rendered.slice(spinner.length + 1) : rendered;
}

/**
 * Detects bash mode with Pi's rules: `!` runs a command, `!!` also keeps its output out of the context.
 */
function detectBashMode(text: string): BashMode {
	const input = text.trimStart();
	if (input.startsWith("!!"))
		return "no-context";

	if (input.startsWith("!"))
		return "context";

	return "off";
}

/**
 * Pads `line` with trailing spaces to `width` columns, so rows outside the box have the full width too.
 */
function padToWidth(line: string, width: number): string {
	return line + " ".repeat(Math.max(0, width - visibleWidth(line)));
}

/**
 * Renders the thin bottom edge of the box with half blocks.
 */
function renderHalfRow(
	barChar: string,
	fillChar: string,
	boxWidth: number,
	style: BoxStyle & { colors: BoxColors },
): string {
	const { margins, barColor, colors } = style;
	const leftMargin = " ".repeat(margins.left);
	const rightMargin = " ".repeat(margins.right);

	return `${leftMargin}${barColor(barChar)}${colors.halfBlock}${fillChar.repeat(boxWidth)}${RESET}${rightMargin}`;
}

/**
 * Renders a line of the console style, `line` already colored, between the box margins.
 */
function renderLineRow(line: string, margins: BoxMargins): string {
	return `${" ".repeat(margins.left)}${line}${RESET}${" ".repeat(margins.right)}`;
}

/**
 * Renders one full-height box row: accent bar, padding and content on the box background, or on the terminal
 * background with a thin bar in the console style.
 * Content wider than `textWidth` extends into the right inner padding; only scroll indicators do that.
 */
export function renderBoxRow(content: string, textWidth: number, style: BoxStyle): string {
	const { margins, barColor, colors } = style;
	const leftMargin = " ".repeat(margins.left);
	const rightMargin = " ".repeat(margins.right);
	const padding = " ".repeat(INNER_PADDING);
	const fill = " ".repeat(Math.max(0, textWidth + INNER_PADDING - visibleWidth(content)));
	if (!colors)
		return `${leftMargin}${barColor(CONSOLE_BAR)}${RESET}${padding}${content}${fill}${RESET}${rightMargin}`;

	// Styled content may reset all attributes, which would also drop the box background
	const boxedContent = content.replaceAll(RESET, RESET + colors.background);
	const box = `${colors.background}${padding}${boxedContent}${fill}${RESET}`;

	return `${leftMargin}${barColor(BOX_BAR)}${RESET}${box}${rightMargin}`;
}
