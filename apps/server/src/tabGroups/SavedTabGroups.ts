// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type CommandId,
  Conflict,
  MAX_SAVED_TAB_GROUPS,
  type NewSavedTabGroup,
  NotFound,
  SavedTab,
  SavedTabGroup,
  SavedTabGroupId,
  type SavedTabGroups as SavedTabGroupList,
  AvatarChoice,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { Ids } from "../Ids.ts";
import { json, Time, timeText } from "../persistence/columns.ts";

const TabsJson = json(Schema.Array(SavedTab));
const encodeTabs = Schema.encodeEffect(TabsJson);

const Row = Schema.Struct({
  id: SavedTabGroupId,
  title: Schema.String,
  color: AvatarChoice.fields.color,
  tabs_json: TabsJson,
  created_at: Time,
});
type Row = typeof Row.Type;

const toGroup = (row: Row): SavedTabGroup => ({
  id: row.id,
  title: row.title,
  color: row.color,
  tabs: row.tabs_json,
  savedAt: row.created_at,
});

/**
 * The person's saved tab groups (decision 0174), which every paired client
 * lists: a saved group's name, color and tabs, kept whole and in the order
 * they were saved. Nothing here is a bot's: no tool reads or changes them.
 */
export class SavedTabGroups extends Context.Service<
  SavedTabGroups,
  {
    /** Every saved group now, then again after each change has committed, whoever made it. */
    readonly changes: Stream.Stream<SavedTabGroupList>;
    readonly save: (input: {
      readonly commandId: CommandId;
      readonly group: NewSavedTabGroup;
    }) => Effect.Effect<SavedTabGroup, Conflict>;
    readonly update: (input: {
      readonly commandId: CommandId;
      readonly savedGroupId: SavedTabGroupId;
      readonly group: NewSavedTabGroup;
    }) => Effect.Effect<SavedTabGroup, NotFound | Conflict>;
    readonly remove: (input: {
      readonly commandId: CommandId;
      readonly savedGroupId: SavedTabGroupId;
    }) => Effect.Effect<void, NotFound | Conflict>;
  }
>()("@j3-bots/server/tabGroups/SavedTabGroups") {}

export const layer = Layer.effect(
  SavedTabGroups,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const receipts = yield* CommandReceipts;
    const ids = yield* Ids;

    const listRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Row,
      execute: () => sql`
        SELECT id, title, color, tabs_json, created_at
        FROM saved_tab_groups ORDER BY position, id
      `,
    });
    const rowsNow = listRows(undefined).pipe(Effect.orDie);
    const listOf = (rows: ReadonlyArray<Row>): SavedTabGroupList => ({
      groups: rows.map(toGroup),
    });

    const current = yield* SubscriptionRef.make(listOf(yield* rowsNow));
    /** Tells subscribers the groups as committed now; serialized, so the last read wins. */
    const publish = SubscriptionRef.updateEffect(current, () => Effect.map(rowsNow, listOf));

    const rowById = SqlSchema.findAll({
      Request: SavedTabGroupId,
      Result: Row,
      execute: (id) => sql`
        SELECT id, title, color, tabs_json, created_at FROM saved_tab_groups WHERE id = ${id}
      `,
    });
    /** The saved group `id`, as it is stored now. */
    const read = Effect.fnUntraced(function* (id: SavedTabGroupId) {
      const [row] = yield* rowById(id).pipe(Effect.orDie);
      if (row === undefined) return yield* new NotFound({ resource: "tab-group" });
      return toGroup(row);
    });

    /** How many groups are saved, and the place after the last of them. */
    const tally = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ saved: Schema.Number, next: Schema.Number }),
      execute: () => sql`
        SELECT COUNT(*) AS saved, COALESCE(MAX(position) + 1, 0) AS next FROM saved_tab_groups
      `,
    });

    const save = Effect.fn("SavedTabGroups.save")(function* (input: {
      readonly commandId: CommandId;
      readonly group: NewSavedTabGroup;
    }) {
      const saved = yield* receipts.once({
        commandId: input.commandId,
        method: "tabGroup.save",
        payload: input,
        result: SavedTabGroup,
        apply: Effect.gen(function* () {
          const { saved, next } = yield* tally(undefined).pipe(Effect.orDie);
          if (saved >= MAX_SAVED_TAB_GROUPS) {
            return yield* new Conflict({ reason: "tab-groups-full" });
          }
          const id = SavedTabGroupId.make(yield* ids.make("tabgroup"));
          const at = timeText(yield* DateTime.now);
          const { group } = input;
          const tabs = yield* encodeTabs(group.tabs).pipe(Effect.orDie);
          yield* sql`
            INSERT INTO saved_tab_groups (id, position, title, color, tabs_json, created_at, updated_at)
            VALUES (${id}, ${next}, ${group.title}, ${group.color}, ${tabs}, ${at}, ${at})
          `.pipe(Effect.orDie);
          return yield* read(id).pipe(Effect.orDie);
        }),
      });
      yield* publish;
      return saved;
    });

    const update = Effect.fn("SavedTabGroups.update")(function* (input: {
      readonly commandId: CommandId;
      readonly savedGroupId: SavedTabGroupId;
      readonly group: NewSavedTabGroup;
    }) {
      const updated = yield* receipts.once({
        commandId: input.commandId,
        method: "tabGroup.update",
        payload: input,
        result: SavedTabGroup,
        apply: Effect.gen(function* () {
          yield* read(input.savedGroupId);
          const at = timeText(yield* DateTime.now);
          const { group } = input;
          const tabs = yield* encodeTabs(group.tabs).pipe(Effect.orDie);
          yield* sql`
            UPDATE saved_tab_groups
            SET title = ${group.title}, color = ${group.color}, tabs_json = ${tabs}, updated_at = ${at}
            WHERE id = ${input.savedGroupId}
          `.pipe(Effect.orDie);
          return yield* read(input.savedGroupId).pipe(Effect.orDie);
        }),
      });
      yield* publish;
      return updated;
    });

    const remove = Effect.fn("SavedTabGroups.remove")(function* (input: {
      readonly commandId: CommandId;
      readonly savedGroupId: SavedTabGroupId;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "tabGroup.delete",
        payload: input,
        result: Schema.Void,
        apply: Effect.gen(function* () {
          yield* read(input.savedGroupId);
          yield* sql`DELETE FROM saved_tab_groups WHERE id = ${input.savedGroupId}`.pipe(
            Effect.orDie,
          );
        }),
      });
      yield* publish;
    });

    return SavedTabGroups.of({
      changes: SubscriptionRef.changes(current),
      save,
      update,
      remove,
    });
  }),
);
