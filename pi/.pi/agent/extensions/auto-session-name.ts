import { basename } from "node:path";
import { type AssistantMessage, type Message, type UserMessage, uuidv7 } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";

const STATE_ENTRY_TYPE = "auto-session-name";
const MAX_TITLE_LENGTH = 56;
const MAX_CONVERSATION_LENGTH = 8_000;
const TITLE_PROMPT = [
	"Create a concise terminal tab title for this coding session.",
	"Summarize the current primary task, favoring the latest user goal.",
	"Return only a specific 3-6 word title with no quotes or prefix.",
].join("\n");

type AutoNameState = {
	title: string;
	userMessageCount: number;
};

function normalizeTitle(value: string, maxLength = MAX_TITLE_LENGTH): string | undefined {
	const normalized = value
		.replace(/^\s*(?:title\s*:\s*)/iu, "")
		.replace(/^["'`*_#\s]+|["'`*_#\s]+$/gu, "")
		.replace(/[\u0000-\u001f\u007f-\u009f]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
	if (!normalized) return undefined;

	const characters = Array.from(normalized);
	return characters.length <= maxLength
		? normalized
		: `${characters.slice(0, maxLength - 1).join("")}…`;
}

function getUserText(content: UserMessage["content"]): string {
	if (typeof content === "string") return content;
	return content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join(" ");
}

function getMessageText(message: UserMessage | AssistantMessage): string {
	if (message.role === "user") return getUserText(message.content);
	return message.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join(" ");
}

function buildConversation(entries: readonly SessionEntry[], pendingUserText?: string): string {
	const messages: string[] = [];
	for (const entry of entries) {
		if (entry.type !== "message") continue;
		if (entry.message.role !== "user" && entry.message.role !== "assistant") continue;

		const text = getMessageText(entry.message).trim();
		if (text) messages.push(`${entry.message.role === "user" ? "User" : "Assistant"}: ${text}`);
	}

	const pendingText = pendingUserText?.trim();
	if (pendingText) messages.push(`User: ${pendingText}`);

	const conversation = messages.join("\n\n");
	return conversation.length <= MAX_CONVERSATION_LENGTH
		? conversation
		: conversation.slice(-MAX_CONVERSATION_LENGTH);
}

function parseState(value: unknown): AutoNameState | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	if (!("title" in value) || typeof value.title !== "string") return undefined;
	if (!("userMessageCount" in value) || typeof value.userMessageCount !== "number") return undefined;
	return { title: value.title, userMessageCount: value.userMessageCount };
}

function getLatestState(entries: readonly SessionEntry[]): { index: number; state: AutoNameState } | undefined {
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		const entry = entries[index];
		if (entry.type !== "custom" || entry.customType !== STATE_ENTRY_TYPE) continue;

		const state = parseState(entry.data);
		if (state) return { index, state };
	}
	return undefined;
}

function getLatestSessionInfoIndex(entries: readonly SessionEntry[]): number {
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		if (entries[index].type === "session_info") return index;
	}
	return -1;
}

function isAutoManaged(entries: readonly SessionEntry[]): boolean {
	const sessionInfoIndex = getLatestSessionInfoIndex(entries);
	if (sessionInfoIndex === -1) return true;
	return (getLatestState(entries)?.index ?? -1) > sessionInfoIndex;
}

function getUserMessageCount(entries: readonly SessionEntry[]): number {
	return entries.filter((entry) => entry.type === "message" && entry.message.role === "user").length;
}

function getDueMilestone(userMessageCount: number): number | undefined {
	if (userMessageCount === 0) return undefined;
	return userMessageCount < 5 ? 1 : Math.floor(userMessageCount / 5) * 5;
}

function getGeneratedTitle(response: AssistantMessage): string | undefined {
	return normalizeTitle(
		response.content
			.filter((part) => part.type === "text")
			.map((part) => part.text)
			.join(" "),
	);
}

function setTerminalTitle(ctx: ExtensionContext, sessionName?: string): void {
	const cwd = basename(ctx.cwd);
	ctx.ui.setTitle(sessionName ? `${sessionName} - ${cwd}` : cwd);
}

function adoptLegacyName(pi: ExtensionAPI, ctx: ExtensionContext): void {
	const entries = ctx.sessionManager.getBranch();
	if (isAutoManaged(entries) || getLatestState(entries)) return;

	const firstUserEntry = entries.find(
		(entry) => entry.type === "message" && entry.message.role === "user",
	);
	if (firstUserEntry?.type !== "message" || firstUserEntry.message.role !== "user") return;

	const legacyTitle = normalizeTitle(getUserText(firstUserEntry.message.content), 72);
	if (!legacyTitle || pi.getSessionName() !== legacyTitle) return;

	pi.appendEntry(STATE_ENTRY_TYPE, { title: legacyTitle, userMessageCount: 0 } satisfies AutoNameState);
}

/** Generates a semantic title from the first prompt and every five user messages. */
export default function autoSessionName(pi: ExtensionAPI): void {
	let generationController: AbortController | undefined;
	let generationTask: Promise<void> | undefined;
	let terminalTitleTimer: ReturnType<typeof setTimeout> | undefined;
	// Events of the old chat can still arrive after /new closed it, and using its ctx then throws, which can quit Pi.
	let closed = false;

	function scheduleTerminalTitle(ctx: ExtensionContext): void {
		if (terminalTitleTimer) clearTimeout(terminalTitleTimer);
		terminalTitleTimer = setTimeout(() => {
			terminalTitleTimer = undefined;
			setTerminalTitle(ctx, pi.getSessionName());
		}, 0);
	}

	async function updateTitle(ctx: ExtensionContext, pendingUserText?: string): Promise<void> {
		if (closed) return;
		const model = ctx.model;
		if (generationController || !model) return;

		const entries = ctx.sessionManager.getBranch();
		if (!isAutoManaged(entries)) return;

		const pendingMessageCount = pendingUserText?.trim() ? 1 : 0;
		const userMessageCount = getUserMessageCount(entries) + pendingMessageCount;
		const dueMilestone = getDueMilestone(userMessageCount);
		if (dueMilestone === undefined) return;
		if ((getLatestState(entries)?.state.userMessageCount ?? 0) >= dueMilestone) return;

		const conversation = buildConversation(entries, pendingUserText);
		if (!conversation) return;

		const controller = new AbortController();
		generationController = controller;
		try {
			const request: Message = {
				role: "user",
				content: [{ type: "text", text: conversation }],
				timestamp: Date.now(),
			};
			const response = await ctx.modelRegistry.complete(
				model,
				{ systemPrompt: TITLE_PROMPT, messages: [request] },
				{
					cacheRetention: "none",
					maxTokens: 128,
					reasoningEffort: "minimal",
					sessionId: uuidv7(),
					signal: controller.signal,
				},
			);
			if (controller.signal.aborted || response.stopReason === "aborted") return;

			const title = getGeneratedTitle(response);
			if (!title || !isAutoManaged(ctx.sessionManager.getBranch())) return;

			if (pi.getSessionName() !== title) pi.setSessionName(title);
			setTerminalTitle(ctx, title);
			pi.appendEntry(STATE_ENTRY_TYPE, { title, userMessageCount } satisfies AutoNameState);
		} catch {
			if (!controller.signal.aborted && ctx.hasUI) {
				ctx.ui.notify("Could not generate a semantic session title", "warning");
			}
		} finally {
			if (generationController === controller) generationController = undefined;
		}
	}

	function startTitleUpdate(ctx: ExtensionContext, pendingUserText: string): void {
		if (generationTask) return;
		generationTask = (async () => {
			try {
				await updateTitle(ctx, pendingUserText);
			} catch {
				if (!closed && ctx.hasUI) ctx.ui.notify("Could not generate a semantic session title", "warning");
			} finally {
				generationTask = undefined;
			}
		})();
	}

	pi.on("session_start", async (_event, ctx) => {
		adoptLegacyName(pi, ctx);
		await updateTitle(ctx);
		scheduleTerminalTitle(ctx);
	});

	pi.on("session_info_changed", (event, ctx) => {
		setTerminalTitle(ctx, event.name);
	});

	pi.on("before_agent_start", (event, ctx) => {
		startTitleUpdate(ctx, event.prompt);
	});

	pi.on("agent_settled", async (_event, ctx) => {
		if (generationTask) await generationTask;
		await updateTitle(ctx);
	});

	pi.on("session_shutdown", async () => {
		closed = true;
		generationController?.abort();
		if (generationTask) await generationTask;
		generationController = undefined;
		if (terminalTitleTimer) clearTimeout(terminalTitleTimer);
		terminalTitleTimer = undefined;
	});
}
