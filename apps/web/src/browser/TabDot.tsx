// SPDX-License-Identifier: AGPL-3.0-or-later
import { cn } from "../lib/cn";

/**
 * How the bots stand in the browser, on the sidebar's globe:
 * one is on a tab; one acts on it now; one waits for this device's use of
 * its tab.
 */
export type TabMark = "on" | "acting" | "waits";

/**
 * The dot on a globe while a bot is on a tab: still and green
 * while it is on one, breathing while it acts there, amber while it waits
 * for the person. Words on the button say the same.
 */
export function TabDot({
  mark,
  className,
}: {
  readonly mark: TabMark;
  /** Where it sits on what it marks, and what rings it. */
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute end-1.5 top-1.5 size-2.5 rounded-pill ring-2 ring-background",
        mark === "waits" ? "bg-waiting" : "bg-success",
        mark === "acting" && "live-mark",
        className,
      )}
    />
  );
}
