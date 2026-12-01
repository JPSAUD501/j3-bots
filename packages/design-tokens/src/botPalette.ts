// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The bot palette: the twelve colors a bot's body takes, and the colors of
 * its eye. docs/design/design-language.md, "Bot palette", gives the reasoning.
 *
 * Every body color reaches 3:1 against each canvas of its theme (background,
 * surface, sidebar and muted), so a silhouette always reads as a shape, and
 * against `avatar-ink`, what the interface draws over a bot's color. Light
 * values sit darker than the dark ones for that reason. Hues are spread so
 * every pair stays apart for typical vision; under simulated color vision
 * deficiency some pairs come close, which the silhouette covers: no two of
 * the first twelve bots the server names share a shape (`avatarCast`).
 */
import { hexColor, mixOklab, parseColor, washedOut } from "./color.ts";
import type { BotColor } from "./names.ts";
import { type Palette, stockPalette, type Themed } from "./tokens.ts";

const themed = (light: string, dark: string): Themed => ({ light, dark });

export const botPalette = {
  tomato: themed("oklch(0.615 0.2 24)", "oklch(0.665 0.21 28)"),
  tangerine: themed("oklch(0.635 0.162 50)", "oklch(0.745 0.172 52)"),
  honey: themed("oklch(0.62 0.126 84)", "oklch(0.825 0.16 86)"),
  lime: themed("oklch(0.61 0.147 122)", "oklch(0.795 0.19 128)"),
  mint: themed("oklch(0.605 0.13 160)", "oklch(0.755 0.15 162)"),
  teal: themed("oklch(0.56 0.094 199)", "oklch(0.685 0.116 200)"),
  sky: themed("oklch(0.615 0.131 236)", "oklch(0.725 0.14 236)"),
  cobalt: themed("oklch(0.52 0.21 264)", "oklch(0.575 0.21 262)"),
  iris: themed("oklch(0.58 0.21 294)", "oklch(0.625 0.21 291)"),
  orchid: themed("oklch(0.645 0.21 320)", "oklch(0.685 0.21 326)"),
  rose: themed("oklch(0.645 0.19 354)", "oklch(0.705 0.19 357)"),
  slate: themed("oklch(0.5 0.03 262)", "oklch(0.595 0.035 262)"),
} as const satisfies Record<BotColor, Themed>;

/**
 * How strongly a bot's color tints its bubbles over the canvas: more in the
 * dark theme, where a light tint would vanish.
 */
export const botBubbleTint = { light: 0.11, dark: 0.28 } as const satisfies Record<
  keyof Themed,
  number
>;

/**
 * A bot's bubbles: a tint of its color over the canvas. Derived from
 * `botPalette`, so every color there has its bubble.
 */
export const botBubble = (color: BotColor): Themed => ({
  light: botBubbleIn(color, stockPalette("light"), "light"),
  dark: botBubbleIn(color, stockPalette("dark"), "dark"),
});

/** A bot's bubble in one appearance of a theme: its color tinted over that theme's canvas. */
export const botBubbleIn = (color: BotColor, palette: Palette, appearance: keyof Themed): string =>
  mixOklab(botPalette[color][appearance], palette.background, botBubbleTint[appearance]);

/**
 * How strongly a bot's color washes the row of a routine's step it is doing
 * now (decision 0080): over the card's surface, more in the dark theme.
 */
export const trackLitTint = { light: 0.08, dark: 0.18 } as const satisfies Record<
  keyof Themed,
  number
>;

/** The row of a routine's step a bot is doing now: its color over the card's surface. */
export const botTrackLit = (color: BotColor): Themed => ({
  light: botTrackLitIn(color, stockPalette("light"), "light"),
  dark: botTrackLitIn(color, stockPalette("dark"), "dark"),
});

/** The lit row of a routine's step in one appearance of a theme, over its card's surface. */
export const botTrackLitIn = (
  color: BotColor,
  palette: Palette,
  appearance: keyof Themed,
): string => mixOklab(botPalette[color][appearance], palette.surface, trackLitTint[appearance]);

/**
 * How much of a bot's color one of its little ones keeps in its body: the
 * rest is white, so it is the bot's color made lighter in both themes. Its
 * rim stays the bot's own color, which is what keeps its silhouette 3:1
 * against every canvas.
 */
export const littleTint = { light: 0.46, dark: 0.58 } as const satisfies Record<
  keyof Themed,
  number
>;

/** A little one's body: its bot's color, lighter. Derived from `botPalette`. */
export const botLittle = (color: BotColor): Themed => ({
  light: mixOklab(botPalette[color].light, "#ffffff", littleTint.light),
  dark: mixOklab(botPalette[color].dark, "#ffffff", littleTint.dark),
});

/**
 * A little one that could not finish: its body and its rim without color,
 * whichever bot it came out of. The rim keeps 3:1 against every canvas, and
 * the body 3:1 under the eye's white, which draws its shut eye.
 */
export const littleFailed = {
  body: themed("#8e8e96", "#4a4a52"),
  rim: themed("#6a6a73", "#7a7a84"),
} as const;

/**
 * A little one's body and rim in `theme` as `#rrggbb`, for a renderer that
 * takes no CSS color.
 */
export const littleColors = (
  color: BotColor,
  theme: keyof Themed,
  failed: boolean,
): { readonly body: string; readonly rim: string } =>
  failed
    ? { body: littleFailed.body[theme], rim: littleFailed.rim[theme] }
    : { body: hexColor(botLittle(color)[theme]), rim: hexColor(botPalette[color][theme]) };

/** The warm white of a lamp on a dark canvas: the web's `--row-lamp` and `--stage-lamp`. */
const warmLamp = "oklch(0.97 0.04 85)";

/**
 * The light a row new to the roster comes up in, in `theme`, as `#rrggbb`, as
 * the web's `.row-light` mixes it: on a light canvas all of it is the bot's
 * own color (`spot`, a bot's `botPalette` color or the foreground for a room
 * with no face); on a dark one the lamp is warm white and the beam takes 30%
 * of the bot's color into it.
 */
export const rowLightColors = (
  spot: string,
  theme: keyof Themed,
): { readonly spot: string; readonly lamp: string; readonly beam: string } => {
  const lamp = theme === "dark" ? warmLamp : spot;
  return { spot: hexColor(spot), lamp: hexColor(lamp), beam: hexColor(mixOklab(spot, lamp, 0.3)) };
};

/**
 * The eye, the same in both themes: a white lens and a near-black pupil,
 * which keep 18:1 between them on any body. The glint is the eye's white.
 * The blush under it is a warm pink, drawn at most `blushOpacity` strong so
 * it tints whatever body it is on rather than covering it.
 */
export const avatarEye = {
  lens: "#ffffff",
  pupil: "#141418",
  blush: "#ff6f8e",
  blushOpacity: 0.6,
} as const;

/**
 * A bot's body color in `theme` as `#rrggbb`, for a renderer that takes no CSS
 * color: as it is, or nearly greyed out while the bot shows asleep.
 */
export const avatarBodyColor = (color: BotColor, theme: keyof Themed, asleep: boolean): string => {
  const value = botPalette[color][theme];
  return asleep ? hexColor(washedOut(parseColor(value))) : hexColor(value);
};
