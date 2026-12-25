// SPDX-License-Identifier: AGPL-3.0-or-later
import { motion } from "@j3-bots/design-tokens";
import { type ReactNode, useEffect, useState } from "react";
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig } from "react-native-reanimated";
import { closing } from "../motion.ts";

const arriving = FadeIn.duration(motion.state);
const leaving = FadeOut.duration(motion.state);
/** What says there are none, once the last row has gone. */
const emptied = FadeIn.duration(motion.state).delay(motion.state);

/**
 * The rows of a list on a screen: one that goes fades away as the others close
 * up, and one that comes fades in as they make room. What was there as the
 * screen opened is simply there. Reanimated lets a screen that is popped go as
 * it is by itself: its `skipExiting` would also stop a single row from fading.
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
    <LayoutAnimationConfig skipEntering>
      {items.map((item) => (
        <Animated.View key={keyOf(item)} entering={arriving} exiting={leaving} layout={closing}>
          {children(item)}
        </Animated.View>
      ))}
      {items.length === 0 && empty !== null && (
        <Animated.View key="empty" entering={emptied}>
          {empty}
        </Animated.View>
      )}
    </LayoutAnimationConfig>
  );
}

/**
 * What stands after rows: it closes up to them as one goes, and makes room as
 * one comes. The rows that come in place of their skeleton are all there at
 * once, so what is after them is too: it moves only once they are `read` and
 * drawn.
 */
export function AfterRows({
  read = true,
  children,
}: {
  readonly read?: boolean;
  readonly children: ReactNode;
}) {
  const [drawn, setDrawn] = useState(false);
  // Stored during render, as React allows for state derived from a previous render.
  if (!read && drawn) setDrawn(false);
  useEffect(() => {
    if (!read) return;
    // A frame on, since a transition set as the rows are drawn would still move what they placed.
    const frame = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(frame);
  }, [read]);
  return <Animated.View {...(read && drawn ? { layout: closing } : {})}>{children}</Animated.View>;
}
