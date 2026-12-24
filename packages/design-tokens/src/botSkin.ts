// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What is made of the bot itself, as Helping Hand's bar is: a surface in the
 * bot's color with words and buttons on it. It lies over other apps, so the
 * color is its light value whatever the theme, as in `speech.ts`.
 */
import { botPalette } from "./botPalette.ts";
import { contrastRatio, oklchText, parseColor, toOklch } from "./color.ts";
import type { BotColor } from "./names.ts";

export interface BotSkin {
  readonly fill: string;
  /** Words, icons and solid buttons on the fill; on a solid button the fill is the ink. */
  readonly ink: string;
  /** A quiet button: a darker fill, sunk into it, or a lighter one where the ink would not read on that. */
  readonly soft: string;
}

const WHITE = "#ffffff";
/** Near black: some colors read worse than 4.5:1 with a lighter one. */
const BLACK = "#030304";
/** What words need against what is behind them (WCAG 2.2 AA). */
const READS = 4.5;
/** How far a quiet button's lightness is from the fill's, in OKLCH: darker, and lighter where it must be. */
const SOFT = 0.05;

const reads = (ink: string, on: string) => contrastRatio(parseColor(ink), parseColor(on)) >= READS;

/** White where it reads on the bot's color, black elsewhere: every color takes one of the two. */
export const botSkin = (color: BotColor): BotSkin => {
  const fill = botPalette[color].light;
  const ink = reads(WHITE, fill) ? WHITE : BLACK;
  const { l, c, h } = toOklch(fill);
  const darker = oklchText({ l: l - SOFT, c, h });
  const soft = reads(ink, darker) ? darker : oklchText({ l: l + SOFT, c, h });
  return { fill, ink, soft };
};
