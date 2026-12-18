/**
 * Prompt box extension: replaces Pi's main editor with the boxed style from doc/ui.md.
 *
 * Usage: pi -e .
 */

import type { ExtensionAPI, Theme, ThemeToken } from "@earendil-works/pi-coding-agent";
import type { RgbColor, TUI } from "@earendil-works/pi-tui";

import { getConfigFilePath, loadConfigFile, resolvePromptStyle } from "./config.ts";
import { findPromptThinkingLevel } from "./prompt-thinking-level.ts";
import { findRoutedModel } from "./routed-model.ts";
import { watchTerminalBackground } from "./terminal-background.ts";
import { type ChatMessageStyle, styleChatMessages } from "./ui/chat-messages.ts";
import { computeBoxColors, type ReadBoxColors, resolveTerminalBackground } from "./ui/colors.ts";
import { createBusyLine, createFooter } from "./ui/footer.ts";
import { findPiContainers, padPiContainers } from "./ui/padded-containers.ts";
import { LEFT_MARGIN, PromptBoxEditor, type RenderStatus } from "./ui/prompt-box-editor.ts";
import { readScrollbarPadding } from "./ui/scrollbar-padding.ts";
import { formatStatus, readRoutedLevelColor } from "./ui/status-line.ts";
import { pickWorkingMessage, shimmer } from "./ui/working-message.ts";

type ThinkingLevel = Parameters<Theme["getThinkingBorderColor"]>[0];

const LEVEL_TOKENS = {
	off: "thinkingOff",
	minimal: "thinkingMinimal",
	low: "thinkingLow",
	medium: "thinkingMedium",
	high: "thinkingHigh",
	xhigh: "thinkingXhigh",
	max: "thinkingMax",
} satisfies Record<ThinkingLevel, ThemeToken>;

/**
 * Registers the prompt box editor for every session.
 */
export default function promptBox(pi: ExtensionAPI): void {
	let restoreContainers: (() => void) | undefined;
	let restoreChatMessages: (() => void) | undefined;
	let stopWatchingBackground: (() => void) | undefined;
	let workingMessage = pickWorkingMessage();

	pi.on("turn_start", () => {
		workingMessage = pickWorkingMessage();
	});

	pi.on("session_start", (_event, ctx) => {
		ctx.ui.setHiddenThinkingLabel("");
		const renderStatus: RenderStatus = (barColor, bashMode) =>
			formatStatus({
				theme: ctx.ui.theme,
				levelColor: barColor,
				bashMode,
				model: ctx.model,
				thinkingLevel: pi.getThinkingLevel(),
				routedModel: findRoutedModel(ctx),
			});

		let terminalBackground: RgbColor | undefined;
		const readBackground = () => resolveTerminalBackground(terminalBackground, ctx.ui.theme.appearance);
		// Read by every box row on every frame, so the color math runs only when its inputs change
		let boxColors: { key: string; colors: ReturnType<ReadBoxColors> } | undefined;
		const readBoxColors: ReadBoxColors = () => {
			const { appearance } = ctx.ui.theme;
			const mode = ctx.ui.theme.getColorMode();
			const rgb = terminalBackground;
			const key = `${appearance}:${mode}:${rgb ? `${rgb.r},${rgb.g},${rgb.b}` : ""}`;
			if (boxColors?.key !== key)
				boxColors = { key, colors: computeBoxColors(readBackground(), mode) };
			return boxColors.colors;
		};

		let editorTui: TUI | undefined;
		let editor: PromptBoxEditor | undefined;
		ctx.ui.setEditorComponent((tui, theme, keybindings) => {
			editorTui = tui;
			const readRightPadding = () => readScrollbarPadding(tui);
			const readBusyColor = () => readRoutedLevelColor(ctx.ui.theme, findRoutedModel(ctx));
			editor = new PromptBoxEditor(tui, theme, keybindings,
				renderStatus,
				readBoxColors,
				readRightPadding,
				readBusyColor,
			);
			return editor;
		});

		// Pi calls the editor factory synchronously, so both are set here in TUI mode only
		if (!editorTui || !editor)
			return;

		// Read on every session start, so a reload applies a changed file
		const { config, warnings } = loadConfigFile(getConfigFilePath());
		for (const warning of warnings)
			ctx.ui.notify(warning, "warning");

		const promptStyle = resolvePromptStyle(config.style, process.env.TERM);
		editor.setPromptStyle(promptStyle);

		// The console style has no background, so the terminal is not asked for its own
		if (promptStyle === "box") {
			stopWatchingBackground = watchTerminalBackground(editorTui, (background) => {
				terminalBackground = background;
				editorTui?.requestRender();
			});
		}

		restoreContainers = padPiContainers(editorTui, editor);

		// A message sent in this session has no entry id yet and gets the current level
		const resolveBarColor: ChatMessageStyle["resolveBarColor"] = (messageId) => {
			const promptLevel = messageId ? findPromptThinkingLevel(ctx.sessionManager, messageId) : undefined;
			// The session keeps levels as plain strings; Pi's theme draws an unknown level as `off`
			const level = (promptLevel ?? pi.getThinkingLevel()) as ThinkingLevel;

			return (text) => ctx.ui.theme.getThinkingBorderColor(level)(text);
		};
		const chat = config.userMessageBoxes ? findPiContainers(editorTui, editor)?.chat : undefined;
		if (chat)
			restoreChatMessages = styleChatMessages(chat, {
				promptStyle,
				readBoxColors,
				resolveBarColor,
				skillBarColor: (text) => ctx.ui.theme.getThinkingBorderColor("max")(text),
			});

		const boxEditor = editor;
		// The level the model works at: the routed one under a virtual model, like the status line shows
		const readBusyColor = () => {
			const routedModel = findRoutedModel(ctx);
			const level = (routedModel?.model.reasoning && routedModel.thinkingLevel) || pi.getThinkingLevel();
			return ctx.ui.theme.colors[LEVEL_TOKENS[level]];
		};
		const readIndent = () => LEFT_MARGIN + boxEditor.getPaddingX();
		ctx.ui.setFooter((tui, theme, footerData) => createFooter(ctx, tui, theme, footerData, readIndent));
		ctx.ui.setWidget("prompt-box-busy", (_tui, theme) => {
			const readWorkingMessage = () => shimmer(workingMessage, theme);
			return createBusyLine(theme, readIndent, () => boxEditor.readBusyMessage(readWorkingMessage), readBusyColor,
				readBackground);
		});
	});

	pi.on("session_shutdown", (event) => {
		stopWatchingBackground?.();
		stopWatchingBackground = undefined;

		// Pi keeps its containers across extension reloads and session changes, so remove the padding and the
		// message styling for the next extension instance; on quit they stay, as Pi may still print the transcript
		if (event.reason !== "quit") {
			restoreContainers?.();
			restoreChatMessages?.();
		}

		restoreContainers = undefined;
		restoreChatMessages = undefined;
	});
}
