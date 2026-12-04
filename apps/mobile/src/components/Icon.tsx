// SPDX-License-Identifier: AGPL-3.0-or-later
import { type IconSize, iconSizes, iconStrokes, iconViewBox } from "@j3-bots/design-tokens";
import type { LucideIcon } from "lucide-react-native";
import { useColor } from "../theme.ts";

/** One drawing of the icon set, imported by name from `lucide-react-native`. */
export type IconGlyph = LucideIcon;

/**
 * An icon at a step of the icon scale, its line as wide as that step takes
 * (`iconStrokes`), moved as far as its shape needs to look centred
 * (`iconShifts`), in a theme color, hidden from screen readers: the control
 * around it carries the name. `color` is an `accent-` utility, as `useColor`
 * takes.
 */
export function Icon({
  icon: Drawn,
  color,
  size = "md",
  filled = false,
}: {
  readonly icon: IconGlyph;
  readonly color: string;
  readonly size?: IconSize;
  /** Fills the drawing too, as a Stop square. */
  readonly filled?: boolean;
}) {
  const resolved = useColor(color);
  return (
    <Drawn
      size={iconSizes[size]}
      strokeWidth={iconStrokes[size]}
      absoluteStrokeWidth
      viewBox={iconViewBox(Drawn.displayName)}
      color={resolved}
      fill={filled ? resolved : "none"}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
