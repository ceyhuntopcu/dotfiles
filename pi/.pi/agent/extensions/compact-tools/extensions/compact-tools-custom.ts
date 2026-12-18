import { ToolExecutionComponent, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { hookMethod } from "./compact-tools-hook.ts";
import { refreshRowShell } from "./compact-tools-rendering.ts";

// Symbol.for keys are shared by every evaluation of this module. The prototype is
// Pi's and outlives a /reload, so the patch is installed once and always asks the
// most recently loaded extension instance, through the shared slot, what to render.
const RESOLVER_KEY = Symbol.for("pi-compact-tools.custom.resolver.v2");
const LEGACY_RESOLVER_KEY = Symbol.for("pi-compact-tools.custom.resolver");
const PATCHED_KEY = Symbol.for("pi-compact-tools.custom.patched.v2");
const ROUTED_METHODS = ["getCallRenderer", "getResultRenderer", "getRenderShell", "hasRendererDefinition"] as const;

type AnyToolDefinition = ToolDefinition<any, any, any>;

/** The fields of Pi's tool row that decide which renderer is used. */
export interface ToolRow {
	toolName: string;
	toolDefinition?: AnyToolDefinition;
}

export interface RowRenderers {
	renderCall: NonNullable<AnyToolDefinition["renderCall"]>;
	renderResult: NonNullable<AnyToolDefinition["renderResult"]>;
}

export type RowResolver = (row: ToolRow) => RowRenderers | undefined;

type RoutedPrototype = Record<(typeof ROUTED_METHODS)[number], (...args: unknown[]) => unknown>;
type ResolverSlot = typeof globalThis & { [RESOLVER_KEY]?: RowResolver };

export function setRowResolver(resolver: RowResolver | undefined): void {
	// The v1 patch may survive an npm update plus /reload. Keep its slot empty.
	(globalThis as unknown as Record<symbol, unknown>)[LEGACY_RESOLVER_KEY] = undefined;
	(globalThis as ResolverSlot)[RESOLVER_KEY] = resolver;
}

/** Remove this instance's resolver when the UI extension is unloaded. */
export function clearRowResolver(resolver: RowResolver): void {
	if ((globalThis as ResolverSlot)[RESOLVER_KEY] === resolver) setRowResolver(undefined);
}

/**
 * Pi routes every renderer lookup on a tool row through these four methods, so
 * answering them is enough to give any tool, whichever extension registered it,
 * compact renderers. Returns false when the host no longer has that shape.
 */
export function patchToolRows(prototype: object | undefined): boolean {
	if (!prototype) return false;
	const routed = prototype as RoutedPrototype;
	if (!ROUTED_METHODS.every((method) => typeof routed[method] === "function")) return false;
	cacheSelfRenderedRows(prototype);
	if (Object.hasOwn(prototype, PATCHED_KEY)) return true;
	hookMethod(prototype, "updateDisplay", "custom.refreshShell", (self, args, original) => {
		refreshRowShell(self);
		return original.apply(self, args);
	});
	// Cache within a configuration generation. session_start can apply trusted
	// project settings after rows were constructed; a new resolver invalidates
	// those provisional decisions, and updateDisplay reconciles the shell.
	const decisions = new WeakMap<object, { resolver: RowResolver | undefined; renderers: RowRenderers | null }>();
	const owners = new WeakMap<object, { call?: unknown; result?: unknown }>();
	const changed = (row: object, kind: "call" | "result", renderer: unknown) => {
		let owner = owners.get(row);
		if (!owner) owners.set(row, owner = {});
		if (owner[kind] !== renderer) {
			(row as Record<string, unknown>)[kind === "call" ? "callRendererComponent" : "resultRendererComponent"] = undefined;
			owner[kind] = renderer;
		}
		return renderer;
	};
	const resolve = (row: ToolRow): RowRenderers | undefined => {
		const resolver = (globalThis as ResolverSlot)[RESOLVER_KEY];
		let decision = decisions.get(row);
		if (!decision || decision.resolver !== resolver) {
			let renderers: RowRenderers | null;
			try { renderers = resolver?.(row) ?? null; } catch { renderers = null; }
			decision = { resolver, renderers };
			decisions.set(row, decision);
		}
		return decision.renderers ?? undefined;
	};
	const original = Object.fromEntries(ROUTED_METHODS.map((method) => [method, routed[method]])) as RoutedPrototype;
	routed.getCallRenderer = function (this: ToolRow, ...args) {
		return changed(this, "call", resolve(this)?.renderCall ?? original.getCallRenderer.apply(this, args));
	};
	routed.getResultRenderer = function (this: ToolRow, ...args) {
		return changed(this, "result", resolve(this)?.renderResult ?? original.getResultRenderer.apply(this, args));
	};
	routed.getRenderShell = function (this: ToolRow, ...args) {
		return resolve(this) ? "self" : original.getRenderShell.apply(this, args);
	};
	routed.hasRendererDefinition = function (this: ToolRow, ...args) {
		return resolve(this) ? true : original.hasRendererDefinition.apply(this, args);
	};
	Object.defineProperty(prototype, PATCHED_KEY, { value: true });
	return true;
}

/** The fields of Pi's tool row that its self-rendered shell reads; Pi's types mark them private. */
interface SelfRenderedRow {
	argsPending: boolean;
	hideComponent: boolean;
	imageComponents: readonly unknown[];
	selfRenderContainer: { render(width: number): readonly string[] };
	selfRenderHeight: number;
	getRenderShell(): string;
	hasRendererDefinition(): boolean;
}

const selfRenderedLines = new WeakMap<object, { content: readonly string[]; lines: string[] }>();

/**
 * Every row with compact renderers uses Pi's "self" shell, which copies the content lines into a new array on
 * every frame, so the chat compares each row line by line. This returns the same copy while the content is the
 * same array. Rows with images, pending arguments, or hidden rows keep Pi's own path. Hooked before the patch
 * guard, so it also installs on a /reload.
 */
function cacheSelfRenderedRows(prototype: object): void {
	hookMethod(prototype, "render", "custom.selfRenderCache", (self: SelfRenderedRow, args, original) => {
		if (self.argsPending || self.hideComponent || self.imageComponents.length > 0
			|| !self.hasRendererDefinition() || self.getRenderShell() !== "self")
			return original.apply(self, args);

		const content = self.selfRenderContainer.render(args[0] as number);
		self.selfRenderHeight = content.length;
		if (content.length === 0) return [];

		let cached = selfRenderedLines.get(self);
		if (cached?.content !== content) {
			const lines = [""];
			// Appended in a loop like Pi does: spreading huge outputs exceeds V8's argument limit
			for (const line of content) lines.push(line);
			cached = { content, lines };
			selfRenderedLines.set(self, cached);
		}
		return cached.lines;
	});
}

export function installToolRowPatch(): boolean {
	return patchToolRows(ToolExecutionComponent?.prototype);
}
