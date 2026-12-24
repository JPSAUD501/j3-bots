// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  type ScreenClientFrame,
  type ScreenCommand,
  ScreenCommandId,
  type ScreenMeaning,
  ScreenReplyId,
  type ScreenServerFrame,
} from "@j3-bots/contracts";
import { ARRIVES_MS } from "@j3-bots/desktop-bridge/screenTravel";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import type { HandsAct } from "./hands/hands.ts";
import { makeRun, type RunPorts, type ScreenRun, type Seen, type Spoken } from "./run.ts";
import type { RunView } from "./view.ts";

/** Half the size of the screen, whose own pixels are twice its logical ones. */
const PICTURE: Seen["picture"] = {
  width: 500,
  height: 400,
  jpeg: new Uint8Array([1]),
  bar: null,
};

/** How long each act of the test's hands takes. */
const ACT_MS = 100;
/** How long a request's first act at a point takes: the bot's own pointer comes from the bar first. */
const FIRST_ACT_MS = ARRIVES_MS + ACT_MS;
/** How long of an act is left once it was played, for the pointer to go back. */
const GOES_BACK_MS = 20;
/** How long a mouse the person only moved rests before the bot borrows the pointer. */
const HAND_RESTS_MS = 400;

const click = (x: number, y: number): ScreenCommand => ({
  _tag: "click",
  at: { x, y },
  button: "left",
  times: 1,
  held: [],
  target: null,
});
/** What the person asks in writing. */
const wrote = (text: string) => ({ text, offer: null });
const type = (text: string) => ({ _tag: "type", text }) as const;
const erase = (text: string) => ({ _tag: "erase", text }) as const;
const enter: ScreenCommand = { _tag: "key", held: [], key: "enter" };
/** A frame around a part of the picture, `at` its corner. */
const box = (at: number, text: string | null): ScreenCommand => ({
  _tag: "box",
  area: { from: { x: at, y: at }, to: { x: at + 8, y: at + 8 } },
  text,
});

type Asks = Extract<ScreenClientFrame, { readonly type: "heard" }>;
/** What the bot's own model says the words mean, by name when it is a press; null for no answer yet. */
type Judge = (
  asked: Asks,
) => Exclude<ScreenMeaning["_tag"], "press"> | { readonly press: string } | null;
/** How long that takes. */
const JUDGED_MS = 200;

type Next = Extract<ScreenServerFrame, { readonly type: "reply-end" }>["next"];

/** A run on a screen the test makes up, and what it did there. */
const openRun = Effect.fn("test.openRun")(function* (
  changes: Partial<RunPorts> = {},
  judge: Judge = () => "wait",
) {
  const said: Array<ScreenClientFrame> = [];
  const judged: Array<Asks> = [];
  let names: ReadonlyArray<string> = [];
  const scope = yield* Effect.scope;
  const acts: Array<HandsAct> = [];
  let letGo = 0;
  /** What became of the pointer an act kept. */
  const loans: Array<"back" | "left"> = [];
  let holds = false;
  let view: RunView | null = null;
  const run = yield* makeRun({
    say: (frame) =>
      Effect.suspend(() => {
        // The server readies what judges their words.
        if (frame.type === "hears") return Effect.void;
        if (frame.type !== "heard") {
          said.push(frame);
          return Effect.void;
        }
        judged.push(frame);
        names = frame.names ?? names;
        const its = names;
        return Effect.sleep(JUDGED_MS).pipe(
          Effect.andThen(
            Effect.sync(() => {
              const means = judge(frame);
              if (means === null) return;
              const meaning: ScreenMeaning =
                typeof means === "string"
                  ? { _tag: means }
                  : { _tag: "press", nth: its.indexOf(means.press) };
              run.heard({ type: "judged", id: frame.id, meaning });
            }),
          ),
          Effect.forkIn(scope),
          Effect.asVoid,
        );
      }),
    hands: {
      act: (act, played = () => {}) =>
        Effect.sync(() => void acts.push(act)).pipe(
          Effect.andThen(Effect.sleep(ACT_MS - GOES_BACK_MS)),
          Effect.andThen(Effect.sync(played)),
          Effect.andThen(Effect.sleep(GOES_BACK_MS)),
          Effect.onInterrupt(() => Effect.sync(() => void (letGo += 1))),
        ),
      giveBack: Effect.sync(() => void loans.push("back")),
      leave: Effect.sync(() => void loans.push("left")),
      keeps: Effect.succeed(false),
      holds: Effect.sync(() => holds),
      hearsEscape: true,
      tellsPresses: true,
    },
    screen: () => ({ width: 1000, height: 800 }),
    look: () => Effect.succeed({ picture: { ...PICTURE }, pointer: null }),
    same: () => Effect.succeed(true),
    things: null,
    systemPoint: ({ x, y }) => ({ x: x * 2, y: y * 2 }),
    barAt: () => Effect.succeed(false),
    barKeys: Effect.succeed(false),
    makeRoom: () => Effect.succeed(false),
    giveKeysBack: Effect.void,
    draws: true,
    ownInPictures: false,
    show: (now) => {
      view = now;
    },
    unfinished: () => {},
    leave: () => {},
    unsaid: () => {},
    ...changes,
  });
  let commands = 0;
  let replies = 0;
  run.heard({ type: "ready", account: "Work", hears: { live: "Work", phrases: null } });
  return {
    run,
    said,
    /** What was asked about their words, which `said` leaves out. */
    judged,
    acts,
    letGo: () => letGo,
    loans,
    /** The person presses a button and keeps it down, or lets it go. */
    hold: (on: boolean) => {
      holds = on;
    },
    view: () => {
      assert(view !== null);
      return view;
    },
    /** The last look the run gave, which the test's reply answers. */
    lastLook: () => {
      const last = said.findLast(({ type: kind }) => kind === "looked");
      assert(last?.type === "looked");
      return last;
    },
    /** One whole reply of the server's to the request that runs, and what it says is next. */
    reply: Effect.fn("test.reply")(function* (
      given: ReadonlyArray<ScreenCommand>,
      next: Next = "look",
    ) {
      const request = said.findLast(({ type: kind }) => kind === "request");
      assert(request?.type === "request");
      replies += 1;
      const reply = ScreenReplyId.make(replies);
      run.heard({ type: "reply", request: request.id, reply });
      for (const command of given) {
        commands += 1;
        run.heard({ type: "command", reply, id: ScreenCommandId.make(commands), command });
      }
      run.heard({ type: "reply-end", reply, next });
      yield* TestClock.adjust(0);
    }),
  };
});

const reasons = (frame: Extract<ScreenClientFrame, { readonly outcomes: unknown }>) =>
  frame.outcomes.map(({ outcome }) =>
    outcome._tag === "not-done" ? outcome.reason : outcome._tag,
  );

it.effect("does a request: looks, acts in order where the picture's points are, looks again", () =>
  Effect.gen(function* () {
    const { run, said, acts, view, reply, lastLook } = yield* openRun();
    run.ask(wrote("open the mail"));
    yield* TestClock.adjust(0);
    yield* reply([{ _tag: "doing", text: "Opening the mail" }, click(100, 50), type("hi")]);
    assert.deepStrictEqual(view().phase, { _tag: "working", doing: "Opening the mail" });
    yield* TestClock.adjust(FIRST_ACT_MS + ACT_MS);

    // The middle of the picture's pixel: 201 and 101 on the screen, twice that to the system.
    assert.deepStrictEqual(acts, [
      { _tag: "click", at: { x: 402, y: 202 }, button: "left", times: 1, held: [] },
      { _tag: "type", text: "hi" },
    ]);
    assert.deepStrictEqual(reasons(lastLook()), ["done", "done", "done"]);

    yield* reply([{ _tag: "done", text: "It is open.", leaves: false }], "nothing");
    assert.deepStrictEqual(view().phase, { _tag: "ready" });
    assert.deepStrictEqual(view().balloon, { text: "It is open.", writing: false });
    assert.deepStrictEqual(
      said.map((frame) => frame.type),
      ["request", "looked"],
    );
  }).pipe(Effect.scoped),
);

it.effect("looks again at once after a request the person just wrote", () =>
  Effect.gen(function* () {
    const { run, said, reply } = yield* openRun();
    run.typing(true);
    run.typing(false);
    run.ask(wrote("open it"));
    yield* TestClock.adjust(0);
    yield* reply([click(10, 10)]);
    yield* TestClock.adjust(FIRST_ACT_MS);
    assert.deepStrictEqual(
      said.map((frame) => frame.type),
      ["request", "looked"],
    );
  }).pipe(Effect.scoped),
);

it.effect("gives way to the person mid-act, and looks again once they stop", () =>
  Effect.gen(function* () {
    const { run, said, acts, letGo, view, reply, lastLook } = yield* openRun();
    run.ask(wrote("write to them"));
    yield* TestClock.adjust(0);
    yield* reply([click(10, 10), type("hello")]);
    yield* TestClock.adjust(ARRIVES_MS);
    run.person("used");
    yield* TestClock.adjust(0);
    assert.strictEqual(letGo(), 1);
    assert.deepStrictEqual(view().phase, { _tag: "waiting" });

    yield* TestClock.adjust(600);
    run.person("used");
    yield* TestClock.adjust(600);
    assert.strictEqual(said.length, 1);
    yield* TestClock.adjust(400);
    assert.deepStrictEqual(reasons(lastLook()), ["person", "skipped"]);
    assert.isTrue(lastLook().person);
    assert.strictEqual(acts.length, 1);
    assert.deepStrictEqual(view().phase, { _tag: "working", doing: null });
  }).pipe(Effect.scoped),
);

it.effect("shows where it goes before it acts there, and a press of the person's stops it", () =>
  Effect.gen(function* () {
    const views: Array<RunView> = [];
    const cursor = () => views.at(-1)?.cursor ?? null;
    const { run, acts, reply, lastLook } = yield* openRun({
      show: (view) => void views.push(view),
    });
    run.ask(wrote("press it"));
    yield* TestClock.adjust(0);
    yield* reply([click(100, 50)]);
    assert.deepInclude(cursor(), { from: null, to: { x: 201, y: 101 }, clicked: null });
    yield* TestClock.adjust(ARRIVES_MS - 50);
    run.person("used");
    assert.isTrue(cursor()?.away);
    yield* TestClock.adjust(2_000);
    assert.deepStrictEqual(reasons(lastLook()), ["person"]);
    assert.deepStrictEqual(acts, []);
    assert.isFalse(cursor()?.away);
  }).pipe(Effect.scoped),
);

it.effect("holds an act off while the person only moves the mouse, and plans nothing anew", () =>
  Effect.gen(function* () {
    let compared = 0;
    const { run, said, acts, reply, lastLook } = yield* openRun({
      same: () => Effect.sync(() => (compared += 1) > 0),
    });
    run.ask(wrote("press it"));
    yield* TestClock.adjust(0);
    yield* reply([click(100, 50)]);
    for (let moves = 0; moves < 10; moves++) {
      yield* TestClock.adjust(100);
      run.person("moved");
    }
    yield* TestClock.adjust(HAND_RESTS_MS - 1);
    assert.deepStrictEqual(acts, []);
    yield* TestClock.adjust(1);
    assert.strictEqual(acts.length, 1);
    // What is there may have changed in all that time.
    assert.strictEqual(compared, 2);
    run.person("moved");
    yield* TestClock.adjust(ACT_MS);
    assert.strictEqual(said.length, 2);
    assert.deepStrictEqual(reasons(lastLook()), ["done"]);
    assert.isFalse(lastLook().person);
  }).pipe(Effect.scoped),
);

it.effect("says an act is done when the person comes as the pointer goes back", () =>
  Effect.gen(function* () {
    const { run, reply, lastLook } = yield* openRun();
    run.ask(wrote("send it"));
    yield* TestClock.adjust(0);
    yield* reply([click(10, 10), type("hello")]);
    yield* TestClock.adjust(FIRST_ACT_MS - GOES_BACK_MS / 2);
    run.person("used");
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(reasons(lastLook()), ["done", "person"]);
    assert.isTrue(lastLook().person);
  }).pipe(Effect.scoped),
);

it.effect("checks the place of a click that comes after a move elsewhere, on every system", () =>
  Effect.gen(function* () {
    let same = true;
    const { run, reply, lastLook } = yield* openRun({
      ownInPictures: true,
      same: () => Effect.sync(() => same),
    });
    run.ask(wrote("open the menu and pick it"));
    yield* TestClock.adjust(0);
    yield* reply([{ _tag: "move", at: { x: 10, y: 10 } }, click(300, 300)]);
    same = false;
    yield* TestClock.adjust(2_000);
    assert.deepStrictEqual(reasons(lastLook()), ["done", "changed"]);
  }).pipe(Effect.scoped),
);

it.effect("waits while the person holds a button, and needs no new look for it", () =>
  Effect.gen(function* () {
    const { run, said, acts, hold, view, reply } = yield* openRun();
    run.ask(wrote("press it"));
    yield* TestClock.adjust(0);
    hold(true);
    yield* reply([click(10, 10)]);
    yield* TestClock.adjust(5_000);
    assert.deepStrictEqual(view().phase, { _tag: "waiting" });
    hold(false);
    yield* TestClock.adjust(100 + FIRST_ACT_MS);
    assert.strictEqual(acts.length, 1);
    assert.deepStrictEqual(
      said.map((frame) => frame.type),
      ["request", "looked"],
    );
  }).pipe(Effect.scoped),
);

it.effect("gives the pointer back to a person who moves it, and leaves it where they press", () =>
  Effect.gen(function* () {
    const { run, loans, reply, lastLook } = yield* openRun();
    const over: ScreenCommand = { _tag: "move", at: { x: 10, y: 10 } };
    run.ask(wrote("what is that?"));
    yield* TestClock.adjust(0);
    yield* reply([over]);
    yield* TestClock.adjust(FIRST_ACT_MS);
    assert.deepStrictEqual(loans, []);
    assert.isFalse(lastLook().person);
    run.person("moved");
    yield* reply([over]);
    yield* TestClock.adjust(1_000 + ACT_MS);
    run.person("used");
    yield* reply([over]);
    yield* TestClock.adjust(2_000);
    assert.deepStrictEqual(loans, ["back", "left"]);
    yield* reply([over]);
    yield* TestClock.adjust(ACT_MS);
    yield* reply([{ _tag: "done", text: null, leaves: false }], "nothing");
    assert.deepStrictEqual(loans, ["back", "left", "back"]);
  }).pipe(Effect.scoped),
);

it.effect("says where its own pointer rests on a picture that shows it", () =>
  Effect.gen(function* () {
    const { run, reply, lastLook } = yield* openRun({ ownInPictures: true });
    run.ask(wrote("press it"));
    yield* TestClock.adjust(0);
    yield* reply([click(100, 50)]);
    yield* TestClock.adjust(2_000);
    assert.deepStrictEqual(lastLook().picture?.own, { x: 100, y: 50 });
  }).pipe(Effect.scoped),
);

it.effect("checks a place again once the person stirred, and types only after a click there", () =>
  Effect.gen(function* () {
    let same = true;
    const { run, said, acts, view, reply, lastLook } = yield* openRun({
      same: () => Effect.sync(() => same),
    });
    run.ask(wrote("write to them"));
    yield* TestClock.adjust(0);
    run.person("stirred");
    yield* reply([click(10, 10), type("hello")]);
    assert.deepStrictEqual(view().phase, { _tag: "waiting" });
    assert.deepStrictEqual(acts, []);
    yield* TestClock.adjust(1_000 + FIRST_ACT_MS + ACT_MS);
    assert.deepStrictEqual(reasons(lastLook()), ["done", "done"]);

    run.person("stirred");
    yield* reply([type("more")]);
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(reasons(lastLook()), ["person"]);

    same = false;
    run.person("stirred");
    yield* reply([click(10, 10)]);
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(reasons(lastLook()), ["changed"]);
    assert.strictEqual(acts.length, 2);
    assert.strictEqual(said.length, 4);
  }).pipe(Effect.scoped),
);

it.effect("keeps what it pointed at for a while when the person only stirs", () =>
  Effect.gen(function* () {
    const { run, view, reply } = yield* openRun();
    run.ask(wrote("where is it?"));
    yield* TestClock.adjust(0);
    yield* reply([box(1, null), { _tag: "done", text: "Here.", leaves: false }], "nothing");
    run.person("stirred");
    yield* TestClock.adjust(5_000);
    assert.strictEqual(view().marks.length, 1);
    yield* TestClock.adjust(5_000);
    assert.deepStrictEqual(view().marks, []);
  }).pipe(Effect.scoped),
);

it.effect(
  "is at a request from the first it shows of it, though a frame of the last one is up",
  () =>
    Effect.gen(function* () {
      const views: Array<RunView> = [];
      const { run, reply } = yield* openRun({ show: (view) => void views.push(view) });
      run.ask(wrote("where is it?"));
      yield* TestClock.adjust(0);
      yield* reply([box(1, null), { _tag: "done", text: "Here.", leaves: false }], "nothing");
      assert.strictEqual(views.at(-1)?.marks.length, 1);
      const before = views.length;
      run.ask(wrote("open it"));
      // Whoever handed it over is told by this one whether the bot began.
      assert.deepInclude(views[before], { phase: { _tag: "working", doing: null }, marks: [] });
    }).pipe(Effect.scoped),
);

it.effect("lets a note be read before the act it tells of, then takes it away", () =>
  Effect.gen(function* () {
    const { run, acts, view, reply } = yield* openRun();
    run.ask(wrote("send it"));
    yield* TestClock.adjust(0);
    yield* reply([box(10, "This sends it"), click(14, 14)]);
    yield* TestClock.adjust(500);
    assert.isNull(view().cursor);
    yield* TestClock.adjust(1_300);
    assert.strictEqual(acts.length, 1);
    yield* TestClock.adjust(2_000);
    assert.deepStrictEqual(view().marks, []);
  }).pipe(Effect.scoped),
);

it.effect("has the frames of a new reply take the place of the last one's", () =>
  Effect.gen(function* () {
    const { run, view, reply } = yield* openRun();
    const notes = () => view().marks.map(({ text }) => text);
    run.ask(wrote("show me around"));
    yield* TestClock.adjust(0);
    yield* reply([box(10, "Your mail"), box(100, "Your files")]);
    assert.deepStrictEqual(notes(), ["Your mail", "Your files"]);
    yield* reply([box(200, "Your calendar")]);
    assert.deepStrictEqual(notes(), ["Your calendar"]);
  }).pipe(Effect.scoped),
);

const HERE: ScreenCommand = {
  _tag: "draw",
  shape: { _tag: "text", at: { x: 10, y: 10 }, text: "Here" },
  pen: { color: null, weight: "normal" },
};

it.effect(
  "keeps what it draws from one request to the next, until the person uses the screen",
  () =>
    Effect.gen(function* () {
      const { run, view, reply, said } = yield* openRun();
      const done: ScreenCommand = { _tag: "done", text: null, leaves: false };
      run.ask(wrote("draw it"));
      yield* TestClock.adjust(0);
      yield* reply([HERE, HERE, done], "nothing");
      run.person("stirred");
      yield* TestClock.adjust(20_000);
      run.ask(wrote("and another"));
      yield* TestClock.adjust(0);
      assert.isTrue(said.some((frame) => frame.type === "request" && frame.drawn));
      yield* reply([HERE, done], "nothing");
      assert.strictEqual(view().drawing.length, 3);
      run.person("used");
      assert.deepStrictEqual(view().drawing, []);
    }).pipe(Effect.scoped),
);

it.effect("leaves nothing drawn over a page it scrolls", () =>
  Effect.gen(function* () {
    const { run, acts, view, reply } = yield* openRun();
    run.ask(wrote("read it to the end"));
    yield* TestClock.adjust(0);
    const scroll: ScreenCommand = {
      _tag: "scroll",
      at: { x: 50, y: 50 },
      direction: "down",
      steps: 3,
    };
    yield* reply([box(10, "The price is here"), scroll]);
    yield* TestClock.adjust(1_400);
    assert.strictEqual(view().marks.length, 1);
    yield* TestClock.adjust(200);
    assert.isNotNull(view().cursor);
    assert.deepStrictEqual(view().marks, []);
    yield* TestClock.adjust(ARRIVES_MS);
    assert.strictEqual(acts.length, 1);
  }).pipe(Effect.scoped),
);

it.effect("waits until the person says the step it shows is done, then looks", () =>
  Effect.gen(function* () {
    const { run, said, view, reply, lastLook } = yield* openRun();
    run.ask(wrote("teach me"));
    yield* TestClock.adjust(0);
    yield* reply([box(10, "Select it and press here"), { _tag: "wait-user" }]);
    run.person("used");
    yield* TestClock.adjust(60_000);
    const { phase, marks } = view();
    assert(phase._tag === "yours" && marks[0] !== undefined);
    assert.strictEqual(phase.told, "Select it and press here");
    assert.deepStrictEqual(marks[0].part, phase.about);
    assert.strictEqual(said.length, 1);

    run.did();
    yield* TestClock.adjust(1_000);
    assert.isTrue(lastLook().person);
    assert.deepStrictEqual(view().marks, []);
  }).pipe(Effect.scoped),
);

it.effect("asks beside the box right before the question, with its words, and nowhere else", () =>
  Effect.gen(function* () {
    const { run, view, reply } = yield* openRun();
    const question: ScreenCommand = { _tag: "ask", text: "Send it?" };
    run.ask(wrote("send it"));
    yield* TestClock.adjust(0);
    yield* reply([box(10, "It goes to 212 people"), question]);
    const { phase, marks } = view();
    assert(phase._tag === "asking" && marks[0] !== undefined);
    assert.strictEqual(phase.told, "It goes to 212 people");
    assert.deepStrictEqual(marks[0].part, phase.about);
    // The question says the words: they are not beside it a second time.
    assert.isNull(marks[0].text);
    run.answer(true);
    yield* TestClock.adjust(0);
    assert.deepStrictEqual(view().marks, []);

    yield* reply([box(10, "It goes to 212 people"), { _tag: "doing", text: "Sending" }, question]);
    assert.deepInclude(view().phase, { _tag: "asking", told: null, about: null });
  }).pipe(Effect.scoped),
);

it.effect("lets the person move the pointer while it types", () =>
  Effect.gen(function* () {
    const { run, reply, lastLook } = yield* openRun();
    run.ask(wrote("write"));
    yield* TestClock.adjust(0);
    yield* reply([type("hello")]);
    run.person("moved");
    yield* TestClock.adjust(2_000);
    assert.deepStrictEqual(reasons(lastLook()), ["done"]);
    assert.isFalse(lastLook().person);
  }).pipe(Effect.scoped),
);

it.effect("does not use a place that changed since the picture, or one of the app's own", () =>
  Effect.gen(function* () {
    let same = false;
    const { run, acts, reply, lastLook } = yield* openRun({
      same: () => Effect.sync(() => same),
      barAt: (spots) => Effect.succeed(spots.some(({ x }) => x > 900)),
    });
    run.ask(wrote("press it"));
    yield* TestClock.adjust(0);
    yield* reply([click(10, 10), click(20, 20)]);
    assert.deepStrictEqual(reasons(lastLook()), ["changed", "skipped"]);

    same = true;
    yield* reply([click(480, 10)]);
    assert.deepStrictEqual(reasons(lastLook()), ["own-bar"]);
    assert.deepStrictEqual(acts, []);
  }).pipe(Effect.scoped),
);

it.effect("does what comes after a question only when the person says yes", () =>
  Effect.gen(function* () {
    const { run, acts, view, reply, lastLook } = yield* openRun();
    const question: ScreenCommand = { _tag: "ask", text: "Send it?" };
    run.ask(wrote("send it"));
    yield* TestClock.adjust(0);
    yield* reply([question, click(5, 5)]);
    assert.deepStrictEqual(view().phase, {
      _tag: "asking",
      text: "Send it?",
      told: null,
      about: null,
    });
    run.answer(false);
    yield* TestClock.adjust(0);
    assert.deepStrictEqual(reasons(lastLook()), ["answered", "skipped"]);
    assert.deepStrictEqual(acts, []);

    yield* reply([question, click(5, 5)]);
    run.answer(true);
    // Their hand comes to rest after it pressed Yes, with the arrow there already.
    yield* TestClock.adjust(200);
    run.person("moved");
    assert.isNotNull(view().cursor);
    yield* TestClock.adjust(HAND_RESTS_MS - 1);
    assert.strictEqual(acts.length, 0);
    yield* TestClock.adjust(1);
    assert.strictEqual(acts.length, 1);
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(reasons(lastLook()), ["answered", "done"]);

    // The person changed something before they agreed: the bot looks at it first.
    yield* reply([question, click(5, 5)]);
    run.person("used");
    run.answer(true);
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(reasons(lastLook()), ["answered", "skipped"]);
    assert.isTrue(lastLook().person);
    assert.strictEqual(acts.length, 1);
  }).pipe(Effect.scoped),
);

it.effect("asks and shows nothing about a screen the person has used since the picture", () =>
  Effect.gen(function* () {
    const { run, view, reply, lastLook } = yield* openRun();
    run.ask(wrote("send it"));
    yield* TestClock.adjust(0);
    run.person("used");
    yield* reply([box(10, "It goes to 212 people"), { _tag: "ask", text: "Send it?" }]);
    assert.strictEqual(view().phase._tag, "waiting");
    assert.deepStrictEqual(view().marks, []);
    assert.deepStrictEqual(view().balloon, { text: "It goes to 212 people", writing: false });
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(reasons(lastLook()), ["done", "person"]);
  }).pipe(Effect.scoped),
);

it.effect("takes away what showed of a line that never came whole", () =>
  Effect.gen(function* () {
    const { run, said, view, reply } = yield* openRun();
    run.ask(wrote("where is it?"));
    yield* TestClock.adjust(0);
    const request = said[0];
    assert(request?.type === "request");
    const cut = ScreenReplyId.make(100);
    const id = ScreenCommandId.make(100);
    run.heard({ type: "reply", request: request.id, reply: cut });
    const area = { from: { x: 1, y: 1 }, to: { x: 9, y: 9 } };
    run.heard({ type: "frame", reply: cut, id, area });
    yield* TestClock.adjust(0);
    assert.strictEqual(view().marks.length, 1);
    yield* reply([{ _tag: "doing", text: "Looking" }]);
    assert.deepStrictEqual(view().marks, []);
  }).pipe(Effect.scoped),
);

it.effect("checks the place of a yes where its own frame was in the pictures", () =>
  Effect.gen(function* () {
    let same = false;
    const { run, acts, reply, lastLook } = yield* openRun({
      ownInPictures: true,
      same: () => Effect.sync(() => same),
    });
    const sends: ReadonlyArray<ScreenCommand> = [
      box(10, "To 212 people"),
      { _tag: "ask", text: "Send it?" },
      click(14, 14),
    ];
    run.ask(wrote("send it"));
    yield* TestClock.adjust(0);
    yield* reply(sends);
    run.answer(true);
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(reasons(lastLook()), ["done", "answered", "changed"]);

    same = true;
    yield* reply(sends);
    run.person("stirred");
    run.answer(true);
    yield* TestClock.adjust(2_000);
    assert.deepStrictEqual(reasons(lastLook()), ["done", "answered", "done"]);
    assert.strictEqual(acts.length, 1);
  }).pipe(Effect.scoped),
);

it.effect("goes to where a click is, whatever the reply before it was about to click", () =>
  Effect.gen(function* () {
    const { run, said, view, acts } = yield* openRun();
    const id = ScreenCommandId.make(1);
    run.spoken({ _tag: "begins", live: true });
    run.spoken({ _tag: "piece", text: "Open the orders", behind: 0 });
    yield* TestClock.adjust(5_000);
    const asked = said.findLast(({ type: kind }) => kind === "request");
    assert(asked?.type === "request");
    const [first, second] = [ScreenReplyId.make(1), ScreenReplyId.make(2)];
    run.heard({ type: "reply", request: asked.id, reply: first });
    run.heard({ type: "aim", reply: first, id, at: { x: 10, y: 10 } });
    yield* TestClock.adjust(500);
    assert.deepStrictEqual(view().cursor?.to, { x: 21, y: 21 });
    run.spoken({ _tag: "piece", text: " no, wait, the customers", behind: 0 });
    yield* TestClock.adjust(5_000);
    run.heard({ type: "reply", request: asked.id, reply: second });
    run.heard({ type: "command", reply: second, id, command: click(200, 200) });
    yield* TestClock.adjust(0);
    assert.deepStrictEqual(view().cursor?.to, { x: 401, y: 401 });
    assert.strictEqual(acts.length, 0);
    yield* TestClock.adjust(2_000);
    assert.strictEqual(acts.length, 1);
  }).pipe(Effect.scoped),
);

it.effect("finishes a request whose frame could not be drawn", () =>
  Effect.gen(function* () {
    const { run, said, view, reply } = yield* openRun({ draws: false });
    run.ask(wrote("where is it?"));
    yield* TestClock.adjust(0);
    yield* reply([box(1, null), { _tag: "done", text: "On the left.", leaves: false }], "nothing");
    assert.deepStrictEqual(view().phase, { _tag: "ready" });
    assert.deepStrictEqual(view().balloon, { text: "On the left.", writing: false });
    assert.strictEqual(said.length, 1);
  }).pipe(Effect.scoped),
);

it.effect("leaves the bar its keys when the person takes to it while an act waits for them", () =>
  Effect.gen(function* () {
    let taken = 0;
    const { run, acts, reply, lastLook } = yield* openRun({
      makeRoom: () => Effect.sync(() => void (taken += 1)).pipe(Effect.as(false)),
    });
    run.ask(wrote("press it"));
    yield* TestClock.adjust(0);
    run.person("stirred");
    yield* reply([click(10, 10)]);
    yield* TestClock.adjust(500);
    run.typing(true);
    yield* TestClock.adjust(2_000);
    run.typing(false);
    yield* TestClock.adjust(2_000);
    assert.deepStrictEqual(reasons(lastLook()), ["person"]);
    assert.strictEqual(taken, 0);
    assert.deepStrictEqual(acts, []);
  }).pipe(Effect.scoped),
);

it.effect("leaves what it is at for a new request, and says how far it got", () =>
  Effect.gen(function* () {
    const { run, said, letGo, reply } = yield* openRun();
    run.ask(wrote("the first"));
    yield* TestClock.adjust(0);
    yield* reply([click(1, 1), click(2, 2)]);
    yield* TestClock.adjust(ARRIVES_MS);
    run.ask(wrote("the second"));
    yield* TestClock.adjust(0);
    assert.strictEqual(letGo(), 1);
    const last = said.at(-1);
    assert(last?.type === "request");
    assert.deepStrictEqual(last.wish, { _tag: "written", ...wrote("the second") });
    assert.deepStrictEqual(reasons(last), ["stopped", "skipped"]);
  }).pipe(Effect.scoped),
);

it.effect("stops at once when the person does, and does nothing that still comes", () =>
  Effect.gen(function* () {
    const { run, said, acts, letGo, view, reply } = yield* openRun();
    run.ask(wrote("go"));
    yield* TestClock.adjust(0);
    yield* reply([click(1, 1), click(2, 2)]);
    yield* TestClock.adjust(ARRIVES_MS);
    run.person("escaped");
    yield* TestClock.adjust(0);
    assert.strictEqual(letGo(), 1);
    assert.deepStrictEqual(view().phase, { _tag: "stopped" });
    assert.strictEqual(said.at(-1)?.type, "stop");
    yield* reply([click(3, 3)]);
    yield* TestClock.adjust(1_000);
    assert.strictEqual(acts.length, 1);
  }).pipe(Effect.scoped),
);

it.effect("uses nothing while the person writes in the bar, and looks again after", () =>
  Effect.gen(function* () {
    const { run, acts, reply, lastLook } = yield* openRun();
    run.ask(wrote("go"));
    yield* TestClock.adjust(0);
    run.typing(true);
    yield* reply([type("hello")]);
    yield* TestClock.adjust(5_000);
    assert.strictEqual(acts.length, 0);
    run.typing(false);
    // They may have left the keys in another window.
    yield* TestClock.adjust(1_000);
    assert.strictEqual(acts.length, 0);
    assert.isTrue(lastLook().person);
    yield* reply([type("hello")]);
    yield* TestClock.adjust(0);
    assert.strictEqual(acts.length, 1);
  }).pipe(Effect.scoped),
);

/** Has the run hear `words` now, as a live voice gives them. */
const hears = (run: ScreenRun, words: string) =>
  run.spoken({ _tag: "piece", text: words, behind: 0 });
const listens: Spoken = { _tag: "begins", live: true };
/** How long after its last words a person has stopped. */
const STOPS_MS = 600;
/** A screen that stays as it is. */
const still = () => Effect.succeed({ picture: PICTURE, pointer: null });
const ORDERS = { press: "Orders" };
const CUSTOMERS = { press: "Customers" };
/** Judges by the first of these that what was said ends with. */
const byEnd =
  (ends: Readonly<Record<string, ReturnType<Judge>>>): Judge =>
  ({ said }) =>
    Object.entries(ends).find(([end]) => said.endsWith(end))?.[1] ?? "wait";

it.effect(
  "asks for what is said while it is, and shows nothing of it until the bot does something",
  () =>
    Effect.gen(function* () {
      const { run, said, acts, view, reply } = yield* openRun();
      run.spoken(listens);
      run.heard({
        type: "names",
        picture: 1,
        names: ["Orders", "Customers"].map((name) => ({ name, at: null })),
        whole: true,
      });
      hears(run, "Open the");
      yield* TestClock.adjust(0);
      assert.isUndefined(said.find(({ type }) => type === "request"));
      hears(run, " orders");
      yield* TestClock.adjust(0);
      const request = said.at(-1);
      assert(request?.type === "request");
      assert.deepStrictEqual(request.wish, {
        _tag: "said",
        text: "Open the orders",
        over: false,
        since: null,
      });
      assert.deepStrictEqual(view().phase, { _tag: "ready" });
      yield* reply([click(10, 10)]);
      assert.deepStrictEqual(view().phase, { _tag: "working", doing: null });
      yield* TestClock.adjust(FIRST_ACT_MS);
      assert.strictEqual(acts.length, 1);
    }).pipe(Effect.scoped),
);

/** What is on the first picture, the model having said where. */
const named = (picture: number): ScreenServerFrame => ({
  type: "names",
  picture,
  names: [
    { name: "Orders", at: { x: 100, y: 50 } },
    { name: "Customers", at: { x: 200, y: 50 } },
  ],
  whole: true,
});

it.effect("presses by itself what is said whole, once, and has the bot see what came of it", () =>
  Effect.gen(function* () {
    const { run, said, acts, view } = yield* openRun({ look: still }, byEnd({ orders: ORDERS }));
    run.spoken(listens);
    yield* TestClock.adjust(0);
    run.heard(named(1));
    hears(run, "Open the orders");
    // The arrow is on its way while the words are judged.
    assert.deepStrictEqual(view().cursor?.to, { x: 201, y: 101 });
    yield* TestClock.adjust(FIRST_ACT_MS);
    assert.strictEqual(acts.length, 1);
    hears(run, " and");
    yield* TestClock.adjust(STOPS_MS + 2 * FIRST_ACT_MS);
    assert.strictEqual(acts.length, 1);
    const request = said.findLast(({ type }) => type === "request");
    assert(request?.type === "request");
    assert.deepStrictEqual(request.pressed, { name: "Orders", at: { x: 100, y: 50 } });
  }).pipe(Effect.scoped),
);

it.effect("takes a yes said aloud to its question, and nothing said before it", () =>
  Effect.gen(function* () {
    const { run, acts, view, reply, lastLook } = yield* openRun({}, ({ moment, said }) =>
      moment._tag === "question" && said.startsWith("Yes") ? "yes" : "wait",
    );
    const question: ScreenCommand = { _tag: "ask", text: "Delete the order?" };
    run.spoken(listens);
    run.spoken({ _tag: "voiced", behind: 0 });
    hears(run, "Delete the order");
    yield* TestClock.adjust(0);
    yield* reply([question, click(5, 5)]);
    // The last of what they said before it, which comes late.
    hears(run, " okay");
    yield* TestClock.adjust(3_000);
    run.spoken({ _tag: "piece", text: " Yes, I am sure.", behind: 4_000 });
    yield* TestClock.adjust(3_000);
    assert.strictEqual(view().phase._tag, "asking");

    run.spoken({ _tag: "voiced", behind: 0 });
    yield* TestClock.adjust(1_000);
    hears(run, " Yes, go");
    yield* TestClock.adjust(200);
    assert.strictEqual(view().phase._tag, "asking");
    hears(run, " ahead.");
    yield* TestClock.adjust(400 + 2 * FIRST_ACT_MS);
    assert.strictEqual(acts.length, 1);
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(reasons(lastLook()), ["answered", "done"]);
    assert.strictEqual(lastLook().said?.text, "Delete the order okay Yes, I am sure.");
  }).pipe(Effect.scoped),
);

it.effect("tells the bot all that was asked when it presses after the bot was told", () =>
  Effect.gen(function* () {
    const { run, said, acts, reply } = yield* openRun({}, byEnd({ "make one": ORDERS }));
    run.spoken(listens);
    yield* TestClock.adjust(0);
    hears(run, "Open the orders and make one");
    yield* TestClock.adjust(STOPS_MS);
    // What is on the screen is known only now, with the bot asked already.
    run.heard(named(2));
    yield* TestClock.adjust(STOPS_MS + JUDGED_MS + FIRST_ACT_MS);
    assert.strictEqual(acts.length, 1);
    const request = said.at(-1);
    assert(request?.type === "request" && request.wish._tag === "said");
    assert.strictEqual(request.wish.text, "Open the orders and make one");
    assert.strictEqual(request.pressed?.name, "Orders");

    // What they say next leaves alone what the bot is writing.
    yield* reply([type("Hello there")]);
    hears(run, ". Call it Ada");
    yield* TestClock.adjust(ACT_MS + STOPS_MS);
    assert.deepStrictEqual(acts.at(-1), { _tag: "type", text: "Hello there" });
    const looked = said.findLast(({ type: kind }) => kind === "looked");
    assert(looked?.type === "looked");
    assert.deepStrictEqual(reasons(looked), ["done"]);
  }).pipe(Effect.scoped),
);

it.effect(
  "presses nothing by itself on a screen whose names are still those of the one before",
  () =>
    Effect.gen(function* () {
      let shown = { ...PICTURE };
      const { run, said, acts } = yield* openRun(
        { look: () => Effect.succeed({ picture: shown, pointer: null }) },
        byEnd({ orders: ORDERS, customers: CUSTOMERS }),
      );
      run.spoken(listens);
      yield* TestClock.adjust(0);
      run.heard(named(1));
      hears(run, "Open the orders");
      shown = { ...PICTURE };
      yield* TestClock.adjust(FIRST_ACT_MS);
      assert.strictEqual(acts.length, 1);
      hears(run, ". Open the customers");
      yield* TestClock.adjust(ARRIVES_MS);
      assert.strictEqual(acts.length, 1);
      const last = said.findLast(({ type }) => type === "looked" || type === "request");
      assert(last?.type === "request");
      run.heard(named(2));
      yield* TestClock.adjust(JUDGED_MS + FIRST_ACT_MS);
      assert.strictEqual(acts.length, 2);
    }).pipe(Effect.scoped),
);

it.effect("presses nothing by itself when they go on to say something else", () =>
  Effect.gen(function* () {
    const { run, said, acts } = yield* openRun(
      { look: still },
      byEnd({ orders: ORDERS, yesterday: "other" }),
    );
    run.spoken(listens);
    yield* TestClock.adjust(0);
    run.heard(named(1));
    hears(run, "Open the orders");
    yield* TestClock.adjust(ARRIVES_MS - 50);
    hears(run, " of yesterday");
    yield* TestClock.adjust(STOPS_MS + FIRST_ACT_MS);
    assert.deepStrictEqual(acts, []);
    const request = said.findLast(({ type }) => type === "request");
    assert(request?.type === "request");
    assert.isNull(request.pressed);
  }).pipe(Effect.scoped),
);

it.effect(
  "waits with a press while what they go on to say is unclear, and does it once it is not",
  () =>
    Effect.gen(function* () {
      const { run, acts } = yield* openRun(
        { look: still },
        byEnd({ orders: ORDERS, left: ORDERS }),
      );
      run.spoken(listens);
      yield* TestClock.adjust(0);
      run.heard(named(1));
      hears(run, "Open the orders");
      yield* TestClock.adjust(100);
      hears(run, ", there on the");
      yield* TestClock.adjust(STOPS_MS - 100);
      assert.deepStrictEqual(acts, []);
      hears(run, " left");
      yield* TestClock.adjust(JUDGED_MS + FIRST_ACT_MS);
      assert.strictEqual(acts.length, 1);
    }).pipe(Effect.scoped),
);

it.effect("presses what they correct themselves to, and nothing once they take it back", () =>
  Effect.gen(function* () {
    for (const [more, meaning, at] of [
      [", no, customers", CUSTOMERS, { x: 802, y: 202 }],
      [", please, no", "stop", null],
    ] as const) {
      const { run, acts } = yield* openRun(
        { look: still },
        byEnd({ orders: ORDERS, [more]: meaning }),
      );
      run.spoken(listens);
      yield* TestClock.adjust(0);
      run.heard(named(1));
      hears(run, "Open the orders");
      yield* TestClock.adjust(100);
      hears(run, more);
      yield* TestClock.adjust(STOPS_MS + 2 * FIRST_ACT_MS);
      assert.deepStrictEqual(
        acts.map((act) => (act._tag === "click" ? act.at : null)),
        at === null ? [] : [at],
      );
    }
  }).pipe(Effect.scoped),
);

it.effect("presses nothing they took back before that could be judged", () =>
  Effect.gen(function* () {
    const { run, acts } = yield* openRun(
      { look: still },
      byEnd({ orders: ORDERS, please: ORDERS, wait: "stop" }),
    );
    run.spoken(listens);
    yield* TestClock.adjust(0);
    run.heard(named(1));
    hears(run, "Open the orders");
    yield* TestClock.adjust(ARRIVES_MS - JUDGED_MS / 2);
    hears(run, " please");
    yield* TestClock.adjust(0);
    // As many as can be are being judged.
    hears(run, ". No, wait");
    yield* TestClock.adjust(STOPS_MS + 2 * FIRST_ACT_MS);
    assert.deepStrictEqual(acts, []);
  }).pipe(Effect.scoped),
);

it.effect("leaves no trace of talk that asked nothing, and asks with what comes after it", () =>
  Effect.gen(function* () {
    const views: Array<RunView["phase"]> = [];
    const { run, said, reply, lastLook } = yield* openRun({
      show: ({ phase }) => void views.push(phase),
    });
    views.length = 0;
    run.spoken(listens);
    hears(run, "Honey, I am home");
    yield* TestClock.adjust(0);
    yield* reply([], "words");
    assert.strictEqual(said.filter(({ type }) => type === "looked").length, 0);
    yield* TestClock.adjust(STOPS_MS);
    assert.deepStrictEqual(lastLook().said, { text: "Honey, I am home", over: true, since: null });
    yield* reply([], "nothing");
    assert.isTrue(views.every(({ _tag }) => _tag === "ready"));

    hears(run, " Close it");
    yield* TestClock.adjust(STOPS_MS);
    const next = said.findLast(({ type }) => type === "request");
    assert(next?.type === "request");
    assert.deepStrictEqual(next.wish, { _tag: "said", text: "Close it", over: true, since: null });
  }).pipe(Effect.scoped),
);

it.effect("asks anew with what was said just as the bot ended the request before", () =>
  Effect.gen(function* () {
    const { run, said } = yield* openRun({}, byEnd({ "the customers": "stop" }));
    run.spoken(listens);
    hears(run, "Open the orders.");
    yield* TestClock.adjust(STOPS_MS);
    const request = said.at(-1);
    assert(request?.type === "request");
    const reply = ScreenReplyId.make(1);
    run.heard({ type: "reply", request: request.id, reply });
    hears(run, " No, the customers");
    yield* TestClock.adjust(JUDGED_MS);
    assert.strictEqual(said.at(-1)?.type, "looked");
    // On its way since before that look.
    run.heard({ type: "reply-end", reply, next: "nothing" });
    yield* TestClock.adjust(STOPS_MS);
    const next = said.findLast(({ type }) => type === "request");
    assert(next?.type === "request");
    assert.deepStrictEqual(next.wish, {
      _tag: "said",
      text: "No, the customers",
      over: false,
      since: null,
    });
  }).pipe(Effect.scoped),
);

it.effect("stops an act whose request was taken back, and says what was said instead", () =>
  Effect.gen(function* () {
    const { run, acts, reply, lastLook } = yield* openRun({}, byEnd({ "No,": "stop" }));
    run.spoken(listens);
    hears(run, "Open the orders.");
    yield* TestClock.adjust(0);
    yield* reply([click(10, 10), click(20, 20)]);
    yield* TestClock.adjust(ARRIVES_MS - JUDGED_MS - 50);
    hears(run, " No,");
    yield* TestClock.adjust(JUDGED_MS);
    assert.deepStrictEqual(acts, []);
    assert.deepStrictEqual(reasons(lastLook()), ["said", "skipped"]);
    assert.deepStrictEqual(lastLook().said, {
      text: "Open the orders. No,",
      over: false,
      since: null,
    });
  }).pipe(Effect.scoped),
);

it.effect("types while the person still speaks, and takes back only what it typed itself", () =>
  Effect.gen(function* () {
    const { run, acts, reply, lastLook } = yield* openRun();
    run.spoken(listens);
    hears(run, "Write hello to Lia");
    yield* TestClock.adjust(0);
    yield* reply([type("hello"), type(" Lia")]);
    yield* TestClock.adjust(2 * ACT_MS);
    assert.strictEqual(acts.length, 2);
    hears(run, " no, to Ana");
    yield* reply([erase("Lia"), type("Ana")]);
    yield* TestClock.adjust(2 * ACT_MS);
    assert.deepStrictEqual(acts.slice(2), [erase("Lia"), type("Ana")]);
    run.person("used");
    yield* TestClock.adjust(STOPS_MS);
    yield* reply([erase("Ana")]);
    yield* TestClock.adjust(STOPS_MS);
    assert.deepStrictEqual(reasons(lastLook()), ["not-typed"]);
  }).pipe(Effect.scoped),
);

it.effect("sends while the person still speaks, unless what they said since takes it back", () =>
  Effect.gen(function* () {
    const { run, acts, reply, lastLook } = yield* openRun({}, byEnd({ "No,": "stop" }));
    run.spoken(listens);
    hears(run, "Send it to Ana and");
    yield* TestClock.adjust(0);
    yield* reply([enter]);
    yield* TestClock.adjust(ACT_MS);
    assert.deepStrictEqual(acts, [enter]);
    hears(run, " No,");
    yield* reply([enter]);
    yield* TestClock.adjust(2 * JUDGED_MS);
    assert.deepStrictEqual(acts, [enter]);
    assert.deepStrictEqual(reasons(lastLook()), ["said"]);
  }).pipe(Effect.scoped),
);

it.effect("sends nothing after words that could not be judged, until the bot was told them", () =>
  Effect.gen(function* () {
    const { run, acts, reply, lastLook } = yield* openRun({}, () => "unknown");
    run.spoken(listens);
    hears(run, "Send it to Ana");
    yield* TestClock.adjust(0);
    hears(run, " No, don't");
    yield* reply([enter]);
    yield* TestClock.adjust(2 * JUDGED_MS);
    assert.deepStrictEqual(acts, []);
    assert.deepStrictEqual(reasons(lastLook()), ["said"]);
    assert.strictEqual(lastLook().said?.text, "Send it to Ana No, don't");
    yield* reply([enter]);
    yield* TestClock.adjust(ACT_MS);
    assert.deepStrictEqual(acts, [enter]);
  }).pipe(Effect.scoped),
);

it.effect(
  "goes on with what was written while the person talks, and tells the bot of it after",
  () =>
    Effect.gen(function* () {
      const { run, acts, letGo, reply, lastLook } = yield* openRun();
      run.spoken(listens);
      run.ask(wrote("write to them"));
      yield* TestClock.adjust(0);
      yield* reply([click(10, 10), type("hello")]);
      hears(run, "and sign it with my name");
      yield* TestClock.adjust(FIRST_ACT_MS + ACT_MS);
      assert.strictEqual(letGo(), 0);
      assert.strictEqual(acts.length, 2);
      assert.strictEqual(lastLook().said?.text, "and sign it with my name");
      yield* reply([type("Lia")]);
      hears(run, "what was I saying");
      yield* TestClock.adjust(ACT_MS);
      assert.strictEqual(acts.length, 3);
    }).pipe(Effect.scoped),
);

it.effect("takes what says more than a yes to a question for more to know", () =>
  Effect.gen(function* () {
    const { run, said, view, reply, lastLook } = yield* openRun(
      {},
      byEnd({ "the other one": "other" }),
    );
    run.spoken(listens);
    hears(run, "Delete the order");
    yield* TestClock.adjust(0);
    yield* reply([{ _tag: "ask", text: "Delete it?" }, click(5, 5)]);
    // The end of what they were saying as it went up.
    hears(run, " please");
    yield* TestClock.adjust(10_000);
    assert.strictEqual(view().phase._tag, "asking");
    hears(run, " Yes, and the other one");
    yield* TestClock.adjust(STOPS_MS);
    assert.deepStrictEqual(reasons(lastLook()), ["said", "skipped"]);
    assert.isUndefined(said.find(({ type }) => type === "answered"));
  }).pipe(Effect.scoped),
);

it.effect("tells what they said as the question went up, once they answered it", () =>
  Effect.gen(function* () {
    const { run, acts, reply, lastLook } = yield* openRun({}, byEnd({ Yes: "yes" }));
    run.spoken(listens);
    hears(run, "Delete the order");
    yield* TestClock.adjust(0);
    yield* reply([{ _tag: "ask", text: "Delete it?" }, click(5, 5)]);
    hears(run, " and print the photos");
    yield* TestClock.adjust(10_000);
    hears(run, " Yes");
    yield* TestClock.adjust(10_000);
    assert.strictEqual(acts.length, 1);
    assert.strictEqual(lastLook().said?.text, "Delete the order and print the photos");
  }).pipe(Effect.scoped),
);

it.effect(
  "shows the bot the screen as the microphone comes on, and no picture it has already",
  () =>
    Effect.gen(function* () {
      let picture = { ...PICTURE };
      const { run, said, reply } = yield* openRun({
        look: () => Effect.sync(() => ({ picture, pointer: null })),
      });
      run.spoken(listens);
      yield* TestClock.adjust(0);
      assert.deepStrictEqual(said, [
        { type: "glance", picture: { ...PICTURE, own: null }, pointer: null, drawn: false },
      ]);
      hears(run, "Open the first order");
      yield* TestClock.adjust(0);
      const request = said.at(-1);
      assert(request?.type === "request");
      assert.isNull(request.picture);
      yield* reply([], "nothing");
      // They went to another window, and begin to speak.
      picture = { ...PICTURE };
      yield* TestClock.adjust(20_000);
      run.spoken({ _tag: "voiced", behind: 0 });
      yield* TestClock.adjust(0);
      const glance = said.at(-1);
      assert(glance?.type === "glance");
      assert.isNotNull(glance.picture);
    }).pipe(Effect.scoped),
);

it.effect("tells the bot what was said while a written request began", () =>
  Effect.gen(function* () {
    const { run, acts, reply, lastLook } = yield* openRun(
      { look: () => Effect.as(Effect.sleep(300), { picture: { ...PICTURE }, pointer: null }) },
      () => "stop",
    );
    run.spoken(listens);
    run.ask(wrote("open the orders"));
    yield* TestClock.adjust(100);
    hears(run, "No, wait");
    yield* TestClock.adjust(200);
    yield* reply([click(10, 10)]);
    yield* TestClock.adjust(300 + JUDGED_MS);
    assert.strictEqual(lastLook().said?.text, "No, wait");
    assert.deepStrictEqual(acts, []);
  }).pipe(Effect.scoped),
);

it.effect("begins nothing with what was said before it was stopped", () =>
  Effect.gen(function* () {
    const { run, said, reply } = yield* openRun();
    const requests = () => said.filter(({ type }) => type === "request").length;
    run.spoken(listens);
    hears(run, "Open the first order");
    yield* TestClock.adjust(0);
    yield* reply([click(10, 10)]);
    run.stop();
    yield* TestClock.adjust(1_000);
    hears(run, " and then export it");
    yield* TestClock.adjust(5_000);
    // It was said before the call began, and is heard as fast as it was said.
    run.spoken({ _tag: "piece", text: " and delete the first", behind: 7_000 });
    yield* TestClock.adjust(STOPS_MS);
    assert.strictEqual(requests(), 1);
    hears(run, "Open the customers");
    yield* TestClock.adjust(STOPS_MS);
    assert.strictEqual(requests(), 2);
  }).pipe(Effect.scoped),
);

it.effect("sees nothing and begins nothing once the screen is out of sight", () =>
  Effect.gen(function* () {
    const { run, said } = yield* openRun();
    run.spoken(listens);
    yield* TestClock.adjust(0);
    hears(run, "Bye");
    const before = said.length;
    run.away();
    // The page lets go of the microphone.
    run.spoken({ _tag: "ends" });
    yield* TestClock.adjust(20_000);
    assert.strictEqual(said.length, before);
  }).pipe(Effect.scoped),
);

it.effect("does the next request though the end of the one before comes after it was asked", () =>
  Effect.gen(function* () {
    const { run, acts, reply } = yield* openRun();
    run.ask(wrote("first"));
    yield* TestClock.adjust(0);
    yield* reply([{ _tag: "doing", text: "Looking" }], "words");
    run.ask(wrote("second"));
    run.heard({ type: "reply-end", reply: ScreenReplyId.make(1), next: "nothing" });
    yield* TestClock.adjust(0);
    yield* reply([click(10, 10)]);
    yield* TestClock.adjust(FIRST_ACT_MS);
    assert.strictEqual(acts.length, 1);
  }).pipe(Effect.scoped),
);

it.effect("goes once its goodbye was read, unless it is asked for more meanwhile", () =>
  Effect.gen(function* () {
    let left = 0;
    const { run, reply } = yield* openRun({ leave: () => void (left += 1) });
    const goodbye = [{ _tag: "done", text: "Bye, then.", leaves: true }] as const;
    run.ask(wrote("that was all"));
    yield* TestClock.adjust(0);
    yield* reply(goodbye, "nothing");
    run.ask(wrote("no, wait"));
    yield* TestClock.adjust(5_000);
    assert.strictEqual(left, 0);
    yield* reply(goodbye, "nothing");
    assert.strictEqual(left, 0);
    yield* TestClock.adjust(5_000);
    assert.strictEqual(left, 1);
  }).pipe(Effect.scoped),
);

it.effect(
  "stays for who goes on speaking as it says goodbye, and goes when that asks nothing",
  () =>
    Effect.gen(function* () {
      let left = 0;
      const { run, said, reply } = yield* openRun(
        { leave: () => void (left += 1) },
        byEnd({ "open the orders": "stop" }),
      );
      const goodbye = [{ _tag: "done", text: "Bye, then.", leaves: true }] as const;
      const speaks = Effect.fnUntraced(function* (words: string) {
        for (let part = 0; part < 4; part++) {
          run.spoken({ _tag: "voiced", behind: 0 });
          yield* TestClock.adjust(500);
        }
        hears(run, words);
        yield* TestClock.adjust(STOPS_MS + 1_000);
      });
      run.spoken(listens);
      run.ask(wrote("that was all"));
      yield* TestClock.adjust(0);
      yield* reply(goodbye, "nothing");
      // The words come after the goodbye was read.
      yield* speaks("Thanks");
      assert.strictEqual(left, 0);
      yield* reply([], "nothing");
      yield* TestClock.adjust(1_000);
      assert.strictEqual(left, 1);

      run.ask(wrote("that was all"));
      yield* TestClock.adjust(0);
      yield* reply(goodbye, "nothing");
      yield* speaks("Wait, open the orders");
      const request = said.findLast(({ type }) => type === "request");
      assert(request?.type === "request" && request.wish._tag === "said");
      assert.strictEqual(request.wish.text, "Wait, open the orders");
      yield* reply([], "nothing");
      yield* TestClock.adjust(5_000);
      assert.strictEqual(left, 1);
    }).pipe(Effect.scoped),
);

it.effect(
  "says why it cannot see the screen to one who spoke, and offers no talk of theirs to try again",
  () =>
    Effect.gen(function* () {
      const kept: Array<string> = [];
      const { run, view } = yield* openRun({
        look: () => Effect.succeed("private"),
        unfinished: ({ text }) => void kept.push(text),
      });
      run.spoken(listens);
      hears(run, "Honey, I am home");
      yield* TestClock.adjust(STOPS_MS);
      assert.deepStrictEqual(view().phase, { _tag: "problem", problem: "private", again: false });
      assert.deepStrictEqual(kept, []);
    }).pipe(Effect.scoped),
);

it.effect("presses what the app in use names, unless something else is there by then", () =>
  Effect.gen(function* () {
    for (const there of ["Orders", "Subscribe"]) {
      const { run, acts } = yield* openRun(
        {
          things: {
            on: () =>
              Effect.succeed({
                placed: [{ name: "Orders", at: { x: 100, y: 50 }, area: null, leads: true }],
                whole: true,
              }),
            namesAt: () => Effect.succeed([there]),
          },
        },
        () => ORDERS,
      );
      run.spoken(listens);
      yield* TestClock.adjust(0);
      hears(run, "Open the orders");
      yield* TestClock.adjust(FIRST_ACT_MS);
      assert.strictEqual(acts.length, there === "Orders" ? 1 : 0);
    }
  }).pipe(Effect.scoped),
);
