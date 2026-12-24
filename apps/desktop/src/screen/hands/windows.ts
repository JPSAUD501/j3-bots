// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A helper that lives across many acts, written to on its stdin and read line by line, which only Node's own spawn gives as streams.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import type { ScreenKey, ScreenModifier, ScreenNamedKey } from "@j3-bots/contracts";
import { POWERSHELL, system32, withoutModulePath } from "@j3-bots/processes";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { pressesToErase } from "./fingers.ts";
import {
  type HandsAct,
  HandsLate,
  HandsRefused,
  type OpenHands,
  type PersonInput,
  type Reads,
  type SystemPoint,
  type Thing,
} from "./hands.ts";
import { HANDS_LOADER, HANDS_PROGRAM, HANDS_PROGRAM_END } from "./windowsProgram.ts";

// The hands on Windows (decision 0193): SendInput, for what they do, and Raw
// Input, for what the person does meanwhile. Node calls neither without a
// native module, and the app ships none for this: a program in Windows
// PowerShell does, as the one that reads windows does (lookingAt/windows.ts).
// It takes seconds to compile, so one is made ready ahead of each run, waiting
// with nothing of the person's in reach. It then stays while the run lasts, and
// does an act by itself from start to end, so an app that is busy never leaves a
// button pressed halfway. `windowsProgram.ts` holds it, and the lines the two speak.

/**
 * How long the program has to compile itself and say it is ready: a moment on
 * an idle computer, and over half a minute on one just installed, which is
 * still compiling .NET and scanning itself.
 */
const OPENS_WITHIN = Duration.minutes(1);

/** How long the program has to say an act it was told to stop has ended. */
const STOPS_WITHIN = Duration.seconds(1);

/** How long the program has to let go of everything and end by itself. */
const CLOSES_WITHIN = Duration.seconds(3);

/** How long a read has: the program ends it well before. */
const READS_WITHIN = Duration.seconds(3);

/** How long a press waits to be told what is there: any longer, and it is the bot's to do. */
const NAMES_WITHIN = Duration.millis(400);

/** The virtual key of each key with a name (`VK_*`). */
const NAMED_KEYS: Readonly<Record<ScreenNamedKey, number>> = {
  enter: 0x0d,
  tab: 0x09,
  escape: 0x1b,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  insert: 0x2d,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  up: 0x26,
  down: 0x28,
  left: 0x25,
  right: 0x27,
  f1: 0x70,
  f2: 0x71,
  f3: 0x72,
  f4: 0x73,
  f5: 0x74,
  f6: 0x75,
  f7: 0x76,
  f8: 0x77,
  f9: 0x78,
  f10: 0x79,
  f11: 0x7a,
  f12: 0x7b,
};

const MODIFIERS: Readonly<Record<ScreenModifier, number>> = {
  ctrl: 0x11,
  alt: 0x12,
  shift: 0x10,
  meta: 0x5b,
};

const isNamed = (key: ScreenKey): key is ScreenNamedKey => Object.hasOwn(NAMED_KEYS, key);

const pointWords = ({ x, y }: SystemPoint) => `${Math.round(x)} ${Math.round(y)}`;

const heldWord = (held: ReadonlyArray<ScreenModifier>) =>
  held.length === 0 ? "-" : [...new Set(held)].map((modifier) => MODIFIERS[modifier]).join(",");

/** An act as the program reads it. */
const actWords = (act: HandsAct): string => {
  switch (act._tag) {
    case "move":
      return `move ${pointWords(act.to)}`;
    case "click":
      return `click ${pointWords(act.at)} ${act.button} ${act.times} ${heldWord(act.held)}`;
    case "drag":
      return `drag ${pointWords(act.from)} ${pointWords(act.to)} ${Math.round(act.ms)}`;
    case "scroll":
      return `scroll ${pointWords(act.at)} ${act.direction} ${act.steps}`;
    case "key":
      return isNamed(act.key)
        ? `press ${heldWord(act.held)} ${NAMED_KEYS[act.key]}`
        : `sign ${heldWord(act.held)} ${act.key}`;
    case "type":
      return `type ${Buffer.from(act.text, "utf16le").toString("base64")}`;
    case "erase":
      return `erase ${pressesToErase(act.text)} ${act.text.length}`;
  }
};

/** One line of the program's, by its words. */
const Said = Schema.Union([
  Schema.Tuple([Schema.Literal("ready")]),
  Schema.Tuple([
    Schema.Literals(["played", "done", "yes", "no", "stopped"]),
    Schema.NumberFromString,
  ]),
  Schema.Tuple([
    Schema.Literal("refused"),
    Schema.NumberFromString,
    Schema.Literals(["password", "protected", "person", "failed"]),
  ]),
  Schema.Tuple([Schema.Literal("told"), Schema.NumberFromString, Schema.String]),
  Schema.Tuple([
    Schema.Literal("person"),
    Schema.Literals(["moved", "used", "stirred", "escaped"]),
  ]),
]);
const decodeSaid = Schema.decodeUnknownOption(Said);

/** A thing that can be pressed, as a line of what was read. */
const decodeThing = Schema.decodeUnknownOption(
  Schema.Tuple([
    Schema.Literals(["leads", "acts"]),
    Schema.NumberFromString,
    Schema.NumberFromString,
    Schema.NumberFromString,
    Schema.NumberFromString,
    Schema.String,
  ]),
);
const thingOf = (line: string): ReadonlyArray<Thing> =>
  Option.match(decodeThing(line.split("\t")), {
    onNone: () => [],
    onSome: ([presses, x, y, width, height, name]) => [
      { name, leads: presses === "leads", area: { x, y, width, height } },
    ],
  });

const failed = new HandsRefused({ reason: "failed" });

/** How the program is started, which reads itself from its stdin first. */
interface Helper {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
  readonly program: string;
}

/** What the program says besides how its asks ended. */
interface Listener {
  readonly person: (input: PersonInput) => void;
  /** It ended by itself. */
  readonly gone: () => void;
}

/** What the program is at, until it says how that ended. */
interface Running {
  readonly id: number;
  readonly played: () => void;
  readonly end: (answer: Effect.Effect<boolean, HandsRefused>) => void;
}

/** Starts the program, which compiles itself and then waits to be opened. */
const startProgram = (helper: Helper) => {
  const ready = Deferred.makeUnsafe<void, HandsRefused>();
  const ended = Deferred.makeUnsafe<void>();
  const listening: { by: Listener | null } = { by: null };
  const asked: { running: Running | null } = { running: null };
  /** Who waits for what is told, by what they asked. */
  const readers = new Map<number, (lines: ReadonlyArray<string>) => void>();
  const answered = (id: number, answer: Effect.Effect<boolean, HandsRefused>) => {
    const { running } = asked;
    if (running?.id !== id) return;
    asked.running = null;
    running.end(answer);
  };
  const child = NodeChildProcess.spawn(helper.command, [...helper.args], {
    ...(helper.env === undefined ? {} : { env: helper.env }),
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  const gone = () => {
    Deferred.doneUnsafe(ended, Effect.void);
    Deferred.doneUnsafe(ready, Effect.fail(failed));
    if (asked.running !== null) answered(asked.running.id, Effect.fail(failed));
    listening.by?.gone();
  };
  child.on("error", gone);
  child.on("exit", gone);
  // A write to a program that just ended: its exit says the rest.
  child.stdin.on("error", () => {});
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
    const said = Option.getOrNull(decodeSaid(line.split(" ")));
    if (said === null) return;
    switch (said[0]) {
      case "ready":
        return Deferred.doneUnsafe(ready, Effect.void);
      case "person":
        return listening.by?.person(said[1]);
      case "refused":
        return answered(said[1], Effect.fail(new HandsRefused({ reason: said[2] })));
      case "played":
        if (asked.running?.id === said[1]) asked.running.played();
        return;
      case "yes":
        return answered(said[1], Effect.succeed(true));
      case "no":
      case "done":
      case "stopped":
        return answered(said[1], Effect.succeed(false));
      case "told": {
        const text = said[2] === "-" ? "" : Buffer.from(said[2], "base64").toString("utf16le");
        return readers.get(said[1])?.(text.split("\n"));
      }
    }
  });
  const end = () => child.stdin.end();
  child.stdin.write(`${helper.program}\n${HANDS_PROGRAM_END}\n`);
  return {
    ready: Deferred.await(ready),
    ended: Deferred.await(ended),
    isGone: () => Deferred.isDoneUnsafe(ended),
    say: (line: string) => child.stdin.write(`${line}\n`),
    listening,
    asked,
    readers,
    /** Has it end by itself, once it has let go of everything. */
    end,
    /** The same, and waits for it, no longer than it needs. */
    close: Effect.sync(end).pipe(
      Effect.andThen(Deferred.await(ended)),
      Effect.timeoutOption(CLOSES_WITHIN),
      Effect.andThen(Effect.sync(() => child.kill())),
    ),
  };
};

/** Hands that can be made ready before they are opened. */
export interface HandsAhead {
  readonly open: OpenHands;
  /** Has the program compile itself now, and again after each time it was open. */
  readonly prepare: Effect.Effect<void>;
  readonly unprepare: Effect.Effect<void>;
}

/** The hands that the program `helper` starts is. */
export const handsOf = (helper: Helper): HandsAhead => {
  /** One that waits to be opened: until then it neither hears the person nor does anything. */
  let ahead: ReturnType<typeof startProgram> | null = null;
  let readies = false;
  const ready = () => {
    if (readies && (ahead === null || ahead.isGone())) ahead = startProgram(helper);
  };
  const open: OpenHands = Effect.fn("desktop.windowsHands")(function* (person, lost) {
    /** From when the hands are given until they are closed: only then can they be lost. */
    let given = false;
    const program = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const taken = ahead === null || ahead.isGone() ? startProgram(helper) : ahead;
        ahead = null;
        taken.listening.by = {
          person,
          gone: () => {
            if (given) lost();
          },
        };
        taken.say("open");
        return taken;
      }),
      (taken) =>
        Effect.sync(() => {
          given = false;
        }).pipe(Effect.andThen(taken.close), Effect.andThen(Effect.sync(ready))),
    );
    const { asked } = program;

    yield* program.ready.pipe(
      Effect.timeoutOrElse({ duration: OPENS_WITHIN, orElse: () => Effect.fail(new HandsLate()) }),
    );

    // It may have ended since it said so.
    if (program.isGone()) return yield* failed;
    given = true;

    const oneAtATime = yield* Semaphore.make(1);
    let last = 0;
    /** Has the program do `words`, one ask at a time; its answer, where they are a question. */
    const ask = (words: string, played = () => {}) =>
      Effect.callback<boolean, HandsRefused>((resume) => {
        if (program.isGone()) return resume(Effect.fail(failed));
        last += 1;
        const id = last;
        asked.running = { id, played, end: resume };
        program.say(`do ${id} ${words}`);
        // Interrupted: over only once the program let go of everything.
        return Effect.callback<void>((stopped) => {
          if (asked.running?.id !== id) return stopped(Effect.void);
          asked.running = { id, played: () => {}, end: () => stopped(Effect.void) };
          program.say(`stop ${id}`);
        }).pipe(Effect.timeoutOption(STOPS_WITHIN), Effect.asVoid);
      }).pipe(oneAtATime.withPermits(1));

    /** The lines that answer a question which is no act, beside those; none when they do not come `within` that. */
    const askAside = (verb: string, rest: string, within: Duration.Duration) =>
      Effect.callback<ReadonlyArray<string>>((resume) => {
        last += 1;
        const id = last;
        program.readers.set(id, (lines) => resume(Effect.succeed(lines)));
        program.say(`${verb} ${id}${rest}`);
        return Effect.sync(() => program.readers.delete(id));
      }).pipe(
        Effect.raceFirst(Effect.as(program.ended, [])),
        Effect.timeoutOrElse({ duration: within, orElse: () => Effect.succeed([]) }),
      );

    const reads: Reads = {
      things: Effect.map(askAside("read", "", READS_WITHIN), ([how, ...lines]) => ({
        things: lines.flatMap(thingOf),
        whole: how === "whole",
      })),
      namesAt: (at) => askAside("at", ` ${pointWords(at)}`, NAMES_WITHIN),
    };

    return {
      act: (wanted, played) => Effect.asVoid(ask(actWords(wanted), played)),
      keeps: Effect.orElseSucceed(ask("keeps"), () => false),
      giveBack: Effect.ignore(ask("back")),
      leave: Effect.ignore(ask("leave")),
      holds: Effect.orElseSucceed(ask("holds"), () => false),
      hearsEscape: true,
      tellsPresses: true,
      reads,
    };
  });
  return {
    open,
    prepare: Effect.sync(() => {
      readies = true;
      ready();
    }),
    unprepare: Effect.sync(() => {
      readies = false;
      ahead?.end();
      ahead = null;
    }),
  };
};

/**
 * The hands on Windows. Node puts what it starts in a job that ends with
 * it, which would end the program before it lets go of what it holds; what that
 * starts in turn is left out of the job. So `cmd` starts it: whatever becomes
 * of the app, the program finds its stdin closed, lets go and ends by itself.
 *
 * The loader goes as it reads, not encoded as the app's other PowerShell
 * scripts do: Windows' antivirus holds the first encoded one a process starts,
 * for seconds, inside the call that starts it, and the whole app with it.
 */
export const makeWindowsHands = (): HandsAhead =>
  handsOf({
    command: system32(process.env, "cmd.exe"),
    args: [
      "/d",
      "/c",
      system32(process.env, POWERSHELL),
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      HANDS_LOADER,
    ],
    env: withoutModulePath(process.env),
    program: HANDS_PROGRAM,
  });
