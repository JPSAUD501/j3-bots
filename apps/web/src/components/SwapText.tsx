// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { cn } from "../lib/cn";
import { reducedMotion } from "../lib/motion";

interface Line {
  readonly key: number;
  readonly text: string;
  /** It came after the first: it rises in. */
  readonly rising: boolean;
  /** A newer line took its place: it leaves upward, then goes. */
  readonly leaving: boolean;
  readonly wraps: boolean;
}

/**
 * One line of status that changes in place: the old line leaves upward as the
 * new one rises in, on `--duration-swap` and the `out` ease. The first line,
 * and every line under reduced motion, shows as it is. Only the current line
 * reaches assistive technology. The line keeps one line's height and cuts
 * what does not fit with an ellipsis; one that `wraps` takes up to three, for
 * what the person must read whole. Where it `hugs`, it takes the new line's
 * width at once, and the old one leaves over what is beside it.
 */
export function SwapText({
  text,
  hugs = false,
  wraps = false,
  className,
}: {
  readonly text: string;
  readonly hugs?: boolean;
  /** As `text` came: one that leaves keeps its own. */
  readonly wraps?: boolean;
  readonly className?: string;
}) {
  const [state, setState] = useState<{
    readonly text: string;
    readonly lines: ReadonlyArray<Line>;
  }>(() => ({ text, lines: [{ key: 0, text, rising: false, leaving: false, wraps }] }));
  if (state.text !== text) {
    const key = (state.lines.at(-1)?.key ?? 0) + 1;
    const next: Line = { key, text, rising: true, leaving: false, wraps };
    setState({
      text,
      lines: reducedMotion()
        ? [{ ...next, rising: false }]
        : [
            ...state.lines
              .filter((line) => !line.leaving)
              .map((line) => ({ ...line, leaving: true })),
            next,
          ],
    });
  }
  const gone = (key: number) =>
    setState((current) => ({
      ...current,
      lines: current.lines.filter((line) => line.key !== key),
    }));
  return (
    <span
      className={cn(
        "inline-grid max-w-full align-bottom",
        hugs ? "relative" : "overflow-hidden",
        className,
      )}
    >
      {state.lines.map((line) => (
        <span
          key={line.key}
          aria-hidden={line.leaving || undefined}
          onAnimationEnd={line.leaving ? () => gone(line.key) : undefined}
          className={cn(
            "col-start-1 row-start-1",
            line.wraps ? "line-clamp-3 text-balance" : "truncate",
            line.leaving ? "swap-out" : line.rising && "swap-in",
            line.leaving && hugs && "absolute start-0 top-0 max-w-[inherit]",
          )}
        >
          {line.text}
        </span>
      ))}
    </span>
  );
}
