// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * J3 Bots' design tokens: the single source for every client's colors, type,
 * space, shape, motion and layout. The web stylesheet (`web.ts`) and the
 * mobile app's Uniwind theme (`uniwind.ts`) are generated from this file.
 *
 * Colors are `#rrggbb` or `oklch(L C H)`, optionally with `/ alpha`. The
 * reasoning behind the values is in docs/design/design-language.md.
 */
import { mixOklab } from "./color.ts";

export interface Themed {
  readonly light: string;
  readonly dark: string;
}

const themed = (light: string, dark: string): Themed => ({ light, dark });

/**
 * The tone each state's surface is mixed from, and how much of it goes over
 * the canvas: a theme mixes it over its own canvas (theme.ts), so the
 * surface follows the canvas and keeps the state's hue.
 */
export const STATE_SURFACE_TONES = {
  "waiting-surface": {
    light: { tone: "oklch(0.9 0.12 85)", share: 0.25 },
    dark: { tone: "oklch(0.7 0.15 70)", share: 0.3 },
  },
  "blocked-surface": {
    light: { tone: "oklch(0.9 0.06 20)", share: 0.25 },
    dark: { tone: "oklch(0.8 0.2 25)", share: 0.25 },
  },
} as const;

const stateSurface = (role: keyof typeof STATE_SURFACE_TONES, canvas: Themed): Themed => {
  const { light, dark } = STATE_SURFACE_TONES[role];
  return themed(
    mixOklab(light.tone, canvas.light, light.share),
    mixOklab(dark.tone, canvas.dark, dark.share),
  );
};

const background = themed("#ffffff", "#121214");
const sidebar = themed("#f6f6f7", "#0e0e10");
const muted = themed("#f0f0f2", "#28282c");

/**
 * Interface colors: near-monochrome chrome on a soft charcoal dark canvas,
 * whose cards, bubbles and composer sit a step lighter than the ground. Color
 * on screen belongs to the bots and to state; the focus ring, links and the
 * primary action are the text color. The true-black look is the built-in
 * Black theme (builtInThemes.ts).
 */
export const colors = {
  background,
  /** Cards, popovers, dialogs, sheets, the composer. */
  surface: themed("#ffffff", "#212124"),
  sidebar,
  /** A quiet filled control, a field, and the selection fill of a row. */
  muted,
  /** The hover fill of a row in the sidebar: most of the way from `sidebar` to `muted`, so selection stays a step stronger. */
  "row-hover": themed(
    mixOklab(muted.light, sidebar.light, 0.55),
    mixOklab(muted.dark, sidebar.dark, 0.55),
  ),
  /** The hover fill of a control that is already `muted`. */
  "muted-strong": themed("#e5e5e9", "#323237"),
  border: themed("#e8e8ec", "oklch(1 0 0 / 0.09)"),
  /** Borders of outline controls and fields, a step stronger than `border`. */
  input: themed("#d4d4da", "oklch(1 0 0 / 0.15)"),
  foreground: themed("#101012", "#f5f5f6"),
  "muted-foreground": themed("#5f5f69", "#a3a3ad"),
  "bubble-operator": themed("#101012", "#2f2f35"),
  "bubble-operator-foreground": themed("#ffffff", "#f5f5f6"),
  "bubble-bot": themed("#f0f0f2", "#1c1c1f"),
  "bubble-bot-foreground": themed("#101012", "#f5f5f6"),
  /** Inline code and code blocks, laid over whatever they sit on. */
  "code-background": themed("oklch(0 0 0 / 0.055)", "oklch(1 0 0 / 0.07)"),
  /** Focus rings, links, unread, the primary action: the text color, so the chrome stays monochrome. */
  accent: themed("#101012", "#f5f5f6"),
  "accent-foreground": themed("#ffffff", "#0a0a0b"),
  /** A bot needs the operator: a question or an approval. */
  waiting: themed("oklch(0.52 0.12 65)", "oklch(0.82 0.15 80)"),
  "waiting-surface": stateSurface("waiting-surface", background),
  /** A turn cannot continue, and destructive actions. */
  blocked: themed("oklch(0.53 0.2 27)", "oklch(0.72 0.17 25)"),
  "blocked-surface": stateSurface("blocked-surface", background),
  success: themed("oklch(0.52 0.12 160)", "oklch(0.78 0.14 160)"),
  /**
   * The track of a switch that is on. Darker than `success` in dark, where the
   * light thumb needs 3:1 against it.
   */
  "control-on": themed("oklch(0.52 0.12 160)", "oklch(0.6 0.13 160)"),
  /** The track of a switch that is off: a boundary of 3:1 against every canvas. */
  "control-off": themed("#82828a", "#7a7a82"),
  /** The thumb of a switch, light in both themes, drawn inside its track. */
  "control-thumb": themed("#ffffff", "#f5f5f6"),
  /** Marks drawn over a bot's color, such as the composer's send arrow on the conversation's tint. */
  "avatar-ink": themed("#ffffff", "#0b0b0c"),
  /** The thumb of every scrollbar, thin and laid over whatever scrolls. */
  scrollbar: themed("oklch(0 0 0 / 0.22)", "oklch(1 0 0 / 0.22)"),
  /** Behind sheets and dialogs. */
  scrim: themed("oklch(0 0 0 / 0.3)", "oklch(0 0 0 / 0.62)"),
  /**
   * The shadow on the floor under a large bot avatar: black, stronger in the
   * dark, where a shadow barely shows.
   */
  "avatar-floor": themed("oklch(0 0 0 / 0.14)", "oklch(0 0 0 / 0.42)"),
  /** The sparkles a bot's laugh throws off its top: a warm gold, lighter in the dark. */
  "avatar-sparkle": themed("oklch(0.72 0.15 80)", "oklch(0.86 0.14 88)"),
  /**
   * The image viewer's canvas, black in both themes, as an image is seen best
   * against it.
   */
  viewer: themed("#000000", "#000000"),
  /** The viewer's bar, laid over the image. */
  "viewer-bar": themed("oklch(0 0 0 / 0.6)", "oklch(0 0 0 / 0.6)"),
  /** Text and icons on the viewer. */
  "viewer-foreground": themed("#ffffff", "#ffffff"),
  /** A quieter line on the viewer, such as the image still loading. */
  "viewer-muted-foreground": themed("oklch(1 0 0 / 0.75)", "oklch(1 0 0 / 0.75)"),
  /** A button on the viewer under the pointer or a press. */
  "viewer-pressed": themed("oklch(1 0 0 / 0.15)", "oklch(1 0 0 / 0.15)"),
} as const satisfies Record<string, Themed>;

/**
 * The two shadows of what lies over other apps, as a box's and as a shape's: a
 * line that parts it from a page of its own color, and a soft one that lifts
 * it. A shape's shadow is given by its deviation, which is half a box's blur.
 */
export const floating = {
  box: "0 0 1.4px rgb(0 0 0 / 0.45), 0 4px 14px rgb(0 0 0 / 0.26)",
  shape: "drop-shadow(0 0 0.7px rgb(0 0 0 / 0.45)) drop-shadow(0 4px 7px rgb(0 0 0 / 0.26))",
} as const;

/**
 * Elevation, for what lies over other content: popovers, dialogs, sheets. On
 * a dark canvas a shadow barely shows, so the dark theme adds a faint outline
 * to it.
 */
export const shadows = {
  /** A card or a field that sits a little above the page. */
  raised: themed("0 1px 2px oklch(0 0 0 / 0.04)", "none"),
  /** Popovers, menus, dialogs and sheets. */
  overlay: themed(
    "0 12px 32px -8px oklch(0 0 0 / 0.18), 0 2px 6px oklch(0 0 0 / 0.06)",
    "0 12px 32px -8px oklch(0 0 0 / 0.8), 0 0 0 1px oklch(1 0 0 / 0.07)",
  ),
  /**
   * A roster row lifted off the list while it travels to its new place. In
   * `rgba()` with units on every length, so Android's `boxShadow` draws the same.
   */
  lift: themed(
    "0px 6px 16px -6px rgba(0, 0, 0, 0.22), 0px 1px 3px 0px rgba(0, 0, 0, 0.08)",
    "0px 6px 16px -6px rgba(0, 0, 0, 0.9), 0px 0px 0px 1px rgba(255, 255, 255, 0.09)",
  ),
  /** What lies over other apps, the same in both themes, as what is under it follows neither. */
  floating: themed(floating.box, floating.box),
  /** A switch's thumb, lifted off its track. */
  thumb: themed(
    "0 1px 3px oklch(0 0 0 / 0.2), 0 0 0 0.5px oklch(0 0 0 / 0.06)",
    "0 1px 3px oklch(0 0 0 / 0.5)",
  ),
} as const satisfies Record<string, Themed>;

export type ColorRole = keyof typeof colors;

const COLOR_ROLES = Object.keys(colors) as ReadonlyArray<ColorRole>;

/** Every color role of one appearance: the stock tokens', or a theme's (theme.ts). */
export type Palette = Readonly<Record<ColorRole, string>>;

/** Every color role of one appearance as the stock tokens give it: Palco's palette. */
export const stockPalette = (appearance: keyof Themed): Record<ColorRole, string> => {
  const palette: Partial<Record<ColorRole, string>> = {};
  for (const role of COLOR_ROLES) palette[role] = colors[role][appearance];
  return palette as Record<ColorRole, string>;
};

/**
 * The three faces J3 Bots bundles (`fonts/`, under the SIL Open Font License),
 * each with the platform's own as its fallback while it loads.
 */
export const fontFamilies = {
  /** Headings, names on a profile, the first run: Bricolage Grotesque, bold only. */
  display: "Bricolage Grotesque",
  /** Everything else that is read: Instrument Sans, regular, medium and semibold. */
  text: "Instrument Sans",
  /** Code, commands and the steps of a turn: JetBrains Mono, regular, without ligatures. */
  mono: "JetBrains Mono",
} as const;

export const fonts = {
  display: `"${fontFamilies.display}", "${fontFamilies.text}", system-ui, sans-serif`,
  sans: `"${fontFamilies.text}", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`,
  mono: `"${fontFamilies.mono}", ui-monospace, "SF Mono", Menlo, Consolas, monospace`,
} as const;

/** Each face's files in `fonts/`, by weight. */
export const fontFaces = [
  { family: fontFamilies.display, weight: 700, file: "BricolageGrotesque-Bold" },
  { family: fontFamilies.text, weight: 400, file: "InstrumentSans-Regular" },
  { family: fontFamilies.text, weight: 500, file: "InstrumentSans-Medium" },
  { family: fontFamilies.text, weight: 600, file: "InstrumentSans-SemiBold" },
  { family: fontFamilies.mono, weight: 400, file: "JetBrainsMono-Regular" },
] as const;

/** A size and its line height, in px (sp on Android). */
export interface TypeSize {
  readonly size: number;
  readonly lineHeight: number;
}

/**
 * A step of the type scale on each kind of screen: `pointer` where a mouse
 * leads, read close up, and `touch` on a phone, read at arm's length. A
 * client takes one set whole: Android always `touch`, the web `pointer`
 * unless its primary pointer is coarse.
 */
export interface TypeStep {
  readonly pointer: TypeSize;
  readonly touch: TypeSize;
}

const step = (pointer: TypeSize, touch: TypeSize = pointer): TypeStep => ({ pointer, touch });

/**
 * The type scale. Each step stands for the same roles on both kinds of
 * screen, so a screen names a step once and reads well on either:
 *
 * - `2xs`: metadata, such as a time, a status, a time between messages.
 * - `xs`: small labels, notices, code inside a message.
 * - `sm`: secondary text, such as a roster row's line, a hint, a control.
 * - `base`: names, menu items, a row's title; message text on a pointer screen.
 * - `lg`: message text and the composer on a touch screen.
 *
 * From `xl` up the steps are headings, the same on both; from `2xl` up they
 * are for the display face. On touch, names and message text share one size
 * and differ in leading: a paragraph needs more room between lines than a
 * one-line name. docs/design/design-language.md has the reasoning.
 */
export const typeScale = {
  "2xs": step({ size: 12, lineHeight: 16 }, { size: 13, lineHeight: 18 }),
  xs: step({ size: 13, lineHeight: 18 }, { size: 14, lineHeight: 20 }),
  sm: step({ size: 14, lineHeight: 20 }, { size: 16, lineHeight: 22 }),
  base: step({ size: 15, lineHeight: 22 }, { size: 17, lineHeight: 22 }),
  lg: step({ size: 16, lineHeight: 24 }, { size: 17, lineHeight: 24 }),
  xl: step({ size: 20, lineHeight: 26 }),
  "2xl": step({ size: 24, lineHeight: 28 }),
  "3xl": step({ size: 30, lineHeight: 34 }),
  "4xl": step({ size: 40, lineHeight: 42 }),
} as const satisfies Record<string, TypeStep>;

export type TypeInput = keyof TypeStep;

/** The display face is set tight: its letter spacing, in em. */
export const displayTracking = -0.035;

/** Every spacing value is a multiple of this, in px. */
export const spacingUnit = 4;

/** Corner radii in px. Soft and round: buttons are pills, cards and dialogs well rounded. */
export const radii = {
  /** Badges, a key cap, a checkbox, the tightened corner of a bubble. */
  sm: 6,
  /**
   * A block inside a bubble, such as the message it replies to: the bubble's
   * radius less its padding, so the two corners run parallel.
   */
  inset: 10,
  /** Fields, menu rows, the search field, small tiles. */
  md: 12,
  /** Roster rows, popovers, menus, cards. */
  lg: 16,
  /** Dialogs. */
  xl: 20,
  /** The top corners of a sheet that rises from the bottom of a phone. */
  sheet: 28,
  /** Bubbles and the cards in a conversation. */
  bubble: 18,
  /** The composer: a rounded rectangle at any height, never a pill. */
  composer: 22,
  /** Buttons, switches, chips. */
  pill: 9999,
} as const;

/**
 * Durations in ms, for what is not a spring: a color or opacity change. Moves
 * use `springs` (springs.ts).
 */
export const motion = {
  /** Hover and press color feedback. */
  fast: 150,
  /** A change of state's color or opacity, played once. */
  state: 200,
  /** A scrim or a larger fade. */
  slow: 300,
  /**
   * One line of status giving way to the next, on `eases.out`: the old line
   * leaves upward as the new one rises in.
   */
  swap: 260,
} as const;

/**
 * When a bot's card comes and goes (decision 0102), in ms. `rest`: how long
 * the pointer stays still on a bot's face or name before the card opens,
 * counted again each time it moves, so passing over a list opens nothing.
 * `focus`: how long keyboard focus rests on it. `close`: how long after the
 * pointer leaves both, so it can cross the gap to the card. `switch`: another
 * bot's card, while one is open, counted from when the pointer stops too.
 */
export const cardTiming = {
  rest: 700,
  focus: 500,
  close: 250,
  switch: 150,
} as const;

/** In px. */
export const layout = {
  rosterWidth: 304,
  /** The roster folded to its faces, beside the conversation. */
  railWidth: 72,
  detailsWidth: 320,
  /** Maximum width of the conversation's text column. */
  textColumn: 720,
  /** A roster row at its least: its avatar with 8 px above and below. */
  rowHeight: { pointer: 64, touch: 68 },
  /** A roster row's avatar, about three quarters of the row's least height. */
  rosterAvatar: { pointer: 48, touch: 52 },
  /** The face beside the last bubble of a speaker's run, where several bots speak. */
  speakerFace: { pointer: 32, touch: 36 },
  /** A conversation header's avatar, as tall as the name and title beside it. */
  headerAvatar: 36,
  /** A button's or a field's height: compact for a mouse, the touch target on a touch screen. */
  controlHeight: { pointer: 36, touch: 44 },
  /** Minimum touch target. */
  touchTarget: 44,
  /**
   * Widest a bubble or a card in the timeline grows; on narrow columns they
   * keep a share of it free, so the two sides of a conversation stay apart. A
   * bubble stops at about 65 characters a line; a card, which holds tables
   * and forms, goes wider.
   */
  entryWidth: { bubbleMax: 480, cardMax: 576, bubbleShare: 0.85, cardShare: 0.92 },
  /**
   * What floats over the interface, by what it holds: `sm` a question with
   * two answers, `md` a short form, `lg` a list or a longer form, `xl` a page
   * read or browsed in place. A dialog or sheet keeps `overlayPadding` inside
   * its edges, a header `overlayHeader` tall, and stays `overlayMargin` clear
   * of the window's top and bottom; it is only as tall as what it holds.
   */
  dialogWidth: { sm: 384, md: 448, lg: 512, xl: 720 },
  overlayPadding: 20,
  overlayHeader: 48,
  overlayMargin: 48,
  /** The most of the screen's height a bottom sheet takes on a phone. */
  sheetMaxShare: 0.9,
  /** The composer grows with its text up to this height, then scrolls. */
  composerMaxHeight: 240,
  /** Below `tablet` one region shows at a time; from `wide` the details pane sits beside the conversation. */
  breakpoints: { tablet: 768, wide: 1200 },
} as const;
