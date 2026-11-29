// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type PageCondition,
  type PageStopReason,
  type PageTrigger,
  RoutineId,
  RoutineStep,
  RoutineTrigger,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Entries } from "../entries/Entries.ts";
import { Ids } from "../Ids.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { json, Time, timeText } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import { CatchUpNote } from "../turns/model.ts";
import { Signals } from "../turns/Signals.ts";
import { type PageRead, PageReader } from "./PageReader.ts";
import { PageRunDataJson } from "./pageRuns.ts";
import {
  confirms,
  fires,
  MAX_PART_LENGTH,
  missingReason,
  type PartState,
  partOf,
  stateOf,
} from "./pageText.ts";
import { RoutineRuns } from "./RoutineRuns.ts";

/** How long after a change is first seen the read that confirms it comes. */
const CONFIRM_AFTER = Duration.minutes(1);

/** How many reads in a row may miss the part before the watch stops. */
const MISSES_TO_STOP = 3;

/** The longest a site's `Retry-After` is waited out. */
const RETRY_AFTER_MAX = Duration.days(1);

/** The longest a page that cannot be reached waits before it is tried again. */
const UNREACHABLE_MAX = Duration.hours(6);

/** How far each check moves from its interval, either way, as a share of it. */
const JITTER = 0.1;

/** How long two reads of one site keep apart, whichever watches they are for. */
const SAME_SITE_GAP = Duration.minutes(1);

/** How many reads go at once; the server's browser reads one page at a time. */
const READS_AT_ONCE = 4;

/** Browser checks due within this of the first one due run in its round, so the browser starts once for them. */
const BROWSER_ROUND = Duration.minutes(3);

/** How often the watches are looked at with nothing else to wake them. */
const LOOK_EVERY = Duration.minutes(10);

/** How long the loop waits after a pass failed before it looks again. */
const AFTER_FAILURE = Duration.seconds(30);

/** The most page watches a server holds on, by how they read (decision 0127). */
export const WATCH_LIMITS = { read: 50, browser: 10 } as const;

/** What a page shows a watch, judged against its trigger. */
type Judged =
  /** The part, as read, and where it stands. */
  | {
      readonly _tag: "seen";
      readonly text: string;
      readonly state: PartState;
    }
  /** The page answered, without the part: `lines` is how many lines of text it showed. */
  | { readonly _tag: "missing"; readonly lines: number }
  /** The watch cannot go on until the operator or the bot acts. */
  | { readonly _tag: "stop"; readonly reason: PageStopReason }
  /** The page cannot be read now, and is tried again; `retryAfterMs` is the site's ask. */
  | {
      readonly _tag: "wait";
      readonly reason: "unreachable" | "slowed";
      readonly retryAfterMs: number | null;
    }
  /** The server does not read this address. */
  | { readonly _tag: "refused" };

/** What a read of `trigger`'s page shows it. */
export const judge = (read: PageRead, trigger: PageTrigger): Judged => {
  switch (read._tag) {
    case "unreachable":
      return { _tag: "wait", reason: "unreachable", retryAfterMs: null };
    case "refused":
      return { _tag: "refused" };
    case "no-browser":
      return { _tag: "stop", reason: "no-browser" };
    case "status":
      switch (read.status) {
        case 401:
          return { _tag: "stop", reason: "sign-in" };
        case 403:
          return { _tag: "stop", reason: "blocked" };
        case 404:
        case 410:
          return { _tag: "stop", reason: "gone" };
        case 429:
          return { _tag: "wait", reason: "slowed", retryAfterMs: read.retryAfterMs };
        case 503:
          return read.retryAfterMs === null
            ? { _tag: "wait", reason: "unreachable", retryAfterMs: null }
            : { _tag: "wait", reason: "slowed", retryAfterMs: read.retryAfterMs };
        default:
          return { _tag: "wait", reason: "unreachable", retryAfterMs: null };
      }
    case "page": {
      const found = partOf(read.page.lines, trigger.target);
      if (found !== undefined) {
        return {
          _tag: "seen",
          text: found.text,
          state: stateOf(found, trigger.condition, trigger.ignore),
        };
      }
      const missing = missingReason({
        finalUrl: read.finalUrl,
        password: read.page.password,
        body: read.markup,
      });
      return missing === "missing"
        ? { _tag: "missing", lines: read.page.lines.length }
        : { _tag: "stop", reason: missing };
    }
  }
};

/**
 * What the first read of a watch found, as `set_routine` tells the bot: the
 * part and whether the condition holds now; the page without it; why the
 * watch cannot read it; or that it cannot now, and is tried again.
 */
export type Probe =
  | {
      readonly _tag: "found";
      readonly text: string;
      readonly state: PartState;
      readonly at: DateTime.Utc;
    }
  | Exclude<Judged, { readonly _tag: "seen" }>;

/**
 * The page watches routines run on (decision 0127, `docs/architecture/server.md`,
 * "Page watches"). One loop reads each watch whose routine is on when it is
 * due, keeps what its part said, and starts a run once the part changes or
 * the condition comes to hold, confirmed by a second read a minute later. A
 * watch that cannot read its page waits it out; one that must not go on is
 * stopped, which pauses its routine, the conversation records and the bot is
 * told at its next turn.
 */
export class PageWatches extends Context.Service<
  PageWatches,
  {
    /** Reads `trigger`'s page once, now, for the bot setting it. */
    readonly probe: (trigger: PageTrigger) => Effect.Effect<Probe>;
    /**
     * Starts the routine's watch from what `probe` found, when it is still
     * set for `trigger` and has not read its page since: its next read is
     * then an interval away.
     */
    readonly begin: (
      routineId: RoutineId,
      trigger: PageTrigger,
      found: Extract<Probe, { readonly _tag: "found" }>,
    ) => Effect.Effect<void>;
  }
>()("@j3-bots/server/routines/PageWatches") {}

/**
 * What a watch is kept for: what it reads, how and how often, and what it
 * waits for, not the words it is shown in. A watch starts afresh when its
 * routine's trigger gets another key.
 */
export const pageTriggerKey = (trigger: PageTrigger): string =>
  JSON.stringify([
    trigger.url,
    trigger.target.labels,
    trigger.target.lines,
    trigger.condition,
    trigger.ignore,
    trigger.everyMinutes,
    trigger.via,
  ]);

/** A change seen once, which the next read confirms: the part as that read compared it. */
const Candidate = Schema.Struct({ part: Schema.String, holds: Schema.Boolean });
const CandidateJson = json(Candidate);

const WatchRow = Schema.Struct({
  routine_id: RoutineId,
  bot_id: BotId,
  name: Schema.String,
  trigger_json: json(RoutineTrigger),
  steps_json: Schema.NullOr(json(Schema.Array(RoutineStep))),
  trigger_key: Schema.String,
  state: Schema.Literals(["watching", "waiting", "stopped"]),
  wait_reason: Schema.NullOr(Schema.Literals(["unreachable", "slowed"])),
  checked_at: Schema.NullOr(Time),
  seen: Schema.NullOr(Schema.String),
  part: Schema.NullOr(Schema.String),
  holds: Schema.NullOr(Schema.Number),
  misses: Schema.Number,
  failures: Schema.Number,
  next_at: Time,
  confirm_json: Schema.NullOr(Schema.String),
  pending_json: Schema.NullOr(Schema.String),
  updated_at: Schema.String,
});
type WatchRow = typeof WatchRow.Type;

/** A watch as one check holds it: its row, and its trigger. */
interface Watch {
  readonly row: WatchRow;
  readonly trigger: PageTrigger;
}

const watchOf = (row: WatchRow): Option.Option<Watch> =>
  row.trigger_json._tag === "page"
    ? Option.some({ row, trigger: row.trigger_json })
    : Option.none();

/** Where the watch stood before this read, as `fires` compares it; none before its first read. */
const baselineOf = (row: WatchRow): PartState | undefined =>
  row.part === null || row.holds === null ? undefined : { part: row.part, holds: row.holds === 1 };

/**
 * What a read of the part means for its watch (decision 0127):
 *
 * - `baseline`: where the watch stands now, nothing to run;
 * - `candidate`: the change the condition calls for, seen once, which the
 *   next read, a minute later, is to confirm;
 * - `confirmed`: that read confirms the candidate, and the routine runs.
 *
 * A candidate the next read does not confirm is dropped, unless that read
 * is a candidate of its own. The first read only sets where the watch
 * starts from.
 */
export const decide = (
  condition: PageCondition,
  baseline: PartState | undefined,
  candidate: PartState | undefined,
  now: PartState,
): "baseline" | "candidate" | "confirmed" => {
  if (baseline !== undefined && candidate !== undefined && confirms(condition, candidate, now)) {
    return "confirmed";
  }
  return fires(condition, baseline, now) ? "candidate" : "baseline";
};

const clippedSeen = (text: string) => text.slice(0, MAX_PART_LENGTH);

const encodeCandidate = Schema.encodeEffect(CandidateJson);
const decodeCandidate = Schema.decodeUnknownOption(CandidateJson);
const encodeRun = Schema.encodeEffect(PageRunDataJson);
const decodeRun = Schema.decodeUnknownOption(PageRunDataJson);
const encodeNote = Schema.encodeEffect(json(CatchUpNote));

/** The site a page is on, as reads of it keep apart: its host. */
const siteOf = (url: string): string => new URL(url).hostname.toLowerCase();

export const layer = Layer.effect(
  PageWatches,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const transaction = transactional(sql);
    const reader = yield* PageReader;
    const runs = yield* RoutineRuns;
    const changes = yield* ChangeLog;
    const entries = yield* Entries;
    const ids = yield* Ids;
    const signals = yield* Signals;
    const nudges = yield* Queue.sliding<void>(1);
    const nudge = Queue.offer(nudges, undefined).pipe(Effect.asVoid);
    /** When each site may be read next, so two reads of it keep `SAME_SITE_GAP` apart. */
    const siteFree = new Map<string, number>();

    const SELECT = sql.literal(`
      SELECT w.routine_id, r.bot_id, r.name, r.trigger_json, r.steps_json, w.trigger_key,
        w.state, w.wait_reason, w.checked_at, w.seen, w.part, w.holds, w.misses, w.failures,
        w.next_at, w.confirm_json, w.pending_json, w.updated_at
      FROM routine_page_watches w JOIN routines r ON r.id = w.routine_id
    `);

    const dueRows = SqlSchema.findAll({
      Request: Schema.String,
      Result: WatchRow,
      execute: (until) => sql`
        ${SELECT}
        WHERE r.enabled = 1 AND w.state <> 'stopped' AND w.next_at <= ${until}
        ORDER BY w.next_at
      `,
    });
    const watchRow = SqlSchema.findOneOption({
      Request: RoutineId,
      Result: WatchRow,
      execute: (routineId) => sql`${SELECT} WHERE w.routine_id = ${routineId}`,
    });

    /**
     * The watch's row as this check read it, still: a change of its routine
     * since (a new trigger, a pause, a resume) makes what the check found
     * stale, and nothing of it is kept.
     */
    const stillAsRead = (watch: Watch) =>
      Effect.map(watchRow(watch.row.routine_id), (row) =>
        Option.filter(
          row,
          (current) =>
            current.updated_at === watch.row.updated_at &&
            current.trigger_key === watch.row.trigger_key,
        ),
      ).pipe(Effect.orDie);

    /** When the watch reads next after a read that went as planned: an interval away, give or take a tenth. */
    const nextAfter = (now: DateTime.Utc, trigger: PageTrigger) =>
      Effect.map(Random.next, (draw) =>
        DateTime.addDuration(
          now,
          Duration.millis(
            Duration.toMillis(Duration.minutes(trigger.everyMinutes)) *
              (1 - JITTER + 2 * JITTER * draw),
          ),
        ),
      );

    /** Records a change of where a watch stands, so clients show it. */
    const recorded = (watch: Watch) =>
      changes.record({ _tag: "routines", botId: watch.row.bot_id }, watch.row.routine_id);

    /**
     * Stops a watch that still stands as the check read it, for `reason`: it
     * pauses its routine, which shows why; its conversation records it; and
     * the bot is told at its next turn. A change waiting to run is dropped.
     */
    const stop = Effect.fn("PageWatches.stop")(function* (watch: Watch, reason: PageStopReason) {
      yield* transaction(
        Effect.gen(function* () {
          if (Option.isNone(yield* stillAsRead(watch))) return;
          const now = yield* DateTime.now;
          const at = timeText(now);
          const { routine_id: routineId, bot_id: botId } = watch.row;
          yield* sql`
            UPDATE routine_page_watches
            SET state = 'stopped', wait_reason = NULL, stop_reason = ${reason}, state_since = ${at},
              confirm_json = NULL, pending_json = NULL, updated_at = ${at}
            WHERE routine_id = ${routineId}
          `;
          yield* sql`
            UPDATE routines SET enabled = 0, next_run_at = NULL, updated_at = ${at}
            WHERE id = ${routineId}
          `;
          yield* recorded(watch);
          const entry = yield* entries.append({
            target: { _tag: "conversation", botId },
            entry: {
              _tag: "watch-routine-change",
              author: { _tag: "system" },
              routineId,
              name: watch.row.name,
              change: "stopped",
              ...(watch.row.steps_json === null ? {} : { steps: watch.row.steps_json }),
              trigger: watch.trigger,
              stopped: reason,
            },
          });
          const note = {
            _tag: "watch-stopped",
            routine: watch.row.name,
            routineId,
            at: now,
            reason,
          } as const;
          yield* sql`
            INSERT INTO catch_up_notes (id, bot_id, text, created_at, note_json, source_position)
            VALUES (
              ${yield* ids.make("note")}, ${botId}, ${watch.row.name}, ${at},
              ${yield* encodeNote(note)},
              (SELECT position FROM entries WHERE id = ${entry.id})
            )
          `;
        }),
      ).pipe(Effect.orDie);
    });

    /**
     * A page that cannot be read now: tried again after what the site asked,
     * at least an interval and at most a day, else after twice the last
     * wait, at most six hours. The routine shows since when.
     */
    const wait = Effect.fn("PageWatches.wait")(function* (
      watch: Watch,
      judged: Extract<Judged, { readonly _tag: "wait" }>,
    ) {
      yield* transaction(
        Effect.gen(function* () {
          if (Option.isNone(yield* stillAsRead(watch))) return;
          const now = yield* DateTime.now;
          const at = timeText(now);
          const failures = watch.row.failures + 1;
          const every = Duration.toMillis(Duration.minutes(watch.trigger.everyMinutes));
          const after =
            judged.retryAfterMs === null
              ? Math.min(every * 2 ** failures, Duration.toMillis(UNREACHABLE_MAX))
              : Math.min(Math.max(judged.retryAfterMs, every), Duration.toMillis(RETRY_AFTER_MAX));
          const since = watch.row.state === "waiting" ? sql`state_since` : sql`${at}`;
          yield* sql`
            UPDATE routine_page_watches
            SET state = 'waiting', wait_reason = ${judged.reason}, state_since = ${since},
              failures = ${failures}, confirm_json = NULL,
              next_at = ${timeText(DateTime.addDuration(now, Duration.millis(after)))},
              updated_at = ${at}
            WHERE routine_id = ${watch.row.routine_id}
          `;
          if (watch.row.state !== "waiting" || watch.row.wait_reason !== judged.reason) {
            yield* recorded(watch);
          }
        }),
      ).pipe(Effect.orDie);
    });

    /** A page that answered without the part: the watch stops once it misses it `MISSES_TO_STOP` times in a row. */
    const missed = Effect.fn("PageWatches.missed")(function* (watch: Watch) {
      const misses = watch.row.misses + 1;
      if (misses >= MISSES_TO_STOP) return yield* stop(watch, "target-gone");
      yield* transaction(
        Effect.gen(function* () {
          if (Option.isNone(yield* stillAsRead(watch))) return;
          const now = yield* DateTime.now;
          yield* sql`
            UPDATE routine_page_watches
            SET misses = ${misses}, failures = 0, confirm_json = NULL,
              next_at = ${timeText(yield* nextAfter(now, watch.trigger))},
              updated_at = ${timeText(now)}
            WHERE routine_id = ${watch.row.routine_id}
          `;
        }),
      ).pipe(Effect.orDie);
    });

    /**
     * The part, read: where the watch stands now, a candidate the next read
     * confirms, or a change confirmed, which waits for a run with the part
     * as it was and as it is, merged with one that waits already.
     */
    const seen = Effect.fn("PageWatches.seen")(function* (
      watch: Watch,
      judged: Extract<Judged, { readonly _tag: "seen" }>,
    ) {
      yield* transaction(
        Effect.gen(function* () {
          if (Option.isNone(yield* stillAsRead(watch))) return;
          const now = yield* DateTime.now;
          const at = timeText(now);
          const { row, trigger } = watch;
          const text = clippedSeen(judged.text);
          const candidate = Option.getOrUndefined(
            Option.flatMap(Option.fromNullishOr(row.confirm_json), decodeCandidate),
          );
          const decision = decide(trigger.condition, baselineOf(row), candidate, judged.state);
          const before =
            row.seen === null || row.checked_at === null
              ? undefined
              : { text: row.seen, at: row.checked_at };
          const waiting = Option.getOrUndefined(
            Option.flatMap(Option.fromNullishOr(row.pending_json), decodeRun),
          );
          const pending =
            decision === "confirmed" && before !== undefined
              ? yield* encodeRun({
                  condition: trigger.condition,
                  // A change that waits already keeps what the part was before it.
                  before: waiting?.before ?? before,
                  after: { text, at: now },
                })
              : row.pending_json;
          const confirm =
            decision === "candidate"
              ? yield* encodeCandidate({ part: judged.state.part, holds: judged.state.holds })
              : null;
          const nextAt =
            decision === "candidate"
              ? DateTime.addDuration(now, CONFIRM_AFTER)
              : yield* nextAfter(now, trigger);
          const stateSince = row.state === "watching" ? sql`state_since` : sql`${at}`;
          // A candidate leaves where the watch stood, which the next read compares with.
          const baseline =
            decision === "candidate"
              ? sql``
              : sql`checked_at = ${at}, seen = ${text}, part = ${judged.state.part},
                  holds = ${judged.state.holds ? 1 : 0},`;
          yield* sql`
            UPDATE routine_page_watches
            SET state = 'watching', wait_reason = NULL, state_since = ${stateSince},
              misses = 0, failures = 0, confirm_json = ${confirm}, pending_json = ${pending},
              next_at = ${timeText(nextAt)}, ${baseline} updated_at = ${at}
            WHERE routine_id = ${row.routine_id}
          `;
          yield* recorded(watch);
        }),
      ).pipe(Effect.orDie);
    });

    /** Waits until the site may be read, and holds it for `SAME_SITE_GAP` after. */
    const siteTurn = Effect.fn("PageWatches.siteTurn")(function* (url: string) {
      const site = siteOf(url);
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const free = Math.max(now, siteFree.get(site) ?? 0);
      siteFree.set(site, free + Duration.toMillis(SAME_SITE_GAP));
      if (free > now) yield* Effect.sleep(Duration.millis(free - now));
    });

    /** One check of a watch that is due. */
    const check = Effect.fn("PageWatches.check")(function* (watch: Watch) {
      yield* siteTurn(watch.trigger.url);
      const judged = judge(yield* reader.read(watch.trigger.url, watch.trigger.via), watch.trigger);
      switch (judged._tag) {
        case "seen":
          return yield* seen(watch, judged);
        case "missing":
          return yield* missed(watch);
        case "stop":
          return yield* stop(watch, judged.reason);
        case "wait":
          return yield* wait(watch, judged);
        case "refused":
          // A redirect now leads where the server does not read: as a page
          // that cannot be reached, which it tries again.
          return yield* wait(watch, { _tag: "wait", reason: "unreachable", retryAfterMs: null });
      }
    });

    /**
     * Checks every watch that is due: reads four at a time, and browser
     * checks one at a time, with those due within `BROWSER_ROUND` of now, so
     * the browser starts once for them.
     */
    const checkDue = Effect.gen(function* () {
      const now = yield* DateTime.now;
      const due = (yield* dueRows(timeText(DateTime.addDuration(now, BROWSER_ROUND))).pipe(
        Effect.orDie,
      )).flatMap((row) => Option.toArray(watchOf(row)));
      const dueNow = (watch: Watch) => !DateTime.isGreaterThan(watch.row.next_at, now);
      const reads = due.filter((watch) => watch.trigger.via === "read" && dueNow(watch));
      const browser = due.filter((watch) => watch.trigger.via === "browser");
      const browserRound = browser.some(dueNow) ? browser : [];
      yield* Effect.all(
        [
          Effect.forEach(reads, check, { concurrency: READS_AT_ONCE, discard: true }),
          Effect.forEach(browserRound, check, { concurrency: 1, discard: true }),
        ],
        { concurrency: 2, discard: true },
      );
    });

    /**
     * Starts a run of each routine with a confirmed change waiting whose
     * previous run has ended. When a routine is past its runs per minute,
     * when it may run again.
     */
    const drain = Effect.gen(function* () {
      const waiting = yield* sql<{ readonly routine_id: string; readonly bot_id: string }>`
        SELECT w.routine_id, r.bot_id FROM routine_page_watches w
        JOIN routines r ON r.id = w.routine_id
        WHERE r.enabled = 1 AND w.pending_json IS NOT NULL
      `;
      let retry: DateTime.Utc | null = null;
      for (const one of waiting) {
        const routineId = RoutineId.make(one.routine_id);
        const limited = yield* transaction(
          Effect.gen(function* () {
            const [row] = yield* sql<{ readonly pending_json: string | null }>`
              SELECT pending_json FROM routine_page_watches WHERE routine_id = ${routineId}
            `;
            if (row?.pending_json == null) return Option.none<DateTime.Utc>();
            const started = yield* runs.triggered(
              { id: routineId, botId: BotId.make(one.bot_id) },
              row.pending_json,
            );
            switch (started._tag) {
              case "busy":
                return Option.none<DateTime.Utc>();
              case "limited":
                return Option.some(started.until);
              case "started":
                yield* sql`
                  UPDATE routine_page_watches SET pending_json = NULL
                  WHERE routine_id = ${routineId}
                `;
                yield* sql.afterCommit(signals.routines.fire);
                return Option.none<DateTime.Utc>();
            }
          }),
        );
        if (
          Option.isSome(limited) &&
          (retry === null || DateTime.isLessThan(limited.value, retry))
        ) {
          retry = limited.value;
        }
      }
      return retry;
    }).pipe(Effect.orDie);

    /** When the next watch is due, for the loop to wake then. */
    const nextDue = Effect.gen(function* () {
      const [row] = yield* sql<{ readonly next_at: string | null }>`
        SELECT MIN(w.next_at) AS next_at FROM routine_page_watches w
        JOIN routines r ON r.id = w.routine_id
        WHERE r.enabled = 1 AND w.state <> 'stopped'
      `;
      return row?.next_at == null ? null : DateTime.makeUnsafe(row.next_at);
    }).pipe(Effect.orDie);

    // The bot's own read when it sets a watch is not held to `SAME_SITE_GAP`:
    // it is one read, in its turn.
    const probe = Effect.fn("PageWatches.probe")(function* (trigger: PageTrigger) {
      const judged = judge(yield* reader.read(trigger.url, trigger.via), trigger);
      if (judged._tag !== "seen") return judged;
      return {
        _tag: "found",
        text: clippedSeen(judged.text),
        state: judged.state,
        at: yield* DateTime.now,
      } satisfies Probe;
    });

    const begin = Effect.fn("PageWatches.begin")(function* (
      routineId: RoutineId,
      trigger: PageTrigger,
      found: Extract<Probe, { readonly _tag: "found" }>,
    ) {
      const at = timeText(found.at);
      const next = yield* nextAfter(found.at, trigger);
      const [owner] = yield* sql<{ readonly bot_id: string }>`
        UPDATE routine_page_watches
        SET checked_at = ${at}, seen = ${found.text}, part = ${found.state.part},
          holds = ${found.state.holds ? 1 : 0}, next_at = ${timeText(next)}, updated_at = ${at}
        WHERE routine_id = ${routineId} AND trigger_key = ${pageTriggerKey(trigger)}
          AND state = 'watching' AND checked_at IS NULL
        RETURNING (SELECT bot_id FROM routines WHERE id = ${routineId}) AS bot_id
      `.pipe(Effect.orDie);
      if (owner !== undefined) {
        yield* changes.record({ _tag: "routines", botId: BotId.make(owner.bot_id) }, routineId);
      }
    });

    const changed = yield* changes.subscribe;
    yield* Stream.fromSubscription(changed).pipe(
      Stream.filter((scope) => scope._tag === "routines"),
      Stream.runForEach(() => nudge),
      Effect.forkScoped,
    );

    // A look after every change of routines (a watch set, a run ended),
    // when the next watch is due or a routine may run again, and every
    // `LOOK_EVERY`.
    yield* Effect.gen(function* () {
      yield* Queue.poll(nudges);
      yield* checkDue;
      const retry = yield* drain;
      const due = yield* nextDue;
      const now = yield* DateTime.now;
      const until = [retry, due]
        .filter((at): at is DateTime.Utc => at !== null)
        .reduce(
          (soonest, at) =>
            Duration.min(
              soonest,
              Duration.millis(
                Math.max(0, DateTime.toEpochMillis(at) - DateTime.toEpochMillis(now)),
              ),
            ),
          LOOK_EVERY,
        );
      yield* Queue.take(nudges).pipe(Effect.timeout(until), Effect.ignore);
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logError(
          "Page watches could not be looked at; they are looked at again",
          cause,
        ).pipe(Effect.andThen(Effect.sleep(AFTER_FAILURE))),
      ),
      Effect.forever,
      Effect.forkScoped,
    );

    return PageWatches.of({ probe, begin });
  }),
);
