// SPDX-License-Identifier: AGPL-3.0-or-later
import { motion } from "@j3-bots/design-tokens";
import type { ReactNode } from "react";
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig } from "react-native-reanimated";
import { closing } from "../motion.ts";

const arriving = FadeIn.duration(motion.state);
const leaving = FadeOut.duration(motion.state);

/**
 * The rows of a list on a screen: one that goes fades away as the others close
 * up, and one that comes fades in as they make room. What was there as the
 * screen opened is simply there, and a screen that is left goes as it is.
 * What stands after them on the screen goes in `AfterRows`, to move with them.
 */
export function Rows<T>({
  items,
  keyOf,
  empty = null,
  children,
}: {
  readonly items: ReadonlyArray<T>;
  readonly keyOf: (item: T) => string;
  /** What says there are none. */
  readonly empty?: ReactNode;
  /** A row. */
  readonly children: (item: T) => ReactNode;
}) {
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      {items.map((item) => (
        <Animated.View key={keyOf(item)} entering={arriving} exiting={leaving} layout={closing}>
          {children(item)}
        </Animated.View>
      ))}
      {items.length === 0 && empty !== null && (
        <Animated.View key="empty" entering={arriving}>
          {empty}
        </Animated.View>
      )}
    </LayoutAnimationConfig>
  );
}

/** What stands after rows: it closes up to them as one goes, and makes room as one comes. */
export function AfterRows({ children }: { readonly children: ReactNode }) {
  return <Animated.View layout={closing}>{children}</Animated.View>;
}
