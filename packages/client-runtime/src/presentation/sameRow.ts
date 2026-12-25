// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Whether a row of a timeline would draw the same as before, so a client
 * draws again only the rows that changed. Each row is made afresh whenever
 * the conversation's rows are (`buildTimeline`), so the rows themselves are
 * never the same; what they hold comes from entries the conversation keeps
 * until they change.
 */
import * as DateTime from "effect/DateTime";
import type { EventLine } from "./eventLine.ts";
import type { TimelineItem } from "./timeline.ts";

const sameEach = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>) =>
  a.length === b.length && a.every((one, i) => one === b[i]);

/** Whether two lines tell the same entries: a joined line is made afresh each time. */
function sameLine(a: EventLine, b: EventLine): boolean {
  if (a === b) return true;
  if (a._tag === "teammates")
    return b._tag === "teammates" && sameEach(a.run.entries, b.run.entries);
  if (a._tag === "routines") return b._tag === "routines" && sameEach(a.changes, b.changes);
  if (a._tag === "screen-runs") return b._tag === "screen-runs" && sameEach(a.runs, b.runs);
  return b._tag === a._tag && "entry" in b && a.entry === b.entry;
}

/** Whether two items show the same: the same entries, in the same place in their group. */
function sameItem(a: TimelineItem, b: TimelineItem): boolean {
  if (a === b) return true;
  if (a.key !== b.key) return false;
  switch (a.kind) {
    case "divider":
      return b.kind === "divider" && DateTime.toEpochMillis(a.at) === DateTime.toEpochMillis(b.at);
    case "message":
      return b.kind === "message" && a.message === b.message && a.position === b.position;
    case "card":
      return b.kind === "card" && a.entry === b.entry;
    case "event":
      return b.kind === "event" && sameLine(a.line, b.line);
    case "work":
      return b.kind === "work" && a.fold === b.fold && a.live === b.live;
    case "app":
      return b.kind === "app" && a.app === b.app && a.id === b.id && a.order === b.order;
    case "bot-app":
      return b.kind === "bot-app" && a.entry === b.entry;
    case "unknown":
      return b.kind === "unknown" && a.id === b.id && a.order === b.order;
  }
}

/** What every client's row takes, which is made afresh each time and so is read into. */
interface RowBasics {
  readonly item: TimelineItem;
  /** A turn's row: when the bot said what it said during the turn (`saidDuring`). */
  readonly saidAt?: ReadonlyArray<number>;
}

const nothingSaid: ReadonlyArray<number> = [];

/**
 * What `memo` compares the props `P` of a client's row with, given the name
 * of every one: a prop left out fails to type, as it would leave a row stale.
 * The item is compared by what it shows, and the rest by identity.
 */
export const sameRow =
  <P extends RowBasics>() =>
  <const K extends ReadonlyArray<keyof P>>(
    props: K & ([Exclude<keyof P, K[number]>] extends [never] ? unknown : never),
  ) => {
    const rest = props.filter((prop) => prop !== "item" && prop !== "saidAt");
    return (before: P, after: P): boolean =>
      rest.every((prop) => Object.is(before[prop], after[prop])) &&
      sameItem(before.item, after.item) &&
      sameEach(before.saidAt ?? nothingSaid, after.saidAt ?? nothingSaid);
  };
