/**
 * /usage: plan limits for Claude (via Claude Code's login) and Codex (via the Codex CLI), shown in the chat
 * as a display-only entry that never reaches the model.
 */

import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

const ENTRY_TYPE = "usage-limits";
const TIMEOUT_MS = 15_000;
const BAR_WIDTH = 10;

type Window = { label: string; percent: number; resetsAt?: Date };
type Report = { name: string; plan?: string; windows: Window[]; notes: string[]; error?: string };

export default function (pi: ExtensionAPI) {
	pi.registerEntryRenderer<Report[]>(ENTRY_TYPE, (entry, _options, theme) => {
		if (!entry.data) return undefined;
		const lines: string[] = [];
		for (const report of entry.data) {
			const plan = report.plan ? theme.fg("dim", ` (${report.plan})`) : "";
			lines.push(theme.bold(report.name) + plan);
			if (report.error) lines.push(`  ${theme.fg("warning", report.error)}`);
			for (const w of report.windows) {
				const reset = w.resetsAt ? theme.fg("dim", `  resets ${formatReset(new Date(w.resetsAt))}`) : "";
				lines.push(`  ${w.label.padEnd(16)} ${colorByPercent(`${bar(w.percent)} ${String(Math.round(w.percent)).padStart(3)}%`, w.percent, theme)}${reset}`);
			}
			for (const note of report.notes) lines.push(theme.fg("dim", `  ${note}`));
		}
		return new Text(lines.join("\n"), 1, 0);
	});

	pi.registerCommand("usage", {
		description: "Show Claude and Codex plan usage limits",
		handler: async () => {
			const reports = await Promise.all([readClaude().catch(failed("Claude")), readCodex().catch(failed("Codex"))]);
			pi.appendEntry<Report[]>(ENTRY_TYPE, reports);
		},
	});
}

function failed(name: string) {
	return (error: unknown): Report => ({ name, windows: [], notes: [], error: error instanceof Error ? error.message : String(error) });
}

// The endpoint behind Claude Code's /usage screen; undocumented, so it may change without notice.
async function readClaude(): Promise<Report> {
	const raw = await run("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"]).catch(() => {
		throw new Error("No Claude Code login found; run `claude` and log in");
	});
	const oauth = JSON.parse(raw).claudeAiOauth;
	if (!oauth?.accessToken) throw new Error("No Claude Code login found; run `claude` and log in");
	// Claude Code refreshes its own token; refreshing here would race it.
	if (oauth.expiresAt && Date.now() > oauth.expiresAt) throw new Error("Claude Code login expired; run `claude` once to refresh it");

	const response = await fetch("https://api.anthropic.com/api/oauth/usage", {
		headers: { Authorization: `Bearer ${oauth.accessToken}`, "anthropic-beta": "oauth-2025-04-20" },
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`Claude usage request failed (HTTP ${response.status})`);
	const data = await response.json();

	const windows: Window[] = [];
	const add = (label: string, w: { utilization?: number; resets_at?: string } | null | undefined) => {
		if (w && typeof w.utilization === "number") windows.push({ label, percent: w.utilization, resetsAt: w.resets_at ? new Date(w.resets_at) : undefined });
	};
	add("5-hour", data.five_hour);
	add("weekly", data.seven_day);
	add("weekly (Opus)", data.seven_day_opus);
	add("weekly (Sonnet)", data.seven_day_sonnet);

	const notes: string[] = [];
	const extra = data.extra_usage;
	if (extra?.is_enabled && typeof extra.used_credits === "number") {
		const scale = 10 ** (extra.decimal_places ?? 2);
		const limit = typeof extra.monthly_limit === "number" ? ` / ${(extra.monthly_limit / scale).toFixed(2)}` : "";
		notes.push(`extra usage: ${(extra.used_credits / scale).toFixed(2)}${limit} ${extra.currency ?? ""} this month`.trimEnd());
	}

	const plan = [oauth.subscriptionType, oauth.rateLimitTier?.replace(/^default_claude_/u, "").replace(/_/gu, " ")]
		.filter(Boolean)
		.join(" · ");
	return { name: "Claude", plan: plan || undefined, windows, notes };
}

// Codex's app-server protocol; uses the Codex CLI's own login.
function readCodex(): Promise<Report> {
	return new Promise((resolve, reject) => {
		const child = spawn("codex", ["app-server"], { stdio: ["pipe", "pipe", "ignore"] });
		const timer = setTimeout(() => finish(new Error("Codex didn't answer in time")), TIMEOUT_MS);
		const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
		let done = false;

		function finish(error?: Error, report?: Report) {
			if (done) return;
			done = true;
			clearTimeout(timer);
			child.kill();
			error ? reject(error) : resolve(report!);
		}

		child.on("error", () => finish(new Error("Codex CLI not found; install it to see Codex limits")));
		createInterface({ input: child.stdout }).on("line", (line) => {
			let message: any;
			try {
				message = JSON.parse(line);
			} catch {
				return;
			}
			if (message.id === 1) {
				send({ method: "initialized" });
				send({ id: 2, method: "account/rateLimits/read" });
			} else if (message.id === 2) {
				if (message.error) return finish(new Error(message.error.message ?? "Codex limits unavailable; run `codex login`"));
				const limits = message.result?.rateLimits;
				const windows: Window[] = [];
				for (const w of [limits?.primary, limits?.secondary]) {
					if (w && typeof w.usedPercent === "number")
						windows.push({ label: windowLabel(w.windowDurationMins), percent: w.usedPercent, resetsAt: w.resetsAt ? new Date(w.resetsAt * 1000) : undefined });
				}
				const notes: string[] = [];
				const resets = message.result?.rateLimitResetCredits?.availableCount;
				if (resets) notes.push(`${resets} free limit reset${resets === 1 ? "" : "s"} available`);
				finish(undefined, { name: "Codex", plan: limits?.planType?.replace(/_/gu, " "), windows, notes });
			}
		});
		send({ id: 1, method: "initialize", params: { clientInfo: { name: "pi-usage-limits", version: "0.1.0" } } });
	});
}

function windowLabel(minutes: number | undefined): string {
	if (minutes === 300) return "5-hour";
	if (minutes === 10_080) return "weekly";
	if (!minutes) return "limit";
	return minutes % 1_440 === 0 ? `${minutes / 1_440}-day` : `${Math.round(minutes / 60)}-hour`;
}

function run(command: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) =>
		execFile(command, args, { timeout: TIMEOUT_MS }, (error, stdout) => (error ? reject(error) : resolve(stdout))),
	);
}

function bar(percent: number): string {
	const filled = Math.min(BAR_WIDTH, Math.max(0, Math.round((percent / 100) * BAR_WIDTH)));
	return "█".repeat(filled) + "░".repeat(BAR_WIDTH - filled);
}

// The terminal's own palette yellow and red, matching turn-stats and the footer.
function colorByPercent(text: string, percent: number, theme: { fg(color: "dim", text: string): string }): string {
	return percent > 70 ? `\x1b[31m${text}\x1b[39m` : percent > 40 ? `\x1b[33m${text}\x1b[39m` : theme.fg("dim", text);
}

function formatReset(date: Date): string {
	const ms = date.getTime() - Date.now();
	if (ms <= 0) return "now";
	if (ms < 86_400_000) {
		const minutes = Math.round(ms / 60_000);
		return `in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
	}
	return date.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}
