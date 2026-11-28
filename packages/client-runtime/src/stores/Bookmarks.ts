// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bookmark, BookmarkId, BookmarkLibrary, NewBookmark } from "@j3-bots/contracts";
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
 * The person's bookmarks, which the server keeps (decision 0113), live on
 * every socket of a server whose roster snapshot says it has them, and the
 * person's changes to them.
 */
export class Bookmarks extends Context.Service<
  Bookmarks,
  {
    /** Whether the server keeps bookmarks: only then are they shown. */
    readonly supported: Readable<boolean>;
    readonly state: Readable<Synced<BookmarkLibrary>>;
    /** Adds `bookmark` to the folder `parent`, at `index`, or last. */
    readonly add: (
      parent: BookmarkId,
      bookmark: NewBookmark,
      index?: number,
    ) => Effect.Effect<IntentResult<Bookmark>>;
    /** Renames a bookmark or a folder, and gives a bookmark `url`. */
    readonly edit: (
      bookmarkId: BookmarkId,
      title: string,
      url?: string,
    ) => Effect.Effect<IntentResult<Bookmark>>;
    readonly move: (
      bookmarkId: BookmarkId,
      parent: BookmarkId,
      index: number,
    ) => Effect.Effect<IntentResult>;
    readonly remove: (bookmarkId: BookmarkId) => Effect.Effect<IntentResult>;
  }
>()("@j3-bots/client-runtime/stores/Bookmarks") {}

export const layer = Layer.effect(
  Bookmarks,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const roster = yield* Roster;
    const state = new Cell<Synced<BookmarkLibrary>>(loading);

    yield* connection
      .eachSession((client) =>
        // An older server keeps no bookmarks: nothing is asked of it.
        roster.bookmarksOn(client).pipe(
          Effect.andThen((has) =>
            has
              ? client["bookmarks.subscribe"]().pipe(
                  Stream.runForEach((library) => Effect.sync(() => state.set(ready(library)))),
                )
              : Effect.void,
          ),
          Effect.ensuring(Effect.sync(() => state.update(markStale))),
        ),
      )
      .pipe(Effect.forkScoped);

    const add = Effect.fn("Bookmarks.add")(function* (
      parent: BookmarkId,
      bookmark: NewBookmark,
      index?: number,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) =>
          client["bookmark.add"]({
            commandId,
            parent,
            bookmark,
            ...(index === undefined ? {} : { index }),
          }),
        )
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const edit = Effect.fn("Bookmarks.edit")(function* (
      bookmarkId: BookmarkId,
      title: string,
      url?: string,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) =>
          client["bookmark.edit"]({
            commandId,
            bookmarkId,
            title,
            ...(url === undefined ? {} : { url }),
          }),
        )
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const move = Effect.fn("Bookmarks.move")(function* (
      bookmarkId: BookmarkId,
      parent: BookmarkId,
      index: number,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["bookmark.move"]({ commandId, bookmarkId, parent, index }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const remove = Effect.fn("Bookmarks.remove")(function* (bookmarkId: BookmarkId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["bookmark.delete"]({ commandId, bookmarkId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    return Bookmarks.of({ supported: roster.bookmarks, state, add, edit, move, remove });
  }),
);
