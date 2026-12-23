// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import type { HandsAct, PersonInput } from "./hands.ts";
import { handsOf, makeWindowsHands } from "./windows.ts";
import { HANDS_PROGRAM_END } from "./windowsProgram.ts";

/**
 * The program as the app meets it, without a Windows: it reads itself first,
 * waits to be opened, and then does each act at once, but refuses a click, never finishes a drag
 * until it is stopped, and ends on a scroll. It tells a read at once. `person` is told `moved` for
 * each act it was asked and `used` for each one that ended while the drag it
 * was told to stop had not, which none may.
 */
const PROGRAM = `
const lines = require("node:readline").createInterface({ input: process.stdin });
const say = (line) => process.stdout.write(line + "\\n");
let loaded = false;
let opened = false;
let dragging = null;
lines.on("line", (line) => {
  if (!loaded) {
    if (line === ${JSON.stringify(HANDS_PROGRAM_END)}) loaded = true;
    return;
  }
  if (!opened) {
    if (line === "open") { opened = true; say("ready"); }
    return;
  }
  const [verb, id, act] = line.split(" ");
  if (verb === "read") {
    const lines = ["whole", "leads\\t10\\t20\\t30\\t40\\tÇa va"].join("\\n");
    say("told " + id + " " + Buffer.from(lines, "utf16le").toString("base64"));
    return;
  }
  if (verb === "stop") {
    if (id !== dragging) return;
    setImmediate(() => { dragging = null; say("stopped " + id); });
    return;
  }
  if (dragging !== null) say("person used");
  say("person moved");
  if (act === "click") say("refused " + id + " protected");
  else if (act === "drag") dragging = id;
  else if (act === "scroll") process.exit(0);
  else say("done " + id);
});
`;

const open = (person: (input: PersonInput) => void, lost: () => void = () => {}) =>
  handsOf({ command: process.execPath, args: ["-e", PROGRAM], program: "the program" }).open(
    person,
    lost,
  );

const at = { x: 1, y: 2 };
const move: HandsAct = { _tag: "move", to: at };

describe("the hands on Windows", () => {
  it.live("say why an act was refused, and go on with the next", () =>
    Effect.gen(function* () {
      const { act } = yield* open(() => {});
      const refused = yield* Effect.flip(
        act({ _tag: "click", at, button: "left", times: 1, held: [] }),
      );
      assert.strictEqual(refused.reason, "protected");
      yield* act(move);
    }).pipe(Effect.scoped),
  );

  it.live("start no other act until the one stopped let go", () =>
    Effect.gen(function* () {
      const heard: Array<PersonInput> = [];
      const dragged = yield* Deferred.make<void>();
      const { act } = yield* open((input) => {
        heard.push(input);
        Deferred.doneUnsafe(dragged, Effect.void);
      });
      const drag = yield* Effect.forkChild(act({ _tag: "drag", from: at, to: at, ms: 0 }));
      yield* Deferred.await(dragged);
      const next = yield* Effect.forkChild(act(move));
      yield* Fiber.interrupt(drag);
      yield* Fiber.join(next);
      assert.deepStrictEqual(heard, ["moved", "moved"]);
    }).pipe(Effect.scoped),
  );

  it.live("tell what can be pressed while an act runs", () =>
    Effect.gen(function* () {
      const dragged = yield* Deferred.make<void>();
      const { act, reads } = yield* open(() => Deferred.doneUnsafe(dragged, Effect.void));
      yield* Effect.forkScoped(act({ _tag: "drag", from: at, to: at, ms: 0 }));
      yield* Deferred.await(dragged);
      assert.deepStrictEqual(yield* reads?.things ?? Effect.die("no reads"), {
        things: [{ name: "Ça va", leads: true, area: { x: 10, y: 20, width: 30, height: 40 } }],
        whole: true,
      });
    }).pipe(Effect.scoped),
  );

  it.live("say when they are lost, and not when they are closed", () =>
    Effect.gen(function* () {
      const closed: Array<string> = [];
      yield* Effect.scoped(
        open(
          () => {},
          () => closed.push("lost"),
        ),
      );
      assert.deepStrictEqual(closed, []);

      const lost = yield* Deferred.make<void>();
      const { act } = yield* open(
        () => {},
        () => Deferred.doneUnsafe(lost, Effect.void),
      );
      yield* Effect.flip(act({ _tag: "scroll", at, direction: "up", steps: 1 }));
      yield* Deferred.await(lost);
    }).pipe(Effect.scoped),
  );

  it.live("fail the act that runs, and every one after, once the program is gone", () =>
    Effect.gen(function* () {
      const { act } = yield* open(() => {});
      const during = yield* Effect.flip(act({ _tag: "scroll", at, direction: "up", steps: 1 }));
      const after = yield* Effect.flip(act(move));
      assert.deepStrictEqual([during.reason, after.reason], ["failed", "failed"]);
    }).pipe(Effect.scoped),
  );

  it.live("open one made ready ahead, and ready another once it is closed", () =>
    Effect.gen(function* () {
      const hands = handsOf({
        command: process.execPath,
        args: ["-e", PROGRAM],
        program: "the program",
      });
      yield* hands.prepare;
      for (let run = 0; run < 2; run++) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { act } = yield* hands.open(
              () => {},
              () => {},
            );
            yield* act(move);
          }),
        );
      }
      yield* hands.unprepare;
    }),
  );

  it.live("do not open when the program ends before it is ready", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(
        handsOf({ command: process.execPath, args: ["-e", ""], program: "" }).open(
          () => {},
          () => {},
        ),
      );
      assert.deepInclude(refused, { _tag: "HandsRefused", reason: "failed" });
    }).pipe(Effect.scoped),
  );

  it.effect("are late, not refused, when the program is still not ready after a minute", () =>
    Effect.gen(function* () {
      const opening = yield* handsOf({
        command: process.execPath,
        args: ["-e", "process.stdin.resume()"],
        program: "",
      })
        .open(
          () => {},
          () => {},
        )
        .pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust("1 minute");
      assert.strictEqual((yield* Fiber.join(opening))._tag, "HandsLate");
    }).pipe(Effect.scoped),
  );
});

describe.runIf(process.platform === "win32")("the program of the hands on Windows", () => {
  it.live("is compiled by the system's PowerShell, and listens to the person", () =>
    makeWindowsHands()
      .open(
        () => {},
        () => {},
      )
      .pipe(Effect.asVoid, Effect.scoped),
  );
});
