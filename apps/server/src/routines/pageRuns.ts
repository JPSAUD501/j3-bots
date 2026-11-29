// SPDX-License-Identifier: AGPL-3.0-or-later
import { PageCondition } from "@j3-bots/contracts";
import type { RoutinePageChange } from "@j3-bots/prompts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { json } from "../persistence/columns.ts";

/** One read of a page watch's part, as a run keeps it: what it showed, and when. */
const PartRead = Schema.Struct({ text: Schema.String, at: Schema.DateTimeUtc });

/**
 * What a run of a page watch's routine keeps as its trigger data (decision
 * 0127): the condition that came to hold, and the part as it was before and
 * as the confirming read showed it. `before` is null for the watch's first
 * read, when the condition already held: there was nothing before it.
 */
const PageRunData = Schema.Struct({
  condition: PageCondition,
  before: Schema.NullOr(PartRead),
  after: PartRead,
});
export type PageRunData = typeof PageRunData.Type;

/** `PageRunData` as `routine_page_watches.pending_json` and the `trigger_data` column store it. */
export const PageRunDataJson = json(PageRunData);

const decodePageRun = Schema.decodeUnknownOption(PageRunDataJson);

/**
 * What a run on a page watch was started for, from its trigger data; none
 * from data this server cannot read, which another version wrote.
 */
export const pageChangeOf = (data: string): Option.Option<RoutinePageChange> =>
  Option.map(decodePageRun(data), (run) => ({
    condition: run.condition,
    before: run.before,
    after: run.after,
  }));
