// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type Conflict,
  EventArguments,
  type Invalid,
  MAX_EVENT_ARGUMENTS_BYTES,
  MAX_FOLDER_ROUTINES,
  type NotFound,
  PAGE_WATCH_FLOOR_MINUTES,
  type PageCondition,
  type PageStopReason,
  type PageTrigger,
  PageUrl,
  Routine,
  RoutineId,
  type RoutineStep,
  routineStepsProblem,
  RoutineTrigger,
} from "@j3-bots/contracts";
import { readSteps, type ToolInput } from "@j3-bots/prompts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Connectors } from "../connectors/Connectors.ts";
import { Folders } from "../folders/Folders.ts";
import { Flag, json } from "../persistence/columns.ts";
import { PageWatches, type Probe, WATCH_LIMITS } from "../routines/PageWatches.ts";
import { Routines } from "../routines/Routines.ts";
import { DEFAULT_YES_HOURS } from "../routines/runSteps.ts";
import { localInstant } from "../routines/schedule.ts";
import { SettingsStore } from "../settings/SettingsStore.ts";
import { TurnEnded, TurnToolRefused } from "../tools/TurnTools.ts";
import { SessionRowId } from "./model.ts";

/** The request a pinned `set_routine` call acts for. */
interface Request {
  readonly requestId: string;
  readonly sessionId: SessionRowId;
  readonly botId: BotId;
}

/**
 * Runs `apply` once for the request, in the transaction that pins it to its
 * call and stores its result, or returns the result stored for it already.
 */
export type Once = <E, R>(
  apply: Effect.Effect<Schema.Json, E, R>,
) => Effect.Effect<Schema.Json, E | TurnEnded | TurnToolRefused | Conflict, R>;

type SetRoutineInput = ToolInput<"set_routine">;

const SessionOfCall = Schema.Struct({
  purpose: Schema.Literals(["main", "side"]),
  /** The routine a side session runs; null in a main session, or once the routine is deleted. */
  routine_id: Schema.NullOr(RoutineId),
  /** Whether the side session runs a step of a routine with several steps. */
  stepped: Flag,
});

const encodeRoutine = Schema.encodeEffect(Schema.toCodecJson(Routine));

const refuse = (reason: string) => new TurnToolRefused({ reason });

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What is wrong with `given` as the arguments of an event whose arguments
 * schema is `schema`: too long for a routine to keep, or, by the schema's top
 * level, a property it requires and
 * the call leaves out, or one it does not take when it takes no others. The
 * connector's server checks the rest when J3 Bots asks it for the event.
 */
export const eventArgumentsProblem = (
  schema: Schema.JsonObject,
  given: Readonly<Record<string, Schema.Json>>,
): string | undefined => {
  const required = Array.isArray(schema["required"])
    ? schema["required"].filter((name): name is string => typeof name === "string")
    : [];
  if (!Schema.is(EventArguments)(given)) {
    return `Its arguments must fit in ${MAX_EVENT_ARGUMENTS_BYTES} bytes as JSON; give only what the event needs.`;
  }
  const missing = required.filter((name) => !Object.hasOwn(given, name));
  if (missing.length > 0) return `It requires ${missing.join(", ")} in arguments.`;
  const properties = isObject(schema["properties"]) ? Object.keys(schema["properties"]) : [];
  if (schema["additionalProperties"] === false) {
    const unknown = Object.keys(given).filter((name) => !properties.includes(name));
    if (unknown.length > 0) {
      return `It takes no ${unknown.join(", ")}; its arguments are ${properties.join(", ") || "none"}.`;
    }
  }
  return undefined;
};

/** Why a page watch cannot be set, or was stopped, in words for the bot. */
const PAGE_REFUSED: { readonly [K in PageStopReason]: string } = {
  "sign-in":
    "The page asks for a sign-in. Your user signs in to the site in your browser first, then you set the watch again.",
  blocked:
    "The site refused the server's read, or showed a check that a person is there. J3 Bots does not get past such checks: check the page on a schedule with your browser instead.",
  gone: "The page is not there: the site answered that it does not exist.",
  "target-gone": "The part is no longer on the page.",
  "no-browser":
    "The server's browser cannot run here, so a watch cannot read with it. Use via read if the page shows the part without scripts, or check it on a schedule with your browser.",
};

/** What a call's `page` asks for, as the trigger keeps it. */
const conditionOf = (page: NonNullable<SetRoutineInput["page"]>): PageCondition | undefined => {
  switch (page.when) {
    case "changes":
      return { _tag: "changes" };
    case "contains":
    case "lacks":
      return page.text === undefined ? undefined : { _tag: page.when, text: page.text };
    case "above":
    case "below":
      return page.value === undefined || page.decimal === undefined
        ? undefined
        : { _tag: page.when, value: page.value, decimal: page.decimal };
  }
};

/** What `set_routine` tells the bot of its watch's first read, beside the routine as saved. */
const readOf = (probe: Probe, trigger: PageTrigger): Schema.Json => {
  switch (probe._tag) {
    case "found":
      return {
        part: probe.text,
        conditionHoldsNow: trigger.condition._tag === "changes" ? null : probe.state.holds,
        note:
          trigger.condition._tag === "changes"
            ? `The routine runs when this part changes. It is checked every ${trigger.everyMinutes} minutes.`
            : probe.state.holds
              ? `The condition holds already, so the routine runs only once it stops holding and holds again. It is checked every ${trigger.everyMinutes} minutes.`
              : `The routine runs when the condition comes to hold. It is checked every ${trigger.everyMinutes} minutes.`,
      };
    case "wait":
      return {
        part: null,
        conditionHoldsNow: null,
        note:
          probe.reason === "slowed"
            ? "The site asked the server to slow down, so the page was not read now. The watch is saved and reads it once the site allows."
            : "The page could not be reached now. The watch is saved and tries again, waiting longer each time.",
      };
    case "missing":
    case "stop":
    case "refused":
      return null;
  }
};

const notYours = (id: string | undefined) =>
  refuse(`You have no routine ${id}. list_routines shows your routines' ids.`);

/**
 * `set_routine` (`docs/architecture/server.md`, Bot tools): a bot creates,
 * changes, pauses, resumes or deletes one of its own routines through
 * `Routines`, the operator's path, with the bot as the change's author. A
 * schedule and a time without an offset are read in the operator's zone as
 * set now, also for a routine whose schedule kept another: the operator
 * speaks in their own. In a routine's side session the only call taken is
 * `pause` of the routine that session runs, so a routine can stop itself
 * once its job is done.
 *
 * The result is the routine as saved, its webhook's address included: that
 * address is a credential, which the server adds to no entry, notice or log.
 */
export const routineTool = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const routines = yield* Routines;
  const settings = yield* SettingsStore;
  const connectors = yield* Connectors;
  const watches = yield* PageWatches;
  const folders = yield* Folders;

  const sessionOf = SqlSchema.findOneOption({
    Request: SessionRowId,
    Result: SessionOfCall,
    execute: (id) => sql`
      SELECT s.purpose, w.routine_id, EXISTS (
          SELECT 1 FROM routine_runs r
          WHERE r.id = json_extract(w.payload_json, '$.runId') AND r.steps_json IS NOT NULL
        ) AS stepped
      FROM sessions s
      LEFT JOIN wakes w ON w.id = s.side_wake_id
      WHERE s.id = ${id}
    `,
  });

  const ownerOf = SqlSchema.findOneOption({
    Request: RoutineId,
    Result: Schema.Struct({ bot_id: BotId, trigger_json: json(RoutineTrigger) }),
    execute: (id) => sql`SELECT bot_id, trigger_json FROM routines WHERE id = ${id}`,
  });

  /** Refuses every call a routine run may not make. */
  const requireAllowed = Effect.fn("RoutineTool.requireAllowed")(function* (
    request: Request,
    input: SetRoutineInput,
  ) {
    const session = yield* sessionOf(request.sessionId).pipe(Effect.orDie);
    if (Option.isNone(session)) return yield* new TurnEnded();
    const { purpose, routine_id: running, stepped } = session.value;
    if (purpose === "main") return;
    if (stepped) {
      return yield* refuse(
        "A step of a routine changes no routine. End your step with finish_step; put any change you would suggest in its result or handoff.",
      );
    }
    if (input.action === "pause" && running !== null && input.id === running) return;
    return yield* refuse(
      running === null
        ? "A routine run cannot change routines, and this run's routine was deleted."
        : `A routine run can only pause its own routine: set_routine with action pause and id ${running}. Put any other change in your say message, for your user to ask for.`,
    );
  });

  /**
   * The operator's zone, which a schedule and a time without an offset are
   * read in. One the server does not know refuses every such call: only the
   * operator can choose another, so the bot is told to ask them.
   */
  const operatorZone = Effect.fn("RoutineTool.operatorZone")(function* () {
    const { timeZone } = yield* settings.get;
    const zone = DateTime.zoneMakeNamed(timeZone);
    if (Option.isNone(zone)) {
      return yield* refuse(
        `Your user's time zone, ${timeZone}, is not one the server knows, so no schedule or time can be set until they choose another in their settings. Tell them so in your reply.`,
      );
    }
    return { name: timeZone, zone: zone.value };
  });

  /** The connector's event the call names, as its server lists it to the bot now. */
  const eventTriggerOf = Effect.fn("RoutineTool.eventTriggerOf")(function* (
    botId: BotId,
    event: NonNullable<SetRoutineInput["event"]>,
  ) {
    const found = yield* connectors
      .eventOf({ botId, slug: event.connector, name: event.name })
      .pipe(
        Effect.catchTag("ToolNotOffered", () =>
          Effect.fail(
            refuse(
              `You have no connector ${event.connector}. list_connector_events names the connectors you can use and their events.`,
            ),
          ),
        ),
      );
    switch (found._tag) {
      case "unknown":
        return yield* refuse(
          `${found.connector.name} offers no event named ${event.name}. list_connector_events lists its events.`,
        );
      case "none":
        return yield* refuse(
          `${found.connector.name} does not tell J3 Bots when things happen. Check it on a schedule instead.`,
        );
      case "unavailable":
        return yield* refuse(
          `${found.connector.name} could not be reached to check the event, so nothing was saved. Try again later, or tell your user.`,
        );
      case "found": {
        const given = event.arguments ?? {};
        const problem = eventArgumentsProblem(found.type.inputSchema, given);
        if (problem !== undefined) {
          return yield* refuse(`${found.connector.name}'s ${event.name}: ${problem}`);
        }
        return {
          _tag: "event",
          connectorId: found.connector.id,
          name: found.type.name,
          arguments: given,
          summary: event.summary,
        } satisfies RoutineTrigger;
      }
    }
  });

  /** The page watch the call gives, checked as far as the call alone can tell. */
  const pageTriggerOf = Effect.fn("RoutineTool.pageTriggerOf")(function* (
    page: NonNullable<SetRoutineInput["page"]>,
  ) {
    if (!Schema.is(PageUrl)(page.url)) {
      return yield* refuse(`${page.url} is not an https address. A watch reads https pages only.`);
    }
    const via = page.via ?? "read";
    if (page.every < PAGE_WATCH_FLOOR_MINUTES[via]) {
      return yield* refuse(
        `A watch that reads with the ${via === "browser" ? "browser" : "server's request"} checks every ${PAGE_WATCH_FLOOR_MINUTES[via]} minutes at most often.`,
      );
    }
    const condition = conditionOf(page);
    if (condition === undefined) {
      return yield* Effect.die("The tool's schema lets no page through without what `when` needs");
    }
    return {
      _tag: "page",
      url: page.url,
      target: { labels: page.find ?? [], lines: page.lines ?? 1 },
      condition,
      ignore: page.ignore ?? [],
      everyMinutes: page.every,
      via,
      summary: page.summary,
    } satisfies RoutineTrigger;
  });

  /** The folder watch the call gives: a folder the person gave bots, by its name. */
  const folderTriggerOf = Effect.fn("RoutineTool.folderTriggerOf")(function* (
    folder: NonNullable<SetRoutineInput["folder"]>,
  ) {
    const found = yield* folders.named(folder.name);
    if (Option.isSome(found)) {
      return {
        _tag: "folder",
        folderId: found.value.id,
        folder: found.value.name,
        computerName: found.value.computerName,
        patterns: folder.patterns ?? [],
      } satisfies RoutineTrigger;
    }
    const given = yield* folders.list;
    return yield* refuse(
      given.length === 0
        ? "Nothing was saved. Your user has given bots no folder: they add one in Settings, Folders, from the desktop app on the computer that has it."
        : `Nothing was saved. "${folder.name}" is not one of the folders your user gave bots: ${given.map((each) => `"${each.name}"`).join(", ")}. Name one of them, or ask your user to add the folder in Settings, Folders.`,
    );
  });

  /**
   * Reads the watch's page once, now: what it found, or a refusal that says
   * why the watch cannot read it. A page that cannot be reached now is no
   * refusal: the watch tries again.
   */
  const probed = Effect.fn("RoutineTool.probed")(function* (trigger: PageTrigger) {
    const probe = yield* watches.probe(trigger);
    switch (probe._tag) {
      case "found":
      case "wait":
        return probe;
      case "stop":
        return yield* refuse(`Nothing was saved. ${PAGE_REFUSED[probe.reason]}`);
      case "refused":
        return yield* refuse(
          "Nothing was saved. The server does not read this address: it leads to this computer, or to an address no request of the server goes to.",
        );
      case "missing":
        return yield* refuse(
          probe.lines < 5
            ? `Nothing was saved. The server's read of the page found ${probe.lines} lines of text: its text is built by scripts${trigger.via === "read" ? ". Set the watch with via browser, which runs them" : ", or shown only to a person"}.`
            : `Nothing was saved. None of the labels ${trigger.target.labels.map((label) => `"${label}"`).join(", ")} is on the page as the server ${trigger.via === "read" ? "read it, without running its scripts" : "showed it in its browser"} (${probe.lines} lines of text). Open the page and give the labels as it writes them${trigger.via === "read" ? ", or set the watch with via browser if scripts build that part" : ""}.`,
        );
    }
  });

  /** The trigger the call gives, with its times in the operator's zone. */
  const triggerOf = Effect.fn("RoutineTool.triggerOf")(function* (
    request: Request,
    input: SetRoutineInput,
  ) {
    if (input.webhook === true) return { _tag: "webhook" } satisfies RoutineTrigger;
    if (input.page !== undefined) return yield* pageTriggerOf(input.page);
    if (input.folder !== undefined) return yield* folderTriggerOf(input.folder);
    if (input.event !== undefined) return yield* eventTriggerOf(request.botId, input.event);
    if (input.schedule !== undefined) {
      const { name } = yield* operatorZone();
      return { _tag: "schedule", cron: input.schedule, timeZone: name } satisfies RoutineTrigger;
    }
    if (input.at === undefined) return undefined;
    const { zone } = yield* operatorZone();
    const instant = localInstant(input.at, zone);
    if (Option.isNone(instant)) {
      return yield* refuse(`${input.at} is not a date and time that exists.`);
    }
    return { _tag: "once", at: instant.value } satisfies RoutineTrigger;
  });

  /** The routine's saved trigger, if the routine is one of the caller's. */
  const requireOwn = Effect.fn("RoutineTool.requireOwn")(function* (
    request: Request,
    id: RoutineId,
  ) {
    const owner = yield* ownerOf(id).pipe(Effect.orDie);
    if (Option.isNone(owner) || owner.value.bot_id !== request.botId) {
      return yield* notYours(id);
    }
    return owner.value.trigger_json;
  });

  /**
   * Why a command of `Routines` refused the call, in words for the bot.
   * `checked` is the trigger the command checked: the one the call gives, or
   * else the routine's saved one, which a resume plans again.
   */
  const explained =
    (
      id: string | undefined,
      checked: { readonly trigger: RoutineTrigger; readonly given: boolean },
    ) =>
    (error: NotFound | Invalid): Effect.Effect<never, TurnEnded | TurnToolRefused> => {
      if (error._tag === "NotFound") {
        return Effect.fail(error.resource === "bot" ? new TurnEnded() : notYours(id));
      }
      const { trigger, given } = checked;
      switch (trigger._tag) {
        case "schedule":
          return Effect.fail(
            refuse(
              error.reason === "time-zone"
                ? `The time zone ${trigger.timeZone} is not one the server knows. Give the routine a new schedule with update, which uses your user's zone.`
                : given
                  ? `The schedule "${trigger.cron}" cannot be used: it needs five cron fields that name a date that exists, and at most one run every five minutes.`
                  : `This routine's schedule "${trigger.cron}" cannot run any more. Give it a new one with update.`,
            ),
          );
        case "once":
          return Effect.fail(
            refuse(
              given
                ? "That time has already passed. Give a time ahead."
                : "This routine's one-time run has passed. Give it a new time, schedule or webhook with update; that starts it again.",
            ),
          );
        case "webhook":
        case "event":
        case "page":
        case "folder":
          return Effect.die(
            "A webhook, event, page or folder trigger is never refused: it has no time to check",
          );
      }
    };

  /**
   * The routine's steps as the call gives them: a bot step without a bot is
   * the caller's own, a yes without hours waits a day. Every teammate named
   * must exist, and the steps must make a routine.
   */
  const stepsOf = Effect.fn("RoutineTool.stepsOf")(function* (
    request: Request,
    input: NonNullable<ToolInput<"set_routine">["steps"]>,
  ) {
    const read = readSteps(input);
    if (read._tag === "problem") return yield* refuse(read.problem);
    const steps: Array<RoutineStep> = [];
    for (const step of read.steps) {
      switch (step.kind) {
        case "bot": {
          const botId = step.bot === undefined ? request.botId : BotId.make(step.bot);
          const exists = yield* sql`SELECT 1 FROM bots WHERE id = ${botId}`.pipe(Effect.orDie);
          if (exists.length === 0) {
            return yield* refuse(
              `You have no teammate ${botId}. list_teammates shows your teammates' ids.`,
            );
          }
          steps.push({ _tag: "bot", botId, action: step.action, instruction: step.instruction });
          break;
        }
        case "condition":
          steps.push({ _tag: "condition", check: step.check });
          break;
        case "yes":
          steps.push({
            _tag: "yes",
            onlyIf: step.onlyIf ?? null,
            waitHours: step.waitHours ?? DEFAULT_YES_HOURS,
          });
          break;
      }
    }
    const problem = routineStepsProblem(steps);
    if (problem !== undefined) return yield* refuse(problem);
    return steps;
  });

  const saved = (routine: Routine) =>
    encodeRoutine(routine).pipe(
      Effect.orDie,
      Effect.map((json): Schema.Json => json),
    );

  /** Refuses a watch past what the server holds of its kind, in words for the bot. */
  const watchesFull =
    (trigger: RoutineTrigger) =>
    (error: Conflict): Effect.Effect<never, Conflict | TurnToolRefused> =>
      error.reason !== "watches-full"
        ? Effect.fail(error)
        : trigger._tag === "page"
          ? Effect.fail(
              refuse(
                `Nothing was saved. The server holds ${WATCH_LIMITS[trigger.via]} page watches that read ${trigger.via === "browser" ? "with the browser" : "with a request"} and are on, its most. Offer your user to pause one they need less (list_routines), or to check this page on a schedule.`,
              ),
            )
          : trigger._tag === "folder"
            ? Effect.fail(
                refuse(
                  `Nothing was saved. The server holds ${MAX_FOLDER_ROUTINES} folder routines that are on, its most. Offer your user to pause one they need less (list_routines).`,
                ),
              )
            : Effect.fail(error);

  /**
   * The routine as saved, with what its page watch read when it was set,
   * which starts the watch from there.
   */
  const savedWatch = Effect.fn("RoutineTool.savedWatch")(function* (
    routine: Routine,
    probe: Probe | undefined,
  ) {
    const json = yield* saved(routine);
    const { trigger } = routine;
    if (probe === undefined || trigger._tag !== "page") return json;
    if (probe._tag === "found") yield* watches.begin(routine.id, trigger, probe);
    return isObject(json) ? { ...json, read: readOf(probe, trigger) } : json;
  });

  /** Applies the call, pinned to it through `once`. */
  const setRoutine = Effect.fn("RoutineTool.setRoutine")(function* (
    request: Request,
    input: SetRoutineInput,
    once: Once,
  ) {
    yield* requireAllowed(request, input);
    const trigger = yield* triggerOf(request, input);
    const steps = input.steps === undefined ? undefined : yield* stepsOf(request, input.steps);
    const author = { _tag: "bot", botId: request.botId } as const;
    // The pin in `once` makes the call act once, so no command receipt keeps
    // another copy of the routine, and of a webhook's address.
    const commandId = null;
    if (input.action === "create") {
      const { name } = input;
      const first = steps?.[0];
      const instruction =
        input.instruction ?? (first?._tag === "bot" ? first.instruction : undefined);
      if (name === undefined || instruction === undefined || trigger === undefined) {
        return yield* Effect.die("The tool's schema lets no create through without these");
      }
      const explain = explained(input.id, { trigger, given: true });
      const probe = trigger._tag === "page" ? yield* probed(trigger) : undefined;
      return yield* once(
        routines
          .create({
            commandId,
            botId: request.botId,
            draft: { name, instruction, trigger, ...(steps === undefined ? {} : { steps }) },
            author,
          })
          .pipe(
            Effect.catchTags({
              NotFound: explain,
              Invalid: explain,
              Conflict: watchesFull(trigger),
            }),
            Effect.flatMap((routine) => savedWatch(routine, probe)),
          ),
      );
    }
    if (input.id === undefined) {
      return yield* Effect.die("The tool's schema lets no call but create through without an id");
    }
    const routineId = RoutineId.make(input.id);
    if (input.action === "delete") {
      return yield* once(
        Effect.gen(function* () {
          const current = yield* requireOwn(request, routineId);
          const explain = explained(input.id, { trigger: current, given: false });
          yield* routines
            .remove({ commandId, routineId, author })
            .pipe(Effect.catchTags({ NotFound: explain, Invalid: explain }));
          return { status: "deleted", id: routineId } satisfies Schema.Json;
        }),
      );
    }
    const changes =
      input.action === "update"
        ? {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.instruction === undefined ? {} : { instruction: input.instruction }),
            ...(steps === undefined ? {} : { steps }),
            ...(trigger === undefined ? {} : { trigger }),
          }
        : { enabled: input.action === "resume" };
    // A watch given anew, or one turned back on, reads its page first, so
    // the bot learns now whether it can be read, outside the pin's
    // transaction, which a read of seconds would hold.
    const stored = yield* requireOwn(request, routineId);
    const watched =
      trigger?._tag === "page"
        ? trigger
        : trigger === undefined && input.action === "resume" && stored._tag === "page"
          ? stored
          : undefined;
    const probe = watched === undefined ? undefined : yield* probed(watched);
    return yield* once(
      Effect.gen(function* () {
        const current = yield* requireOwn(request, routineId);
        const explain = explained(
          input.id,
          trigger === undefined ? { trigger: current, given: false } : { trigger, given: true },
        );
        const routine = yield* routines.update({ commandId, routineId, changes, author }).pipe(
          Effect.catchTags({
            NotFound: explain,
            Invalid: explain,
            Conflict: watchesFull(trigger ?? current),
          }),
        );
        return yield* savedWatch(routine, probe);
      }),
    );
  });

  return setRoutine;
});
