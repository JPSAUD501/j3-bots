// SPDX-License-Identifier: AGPL-3.0-or-later
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import * as Schema from "effect/Schema";
import { NonNegativeInt } from "./base.ts";

// Anonymous usage data (docs/decisions/0099-usage-data-is-the-servers-typed-and-on-until-turned-off.md).
// The server sends it; clients send their few events to their server, never
// anywhere else. Every event and every property is declared here, with closed
// literal sets, numbers, booleans, version strings and positions in J3 Bots'
// own bundles, so nothing a person wrote, named or owns can be one: no text,
// no names, no ids of bots, rooms or conversations, no paths, addresses or
// secrets. This module holds what a client says and reads; the events the
// server alone records, and how every event leaves, are in
// telemetryEvents.ts, so no client loads them.

/**
 * The SHA-256 of a random id, in lowercase hex: how the server's install
 * and each client device are told apart. The random id itself never leaves
 * the machine that made it, and none is ever derived from a person, an
 * account, a machine's name or a path.
 */
export const TelemetryIdHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)).pipe(
  Schema.brand("TelemetryIdHash"),
);
export type TelemetryIdHash = typeof TelemetryIdHash.Type;

/** The one hash every side uses, so the server and the clients agree. */
export const telemetryIdHash = (randomId: string): TelemetryIdHash =>
  TelemetryIdHash.make(bytesToHex(sha256(utf8ToBytes(randomId))));

/** Where a client runs: the browser, the desktop app's window, its quick access, the Android app. */
export const TelemetrySurface = Schema.Literals(["web", "desktop", "quick-access", "android"]);
export type TelemetrySurface = typeof TelemetrySurface.Type;

/** An operating system's family. A version or a distribution is never sent. */
export const TelemetryOs = Schema.Literals([
  "linux",
  "macos",
  "windows",
  "android",
  "ios",
  "other",
]);
export type TelemetryOs = typeof TelemetryOs.Type;

/** A count in a bucket, where the exact number could tell one install from another. */
export const CountBucket = Schema.Literals(["0", "1", "2-3", "4-10", "11+"]);
export type CountBucket = typeof CountBucket.Type;

export const countBucket = (count: number): CountBucket =>
  count <= 0 ? "0" : count === 1 ? "1" : count <= 3 ? "2-3" : count <= 10 ? "4-10" : "11+";

/**
 * A version as J3 Bots and its engine publish them: `0.30.0`, `0.30.0-rc.1`,
 * `0.30.1-nightly.20261124.2`. Narrower than `ReleaseVersion`, which takes
 * any words after the dash, as a client's could hold.
 */
export const TelemetryVersion = Schema.String.check(
  Schema.isPattern(/^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-rc\.\d{1,3}|-nightly\.20\d{6}\.\d{1,3})?$/),
);

/** What a client tells its server about itself once its socket opens (`telemetry.hello`). */
export const TelemetryClient = Schema.Struct({
  surface: TelemetrySurface,
  /**
   * The client's own release: the desktop app's or the Android app's. Null
   * for the web client, which is the server's release, as every event says.
   */
  version: Schema.NullOr(TelemetryVersion),
  os: TelemetryOs,
  /** The hash of a random id this client keeps for itself. */
  device: TelemetryIdHash,
});
export type TelemetryClient = typeof TelemetryClient.Type;

/** A whole number of seconds or tokens: what a measurement sends, never a fraction. */
export const TelemetryCount = NonNegativeInt;

/** The longest a measurement says something took; anything longer says this. */
const MAX_MILLIS = 600_000;

/**
 * A duration as a measurement sends it: to 10 ms below a second and to 100 ms
 * above, ten minutes at most, so it says how slow something was and no more.
 */
const roundedMillis = (millis: number): number => {
  const step = millis < 1_000 ? 10 : 100;
  return Math.min(MAX_MILLIS, Math.max(0, Math.round(millis / step) * step));
};

/** Whole milliseconds, rounded as `telemetryMillis` rounds them: any other number is refused. */
export const TelemetryMillis = NonNegativeInt.check(
  Schema.makeFilter((millis) => millis === roundedMillis(millis)),
).pipe(Schema.brand("TelemetryMillis"));
export type TelemetryMillis = typeof TelemetryMillis.Type;

export const telemetryMillis = (millis: number): TelemetryMillis =>
  TelemetryMillis.make(roundedMillis(millis));

/** How long something ran, in a bucket. */
export const RunTime = Schema.Literals(["under-1m", "1-10m", "10-60m", "1-24h", "over-24h"]);
export type RunTime = typeof RunTime.Type;

export const runTime = (millis: number): RunTime => {
  const minutes = millis / 60_000;
  if (minutes < 1) return "under-1m";
  if (minutes < 10) return "1-10m";
  if (minutes < 60) return "10-60m";
  return minutes < 24 * 60 ? "1-24h" : "over-24h";
};

/** How a connector's app is shown. */
export const TelemetryDisplayMode = Schema.Literals(["inline", "fullscreen", "pip"]);
export type TelemetryDisplayMode = typeof TelemetryDisplayMode.Type;

/**
 * A feature a client tells its server was used, which no request to the
 * server shows: What's new opened, a message dictated, and a message sent
 * with a screen recording, which the server stores as any other file.
 */
export const TelemetryFeature = Schema.Literals(["whats-new", "voice-input", "screen-recording"]);
export type TelemetryFeature = typeof TelemetryFeature.Type;

// ---------------------------------------------------------------------------
// Errors

/**
 * An error's type: a type of JavaScript's, the browser's or Node's own, or a
 * tag J3 Bots' source gives one; `other` for any other. The server sends one
 * only after finding it in the list its build made (`OwnCode`), as code
 * from elsewhere, a connector's app for one, can name an error anything.
 */
export const TelemetryErrorType = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[A-Za-z][A-Za-z0-9]*$/),
).pipe(Schema.brand("TelemetryErrorType"));
export type TelemetryErrorType = typeof TelemetryErrorType.Type;

/**
 * What the system or SQLite calls the failure, which tells a full disk from
 * a missing file. A code outside this list is not sent.
 */
export const TelemetryErrorCode = Schema.Literals([
  "EACCES",
  "EADDRINUSE",
  "EADDRNOTAVAIL",
  "EAGAIN",
  "EBADF",
  "EBUSY",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EEXIST",
  "EHOSTUNREACH",
  "EINVAL",
  "EIO",
  "EISDIR",
  "ELOOP",
  "EMFILE",
  "ENAMETOOLONG",
  "ENETUNREACH",
  "ENFILE",
  "ENOENT",
  "ENOMEM",
  "ENOSPC",
  "ENOTDIR",
  "ENOTEMPTY",
  "ENOTFOUND",
  "EPERM",
  "EPIPE",
  "EROFS",
  "ETIMEDOUT",
  "EXDEV",
  "SQLITE_BUSY",
  "SQLITE_CANTOPEN",
  "SQLITE_CONSTRAINT",
  "SQLITE_CORRUPT",
  "SQLITE_ERROR",
  "SQLITE_FULL",
  "SQLITE_IOERR",
  "SQLITE_LOCKED",
  "SQLITE_NOMEM",
  "SQLITE_NOTADB",
  "SQLITE_PERM",
  "SQLITE_READONLY",
  "SQLITE_SCHEMA",
]);
export type TelemetryErrorCode = typeof TelemetryErrorCode.Type;

/**
 * A bundle J3 Bots publishes, as `scripts/symbols.ts` names it: the artifact
 * and the file's own name, never the folder it is installed in. A web chunk
 * carries the hash its build gives it.
 */
export const TELEMETRY_BUNDLE =
  /^(?:server\/[\w.~$-]{1,80}\.mjs|web\/[\w.~$-]{1,80}-[\w-]{8}\.js|desktop\/[\w.~$-]{1,80}\.[mc]js|android\/index\.android\.bundle)$/;

/** Past any place in a bundle: the Android app's is one line, of tens of millions of bytes. */
const MAX_LINE = 1_000_000;
const MAX_COLUMN = 100_000_000;

/**
 * A place in one of J3 Bots' own bundles, as the engine that ran it prints
 * it, which the release's symbols file reads back to the source. The server
 * keeps a client's only when it knows the file as that client's. Never the
 * function's name: one can be computed from what a person wrote.
 */
export const TelemetryFrame = Schema.Struct({
  file: Schema.String.check(Schema.isPattern(TELEMETRY_BUNDLE)),
  line: NonNegativeInt.check(Schema.isLessThanOrEqualTo(MAX_LINE)),
  column: NonNegativeInt.check(Schema.isLessThanOrEqualTo(MAX_COLUMN)),
});
export type TelemetryFrame = typeof TelemetryFrame.Type;

/** The most errors of a chain of causes one report holds, and the most frames of each. */
export const MAX_ERROR_CHAIN = 3;
export const MAX_ERROR_FRAMES = 30;

/** An error in a chain of causes: its type, and where it was, the crash's own place first. */
export const TelemetryError = Schema.Struct({
  type: TelemetryErrorType,
  frames: Schema.Array(TelemetryFrame).check(Schema.isMaxLength(MAX_ERROR_FRAMES)),
});
export type TelemetryError = typeof TelemetryError.Type;

// ---------------------------------------------------------------------------
// Events

/** An event as the server or a client records it: its name and its own properties. */
export const recordedEvent = <const Name extends string, const Fields extends Schema.Struct.Fields>(
  name: Name,
  fields: Fields,
) => Schema.Struct({ event: Schema.Literal(name), properties: Schema.Struct(fields) });

/** What an error report holds, for the processes one side reports the errors of. */
export const errorFields = <const Processes extends ReadonlyArray<string>>(
  processes: Processes,
) => ({
  process: Schema.Literals(processes),
  /** `fatal` ended the process; a `defect` failed only what it happened in. */
  severity: Schema.Literals(["fatal", "defect"]),
  /** The first the chain holds. */
  code: Schema.NullOr(TelemetryErrorCode),
  /** The frames left out, as they are in no bundle of J3 Bots. */
  foreignFrames: CountBucket,
  /** How many more times it happened since it was last told: the server counts, so a client says 0. */
  repeats: CountBucket,
});

/** The error as it was caught, then its cause, then that one's. */
export const ErrorChain = Schema.Array(TelemetryError).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ERROR_CHAIN),
);

/** What the end of a process says, for the processes one side sees end. */
export const endedFields = <const Processes extends ReadonlyArray<string>>(
  processes: Processes,
) => ({
  process: Schema.Literals(processes),
  /**
   * `unclean`: it ended without a word, killed or cut off, on a machine known
   * not to have started again since.
   */
  reason: Schema.Literals([
    "crashed",
    "oom",
    "killed",
    "hung",
    "launch-failed",
    "unclean",
    "other",
  ]),
  /** How long it had run; null when nothing says. */
  ranFor: Schema.NullOr(RunTime),
  /** As `errorFields.repeats`. */
  repeats: CountBucket,
});

/** The processes whose errors, and whose ends, a client tells. */
export const CLIENT_ERROR_PROCESSES = [
  "web",
  "desktop-main",
  "android-js",
  "android-native",
] as const;
export const CLIENT_ENDED_PROCESSES = [
  "main-window",
  "quick-access",
  "browser-tab",
  "gpu",
  "utility",
  "android",
] as const;

/** A client showed a connector's app. Answers how apps are looked at. */
export const ConnectorAppShown = recordedEvent("connector-app.shown", {
  displayMode: TelemetryDisplayMode,
});

/** A client used a feature no request to the server shows. */
export const FeatureUsed = recordedEvent("feature.used", { feature: TelemetryFeature });

/**
 * The desktop app runs a newer version of itself after its own update,
 * told by the new version once its window is ready: whether it restarted by
 * itself while the person was away (decision 0158) or on their word, and how
 * long the download, its check against the signed checksums, and the
 * restart, from the old version starting its install to the new one's
 * window being ready, took. Answers whether the app's updates land, and
 * where they are slow.
 */
export const AppUpdated = recordedEvent("app.updated", {
  from: TelemetryVersion,
  to: TelemetryVersion,
  automatic: Schema.Boolean,
  downloadSeconds: Schema.NullOr(TelemetryCount),
  verifySeconds: Schema.NullOr(TelemetryCount),
  restartSeconds: Schema.NullOr(TelemetryCount),
});

/**
 * How long the person waited for something in a client: the app to be usable
 * (`start`), the desktop app's first window (`start-app`), the first sign that
 * a bot took a message (`first-reaction`), a conversation to be drawn, or the
 * roster to be current again once the network was back (`reconnect`). Answers
 * what feels slow.
 */
export const ClientTimed = recordedEvent("client.timed", {
  measure: Schema.Literals([
    "start",
    "start-app",
    "first-reaction",
    "open-conversation",
    "reconnect",
  ]),
  ms: TelemetryMillis,
  /** Whether it began with nothing kept from before. */
  cold: Schema.Boolean,
});

/**
 * What a client tells of how it runs, which goes only to a server whose
 * settings carry `telemetry.diagnostics`: an older one does not know these.
 */
const ClientDiagnosticsEvent = Schema.Union([
  recordedEvent("error.caught", { ...errorFields(CLIENT_ERROR_PROCESSES), errors: ErrorChain }),
  recordedEvent("process.ended", endedFields(CLIENT_ENDED_PROCESSES)),
  ClientTimed,
]);

/**
 * The events a client sends its server (`telemetry.record`); the server sends
 * every other itself. `app.updated` goes only to a server whose settings
 * carry `automaticUpdates`: an older one does not know it.
 */
export const ClientTelemetryEvent = Schema.Union([
  ConnectorAppShown,
  FeatureUsed,
  AppUpdated,
  ...ClientDiagnosticsEvent.members,
]);
export type ClientTelemetryEvent = typeof ClientTelemetryEvent.Type;

export const isClientDiagnostics = Schema.is(ClientDiagnosticsEvent);

/** How many sent events `telemetry.sent` and `telemetry.sentText` return at most: the newest. */
export const MAX_SENT_TELEMETRY_EVENTS = 100;

/**
 * The switch in Settings, and whether the server's environment keeps usage
 * data off whatever it says (`DO_NOT_TRACK`, `J3_TELEMETRY_ENABLED=false`, a
 * CI runner or a source checkout). Data is sent only while `enabled` and not
 * `heldOff`.
 */
export const TelemetrySetting = Schema.Struct({
  enabled: Schema.Boolean,
  heldOff: Schema.Boolean,
  /**
   * There on a server that takes a client's errors and timings, and has
   * `telemetry.sentText`.
   */
  diagnostics: Schema.optionalKey(Schema.Literal(true)),
});
export type TelemetrySetting = typeof TelemetrySetting.Type;
