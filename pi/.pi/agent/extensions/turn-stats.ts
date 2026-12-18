import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

const ENTRY_TYPE = "turn-stats";

type TurnStats = { durationMs: number; tokensPerSecond?: number; contextPercent?: number };

function formatDuration(ms: number): string {
	const seconds = ms / 1000;
	if (seconds < 60) return `${seconds.toFixed(1)}s`;
	return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

/** A dim footer after each prompt's run: wall time, output speed, and how full the context is. */
export default function (pi: ExtensionAPI) {
	let startedAt = 0;
	let answered = false;
	let outputTokens = 0;
	let streamingMs = 0;
	let firstTokenAt: number | undefined;

	pi.registerEntryRenderer<TurnStats>(ENTRY_TYPE, (entry, _options, theme) => {
		if (!entry.data) return undefined;
		const { durationMs, tokensPerSecond, contextPercent } = entry.data;
		const parts = [theme.fg("dim", formatDuration(durationMs))];
		if (tokensPerSecond !== undefined) parts.push(theme.fg("dim", `${tokensPerSecond.toFixed(1)} tok/s`));
		if (contextPercent !== undefined) {
			const text = `${Math.round(contextPercent)}%`;
			// The terminal's own palette yellow and red, not the theme's.
			parts.push(contextPercent > 70 ? `\x1b[31m${text}\x1b[39m` : contextPercent > 40 ? `\x1b[33m${text}\x1b[39m` : theme.fg("dim", text));
		}
		return new Text(parts.join(theme.fg("dim", " · ")), 1, 0);
	});

	// Retries and compaction restart the agent inside one prompt; only the first start opens it.
	pi.on("agent_start", () => {
		if (startedAt) return;
		startedAt = Date.now();
		answered = false;
		outputTokens = 0;
		streamingMs = 0;
		firstTokenAt = undefined;
	});

	// Speed counts generation only: from an answer's first token to its end, so latency and tool runs are left out.
	pi.on("message_update", (event) => {
		if (event.message.role === "assistant") firstTokenAt ??= Date.now();
	});

	pi.on("message_end", (event) => {
		const message = event.message;
		if (message.role !== "assistant") return;
		answered = true;
		outputTokens += message.usage.output;
		if (firstTokenAt !== undefined) streamingMs += Date.now() - firstTokenAt;
		firstTokenAt = undefined;
	});

	pi.on("agent_settled", (_event, ctx) => {
		if (!startedAt || !answered) return;
		pi.appendEntry<TurnStats>(ENTRY_TYPE, {
			durationMs: Date.now() - startedAt,
			tokensPerSecond: streamingMs > 0 && outputTokens > 0 ? outputTokens / (streamingMs / 1000) : undefined,
			contextPercent: ctx.getContextUsage()?.percent ?? undefined,
		});
		startedAt = 0;
	});
}
