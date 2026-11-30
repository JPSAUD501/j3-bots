// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotAppHtml,
  BotAppId,
  type BotAppLibrary,
  BotAppManifest,
  BotAppSlug,
  type BotAppSummary,
  type BotAppVersion,
  type BotAppView,
  type BotAppDeleteEntry,
  BotId,
  type CommandId,
  Conflict,
  EntryId,
  Invalid,
  MAX_BOT_APP_DATA_BYTES,
  MAX_BOT_APP_RECORDS,
  MAX_BOT_APP_RECORD_BYTES,
  MAX_BOT_APP_VERSIONS,
  MAX_BOT_APPS_PER_BOT,
  NotFound,
  PositiveInt,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";
import { workspaceReader } from "../attachments/workspaceFile.ts";
import { BotStore } from "../bots/BotStore.ts";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { Entries } from "../entries/Entries.ts";
import { Ids } from "../Ids.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { Flag, json, Time, timeText } from "../persistence/columns.ts";
import { PinStore, pinnedColumn } from "../pins/PinStore.ts";
import { callTarget, changeTarget } from "../turns/callTarget.ts";
import type { CallPlace } from "../turns/ConnectorSteps.ts";
import { Wakes } from "../turns/Wakes.ts";
import { bundleApp } from "./appBundle.ts";
import { writeAppFolder } from "./appFolder.ts";
import { appRecords, SnapshotRecords } from "./appRecords.ts";
import {
  fieldsBytes,
  fitRecords,
  migrateRecords,
  planMigration,
  schemaStructure,
  type StoredRecord,
} from "./appSchema.ts";

/** What a bot's `publish_app` came to, as its receipt keeps it. */
export const Publication = Schema.Union([
  Schema.TaggedStruct("published", {
    appId: BotAppId,
    version: PositiveInt,
    /** Its collections changed, and the records were carried to them. */
    migrated: Schema.Boolean,
    bytes: Schema.Int,
    /** Whether a conversation shows it: not from a turn that ended. */
    shown: Schema.Boolean,
  }),
  /** The folder is as the app's newest version already has it: nothing was published. */
  Schema.TaggedStruct("unchanged", { appId: BotAppId, version: PositiveInt }),
  Schema.TaggedStruct("refused", { problem: Schema.String }),
]);
export type Publication = typeof Publication.Type;

/** An app as `AppData` checks a write against it. */
export interface AppState {
  readonly id: BotAppId;
  readonly version: Version;
  readonly archived: boolean;
  readonly manifest: BotAppManifest;
  /** The structure of the newest version's collections (`schemaStructure`). */
  readonly structure: string;
  readonly dataBytes: number;
}

/**
 * The bot apps (decision 0131): an app is the operator's, published by the
 * bot that made it from a folder of its workspace, `apps/<slug>/`. Each
 * publication is a version the server keeps; one that changes the
 * collections carries the records to them, and keeps them as they were
 * before, so restoring an earlier version brings its data back. Its records
 * are `AppData`'s.
 */
export class BotApps extends Context.Service<
  BotApps,
  {
    /** Every app, archived ones too, most recently published first. */
    readonly library: Effect.Effect<BotAppLibrary>;
    /** The library now, then again after each change, whoever made it. */
    readonly subscribe: Stream.Stream<BotAppLibrary>;
    readonly find: (appId: BotAppId) => Effect.Effect<Option.Option<BotAppSummary>>;
    /** The app as a write is checked against it, in the caller's transaction. */
    readonly state: (appId: BotAppId) => Effect.Effect<Option.Option<AppState>>;
    readonly open: (appId: BotAppId, version?: Version) => Effect.Effect<BotAppView, NotFound>;
    readonly versions: (appId: BotAppId) => Effect.Effect<ReadonlyArray<BotAppVersion>, NotFound>;
    /**
     * Publishes `apps/<slug>/` of the bot's workspace: as the next version of
     * the app `appId`, whoever made it, or without one as the next version of
     * the bot's own app from that folder, or a new app.
     */
    readonly publish: (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly slug: BotAppSlug;
      readonly appId: BotAppId | null;
      readonly note: string | null;
      readonly place: CallPlace;
    }) => Effect.Effect<Publication, Conflict>;
    /**
     * Writes the app's newest version into a new `apps/<folder>/` of the
     * bot's workspace, as `app.json` (its steps left out, which already ran)
     * and `index.html` (its files already in it), for the bot to change and
     * publish as the app's next version.
     */
    readonly checkout: (input: {
      readonly botId: BotId;
      readonly appId: BotAppId;
      readonly folder: BotAppSlug;
    }) => Effect.Effect<Checkout, NotFound>;
    /** Pins, unpins, archives or brings back an app, for the operator or a bot. */
    readonly update: (input: {
      readonly commandId: CommandId;
      readonly appId: BotAppId;
      readonly pinned?: boolean;
      readonly archived?: boolean;
    }) => Effect.Effect<BotAppSummary, NotFound | Conflict>;
    /** The operator deletes an app: its versions, its records and its pin go with it. */
    readonly remove: (input: {
      readonly commandId: CommandId;
      readonly appId: BotAppId;
    }) => Effect.Effect<void, NotFound | Conflict>;
    readonly restore: (input: {
      readonly commandId: CommandId;
      readonly appId: BotAppId;
      readonly version: Version;
    }) => Effect.Effect<BotAppSummary, NotFound | Conflict | Invalid>;
    /**
     * A bot asks the operator before deleting an app, on a `bot-app-delete`
     * card where its turn speaks. Null when its turn speaks nowhere (a
     * routine's, or one that ended); an ask still open for the app is the
     * one returned.
     */
    readonly askDelete: (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly appId: BotAppId;
      readonly place: CallPlace;
    }) => Effect.Effect<EntryId | null, NotFound | Conflict>;
    /** The operator's yes on a bot's ask: deletes the app. `Conflict("card-closed")` once closed. */
    readonly confirmDelete: (input: {
      readonly commandId: CommandId;
      readonly entryId: EntryId;
    }) => Effect.Effect<void, NotFound | Conflict>;
    /** The operator's no on a bot's ask, in the caller's transaction. Whether it was still open. */
    readonly declineDelete: (card: BotAppDeleteEntry) => Effect.Effect<boolean>;
    /**
     * Ends each ask of a bot being deleted, in the caller's transaction: its
     * card says so (`withdrawn`), the app stays, and no bot is woken. A card
     * in a room outlives the bot.
     */
    readonly botRemoved: (botId: BotId) => Effect.Effect<void>;
  }
>()("@j3-bots/server/apps/BotApps") {}

type Version = typeof PositiveInt.Type;

/** What `BotApps.checkout` came to: the version written, or why nothing was. */
export type Checkout =
  | { readonly _tag: "written"; readonly version: Version }
  | { readonly _tag: "refused"; readonly problem: string };

const AppRow = Schema.Struct({
  id: BotAppId,
  made_by: BotId,
  slug: BotAppSlug,
  version: PositiveInt,
  archived: Flag,
  pinned: Flag,
  data_bytes: Schema.Int,
  created_at: Time,
  published_at: Time,
  manifest_json: json(BotAppManifest),
  schema_digest: Schema.String,
  document_digest: Schema.String,
  note: Schema.NullOr(Schema.String),
});
type AppRow = typeof AppRow.Type;

const VersionRow = Schema.Struct({
  version: PositiveInt,
  manifest_json: json(BotAppManifest),
  schema_digest: Schema.String,
  note: Schema.NullOr(Schema.String),
  migrated: Flag,
  published_by: Schema.NullOr(BotId),
  published_at: Time,
  html: Schema.String,
});

const APP_SELECT = `
  SELECT a.id, a.made_by, a.slug, a.version, a.archived, ${pinnedColumn("app", "a")},
    a.data_bytes, a.created_at, a.published_at, v.manifest_json, v.schema_digest,
    v.document_digest, v.note
  FROM bot_apps a JOIN bot_app_versions v ON v.app_id = a.id AND v.version = a.version
`;

const summaryOf = (row: AppRow): BotAppSummary => ({
  id: row.id,
  madeBy: row.made_by,
  slug: row.slug,
  name: row.manifest_json.name,
  description: row.manifest_json.description ?? null,
  icon: row.manifest_json.icon,
  version: row.version,
  note: row.note,
  pinned: row.pinned && !row.archived,
  archived: row.archived,
  createdAt: row.created_at,
  publishedAt: row.published_at,
});

/** The first version after `version` that migrated: the one that keeps `version`'s data. */
const leavingOf = (
  rows: ReadonlyArray<{ readonly version: number; readonly migrated: boolean }>,
  version: number,
): number | null =>
  rows
    .filter((row) => row.version > version && row.migrated)
    .reduce<number | null>(
      (first, row) => (first === null || row.version < first ? row.version : first),
      null,
    );

const encodeManifest = Schema.encodeSync(json(BotAppManifest));
/** A manifest as a bot's `app.json` holds it, for a person or a bot to read and change. */
const encodeManifestFile = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(BotAppManifest), { space: 2 }),
);
/**
 * The most the records an app keeps to restore earlier versions weigh
 * together (decision 0131): three times what its records may weigh now.
 */
const MAX_SNAPSHOT_BYTES = 3 * MAX_BOT_APP_DATA_BYTES;

const encodeSnapshot = Schema.encodeSync(SnapshotRecords);
const decodeSnapshot = Schema.decodeUnknownEffect(SnapshotRecords);
const isDocument = Schema.is(BotAppHtml);
const encoder = new TextEncoder();

export const layer = Layer.effect(
  BotApps,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const receipts = yield* CommandReceipts;
    const changes = yield* ChangeLog;
    const entries = yield* Entries;
    const ids = yield* Ids;
    const store = yield* BotStore;
    const pins = yield* PinStore;
    const wakes = yield* Wakes;
    const digest = yield* Digest.Digest;
    const records = appRecords(sql);
    const targetOfCall = callTarget(sql);
    const targetOfChange = changeTarget(sql);
    const readWorkspaceFile = yield* workspaceReader;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const allRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: AppRow,
      execute: () => sql`${sql.literal(APP_SELECT)} ORDER BY a.published_at DESC, a.id`,
    });
    const rowOf = SqlSchema.findOneOption({
      Request: BotAppId,
      Result: AppRow,
      execute: (id) => sql`${sql.literal(APP_SELECT)} WHERE a.id = ${id}`,
    });
    const rowBySlug = SqlSchema.findOneOption({
      Request: Schema.Struct({ botId: BotId, slug: BotAppSlug }),
      Result: AppRow,
      execute: ({ botId, slug }) =>
        sql`${sql.literal(APP_SELECT)} WHERE a.made_by = ${botId} AND a.slug = ${slug}`,
    });
    const versionRows = SqlSchema.findAll({
      Request: BotAppId,
      Result: VersionRow,
      execute: (id) => sql`
        SELECT v.version, v.manifest_json, v.schema_digest, v.note, v.migrated, v.published_by,
          v.published_at, d.html
        FROM bot_app_versions v JOIN bot_app_documents d ON d.digest = v.document_digest
        WHERE v.app_id = ${id} ORDER BY v.version DESC
      `,
    });
    const snapshotOf = SqlSchema.findOneOption({
      Request: Schema.Struct({ appId: BotAppId, version: PositiveInt }),
      Result: Schema.Struct({ records_json: Schema.String }),
      execute: ({ appId, version }) =>
        sql`SELECT records_json FROM bot_app_snapshots WHERE app_id = ${appId} AND version = ${version}`,
    });
    const snapshotVersions = SqlSchema.findAll({
      Request: BotAppId,
      Result: Schema.Struct({ version: PositiveInt }),
      execute: (id) => sql`SELECT version FROM bot_app_snapshots WHERE app_id = ${id}`,
    });
    const AskRow = Schema.Struct({ entry_id: EntryId, app_id: BotAppId, bot_id: BotId });
    const asksOf = SqlSchema.findAll({
      Request: BotAppId,
      Result: AskRow,
      execute: (id) =>
        sql`SELECT entry_id, app_id, bot_id FROM bot_app_delete_asks WHERE app_id = ${id}`,
    });
    const asksBy = SqlSchema.findAll({
      Request: BotId,
      Result: AskRow,
      execute: (id) =>
        sql`SELECT entry_id, app_id, bot_id FROM bot_app_delete_asks WHERE bot_id = ${id}`,
    });
    const askOf = SqlSchema.findOneOption({
      Request: EntryId,
      Result: AskRow,
      execute: (id) =>
        sql`SELECT entry_id, app_id, bot_id FROM bot_app_delete_asks WHERE entry_id = ${id}`,
    });

    const library = allRows(undefined).pipe(
      Effect.orDie,
      Effect.map((rows): BotAppLibrary => ({ apps: rows.map(summaryOf) })),
    );

    const subscribe = Stream.unwrap(
      Effect.gen(function* () {
        // Joined before the library is read, so no change falls between.
        const signals = yield* changes.subscribe;
        const first = yield* library;
        return Stream.concat(
          Stream.succeed(first),
          Stream.fromSubscription(signals).pipe(
            Stream.filter((scope) => scope._tag === "apps" || scope._tag === "pins"),
            Stream.mapEffect(() => library),
          ),
        ).pipe(Stream.changesWith((a: BotAppLibrary, b: BotAppLibrary) => Equal.equals(a, b)));
      }),
    );

    const require = (appId: BotAppId) =>
      rowOf(appId).pipe(
        Effect.orDie,
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(new NotFound({ resource: "bot-app" })),
            onSome: Effect.succeed,
          }),
        ),
      );

    const structureDigest = (manifest: BotAppManifest) =>
      digest.digestHex(Digest.sha256, encoder.encode(schemaStructure(manifest.collections)));

    const keepDocument = Effect.fn("BotApps.keepDocument")(function* (html: string) {
      const key = yield* digest.digestHex(Digest.sha256, encoder.encode(html));
      yield* sql`
        INSERT INTO bot_app_documents (digest, html) VALUES (${key}, ${html})
        ON CONFLICT (digest) DO NOTHING
      `.pipe(Effect.orDie);
      return key;
    });

    /** Drops versions past the newest `MAX_BOT_APP_VERSIONS`, their data, and documents no version keeps. */
    const prune = Effect.fn("BotApps.prune")(function* (appId: BotAppId, newest: number) {
      const oldest = newest - MAX_BOT_APP_VERSIONS;
      if (oldest >= 1) {
        yield* sql`DELETE FROM bot_app_versions WHERE app_id = ${appId} AND version <= ${oldest}`;
        yield* sql`DELETE FROM bot_app_snapshots WHERE app_id = ${appId} AND version <= ${oldest}`;
      }
      yield* sql`
        DELETE FROM bot_app_documents
        WHERE digest NOT IN (SELECT document_digest FROM bot_app_versions)
      `;
    }, Effect.orDie);

    const writeVersion = Effect.fn("BotApps.writeVersion")(function* (input: {
      readonly appId: BotAppId;
      readonly version: number;
      readonly manifest: BotAppManifest;
      readonly html: string;
      readonly note: string | null;
      readonly migrated: boolean;
      /** The bot that publishes it, or null when the operator restores an earlier one. */
      readonly publishedBy: BotId | null;
      readonly at: DateTime.Utc;
    }) {
      const document = yield* keepDocument(input.html);
      const structure = yield* structureDigest(input.manifest);
      yield* sql`
        INSERT INTO bot_app_versions (
          app_id, version, manifest_json, schema_digest, document_digest, note, migrated,
          published_by, published_at
        ) VALUES (
          ${input.appId}, ${input.version}, ${encodeManifest(input.manifest)}, ${structure},
          ${document}, ${input.note}, ${input.migrated ? 1 : 0}, ${input.publishedBy},
          ${timeText(input.at)}
        )
      `.pipe(Effect.orDie);
      yield* sql`
        UPDATE bot_apps SET version = ${input.version}, published_at = ${timeText(input.at)}
        WHERE id = ${input.appId}
      `.pipe(Effect.orDie);
      yield* prune(input.appId, input.version);
      yield* changes.touch({ _tag: "apps" });
    });

    /**
     * Keeps the app's records as they are, under the version about to change
     * them, then lets go of the oldest kept records past
     * `MAX_SNAPSHOT_BYTES`: restoring the versions before those can no
     * longer bring their data back. The newest is always kept.
     */
    const keepSnapshot = Effect.fn("BotApps.keepSnapshot")(function* (
      appId: BotAppId,
      version: number,
      kept: ReadonlyArray<StoredRecord>,
      at: DateTime.Utc,
    ) {
      yield* sql`
        INSERT INTO bot_app_snapshots (app_id, version, records_json, taken_at)
        VALUES (${appId}, ${version}, ${encodeSnapshot(kept)}, ${timeText(at)})
      `.pipe(Effect.orDie);
      yield* sql`
        DELETE FROM bot_app_snapshots
        WHERE app_id = ${appId} AND version IN (
          SELECT version FROM (
            SELECT version, SUM(length(CAST(records_json AS BLOB))) OVER (ORDER BY version DESC) AS upto
            FROM bot_app_snapshots WHERE app_id = ${appId}
          )
          WHERE upto > ${MAX_SNAPSHOT_BYTES} AND version <> ${version}
        )
      `.pipe(Effect.orDie);
    });

    /** Replaces the app's records, telling its data's subscribers to read them all again. */
    const replaceRecords = Effect.fn("BotApps.replaceRecords")(function* (
      appId: BotAppId,
      next: ReadonlyArray<StoredRecord>,
    ) {
      yield* records.replace(appId, next);
      yield* changes.record({ _tag: "app", appId }, "*");
    });

    /** Why records carried to a version would not fit an app's limits, or null. */
    const overLimits = (next: ReadonlyArray<StoredRecord>): string | null => {
      if (next.length > MAX_BOT_APP_RECORDS) {
        return `the app would hold more than ${MAX_BOT_APP_RECORDS} records`;
      }
      const heavy = next.find((record) => fieldsBytes(record.fields) > MAX_BOT_APP_RECORD_BYTES);
      if (heavy !== undefined) {
        return `record ${heavy.id} would weigh more than ${MAX_BOT_APP_RECORD_BYTES} bytes`;
      }
      const total = next.reduce((sum, record) => sum + fieldsBytes(record.fields), 0);
      return total > MAX_BOT_APP_DATA_BYTES
        ? `the records would weigh more than ${MAX_BOT_APP_DATA_BYTES} bytes together`
        : null;
    };

    /** Closes every open ask to delete the app as `outcome`, and wakes each bot that asked. */
    const closeAsks = Effect.fn("BotApps.closeAsks")(function* (
      entryIds: ReadonlyArray<EntryId>,
      outcome: "deleted" | "declined",
    ) {
      for (const entryId of entryIds) {
        yield* sql`DELETE FROM bot_app_delete_asks WHERE entry_id = ${entryId}`.pipe(Effect.orDie);
        const found = yield* entries.find(entryId);
        if (Option.isNone(found) || found.value.entry._tag !== "bot-app-delete") continue;
        const card = found.value.entry;
        yield* entries.update({ ...card, status: outcome });
        const { target } = found.value;
        yield* wakes.record([
          {
            botId: card.author.botId,
            kind: "system",
            audience:
              target._tag === "room"
                ? { _tag: "room", roomId: target.roomId }
                : { _tag: "conversation" },
            payload: { _tag: "bot-app-delete", cardId: card.id, outcome, app: card.app.name },
            sourceEntryId: card.id,
            hops: 0,
            retryOf: null,
            cause: { _tag: "operator" },
          },
        ]);
      }
    });

    const deleteApp = Effect.fn("BotApps.deleteApp")(function* (appId: BotAppId) {
      yield* require(appId);
      const asks = yield* asksOf(appId).pipe(Effect.orDie);
      yield* closeAsks(
        asks.map((ask) => ask.entry_id),
        "deleted",
      );
      // Its versions, records and data go with it (`ON DELETE CASCADE`), and
      // its pin (`bot_apps_unpinned`).
      yield* sql`DELETE FROM bot_apps WHERE id = ${appId}`.pipe(Effect.orDie);
      yield* sql`
        DELETE FROM bot_app_documents
        WHERE digest NOT IN (SELECT document_digest FROM bot_app_versions)
      `.pipe(Effect.orDie);
      yield* changes.record({ _tag: "app", appId }, "*", true);
      yield* changes.touch({ _tag: "apps" });
      yield* changes.touch({ _tag: "pins" });
    });

    const find = (appId: BotAppId) =>
      rowOf(appId).pipe(Effect.orDie, Effect.map(Option.map(summaryOf)));

    const state = (appId: BotAppId) =>
      rowOf(appId).pipe(
        Effect.orDie,
        Effect.map(
          Option.map((row): AppState => ({
            id: row.id,
            version: row.version,
            archived: row.archived,
            manifest: row.manifest_json,
            structure: row.schema_digest,
            dataBytes: row.data_bytes,
          })),
        ),
      );

    const open = Effect.fn("BotApps.open")(function* (appId: BotAppId, version?: Version) {
      const app = yield* require(appId);
      const versions = yield* versionRows(appId).pipe(Effect.orDie);
      const chosen = versions.find((row) => row.version === (version ?? app.version));
      if (chosen === undefined || !isDocument(chosen.html)) {
        return yield* new NotFound({ resource: "bot-app" });
      }
      return {
        app: summaryOf(app),
        version: chosen.version,
        manifest: chosen.manifest_json,
        html: chosen.html,
        writable: !app.archived && chosen.schema_digest === app.schema_digest,
      } satisfies BotAppView;
    });

    const versions = Effect.fn("BotApps.versions")(function* (appId: BotAppId) {
      const app = yield* require(appId);
      const rows = yield* versionRows(appId).pipe(Effect.orDie);
      const kept = new Set(
        (yield* snapshotVersions(appId).pipe(Effect.orDie)).map((row) => row.version),
      );
      return rows.map((row): BotAppVersion => {
        const leaving = leavingOf(rows, row.version);
        return {
          version: row.version,
          note: row.note,
          publishedAt: row.published_at,
          migrated: row.migrated,
          publishedBy: row.published_by,
          restoresData:
            row.schema_digest === app.schema_digest ? null : leaving !== null && kept.has(leaving),
        };
      });
    });

    const publish = Effect.fn("BotApps.publish")(function* (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly slug: BotAppSlug;
      readonly appId: BotAppId | null;
      readonly note: string | null;
      readonly place: CallPlace;
    }) {
      const bot = yield* store.find(input.botId);
      const root = Option.flatMap(bot, (found) => found.workspaceRoot);
      if (Option.isNone(root)) {
        return {
          _tag: "refused",
          problem: "Your workspace is not ready yet.",
        } satisfies Publication;
      }
      const bundled = yield* bundleApp(input.slug, (given, limit) =>
        Effect.scoped(readWorkspaceFile(root.value, given, limit)).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        ),
      );
      return yield* receipts.once({
        commandId: input.commandId,
        method: "app.publish",
        payload: { botId: input.botId, slug: input.slug, appId: input.appId, note: input.note },
        result: Publication,
        apply: Effect.gen(function* () {
          if (bundled._tag === "refused")
            return { _tag: "refused", problem: bundled.problem } satisfies Publication;
          const { manifest, html } = bundled;
          const at = yield* DateTime.now;
          const bytes = encoder.encode(html).length;
          // Any bot publishes any app by its id; without one, the folder is
          // the caller's own app, or a new one.
          const existing =
            input.appId === null
              ? yield* rowBySlug({ botId: input.botId, slug: input.slug }).pipe(Effect.orDie)
              : yield* rowOf(input.appId).pipe(Effect.orDie);
          if (input.appId !== null && Option.isNone(existing)) {
            return {
              _tag: "refused",
              problem: `No app has the id ${input.appId}: \`list_apps\` lists them.`,
            } satisfies Publication;
          }

          if (Option.isNone(existing)) {
            const [count] = yield* sql<{ readonly n: number }>`
              SELECT COUNT(*) AS n FROM bot_apps WHERE made_by = ${input.botId}
            `.pipe(Effect.orDie);
            if ((count?.n ?? 0) >= MAX_BOT_APPS_PER_BOT) {
              return {
                _tag: "refused",
                problem: `You have made ${MAX_BOT_APPS_PER_BOT} apps, as many as a bot may. Ask your user to delete one you no longer need.`,
              } satisfies Publication;
            }
            const appId = BotAppId.make(yield* ids.make("bapp"));
            yield* sql`
              INSERT INTO bot_apps (id, made_by, slug, version, created_at, published_at)
              VALUES (${appId}, ${input.botId}, ${input.slug}, 1, ${timeText(at)}, ${timeText(at)})
            `.pipe(Effect.orDie);
            yield* writeVersion({
              appId,
              version: 1,
              manifest,
              html,
              note: input.note,
              migrated: false,
              publishedBy: input.botId,
              at,
            });
            const shown = yield* showPublication(
              input.botId,
              input.place,
              appId,
              1,
              manifest,
              input.note,
            );
            return {
              _tag: "published",
              appId,
              version: 1,
              migrated: false,
              bytes,
              shown,
            } satisfies Publication;
          }

          const app = existing.value;
          if (app.archived) {
            return {
              _tag: "refused",
              problem: `${app.manifest_json.name} is archived: bring it back with \`archive_app\` (archived: false) before publishing it again.`,
            } satisfies Publication;
          }
          const document = yield* digest.digestHex(Digest.sha256, encoder.encode(html));
          if (
            document === app.document_digest &&
            encodeManifest(manifest) === encodeManifest(app.manifest_json)
          ) {
            return { _tag: "unchanged", appId: app.id, version: app.version } satisfies Publication;
          }
          const version = app.version + 1;
          const structure = yield* structureDigest(manifest);
          let migrated = false;
          if (structure !== app.schema_digest) {
            const refusal = yield* migrate(app, manifest, version, at);
            if (refusal !== null)
              return { _tag: "refused", problem: refusal } satisfies Publication;
            migrated = true;
          }
          yield* writeVersion({
            appId: app.id,
            version,
            manifest,
            html,
            note: input.note,
            migrated,
            publishedBy: input.botId,
            at,
          });
          const shown = yield* showPublication(
            input.botId,
            input.place,
            app.id,
            version,
            manifest,
            input.note,
          );
          return {
            _tag: "published",
            appId: app.id,
            version,
            migrated,
            bytes,
            shown,
          } satisfies Publication;
        }),
      });
    });

    /**
     * Carries the app's records to `manifest`'s collections for `version`,
     * keeping them as they were; why it cannot, or null once done.
     */
    const migrate = Effect.fn("BotApps.migrate")(function* (
      app: AppRow,
      manifest: BotAppManifest,
      version: number,
      at: DateTime.Utc,
    ) {
      const [changedSince] = yield* sql<{ readonly version: number | null }>`
        SELECT MAX(version) AS version FROM bot_app_versions
        WHERE app_id = ${app.id} AND migrated = 1
      `.pipe(Effect.orDie);
      // The records have had these collections since `since`: steps written
      // from an earlier version, left in the file, already ran and are ignored.
      const since = changedSince?.version ?? 1;
      const given = manifest.migrations;
      const current = given !== undefined && given.from >= since && given.from <= app.version;
      const planned = planMigration(
        app.manifest_json.collections,
        manifest.collections,
        current ? given.steps : [],
      );
      if (planned._tag === "same") return null;
      if (planned._tag === "refused") {
        const stale =
          given !== undefined && !current
            ? ` The steps in migrations are from version ${given.from}, and the records have version ${app.version}'s collections: write them from version ${app.version}.`
            : "";
        return `The collections differ from version ${app.version}'s in ways no step covers: ${planned.problems.join("; ")}.${stale}`;
      }
      const before = yield* records.all(app.id);
      const carried = migrateRecords(before, planned.plan, manifest.collections);
      if (carried._tag === "refused") {
        return `Record ${carried.record} does not fit version ${version}: ${carried.detail}. Nothing was published.`;
      }
      const over = overLimits(carried.records);
      if (over !== null) return `After the migration, ${over}. Nothing was published.`;
      yield* keepSnapshot(app.id, version, before, at);
      yield* replaceRecords(app.id, carried.records);
      return null;
    });

    /** The publication's entry where the call's turn speaks, or in a routine's bot's conversation. */
    const showPublication = Effect.fn("BotApps.showPublication")(function* (
      botId: BotId,
      place: CallPlace,
      appId: BotAppId,
      version: number,
      manifest: BotAppManifest,
      note: string | null,
    ) {
      const target = yield* targetOfChange(botId, place);
      if (target === null) return false;
      yield* entries.append({
        target,
        entry: {
          _tag: "bot-app",
          author: { _tag: "bot", botId },
          app: {
            appId,
            name: manifest.name,
            icon: manifest.icon,
            version: PositiveInt.make(version),
            note,
          },
        },
      });
      return true;
    });

    const update = Effect.fn("BotApps.update")(function* (input: {
      readonly commandId: CommandId;
      readonly appId: BotAppId;
      readonly pinned?: boolean;
      readonly archived?: boolean;
    }) {
      return yield* receipts
        .once({
          commandId: input.commandId,
          method: "app.update",
          payload: input,
          result: Schema.Void,
          apply: Effect.gen(function* () {
            const app = yield* require(input.appId);
            const archived = input.archived ?? app.archived;
            if (input.pinned === true && archived)
              return yield* new Conflict({ reason: "app-archived" });
            if (input.archived !== undefined && input.archived !== app.archived) {
              yield* sql`UPDATE bot_apps SET archived = ${archived ? 1 : 0} WHERE id = ${app.id}`.pipe(
                Effect.orDie,
              );
              yield* changes.touch({ _tag: "apps" });
            }
            const key = { _tag: "app", appId: app.id } as const;
            if (archived) yield* pins.set(key, false);
            else if (input.pinned !== undefined) yield* pins.set(key, input.pinned);
          }),
        })
        .pipe(Effect.andThen(require(input.appId)), Effect.map(summaryOf));
    });

    const remove = Effect.fn("BotApps.remove")(function* (input: {
      readonly commandId: CommandId;
      readonly appId: BotAppId;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "app.delete",
        payload: input,
        result: Schema.Void,
        apply: deleteApp(input.appId),
      });
    });

    const restore = Effect.fn("BotApps.restore")(function* (input: {
      readonly commandId: CommandId;
      readonly appId: BotAppId;
      readonly version: Version;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "app.restore",
        payload: input,
        result: Schema.Void,
        apply: Effect.gen(function* () {
          const app = yield* require(input.appId);
          if (app.archived) return yield* new Conflict({ reason: "app-archived" });
          const rows = yield* versionRows(app.id).pipe(Effect.orDie);
          const chosen = rows.find((row) => row.version === input.version);
          if (chosen === undefined) return yield* new NotFound({ resource: "bot-app" });
          const at = yield* DateTime.now;
          const version = app.version + 1;
          const note = `Version ${chosen.version} again`;
          let migrated = false;
          if (chosen.schema_digest !== app.schema_digest) {
            const leaving = leavingOf(rows, chosen.version);
            const snapshot =
              leaving === null
                ? Option.none()
                : yield* snapshotOf({ appId: app.id, version: PositiveInt.make(leaving) }).pipe(
                    Effect.orDie,
                  );
            if (Option.isNone(snapshot)) return yield* new Invalid({ reason: "app-version" });
            const kept = yield* decodeSnapshot(snapshot.value.records_json).pipe(Effect.orDie);
            const fitted = fitRecords(kept, chosen.manifest_json.collections);
            if (overLimits(fitted) !== null) return yield* new Invalid({ reason: "app-version" });
            yield* keepSnapshot(app.id, version, yield* records.all(app.id), at);
            yield* replaceRecords(app.id, fitted);
            migrated = true;
          }
          yield* writeVersion({
            appId: app.id,
            version,
            manifest: chosen.manifest_json,
            html: chosen.html,
            note,
            migrated,
            publishedBy: null,
            at,
          });
        }),
      });
      return summaryOf(yield* require(input.appId));
    });

    const askDelete = Effect.fn("BotApps.askDelete")(function* (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly appId: BotAppId;
      readonly place: CallPlace;
    }) {
      return yield* receipts.once({
        commandId: input.commandId,
        method: "app.askDelete",
        payload: { botId: input.botId, appId: input.appId },
        result: Schema.NullOr(EntryId),
        apply: Effect.gen(function* () {
          const app = yield* require(input.appId);
          const open = (yield* asksOf(app.id).pipe(Effect.orDie)).find(
            (ask) => ask.bot_id === input.botId,
          );
          if (open !== undefined) return open.entry_id;
          const target = yield* targetOfCall(input.botId, input.place);
          if (target === null) return null;
          const card = yield* entries.append({
            target,
            entry: {
              _tag: "bot-app-delete",
              author: { _tag: "bot", botId: input.botId },
              app: { appId: app.id, name: app.manifest_json.name, icon: app.manifest_json.icon },
              status: "pending",
            },
          });
          yield* sql`
            INSERT INTO bot_app_delete_asks (entry_id, app_id, bot_id)
            VALUES (${card.id}, ${app.id}, ${input.botId})
          `.pipe(Effect.orDie);
          return card.id;
        }),
      });
    });

    const confirmDelete = Effect.fn("BotApps.confirmDelete")(function* (input: {
      readonly commandId: CommandId;
      readonly entryId: EntryId;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "card.answer",
        payload: { entryId: input.entryId, answer: "bot-app-delete" },
        result: Schema.Void,
        apply: Effect.gen(function* () {
          const ask = yield* askOf(input.entryId).pipe(Effect.orDie);
          if (Option.isNone(ask)) return yield* new Conflict({ reason: "card-closed" });
          yield* deleteApp(ask.value.app_id);
        }),
      });
    });

    const declineDelete = Effect.fn("BotApps.declineDelete")(function* (card: BotAppDeleteEntry) {
      if (Option.isNone(yield* askOf(card.id).pipe(Effect.orDie))) return false;
      yield* closeAsks([card.id], "declined");
      return true;
    });

    const checkout = Effect.fn("BotApps.checkout")(function* (input: {
      readonly botId: BotId;
      readonly appId: BotAppId;
      readonly folder: BotAppSlug;
    }) {
      const app = yield* require(input.appId);
      const root = Option.flatMap(yield* store.find(input.botId), (found) => found.workspaceRoot);
      if (Option.isNone(root)) {
        return { _tag: "refused", problem: "Your workspace is not ready yet." } satisfies Checkout;
      }
      const newest = (yield* versionRows(app.id).pipe(Effect.orDie)).find(
        (row) => row.version === app.version,
      );
      if (newest === undefined) return yield* new NotFound({ resource: "bot-app" });
      const { migrations: _ran, ...manifest } = newest.manifest_json;
      const written = yield* writeAppFolder(root.value, input.folder, [
        ["app.json", `${encodeManifestFile(manifest)}\n`],
        ["index.html", newest.html],
      ]).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
      switch (written._tag) {
        case "written":
          return { _tag: "written", version: newest.version } satisfies Checkout;
        case "exists":
          return {
            _tag: "refused",
            problem: `apps/${input.folder}/ is already in your workspace: name another folder, or delete it first.`,
          } satisfies Checkout;
        case "outside":
          return {
            _tag: "refused",
            problem: "apps/ in your workspace leads out of it.",
          } satisfies Checkout;
        case "unwritable":
          return {
            _tag: "refused",
            problem: `apps/${input.folder}/ could not be written in your workspace.`,
          } satisfies Checkout;
      }
    });

    const botRemoved = Effect.fn("BotApps.botRemoved")(function* (botId: BotId) {
      for (const ask of yield* asksBy(botId).pipe(Effect.orDie)) {
        yield* sql`DELETE FROM bot_app_delete_asks WHERE entry_id = ${ask.entry_id}`.pipe(
          Effect.orDie,
        );
        const found = yield* entries.find(ask.entry_id);
        if (Option.isSome(found) && found.value.entry._tag === "bot-app-delete") {
          yield* entries.update({ ...found.value.entry, status: "withdrawn" });
        }
      }
    });

    return BotApps.of({
      library,
      subscribe,
      find,
      state,
      open,
      versions,
      publish,
      update,
      remove,
      restore,
      askDelete,
      checkout,
      botRemoved,
      confirmDelete,
      declineDelete,
    });
  }),
).pipe(Layer.provide(Digest.layerWebCrypto));
