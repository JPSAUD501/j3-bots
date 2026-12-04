// SPDX-License-Identifier: AGPL-3.0-or-later
import { type IconSize, iconSizes, iconStrokes, iconViewBox } from "@j3-bots/design-tokens";
import type { LucideIcon } from "lucide-react";

/** One drawing of the icon set, imported by name from `lucide-react`. */
export type IconGlyph = LucideIcon;

/**
 * An icon at a step of the icon scale, its line as wide as that step takes
 * (`iconStrokes`), in the text color around it, never squeezed by a row too
 * narrow for it, and moved as far as its shape needs to look centred
 * (`iconShifts`). `className` adds color, motion or a fill, never a size or a
 * nudge.
 *
 * Most icons stand beside the words that name them, or inside a control that
 * carries the name, and are hidden from screen readers. One that says
 * something alone, as a step's done mark, takes `label`.
 */
export function Icon({
  icon: Drawn,
  size = "md",
  className,
  label,
}: {
  readonly icon: IconGlyph;
  readonly size?: IconSize;
  readonly className?: string | undefined;
  readonly label?: string | undefined;
}) {
  return (
    <Drawn
      {...(label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
      size={iconSizes[size]}
      strokeWidth={iconStrokes[size]}
      absoluteStrokeWidth
      viewBox={iconViewBox(Drawn.displayName)}
      className={className === undefined ? "shrink-0" : `shrink-0 ${className}`}
    />
  );
}
