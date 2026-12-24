// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Avatar,
  type Bot,
  type BotMoment,
  type BotState,
  BotId,
  EffortLevel,
  type ModelChoice,
  ModelId,
  PermissionMode,
  ProviderId,
  type Profile,
  SectionId,
  type SuggestedReply,
  Temperament,
} from "@j3-bots/contracts";
import { EngineProjectId } from "@j3-bots/engine-t3";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Flag, json, Time, timeText } from "../persistence/columns.ts";
import { pinnedColumn } from "../pins/PinStore.ts";
import { BotStates, type OpeningStage } from "../turns/BotStates.ts";
import { SuggestedReplies } from "../turns/SuggestedReplies.ts";

/** A temperament as its column keeps it. */
const TemperamentColumn = json(Temperament);

const BotRow = Schema.Struct({
  id: BotId,
  name: Schema.String,
  title: Schema.String,
  avatar_shape: Schema.String,
  avatar_color: Schema.String,
  job: Schema.String,
  provider_id: ProviderId,
  model_id: ModelId,
  effort: Schema.NullOr(EffortLevel),
  fast: Flag,
  permission_mode: PermissionMode,
  is_primary: Flag,
  pinned: Flag,
  hidden: Flag,
  made_by_bot_id: Schema.NullOr(BotId),
  made_by: Schema.NullOr(Schema.Literals(["operator", "bot"])),
  visibility_by_operator: Flag,
  browser: Flag,
  section_id: Schema.NullOr(SectionId),
  temperament_json: Schema.NullOr(TemperamentColumn),
  workspace_path: Schema.String,
  workspace_root: Schema.NullOr(Schema.String),
  engine_project_id: Schema.NullOr(EngineProjectId),
  created_at: Time,
});

/** A bot as the server keeps it: what clients see, and where it lives. */
export interface StoredBot {
  readonly bot: Bot;
  readonly workspacePath: string;
  /**
   * The workspace's real path when it was first provisioned, before the bot
   * ran: what a file the bot names is read against. Never resolved again from
   * `workspacePath`, which the bot can replace with a link.
   */
  readonly workspaceRoot: Option.Option<string>;
  readonly engineProjectId: Option.Option<EngineProjectId>;
  /** The bot whose `create_bot` made it, while that bot exists. */
  readonly madeBy: BotId | null;
  /** The operator chose whether it shows: no bot changes it (decision 0050). */
  readonly visibilityByOperator: boolean;
}

const toStored = (
  row: typeof BotRow.Type,
  state: BotState,
  settingsHeld: boolean,
  forceStop: boolean,
  stopping: boolean,
  onScreen: boolean,
  opening: OpeningStage,
  suggestedReply: SuggestedReply | null,
  moment: BotMoment | null,
): StoredBot => ({
  bot: {
    id: row.id,
    profile: {
      name: row.name,
      title: row.title,
      avatar: { shape: row.avatar_shape, color: row.avatar_color },
      job: row.job,
    },
    temperament: row.temperament_json,
    moment,
    ...(row.made_by === null ? {} : { madeBy: { by: row.made_by, botId: row.made_by_bot_id } }),
    model: { providerId: row.provider_id, modelId: row.model_id },
    effort: row.effort,
    fast: row.fast,
    permissionMode: row.permission_mode,
    primary: row.is_primary,
    pinned: row.pinned,
    hidden: row.hidden,
    browser: row.browser,
    sectionId: row.section_id,
    state,
    settingsHeld,
    forceStop,
    stopping,
    onScreen,
    opening: opening !== "none",
    openingStarted: opening === "started",
    suggestedReply,
    createdAt: row.created_at,
  },
  workspacePath: row.workspace_path,
  workspaceRoot: Option.fromNullishOr(row.workspace_root),
  engineProjectId: Option.fromNullishOr(row.engine_project_id),
  madeBy: row.made_by_bot_id,
  visibilityByOperator: row.visibility_by_operator,
});

/**
 * Who chose a bot's model, or its permission mode: the operator, or the
 * server, for a bot created without one. Until its hello is sent, a bot on the
 * server's model follows the server's default model, and the default
 * permission mode of that model when the server chose its mode too
 * (`Bots.adoptDefaults`).
 */
export type Chooser = "operator" | "server";

/** Everything a new bot is created with. */
export interface NewBot {
  readonly id: BotId;
  readonly profile: Profile;
  readonly model: ModelChoice;
  readonly modelChooser: Chooser;
  /** A level of `model`, or null for the harness's default (`Bot.effort`). */
  readonly effort: EffortLevel | null;
  /** Fast mode, for a `model` that has it (`Bot.fast`). */
  readonly fast: boolean;
  readonly permissionMode: PermissionMode;
  readonly permissionModeChooser: Chooser;
  readonly primary: boolean;
  readonly hidden: boolean;
  /** Whether it may use J3 Bots' browser. */
  readonly browser: boolean;
  /**
   * The bot whose `create_bot` makes it, whose choice its visibility then is;
   * null for the operator's, whose choice it is.
   */
  readonly madeBy: BotId | null;
  readonly workspacePath: string;
  readonly at: DateTime.Utc;
}

/** The fields of a bot an update may change. */
export interface BotChanges {
  readonly profile?: Partial<Profile>;
  readonly model?: ModelChoice;
  /** A level of the bot's model, or null for the harness's default (`Bot.effort`). */
  readonly effort?: EffortLevel | null;
  /** Fast mode, for the bot's model (`Bot.fast`). */
  readonly fast?: boolean;
  readonly permissionMode?: PermissionMode;
  readonly primary?: boolean;
  /**
   * In the Pinned strip, which `PinStore` keeps: `Bots.update` saves it
   * there, and `update` here leaves it alone.
   */
  readonly pinned?: boolean;
  /** Recorded as the operator's choice when they make the change (decision 0050). */
  readonly hidden?: boolean;
  readonly browser?: boolean;
  /** The section the bot moves into, or null for none. It must exist. */
  readonly sectionId?: SectionId | null;
  /** The temperament the bot set from its job, or null for none yet (decision 0189). */
  readonly temperament?: Temperament | null;
}

const SELECT = `
  SELECT id, name, title, avatar_shape, avatar_color, job, provider_id, model_id, effort, fast,
    permission_mode, is_primary, ${pinnedColumn("bot", "bots")}, hidden, made_by_bot_id, made_by,
    visibility_by_operator,
    browser,
    section_id, temperament_json, workspace_path, workspace_root, engine_project_id, created_at
  FROM bots
`;

/**
 * The `bots` table. Writes run inside the caller's transaction; the domain
 * rules (one primary bot, defaults, deletion) are `Bots`'.
 */
export class BotStore extends Context.Service<
  BotStore,
  {
    readonly find: (id: BotId) => Effect.Effect<Option.Option<StoredBot>>;
    /** Every bot, oldest first. */
    readonly list: Effect.Effect<ReadonlyArray<StoredBot>>;
    /** The bots with these ids that exist, oldest first, their states read together. */
    readonly findAll: (ids: ReadonlyArray<BotId>) => Effect.Effect<ReadonlyArray<StoredBot>>;
    /** The avatars bots use now, to pick a free one for a new bot. */
    readonly avatars: Effect.Effect<ReadonlyArray<Avatar>>;
    /** The bot and its conversation. */
    readonly insert: (bot: NewBot) => Effect.Effect<void>;
    /**
     * A new model or permission mode is recorded as `chooser`'s choice, and
     * whether it is hidden as the operator's when `chooser` is the operator.
     */
    readonly update: (
      id: BotId,
      changes: BotChanges,
      at: DateTime.Utc,
      chooser: Chooser,
    ) => Effect.Effect<void>;
    /** Shows or hides it for a bot, leaving whose choice its visibility is as it was. */
    readonly setHidden: (id: BotId, hidden: boolean, at: DateTime.Utc) => Effect.Effect<void>;
    /** Makes no bot primary; the caller then makes one primary, in the same transaction. */
    readonly clearPrimary: (at: DateTime.Utc) => Effect.Effect<ReadonlyArray<BotId>>;
    readonly setEngineProject: (id: BotId, projectId: EngineProjectId) => Effect.Effect<void>;
    /** Records the workspace's real path, once: a later call leaves the first one. */
    readonly setWorkspaceRoot: (id: BotId, root: string) => Effect.Effect<void>;
    /**
     * Deletes the row, and with it everything the database cascades from it:
     * its wakes explicitly, before its dispatches. Call it in a transaction.
     */
    readonly remove: (id: BotId) => Effect.Effect<void>;
  }
>()("@j3-bots/server/bots/BotStore") {}

export const layer = Layer.effect(
  BotStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const states = yield* BotStates;
    const suggestedReplies = yield* SuggestedReplies;

    const findRow = SqlSchema.findOneOption({
      Request: BotId,
      Result: BotRow,
      execute: (id) => sql`${sql.literal(SELECT)} WHERE id = ${id}`,
    });
    const listRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: BotRow,
      execute: () => sql`${sql.literal(SELECT)} ORDER BY created_at, id`,
    });
    const someRows = SqlSchema.findAll({
      Request: Schema.Array(BotId),
      Result: BotRow,
      execute: (ids) =>
        sql`${sql.literal(SELECT)} WHERE ${sql.in("id", ids)} ORDER BY created_at, id`,
    });
    const avatarRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ shape: Schema.String, color: Schema.String }),
      execute: () => sql`SELECT avatar_shape AS shape, avatar_color AS color FROM bots`,
    });
    const primaryRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ id: BotId }),
      execute: () => sql`SELECT id FROM bots WHERE is_primary = 1`,
    });

    const insert = Effect.fn("BotStore.insert")(function* (bot: NewBot) {
      const at = timeText(bot.at);
      yield* sql`
        INSERT INTO bots (
          id, name, title, avatar_shape, avatar_color, job, provider_id, model_id, effort, fast,
          model_by_server, permission_mode, permission_mode_by_server, is_primary, hidden,
          browser, made_by_bot_id, made_by, visibility_by_operator, workspace_path, created_at,
          updated_at
        ) VALUES (
          ${bot.id}, ${bot.profile.name}, ${bot.profile.title}, ${bot.profile.avatar.shape},
          ${bot.profile.avatar.color}, ${bot.profile.job}, ${bot.model.providerId},
          ${bot.model.modelId}, ${bot.effort}, ${bot.fast ? 1 : 0},
          ${bot.modelChooser === "server" ? 1 : 0}, ${bot.permissionMode},
          ${bot.permissionModeChooser === "server" ? 1 : 0}, ${bot.primary ? 1 : 0},
          ${bot.hidden ? 1 : 0}, ${bot.browser ? 1 : 0}, ${bot.madeBy}, ${bot.madeBy === null ? "operator" : "bot"},
          ${bot.madeBy === null ? 1 : 0},
          ${bot.workspacePath}, ${at}, ${at}
        )
      `;
      yield* sql`INSERT INTO conversations (bot_id, created_at) VALUES (${bot.id}, ${at})`;
    }, Effect.orDie);

    const update = Effect.fn("BotStore.update")(function* (
      id: BotId,
      changes: BotChanges,
      at: DateTime.Utc,
      chooser: Chooser,
    ) {
      const columns: Record<string, string | number | null> = { updated_at: timeText(at) };
      const { profile } = changes;
      if (profile?.name !== undefined) columns["name"] = profile.name;
      if (profile?.title !== undefined) columns["title"] = profile.title;
      if (profile?.job !== undefined) columns["job"] = profile.job;
      if (profile?.avatar !== undefined) {
        columns["avatar_shape"] = profile.avatar.shape;
        columns["avatar_color"] = profile.avatar.color;
      }
      if (changes.model !== undefined) {
        columns["provider_id"] = changes.model.providerId;
        columns["model_id"] = changes.model.modelId;
        columns["model_by_server"] = chooser === "server" ? 1 : 0;
      }
      if (changes.effort !== undefined) columns["effort"] = changes.effort;
      if (changes.fast !== undefined) columns["fast"] = changes.fast ? 1 : 0;
      if (changes.permissionMode !== undefined) {
        columns["permission_mode"] = changes.permissionMode;
        columns["permission_mode_by_server"] = chooser === "server" ? 1 : 0;
      }
      if (changes.primary !== undefined) columns["is_primary"] = changes.primary ? 1 : 0;
      if (changes.hidden !== undefined) {
        columns["hidden"] = changes.hidden ? 1 : 0;
        if (chooser === "operator") columns["visibility_by_operator"] = 1;
      }
      if (changes.browser !== undefined) columns["browser"] = changes.browser ? 1 : 0;
      if (changes.sectionId !== undefined) columns["section_id"] = changes.sectionId;
      if (changes.temperament !== undefined) {
        columns["temperament_json"] =
          changes.temperament === null
            ? null
            : yield* Schema.encodeEffect(TemperamentColumn)(changes.temperament);
      }
      yield* sql`UPDATE bots SET ${sql.update(columns)} WHERE id = ${id}`;
    }, Effect.orDie);

    const setHidden = Effect.fn("BotStore.setHidden")(function* (
      id: BotId,
      hidden: boolean,
      at: DateTime.Utc,
    ) {
      yield* sql`
        UPDATE bots SET hidden = ${hidden ? 1 : 0}, updated_at = ${timeText(at)} WHERE id = ${id}
      `;
    }, Effect.orDie);

    const clearPrimary = Effect.fn("BotStore.clearPrimary")(function* (at: DateTime.Utc) {
      const previous = yield* primaryRows(undefined);
      yield* sql`
        UPDATE bots SET is_primary = 0, updated_at = ${timeText(at)} WHERE is_primary = 1
      `;
      return previous.map((row) => row.id);
    }, Effect.orDie);

    /** The bots of these rows, their states read together. */
    const withStates = Effect.fn("BotStore.withStates")(function* (
      rows: ReadonlyArray<typeof BotRow.Type>,
    ) {
      const standings = yield* states.standings(rows.map((row) => row.id));
      return yield* Effect.forEach(rows, (row) =>
        Effect.map(suggestedReplies.of(row.id), (suggestedReply) => {
          const standing = standings.get(row.id);
          return toStored(
            row,
            standing?.state ?? { _tag: "idle" },
            standing?.settingsHeld ?? false,
            standing?.forceStop ?? false,
            standing?.stopping ?? false,
            standing?.onScreen ?? false,
            standing?.opening ?? "none",
            suggestedReply,
            standing?.moment ?? null,
          );
        }),
      );
    });

    const find = Effect.fn("BotStore.find")(function* (id: BotId) {
      const row = yield* findRow(id);
      return Option.fromNullishOr((yield* withStates(Option.toArray(row)))[0]);
    }, Effect.orDie);

    const findAll = Effect.fn("BotStore.findAll")(function* (ids: ReadonlyArray<BotId>) {
      if (ids.length === 0) return [];
      return yield* withStates(yield* someRows(ids));
    }, Effect.orDie);

    const setEngineProject = Effect.fn("BotStore.setEngineProject")(function* (
      id: BotId,
      projectId: EngineProjectId,
    ) {
      yield* sql`UPDATE bots SET engine_project_id = ${projectId} WHERE id = ${id}`;
    }, Effect.orDie);

    const setWorkspaceRoot = Effect.fn("BotStore.setWorkspaceRoot")(function* (
      id: BotId,
      root: string,
    ) {
      yield* sql`UPDATE bots SET workspace_root = ${root} WHERE id = ${id} AND workspace_root IS NULL`;
    }, Effect.orDie);

    // The wakes go first: a wake that reached a dispatch must keep it, so the
    // cascade to the bot's dispatches would be refused while one remains.
    const remove = Effect.fn("BotStore.remove")(function* (id: BotId) {
      yield* sql`DELETE FROM wakes WHERE bot_id = ${id}`;
      yield* sql`DELETE FROM bots WHERE id = ${id}`;
    }, Effect.orDie);

    return BotStore.of({
      find,
      list: listRows(undefined).pipe(Effect.orDie, Effect.flatMap(withStates)),
      findAll,
      avatars: avatarRows(undefined).pipe(Effect.orDie),
      insert,
      update,
      setHidden,
      clearPrimary,
      setEngineProject,
      setWorkspaceRoot,
      remove,
    });
  }),
);
