// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  ReadingList as ReadingListData,
  ReadingListEntry,
  ReadingListEntryId,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Connection } from "../connection/Connection.ts";
import { Actions, type IntentResult, intentResult } from "../intents/Actions.ts";
import { Cell, type Readable } from "../Store.ts";
import { Roster } from "./Roster.ts";
import { loading, markStale, ready, type Synced } from "./synced.ts";

/**
 * The reading list, which the server keeps (decision 0159), live on every
 * socket of a server whose roster snapshot says it has one, and the person's
 * changes to it.
 */
export class ReadingList extends Context.Service<
  ReadingList,
  {
    /** Whether the server keeps a reading list: only then is it shown. */
    readonly supported: Readable<boolean>;
    readonly state: Readable<Synced<ReadingListData>>;
    /** Adds a page first, to read; one already on the list is to read again. */
    readonly add: (url: string, title: string) => Effect.Effect<IntentResult<ReadingListEntry>>;
    readonly mark: (entryId: ReadingListEntryId, read: boolean) => Effect.Effect<IntentResult>;
    readonly remove: (entryId: ReadingListEntryId) => Effect.Effect<IntentResult>;
  }
>()("@j3-bots/client-runtime/stores/ReadingList") {}

export const layer = Layer.effect(
  ReadingList,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const roster = yield* Roster;
    const state = new Cell<Synced<ReadingListData>>(loading);

    yield* connection
      .eachSession((client) =>
        // An older server keeps no reading list: nothing is asked of it.
        roster.readingListOn(client).pipe(
          Effect.andThen((has) =>
            has
              ? client["readingList.subscribe"]().pipe(
                  Stream.runForEach((list) => Effect.sync(() => state.set(ready(list)))),
                )
              : Effect.void,
          ),
          Effect.ensuring(Effect.sync(() => state.update(markStale))),
        ),
      )
      .pipe(Effect.forkScoped);

    const add = Effect.fn("ReadingList.add")(function* (url: string, title: string) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["readingList.add"]({ commandId, url, title }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const mark = Effect.fn("ReadingList.mark")(function* (
      entryId: ReadingListEntryId,
      read: boolean,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["readingList.mark"]({ commandId, entryId, read }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const remove = Effect.fn("ReadingList.remove")(function* (entryId: ReadingListEntryId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["readingList.delete"]({ commandId, entryId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    return ReadingList.of({ supported: roster.readingList, state, add, mark, remove });
  }),
);
