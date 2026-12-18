/**
 * Busy bar: a short line in one hue, with a glow gliding back and forth along it.
 */

import { type Color, colorToOkhsl, foregroundAnsi, okhslColor, type TerminalColorMode } from "@earendil-works/pi-tui";

const BAR = "━";
const BAR_WIDTH = 8;
// Milliseconds for the glow to go from one end to the other and back
const PERIOD_MS = 1800;
// Cells on each side of the glow center that are still lit
const GLOW_RADIUS = 4;
// Lowest glow strength, so the far cells keep a trace of the hue instead of vanishing into the background
const MIN_STRENGTH = 0.08;
// Glow strength at which a cell has exactly `color`; above it the cell goes past `color`, away from the background
const COLOR_STRENGTH = 0.6;
// Share of the way from `color`'s lightness to white (or black on light backgrounds) the glow center takes
const HIGHLIGHT = 0.55;
// Backgrounds above this OKHSL lightness count as light, so the highlight goes darker instead of lighter
const LIGHT_BACKGROUND_LIGHTNESS = 0.5;

/**
 * Draws the bar in `color`'s hue, with only the lightness changing: the far cells melt into `background`, the
 * cells near the glow reach `color`, and the glow center goes past it, away from `background`.
 * The glow position comes from the clock, so every render shows the current frame.
 */
export function renderBusyBar(color: Color, background: Color, mode: TerminalColorMode): string {
	const { h, s, l } = colorToOkhsl(color);
	const backgroundLightness = colorToOkhsl(background).l;
	const highlight = l + ((backgroundLightness > LIGHT_BACKGROUND_LIGHTNESS ? 0 : 1) - l) * HIGHLIGHT;
	// Eased so the glow slows down at each end
	const center = ((1 - Math.cos((2 * Math.PI * (Date.now() % PERIOD_MS)) / PERIOD_MS)) / 2) * (BAR_WIDTH - 1);

	let bar = "";
	for (let index = 0; index < BAR_WIDTH; index++) {
		const distance = Math.min(1, Math.abs(index - center) / GLOW_RADIUS);
		const strength = Math.max(MIN_STRENGTH, (1 + Math.cos(Math.PI * distance)) / 2);
		const lightness = strength < COLOR_STRENGTH
			? backgroundLightness + (l - backgroundLightness) * (strength / COLOR_STRENGTH)
			: l + (highlight - l) * ((strength - COLOR_STRENGTH) / (1 - COLOR_STRENGTH));
		bar += foregroundAnsi(okhslColor(h, s, lightness), mode) + BAR;
	}

	return `${bar}\x1b[39m`;
}
