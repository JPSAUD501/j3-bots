// SPDX-License-Identifier: AGPL-3.0-or-later
import { motion } from "@j3-bots/design-tokens";
import { useEffect, useEffectEvent, useState } from "react";

/** How long a notice stays: long enough to read twice. */
const SHOWN_FOR = 6000;

/** A short sentence. */
export interface Notice {
  readonly id: number;
  readonly text: string;
}

/**
 * A short sentence about something that just happened out of view, such as
 * a file that could not be opened or a fresh start done. It goes by itself,
 * and asks nothing of the operator: what they can act on stays where they
 * act, until they do. The region is always there, so each new notice is
 * announced once. It sits at the top, clear of the composer however tall that
 * grows, drops in on `pop` and lifts away on the quicker `out` ease, as the
 * next one drops in when there is one.
 */
export function Toast({ notice, onDone }: { notice: Notice | null; onDone: () => void }) {
  // The one shown, last, and any before it still on their way out.
  const [drawn, setDrawn] = useState<ReadonlyArray<Notice>>([]);
  if (notice !== null && drawn.at(-1)?.id !== notice.id) setDrawn([...drawn, notice]);
  return (
    // `aria-live` keeps the region heard while a modal hides the rest of the
    // page from assistive tech: Base UI leaves out every `[aria-live]` element.
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-4 top-[calc(max(var(--inset-top),var(--controls-height))+--spacing(3))] z-50 grid items-start justify-items-center"
    >
      {drawn.map(({ id, text }) => (
        <Shown
          key={id}
          text={text}
          leaving={id !== notice?.id}
          onDone={onDone}
          onGone={() => setDrawn((kept) => kept.filter((one) => one.id !== id))}
        />
      ))}
    </div>
  );
}

function Shown({
  text,
  leaving,
  onDone,
  onGone,
}: {
  text: string;
  leaving: boolean;
  /** It has been shown for long enough. */
  onDone: () => void;
  /** It has left, and is no longer drawn. */
  onGone: () => void;
}) {
  // The notice keeps its time, however often these are new functions.
  const next = useEffectEvent(leaving ? onGone : onDone);
  useEffect(() => {
    const timer = window.setTimeout(next, leaving ? motion.state : SHOWN_FOR);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  return (
    <p
      aria-hidden={leaving}
      data-leaving={leaving ? "" : undefined}
      className="max-w-sm rounded-lg bg-foreground px-4 py-2.5 text-sm text-background shadow-overlay transition-[opacity,translate,scale] duration-(--duration-pop) ease-pop [grid-area:1/1] data-leaving:-translate-y-2 data-leaving:scale-98 data-leaving:opacity-0 data-leaving:duration-(--duration-state) data-leaving:ease-out starting:-translate-y-3 starting:scale-96 starting:opacity-0"
    >
      {text}
    </p>
  );
}
