// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TimelineItem } from "@j3-bots/client-runtime/presentation";
import type { EntryId } from "@j3-bots/contracts";
import { startTransition, useEffect, useState } from "react";

/**
 * The rows a conversation opens with, its newest: a few screens of them on a
 * phone, two or three in a tall window. Drawing every loaded row cost most of
 * an open, since a page is a hundred entries and each row is a few dozen
 * elements.
 */
export const FIRST_DRAWN = 30;

/** The rows drawn at once above those drawn, as the operator reads up. */
export const MORE_DRAWN = 30;

/** Rows drawn above an entry brought into view, so it can stand in the middle of the view. */
const AROUND = 10;

/**
 * Where what a conversation draws begins: at the row keyed `from`, never a
 * time divider, whose key goes when older entries come before it, but with
 * the divider before it when it has one, or at the first loaded row for a
 * `from` of null; and earlier still if needed to draw the row of `reach`, an
 * entry asked to be brought into view.
 */
interface DrawnFrom {
  readonly conversation: string;
  readonly from: string | null;
  readonly reach: EntryId | null;
}

/** Whether `row` shows the entry `entryId`. */
export function holdsEntry(row: TimelineItem, entryId: EntryId): boolean {
  switch (row.kind) {
    case "divider":
      return false;
    case "message":
      return row.message._tag === "message" ? row.message.id === entryId : false;
    case "card":
    case "bot-app":
      return row.entry.id === entryId;
    case "work":
      return row.fold?.id === entryId;
    case "app":
    case "unknown":
      return row.id === entryId;
    case "event":
      // A line keeps the key of its first entry, which is that entry's id.
      return row.key === entryId;
  }
}

/** The key the drawn rows are kept from when they begin at `start`: not a divider's. */
const anchorAt = (rows: ReadonlyArray<TimelineItem>, start: number): string | null => {
  const row = rows[start];
  if (row === undefined) return null;
  return row.kind === "divider" ? (rows[start + 1]?.key ?? row.key) : row.key;
};

/** The index of the first row drawn. */
function startOf(rows: ReadonlyArray<TimelineItem>, drawn: DrawnFrom | null): number {
  if (drawn === null) return Math.max(0, rows.length - FIRST_DRAWN);
  const at = drawn.from === null ? 0 : rows.findIndex((row) => row.key === drawn.from);
  // A row that went, as one deleted or a line joined to the one before it, leaves its place
  // unknown: everything loaded is drawn rather than rows the operator may be reading taken away.
  let start = at === -1 ? 0 : at;
  if (start > 0 && rows[start - 1]?.kind === "divider") start -= 1;
  const { reach } = drawn;
  if (reach !== null) {
    const reached = rows.findIndex((row) => holdsEntry(row, reach));
    if (reached !== -1 && reached < start) start = Math.max(0, reached - AROUND);
  }
  return start;
}

/** What a conversation's timeline draws of its loaded rows, and what draws more. */
export interface DrawnRows {
  /** The rows to draw: the newest of those loaded, from where the drawing begins. */
  readonly rows: ReadonlyArray<TimelineItem>;
  /** Whether loaded rows come before those drawn. */
  readonly earlier: boolean;
  /** The key of the first row drawn, which changes as more is drawn above. */
  readonly edge: string | null;
  /** Draws `MORE_DRAWN` more rows above those drawn, as the operator reads up to them. */
  readonly drawEarlier: () => void;
  /** Draws every loaded row from the entry `entryId`'s, once it is loaded, to the newest. */
  readonly drawEntry: (entryId: EntryId) => void;
}

/**
 * Draws only the newest rows of the conversation `conversation` (null while
 * none shows), and more above them as asked. What is drawn is kept from the
 * row it begins at, so what arrives adds to it and nothing the operator reads
 * goes; another conversation, or this one opened again, begins anew, or
 * from `resumeFrom`, the row it began at when the operator left it scrolled
 * up, so they come back to what they were reading.
 *
 * Asking the browser to find in the page (Ctrl+F, or ⌘F on a Mac) draws every
 * loaded row first, so it finds what is loaded, as it did when everything was
 * drawn.
 */
export function useDrawnRows(
  conversation: string | null,
  rows: ReadonlyArray<TimelineItem>,
  resumeFrom: string | null = null,
): DrawnRows {
  const [kept, setKept] = useState<DrawnFrom | null>(null);
  const drawn =
    kept !== null && kept.conversation === conversation
      ? kept
      : conversation !== null && resumeFrom !== null
        ? { conversation, from: resumeFrom, reach: null }
        : null;
  const start = startOf(rows, drawn);
  const anchor = anchorAt(rows, start);
  // Kept as soon as there are rows, so what arrives next adds to them rather than pushing the
  // first ones out; and kept again where a reach was drawn, which is then done.
  const reach = drawn?.reach ?? null;
  const reachDrawn =
    reach !== null && rows.some((row, at) => at >= start && holdsEntry(row, reach));
  if (
    conversation !== null &&
    anchor !== null &&
    (drawn === null || drawn !== kept || drawn.from !== anchor || reachDrawn)
  ) {
    setKept({ conversation, from: anchor, reach: reachDrawn ? null : reach });
  }

  const drawFrom = (at: number) => {
    const from = anchorAt(rows, at);
    if (conversation === null || from === null) return;
    startTransition(() => setKept({ conversation, from, reach: null }));
  };

  // Find in page searches what is drawn: asked for, every loaded row is.
  useEffect(() => {
    if (conversation === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f" || event.altKey || event.shiftKey) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      setKept((was) =>
        was === null || was.conversation !== conversation
          ? was
          : { conversation, from: null, reach: null },
      );
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [conversation]);

  return {
    rows: start === 0 ? rows : rows.slice(start),
    earlier: start > 0,
    edge: anchor,
    drawEarlier: () => drawFrom(Math.max(0, start - MORE_DRAWN)),
    drawEntry: (entryId) => {
      if (conversation === null) return;
      // Called after a load, so what is drawn by then is kept, not what was when it was asked.
      setKept((was) =>
        was !== null && was.conversation === conversation
          ? { ...was, reach: entryId }
          : { conversation, from: anchor, reach: entryId },
      );
    },
  };
}
