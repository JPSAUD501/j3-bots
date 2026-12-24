// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  countBucket,
  runTime,
  type TelemetryEvent,
  telemetryMillis,
  TelemetryVersion,
} from "@j3-bots/contracts";
import { type EngineEnd, Engine } from "@j3-bots/engine-t3";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import { ServerConfig } from "../config.ts";
import { readRun, type UpdateRun } from "../update/run.ts";
import { CaughtErrors } from "./CaughtErrors.ts";
import { CrashNotes } from "./CrashNotes.ts";
import { Telemetry, TelemetryConfig } from "./Telemetry.ts";
import { type TelemetryMarks, TelemetryStore } from "./TelemetryStore.ts";

// What the server tells of itself rather than of something someone did: that
// it started, that the install is in use today, how an update ended, and what
// went wrong: errors, a run before this one that crashed, an engine that ended.
// Each is told once: the marks in `TelemetryStore`, and `CrashNotes`, say what
// already was.

/** How often the server looks for a new day, and for an update that ended since it started. */
const REPORT_INTERVAL = "10 minutes";

const Count = Schema.Struct({ n: Schema.Number });

const decodeVersion = Schema.decodeUnknownOption(TelemetryVersion);

/**
 * The release the server runs now, against the one it ran when it last
 * started: `update.applied` when they differ, however the update was made (a
 * shell, the desktop app). None the first time, or when either is not a
 * release (a checkout's). An update the server ran, from a client or by
 * itself, is told by `endedRun` instead, with how long each step took.
 */
export const versionChange = (
  lastVersion: string | null,
  current: string,
): Option.Option<TelemetryEvent> => {
  if (lastVersion === null || lastVersion === current) return Option.none();
  const from = decodeVersion(lastVersion);
  const to = decodeVersion(current);
  if (Option.isNone(from) || Option.isNone(to)) return Option.none();
  return Option.some({
    event: "update.applied",
    properties: {
      from: from.value,
      to: to.value,
      outcome: "updated",
      failure: null,
      automatic: false,
      downloadSeconds: null,
      verifySeconds: null,
      installSeconds: null,
      restartSeconds: null,
      durationSeconds: null,
    },
  });
};

/**
 * Whether `run`, not told yet, is what moved the server from or to `current`:
 * its end tells it, so the change of version does not too.
 */
export const runMoved = (run: UpdateRun, current: string, told: string | null): boolean =>
  run.id !== told && (run.to === current || run.from === current);

/** Whole seconds from `from` to `to`, when both are known. */
const secondsBetween = (
  from: DateTime.Utc | undefined,
  to: DateTime.Utc | undefined,
): number | null =>
  from === undefined || to === undefined
    ? null
    : Math.max(0, Math.round(Duration.toSeconds(DateTime.distance(from, to))));

/**
 * An update the server ran, from a client or by itself, once it ended and
 * was not told yet: how it ended, and how long each step took, as its record
 * keeps when it reached each.
 */
export const endedRun = (run: UpdateRun, told: string | null): Option.Option<TelemetryEvent> => {
  const { outcome } = run;
  if (outcome === undefined || run.id === told) return Option.none();
  const reached = run.reached ?? {};
  return Option.some({
    event: "update.applied",
    properties: {
      from: run.from,
      to: run.to,
      outcome: outcome._tag === "done" ? "updated" : outcome._tag,
      failure: outcome._tag === "done" ? null : outcome.reason,
      automatic: run.by === null,
      downloadSeconds: secondsBetween(run.startedAt, reached.verifying),
      verifySeconds: secondsBetween(reached.verifying, reached.installing),
      installSeconds: secondsBetween(reached.installing, reached.restarting),
      restartSeconds: secondsBetween(reached.restarting, outcome.at),
      durationSeconds: secondsBetween(run.startedAt, outcome.at),
    },
  });
};

/**
 * Tells how the run before this one ended, when it crashed, and
 * `server.started` once the server runs, then, for as long as it does,
 * `install.active` once each UTC day usage data is sent, how an update the
 * server ran ended, and each error caught and each end of the engine.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const telemetry = yield* Telemetry;
    const store = yield* TelemetryStore;
    const sql = yield* SqlClient.SqlClient;
    const { home } = yield* ServerConfig;
    const config = yield* TelemetryConfig;
    const crashNotes = yield* CrashNotes;
    const caught = yield* CaughtErrors;
    const engine = yield* Engine;
    // Read here, not in the fiber below, whose first steps the start does not wait for.
    const readyMs = telemetryMillis(yield* config.uptime);
    const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

    const count = (query: Effect.Effect<ReadonlyArray<unknown>, SqlError.SqlError>) =>
      SqlSchema.findOne({ Request: Schema.Void, Result: Count, execute: () => query })(
        undefined,
      ).pipe(Effect.map((row) => countBucket(row.n)));

    const active = Effect.gen(function* () {
      const day = DateTime.formatIsoDateUtc(yield* DateTime.now);
      const { activeDay } = yield* store.marks;
      // Told only while it is sent, so a day the switch is turned on still counts.
      if (activeDay === day || !(yield* telemetry.sending)) return;
      yield* telemetry.record({
        event: "install.active",
        properties: {
          bots: yield* count(sql`SELECT COUNT(*) AS n FROM bots`),
          rooms: yield* count(sql`SELECT COUNT(*) AS n FROM rooms WHERE status = 'active'`),
          routines: yield* count(sql`SELECT COUNT(*) AS n FROM routines WHERE enabled = 1`),
          connectors: yield* count(sql`SELECT COUNT(*) AS n FROM connectors`),
        },
      });
      yield* store.mark({ activeDay: day });
    });

    const update = Effect.fn("TelemetryReports.update")(function* (marks: TelemetryMarks) {
      const recorded = yield* readRun(home).pipe(Effect.provideContext(files));
      if (recorded._tag !== "recorded" || recorded.run.outcome === undefined) return;
      if (recorded.run.id === marks.toldUpdateRun) return;
      yield* Effect.forEach(Option.toArray(endedRun(recorded.run, marks.toldUpdateRun)), (event) =>
        telemetry.record(event),
      );
      yield* store.mark({ toldUpdateRun: recorded.run.id });
    });

    const engineEnded = Effect.fn("TelemetryReports.engineEnded")(function* (end: EngineEnd) {
      const turnsRunning = yield* count(
        sql`SELECT COUNT(*) AS n FROM turns WHERE finished_at IS NULL`,
      );
      yield* telemetry.record({
        event: "engine.ended",
        properties: {
          reason: end.reason,
          turnsRunning,
          ranFor: runTime(Duration.toMillis(end.ranFor)),
          repeats: "0",
        },
      });
    });

    // What the server says of itself can take a while to read, so none of it is on the start's way.
    const begin = Effect.gen(function* () {
      // First, and sent at once: a server that keeps crashing may not live to the next batch.
      if (crashNotes.previous.length > 0) {
        yield* Effect.forEach(crashNotes.previous, (event) => telemetry.record(event));
        yield* telemetry.flush.pipe(Effect.ensuring(crashNotes.clear));
      }
      const { j3Version } = yield* config.server;
      const marks = yield* store.marks;
      yield* telemetry.record({ event: "server.started", properties: { readyMs } });
      const recorded = yield* readRun(home).pipe(Effect.provideContext(files));
      const byRun =
        recorded._tag === "recorded" && runMoved(recorded.run, j3Version, marks.toldUpdateRun);
      const change = byRun ? Option.none() : versionChange(marks.lastVersion, j3Version);
      yield* Effect.forEach(Option.toArray(change), (event) => telemetry.record(event));
      yield* store.mark({ lastVersion: j3Version });
    });

    // A failed tick is logged and the next one tries again: usage data never stops the server.
    const orNext = <A, E, R>(report: Effect.Effect<A, E, R>) =>
      report.pipe(
        Effect.catchCause((cause) => Effect.logDebug("A usage report failed", { cause })),
      );
    yield* caught.reports.pipe(
      Stream.runForEach((report) => orNext(telemetry.record(report))),
      Effect.forkScoped,
    );
    yield* engine.ends.pipe(
      Stream.runForEach((end) => orNext(engineEnded(end))),
      Effect.forkScoped,
    );
    const tick = orNext(
      Effect.gen(function* () {
        yield* update(yield* store.marks);
        yield* active;
      }),
    );
    yield* orNext(begin).pipe(
      Effect.andThen(tick.pipe(Effect.andThen(Effect.sleep(REPORT_INTERVAL)), Effect.forever)),
      Effect.forkScoped,
    );
  }),
);
