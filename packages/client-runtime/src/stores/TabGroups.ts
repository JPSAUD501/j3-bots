// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  NewSavedTabGroup,
  SavedTabGroup,
  SavedTabGroupId,
  SavedTabGroups,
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
 * The person's saved tab groups, which the server keeps (decision 0174),
 * live on every socket of a server whose roster snapshot says it has them,
 * and the person's changes to them.
 */
export class TabGroups extends Context.Service<
  TabGroups,
  {
    /** Whether the server keeps saved tab groups: only then is a group saved, or one shown. */
    readonly supported: Readable<boolean>;
    readonly state: Readable<Synced<SavedTabGroups>>;
    /** Saves `group`, last of the saved ones. */
    readonly save: (group: NewSavedTabGroup) => Effect.Effect<IntentResult<SavedTabGroup>>;
    /** Keeps `group` as what the saved group `savedGroupId` now is. */
    readonly update: (
      savedGroupId: SavedTabGroupId,
      group: NewSavedTabGroup,
    ) => Effect.Effect<IntentResult<SavedTabGroup>>;
    readonly remove: (savedGroupId: SavedTabGroupId) => Effect.Effect<IntentResult>;
  }
>()("@j3-bots/client-runtime/stores/TabGroups") {}

export const layer = Layer.effect(
  TabGroups,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const roster = yield* Roster;
    const state = new Cell<Synced<SavedTabGroups>>(loading);

    yield* connection
      .eachSession((client) =>
        // An older server keeps no saved groups: nothing is asked of it.
        roster.tabGroupsOn(client).pipe(
          Effect.andThen((has) =>
            has
              ? client["tabGroups.subscribe"]().pipe(
                  Stream.runForEach((groups) => Effect.sync(() => state.set(ready(groups)))),
                )
              : Effect.void,
          ),
          Effect.ensuring(Effect.sync(() => state.update(markStale))),
        ),
      )
      .pipe(Effect.forkScoped);

    const save = Effect.fn("TabGroups.save")(function* (group: NewSavedTabGroup) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["tabGroup.save"]({ commandId, group }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const update = Effect.fn("TabGroups.update")(function* (
      savedGroupId: SavedTabGroupId,
      group: NewSavedTabGroup,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["tabGroup.update"]({ commandId, savedGroupId, group }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const remove = Effect.fn("TabGroups.remove")(function* (savedGroupId: SavedTabGroupId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["tabGroup.delete"]({ commandId, savedGroupId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    return TabGroups.of({ supported: roster.tabGroups, state, save, update, remove });
  }),
);
