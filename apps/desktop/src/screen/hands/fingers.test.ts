// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { actWith, type Fingers } from "./fingers.ts";
import type { Hands, HandsAct, HandsRefused, SystemPoint } from "./hands.ts";

/** Where the person has their pointer. */
const HOME = { x: 900, y: 700 };

/** A mouse of one pointer, which the hands and the person both move, and what the hands press with it. */
const mouse = ({ says = true, follows = false } = {}) => {
  let at: SystemPoint = HOME;
  let theirButton = false;
  const held = new Set<string>();
  const pressed: Array<string> = [];
  const moveTo = (to: SystemPoint) =>
    Effect.sync(() => {
      at = to;
    });
  const holds = (name: string, down: boolean) =>
    Effect.sync(() => void (down ? held.add(name) : held.delete(name)));
  const fingers: Fingers = {
    pointer: Effect.sync(() => ({
      at: says ? at : null,
      pressed: theirButton || held.size > 0,
      modified: false,
    })),
    jump: moveTo,
    drag: moveTo,
    shift: (by) => Effect.suspend(() => moveTo({ x: at.x + by.x, y: at.y + by.y })),
    followsPointer: Effect.succeed(follows),
    takesUpIn: 20,
    button: (button, down) =>
      Effect.tap(holds(button, down), () =>
        Effect.sync(() => pressed.push(`${down ? "down" : "up"} ${at.x},${at.y}`)),
      ),
    wheel: () => Effect.void,
    modifier: holds,
    key: () => Effect.void,
    type: () => Effect.void,
    letGo: Effect.sync(() => {
      if (held.size > 0) pressed.push(`up ${at.x},${at.y}`);
      held.clear();
    }),
  };
  return {
    fingers,
    held,
    pressed,
    at: () => at,
    /** The person moves their mouse by that much, or presses its button. */
    nudge: (x: number, y: number) => {
      at = { x: at.x + x, y: at.y + y };
    },
    press: (down: boolean) => {
      theirButton = down;
    },
  };
};
type Mouse = ReturnType<typeof mouse>;

const click = (x: number, y: number): HandsAct => ({
  _tag: "click",
  at: { x, y },
  button: "left",
  times: 1,
  held: [],
});
const DRAG: HandsAct = { _tag: "drag", from: { x: 100, y: 100 }, to: { x: 500, y: 100 }, ms: 200 };

const withHands = <A, E>(
  { fingers }: Mouse,
  test: (
    hands: Omit<Hands, "hearsEscape" | "tellsPresses">,
    does: (act: HandsAct) => Effect.Effect<void, HandsRefused>,
  ) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const hands = yield* actWith(fingers);
    return yield* test(hands, (act) =>
      Effect.gen(function* () {
        const doing = yield* Effect.forkChild(hands.act(act));
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(doing);
      }),
    );
  }).pipe(Effect.scoped);

describe("the pointer the hands borrow", () => {
  it.effect("goes back after a click, with what the person moved it meanwhile", () => {
    const its = mouse();
    return withHands(its, (hands) =>
      Effect.gen(function* () {
        const clicking = yield* Effect.forkChild(hands.act(click(100, 100)));
        yield* TestClock.adjust(25);
        assert.deepStrictEqual(its.at(), { x: 100, y: 100 });
        its.nudge(30, -10);
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(clicking);
        assert.deepStrictEqual(its.at(), { x: 930, y: 690 });
      }),
    );
  });

  it.effect("stays after a move, and goes back to where it was first after the next click", () => {
    const its = mouse();
    return withHands(its, (_, does) =>
      Effect.gen(function* () {
        yield* does({ _tag: "move", to: { x: 100, y: 100 } });
        yield* does({ _tag: "move", to: { x: 200, y: 200 } });
        assert.deepStrictEqual(its.at(), { x: 200, y: 200 });
        yield* does(click(210, 210));
        assert.deepStrictEqual(its.at(), HOME);
      }),
    );
  });

  it.effect("is given back or left when asked, once an act kept it", () => {
    const its = mouse();
    return withHands(its, (hands, does) =>
      Effect.gen(function* () {
        yield* does({ _tag: "move", to: { x: 100, y: 100 } });
        its.nudge(5, 5);
        yield* hands.giveBack;
        assert.deepStrictEqual(its.at(), { x: 905, y: 705 });
        yield* does({ _tag: "move", to: { x: 100, y: 100 } });
        yield* hands.leave;
        yield* hands.giveBack;
        assert.deepStrictEqual(its.at(), { x: 100, y: 100 });
      }),
    );
  });

  it.effect("stays where the window under it has the keys, until the hands close", () => {
    const its = mouse({ follows: true });
    return Effect.gen(function* () {
      yield* withHands(its, (_, does) =>
        Effect.gen(function* () {
          yield* does(click(100, 100));
          assert.deepStrictEqual(its.at(), { x: 100, y: 100 });
        }),
      );
      assert.deepStrictEqual(its.at(), HOME);
    });
  });

  it.effect("stays when the person holds their button by then, or when home was not known", () => {
    const its = mouse();
    const silent = mouse({ says: false });
    return Effect.gen(function* () {
      yield* withHands(its, (hands) =>
        Effect.gen(function* () {
          const clicking = yield* Effect.forkChild(hands.act(click(100, 100)));
          yield* TestClock.adjust(50);
          its.press(true);
          yield* TestClock.adjust("1 second");
          yield* Fiber.join(clicking);
        }),
      );
      assert.deepStrictEqual(its.at(), { x: 100, y: 100 });
      yield* withHands(silent, (_, does) => does(click(100, 100)));
      assert.deepStrictEqual(silent.at(), { x: 100, y: 100 });
    });
  });

  it.effect("is not borrowed while the person holds a button", () => {
    const its = mouse();
    return withHands(its, (hands) =>
      Effect.gen(function* () {
        its.press(true);
        assert.isTrue(yield* hands.holds);
        const refused = yield* Effect.flip(hands.act(click(100, 100)));
        assert.strictEqual(refused.reason, "person");
        assert.deepStrictEqual(its.at(), HOME);
        assert.deepStrictEqual(its.pressed, []);
      }),
    );
  });
});

describe("actWith", () => {
  it.effect("ends a drag that is stopped where it began, and gives the pointer back", () => {
    const its = mouse();
    return withHands(its, (hands) =>
      Effect.gen(function* () {
        const dragging = yield* Effect.forkChild(hands.act(DRAG));
        yield* TestClock.adjust(200);
        assert.notDeepEqual(its.at(), { x: 100, y: 100 });
        its.nudge(0, 40);
        const stopping = yield* Effect.forkChild(Fiber.interrupt(dragging));
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(stopping);
        assert.deepStrictEqual(its.pressed, ["down 100,100", "up 100,100"]);
        assert.deepStrictEqual(its.at(), { x: 900, y: 740 });
      }),
    );
  });

  it.effect("ends the act that runs when the hands close, holding nothing", () => {
    const its = mouse();
    return Effect.gen(function* () {
      const open = yield* Effect.forkChild(
        Effect.scoped(
          Effect.gen(function* () {
            const { act } = yield* actWith(its.fingers);
            const drag = yield* Effect.forkDetach(act(DRAG));
            yield* Effect.sleep(150);
            assert.deepStrictEqual([...its.held], ["left"]);
            return drag;
          }),
        ),
      );
      yield* TestClock.adjust("1 second");
      const dragging = yield* Fiber.join(open);
      assert.deepStrictEqual([...its.held], []);
      assert.strictEqual((yield* Effect.flip(Fiber.join(dragging))).reason, "failed");
    });
  });

  it.effect("types no line break, which would send what is being written", () =>
    withHands(mouse(), (hands) =>
      Effect.gen(function* () {
        const refused = yield* Effect.flip(hands.act({ _tag: "type", text: "yes\nno" }));
        assert.strictEqual(refused.reason, "failed");
      }),
    ),
  );
});
