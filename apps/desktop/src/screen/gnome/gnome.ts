// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A helper that lives as long as the run, written to on its stdin and read line by line, which only Node's own spawn gives as streams.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import { SCREEN_PICTURE_SIDE, type ScreenKey, type ScreenNamedKey } from "@j3-bots/contracts";
import type { ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { patchAround, sameLook } from "@j3-bots/desktop-bridge/screenLikeness";
import { type Glance, type OwnPart, settling } from "@j3-bots/desktop-bridge/screenSettling";
import type { Rectangle } from "../geometry.ts";
import { actWith, besideOf, type Fingers } from "../hands/fingers.ts";
import { type Hands, HandsRefused, type PersonInput, type SystemPoint } from "../hands/hands.ts";
import { MODIFIER_KEYSYMS, NAMED_KEYSYMS } from "../hands/keysyms.ts";
import { GNOME_PROGRAM } from "./gnomeProgram.ts";
import { keyOf, Layout, shortcutOf, stretchesOf, type Stroke } from "./typing.ts";

// The screen on GNOME under Wayland (decision 0193), where no app sees or uses
// it but through the desktop's portal, which asks the person. One session of
// it gives both the pictures and the hands, so they are asked once, and a
// token of the portal's opens the next ones without asking. `gnomeProgram.ts`
// holds the program that keeps the session, and what it was checked against.
//
// Wayland tells no app what the person does with their mouse and keyboard.
// GNOME says only when there was last any input, the hands' own included, so
// what comes well after the hands' last is the person's, and what comes during
// an act goes unnoticed. Neither Esc nor a password field can be told.

/** A picture of the shared monitor. */
interface GnomePicture {
  readonly width: number;
  readonly height: number;
  readonly jpeg: Uint8Array;
}

export interface GnomeScreen {
  /** `SystemPoint`s are the shared monitor's logical pixels, from its top left. */
  readonly hands: Hands;
  /** Where the shared monitor is on the desktop, in the compositor's logical pixels. */
  readonly monitor: Rectangle;
  /**
   * Where the pointer is in the pictures: where the hands left it. Null before
   * they moved it and once the person used the computer, as only the pictures
   * say it then, and always where the pictures leave the pointer out.
   */
  readonly pointer: () => ScreenSpot | null;
  /**
   * A picture of the monitor as it is now or, with `settled`, once it has
   * answered what was just done and holds still. Null when there is none.
   */
  readonly look: (settled: boolean) => Effect.Effect<GnomePicture | null>;
  /** Whether the monitor around `at` still looks as it did in the last picture. */
  readonly same: (at: ScreenSpot) => Effect.Effect<boolean>;
}

/**
 * Why the screen did not open. `declined`: the person said no, or shared the
 * screen without letting it be used, which GNOME's dialog leaves off until it
 * is switched on. `unavailable`: the system cannot, or the helper failed.
 */
export class GnomeRefused extends Schema.TaggedError<GnomeRefused>()("GnomeRefused", {
  reason: Schema.Literals(["declined", "unavailable"]),
}) {}

export interface GnomeOptions {
  /**
   * The name of the app's installed desktop entry, without `.desktop`, or null
   * when it has none. The portal keeps what the person allowed by it: without
   * one, by how the app was started, so that they are asked again when it is
   * started another way.
   */
  readonly entry: string | null;
  /** The portal's token from last time, null the first. */
  readonly token: string | null;
  /** Called with the token to keep for next time. */
  readonly keepToken: (token: string) => void;
  readonly person: (input: PersonInput) => void;
  /** What the app's own bar covers of the monitor now. */
  readonly own: Effect.Effect<Omit<OwnPart, "columns"> | null>;
  /**
   * The session ended by itself: the person stopped sharing from GNOME's own
   * indicator, locked the screen or changed the monitor, or the helper died.
   */
  readonly lost: () => void;
}

const HELPER = "gjs";
const helperEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  GDK_BACKEND: "wayland",
  GTK_A11Y: "none",
});

/** How long the check may take: the first time, GStreamer reads every plugin there is. */
const CHECKS_WITHIN = Duration.seconds(15);
const ANSWERS_WITHIN = Duration.seconds(3);
/** How long a paste may take: reading the clipboard to give it back, and an app that is slow to ask for it. */
const PASTES_WITHIN = Duration.seconds(10);
/** How long the program has to let go of everything and end the session. */
const CLOSES_WITHIN = Duration.seconds(2);

/** The longest side of a glance, as the web's eyes take it. */
const GLANCE_SIDE = 640;
/**
 * How long a picture that need not be settled waits for a new frame. The
 * compositor sends one within a frame's time of any change, so past this the
 * newest one shows the screen as it is.
 */
const NEW_FRAME_WITHIN = 50;

/** How long after the hands' last input any other may still be the compositor getting to it. */
const HANDS_ECHO_MS = 250;

/** The buttons, by Linux's codes (input-event-codes.h). */
const BUTTONS = { left: 0x110, right: 0x111, middle: 0x112 } as const;
const WHEEL = {
  up: { axis: 0, steps: -1 },
  down: { axis: 0, steps: 1 },
  left: { axis: 1, steps: -1 },
  right: { axis: 1, steps: 1 },
} as const;
const CAPS_LOCK = 0xffe5;
/** How long a key stays down when it is not typing. */
const PRESS_MS = 20;
/** How many keys are typed at most between two moments an act can be stopped at. */
const STRETCH = 16;
/**
 * How long keys take to reach an app at most: the first of them, and then each
 * one, with the computer busy. On Wayland they go one by one through the
 * desktop's input method, and nothing says when they came. What does not wait
 * for them overtakes them: a click, and the letter an accent's key made.
 */
const KEYS_ARRIVE_MS = 20;
const EACH_KEY_ARRIVES_MS = 5;

type Ask =
  | { readonly do: "move" | "shift"; readonly x: number; readonly y: number }
  | { readonly do: "button"; readonly button: number; readonly down: boolean }
  | { readonly do: "wheel"; readonly axis: number; readonly steps: number }
  | { readonly do: "key"; readonly code: number; readonly down: boolean }
  | { readonly do: "strike"; readonly strokes: ReadonlyArray<Stroke> }
  | { readonly do: "paste"; readonly text: string; readonly stroke: Stroke }
  | { readonly do: "capsOff"; readonly code: number }
  | { readonly do: "watch"; readonly pixels: boolean }
  | {
      readonly do: "patch";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    }
  | { readonly do: "pointer" | "layout" | "giveBack" | "letGo" | "rest" | "picture" };

interface Wanted {
  readonly entry: string | null;
  readonly token: string | null;
  readonly picture: number;
  readonly glance: number;
}

const lineOf = (line: Wanted | (Ask & { readonly id: number })) => `${JSON.stringify(line)}\n`;

const Base64 = Schema.Uint8ArrayFromBase64;
const Monitor = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
const Opened = Schema.Struct({
  monitor: Monitor,
  apart: Schema.Boolean,
  follows: Schema.Boolean,
});
const PointerSaid = Schema.NullOr(Schema.Struct({ x: Schema.Finite, y: Schema.Finite }));
const Said = Schema.Union([
  Schema.Struct({ id: Schema.Int, done: Schema.Unknown }),
  Schema.Struct({ id: Schema.Int, refused: Schema.Literal(true) }),
  Schema.Struct({ glance: Schema.NullOr(Base64), age: Schema.Finite }),
  Schema.Struct({ activity: Schema.Struct({ at: Schema.Finite, ours: Schema.Finite }) }),
  Schema.Struct({ token: Schema.String }),
  Schema.Struct({ opened: Opened }),
  Schema.Struct({ notOpened: Schema.Literals(["declined", "unavailable"]) }),
  Schema.Struct({ lost: Schema.Literal(true) }),
]);
const decodeSaid = Schema.decodeUnknownOption(Schema.fromJsonString(Said));
const decodeHere = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ here: Schema.Boolean })),
);
const PictureSaid = Schema.Struct({ width: Schema.Int, height: Schema.Int, jpeg: Base64 });
const PatchSaid = Schema.NullOr(Schema.Struct({ before: Base64, now: Base64 }));

const failed = new HandsRefused({ reason: "failed" });
const NOTHING: Glance = new Uint8Array(0);

const isNamed = (key: ScreenKey): key is ScreenNamedKey => Object.hasOwn(NAMED_KEYSYMS, key);

const onGnomeWayland = (): boolean =>
  process.platform === "linux" &&
  Boolean(process.env["WAYLAND_DISPLAY"]) &&
  (process.env["XDG_CURRENT_DESKTOP"] ?? "").split(":").includes("GNOME");

/** Whether this system has all of it, asked without any dialog. */
export const gnomeScreenHere: Effect.Effect<boolean> = Effect.suspend(() => {
  if (!onGnomeWayland()) return Effect.succeed(false);
  return Effect.callback<boolean>((resume) => {
    const child = NodeChildProcess.execFile(
      HELPER,
      ["-c", GNOME_PROGRAM, "check"],
      { env: helperEnv() },
      (_, said) =>
        resume(Effect.succeed(Option.exists(decodeHere(said.trim()), ({ here }) => here))),
    );
    return Effect.sync(() => child.kill());
  }).pipe(Effect.timeoutOrElse({ duration: CHECKS_WITHIN, orElse: () => Effect.succeed(false) }));
});

/** The program, running until the scope closes, and what it is asked. */
const startHelper = Effect.fnUntraced(function* (options: GnomeOptions) {
  const opening = yield* Deferred.make<typeof Opened.Type, GnomeRefused>();
  const ended = yield* Deferred.make<void>();
  const waiting = new Map<number, (answer: Effect.Effect<unknown, HandsRefused>) => void>();
  const frames = yield* Queue.unbounded<{ readonly glance: Glance; readonly age: number }>();
  let onActivity: (at: number, ours: number) => void = () => {};
  let last = 0;
  let closing = false;
  let open = false;
  let gone = false;

  /** Once, however it ends. */
  const end = () => {
    if (gone) return;
    gone = true;
    Deferred.doneUnsafe(opening, Effect.fail(new GnomeRefused({ reason: "unavailable" })));
    const given = [...waiting.values()];
    waiting.clear();
    for (const resume of given) resume(Effect.fail(failed));
    if (open && !closing) options.lost();
  };

  const child = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const started = NodeChildProcess.spawn(HELPER, ["-c", GNOME_PROGRAM], {
        env: helperEnv(),
        stdio: ["pipe", "pipe", "ignore"],
      });
      const exited = () => {
        end();
        Deferred.doneUnsafe(ended, Effect.void);
      };
      started.on("error", exited);
      started.on("exit", exited);
      // A write to a program that just ended: its exit says the rest.
      started.stdin.on("error", () => {});
      NodeReadline.createInterface({ input: started.stdout }).on("line", (line) => {
        const said = Option.getOrNull(decodeSaid(line));
        if (said === null) return;
        if ("id" in said) {
          const resume = waiting.get(said.id);
          waiting.delete(said.id);
          resume?.("done" in said ? Effect.succeed(said.done) : Effect.fail(failed));
        } else if ("age" in said) {
          Queue.offerUnsafe(frames, { glance: said.glance ?? NOTHING, age: said.age });
        } else if ("activity" in said) onActivity(said.activity.at, said.activity.ours);
        else if ("token" in said) options.keepToken(said.token);
        else if ("opened" in said) {
          open = true;
          Deferred.doneUnsafe(opening, Effect.succeed(said.opened));
        } else if ("notOpened" in said) {
          Deferred.doneUnsafe(opening, Effect.fail(new GnomeRefused({ reason: said.notOpened })));
        } else end();
      });
      started.stdin.write(
        lineOf({
          entry: options.entry,
          token: options.token,
          picture: SCREEN_PICTURE_SIDE,
          glance: GLANCE_SIDE,
        }),
      );
      return started;
    }),
    (started) =>
      Effect.sync(() => {
        closing = true;
        started.stdin.end();
      }).pipe(
        Effect.andThen(Deferred.await(ended)),
        Effect.timeoutOption(CLOSES_WITHIN),
        Effect.andThen(Effect.sync(() => started.kill("SIGKILL"))),
      ),
  );

  const ask = (asked: Ask, within: Duration.Duration = ANSWERS_WITHIN) =>
    Effect.callback<unknown, HandsRefused>((resume) => {
      if (gone) return resume(Effect.fail(failed));
      last += 1;
      const id = last;
      waiting.set(id, resume);
      child.stdin.write(lineOf({ id, ...asked }));
      return Effect.sync(() => waiting.delete(id));
    }).pipe(Effect.timeoutOrElse({ duration: within, orElse: () => Effect.fail(failed) }));

  return {
    opened: yield* Deferred.await(opening),
    ask,
    frames,
    hearActivity: (hear: typeof onActivity) => {
      onActivity = hear;
    },
  };
});

type Helper = Effect.Success<ReturnType<typeof startHelper>>;

/** An answer of the program's, as `schema` has it. */
const answered = <A>(
  asked: Effect.Effect<unknown, HandsRefused>,
  schema: Schema.Codec<A, unknown>,
): Effect.Effect<A, HandsRefused> => {
  const decode = Schema.decodeUnknownOption(schema);
  return Effect.flatMap(asked, (answer) =>
    Effect.mapError(Effect.fromOption(decode(answer)), () => failed),
  );
};

/** The pictures, by the rules of the web's own eyes. */
const eyesOf = Effect.fnUntraced(function* (
  helper: Helper,
  monitor: Rectangle,
  own: GnomeOptions["own"],
) {
  const { ask, frames } = helper;
  /** What the bar covers of a glance now. */
  const ownIn = (glance: Glance) =>
    Effect.map(own, (part): OwnPart | null => {
      const wide = monitor.width >= monitor.height;
      const columns = wide ? GLANCE_SIDE : glance.length / GLANCE_SIDE;
      return part === null || glance.length === 0 ? null : { ...part, columns };
    });
  const oneAtATime = yield* Semaphore.make(1);
  let picture: GnomePicture | null = null;

  const settle = Effect.fnUntraced(function* (settled: boolean) {
    yield* Queue.clear(frames);
    const asked = yield* Clock.currentTimeMillis;
    const before = yield* answered(ask({ do: "watch", pixels: settled }), Schema.NullOr(Base64));
    const covered = before === null ? null : yield* ownIn(before);
    const wait = settling(asked, settled, before, covered);
    const until = () => (settled ? wait.next() : Math.min(wait.next(), asked + NEW_FRAME_WITHIN));
    while (true) {
      const left = until() - (yield* Clock.currentTimeMillis);
      if (left <= 0) return;
      const frame = yield* Queue.take(frames).pipe(Effect.timeoutOption(Duration.millis(left)));
      if (Option.isNone(frame)) continue;
      const { glance, age } = frame.value;
      const at = (yield* Clock.currentTimeMillis) - age;
      wait.saw(glance, at, yield* ownIn(glance));
    }
  });

  const look = (settled: boolean) =>
    settle(settled).pipe(
      Effect.andThen(answered(ask({ do: "picture" }), PictureSaid)),
      Effect.tap((seen) =>
        Effect.sync(() => {
          picture = seen;
        }),
      ),
      Effect.ensuring(Effect.ignore(ask({ do: "rest" }))),
      Effect.orElseSucceed(() => null),
      oneAtATime.withPermits(1),
    );

  const same = Effect.fnUntraced(
    function* (at: ScreenSpot) {
      const patch = picture === null ? null : patchAround(at, monitor, picture);
      if (patch === null) return false;
      const both = yield* answered(ask({ do: "patch", ...patch }), PatchSaid);
      return both !== null && sameLook(both.before, both.now);
    },
    Effect.orElseSucceed(() => false),
    oneAtATime.withPermits(1),
  );
  return { look, same };
});

/**
 * Opens the shared monitor until the scope closes, which ends the portal's
 * session and lets go of everything held. The first time, it waits for the
 * person to answer GNOME's dialog.
 */
export const openGnomeScreen = Effect.fn("desktop.openGnomeScreen")(function* (
  options: GnomeOptions,
): Effect.fn.Return<GnomeScreen, GnomeRefused, Scope.Scope> {
  const helper = yield* startHelper(options);
  const { monitor, apart, follows } = helper.opened;
  const { ask } = helper;
  const told = (asked: Ask) => Effect.asVoid(ask(asked));

  let pointer: SystemPoint | null = null;
  helper.hearActivity((at, ours) => {
    if (at - ours <= HANDS_ECHO_MS) return;
    pointer = null;
    options.person("stirred");
  });

  const readLayout = answered(ask({ do: "layout" }), Layout);
  const keyFor = (layout: Layout, keysym: number) =>
    Effect.mapError(Effect.fromNullishOr(keyOf(layout, keysym)), () => failed);

  /** When the keys pressed so far have all reached the app. */
  let arrived = 0;
  const pressed = (keys: number) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      arrived = Math.max(arrived, now + KEYS_ARRIVE_MS) + keys * EACH_KEY_ARRIVES_MS;
    });
  const keysArrived = Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Effect.sleep(Math.max(0, arrived - now)),
  );

  const strike = Effect.fnUntraced(function* (
    layout: Layout,
    stretches: ReadonlyArray<ReadonlyArray<Stroke>>,
  ) {
    const capsLock = keyOf(layout, CAPS_LOCK);
    if (capsLock !== null) yield* told({ do: "capsOff", code: capsLock });
    for (const strokes of stretches) {
      yield* keysArrived;
      for (let at = 0; at < strokes.length; at += STRETCH) {
        const some = strokes.slice(at, at + STRETCH);
        yield* told({ do: "strike", strokes: some });
        yield* pressed(some.length);
      }
    }
  });

  const paste = Effect.fnUntraced(function* (layout: Layout, text: string) {
    const v = shortcutOf(layout, "v");
    if (v === null) return yield* failed;
    const control = yield* keyFor(layout, MODIFIER_KEYSYMS.ctrl[0]);
    const stroke = { code: v.code, around: [control, ...v.around] };
    const taken = yield* ask({ do: "paste", text, stroke }, PASTES_WITHIN);
    if (taken !== true) return yield* failed;
  });

  const type = Effect.fnUntraced(function* (text: string) {
    const layout = yield* readLayout;
    const struck = stretchesOf(layout, text);
    if (struck !== null) return yield* strike(layout, struck);
    yield* paste(layout, text).pipe(Effect.ensuring(Effect.ignore(told({ do: "giveBack" }))));
  });

  const moveTo = (point: SystemPoint) =>
    Effect.suspend(() => {
      if (!apart) pointer = point;
      return told({ do: "move", ...point });
    });

  /** Until the keys pressed went where they were to, where a move of the pointer changes that. */
  const keysSettled = follows ? keysArrived : Effect.void;

  const fingers: Fingers = {
    pointer: Effect.map(answered(ask({ do: "pointer" }), PointerSaid), (at) => ({
      at,
      pressed: false,
      modified: false,
    })),
    jump: (to) => Effect.andThen(keysSettled, Effect.andThen(moveTo(besideOf(to)), moveTo(to))),
    drag: moveTo,
    shift: (by) => Effect.andThen(keysSettled, told({ do: "shift", ...by })),
    followsPointer: Effect.succeed(follows),
    takesUpIn: 20,
    button: (button, down) =>
      Effect.andThen(keysArrived, told({ do: "button", button: BUTTONS[button], down })),
    wheel: (direction) => Effect.andThen(keysArrived, told({ do: "wheel", ...WHEEL[direction] })),
    modifier: Effect.fnUntraced(function* (modifier, down) {
      const code = yield* keyFor(yield* readLayout, MODIFIER_KEYSYMS[modifier][0]);
      yield* told({ do: "key", code, down });
      yield* pressed(1);
    }),
    key: Effect.fnUntraced(function* (key, modifiers) {
      if (!isNamed(key) && modifiers.length === 0) return yield* type(key);
      const layout = yield* readLayout;
      const own = isNamed(key)
        ? { code: yield* keyFor(layout, NAMED_KEYSYMS[key]), around: [] }
        : shortcutOf(layout, key);
      if (own === null) return yield* failed;
      const held = new Set(own.around);
      for (const modifier of modifiers) {
        held.add(yield* keyFor(layout, MODIFIER_KEYSYMS[modifier][0]));
      }
      const codes = [...held, own.code];
      for (const code of codes) yield* told({ do: "key", code, down: true });
      yield* Effect.sleep(PRESS_MS);
      for (const code of codes.toReversed()) yield* told({ do: "key", code, down: false });
      yield* pressed(codes.length);
    }),
    type,
    letGo: Effect.ignore(told({ do: "letGo" })),
  };

  const { look, same } = yield* eyesOf(helper, monitor, options.own);
  const hands = yield* actWith(fingers);
  return {
    hands: { ...hands, hearsEscape: false, tellsPresses: false },
    monitor,
    pointer: () => pointer,
    look,
    same,
  };
});
