// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a React hook, which runs on the platform's timers, outside any Effect program.
import { motion } from "@j3-bots/design-tokens";
import { useEffect, useState } from "react";

/** How long a conversation may take to be read before its shape shows, in ms, as any skeleton's. */
const QUICK = 150;

/** How a conversation stands as it opens. */
type TimelineOpening =
  /** Nothing to show yet, for so short a time that nothing says so. */
  | "blank"
  /** Still nothing after a moment: the shape of its bubbles holds the place. */
  | "shape"
  /** Its rows are here and play the opening motion, as the shape over them fades out. */
  | "giving-way"
  /** Its rows are here. The opening motion plays on them as this, or `giving-way`, begins. */
  | "open";

/**
 * How a conversation opens, decided the same in every client: one there is
 * something to draw of at once opens on that very render, and one that takes
 * a moment shows its shape until there is. Once open it stays so. Mount one
 * per conversation.
 */
export function useTimelineOpening({
  read,
  rows,
}: {
  /** The conversation has been read, so what it shows is all there is. */
  readonly read: boolean;
  /** How many rows it draws: a message sent before it is read is one already. */
  readonly rows: number;
}): TimelineOpening {
  const drawn = read || rows > 0;
  const [kept, setKept] = useState<TimelineOpening>(drawn ? "open" : "blank");
  // Derived during render, as React allows, so the motion starts with the first rows drawn.
  const opening =
    drawn && kept === "blank" ? "open" : drawn && kept === "shape" ? "giving-way" : kept;
  if (opening !== kept) setKept(opening);
  useEffect(() => {
    if (opening !== "blank" && opening !== "giving-way") return;
    const timer = setTimeout(
      () => setKept(opening === "blank" ? "shape" : "open"),
      opening === "blank" ? QUICK : motion.state,
    );
    return () => clearTimeout(timer);
  }, [opening]);
  return opening;
}
