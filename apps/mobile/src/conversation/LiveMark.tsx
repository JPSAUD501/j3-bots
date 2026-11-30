// SPDX-License-Identifier: AGPL-3.0-or-later
import { View } from "react-native";
import { useReducedMotion, useStep } from "../motion.ts";

/**
 * A small dot that breathes while something runs, stepped: 8 changes in
 * 1.4 s, so it never repaints every frame; still under reduced motion.
 */
export function LiveMark() {
  const reduced = useReducedMotion();
  const step = useStep(1400, 8, !reduced);
  // 0 at rest, 1 at the breath's deepest, halfway through.
  const depth = 1 - Math.abs(step - 4) / 4;
  return (
    <View
      style={{ opacity: 1 - 0.65 * depth, transform: [{ scale: 1 - 0.3 * depth }] }}
      className="size-1.5 rounded-pill bg-foreground/70"
    />
  );
}
