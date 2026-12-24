// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What the server does for entries, done by hand for the sample: numbering
 * them in order and saying what a roster row shows of them. Development only.
 */
import {
  EntryOrder,
  entryStanding,
  entryText,
  PREVIEW_LENGTH,
  type Entry,
  type EntryPreview,
  type RosterItem,
} from "@j3-bots/contracts";

type WithoutOrder<T> = T extends unknown ? Omit<T, "order"> : never;

/** An entry before the server has given it its place. */
export type DraftEntry = WithoutOrder<Entry>;

/** Numbers drafts in the order given, from `first` on. */
export const ordered = (drafts: ReadonlyArray<DraftEntry>, first = 0): Entry[] =>
  drafts.map((draft, index) => ({ ...draft, order: EntryOrder.make(first + index) }));

const previewOf = (entry: Entry): EntryPreview => ({
  entryId: entry.id,
  order: entry.order,
  kind: entry._tag,
  author: entry.author,
  text: entryText(entry).slice(0, PREVIEW_LENGTH),
  recipientId: entry._tag === "handoff" ? entry.recipientId : null,
  step: null,
  ending: null,
  notice: entry._tag === "notice" ? entry.notice : null,
  createdAt: entry.createdAt,
});

/** What a conversation's or room's roster row shows of its entries, and what places it. */
export const rowOf = (
  entries: ReadonlyArray<Entry>,
): Pick<RosterItem, "lastEntry" | "lastActivityAt"> => {
  const last = entries.findLast((entry) => entryStanding(entry._tag) !== "work");
  const placing = entries.findLast((entry) =>
    ["message", "call"].includes(entryStanding(entry._tag)),
  );
  return {
    lastEntry: last === undefined ? null : previewOf(last),
    lastActivityAt: placing?.createdAt ?? null,
  };
};
