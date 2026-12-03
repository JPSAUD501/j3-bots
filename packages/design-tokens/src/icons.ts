// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The icon scale, in px on a pointer screen and dp on a touch screen. An icon
 * takes the step of the text it stands beside:
 *
 * - `2xs`: a mark inside a small disc or box, such as a checkbox's check.
 * - `xs`: beside `2xs` text, such as a time or a status.
 * - `sm`: beside `xs` and `sm` text, such as a card's lines or a chip.
 * - `md`: beside `base` text, such as a menu row or a button's label.
 * - `lg`: alone in a round button.
 * - `xl`: a screen's header and the mark of an empty or failed state.
 * - `2xl`: a large mark standing in for a picture, such as an extension's.
 *
 * docs/design/design-language.md has the reasoning.
 */
export const iconSizes = {
  "2xs": 10,
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
  xl: 24,
  "2xl": 32,
} as const;

export type IconSize = keyof typeof iconSizes;

/**
 * The width of an icon's line at each step, in px, whatever the size it is
 * drawn at. An icon drawn smaller does not thin out and one drawn larger does
 * not grow heavy: the line weighs about what a stem of the text beside it
 * does.
 */
export const iconStrokes = {
  "2xs": 1.5,
  xs: 1.25,
  sm: 1.5,
  md: 1.5,
  lg: 1.75,
  xl: 1.75,
  "2xl": 2,
} as const satisfies Record<IconSize, number>;
