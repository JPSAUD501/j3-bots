// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type { PersonInput } from "./hands.ts";
import { macHandsOf } from "./mac.ts";
import { personFrom, type Reading } from "./macInput.ts";
import { ansiCode, piecesOf } from "./macKeys.ts";

/**
 * Stands in for `osascript`: runs a program with a bridge to a system that has
 * a few keys of a German keyboard, writes every event posted to it in one
 * file, and reads what the hardware does from another. It shows the programs
 * run and what they ask of the system; what macOS makes of it, only a Mac says.
 */
const OSASCRIPT = String.raw`
const fs = require("node:fs");
const sleep = (seconds) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
const [transcript, hardware, program] = process.argv.slice(1);
const KEYS = { 0: "aA", 7: "xX", 0x1a: "7/", 0x1b: "ß?" };
let at = { x: 10, y: 20 };
const post = (event) => fs.appendFileSync(transcript, JSON.stringify(event) + "\n");
const stuck = () => fs.readFileSync(hardware, "utf8").split(" ")[3] === "stuck";
const known = {
  CGPreflightPostEventAccess: () => true,
  CGPreflightListenEventAccess: () => true,
  CGEventSourceCreate: () => ({}),
  CGEventSourceSetLocalEventsSuppressionInterval: () => {},
  CGEventSourceSetLocalEventsFilterDuringSuppressionState: () => {},
  CGEventCreate: () => ({}),
  CGEventGetLocation: () => at,
  CGEventCreateMouseEvent: (source, type, point, number) => ({ type, x: point.x, y: point.y, number }),
  CGEventSetIntegerValueField: (event, field, value) => { event.clicks = value; },
  CGEventSetFlags: (event, flags) => { event.flags = flags; },
  CGEventGetFlags: (event) => (event.code >= 0x7b ? 0xa00100 : 0x100),
  CGEventCreateKeyboardEvent: (source, code, down) => ({ code, down }),
  CGEventCreateScrollWheelEvent2: (source, units, wheels, y, x) => ({ wheel: [y, x] }),
  // This system takes a string's bytes only once the function is bound anew.
  CGEventKeyboardSetUnicodeString: () => { throw new Error("cannot convert"); },
  CGEventPost: (tap, event) => { if (event.x !== undefined && !stuck()) at = { x: event.x, y: event.y }; post(event); },
  CGEventSourceCounterForEventType: (state, type) => {
    const [moves, keys] = fs.readFileSync(hardware, "utf8").split(" ").map(Number);
    return type === 5 ? moves : type === 10 ? keys : 0;
  },
  CGWarpMouseCursorPosition: ({ x, y }) => { if (!stuck()) at = { x, y }; },
  CGAssociateMouseAndMouseCursorPosition: () => {},
  CGEventSourceButtonState: () => false,
  CGEventSourceFlagsState: () => 0x100,
  CGEventSourceKeyState: () => fs.readFileSync(hardware, "utf8").split(" ")[2] === "esc",
  IsSecureEventInputEnabled: () => fs.readFileSync(hardware, "utf8").split(" ")[3] === "secret",
  NSEvent: {
    eventWithCGEvent: (event) => ({
      characters: event.text ?? (KEYS[event.code] ?? "")[event.flags & 0x20000 ? 1 : 0] ?? "",
    }),
  },
  NSThread: { sleepForTimeInterval: sleep },
  NSUTF8StringEncoding: "utf8",
  NSUTF16LittleEndianStringEncoding: "utf16le",
  NSString: { alloc: { initWithDataEncoding: (data, encoding) => data.toString(encoding) } },
  NSFileHandle: {
    fileHandleWithStandardInput: {
      get availableData() {
        const buffer = Buffer.alloc(65536);
        return buffer.subarray(0, fs.readSync(0, buffer));
      },
    },
    fileHandleWithStandardOutput: { writeData: (data) => fs.writeSync(1, data) },
  },
};
const $ = Object.assign(
  (text) => ({ dataUsingEncoding: (encoding) => {
    const data = Buffer.from(text, encoding);
    return encoding === "utf16le" ? { length: data.length, bytes: data } : data;
  } }),
  known,
);
const ObjC = {
  import: () => {},
  unwrap: (value) => value,
  bindFunction: (name) => {
    $[name] = (event, length, bytes) => { event.text = bytes.toString("utf16le", 0, length * 2); };
  },
};
new Function("ObjC", "$", program + "\nreturn run([]);")(ObjC, $);
`;

const Posted = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.optionalKey(Schema.Number),
    x: Schema.optionalKey(Schema.Number),
    y: Schema.optionalKey(Schema.Number),
    clicks: Schema.optionalKey(Schema.Number),
    code: Schema.optionalKey(Schema.Number),
    down: Schema.optionalKey(Schema.Boolean),
    flags: Schema.optionalKey(Schema.Number),
    text: Schema.optionalKey(Schema.String),
    wheel: Schema.optionalKey(Schema.Array(Schema.Number)),
  }),
);
type Posted = typeof Posted.Type;

/** The hands of a pretended Mac, what was posted since last asked, and its hardware's state. */
const openMac = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-mac-hands-" });
  const transcript = path.join(folder, "transcript");
  const state = path.join(folder, "hardware");
  yield* fs.writeFileString(transcript, "");
  // Renamed into place: the program never reads it half written.
  const hardware = (
    moves: number,
    keys: number,
    escape: boolean,
    more: "secret" | "stuck" | "-" = "-",
  ) =>
    fs
      .writeFileString(`${state}.next`, `${moves} ${keys} ${escape ? "esc" : "-"} ${more}`)
      .pipe(Effect.andThen(fs.rename(`${state}.next`, state)));
  yield* hardware(5, 5, false);
  const person = yield* Queue.unbounded<PersonInput>();
  const lost = yield* Deferred.make<void>();
  const hands = yield* macHandsOf({
    command: process.execPath,
    args: ["-e", OSASCRIPT, transcript, state],
  })(
    (input) => Queue.offerUnsafe(person, input),
    () => Deferred.doneUnsafe(lost, Effect.void),
  );
  let read = 0;
  const posted = Effect.gen(function* () {
    const lines = (yield* fs.readFileString(transcript)).trim().split("\n").filter(Boolean);
    const events: Array<Posted> = [];
    for (const line of lines.slice(read)) events.push(yield* Schema.decodeEffect(Posted)(line));
    read = lines.length;
    return events;
  });
  /** What the watcher reads is gone, which ends it. */
  const breakDown = fs.remove(state);
  return { hands, posted, hardware, person, breakDown, lost: Deferred.await(lost) };
});

const LEFT_DOWN = 1;
const LEFT_UP = 2;
const LEFT_DRAGGED = 6;
const COMMAND = 0x100000;
const SHIFT = 0x20000;

const onAMac = <A, E>(test: Effect.Effect<A, E, Effect.Services<typeof openMac>>) =>
  test.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("the hands on macOS", () => {
  it.live("clicks twice as one double click, with the keys asked for held around it", () =>
    onAMac(
      Effect.gen(function* () {
        const { hands, posted } = yield* openMac;
        yield* hands.act({
          _tag: "click",
          at: { x: 300, y: 200 },
          button: "left",
          times: 2,
          held: ["meta"],
        });
        const events = yield* posted;
        const pressed = events.filter(({ type }) => type === LEFT_DOWN || type === LEFT_UP);
        assert.deepStrictEqual(
          pressed.map(({ type, x, y, clicks, flags }) => [type, x, y, clicks, flags]),
          [
            [LEFT_DOWN, 300, 200, 1, COMMAND],
            [LEFT_UP, 300, 200, 1, COMMAND],
            [LEFT_DOWN, 300, 200, 2, COMMAND],
            [LEFT_UP, 300, 200, 2, COMMAND],
          ],
        );
        assert.deepInclude(events.at(-1), { code: 0x37, down: false, flags: 0 });
      }),
    ),
  );

  it.live(
    "presses a shortcut where the layout has its key, and where a US keyboard does without one",
    () =>
      onAMac(
        Effect.gen(function* () {
          const { hands, posted } = yield* openMac;
          const pressed = (events: ReadonlyArray<Posted>) =>
            events.filter(({ down }) => down === true).map(({ code, flags }) => [code, flags]);
          yield* hands.act({ _tag: "key", held: ["meta"], key: "/" });
          assert.deepStrictEqual(pressed(yield* posted), [
            [0x37, COMMAND],
            [0x1a, COMMAND | SHIFT],
          ]);
          yield* hands.act({ _tag: "key", held: ["meta"], key: "c" });
          assert.deepStrictEqual(pressed(yield* posted), [
            [0x37, COMMAND],
            [0x08, COMMAND],
          ]);
          // An arrow keeps the flags macOS gives its key.
          yield* hands.act({ _tag: "key", held: [], key: "left" });
          assert.deepStrictEqual(pressed(yield* posted), [[0x7b, 0xa00000]]);
        }),
      ),
  );

  it.live("types any text whole, and none while a password is typed", () =>
    onAMac(
      Effect.gen(function* () {
        const { hands, posted, hardware } = yield* openMac;
        yield* hands.act({ _tag: "type", text: "ação, 你好 👩‍👩‍👧😀" });
        const typed = (yield* posted).filter(({ down }) => down === true).map(({ text }) => text);
        assert.strictEqual(typed.join(""), "ação, 你好 👩‍👩‍👧😀");
        yield* hardware(5, 5, false, "secret");
        const refused = yield* Effect.flip(hands.act({ _tag: "type", text: "ab" }));
        assert.strictEqual(refused.reason, "password");
        assert.deepStrictEqual(yield* posted, []);
      }),
    ),
  );

  it.live("presses nothing when the pointer did not get there", () =>
    onAMac(
      Effect.gen(function* () {
        const { hands, posted, hardware } = yield* openMac;
        yield* hardware(5, 5, false, "stuck");
        const refused = yield* Effect.flip(
          hands.act({
            _tag: "click",
            at: { x: 300, y: 200 },
            button: "left",
            times: 1,
            held: [],
          }),
        );
        assert.strictEqual(refused.reason, "failed");
        assert.isFalse((yield* posted).some(({ type }) => type === LEFT_DOWN));
      }),
    ),
  );

  it.live("lets go where the drag began when it is interrupted", () =>
    onAMac(
      Effect.gen(function* () {
        const { hands, posted } = yield* openMac;
        const events: Array<Posted> = [];
        const dragging = yield* Effect.forkChild(
          hands.act({ _tag: "drag", from: { x: 10, y: 20 }, to: { x: 900, y: 600 }, ms: 300 }),
        );
        while (!events.some(({ type }) => type === LEFT_DRAGGED)) {
          yield* Effect.yieldNow;
          events.push(...(yield* posted));
        }
        yield* Fiber.interrupt(dragging);
        events.push(...(yield* posted));
        assert.deepInclude(events.at(-1), { type: LEFT_UP, x: 10, y: 20 });
      }),
    ),
  );

  it.live("tells what the person does with their own mouse and keyboard", () =>
    onAMac(
      Effect.gen(function* () {
        const { hardware, person } = yield* openMac;
        yield* hardware(6, 5, false);
        assert.strictEqual(yield* Queue.take(person), "moved");
        yield* hardware(6, 6, true);
        assert.strictEqual(yield* Queue.take(person), "used");
      }),
    ),
  );

  it.live("says it is lost when it can no longer tell what the person does", () =>
    onAMac(
      Effect.gen(function* () {
        const { breakDown, lost } = yield* openMac;
        yield* breakDown;
        yield* lost;
      }),
    ),
  );
});

describe("personFrom", () => {
  const inputs = (readings: ReadonlyArray<Reading>) => {
    const read = personFrom();
    return readings.map((reading) => read(reading));
  };

  it("hears Esc twice within a second, however long each is held", () => {
    assert.deepStrictEqual(
      inputs([
        { at: 0, moved: 1, used: 1, escape: false },
        { at: 100, moved: 1, used: 2, escape: true },
        // It repeats while it is held.
        { at: 600, moved: 1, used: 9, escape: true },
        { at: 700, moved: 1, used: 9, escape: false },
        { at: 900, moved: 2, used: 10, escape: true },
      ]),
      [[], ["used"], ["used"], [], ["moved", "escaped"]],
    );
  });

  it("does not take two Escs with another key between them for the sign", () => {
    assert.deepStrictEqual(
      inputs([
        { at: 0, moved: 1, used: 1, escape: true },
        { at: 100, moved: 1, used: 1, escape: false },
        { at: 200, moved: 1, used: 2, escape: true },
        { at: 300, moved: 1, used: 2, escape: false },
        { at: 400, moved: 1, used: 3, escape: false },
        { at: 500, moved: 1, used: 4, escape: true },
      ]).at(-1),
      ["used"],
    );
  });
});

describe("a Mac's keys", () => {
  it("has the ANSI keyboard's characters at their codes", () => {
    // HIToolbox's Events.h: kVK_ANSI_G, _B, _Minus, _L, _Slash, _Grave.
    assert.deepStrictEqual(
      ["g", "b", "-", "l", "/", "`"].map(ansiCode),
      [0x05, 0x0b, 0x1b, 0x25, 0x2c, 0x32],
    );
  });

  it("cuts a text only between characters, unless one is longer than an event", () => {
    assert.deepStrictEqual(piecesOf("é👩‍👩‍👧"), ["é", "👩‍👩‍👧"]);
    const long = `a${"́".repeat(45)}`;
    const pieces = piecesOf(long);
    assert.strictEqual(pieces.join(""), long);
    assert.isTrue(pieces.every((piece) => piece.length <= 20));
  });
});
