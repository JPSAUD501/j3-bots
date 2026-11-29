// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import {
  BotId,
  ConnectorId,
  EntryId,
  Label,
  NonNegativeInt,
  OpenLiterals,
  PositiveInt,
  RoutineId,
  RoutineRunId,
  UnknownLiteral,
} from "./base.ts";
import { PermissionMode } from "./bot.ts";
import {
  FOLDER_STOP_REASONS,
  FOLDER_WAIT_REASONS,
  FolderFileName,
  FolderTrigger,
  MAX_FOLDER_RUN_FILES,
} from "./folder.ts";

/** The most an event's name takes, as a connector's server names it (`email.received`). */
export const MAX_EVENT_NAME_LENGTH = 256;

/** The most an event trigger's arguments take, as JSON, in bytes. */
export const MAX_EVENT_ARGUMENTS_BYTES = 4096;

/** The name of an event a connector's server offers, as it names it. */
export const EventName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_EVENT_NAME_LENGTH),
);

/**
 * What an event trigger asks its connector's server for, as the event's
 * `inputSchema` takes it: a filter, such as a sender, or a setting of the
 * event's own. At most {@link MAX_EVENT_ARGUMENTS_BYTES} as JSON.
 */
export const EventArguments = Schema.Record(Schema.String, Schema.Json).check(
  Schema.makeFilter(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_EVENT_ARGUMENTS_BYTES ||
      `at most ${MAX_EVENT_ARGUMENTS_BYTES} bytes as JSON`,
  ),
);
export type EventArguments = typeof EventArguments.Type;

/**
 * A connector's event (MCP's Events extension, `io.modelcontextprotocol/events`):
 * the routine runs when the connector's server says it happened. Only a bot
 * sets one (`set_routine`), from what the connector offers. `summary` is the
 * bot's own words for the event, in the operator's language, as a sentence
 * reads after "When <connector> says": "a new email from Ana arrives".
 */
export const EventTrigger = Schema.TaggedStruct("event", {
  connectorId: ConnectorId,
  name: EventName,
  arguments: EventArguments,
  summary: Label,
});
export type EventTrigger = typeof EventTrigger.Type;

/** The longest address a page watch reads. */
export const MAX_PAGE_URL_LENGTH = 2048;

/** The most labels a page watch's part is found by, tried in order. */
export const MAX_PAGE_LABELS = 3;

/** The most lines after its label a page watch's part takes. */
export const MAX_PAGE_LINES = 10;

/** The most texts a page watch leaves out of its part. */
export const MAX_PAGE_IGNORED = 10;

/** How often a page watch reads at most, in minutes, by how it reads (decision 0127). */
export const PAGE_WATCH_FLOOR_MINUTES = { read: 5, browser: 15 } as const;

/** How seldom a page watch reads at least: once a day. */
export const PAGE_WATCH_CEILING_MINUTES = 1440;

/** A page's address a watch reads: `https:`, as a request that carries sign-ins must be. */
export const PageUrl = Schema.String.check(
  Schema.isMaxLength(MAX_PAGE_URL_LENGTH),
  Schema.makeFilter((value: string) => {
    try {
      return new URL(value).protocol === "https:" || "an https address";
    } catch {
      return "an https address";
    }
  }),
);

/** A text a watch's part is found by, or compared with: as a person reads it on the page. */
export const PageText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

/**
 * Which part of the page a watch reads (decision 0127): the line where the
 * first of `labels` found appears and the `lines` after it, or, with no
 * label, the page's whole text.
 */
export const PageTarget = Schema.Struct({
  labels: Schema.Array(PageText).check(Schema.isMaxLength(MAX_PAGE_LABELS)),
  lines: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_PAGE_LINES })),
});
export type PageTarget = typeof PageTarget.Type;

/** The decimal mark a watch's number is read with: "1.234" is a thousand with `,`. */
export const DecimalMark = Schema.Literals([",", "."]);
export type DecimalMark = typeof DecimalMark.Type;

/**
 * What runs a page watch's routine, when it comes to hold: the part
 * changed, came to contain a text or to lack it, or its first number went
 * above or below `value`.
 */
export const PageCondition = Schema.Union([
  Schema.TaggedStruct("changes", {}),
  Schema.TaggedStruct("contains", { text: PageText }),
  Schema.TaggedStruct("lacks", { text: PageText }),
  Schema.TaggedStruct("above", { value: Schema.Finite, decimal: DecimalMark }),
  Schema.TaggedStruct("below", { value: Schema.Finite, decimal: DecimalMark }),
]);
export type PageCondition = typeof PageCondition.Type;

/** How a page watch reads its page: one request from the server, or in the server's browser. */
export const PageVia = Schema.Literals(["read", "browser"]);
export type PageVia = typeof PageVia.Type;

/**
 * A part of a page the server reads every `everyMinutes` (decision 0127),
 * running the routine when `condition` comes to hold. Only a bot sets one
 * (`set_routine`). `ignore` are texts left out of the part before it is
 * compared, `#` standing for any digits. `summary` is the bot's words, in
 * the operator's language, as a sentence reads after "When": "the price of
 * the flight to Lisbon drops below R$ 3,000".
 */
export const PageTrigger = Schema.TaggedStruct("page", {
  url: PageUrl,
  target: PageTarget,
  condition: PageCondition,
  ignore: Schema.Array(PageText).check(Schema.isMaxLength(MAX_PAGE_IGNORED)),
  everyMinutes: Schema.Int.check(
    Schema.isBetween({
      minimum: PAGE_WATCH_FLOOR_MINUTES.read,
      maximum: PAGE_WATCH_CEILING_MINUTES,
    }),
  ),
  via: PageVia,
  summary: Label,
});
export type PageTrigger = typeof PageTrigger.Type;

/**
 * A trigger J3 Bots' server fires on its own: by its clock, or when its
 * webhook is called. Every client of protocol 11 reads these.
 */
export const OwnTrigger = Schema.Union([
  /** A five-field cron expression, evaluated in `timeZone` (an IANA name). */
  Schema.TaggedStruct("schedule", { cron: Label, timeZone: Label }),
  /** One run at `at`. The routine pauses itself once that run has started. */
  Schema.TaggedStruct("once", { at: Schema.DateTimeUtc }),
  /** An HTTP endpoint on the J3 Bots server. */
  Schema.TaggedStruct("webhook", {}),
]);
export type OwnTrigger = typeof OwnTrigger.Type;

/**
 * What runs a routine: one of J3 Bots' own triggers, a connector's event, a
 * page watch or a folder watch. The event is new in 0.13.0 within protocol
 * 11 and the watches in 0.19.0: a server sends a routine with one only to a
 * client that says it reads it (`routines.subscribe`'s `triggers`), and its
 * changes as an entry of their own kind (`EventRoutineChangeEntry`,
 * `WatchRoutineChangeEntry`), which an older client passes over as one it
 * does not know.
 */
export const RoutineTrigger = Schema.Union([
  ...OwnTrigger.members,
  EventTrigger,
  PageTrigger,
  FolderTrigger,
]);
export type RoutineTrigger = typeof RoutineTrigger.Type;

/**
 * The triggers a client may read beyond J3 Bots' own (`routines.subscribe`'s
 * `triggers`), each new within protocol 11: a connector's event (0.13.0), a
 * page watch and a folder watch (0.19.0). Open, as a client may name one its
 * server does not know yet.
 */
export const READ_TRIGGERS = ["event", "page", "folder"] as const;
export const ReadTrigger = OpenLiterals(READ_TRIGGERS);
export type ReadTrigger = typeof ReadTrigger.Type;

/**
 * A trigger the server watches something for: a page's part (decision 0127)
 * or a folder (decision 0130).
 */
export const WatchTrigger = Schema.Union([PageTrigger, FolderTrigger]);
export type WatchTrigger = typeof WatchTrigger.Type;

const watchKinds = WatchTrigger.members.map((member) => member.fields._tag.schema.literal);

/**
 * A watch trigger of a kind added after this build, as a client receives it
 * in an entry: its kind only, which a client words as a trigger it cannot
 * name. A routine is never sent with one: `triggers` keeps it out.
 */
const UnknownWatchTrigger = Schema.Struct({ _tag: UnknownLiteral(watchKinds) }).pipe(
  Schema.decodeTo(Schema.toType(Schema.TaggedStruct("unknown", { kind: Schema.String })), {
    decode: SchemaGetter.transform(({ _tag }: { readonly _tag: string }) => ({
      _tag: "unknown" as const,
      kind: _tag,
    })),
    encode: SchemaGetter.transform(({ kind }: { readonly kind: string }) => ({ _tag: kind })),
  }),
);

/** A watch trigger as a client receives it in an entry: open to kinds added later. */
export const ReceivedWatchTrigger = Schema.Union([...WatchTrigger.members, UnknownWatchTrigger]);
export type ReceivedWatchTrigger = typeof ReceivedWatchTrigger.Type;

/**
 * Why a page watch stopped (decision 0127): the page asks for a sign-in,
 * the site refused J3 Bots or showed a check a person must pass, the page is
 * no more, its part was missing three checks in a row, or it reads with the
 * browser and the server's cannot run. Open: one a client does not know
 * decodes as `unknown`.
 */
export const PAGE_STOP_REASONS = [
  "sign-in",
  "blocked",
  "gone",
  "target-gone",
  "no-browser",
] as const;
export const PageStopReason = Schema.Literals(PAGE_STOP_REASONS);
export type PageStopReason = typeof PageStopReason.Type;

/** Why a watch stopped, of either kind: a page's (decision 0127) or a folder's (decision 0130). */
export const WATCH_STOP_REASONS = [...PAGE_STOP_REASONS, ...FOLDER_STOP_REASONS] as const;
export const WatchStopReason = Schema.Literals(WATCH_STOP_REASONS);
export type WatchStopReason = typeof WatchStopReason.Type;

/**
 * Why a page watch cannot read its page for now, and keeps trying: it
 * cannot be reached, or the site asked J3 Bots to slow down.
 */
export const PAGE_WAIT_REASONS = ["unreachable", "slowed"] as const;

/** Why a watch cannot look for now, of either kind. */
export const WATCH_WAIT_REASONS = [...PAGE_WAIT_REASONS, ...FOLDER_WAIT_REASONS] as const;

/**
 * Where a watch that is on stands: `watching`, with what it saw last and
 * when: for a page, when it last read the page and what its part said then;
 * for a folder, when the last file arrived and its name (both null before
 * the first read, or the first file); `waiting` since it could not look,
 * which it tries again; or `stopped`, which only turning the routine back on
 * or a new trigger undoes.
 */
export const RoutineWatch = Schema.Union([
  Schema.TaggedStruct("watching", {
    checkedAt: Schema.NullOr(Schema.DateTimeUtc),
    seen: Schema.NullOr(Schema.String.check(Schema.isMaxLength(4_000))),
  }),
  Schema.TaggedStruct("waiting", {
    reason: OpenLiterals(WATCH_WAIT_REASONS),
    since: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("stopped", {
    reason: OpenLiterals(WATCH_STOP_REASONS),
    since: Schema.DateTimeUtc,
  }),
]);
export type RoutineWatch = typeof RoutineWatch.Type;

/**
 * Why J3 Bots stopped listening for a routine's event, in words a client
 * gives: the connector's server ended it, refused it, or no longer offers
 * it, or the connector is gone. Open: one a client does not know decodes as
 * `unknown`, which it words as a stop it cannot name.
 */
export const EVENT_STOP_REASONS = [
  /** The server ended or refused it: the account no longer has access. */
  "access-revoked",
  /** The server no longer offers the event, or changed what it takes. */
  "event-gone",
  /** The connector was removed, or the routine's bot can no longer use it. */
  "connector-gone",
  /** The server refused what the trigger asks for. */
  "refused",
] as const;
export const EventStopReason = Schema.Literals(EVENT_STOP_REASONS);
export type EventStopReason = typeof EventStopReason.Type;

/**
 * Whether J3 Bots is listening for an event routine's event now: `listening`,
 * `waiting` while its connector is not connected or does not answer (J3 Bots
 * keeps trying), or `stopped`, which only a new trigger or a resume undoes.
 */
export const RoutineListening = Schema.Union([
  Schema.TaggedStruct("listening", {}),
  Schema.TaggedStruct("waiting", { since: Schema.DateTimeUtc }),
  Schema.TaggedStruct("stopped", {
    reason: OpenLiterals(EVENT_STOP_REASONS),
    since: Schema.DateTimeUtc,
  }),
]);
export type RoutineListening = typeof RoutineListening.Type;

export const RoutineInstruction = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(10_000),
);

/** A short phrase a bot writes for a step, in the operator's language: "gathers last week's emails". */
export const StepPhrase = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

/** The most bot steps a routine has. */
export const MAX_BOT_STEPS = 6;

/** The longest a yes waits, in hours: a week. */
export const MAX_YES_HOURS = 168;

/**
 * A step one bot does (decision 0080): `action` is what it does, after its
 * name ("gathers last week's emails"), and `instruction` the brief its turn
 * starts from.
 */
export const RoutineBotStep = Schema.TaggedStruct("bot", {
  botId: BotId,
  action: StepPhrase,
  instruction: RoutineInstruction,
});
export type RoutineBotStep = typeof RoutineBotStep.Type;

/**
 * What must hold for the routine to go on: `check`, as "there's something
 * new". The bot of the step before says whether it holds; if not, the run
 * stops there, quietly.
 */
export const RoutineCondition = Schema.TaggedStruct("condition", { check: StepPhrase });
export type RoutineCondition = typeof RoutineCondition.Type;

/**
 * The run waits for the operator's yes before it goes on, at most
 * `waitHours`. With `onlyIf`, it asks only when that holds, which the bot of
 * the step before judges ("something needs a reply").
 */
export const RoutineYes = Schema.TaggedStruct("yes", {
  onlyIf: Schema.NullOr(StepPhrase),
  waitHours: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_YES_HOURS })),
});
export type RoutineYes = typeof RoutineYes.Type;

export const RoutineStep = Schema.Union([RoutineBotStep, RoutineCondition, RoutineYes]);
export type RoutineStep = typeof RoutineStep.Type;

/**
 * Why a list of steps cannot be a routine's, in words for a bot, or
 * undefined when it can: a bot step, then any number of (a condition, a yes,
 * both in that order or neither, then a bot step), at most `MAX_BOT_STEPS`
 * bot steps.
 */
export const routineStepsProblem = (steps: ReadonlyArray<RoutineStep>): string | undefined => {
  if (steps[0]?._tag !== "bot") return "A routine starts with a bot step.";
  if (steps.at(-1)?._tag !== "bot") return "A routine ends with a bot step.";
  let bots = 0;
  let since: "bot" | "condition" | "yes" = "bot";
  for (const step of steps) {
    switch (step._tag) {
      case "bot":
        bots += 1;
        since = "bot";
        break;
      case "condition":
        if (since !== "bot") return "A condition comes right after a bot step.";
        since = "condition";
        break;
      case "yes":
        if (since === "yes") return "Two yeses in a row ask the same thing twice.";
        since = "yes";
        break;
    }
  }
  return bots > MAX_BOT_STEPS ? `A routine has at most ${MAX_BOT_STEPS} bot steps.` : undefined;
};

/**
 * Whether `steps` make a routine of several steps rather than one: more than
 * one step, or one bot step by a bot other than `owner`.
 */
export const hasSeveralSteps = (
  steps: ReadonlyArray<RoutineStep> | undefined,
  owner: BotId,
): steps is ReadonlyArray<RoutineStep> =>
  steps !== undefined &&
  (steps.length > 1 || (steps[0]?._tag === "bot" && steps[0].botId !== owner));

/** Where one step of a run stands. */
export const RoutineRunStepState = Schema.Literals([
  /** Not reached yet. */
  "todo",
  /** A bot step at work, or waiting for its turn to start. */
  "doing",
  /** A bot step that reported. */
  "done",
  /** The step the run failed at, a bot step or a yes a Stop closed: see `failure`. */
  "failed",
  /** Not reached, since the run ended before it. */
  "skipped",
  /** A yes not asked: what it was asked only if did not hold. */
  "not-needed",
  /** A condition that held: the run went on. */
  "passed",
  /** A condition that did not hold: the run stopped there, quietly. */
  "stopped",
  /** A yes waiting for the operator. */
  "waiting",
  /** The operator said yes. */
  "yes",
  /** The operator said no: the run ended there. */
  "no",
  /** No answer by the deadline: the run ended there. */
  "timed-out",
]);
export type RoutineRunStepState = typeof RoutineRunStepState.Type;

/** Why a run failed at a step: a bot step, or, for a Stop, also a yes it waited at. */
export const RoutineStepFailure = Schema.Literals([
  /** The bot reported it could not go on; `result` says why, in its words. */
  "blocked",
  /** Its turn ended without a report. */
  "unreported",
  /** Its turn failed, or its attempts ran out. */
  "turn-failed",
  /** Its bot was deleted. */
  "bot-gone",
  /** The operator stopped the run. */
  "stopped",
]);
export type RoutineStepFailure = typeof RoutineStepFailure.Type;

/** What a yes asks, as the step before wrote it, and until when. */
export const RoutineAsk = Schema.Struct({
  question: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000)),
  yes: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
  no: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
  deadline: Schema.DateTimeUtc,
});
export type RoutineAsk = typeof RoutineAsk.Type;

/** The operator's answer to a yes. */
export const RoutineAnswer = Schema.Struct({
  choice: Schema.Literals(["yes", "no"]),
  note: Schema.NullOr(Schema.String.check(Schema.isMaxLength(2_000))),
  at: Schema.DateTimeUtc,
});
export type RoutineAnswer = typeof RoutineAnswer.Type;

/** One step of a run: the step as the run copied it when it started, and where it stands. */
export const RoutineRunStep = Schema.Struct({
  step: RoutineStep,
  state: RoutineRunStepState,
  /**
   * A bot step's line of result, as its bot reported it ("14 new emails"),
   * or, failed `blocked`, what stopped it; a condition's, the line of the
   * step before that it was judged on. Null otherwise.
   */
  result: Schema.NullOr(Schema.String.check(Schema.isMaxLength(200))),
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
  /** A yes that was asked: what, and until when. */
  ask: Schema.optionalKey(RoutineAsk),
  answer: Schema.optionalKey(RoutineAnswer),
  failure: Schema.optionalKey(RoutineStepFailure),
  /**
   * A failed bot step whose turn had started, so it may have done part of
   * its work: Try again says so first.
   */
  partial: Schema.optionalKey(Schema.Boolean),
  /** A bot step whose attempt failed before its turn started: when it is tried again by itself. */
  retryAt: Schema.optionalKey(Schema.DateTimeUtc),
});
export type RoutineRunStep = typeof RoutineRunStep.Type;

/** Why a run of a routine with several steps notifies the operator. */
export const RoutineNotice = Schema.Struct({
  name: Label,
  reason: Schema.Literals(["yes", "failed"]),
  /** The bot of the step a failed run stopped at; null for a yes. */
  stepBotId: Schema.NullOr(BotId),
});
export type RoutineNotice = typeof RoutineNotice.Type;

/**
 * Why a run's last attempt failed, when J3 Bots can name it: the engine
 * refused the bot's permission mode, as an administrator's policy on its
 * machine can, so the attempt's session never opened or its turn never ran.
 * `allowed` is the highest mode the policy allows, when the engine names one.
 */
export const RoutineRunFailure = Schema.TaggedStruct("permission-mode-refused", {
  permissionMode: PermissionMode,
  allowed: Schema.NullOr(PermissionMode),
});
export type RoutineRunFailure = typeof RoutineRunFailure.Type;

export const RoutineRun = Schema.Struct({
  id: RoutineRunId,
  startedAt: Schema.DateTimeUtc,
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
  status: Schema.Literals([
    "running",
    /** It said something: see `delivered`. */
    "delivered",
    /** It finished without saying anything; `note` holds its result, when it left one. */
    "silent",
    /** Its last attempt failed before it said anything, or a Stop or a deletion ended it. */
    "failed",
    /** It came due while the previous run was still going. */
    "skipped",
  ]),
  /**
   * How many of its attempts started: none for a skipped run, or one whose
   * first attempt still waits. An attempt that fails before the bot says
   * anything is tried again, a bounded number of times.
   */
  attempts: NonNegativeInt,
  delivered: Schema.Array(EntryId),
  note: Schema.NullOr(Schema.String.check(Schema.isMaxLength(10_000))),
  /**
   * Why its last attempt failed, on a failed run whose reason J3 Bots can
   * name. Absent otherwise, and from a server that names none.
   */
  failure: Schema.optionalKey(RoutineRunFailure),
  /**
   * When a scheduled run was due, on one that started more than a minute
   * after that: J3 Bots was not running then, or was busy recording others.
   * Absent on a run that started on time, on one a webhook or the operator
   * asked for, and from a server that does not record it.
   */
  dueAt: Schema.optionalKey(Schema.DateTimeUtc),
  /**
   * A run of a routine with several steps: each step as the run copied it,
   * and where it stands. Absent on a one-step routine's run, and from a
   * server that predates steps.
   */
  steps: Schema.optionalKey(Schema.Array(RoutineRunStep)),
  /** A failed run that Try again (`routine.retry`) resumes from the step it failed at. */
  retryable: Schema.optionalKey(Schema.Boolean),
  /**
   * The files a folder watch's run was started for (decision 0130), by
   * name. Absent on any other run.
   */
  files: Schema.optionalKey(
    Schema.Array(FolderFileName).check(Schema.isMaxLength(MAX_FOLDER_RUN_FILES)),
  ),
});
export type RoutineRun = typeof RoutineRun.Type;

/**
 * How many missed runs this release's server counts at most: a count at this
 * limit means at least as many. A count is not checked against it as it is
 * read, so a later server may count further without a client failing to read
 * the routine.
 */
export const MISSED_RUNS_LIMIT = 1000;

/**
 * The scheduled runs a routine missed since its last run started: J3 Bots was
 * not running when they were due, and it was too late to make up the latest
 * of them when it came back, since its next run was nearer. `since` is the
 * first of them and `until` the last; one run's are the same.
 */
export const RoutineMissed = Schema.Struct({
  count: PositiveInt,
  since: Schema.DateTimeUtc,
  until: Schema.DateTimeUtc,
});
export type RoutineMissed = typeof RoutineMissed.Type;

export const Routine = Schema.Struct({
  id: RoutineId,
  botId: BotId,
  name: Label,
  /** The brief its run starts from; for a routine with several steps, its first step's. */
  instruction: RoutineInstruction,
  /**
   * Its steps (decision 0080), in order, for a routine with several. Absent
   * for a one-step routine, which `instruction` is all of and which is drawn
   * as it always was, and from a server that predates steps.
   */
  steps: Schema.optionalKey(Schema.Array(RoutineStep)),
  trigger: RoutineTrigger,
  enabled: Schema.Boolean,
  /** The webhook trigger's address, with its secret. Null for the other triggers. */
  webhookUrl: Schema.NullOr(Schema.String),
  nextRunAt: Schema.NullOr(Schema.DateTimeUtc),
  lastRun: Schema.NullOr(RoutineRun),
  runCount: NonNegativeInt,
  /**
   * The runs it missed since its last run started, null when none. Cleared
   * when its next run starts, or when it is given a new trigger. Absent from
   * a server that does not count them.
   */
  missed: Schema.optionalKey(Schema.NullOr(RoutineMissed)),
  /**
   * For an event routine that is on, whether J3 Bots is listening for its
   * event. Absent for every other routine, and for a paused one.
   */
  listening: Schema.optionalKey(RoutineListening),
  /**
   * For an event routine, its connector's name as it is now, which the
   * routine's trigger is worded with ("When Mail says …"); null once the
   * connector is removed. Absent for every other routine.
   */
  connectorName: Schema.optionalKey(Schema.NullOr(Label)),
  /**
   * For a page watch that is on, where it stands. Absent for every other
   * routine, for a paused one, and from a server that predates watches.
   */
  watch: Schema.optionalKey(RoutineWatch),
});
export type Routine = typeof Routine.Type;
