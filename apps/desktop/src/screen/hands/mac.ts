// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Helpers that live as long as the hands, written to on stdin and read line by line, which only Node's own spawn gives as streams.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import type { ScreenKey, ScreenNamedKey } from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { actWith, type Fingers } from "./fingers.ts";
import { type Hands, HandsLate, HandsRefused, type OpenHands } from "./hands.ts";
import { personFrom } from "./macInput.ts";
import { ansiCode, MODIFIERS, NAMED_CODES, piecesOf } from "./macKeys.ts";
import { PLAYER, WATCHER } from "./macProgram.ts";

// macOS's hands (decision 0193): Core Graphics' own events, for what they do,
// and its counts of the hardware's events, for what the person does
// meanwhile. The app calls neither by itself: two programs `osascript` runs,
// as the one that reads windows is (lookingAt/mac.ts), stay for as long as
// the hands are open. `macProgram.ts` holds them, and what each was checked
// against. Playing input takes the Accessibility permission, which macOS
// counts as the app's own: without it the hands do not open.
//
// macOS says when a password is being typed (secure event input), so a `type`
// is refused then, asked again before each piece of it.

/** How long the two have to load the bridge, and the player to say whether it may play. */
const OPENS_WITHIN = Duration.seconds(10);
/** How long it has for one command. */
const ANSWERS_WITHIN = Duration.seconds(2);
const BETWEEN_PIECES_MS = 6;
/** How long an app has to take an act up. **Assumed**: no Mac was asked. */
const TAKES_UP_IN_MS = 40;

const failed = new HandsRefused({ reason: "failed" });

type Command =
  | { readonly act: "ready" | "pointer" | "letGo" }
  /** To a point, or by that much (`shift`). */
  | { readonly act: "jump" | "drag" | "shift"; readonly x: number; readonly y: number }
  | {
      readonly act: "button";
      readonly button: "left" | "right" | "middle";
      readonly down: boolean;
      readonly nth: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly act: "wheel"; readonly down: number; readonly right: number }
  | { readonly act: "modifier"; readonly modifier: Modifier; readonly down: boolean }
  | {
      readonly act: "key";
      readonly code: number;
      /** What the key writes, for the player to find it on the layout in use; null for a key with a name. */
      readonly character: string | null;
      readonly held: ReadonlyArray<Modifier>;
    }
  | { readonly act: "text"; readonly text: string };
type Modifier = (typeof MODIFIERS)[keyof typeof MODIFIERS];

const decodeAnswer = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ id: Schema.Int, done: Schema.Unknown }),
      Schema.Struct({ id: Schema.Int, refused: Schema.Literals(["password", "failed"]) }),
    ]),
  ),
);
const decodePointer = Schema.decodeUnknownOption(
  Schema.Struct({
    at: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
    pressed: Schema.Boolean,
    modified: Schema.Boolean,
  }),
);
const decodeReading = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      moved: Schema.Number,
      used: Schema.Number,
      escape: Schema.Boolean,
      hears: Schema.Boolean,
    }),
  ),
);

/** A command on one line of ASCII: the player may read a line in parts, which would cut a longer character. */
const lineOf = (id: number, command: Command) =>
  `${JSON.stringify({ id, do: command }).replace(
    /[\u0080-￿]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )}\n`;

const isNamed = (key: ScreenKey): key is ScreenNamedKey => Object.hasOwn(NAMED_CODES, key);

/** How `osascript` is started, before the program it is to run. */
interface Osascript {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

/** Runs `program` until the scope closes, hands `line` each line it prints, and calls `gone` once it ends by itself. */
const helper = (
  osascript: Osascript,
  program: string,
  line: (line: string) => void,
  gone: () => void,
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const child = NodeChildProcess.spawn(osascript.command, [...osascript.args, program], {
        stdio: ["pipe", "pipe", "ignore"],
      });
      child.on("error", gone);
      child.on("exit", gone);
      // A write to a program that just ended: its exit says the rest.
      child.stdin.on("error", () => {});
      NodeReadline.createInterface({ input: child.stdout }).on("line", line);
      return child;
    }),
    (child) =>
      Effect.sync(() => {
        child.off("exit", gone);
        child.stdin.end();
        child.kill();
      }),
  );

/** The player, one command after another. */
const player = Effect.fnUntraced(function* (osascript: Osascript, gone: () => void) {
  const waiting = new Map<number, (answer: Effect.Effect<unknown, HandsRefused>) => void>();
  let ended = false;
  let last = 0;
  const child = yield* helper(
    osascript,
    PLAYER,
    (line) => {
      const answer = Option.getOrNull(decodeAnswer(line));
      if (answer === null) return;
      const resume = waiting.get(answer.id);
      waiting.delete(answer.id);
      resume?.(
        "refused" in answer
          ? Effect.fail(new HandsRefused({ reason: answer.refused }))
          : Effect.succeed(answer.done),
      );
    },
    () => {
      ended = true;
      const given = [...waiting.values()];
      waiting.clear();
      for (const resume of given) resume(Effect.fail(failed));
      gone();
    },
  );
  return (command: Command) =>
    Effect.callback<unknown, HandsRefused>((resume) => {
      if (ended) return resume(Effect.fail(failed));
      last += 1;
      const id = last;
      waiting.set(id, resume);
      child.stdin.write(lineOf(id, command));
      return Effect.sync(() => waiting.delete(id));
    });
});

/** Opens macOS's hands through `osascript`, as `OpenHands` says. */
export const macHandsOf = (osascript: Osascript): OpenHands =>
  Effect.fn("desktop.macHands")(function* (person, lost): Effect.fn.Return<
    Hands,
    HandsRefused | HandsLate,
    Scope.Scope
  > {
    let open = false;
    let ended = false;
    const gone = () => {
      if (ended) return;
      ended = true;
      if (open) lost();
    };
    const ask = yield* player(osascript, gone);
    const play = (command: Command) =>
      ask(command).pipe(
        Effect.timeoutOrElse({ duration: ANSWERS_WITHIN, orElse: () => Effect.fail(failed) }),
      );
    const told = (command: Command) => Effect.asVoid(play(command));

    // The first reading comes before the hands open, so that nothing the
    // person does with them open is missed.
    const first = yield* Deferred.make<boolean, HandsRefused>();
    const personDid = personFrom();
    const clock = yield* Clock.Clock;
    yield* helper(
      osascript,
      WATCHER,
      (line) => {
        const reading = Option.getOrNull(decodeReading(line));
        if (reading === null) return;
        for (const input of personDid({ ...reading, at: clock.currentTimeMillisUnsafe() }))
          person(input);
        Deferred.doneUnsafe(first, Effect.succeed(reading.hears));
      },
      () => {
        Deferred.doneUnsafe(first, Effect.fail(failed));
        gone();
      },
    );
    const [hearsEscape, plays] = yield* Effect.all([
      Deferred.await(first),
      ask({ act: "ready" }),
    ]).pipe(
      Effect.timeoutOrElse({
        duration: OPENS_WITHIN,
        orElse: () => Effect.fail(new HandsLate()),
      }),
    );
    if (plays !== true) return yield* failed;

    const fingers: Fingers = {
      pointer: Effect.flatMap(play({ act: "pointer" }), (now) =>
        Effect.mapError(Effect.fromOption(decodePointer(now)), () => failed),
      ),
      jump: ({ x, y }) => told({ act: "jump", x, y }),
      drag: ({ x, y }) => told({ act: "drag", x, y }),
      shift: ({ x, y }) => told({ act: "shift", x, y }),
      // The keys go to a window here by a press alone.
      followsPointer: Effect.succeed(false),
      takesUpIn: TAKES_UP_IN_MS,
      button: (button, down, nth, { x, y }) => told({ act: "button", button, down, nth, x, y }),
      wheel: (direction) =>
        told({
          act: "wheel",
          down: direction === "down" ? 1 : direction === "up" ? -1 : 0,
          right: direction === "right" ? 1 : direction === "left" ? -1 : 0,
        }),
      modifier: (modifier, down) => told({ act: "modifier", modifier: MODIFIERS[modifier], down }),
      key: (key, held) => {
        const code = isNamed(key) ? NAMED_CODES[key] : ansiCode(key);
        if (code === null) return Effect.fail(failed);
        return told({
          act: "key",
          code,
          character: isNamed(key) ? null : key,
          held: held.map((modifier) => MODIFIERS[modifier]),
        });
      },
      type: (text) =>
        Effect.forEach(
          piecesOf(text),
          (piece) =>
            Effect.andThen(told({ act: "text", text: piece }), Effect.sleep(BETWEEN_PIECES_MS)),
          { discard: true },
        ),
      letGo: Effect.ignore(told({ act: "letGo" })),
    };
    const hands = yield* actWith(fingers);
    if (ended) return yield* failed;
    open = true;
    return { ...hands, hearsEscape, tellsPresses: true };
  });

export const openMacHands: OpenHands = macHandsOf({
  command: "/usr/bin/osascript",
  args: ["-l", "JavaScript", "-e"],
});
