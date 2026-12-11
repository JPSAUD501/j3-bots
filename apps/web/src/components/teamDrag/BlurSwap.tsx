// SPDX-License-Identifier: AGPL-3.0-or-later
import { teamMotion } from "@j3-bots/design-tokens";
import { type CSSProperties, useState } from "react";
import { cn } from "../../lib/cn";
import "./teamDrag.css";

interface Line {
  readonly key: number;
  readonly text: string;
  /** It came after the first: it blurs in. */
  readonly coming: boolean;
  /** A newer line took its place: it blurs out, then goes. */
  readonly leaving: boolean;
}

/**
 * Words that change in place in a formed room's row (`teamMotion.swap`): a
 * stand-in name becoming the name its members gave, "Building the team…"
 * becoming "Ready to work". The old words blur out as the new ones blur in;
 * words that `follow` others come in `stagger` ms after them, so a name and
 * the line under it change one after the other. The first words show as they are; under reduced motion the change
 * is a fade. Only the current words reach assistive technology. They keep
 * one line's height and are cut with an ellipsis.
 */
export function BlurSwap({
  text,
  className,
  follows = false,
}: {
  readonly text: string;
  readonly className?: string;
  readonly follows?: boolean;
}) {
  const [state, setState] = useState<{
    readonly text: string;
    readonly lines: ReadonlyArray<Line>;
  }>(() => ({ text, lines: [{ key: 0, text, coming: false, leaving: false }] }));
  if (state.text !== text) {
    const key = (state.lines.at(-1)?.key ?? 0) + 1;
    setState({
      text,
      lines: [
        ...state.lines.filter((line) => !line.leaving).map((line) => ({ ...line, leaving: true })),
        { key, text, coming: true, leaving: false },
      ],
    });
  }
  const gone = (key: number) =>
    setState((current) => ({
      ...current,
      lines: current.lines.filter((line) => line.key !== key),
    }));
  const style = {
    "--team-swap-blur": `${teamMotion.swap.blur}px`,
    "--team-swap-time": `${teamMotion.swap.seconds}s`,
    "--team-swap-delay": `${follows ? teamMotion.swap.stagger : 0}ms`,
  } as CSSProperties;
  return (
    <span
      className={cn("inline-grid max-w-full overflow-hidden align-bottom", className)}
      style={style}
    >
      {state.lines.map((line) => (
        <span
          key={line.key}
          aria-hidden={line.leaving || undefined}
          onAnimationEnd={line.leaving ? () => gone(line.key) : undefined}
          className={cn(
            "col-start-1 row-start-1 truncate",
            line.leaving ? "team-swap-out" : line.coming && "team-swap-in",
          )}
        >
          {line.text}
        </span>
      ))}
    </span>
  );
}
