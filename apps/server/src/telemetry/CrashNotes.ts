// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A dying process writes synchronously, and refuses a link with O_NOFOLLOW; the machine's uptime has no Effect API.
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import { RunTime, runTime, type TelemetryEvent, TelemetryErrorReport } from "@j3-bots/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import packageJson from "../../package.json" with { type: "json" };
import * as Layout from "../Layout.ts";
import { diedOf } from "../startFailure.ts";
import { errorCaughtOf } from "./errors.ts";
import { OwnCode } from "./OwnCode.ts";

// How the server's last run ended, when it should not have: a run that dies
// of an error leaves a note of it, already reduced to what may be sent, and
// every run leaves a mark while it lasts. The next one reads both. Neither
// leaves the home unless usage data is on, and a start the server refused
// (`startFailure.ts`) is not a crash, as only the operator can clear it.

const CrashNote = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String, ranFor: RunTime, report: TelemetryErrorReport }),
);
const encodeNote = Schema.encodeSync(CrashNote);
const decodeNote = Schema.decodeUnknownOption(CrashNote);

const RunningMark = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String, startedAt: Schema.Number }),
);
const encodeMark = Schema.encodeSync(RunningMark);
const decodeMark = Schema.decodeUnknownOption(RunningMark);

export class CrashNotes extends Context.Service<
  CrashNotes,
  {
    /** What to tell of the run before this one: nothing when it ended as it should. */
    readonly previous: ReadonlyArray<TelemetryEvent>;
    /** Forgets it, once it was told or is not to be. */
    readonly clear: Effect.Effect<void>;
  }
>()("@j3-bots/server/telemetry/CrashNotes") {}

/** Writes `text` to `file` before anything else runs, in a process with no time left. */
const writeNow = (file: string, text: string) => {
  const { O_WRONLY, O_CREAT, O_TRUNC, O_NOFOLLOW } = NodeFs.constants;
  const fd = NodeFs.openSync(file, O_WRONLY | O_CREAT | O_TRUNC | (O_NOFOLLOW ?? 0), 0o600);
  try {
    NodeFs.writeSync(fd, text);
  } finally {
    NodeFs.closeSync(fd);
  }
};

const ended = (
  reason: "crashed" | "unclean",
  ranFor: RunTime | null,
): Extract<TelemetryEvent, { readonly event: "process.ended" }> => ({
  event: "process.ended",
  properties: { process: "server", reason, ranFor, repeats: "0" },
});

/**
 * How long the machine has been on, in milliseconds. Null on Windows, where
 * a shutdown with Fast Startup, which it has on by default, does not start
 * the count again, and can end the server with no word: a server gone since
 * then may have been turned off with the machine.
 */
const machineUptime = Effect.sync(() =>
  process.platform === "win32" ? null : NodeOs.uptime() * 1_000,
);

export const layer = (uptime: Effect.Effect<number | null> = machineUptime) =>
  Layer.effect(
    CrashNotes,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const layout = yield* Layout.Layout;
      const own = yield* OwnCode;
      const clock = yield* Clock.Clock;
      const { crashNote, runningMark } = layout;
      const startedAt = yield* Clock.currentTimeMillis;

      const readText = (file: string) => fs.readFileString(file).pipe(Effect.option);
      // What another release left is not told: the event would carry this one's version, and the
      // places in it would be looked for in this one's files.
      const isOwn = (left: { readonly version: string }) => left.version === packageJson.version;
      const note = Option.flatMap(yield* readText(crashNote), decodeNote).pipe(
        Option.filter(isOwn),
      );
      const mark = Option.flatMap(yield* readText(runningMark), decodeMark).pipe(
        Option.filter(isOwn),
      );
      const machineOnFor = yield* uptime;
      const previous = Option.match(note, {
        onSome: ({ ranFor, report }): ReadonlyArray<TelemetryEvent> => [
          { event: "error.caught", properties: report },
          ended("crashed", ranFor),
        ],
        // A machine that was turned off since took the server with it.
        onNone: () =>
          machineOnFor !== null &&
          Option.exists(mark, (left) => left.startedAt > startedAt - machineOnFor)
            ? [ended("unclean", null)]
            : [],
      });

      const remove = (file: string) => fs.remove(file, { force: true }).pipe(Effect.ignore);
      // Checks the folder too, before a dying process writes its note there.
      const kept = yield* layout
        .writeFile(runningMark, encodeMark({ version: packageJson.version, startedAt }))
        .pipe(
          Effect.tapError((cause) =>
            Effect.logDebug("The server's mark was not written", { cause }),
          ),
          Effect.isSuccess,
        );
      const leaveNote = (error: unknown) => {
        if (!kept) return;
        try {
          writeNow(
            crashNote,
            encodeNote({
              version: packageJson.version,
              ranFor: runTime(clock.currentTimeMillisUnsafe() - startedAt),
              report: errorCaughtOf(own, error, "fatal").properties,
            }),
          );
        } catch {
          // The process ends either way, and the error itself is on the console.
        }
      };
      // It only watches: Node still prints the error and ends the process.
      yield* Effect.acquireRelease(
        Effect.sync(() => process.on("uncaughtExceptionMonitor", leaveNote)),
        () => Effect.sync(() => process.off("uncaughtExceptionMonitor", leaveNote)),
      );
      yield* Effect.addFinalizer((exit) =>
        Effect.gen(function* () {
          if (Exit.isFailure(exit)) {
            const died = exit.cause.reasons.find(Cause.isDieReason);
            const failed = exit.cause.reasons.find(Cause.isFailReason);
            const error = died === undefined ? diedOf(failed?.error) : died.defect;
            if (error !== undefined) leaveNote(error);
          }
          yield* remove(runningMark);
        }),
      );
      return CrashNotes.of({ previous, clear: remove(crashNote) });
    }),
  ).pipe(Layer.provide(Layout.layer));
