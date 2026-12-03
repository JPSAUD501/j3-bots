// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** A bordered row the operator picks, holding a `ChoiceIndicator` and its text. */
export const choiceRow =
  "pressable pressable-row flex min-h-9 w-full items-start gap-2.5 rounded-md border border-input px-3 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-accent aria-disabled:cursor-default data-readonly:cursor-default pointer-coarse:min-h-11";

/**
 * Choices set as one list, as a question's options are: one bordered group,
 * rows parted by hairlines, so a long list costs no gap between its rows.
 */
export const choiceGroup =
  "flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-input";

/**
 * A row of a `choiceGroup`. Pressed, it darkens rather than shrinks, since it
 * shares its edges with the rows beside it.
 */
export const choiceGroupRow =
  "flex min-h-9 w-full cursor-pointer items-start gap-2.5 px-3 py-2 text-start text-sm transition-colors duration-(--duration-fast) ease-out -outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent aria-disabled:cursor-default data-readonly:cursor-default pointer-coarse:min-h-11 pointer-coarse:py-2.5";

/**
 * The drawn box or circle of a choice. The row carries the checked state, as
 * `group/option`, so the indicator follows it.
 */
export function ChoiceIndicator({
  shape,
  children,
}: {
  shape: "square" | "round";
  children: ReactNode;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "mt-0.5 flex size-4 shrink-0 items-center justify-center border border-control-off text-background",
        "group-data-checked/option:border-foreground group-data-checked/option:bg-foreground",
        shape === "square" ? "rounded-sm" : "rounded-pill",
      )}
    >
      {children}
    </span>
  );
}
