// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppAuthor,
  type AppDataFrame,
  type AppDataQuery,
  type AppRecord,
  AppRecordId,
  type AppWriteOp,
  AppWriteOutcome,
  type BotAppId,
  type CommandId,
  type Conflict,
  NotFound,
  PositiveInt,
  type Sequence,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { Ids } from "../Ids.ts";
import { ChangeLog, scopeKey } from "../persistence/ChangeLog.ts";
import { transactional } from "../persistence/transaction.ts";
import { appRecords, toAppRecord } from "./appRecords.ts";
import { applyWrite, namedIds, own } from "./appSchema.ts";
import { BotApps } from "./BotApps.ts";

/** The most writes one app takes in a second, from everyone together. */
const MAX_APP_WRITES_PER_SECOND = 20;

/** An app's records, as a bot or a channel reads them. */
export interface AppSnapshot {
  /** The app's newest version, whose collections the records are of. */
  readonly version: typeof PositiveInt.Type;
  readonly records: ReadonlyArray<AppRecord>;
}

/**
 * The records of bot apps (decision 0131), and every change to them: from
 * the operator's frames, a bot's tools, or a channel of theirs. Each write
 * applies all its operations or none, and is recorded under the app's scope
 * of the `ChangeLog`, which its subscribers resume from. `snapshot` and
 * `write` are the one way to an app's data, for the RPCs and any channel
 * alike.
 */
export class AppData extends Context.Service<
  AppData,
  {
    /**
     * The app's records, then each change. Resumes after `after`, or starts
     * with a snapshot; a migration or a restore of its records sends a new
     * one. Fails with `NotFound("bot-app")` once the app is deleted.
     */
    readonly subscribe: (
      appId: BotAppId,
      after: Sequence | null,
    ) => Stream.Stream<AppDataFrame, NotFound>;
    /** The records now, oldest first: those `query` matches, when given. */
    readonly snapshot: (
      appId: BotAppId,
      query?: AppDataQuery,
    ) => Effect.Effect<AppSnapshot, NotFound>;
    /**
     * A write by `author`, from `version` of the app (null for its newest, as
     * a bot or a channel writes): applied once under its command id.
     */
    readonly write: (input: {
      readonly commandId: CommandId;
      readonly appId: BotAppId;
      readonly version: typeof PositiveInt.Type | null;
      readonly author: AppAuthor;
      readonly ops: ReadonlyArray<AppWriteOp>;
    }) => Effect.Effect<AppWriteOutcome, NotFound | Conflict>;
  }
>()("@j3-bots/server/apps/AppData") {}

export const layer = Layer.effect(
  AppData,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const transaction = transactional(sql);
    const changes = yield* ChangeLog;
    const receipts = yield* CommandReceipts;
    const ids = yield* Ids;
    const apps = yield* BotApps;
    const records = appRecords(sql);

    const structureOf = SqlSchema.findOneOption({
      Request: Schema.Struct({ appId: Schema.String, version: PositiveInt }),
      Result: Schema.Struct({ schema_digest: Schema.String }),
      execute: ({ appId, version }) => sql`
        SELECT schema_digest FROM bot_app_versions WHERE app_id = ${appId} AND version = ${version}
      `,
    });

    const requireApp = (appId: BotAppId) =>
      apps.state(appId).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(new NotFound({ resource: "bot-app" })),
            onSome: Effect.succeed,
          }),
        ),
      );

    // ---- Reading ----------------------------------------------------------------------

    const fullFrame = Effect.fn("AppData.fullFrame")(function* (appId: BotAppId) {
      return yield* transaction(
        Effect.gen(function* () {
          yield* requireApp(appId);
          const sequence = yield* changes.watermark;
          const all = yield* records.all(appId);
          return {
            _tag: "snapshot",
            sequence,
            records: all.map(toAppRecord),
          } satisfies AppDataFrame;
        }),
      );
    });

    /** What changed after `after`, or none when it must start over from a snapshot. */
    const changedSince = Effect.fn("AppData.changedSince")(function* (
      appId: BotAppId,
      after: Sequence,
    ) {
      return yield* transaction(
        Effect.gen(function* () {
          yield* requireApp(appId);
          const resume = yield* changes.since({ _tag: "app", appId }, after);
          if (resume._tag === "gap") return Option.none<AppDataFrame>();
          // A migration or a restore replaced every record.
          if (resume.changes.some((change) => change.entityId === "*"))
            return Option.none<AppDataFrame>();
          const touched = [
            ...new Set(resume.changes.map((change) => AppRecordId.make(change.entityId))),
          ];
          const upsert = yield* records.named(appId, touched);
          const present = new Set<string>(upsert.map((record) => record.id));
          return Option.some<AppDataFrame>({
            _tag: "changed",
            sequence: resume.changes.at(-1)?.sequence ?? after,
            upsert: upsert.map(toAppRecord),
            remove: touched.filter((id) => !present.has(id)),
          });
        }),
      );
    });

    const subscribe = (appId: BotAppId, after: Sequence | null) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const signals = yield* changes.subscribe;
          const key = scopeKey({ _tag: "app", appId });
          const resumed = after === null ? Option.none() : yield* changedSince(appId, after);
          const first = Option.isSome(resumed) ? resumed.value : yield* fullFrame(appId);
          let sequence = first.sequence;
          return Stream.concat(
            Stream.succeed(first),
            Stream.fromSubscription(signals).pipe(
              Stream.filter((scope) => scopeKey(scope) === key),
              Stream.mapEffect(() =>
                changedSince(appId, sequence).pipe(
                  Effect.flatMap(
                    Option.match({ onNone: () => fullFrame(appId), onSome: Effect.succeed }),
                  ),
                ),
              ),
              Stream.filter(
                (frame) =>
                  frame._tag === "snapshot" || frame.upsert.length > 0 || frame.remove.length > 0,
              ),
              Stream.tap((frame) =>
                Effect.sync(() => {
                  sequence = frame.sequence;
                }),
              ),
            ),
          );
        }),
      );

    const snapshot = Effect.fn("AppData.snapshot")(function* (
      appId: BotAppId,
      query?: AppDataQuery,
    ) {
      return yield* transaction(
        Effect.gen(function* () {
          const app = yield* requireApp(appId);
          const all = yield* records.all(appId);
          const where = Object.entries(query?.where ?? {});
          const chosen = all.filter(
            (record) =>
              (query?.collection === undefined || record.collection === query.collection) &&
              where.every(([field, value]) => (own(record.fields, field) ?? null) === value),
          );
          return {
            version: app.version,
            records: chosen.slice(0, query?.limit ?? chosen.length).map(toAppRecord),
          } satisfies AppSnapshot;
        }),
      );
    });

    // ---- Writing ----------------------------------------------------------------------

    /** Each app's writes in the current second, to keep one app from being flooded. */
    const recent = new Map<BotAppId, { second: number; count: number }>();
    const admitted = (appId: BotAppId, now: DateTime.Utc) => {
      const second = Math.floor(DateTime.toEpochMillis(now) / 1000);
      const seen = recent.get(appId);
      const count = seen?.second === second ? seen.count + 1 : 1;
      recent.set(appId, { second, count });
      return count <= MAX_APP_WRITES_PER_SECOND;
    };

    const write = Effect.fn("AppData.write")(function* (input: {
      readonly commandId: CommandId;
      readonly appId: BotAppId;
      readonly version: typeof PositiveInt.Type | null;
      readonly author: AppAuthor;
      readonly ops: ReadonlyArray<AppWriteOp>;
    }) {
      // Ids for the records it creates without naming one, drawn before the write applies.
      const fresh = yield* Effect.forEach(
        input.ops.filter((op) => op.op === "create" && op.id === undefined),
        () => ids.make("rec").pipe(Effect.map(AppRecordId.make)),
      );
      return yield* receipts.once({
        commandId: input.commandId,
        method: "app.data.write",
        payload: {
          appId: input.appId,
          version: input.version,
          author: input.author,
          ops: input.ops,
        },
        result: AppWriteOutcome,
        // Only once no receipt answers it: a retry of a write already applied
        // gets its result back, however busy the app is now.
        unkept: Effect.map(DateTime.now, (now) =>
          admitted(input.appId, now)
            ? Option.none()
            : Option.some({
                _tag: "refused",
                reason: "busy",
                detail: "The app takes many writes now: try again in a moment.",
              } satisfies AppWriteOutcome),
        ),
        apply: Effect.gen(function* () {
          const app = yield* requireApp(input.appId);
          if (app.archived) {
            return {
              _tag: "refused",
              reason: "archived",
              detail: "The app is archived: it takes no changes until it is brought back.",
            } satisfies AppWriteOutcome;
          }
          if (input.version !== null && input.version !== app.version) {
            const structure = yield* structureOf({ appId: app.id, version: input.version }).pipe(
              Effect.orDie,
            );
            if (Option.isNone(structure) || structure.value.schema_digest !== app.structure) {
              return {
                _tag: "refused",
                reason: "stale",
                detail: `Version ${input.version} no longer matches the app's data: reload it.`,
              } satisfies AppWriteOutcome;
            }
          }
          const found = yield* records.named(app.id, namedIds(input.ops));
          const now = yield* DateTime.now;
          let next = 0;
          const outcome = applyWrite(
            {
              schema: app.manifest.collections,
              found: new Map(found.map((record) => [record.id, record])),
              count: yield* records.count(app.id),
              dataBytes: app.dataBytes,
            },
            input.ops,
            input.author,
            now,
            () => {
              const id = fresh[next++];
              if (id === undefined)
                throw new Error("A create without an id had no id drawn for it");
              return id;
            },
          );
          if (outcome._tag === "refused") {
            return {
              _tag: "refused",
              reason: outcome.reason,
              detail: outcome.detail,
            } satisfies AppWriteOutcome;
          }
          const scope = { _tag: "app", appId: app.id } as const;
          for (const record of outcome.upserts) {
            yield* records.put(app.id, record);
            yield* changes.record(scope, record.id);
          }
          for (const record of outcome.removed) {
            yield* records.remove(app.id, record.id);
            yield* changes.record(scope, record.id, true);
          }
          yield* sql`UPDATE bot_apps SET data_bytes = ${outcome.dataBytes} WHERE id = ${app.id}`.pipe(
            Effect.orDie,
          );
          return {
            _tag: "applied",
            records: outcome.upserts.map(toAppRecord),
            removed: outcome.removed.map((record) => record.id),
          } satisfies AppWriteOutcome;
        }),
      });
    });

    return AppData.of({ subscribe, snapshot, write });
  }),
);
