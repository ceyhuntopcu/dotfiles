/**
 * /updates: installed and latest version of everything this Pi setup uses, shown in the chat as a display-only entry.
 * Also a once-a-day startup notice for what Pi's own update check misses: Claude Code and the copied extensions.
 */

import { execFile } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ExtensionAPI, getAgentDir, VERSION } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

const ENTRY_TYPE = "updates";
const TIMEOUT_MS = 15_000;
const DAY_MS = 86_400_000;
const LAST_CHECK_FILE = join(getAgentDir(), "updates-last-check");

type Item = { name: string; installed?: string; latest?: string; outdated: boolean; fix: string; error?: string };

export default function (pi: ExtensionAPI) {
	pi.registerEntryRenderer<Item[]>(ENTRY_TYPE, (entry, _options, theme) => {
		if (!entry.data) return undefined;
		const width = Math.max(...entry.data.map((item) => item.name.length));
		const lines = entry.data.map((item) => {
			const name = item.name.padEnd(width);
			if (item.error) return `${name}  ${theme.fg("warning", `couldn't check: ${item.error}`)}`;
			if (!item.outdated) return `${name}  ${theme.fg("dim", `${item.installed}  up to date`)}`;
			return `${name}  ${theme.fg("warning", `${item.installed} → ${item.latest}`)}  ${theme.fg("dim", item.fix)}`;
		});
		return new Text([theme.bold("Updates"), ...lines].join("\n"), 1, 0);
	});

	pi.registerCommand("updates", {
		description: "Check Pi, its packages and Claude Code for updates",
		handler: async () => {
			const items = await Promise.all([claudeCode(), piItself(), ...(await packages()), ...copiedExtensions()]);
			pi.appendEntry<Item[]>(ENTRY_TYPE, items);
		},
	});

	pi.on("session_start", (event, ctx) => {
		if (event.reason !== "startup" || !ctx.hasUI || process.env.PI_OFFLINE) return;
		// Not awaited, so a slow network never delays startup; a failed check is retried on the next start.
		void (async () => {
			if (await checkedToday()) return;
			const items = await Promise.all([claudeCode(), ...copiedExtensions()]);
			const outdated = items.filter((item) => item.outdated);
			if (outdated.length > 0) {
				const lines = outdated.map((item) => `${item.name} ${item.latest} is available (you have ${item.installed})\n  ${item.fix}`);
				ctx.ui.notify(lines.join("\n"), "info");
			}
			if (items.every((item) => !item.error)) await writeFile(LAST_CHECK_FILE, "");
		})().catch(() => {});
	});
}

async function checkedToday(): Promise<boolean> {
	const last = await stat(LAST_CHECK_FILE).catch(() => undefined);
	return last !== undefined && Date.now() - last.mtimeMs < DAY_MS;
}

function claudeCode(): Promise<Item> {
	return check("Claude Code", "Run: brew upgrade --cask claude-code@latest", async () => {
		const output = await run(process.env.PI_CLAUDE_CODE_COMMAND || "claude", ["--version"]);
		const { version } = await fetchJson("https://formulae.brew.sh/api/cask/claude-code@latest.json");
		return [output.split(" ")[0]!, version];
	});
}

function piItself(): Promise<Item> {
	return check("Pi", "Run: pi update", async () => [VERSION, await latestOnNpm("@earendil-works/pi-coding-agent")]);
}

async function packages(): Promise<Promise<Item>[]> {
	const settings = await readJson(join(getAgentDir(), "settings.json"));
	const sources: string[] = (settings.packages ?? []).map((pkg: string | { source: string }) => (typeof pkg === "string" ? pkg : pkg.source));
	return sources.flatMap((source) => {
		const fix = `Run: pi update ${source}`;
		if (source.startsWith("npm:")) {
			const name = source.slice(4).replace(/(?<=.)@.*$/u, "");
			return check(name, fix, async () => [await versionIn(join(getAgentDir(), "npm/node_modules", name)), await latestOnNpm(name)]);
		}
		if (source.startsWith("https://")) {
			const path = source.slice(8).replace(/\.git$/u, "");
			const dir = join(getAgentDir(), "git", path);
			// Git packages have no version number to compare, only commits.
			return check(path.split("/").pop()!, fix, async () => {
				const [local, remote] = await Promise.all([run("git", ["-C", dir, "rev-parse", "HEAD"]), run("git", ["-C", dir, "ls-remote", "origin", "HEAD"])]);
				return [local.slice(0, 7), remote.slice(0, 7)];
			}, (installed, latest) => installed !== latest);
		}
		return [];
	});
}

// Copied into the dotfiles, possibly with local changes, so updating means merging by hand.
function copiedExtensions(): Promise<Item>[] {
	return [
		{ dir: "compact-tools", name: "pi-compact-tools" },
		{ dir: "pi-artifacts", name: "pi-artifacts" },
	].map(({ dir, name }) =>
		check(name, "Ask an agent to merge it into dotfiles", async () => [
			await versionIn(join(getAgentDir(), "extensions", dir)),
			await latestOnNpm(name),
		]),
	);
}

async function check(name: string, fix: string, read: () => Promise<[string, string]>, isOutdated = isNewer): Promise<Item> {
	try {
		const [installed, latest] = await read();
		return { name, installed, latest, outdated: isOutdated(installed, latest), fix };
	} catch (error) {
		return { name, outdated: false, fix, error: error instanceof Error ? error.message.split("\n")[0] : String(error) };
	}
}

function isNewer(installed: string, latest: string): boolean {
	return latest.localeCompare(installed, undefined, { numeric: true }) > 0;
}

async function latestOnNpm(name: string): Promise<string> {
	return (await fetchJson(`https://registry.npmjs.org/${name}/latest`)).version;
}

async function versionIn(dir: string): Promise<string> {
	return (await readJson(join(dir, "package.json"))).version;
}

async function readJson(path: string): Promise<any> {
	return JSON.parse(await readFile(path, "utf8"));
}

async function fetchJson(url: string): Promise<any> {
	const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
	if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
	return response.json();
}

function run(command: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) =>
		execFile(command, args, { timeout: TIMEOUT_MS }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim()))),
	);
}
