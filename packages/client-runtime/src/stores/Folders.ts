// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Folder, FolderId, NewFolder } from "@j3-bots/contracts";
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
 * The folders the person gives bots (decision 0130), live on every socket
 * of a server whose roster snapshot says it has them, and the person's
 * changes to them.
 */
export class Folders extends Context.Service<
  Folders,
  {
    /** Whether the server takes folders: only then is Settings → Folders shown. */
    readonly supported: Readable<boolean>;
    readonly state: Readable<Synced<ReadonlyArray<Folder>>>;
    readonly add: (folder: NewFolder) => Effect.Effect<IntentResult<Folder>>;
    readonly remove: (folderId: FolderId) => Effect.Effect<IntentResult>;
  }
>()("@j3-bots/client-runtime/stores/Folders") {}

export const layer = Layer.effect(
  Folders,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const roster = yield* Roster;
    const state = new Cell<Synced<ReadonlyArray<Folder>>>(loading);

    yield* connection
      .eachSession((client) =>
        // An older server takes no folders: nothing is asked of it.
        roster.foldersOn(client).pipe(
          Effect.andThen((has) =>
            has
              ? client["folders.subscribe"]().pipe(
                  Stream.runForEach((folders) => Effect.sync(() => state.set(ready(folders)))),
                )
              : Effect.void,
          ),
          Effect.ensuring(Effect.sync(() => state.update(markStale))),
        ),
      )
      .pipe(Effect.forkScoped);

    const add = Effect.fn("Folders.add")(function* (folder: NewFolder) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["folder.add"]({ commandId, folder }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const remove = Effect.fn("Folders.remove")(function* (folderId: FolderId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["folder.remove"]({ commandId, folderId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    return Folders.of({ supported: roster.folders, state, add, remove });
  }),
);
