// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenKey, ScreenModifier } from "@j3-bots/contracts";
import { GRIP_MS, travelBetween } from "@j3-bots/desktop-bridge/screenTravel";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import {
  type Hands,
  type HandsAct,
  HandsRefused,
  type MouseButton,
  type SystemPoint,
} from "./hands.ts";

// What every system's hands but Windows' do alike: how they borrow the
// person's pointer, and what a click, a drag and a turn of the wheel are made
// of. Each system brings its `Fingers`, the least it can do, and `actWith`
// makes the acts of them. Windows' own program follows the same rules.
//
// The loan (decision 0194): the pointer jumps to where the hands act and, once
// the app took the act, moves back by what it was moved, so what the person
// moved it meanwhile stays. It is kept for longer where going back would undo
// the act: after a `move`, whose use is what shows under the pointer, and where
// the window under the pointer has the keys. A kept pointer goes back to where
// the person had it first, however many acts came since.

/** Where the pointer is, and what the person does with it. */
interface PointerNow {
  /** Null when the system does not say. */
  readonly at: SystemPoint | null;
  /** Whether a button is down. False when the system does not say. */
  readonly pressed: boolean;
  /** Whether a key like Shift is, which would change what a click does. False when the system does not say. */
  readonly modified: boolean;
}

/** What a system's hands can do, one small thing at a time. */
export interface Fingers {
  readonly pointer: Effect.Effect<PointerNow, HandsRefused>;
  /**
   * Puts the pointer on `to` at once, from right beside it, so that what is
   * there sees it move. Fails when it did not get there, where the system
   * says: GNOME does not.
   */
  readonly jump: (to: SystemPoint) => Effect.Effect<void, HandsRefused>;
  /** Moves the pointer on, with the left button down. */
  readonly drag: (to: SystemPoint) => Effect.Effect<void, HandsRefused>;
  /** Moves the pointer by that much from wherever it is. */
  readonly shift: (by: SystemPoint) => Effect.Effect<void, HandsRefused>;
  /** Whether the window under the pointer has the keys here, so that going back would take them along. */
  readonly followsPointer: Effect.Effect<boolean>;
  /** How long an app here may take an act up after it was played, in milliseconds. */
  readonly takesUpIn: number;
  /** Presses `button` at `at`, where the pointer is, or lets it go: the `nth` click of a double or a triple one. */
  readonly button: (
    button: MouseButton,
    down: boolean,
    nth: 1 | 2 | 3,
    at: SystemPoint,
  ) => Effect.Effect<void, HandsRefused>;
  /** Turns the wheel by one step. */
  readonly wheel: (
    direction: "up" | "down" | "left" | "right",
  ) => Effect.Effect<void, HandsRefused>;
  readonly modifier: (modifier: ScreenModifier, down: boolean) => Effect.Effect<void, HandsRefused>;
  /** Presses `key` and lets it go, with `held` around it. */
  readonly key: (
    key: ScreenKey,
    held: ReadonlyArray<ScreenModifier>,
  ) => Effect.Effect<void, HandsRefused>;
  readonly type: (text: string) => Effect.Effect<void, HandsRefused>;
  /** Lets go of every button and key still held. Never fails: there is nothing else to try. */
  readonly letGo: Effect.Effect<void>;
}

/** How often the pointer moves in a drag. */
const FRAME_MS = 8;
/** How long a button stays down in a click, and up between two of them. */
const PRESS_MS = 25;
const BETWEEN_CLICKS_MS = 45;
/** How long what is under the pointer has to notice it before it is pressed or turned. */
const SETTLE_MS = 20;
const BETWEEN_STEPS_MS = 15;

/**
 * The unit `at` is in. A pointer is only ever at whole ones: anywhere else, it
 * would not go back by what it came.
 */
const whole = ({ x, y }: SystemPoint): SystemPoint => ({ x: Math.floor(x), y: Math.floor(y) });

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** How many presses of Backspace delete `text`: one for each character as a person counts them. */
export const pressesToErase = (text: string): number => [...graphemes.segment(text)].length;

/** Right beside `to`, where a jump goes on from. */
export const besideOf = ({ x, y }: SystemPoint): SystemPoint => ({ x: x < 2 ? x + 2 : x - 2, y });

const failed = new HandsRefused({ reason: "failed" });

/** The pointer while the hands have it. */
interface Loan {
  /** Where the person had it; null when that was not known, and then it stays until they take it. */
  readonly home: SystemPoint | null;
  /** Where the hands last put it. */
  last: SystemPoint;
}

/**
 * The hands a system's `fingers` make, one act at a time, until the scope
 * closes, which ends the act that runs. Whatever ends an act, nothing stays
 * held after it.
 */
export const actWith = Effect.fnUntraced(function* (
  fingers: Fingers,
): Effect.fn.Return<Omit<Hands, "hearsEscape" | "tellsPresses">, never, Scope.Scope> {
  let loan: Loan | null = null;
  /** Where the drag under way began. */
  let grabbed: SystemPoint | null = null;

  /** Has the pointer on `to`, on the loan that is open or on a new one. */
  const borrow = Effect.fnUntraced(function* (to: SystemPoint) {
    const { at, pressed, modified } = yield* fingers.pointer;
    if (pressed || modified) return yield* new HandsRefused({ reason: "person" });
    const lent: Loan = { home: loan === null ? at : loan.home, last: to };
    loan = lent;
    const arrived = yield* Effect.exit(fingers.jump(to));
    if (Exit.isSuccess(arrived)) return;
    // It goes back from where it did get to.
    const now = yield* Effect.orElseSucceed(fingers.pointer, () => null);
    if (now?.at) lent.last = now.at;
    else loan = null;
    return yield* arrived;
  }, Effect.uninterruptible);

  /** Ends the loan: the pointer goes back by what the hands moved it. */
  const giveBack = Effect.gen(function* () {
    if (loan === null) return;
    const { home, last } = loan;
    if (home === null) return;
    loan = null;
    // With their button down, going back would drag what they pressed.
    if ((yield* fingers.pointer).pressed) return;
    yield* fingers.shift({ x: home.x - last.x, y: home.y - last.y });
  }).pipe(Effect.ignore, Effect.uninterruptible);

  /** Ends a drag that was stopped where it began, so that nothing is moved. */
  const putBack = Effect.gen(function* () {
    if (grabbed === null || loan === null) return;
    const from = grabbed;
    grabbed = null;
    const { at } = yield* fingers.pointer;
    const { last } = loan;
    // What the person moved it since is still theirs once it went back.
    loan.last = at === null ? from : { x: from.x - (at.x - last.x), y: from.y - (at.y - last.y) };
    yield* fingers.drag(from);
  }).pipe(Effect.ignore);

  /** Does `does` with the pointer on `at`, which goes back after it unless the act `keeps` it. */
  const pointed = (
    at: SystemPoint,
    does: Effect.Effect<void, HandsRefused>,
    keeps: Effect.Effect<boolean> = fingers.followsPointer,
  ) =>
    borrow(at).pipe(
      Effect.andThen(Effect.sleep(SETTLE_MS)),
      Effect.andThen(does),
      Effect.ensuring(
        Effect.gen(function* () {
          yield* putBack;
          yield* fingers.letGo;
          if (loan === null || (yield* keeps)) return;
          yield* Effect.sleep(fingers.takesUpIn);
          yield* giveBack;
        }),
      ),
    );

  const click = Effect.fnUntraced(function* ({
    at,
    button,
    times,
    held,
  }: Extract<HandsAct, { readonly _tag: "click" }>) {
    for (const modifier of held) yield* fingers.modifier(modifier, true);
    for (const nth of [1, 2, 3] as const) {
      if (nth > times) break;
      if (nth > 1) yield* Effect.sleep(BETWEEN_CLICKS_MS);
      yield* fingers.button(button, true, nth, at);
      yield* Effect.sleep(PRESS_MS);
      yield* fingers.button(button, false, nth, at);
    }
    for (const modifier of held.toReversed()) yield* fingers.modifier(modifier, false);
  });

  const drag = Effect.fnUntraced(function* (from: SystemPoint, to: SystemPoint, ms: number) {
    const goTo = (point: SystemPoint) =>
      Effect.uninterruptible(
        Effect.map(fingers.drag(point), () => {
          if (loan !== null) loan.last = point;
        }),
      );
    grabbed = from;
    yield* fingers.button("left", true, 1, from);
    yield* Effect.sleep(GRIP_MS);
    const way = travelBetween(from, to);
    const start = yield* Clock.currentTimeMillis;
    // By the clock, not by counting steps: a busy computer moves it in fewer.
    for (let now = start; now - start < ms; now = yield* Clock.currentTimeMillis) {
      yield* goTo(way.at((now - start) / ms));
      yield* Effect.sleep(FRAME_MS);
    }
    yield* goTo(to);
    yield* Effect.sleep(GRIP_MS);
    grabbed = null;
    yield* fingers.button("left", false, 1, to);
  });

  const does = (act: HandsAct, played: Effect.Effect<void>): Effect.Effect<void, HandsRefused> => {
    switch (act._tag) {
      case "move":
        return pointed(whole(act.to), played, Effect.succeed(true));
      case "click":
        return pointed(whole(act.at), Effect.andThen(click({ ...act, at: whole(act.at) }), played));
      case "drag":
        return pointed(
          whole(act.from),
          Effect.andThen(drag(whole(act.from), whole(act.to), act.ms), played),
        );
      case "scroll":
        return pointed(
          whole(act.at),
          Effect.gen(function* () {
            for (let step = 0; step < act.steps; step += 1) {
              if (step > 0) yield* Effect.sleep(BETWEEN_STEPS_MS);
              yield* fingers.wheel(act.direction);
            }
            yield* played;
          }),
        );
      case "key":
        return fingers
          .key(act.key, act.held)
          .pipe(Effect.andThen(played), Effect.ensuring(fingers.letGo));
      case "type":
        // A line's text has no control characters: a Tab or an Enter among
        // them would leave the field, which only a `key` may ask for.
        if (/\p{Cc}/u.test(act.text)) return Effect.fail(failed);
        return fingers.type(act.text).pipe(Effect.andThen(played), Effect.ensuring(fingers.letGo));
      case "erase":
        return Effect.repeat(fingers.key("backspace", []), {
          times: pressesToErase(act.text) - 1,
        }).pipe(Effect.andThen(played), Effect.ensuring(fingers.letGo));
    }
  };

  const oneAtATime = yield* Semaphore.make(1);
  const alone = oneAtATime.withPermits(1);
  const closed = yield* Deferred.make<never, HandsRefused>();
  yield* Effect.addFinalizer(() =>
    Deferred.fail(closed, failed).pipe(
      Effect.andThen(alone(Effect.andThen(fingers.letGo, giveBack))),
    ),
  );
  return {
    act: (asked, played = () => {}) =>
      Deferred.await(closed).pipe(Effect.raceFirst(does(asked, Effect.sync(played))), alone),
    keeps: alone(Effect.sync(() => loan !== null)),
    giveBack: alone(giveBack),
    leave: alone(
      Effect.sync(() => {
        loan = null;
      }),
    ),
    holds: alone(
      fingers.pointer.pipe(
        Effect.map(({ pressed, modified }) => pressed || modified),
        Effect.orElseSucceed(() => false),
      ),
    ),
  };
});
