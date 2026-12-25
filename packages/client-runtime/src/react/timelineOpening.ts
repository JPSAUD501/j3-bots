// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a React hook, which runs on the platform's timers, outside any Effect program.
import { motion } from "@j3-bots/design-tokens";
import { useEffect, useState } from "react";

/** How long a conversation may take to be read before its shape shows, in ms, as any skeleton's. */
const QUICK = 150;

/**
 * How long the shape holds, in ms, before it fades out over what comes in its
 * place. Without it both are faint at once, and the conversation blinks.
 */
export const SHAPE_HOLD = 100;

/** How a conversation stands as it opens. */
type TimelineOpening =
  /** Not read yet, for so short a time that nothing says so. */
  | "blank"
  /** Still not read after a moment: the shape of its bubbles holds the place. */
  | "shape"
  /** What it holds is here and plays the opening motion, as the shape over it fades out. */
  | "giving-way"
  /** What it holds is here. The opening motion plays on it as this, or `giving-way`, begins. */
  | "open";

/**
 * How a conversation opens, decided the same in every client: one that is
 * `read` at once opens on that very render, and one that takes a moment shows
 * its shape until it is, over anything sent meanwhile. Once open it stays so.
 * Mount one per conversation.
 */
export function useTimelineOpening(read: boolean): TimelineOpening {
  const [kept, setKept] = useState<TimelineOpening>(read ? "open" : "blank");
  // Derived during render, as React allows, so the motion starts with the first rows drawn.
  const opening =
    read && kept === "blank" ? "open" : read && kept === "shape" ? "giving-way" : kept;
  if (opening !== kept) setKept(opening);
  useEffect(() => {
    if (opening !== "blank" && opening !== "giving-way") return;
    const timer = setTimeout(
      () => setKept(opening === "blank" ? "shape" : "open"),
      opening === "blank" ? QUICK : SHAPE_HOLD + motion.state,
    );
    return () => clearTimeout(timer);
  }, [opening]);
  return opening;
}
