// SPDX-License-Identifier: AGPL-3.0-or-later
// How the conversation's folds open: a turn's work and a run on the screen.

/** A panel that opens to what a line holds, growing on `slide`. */
export const panelClass =
  "h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0";

/** A fold's steps, by a rule at their start. */
export const stepListClass = "mt-1.5 flex flex-col border-s border-border ps-3 ms-1.5";
