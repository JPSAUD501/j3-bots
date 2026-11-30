// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Bot apps (decision 0131): a small app a bot makes for its operator, such
 * as a shopping list, a medicine log or a scoreboard, and the data people
 * and bots keep in it together. A bot writes the app's folder in its
 * workspace (`apps/<slug>/`: `app.json`, the manifest, and `index.html`) and
 * publishes it with `publish_app`; each publication is an immutable version
 * the server keeps. Clients draw an app in the frame a connector's app is
 * drawn in (`connectorApp.ts`), with no network, and the app reads and writes
 * its collections through the host (`docs/architecture/clients.md`, "Bot
 * apps"). The collections are typed by the manifest and live in the server's
 * database; every change reaches every device that shows the app.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { BotId, CommandId, PositiveInt, Sequence } from "./base.ts";
import { fitsUtf8, MAX_CONNECTOR_APP_BYTES } from "./connectorApp.ts";
import { CommandError, NotFound } from "./errors.ts";

// ---- Limits ---------------------------------------------------------------------------

/** The most an app's published document, its assets inlined, may weigh as UTF-8: a connector app's limit. */
export const MAX_BOT_APP_BYTES = MAX_CONNECTOR_APP_BYTES;

/** The most collections an app declares. */
export const MAX_BOT_APP_COLLECTIONS = 16;

/** The most fields a collection declares. */
export const MAX_BOT_APP_FIELDS = 32;

/** The most records an app holds, in all its collections together. */
export const MAX_BOT_APP_RECORDS = 5_000;

/** The most one record's fields weigh, as JSON. */
export const MAX_BOT_APP_RECORD_BYTES = 16 * 1024;

/** The most an app's records weigh together, as JSON. */
export const MAX_BOT_APP_DATA_BYTES = 10 * 1024 * 1024;

/** The most versions of an app the server keeps; older ones are let go, oldest first. */
export const MAX_BOT_APP_VERSIONS = 20;

/** The most operations one write carries. */
export const MAX_BOT_APP_WRITE_OPS = 50;

/** The most apps one bot keeps, archived ones included. */
export const MAX_BOT_APPS_PER_BOT = 50;

/** The longest text field, unless its own `maxLength` says less. */
export const MAX_BOT_APP_TEXT_LENGTH = 4_000;

/** The longest note a bot writes about a version. */
export const MAX_BOT_APP_NOTE_LENGTH = 500;

// ---- Names ----------------------------------------------------------------------------

/** An app, as the server names it. */
export const BotAppId = Schema.String.check(Schema.isPattern(/^bapp_[0-9a-z]{16,40}$/)).pipe(
  Schema.brand("BotAppId"),
);
export type BotAppId = typeof BotAppId.Type;

/** An app's folder in its bot's workspace, `apps/<slug>/`, and the name its bot calls it by. */
export const BotAppSlug = Schema.String.check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/),
).pipe(Schema.brand("BotAppSlug"));
export type BotAppSlug = typeof BotAppSlug.Type;

/** A collection's or a field's name: a letter, then letters, digits or `_`, at most 32. */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][A-Za-z0-9_]{0,31}$/));

export const AppCollectionName = Name;
export type AppCollectionName = typeof AppCollectionName.Type;

export const AppFieldName = Name;
export type AppFieldName = typeof AppFieldName.Type;

/**
 * A record, by an id unique in its app. Whoever creates it may choose it, so
 * a device creates a record while offline and changes it again before the
 * server has it, and sending the same creation twice makes one record.
 */
export const AppRecordId = Schema.String.check(Schema.isPattern(/^rec_[0-9a-z]{12,40}$/)).pipe(
  Schema.brand("AppRecordId"),
);
export type AppRecordId = typeof AppRecordId.Type;

/**
 * The icons an app may be shown with, by their Lucide names: a fixed set, so
 * every client draws each one, and an app brings no image of its own for it.
 */
export const BOT_APP_ICONS = [
  "shopping-basket",
  "shopping-cart",
  "list-checks",
  "list-todo",
  "clipboard-list",
  "notebook-pen",
  "pill",
  "heart-pulse",
  "trophy",
  "dice-5",
  "gamepad-2",
  "plane",
  "map",
  "luggage",
  "wallet",
  "piggy-bank",
  "receipt",
  "calculator",
  "chart-column",
  "package",
  "truck",
  "house",
  "utensils",
  "chef-hat",
  "calendar",
  "calendar-check",
  "clock",
  "book-open",
  "graduation-cap",
  "dumbbell",
  "bike",
  "baby",
  "dog",
  "paw-print",
  "leaf",
  "sprout",
  "gift",
  "party-popper",
  "music",
  "film",
  "car",
  "wrench",
  "briefcase",
  "users",
  "star",
  "heart",
  "target",
  "sparkles",
] as const;
export const BotAppIcon = Schema.Literals(BOT_APP_ICONS);
export type BotAppIcon = typeof BotAppIcon.Type;

/** An app's name, as people read it. */
export const BotAppName = Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(40));

// ---- The manifest ---------------------------------------------------------------------

const required = { required: Schema.optionalKey(Schema.Boolean) };
const label = { label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))) };

/** A date, `2026-12-24`. */
export const AppDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/),
);

/** A moment, as ISO 8601 with its offset or `Z`: `2026-12-24T18:30:00-03:00`. */
export const AppDateTime = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/),
);

/** An ISO 4217 currency code, `BRL`. */
const Currency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/));

/**
 * A field of a collection, by its `type`, and what a record's value of it
 * is: `text` a string, `number` a finite number, `boolean`, `date` an
 * `AppDate`, `datetime` an `AppDateTime`, `choice` one of its options,
 * `money` an integer of the currency's minor units (cents), `ref` the id of
 * a record of the collection it names. Any field may be left out of a
 * record or set to null, unless it is `required`.
 */
export const AppFieldSpec = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("text"),
    ...required,
    ...label,
    maxLength: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_BOT_APP_TEXT_LENGTH })),
    ),
    default: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("number"),
    ...required,
    ...label,
    integer: Schema.optionalKey(Schema.Boolean),
    min: Schema.optionalKey(Schema.Finite),
    max: Schema.optionalKey(Schema.Finite),
    default: Schema.optionalKey(Schema.Finite),
  }),
  Schema.Struct({
    type: Schema.Literal("boolean"),
    ...label,
    default: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("date"), ...required, ...label }),
  Schema.Struct({ type: Schema.Literal("datetime"), ...required, ...label }),
  Schema.Struct({
    type: Schema.Literal("choice"),
    ...required,
    ...label,
    options: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(50),
    ),
    default: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("money"), ...required, ...label, currency: Currency }),
  Schema.Struct({
    type: Schema.Literal("ref"),
    ...required,
    ...label,
    collection: AppCollectionName,
  }),
]);
export type AppFieldSpec = typeof AppFieldSpec.Type;
export type AppFieldType = AppFieldSpec["type"];

/** The fields a record carries for itself, which a collection may be ordered by. */
export const AppSystemField = Schema.Literals(["createdAt", "updatedAt"]);
export type AppSystemField = typeof AppSystemField.Type;

/**
 * Who may write a collection: anyone who sees the app (`everyone`), the
 * operator only, or bots only, as for a log only bots keep.
 */
export const AppWriters = Schema.Literals(["everyone", "operator", "bots"]);
export type AppWriters = typeof AppWriters.Type;

export const AppCollectionSpec = Schema.Struct({
  ...label,
  fields: Schema.Record(AppFieldName, AppFieldSpec),
  /** The order `list` gives records in; by when they were made, oldest first, without it. */
  order: Schema.optionalKey(
    Schema.Struct({
      field: Schema.String,
      direction: Schema.Literals(["asc", "desc"]),
    }),
  ),
  writers: Schema.optionalKey(AppWriters),
});
export type AppCollectionSpec = typeof AppCollectionSpec.Type;

/** A field's value as a migration fills it in. */
const Fill = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);

/**
 * One step of a migration, from the schema of an app's previous version to
 * its new one. A step that loses data says so with `drop: true`; there is no
 * step that runs code. See `docs/architecture/server.md`, "Bot apps".
 */
export const AppMigrationStep = Schema.Union([
  Schema.Struct({
    step: Schema.Literal("addField"),
    collection: AppCollectionName,
    field: AppFieldName,
    /** The value every record already there is given; a required field needs one. */
    fill: Schema.optionalKey(Fill),
  }),
  Schema.Struct({
    step: Schema.Literal("renameField"),
    collection: AppCollectionName,
    from: AppFieldName,
    to: AppFieldName,
  }),
  Schema.Struct({
    step: Schema.Literal("removeField"),
    collection: AppCollectionName,
    field: AppFieldName,
    drop: Schema.Literal(true),
  }),
  Schema.Struct({
    step: Schema.Literal("changeField"),
    collection: AppCollectionName,
    field: AppFieldName,
    /** For a choice: what each old option becomes. An option it leaves out keeps its value if the new field takes it. */
    map: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    /** What a value the new field does not take becomes: cleared, or the whole publication refused. */
    otherwise: Schema.Literals(["clear", "refuse"]),
  }),
  Schema.Struct({ step: Schema.Literal("addCollection"), collection: AppCollectionName }),
  Schema.Struct({
    step: Schema.Literal("renameCollection"),
    from: AppCollectionName,
    to: AppCollectionName,
  }),
  Schema.Struct({
    step: Schema.Literal("removeCollection"),
    collection: AppCollectionName,
    drop: Schema.Literal(true),
  }),
]);
export type AppMigrationStep = typeof AppMigrationStep.Type;

/** The most steps one publication migrates by. */
export const MAX_BOT_APP_MIGRATION_STEPS = 50;

/**
 * How the records of version `from` become this version's: the steps, in
 * order. They apply while the app's collections are still those of `from`,
 * and are ignored otherwise: by a publication that leaves the collections as
 * they are, and once the collections changed again after `from`, so steps
 * left in the file never run twice.
 */
export const AppMigration = Schema.Struct({
  from: PositiveInt,
  steps: Schema.Array(AppMigrationStep).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_BOT_APP_MIGRATION_STEPS),
  ),
});
export type AppMigration = typeof AppMigration.Type;

/**
 * An app's `app.json`. A version whose collections differ from the app's
 * needs `migrations` that cover the difference, or the server refuses it.
 */
export const BotAppManifest = Schema.Struct({
  format: Schema.Literal(1),
  name: BotAppName,
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(140))),
  icon: BotAppIcon,
  collections: Schema.Record(AppCollectionName, AppCollectionSpec),
  migrations: Schema.optionalKey(AppMigration),
});
export type BotAppManifest = typeof BotAppManifest.Type;

/** A manifest's collections: what a version's data is checked against. */
export type AppSchema = BotAppManifest["collections"];

// ---- Records --------------------------------------------------------------------------

/** A field's value in a record: what its field's type takes (`AppFieldSpec`), or null. */
export const AppFieldValue = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Null,
]);
export type AppFieldValue = typeof AppFieldValue.Type;

export const AppFields = Schema.Record(AppFieldName, AppFieldValue);
export type AppFields = typeof AppFields.Type;

/** Who made or last changed a record. */
export const AppAuthor = Schema.Union([
  Schema.TaggedStruct("operator", {}),
  Schema.TaggedStruct("bot", { botId: BotId }),
]);
export type AppAuthor = typeof AppAuthor.Type;

export const AppRecord = Schema.Struct({
  id: AppRecordId,
  collection: AppCollectionName,
  fields: AppFields,
  /** Counts the record's changes from 1: a write that names `ifRev` applies only at that one. */
  rev: PositiveInt,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
  createdBy: AppAuthor,
  updatedBy: AppAuthor,
});
export type AppRecord = typeof AppRecord.Type;

/**
 * One operation of a write. `patch` sets the fields it names and leaves the
 * rest; the last write to a field wins, unless `ifRev` asks for the record
 * as it was read. `increment` adds to a number field, so two people counting
 * at once never lose a point.
 */
export const AppWriteOp = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("create"),
    collection: AppCollectionName,
    /** Chosen by the device that creates it; the server chooses one without it. */
    id: Schema.optionalKey(AppRecordId),
    fields: AppFields,
  }),
  Schema.Struct({
    op: Schema.Literal("patch"),
    id: AppRecordId,
    fields: AppFields,
    ifRev: Schema.optionalKey(PositiveInt),
  }),
  Schema.Struct({
    op: Schema.Literal("increment"),
    id: AppRecordId,
    field: AppFieldName,
    by: Schema.Finite,
  }),
  Schema.Struct({
    op: Schema.Literal("remove"),
    id: AppRecordId,
    ifRev: Schema.optionalKey(PositiveInt),
  }),
]);
export type AppWriteOp = typeof AppWriteOp.Type;

export const AppWriteOps = Schema.Array(AppWriteOp).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_BOT_APP_WRITE_OPS),
);

/**
 * Why a write applied nothing. Its operations apply together or not at all.
 *
 * - `invalid`: a value its field does not take, a field or collection the
 *   app does not declare, a required field left empty. `detail` names it.
 * - `missing`: a record it names is not there (removed meanwhile).
 * - `conflict`: a record changed since the `ifRev` it named.
 * - `exists`: a creation names an id a record has.
 * - `not-allowed`: the collection's `writers` leave out whoever writes.
 * - `stale`: the app was published again with other collections; the version
 *   that wrote is read-only until it is reloaded.
 * - `archived`: the app is archived, and takes no changes.
 * - `quota`: past a limit (`MAX_BOT_APP_RECORDS`, `MAX_BOT_APP_RECORD_BYTES`,
 *   `MAX_BOT_APP_DATA_BYTES`). `detail` names it.
 * - `busy`: more writes than the app takes at once; trying again shortly works.
 */
export const AppWriteRefusal = Schema.Literals([
  "invalid",
  "missing",
  "conflict",
  "exists",
  "not-allowed",
  "stale",
  "archived",
  "quota",
  "busy",
]);
export type AppWriteRefusal = typeof AppWriteRefusal.Type;

export const AppWriteOutcome = Schema.Union([
  Schema.TaggedStruct("applied", {
    /** Each record the write created or changed, as it is now. */
    records: Schema.Array(AppRecord),
    removed: Schema.Array(AppRecordId),
  }),
  Schema.TaggedStruct("refused", {
    reason: AppWriteRefusal,
    /** In English, for the app's or the bot's author: which operation, field or limit. */
    detail: Schema.String,
  }),
]);
export type AppWriteOutcome = typeof AppWriteOutcome.Type;

// ---- Apps and versions ----------------------------------------------------------------

/**
 * An app, as the Apps page and the Pinned strip show it. An app is the
 * operator's, as a bot is: the bot that made it is only who made it.
 */
export const BotAppSummary = Schema.Struct({
  id: BotAppId,
  /**
   * The bot that made it, from whose workspace its versions are published.
   * It may since have been deleted: the app stays as it was, and a client
   * names its maker as it names a deleted bot in a room.
   */
  madeBy: BotId,
  /** The folder of its maker's workspace it is published from, `apps/<slug>/`. */
  slug: BotAppSlug,
  name: BotAppName,
  description: Schema.NullOr(Schema.String),
  icon: BotAppIcon,
  /** The version clients draw now. */
  version: PositiveInt,
  /** What the bot wrote about the version, if anything. */
  note: Schema.NullOr(Schema.String),
  /** In the Pinned strip, whose order the roster's `pins` gives. Never while archived. */
  pinned: Schema.Boolean,
  archived: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
  publishedAt: Schema.DateTimeUtc,
});
export type BotAppSummary = typeof BotAppSummary.Type;

/** What `apps.subscribe` sends: every app, archived ones too, most recently published first. */
export const BotAppLibrary = Schema.Struct({ apps: Schema.Array(BotAppSummary) });
export type BotAppLibrary = typeof BotAppLibrary.Type;

/** An app's document, as its version keeps it: well-formed HTML within `MAX_BOT_APP_BYTES`. */
export const BotAppHtml = Schema.String.check(
  Schema.isPattern(/\S/),
  Schema.makeFilter(
    (html: string) => html.isWellFormed() || "a document that is not well-formed Unicode text",
  ),
  Schema.makeFilter(
    (html: string) =>
      fitsUtf8(html, MAX_BOT_APP_BYTES) || `a document of more than ${MAX_BOT_APP_BYTES} bytes`,
  ),
);

/**
 * A version of an app, ready to draw. `writable` is false for a version
 * whose collections are no longer the app's (`stale` writes), and for an
 * archived app: a client shows such a version read-only.
 */
export const BotAppView = Schema.Struct({
  app: BotAppSummary,
  version: PositiveInt,
  manifest: BotAppManifest,
  html: BotAppHtml,
  writable: Schema.Boolean,
});
export type BotAppView = typeof BotAppView.Type;

/** A version, as the versions list shows it. */
export const BotAppVersion = Schema.Struct({
  version: PositiveInt,
  note: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
  /** Whether its collections differ from the version before it: its publication migrated the data. */
  migrated: Schema.Boolean,
  /**
   * The bot that published it, any bot and not only the app's maker, or
   * null for a version the operator restored. It may since be deleted.
   */
  publishedBy: Schema.NullOr(BotId),
  /**
   * Whether restoring it brings back its data as it was too: its collections
   * differ from the app's now, and the server still keeps the data from
   * before they changed. False once that data is let go, when it cannot be
   * restored (`Invalid("app-version")`). Null when restoring it needs no
   * data restored.
   */
  restoresData: Schema.NullOr(Schema.Boolean),
});
export type BotAppVersion = typeof BotAppVersion.Type;

/**
 * The entry a publication leaves in its bot's reply, where the call that
 * published happened: the app's card for its first version, a line after
 * that. A routine's turn leaves none.
 */
export const BotAppRef = Schema.Struct({
  appId: BotAppId,
  name: BotAppName,
  icon: BotAppIcon,
  version: PositiveInt,
  note: Schema.NullOr(Schema.String),
});
export type BotAppRef = typeof BotAppRef.Type;

/** What an app's data subscription sends: every record first, then each change. */
export const AppDataFrame = Schema.Union([
  Schema.TaggedStruct("snapshot", { sequence: Sequence, records: Schema.Array(AppRecord) }),
  Schema.TaggedStruct("changed", {
    sequence: Sequence,
    upsert: Schema.Array(AppRecord),
    remove: Schema.Array(AppRecordId),
  }),
]);
export type AppDataFrame = typeof AppDataFrame.Type;

/** How an app's data is read, for a bot's tool or a frame that asks for some of it. */
export const AppDataQuery = Schema.Struct({
  /** Only this collection's records; every collection's without it. */
  collection: Schema.optionalKey(AppCollectionName),
  /** Records whose fields equal these. */
  where: Schema.optionalKey(AppFields),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_BOT_APP_RECORDS })),
  ),
});
export type AppDataQuery = typeof AppDataQuery.Type;

const command = { commandId: CommandId };

/**
 * The apps and their data. A client calls these only on a server whose
 * roster snapshot carries `apps`.
 */
export const BotAppRpcs = RpcGroup.make(
  /** Every app now, then the whole library again after each change, whoever made it. */
  Rpc.make("apps.subscribe", { success: BotAppLibrary, stream: true }),
  /** A version of an app, the current one without `version`. `NotFound("bot-app")` for neither. */
  Rpc.make("app.open", {
    payload: { appId: BotAppId, version: Schema.optionalKey(PositiveInt) },
    success: BotAppView,
    error: NotFound,
  }),
  /** The versions the server keeps, newest first. */
  Rpc.make("app.versions", {
    payload: { appId: BotAppId },
    success: Schema.Array(BotAppVersion),
    error: NotFound,
  }),
  /**
   * The app's records, then each change, whoever made it. Resumes after
   * `after`, the sequence of the last frame applied, or starts over with a
   * snapshot when the server cannot replay that far.
   */
  Rpc.make("app.data.subscribe", {
    payload: { appId: BotAppId, after: Schema.NullOr(Sequence) },
    success: AppDataFrame,
    error: NotFound,
    stream: true,
  }),
  /**
   * A write of the operator's, from `version` of the app: its operations
   * apply together, or the outcome says why none did. Sent again with the
   * same command id, it applies once and answers the same.
   */
  Rpc.make("app.data.write", {
    payload: { ...command, appId: BotAppId, version: PositiveInt, ops: AppWriteOps },
    success: AppWriteOutcome,
    error: CommandError,
  }),
  /**
   * The operator pins or unpins an app, at the end of the Pinned strip
   * (`pins.arrange` orders it), or archives it or brings it back. Archiving
   * unpins it; an archived app takes no writes and cannot be pinned
   * (`Conflict("app-archived")`).
   */
  Rpc.make("app.update", {
    payload: {
      ...command,
      appId: BotAppId,
      pinned: Schema.optionalKey(Schema.Boolean),
      archived: Schema.optionalKey(Schema.Boolean),
    },
    error: CommandError,
  }),
  /**
   * Deletes an app, its versions and its records. The operator deletes
   * directly; a bot asks them first, on a `bot-app-delete` card.
   */
  Rpc.make("app.delete", { payload: { ...command, appId: BotAppId }, error: CommandError }),
  /**
   * Publishes an earlier version again, as the app's newest. When its
   * collections differ from the app's now, its data comes back as it was
   * before they changed (`BotAppVersion.restoresData`), and what changed
   * since is lost; `Invalid("app-version")` for a version whose data the
   * server no longer keeps.
   */
  Rpc.make("app.restore", {
    payload: { ...command, appId: BotAppId, version: PositiveInt },
    success: BotAppSummary,
    error: CommandError,
  }),
);
