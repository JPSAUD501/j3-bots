// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { FailureClass } from "./bot.ts";
import { Conflict, Invalid, NotFound, SecretRefused } from "./errors.ts";
import { harnessInstallFailures } from "./harness.ts";
import {
  AppUpdated,
  CLIENT_ENDED_PROCESSES,
  CLIENT_ERROR_PROCESSES,
  ClientTimed,
  ConnectorAppShown,
  CountBucket,
  endedFields,
  ErrorChain,
  errorFields,
  FeatureUsed,
  recordedEvent,
  RunTime,
  TELEMETRY_BUNDLE,
  TelemetryCount,
  TelemetryErrorType,
  TelemetryFrame,
  TelemetryIdHash,
  TelemetryMillis,
  TelemetryOs,
  TelemetrySurface,
  TelemetryVersion,
} from "./telemetry.ts";
import { UpdateFailure } from "./update.ts";

// The events the server records, and how every event leaves it: the server's
// half of telemetry.ts, whose first lines say what an event may never hold.

export const TelemetryArch = Schema.Literals(["x64", "arm64", "other"]);
export type TelemetryArch = typeof TelemetryArch.Type;

/**
 * How the server runs:
 * - `service`: installed with `install.sh`, run by its service;
 * - `desktop`: the desktop app runs it on its own computer;
 * - `manual`: a release started by hand, or unpacked outside `install.sh`'s folder;
 * - `development`: a source checkout, which sends only when told to.
 */
export const TelemetryInstallKind = Schema.Literals([
  "service",
  "desktop",
  "manual",
  "development",
]);
export type TelemetryInstallKind = typeof TelemetryInstallKind.Type;

/** The harness a bot runs on. */
export const TelemetryHarness = Schema.Literals(["claude-code", "codex", "other"]);
export type TelemetryHarness = typeof TelemetryHarness.Type;

/**
 * A model as the engine's catalog names it, such as `claude-opus-4-5` or
 * `gpt-5.4`, or `custom` for any other: a model id the engine does not list
 * can name a person, a deployment or a file. The server sends one only after
 * finding it in its harness's catalog.
 */
export const TelemetryModel = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9.-]*$/),
).pipe(Schema.brand("TelemetryModel"));
export type TelemetryModel = typeof TelemetryModel.Type;

/** A reasoning effort the engine names, `default` for the harness's own, `other` for any other. */
export const TelemetryEffort = Schema.Literals([
  "default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "other",
]);
export type TelemetryEffort = typeof TelemetryEffort.Type;

/**
 * What woke the bot for a turn: the operator in its conversation, a room, a
 * routine, a routine a connector's event started, a teammate, or anything
 * else (work handed back to it, J3 Bots itself).
 */
export const TelemetryTurnOrigin = Schema.Literals([
  "conversation",
  "room",
  "routine",
  "event",
  "teammate",
  "other",
]);
export type TelemetryTurnOrigin = typeof TelemetryTurnOrigin.Type;

/** How a turn ended. */
export const TelemetryTurnOutcome = Schema.Literals(["completed", "failed", "stopped"]);
export type TelemetryTurnOutcome = typeof TelemetryTurnOutcome.Type;

/** Where a connector comes from: J3 Bots' catalog, or an address the operator gave. */
export const TelemetryConnectorSource = Schema.Literals(["catalog", "custom"]);
export type TelemetryConnectorSource = typeof TelemetryConnectorSource.Type;

/** What every event the server sends carries, beside its own properties. */
const SERVER_PROPERTIES = {
  /** The hash of the install's random id; also the event's `distinct_id`. */
  installId: TelemetryIdHash,
  /** No person profile is made for the install. */
  $process_person_profile: Schema.Literal(false),
  /** No place is looked up from the address the batch came from. */
  $geoip_disable: Schema.Literal(true),
  /**
   * PostHog keeps the address a batch came from on each event that names
   * none, whatever the event asks, so every event names this one: no address.
   */
  $ip: Schema.Literal("0.0.0.0"),
  j3Version: TelemetryVersion,
  /** Null until the engine's version is known. */
  engineVersion: Schema.NullOr(TelemetryVersion),
  os: TelemetryOs,
  arch: TelemetryArch,
  installKind: TelemetryInstallKind,
} as const;

/** What an event a client's request caused carries about that client (`telemetry.hello`). */
const CLIENT_PROPERTIES = {
  surface: Schema.optionalKey(TelemetrySurface),
  clientVersion: Schema.optionalKey(Schema.NullOr(TelemetryVersion)),
  clientOs: Schema.optionalKey(TelemetryOs),
  clientDevice: Schema.optionalKey(TelemetryIdHash),
} as const;

const Uuid = Schema.String.check(Schema.isUUID());

/** An event as it leaves: in PostHog's batch format, with every property it carries. */
const sentEvent = <const Name extends string, const Fields extends Schema.Struct.Fields>(
  name: Name,
  fields: Fields,
) =>
  Schema.Struct({
    uuid: Uuid,
    event: Schema.Literal(name),
    distinct_id: TelemetryIdHash,
    timestamp: Schema.DateTimeUtc,
    properties: Schema.Struct({ ...fields, ...SERVER_PROPERTIES, ...CLIENT_PROPERTIES }),
  });

/** An event that leaves with the properties it was recorded with. */
const event = <const Name extends string, const Fields extends Schema.Struct.Fields>(
  name: Name,
  fields: Fields,
) => ({ recorded: recordedEvent(name, fields), sent: sentEvent(name, fields) });

/** A frame's position in one text, as `scripts/symbolicate.ts` reads it: `server/bin.mjs:812:14`. */
const POSITION = new RegExp(TELEMETRY_BUNDLE.source.replace(/\$$/, ":\\d+:\\d+$"));

/**
 * An error in the shape PostHog's error tracking takes from a sender that is
 * not one of its SDKs (https://posthog.com/docs/error-tracking/installation/manual).
 * `value`, where the message goes, is always empty. `function` is required
 * and what PostHog groups errors by, so it holds the frame's position.
 */
const SentException = Schema.Struct({
  type: TelemetryErrorType,
  value: Schema.Literal(""),
  mechanism: Schema.Struct({ handled: Schema.Boolean, synthetic: Schema.Literal(false) }),
  stacktrace: Schema.optionalKey(
    Schema.Struct({
      type: Schema.Literal("raw"),
      /** The crash's own place last. */
      frames: Schema.Array(
        Schema.Struct({
          platform: Schema.Literal("custom"),
          lang: Schema.Literal("javascript"),
          function: Schema.String.check(Schema.isPattern(POSITION)),
          filename: TelemetryFrame.fields.file,
          lineno: TelemetryFrame.fields.line,
          colno: TelemetryFrame.fields.column,
          resolved: Schema.Literal(false),
          in_app: Schema.Literal(true),
        }),
      ),
    }),
  ),
});

/**
 * The server started. Answers which versions, systems and kinds of install
 * are in use, and how long a start takes, from the process's first moment to
 * the server answering its clients.
 */
const ServerStarted = event("server.started", { readyMs: TelemetryMillis });

/** A client opened its connection, at most once a day per client device. Answers which surfaces and app versions are used. */
const ClientConnected = event("client.connected", {});

/** The install ran today, once a UTC day, with its size in buckets. Answers how many installs are active and how big they grow. */
const InstallActive = event("install.active", {
  bots: CountBucket,
  rooms: CountBucket,
  routines: CountBucket,
  connectors: CountBucket,
});

/**
 * A bot's turn ended. Answers which harnesses, models and efforts run, where
 * turns come from, how they end and how long they take, and where the wait
 * before a bot's first word goes. The model and the effort are the bot's as
 * the turn ended. The engine reports no token counts to J3 Bots, so none are
 * sent.
 */
const TurnFinished = event("turn.finished", {
  harness: TelemetryHarness,
  model: TelemetryModel,
  effort: TelemetryEffort,
  origin: TelemetryTurnOrigin,
  outcome: TelemetryTurnOutcome,
  /** Why it failed, when it did. */
  failure: Schema.NullOr(FailureClass),
  durationSeconds: TelemetryCount,
  /**
   * From the person's word that woke the bot to J3 Bots handing the turn to
   * the engine. Null, as `wakeToWordMs`, when another turn of the bot's ran
   * meanwhile, which it had to wait for, and when no word of theirs woke it: a
   * routine or a teammate can wait hours for a usage limit to lift. The turn
   * that goes on after such a limit has no wait of its own: all but
   * `firstWordMs` is null.
   */
  queueMs: Schema.NullOr(TelemetryMillis),
  /** From there to the engine starting the turn. Null when the engine held it behind another turn. */
  startMs: Schema.NullOr(TelemetryMillis),
  /** From there to the first thing the bot said. Null, as the last one, for a turn that said nothing. */
  firstWordMs: Schema.NullOr(TelemetryMillis),
  /** From the person's word to the first thing the bot said. */
  wakeToWordMs: Schema.NullOr(TelemetryMillis),
});

/** The operator sent a message. Active use is counted from these, and the features a message used. */
const MessageSent = event("message.sent", {
  place: Schema.Literals(["conversation", "room", "telegram"]),
  mention: Schema.Boolean,
  reply: Schema.Boolean,
  quote: Schema.Boolean,
  attachments: Schema.Boolean,
});

/** Who made a bot or a room: the operator, or a bot with its tools. */
export const TelemetryMaker = Schema.Literals(["operator", "bot"]);

/** A bot was made. Answers which harnesses people start with, whether templates help, and how often bots make bots. */
const BotCreated = event("bot.created", {
  harness: TelemetryHarness,
  fromTemplate: Schema.Boolean,
  by: TelemetryMaker,
});

/** A room was made. Answers how big rooms are, and who starts them. */
const RoomCreated = event("room.created", { members: CountBucket, by: TelemetryMaker });

/**
 * A routine's run ended: it said something, finished silently, failed, was
 * skipped as the one before still ran, or was stopped. Answers whether
 * routines do their job.
 */
const RoutineRan = event("routine.ran", {
  outcome: Schema.Literals(["delivered", "silent", "failed", "skipped", "stopped"]),
});

/**
 * A connector was added to J3 Bots. Answers which kinds people connect.
 * Whether it has an app is known only once its server lists its tools.
 */
const ConnectorAdded = event("connector.added", { source: TelemetryConnectorSource });

/** A connector was removed. Answers which kinds people give up on. */
const ConnectorRemoved = event("connector.removed", {
  source: TelemetryConnectorSource,
  hasApp: Schema.Boolean,
});

/** Seconds a step took, whole; null when it was not measured, as for an update made from a shell. */
const StepSeconds = Schema.NullOr(TelemetryCount);

/**
 * An update of the server ended: the server now runs another release, or an
 * update a client or the server itself started was rolled back or failed,
 * and why. For an update the server ran (from a client or by itself), how
 * long each step took: the download, its check against the signed
 * checksums, putting the release and its engine in place, and the restart
 * until the new release was ready, and the whole of it. Answers whether
 * updates work, and where they are slow.
 */
const UpdateApplied = event("update.applied", {
  from: TelemetryVersion,
  to: TelemetryVersion,
  outcome: Schema.Literals(["updated", "rolled-back", "failed"]),
  failure: Schema.NullOr(UpdateFailure),
  /** Whether the server started it by itself (decision 0158). */
  automatic: Schema.Boolean,
  downloadSeconds: StepSeconds,
  verifySeconds: StepSeconds,
  installSeconds: StepSeconds,
  restartSeconds: StepSeconds,
  durationSeconds: StepSeconds,
});

/**
 * An install or an update of J3 Bots' own copy of a harness ended
 * (`HarnessOutcome`): installed, failed and why, or cancelled, and how many
 * seconds it took from its start, the listing's read included. One stopped
 * by the server's stop, or that found nothing newer, sends nothing. Answers
 * whether a first run gets its harnesses, and on which systems it does not.
 */
const HarnessPrepared = event("harness.prepared", {
  harness: Schema.Literals(["claude-code", "codex"]),
  /** `install` when J3 Bots had no copy of it before, `update` when it had one. */
  kind: Schema.Literals(["install", "update"]),
  outcome: Schema.Literals(["installed", "failed", "cancelled"]),
  /**
   * Why it failed (`HarnessInstallFailure`), when it did; null too for one
   * that died of a defect, which the log has.
   */
  failure: Schema.NullOr(Schema.Literals([...harnessInstallFailures, "unknown"])),
  durationSeconds: TelemetryCount,
});

/**
 * A client's request failed with an error the contract names, which the
 * client shows: its tag and its code, never its text. Answers which errors
 * people meet, and how often.
 */
const RequestFailed = event("request.failed", {
  error: Schema.Literals(["NotFound", "Conflict", "Invalid", "SecretRefused", "other"]),
  code: Schema.NullOr(
    Schema.Union([
      NotFound.fields.resource,
      Conflict.fields.reason,
      Invalid.fields.reason,
      SecretRefused.fields.problem,
    ]),
  ),
});

/** What an error report says, whichever process of J3 Bots met the error. */
export const TelemetryErrorReport = Schema.Struct({
  ...errorFields(["server", ...CLIENT_ERROR_PROCESSES]),
  errors: ErrorChain,
});

/**
 * J3 Bots met an error of its own that nothing expected: its type and the
 * places in J3 Bots' code it went through, never its message. It leaves as
 * PostHog's `$exception`, whose list is made from `errors`. Answers what
 * breaks, in which release it began, and how many installs meet it.
 */
const ErrorCaught = {
  recorded: recordedEvent("error.caught", TelemetryErrorReport.fields),
  sent: sentEvent("$exception", {
    ...Struct.omit(TelemetryErrorReport.fields, ["errors"]),
    $exception_list: Schema.Array(SentException),
  }),
} as const;

/** A process of J3 Bots ended that should not have. Answers which die, and of what. */
const ProcessEnded = event("process.ended", endedFields(["server", ...CLIENT_ENDED_PROCESSES]));

/**
 * The engine ended, or could not start, without J3 Bots asking it to.
 * Answers whether turns that failed were the engine's doing.
 */
const EngineEnded = event("engine.ended", {
  reason: Schema.Literals(["exited", "hung", "start-timeout", "port-in-use", "incompatible"]),
  /** The turns running then. */
  turnsRunning: CountBucket,
  ranFor: RunTime,
  repeats: CountBucket,
});

/** The longest a request of each bucket of `rpc.timed` took, in milliseconds. */
export const REQUEST_BUCKETS = [50, 100, 250, 500, 1_000, 2_500, 5_000] as const;

/** A request's name in `J3Rpcs`, such as `message.send`. */
export const TelemetryRequest = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*$/),
).pipe(Schema.brand("TelemetryRequest"));
export type TelemetryRequest = typeof TelemetryRequest.Type;

/**
 * How long the server took over its clients' requests, counted for some
 * hours and told together: all of them, or those of one kind that was slow at
 * least once. Answers which requests are slow.
 */
const RpcTimed = event("rpc.timed", {
  /** Null for all of them. */
  request: Schema.NullOr(TelemetryRequest),
  /** How many took up to 50 ms, up to 100 ms and so on, by `REQUEST_BUCKETS`. */
  upTo50: TelemetryCount,
  upTo100: TelemetryCount,
  upTo250: TelemetryCount,
  upTo500: TelemetryCount,
  upTo1000: TelemetryCount,
  upTo2500: TelemetryCount,
  upTo5000: TelemetryCount,
  over5000: TelemetryCount,
});

/**
 * The events every client that lists what was sent can read, which an older
 * one's `telemetry.sent` is kept to: it fails the whole list on another.
 */
const FIRST_EVENTS = [
  ServerStarted,
  ClientConnected,
  InstallActive,
  TurnFinished,
  MessageSent,
  BotCreated,
  RoomCreated,
  RoutineRan,
  ConnectorAdded,
  ConnectorRemoved,
  event("connector-app.shown", ConnectorAppShown.fields.properties.fields),
  UpdateApplied,
  event("app.updated", AppUpdated.fields.properties.fields),
  HarnessPrepared,
  event("feature.used", FeatureUsed.fields.properties.fields),
  RequestFailed,
] as const;

const EVENTS = [
  ...FIRST_EVENTS,
  ErrorCaught,
  ProcessEnded,
  EngineEnded,
  RpcTimed,
  event("client.timed", ClientTimed.fields.properties.fields),
] as const;

/** An event the server records: its name and its own properties. */
export const TelemetryEvent = Schema.Union(EVENTS.map((each) => each.recorded));
export type TelemetryEvent = typeof TelemetryEvent.Type;

/** An event as it leaves the server, every property it carries. */
export const SentTelemetryEvent = Schema.Union(EVENTS.map((each) => each.sent));
export type SentTelemetryEvent = typeof SentTelemetryEvent.Type;

const FIRST_EVENT_NAMES: ReadonlySet<unknown> = new Set(
  FIRST_EVENTS.map((each) => each.sent.fields.event.literal),
);

/** Whether `telemetry.sent` lists an event of this name: whether every client reads it. */
export const isFirstEvent = (name: unknown): boolean => FIRST_EVENT_NAMES.has(name);
