/**
 * One-line footer, starting one column right of the prompt box: the working folder's name and the git branch as
 * `dotfiles  ⎇ main  3 files +42 −8`, with the uncommitted changes, replaced by Pi's busy indicator while it works, then the
 * statuses of other extensions and the context used aligned right, and an empty line below it to keep it off the
 * terminal's bottom edge.
 */

import { homedir } from "node:os";
import { basename } from "node:path";
import type { ExtensionContext, ReadonlyFooterDataProvider, Theme } from "@earendil-works/pi-coding-agent";
import { type Color, type Component, type TUI, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import type { GitChanges } from "../git-changes.ts";
import { renderBusyBar } from "./busy-bar.ts";

export function createFooter(
	ctx: ExtensionContext,
	tui: TUI,
	theme: Theme,
	footerData: ReadonlyFooterDataProvider,
	readIndent: () => number,
	readBusyMessage: () => string | undefined,
	readBusyColor: () => Color,
	readBackground: () => Color,
	readChanges: () => GitChanges | undefined,
): Component & { dispose(): void } {
	return {
		dispose: footerData.onBranchChange(() => tui.requestRender()),
		invalidate() {},
		render(width: number): string[] {
			const indent = readIndent() + 1;
			const statuses = [...footerData.getExtensionStatuses()]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([, text]) => text.replace(/\s+/g, " ").trim())
				.join(" ");
			const branch = footerData.getGitBranch();
			const busyMessage = readBusyMessage();
			const location = theme.fg("muted", formatFolder(ctx.cwd)) + (branch ? `  ${theme.fg("accent", `⎇ ${branch}`)}` : "")
				+ formatChanges(readChanges(), theme);
			const label = busyMessage
				? `${renderBusyBar(readBusyColor(), readBackground(), theme.getColorMode())} ${busyMessage}`
				: location;
			const available = width - indent - 1;
			const context = formatContext(ctx, theme);
			const right = truncateToWidth([statuses, context].filter(Boolean).join("  "), available, theme.fg("dim", "..."));
			const rightWidth = visibleWidth(right);
			const left = truncateToWidth(label, Math.max(0, available - rightWidth - (rightWidth && 1)), theme.fg("dim", "..."));
			const gap = " ".repeat(Math.max(0, available - visibleWidth(left) - rightWidth));

			return [" ".repeat(indent) + left + gap + right, ""];
		},
	};
}

function formatChanges(changes: GitChanges | undefined, theme: Theme): string {
	if (!changes?.files)
		return "";

	const files = theme.fg("dim", `${changes.files} ${changes.files === 1 ? "file" : "files"}`);
	const added = changes.added ? ` ${theme.fg("success", `+${changes.added}`)}` : "";
	const removed = changes.removed ? ` ${theme.fg("error", `−${changes.removed}`)}` : "";
	return `  ${files}${added}${removed}`;
}

/**
 * Context used as `46k/1M · 23%`, in the terminal's own yellow above 40% and red above 70%, like turn-stats.
 */
function formatContext(ctx: ExtensionContext, theme: Theme): string {
	const usage = ctx.getContextUsage();
	if (!usage)
		return "";

	const used = usage.tokens === null ? "?" : formatTokens(usage.tokens);
	const text = `${used}/${formatTokens(usage.contextWindow)}`;
	const percent = usage.percent;
	if (percent === null || percent === undefined)
		return theme.fg("dim", text);

	const full = `${text} · ${Math.round(percent)}%`;
	return percent > 70 ? `\x1b[31m${full}\x1b[39m` : percent > 40 ? `\x1b[33m${full}\x1b[39m` : theme.fg("dim", full);
}

function formatTokens(tokens: number): string {
	if (tokens >= 1_000_000)
		return `${Number((tokens / 1_000_000).toFixed(1))}M`;
	if (tokens >= 1_000)
		return `${Math.round(tokens / 1_000)}k`;
	return String(tokens);
}

/**
 * Returns the name of the folder at `path`, or `~` for the home directory.
 */
function formatFolder(path: string): string {
	return path === homedir() ? "~" : basename(path) || path;
}
