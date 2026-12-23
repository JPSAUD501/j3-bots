// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  type EntryId,
  isScreenAct,
  type ScreenClientFrame,
  type ScreenCommand,
  type ScreenCommandId,
  type ScreenRunEntry,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { Entries } from "../entries/Entries.ts";
import { Ids } from "../Ids.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { json, Time, timeText } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import { CatchUpNote } from "../turns/model.ts";

const Note = json(CatchUpNote);
const encodeNote = Schema.encodeEffect(Note);
const decodeNote = Schema.decodeUnknownEffect(Note);

/** How many times on the screen wait at once to be told to the bot's main session. */
const NOTES_KEPT = 5;

/** How many requests of one time on the screen the main session is told of, the newest. */
const NOTE_REQUESTS = 6;
/** The longest account of one request, in characters. */
const NOTE_LENGTH = 1_000;
/** The longest any one thing in it may be. */
const STEP_LENGTH = 500;

/** The most things kept of one request, the oldest of which make way for newer ones. */
const MAX_STEPS = 200;

/**
 * One thing a bot did on the person's screen: what it was at, in its own
 * words (`did`), what it said to the person (`said`), and what it asked them,
 * with their answer, or null when none came (`asked`). `offered` comes first
 * where the request itself was an offer of the bot's, in its own words, which
 * the person pressed.
 */
const ScreenStep = Schema.Union([
  Schema.TaggedStruct("offered", {}),
  Schema.TaggedStruct("did", { text: Schema.String }),
  Schema.TaggedStruct("said", { text: Schema.String }),
  Schema.TaggedStruct("asked", { text: Schema.String, yes: Schema.NullOr(Schema.Boolean) }),
]);
type ScreenStep = typeof ScreenStep.Type;

/** What a request did, as `screen_requests.steps_json` keeps it. */
export const ScreenSteps = json(Schema.Array(ScreenStep));
const encodeSteps = Schema.encodeEffect(ScreenSteps);

type Outcomes = Extract<ScreenClientFrame, { readonly type: "looked" }>["outcomes"];

/** How a request on the screen ended. */
export const ScreenEnd = Schema.Literals(["done", "stopped", "failed"]);
export type ScreenEnd = typeof ScreenEnd.Type;

/** What is kept of one request on the screen while it runs. */
export interface ScreenRecord {
  /** What the person asked. */
  readonly asked: string;
  /** They said more of it aloud: `words` is all of it now. */
  readonly asks: (words: string) => Effect.Effect<void>;
  /** A command left for the app: what it says is part of the record. */
  readonly sent: (id: ScreenCommandId, command: ScreenCommand) => Effect.Effect<void>;
  /**
   * How the commands since the last look ended: one not done, or that the app
   * never saw, takes its part back; an `ask` takes its answer.
   */
  readonly ended: (outcomes: Outcomes) => Effect.Effect<void>;
  /** The person answered the question `id` names, before any look tells how it ended. */
  readonly answered: (id: ScreenCommandId, yes: boolean) => Effect.Effect<void>;
  /** What the bot did and said, as a model that takes over is told. */
  readonly told: () => ReadonlyArray<string>;
  /**
   * Ends it. What came after an act no look has shown the end of is not kept:
   * the app does commands in order, and may never have come to it.
   */
  readonly close: (end: ScreenEnd) => Effect.Effect<void>;
}

/** A step the bot sent since the last look. */
interface FreshStep {
  readonly id: ScreenCommandId;
  readonly step: ScreenStep;
  /** It waits for an act, a question or a wait before it to end. */
  readonly behind: boolean;
}

/** The records of one bot's time on a screen. */
export interface ScreenRecords {
  /** Opens the record of a request, in the person's words, or in the bot's when it `offered` it. */
  readonly open: (asked: string, offered: boolean) => Effect.Effect<ScreenRecord>;
}

const stepOf = (command: ScreenCommand): ScreenStep | null => {
  switch (command._tag) {
    case "doing":
      return { _tag: "did", text: command.text };
    case "say":
      return { _tag: "said", text: command.text };
    case "ask":
      return { _tag: "asked", text: command.text, yes: null };
    case "box":
    case "done":
      return command.text === null ? null : { _tag: "said", text: command.text };
    default:
      return null;
  }
};

/** Whether what follows `command` waits for something to happen on the screen first. */
export const holdsUp = (command: ScreenCommand): boolean =>
  (isScreenAct(command) && command._tag !== "move") ||
  command._tag === "ask" ||
  command._tag === "wait" ||
  command._tag === "wait-user";

/** Whether a request was an offer of the bot's that the person pressed. */
export const wasOffered = (steps: ReadonlyArray<ScreenStep>): boolean =>
  steps[0]?._tag === "offered";

/** What a step says, a line of it; none for what goes with the request itself. */
const inWords = (step: ScreenStep): ReadonlyArray<string> => {
  switch (step._tag) {
    case "offered":
      return [];
    case "did":
      return [step.text];
    case "said":
      return [`You said: ${step.text}`];
    case "asked":
      return [
        `You asked: ${step.text} ${
          step.yes === null ? "They did not answer." : step.yes ? "They said yes." : "They said no."
        }`,
      ];
  }
};

/** The newest of `lines` that fit in `length`, in order. */
const newestWithin = (lines: ReadonlyArray<string>, length: number): ReadonlyArray<string> => {
  let left = length;
  const from = lines.findLastIndex((line) => (left -= line.length + 1) < 0);
  return lines.slice(from + 1);
};

/** What a request did, a thing a line, the newest of it within `length`. */
export const accountOf = (steps: ReadonlyArray<ScreenStep>, length: number): string =>
  newestWithin(
    steps.flatMap(inWords).map((line) => line.slice(0, STEP_LENGTH)),
    length,
  ).join("\n");

/**
 * What stays of a bot's time on a person's screen (decision 0192). The
 * conversation tells it as it tells a call: one entry, from when the bot came
 * there until it left. What was asked, done and said is kept apart
 * (`screen_requests`), a row per request, for the bot to read
 * (`read_screen_runs`), and its main session, which did not see it, is told
 * of each request in short with its next message. Words only: never a
 * picture, a sound, a click or what the bot typed.
 */
export class ScreenRunStore extends Context.Service<
  ScreenRunStore,
  {
    /**
     * The records of the time on the screen that begins now and ends with the
     * scope. It has no entry until the first of them.
     */
    readonly session: (botId: BotId) => Effect.Effect<ScreenRecords, never, Scope.Scope>;
  }
>()("@j3-bots/server/screen/ScreenRecords/ScreenRunStore") {}

export const layer = Layer.effect(
  ScreenRunStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const entries = yield* Entries;
    const ids = yield* Ids;
    const changes = yield* ChangeLog;
    const transaction = transactional(sql);

    /** Ends a time on the screen, whose entry may have gone with its bot. */
    const leave = Effect.fnUntraced(function* (id: EntryId, at: DateTime.Utc) {
      const found = yield* entries.find(id);
      if (Option.isNone(found) || found.value.entry._tag !== "screen-run") return;
      yield* entries.update({ ...found.value.entry, status: { _tag: "ended", at } });
    });

    // Nothing runs on a screen as the server starts: what was left open ended
    // with it, when it last came to something.
    yield* sql`UPDATE screen_requests SET ended = 'stopped' WHERE ended IS NULL`.pipe(Effect.orDie);
    const left = yield* sql<{ readonly id: EntryId; readonly at: string }>`
      SELECT entries.id, MAX(screen_requests.updated_at) AS at
      FROM entries JOIN screen_requests ON screen_requests.entry_id = entries.id
      WHERE entries.kind = 'screen-run'
        AND json_extract(entries.body_json, '$.status._tag') = 'live'
      GROUP BY entries.id
    `.pipe(Effect.orDie);
    for (const { id, at } of left) {
      yield* leave(id, yield* Schema.decodeEffect(Time)(at).pipe(Effect.orDie));
    }

    /** Tells the bot's main session of a request that ended, in the caller's transaction. */
    const note = Effect.fn("ScreenRunStore.note")(function* (
      botId: BotId,
      run: ScreenRunEntry,
      request: Extract<CatchUpNote, { readonly _tag: "screen-run" }>["requests"][number],
    ) {
      const waits = sql`
        bot_id = ${botId} AND consumed_dispatch_id IS NULL
        AND json_extract(note_json, '$._tag') = 'screen-run'
      `;
      const [waiting] = yield* sql<{ readonly id: string; readonly note_json: string }>`
        SELECT id, note_json FROM catch_up_notes
        WHERE ${waits} AND json_extract(note_json, '$.entryId') = ${run.id}
        ORDER BY rowid DESC LIMIT 1
      `;
      const before = waiting === undefined ? null : yield* decodeNote(waiting.note_json);
      const told = before?._tag === "screen-run" ? before : { requests: [], left: 0 };
      const requests = [...told.requests, request];
      const encoded = yield* encodeNote({
        _tag: "screen-run",
        entryId: run.id,
        startedAt: run.startedAt,
        requests: requests.slice(-NOTE_REQUESTS),
        left: told.left + Math.max(0, requests.length - NOTE_REQUESTS),
      });
      if (waiting !== undefined) {
        yield* sql`UPDATE catch_up_notes SET note_json = ${encoded} WHERE id = ${waiting.id}`;
        return;
      }
      yield* sql`
        INSERT INTO catch_up_notes (id, bot_id, text, created_at, note_json)
        VALUES (${yield* ids.make("note")}, ${botId}, ${"The bot was on the operator's screen."},
          ${timeText(yield* DateTime.now)}, ${encoded})
      `;
      yield* sql`
        DELETE FROM catch_up_notes
        WHERE ${waits} AND id NOT IN (
          SELECT id FROM catch_up_notes WHERE ${waits} ORDER BY rowid DESC LIMIT ${NOTES_KEPT}
        )
      `;
    });

    const session = Effect.fn("ScreenRunStore.session")(function* (botId: BotId) {
      const startedAt = yield* DateTime.now;
      let run: ScreenRunEntry | null = null;
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          if (run !== null) yield* leave(run.id, yield* DateTime.now);
        }).pipe(transaction, Effect.orDie),
      );

      /** The entry of this time on the screen, which begins with its first request. */
      const entered = Effect.gen(function* () {
        if (run !== null) return run;
        const added = yield* entries.append({
          target: { _tag: "conversation", botId },
          entry: {
            _tag: "screen-run",
            author: { _tag: "bot", botId },
            startedAt,
            status: { _tag: "live" },
          },
        });
        if (added._tag !== "screen-run") return yield* Effect.die("An entry is of the kind added");
        run = added;
        return added;
      });

      const open = Effect.fn("ScreenRunStore.open")(function* (words: string, offered: boolean) {
        let asked = words;
        /** The steps a look has settled. */
        let settled: ReadonlyArray<ScreenStep> = [];
        let fresh: ReadonlyArray<FreshStep> = [];
        let behind = false;
        const first: ReadonlyArray<ScreenStep> = offered ? [{ _tag: "offered" }] : [];
        const steps = () => [
          ...first,
          ...[...settled, ...fresh.map(({ step }) => step)].slice(-MAX_STEPS),
        ];

        const began = yield* DateTime.now;
        const { entry, seq } = yield* Effect.gen(function* () {
          const entry = yield* entered;
          const at = timeText(began);
          const [row] = yield* sql<{ readonly seq: number }>`
            INSERT INTO screen_requests (entry_id, asked, steps_json, started_at, updated_at)
            VALUES (${entry.id}, ${asked}, ${yield* encodeSteps(first)}, ${at}, ${at})
            RETURNING seq
          `;
          if (row === undefined) return yield* Effect.die("A row was added");
          // Its bot is at a request from here to its end (`Bot.onScreen`).
          yield* changes.touch({ _tag: "bot", botId });
          return { entry, seq: row.seq };
        }).pipe(transaction, Effect.orDie, Effect.uninterruptible);

        /** Writes the request as it stands. */
        const write = Effect.fnUntraced(
          function* (ended: ScreenEnd | null) {
            yield* sql`
              UPDATE screen_requests
              SET asked = ${asked}, steps_json = ${yield* encodeSteps(steps())}, ended = ${ended},
                updated_at = ${timeText(yield* DateTime.now)}
              WHERE seq = ${seq}
            `;
          },
          Effect.orDie,
          Effect.uninterruptible,
        );
        const working = write(null);

        return {
          get asked() {
            return asked;
          },
          asks: (more) => {
            if (more === asked) return Effect.void;
            asked = more;
            return working;
          },
          sent: (id, command) => {
            const step = stepOf(command);
            if (step !== null) fresh = [...fresh, { id, step, behind }];
            behind ||= holdsUp(command);
            return step === null ? Effect.void : working;
          },
          ended: Effect.fnUntraced(function* (outcomes) {
            const by = new Map(outcomes.map(({ id, outcome }) => [id, outcome]));
            const kept = fresh.flatMap(({ id, step }) => {
              const outcome = by.get(id);
              if (outcome === undefined || outcome._tag === "not-done") return [];
              return outcome._tag === "answered" && step._tag === "asked"
                ? [{ ...step, yes: outcome.yes }]
                : [step];
            });
            const changed =
              kept.length !== fresh.length || kept.some((step, at) => step !== fresh[at]?.step);
            settled = [...settled, ...kept].slice(-MAX_STEPS);
            fresh = [];
            behind = false;
            if (changed) yield* working;
          }),
          answered: (id, yes) => {
            const at = fresh.findIndex((one) => one.id === id && one.step._tag === "asked");
            if (at === -1) return Effect.void;
            // The app came to it, and so to all before it.
            fresh = fresh.map((one, index) => {
              if (index > at) return one;
              const step =
                index === at && one.step._tag === "asked" ? { ...one.step, yes } : one.step;
              return { ...one, step, behind: false };
            });
            return working;
          },
          told: () => steps().flatMap(inWords),
          close: Effect.fn("ScreenRunStore.close")(
            function* (end) {
              fresh = fresh.filter((step) => !step.behind);
              yield* write(end);
              // Deleted with its bot meanwhile: there is no one left to tell.
              if (Option.isNone(yield* entries.find(entry.id))) return;
              yield* changes.touch({ _tag: "bot", botId });
              yield* note(botId, entry, {
                at: began,
                asked,
                offered,
                text: accountOf(steps(), NOTE_LENGTH),
                ended: end,
              });
            },
            transaction,
            Effect.orDie,
            Effect.uninterruptible,
          ),
        } satisfies ScreenRecord;
      });

      return { open } satisfies ScreenRecords;
    });

    return ScreenRunStore.of({ session });
  }),
);
