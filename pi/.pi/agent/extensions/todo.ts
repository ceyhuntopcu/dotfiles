/**
 * To-do list for bigger tasks: the model keeps it with the `todo` tool, and it shows above the prompt until all of it
 * is done.
 */

import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Container, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";

type Item = { text: string; status: "pending" | "active" | "done" };
type Details = { items: Item[] };

const TOOL_NAME = "todo";
const MAX_VISIBLE = 7;

const Parameters = Type.Object({
	items: Type.Array(
		Type.Object({
			text: Type.String({ description: "The step, in a few words" }),
			status: Type.Unsafe<Item["status"]>({ type: "string", enum: ["pending", "active", "done"] }),
		}),
		{ description: "The whole list, in order. Replaces the previous one." },
	),
});

export default function todo(pi: ExtensionAPI): void {
	let items: Item[] = [];
	let updatedInRun = false;

	const show = (ctx: ExtensionContext) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setWidget(TOOL_NAME, items.length === 0 ? undefined : (_tui, theme) => ({
			invalidate() {},
			render: (width: number) => renderItems(items, theme, width),
		}));
	};

	const restore = (ctx: ExtensionContext) => {
		items = [];
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === TOOL_NAME)
				items = (entry.message.details as Details | undefined)?.items ?? items;
		}
		if (isFinished(items)) items = [];
		show(ctx);
	};

	pi.on("session_start", (_event, ctx) => restore(ctx));
	pi.on("session_tree", (_event, ctx) => restore(ctx));
	pi.on("agent_start", () => {
		updatedInRun = false;
	});
	pi.on("agent_settled", (_event, ctx) => {
		// A list the model did not touch in this run belongs to an earlier task
		if (items.length === 0 || (updatedInRun && !isFinished(items))) return;
		items = [];
		show(ctx);
	});

	pi.registerTool({
		name: TOOL_NAME,
		label: "To-do",
		description: "Show the user a live checklist of the steps of the current task. Send the whole list every time.",
		promptSnippet: "Show the user a live checklist of the current task",
		promptGuidelines: [
			"For a task with three or more real steps, call todo with the plan before starting, and again as each step starts or finishes. Keep one step active. Skip it for small tasks and questions.",
		],
		parameters: Parameters,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			items = params.items;
			updatedInRun = true;
			show(ctx);
			return { content: [{ type: "text", text: `Showing ${countDone(items)}/${items.length} done` }], details: { items } satisfies Details };
		},
		// The list above the prompt shows it all, so the calls leave no rows in the chat
		renderShell: "self",
		renderCall: () => new Container(),
		renderResult: () => new Container(),
	});
}

function countDone(items: Item[]): number {
	return items.filter((item) => item.status === "done").length;
}

function isFinished(items: Item[]): boolean {
	return countDone(items) === items.length;
}

function renderItems(items: Item[], theme: Theme, width: number): string[] {
	const firstOpen = Math.max(0, items.findIndex((item) => item.status !== "done"));
	// One finished step stays in view above the open ones
	const start = Math.max(0, Math.min(firstOpen - 1, items.length - MAX_VISIBLE));
	const visible = items.slice(start, start + MAX_VISIBLE);
	const lines = visible.map((item) => {
		if (item.status === "done") return `${theme.fg("success", "✓")} ${theme.fg("dim", item.text)}`;
		if (item.status === "active") return `${theme.fg("accent", "▸")} ${item.text}`;
		return `${theme.fg("dim", "○")} ${theme.fg("muted", item.text)}`;
	});
	const title = theme.fg("dim", `To-do ${countDone(items)}/${items.length}`);
	return [...[title, ...lines].map((line) => truncateToWidth(`  ${line}`, width, "…")), ""];
}
