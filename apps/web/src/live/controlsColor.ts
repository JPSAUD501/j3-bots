// SPDX-License-Identifier: AGPL-3.0-or-later

// Which text color the window's controls take for their symbols, from the
// colors the page draws under them (`windowControls.ts`).

/** A color's red, green, blue and alpha, 0 to 255. */
export type Channels = readonly [number, number, number, number];

/** `top` drawn over `below`, an opaque color. */
export const over = (top: Channels, below: Channels): Channels => {
  const alpha = top[3] / 255;
  const mix = (channel: 0 | 1 | 2) =>
    Math.round(top[channel] * alpha + below[channel] * (1 - alpha));
  return [mix(0), mix(1), mix(2), 255];
};

/** WCAG's relative luminance of an opaque color. */
const luminance = ([red, green, blue]: Channels) => {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

/** WCAG's contrast ratio of two opaque colors, 1 to 21. */
const contrast = (one: Channels, other: Channels) => {
  const [a, b] = [luminance(one), luminance(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

/** The contrast a symbol needs on what lies under it, as WCAG asks of an icon. */
const READABLE = 3;

/**
 * Which of `texts`, in the order they are preferred, reads on `shown`, the
 * opaque color under the controls: the first with the contrast an icon needs,
 * or else the one with the most. A text that could not be read counts for none.
 */
export function readableOn(texts: ReadonlyArray<Channels | null>, shown: Channels): number {
  let best: { readonly index: number; readonly ratio: number } | null = null;
  for (const [index, text] of texts.entries()) {
    if (text === null) continue;
    const ratio = contrast(over(text, shown), shown);
    if (ratio >= READABLE) return index;
    if (best === null || ratio > best.ratio) best = { index, ratio };
  }
  return best?.index ?? 0;
}
