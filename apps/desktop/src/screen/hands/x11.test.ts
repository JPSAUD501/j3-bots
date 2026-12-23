// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A real X server, whose display number comes on a file descriptor of its own.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import {
  connectX,
  extensionOf,
  parseSetup,
  queryExtension,
  readUint8,
  readUint16,
  readUint32,
  request,
  type XConnection,
  type XServer,
} from "../../x11.ts";
import type { HandsAct, PersonInput } from "./hands.ts";
import { characterOf } from "./keysyms.ts";
import { openX11Hands } from "./x11.ts";
import { parseKeymap, spareKeys } from "./x11Keymap.ts";
import {
  CORE_KEYBOARD,
  fakeInput,
  getKeyboardState,
  getKeymap,
  INPUT,
  inputVersion,
  keyboardStateOf,
  lockModifiers,
  pointerOf,
  queryPointer,
  rawInputOf,
  selectRawInput,
  useKeyboardExtension,
} from "./x11Requests.ts";

/** Xvfb, an X server with no screen to show, where this computer has it. */
const XVFB = (process.env["PATH"] ?? "")
  .split(NodePath.delimiter)
  .map((folder) => NodePath.join(folder, "Xvfb"))
  .find((file) => NodeFS.existsSync(file));

/** An X server of the test's own, until the scope closes or it is stopped. */
const xvfb = (
  program: string,
): Effect.Effect<{ readonly server: XServer; readonly stop: () => void }, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.callback<{ readonly server: XServer; readonly stop: () => void }>((resume) => {
      // It takes a free display, and says which on the descriptor named once it is ready.
      const child = NodeChildProcess.spawn(
        program,
        ["-displayfd", "3", "-screen", "0", "1280x800x24", "-nolisten", "tcp", "-noreset"],
        { stdio: ["ignore", "ignore", "ignore", "pipe"] },
      );
      child.stdio[3]?.once("data", (said: Buffer) =>
        resume(
          Effect.succeed({
            server: {
              path: `/tmp/.X11-unix/X${said.toString("utf8").trim()}`,
              screen: 0,
              cookie: null,
            },
            stop: () => child.kill(),
          }),
        ),
      );
    }),
    ({ stop }) => Effect.sync(stop),
  );

const need = <A>(value: A | null | undefined): A => {
  if (value === null || value === undefined) throw new Error("The X server did not say");
  return value;
};

/** The keycodes and the buttons that are down, as the server has them. */
const heldOn = Effect.fnUntraced(function* (x: XConnection, root: number) {
  const keys = need(yield* x.ask(request(44, 0, 1))).subarray(8, 40);
  const pointer = need(yield* x.ask(queryPointer(root)));
  return { keys: keys.some((byte) => byte !== 0), buttons: readUint16(pointer, 24) & 0x1f00 };
});

/** Another client of `server`, which hears all input as an app in front would. */
const bystander = Effect.fnUntraced(function* (server: XServer) {
  let hear = (_: Uint8Array) => {};
  const x = need(yield* connectX({ ...server, timeoutMs: 5_000, onEvent: (event) => hear(event) }));
  const root = need(parseSetup(x.setup)?.screens[0]).root;
  const opcode = (name: string) =>
    Effect.map(x.ask(queryExtension(name)), (reply) => need(extensionOf(need(reply))));
  const xtest = yield* opcode("XTEST");
  const xkb = yield* opcode("XKEYBOARD");
  const xinput = need(yield* x.ask(queryExtension("XInputExtension")));
  const input = readUint8(xinput, 9);
  yield* x.ask(inputVersion(input));
  yield* x.ask(useKeyboardExtension(xkb));
  yield* x.tell([selectRawInput(input, root)]);
  const keys: Array<number> = [];
  hear = (event) => {
    const raw = rawInputOf(event, input);
    if (raw?.kind === "key") keys.push(raw.key);
  };
  const keymap = Effect.map(x.ask(getKeymap(xkb, CORE_KEYBOARD)), (reply) =>
    need(parseKeymap(need(reply))),
  );
  /** What the keys pressed so far write, each with Shift when that came just before it. */
  const written = Effect.map(keymap, (map) => {
    let shifted = false;
    let text = "";
    for (const code of keys) {
      const key = need(map.keys.get(code));
      if (key.keysyms[0] === 0xffe1) {
        shifted = true;
        continue;
      }
      text += characterOf(key.keysyms[shifted ? 1 : 0] ?? 0) ?? "";
      shifted = false;
    }
    return text;
  });
  /**
   * Plays `kind` of a device that is not XTEST's own, as the person's: an event
   * as XInput numbers them, a move with how far it goes on each axis in one of
   * its own.
   */
  const personDoes = Effect.fnUntraced(function* (
    device: number,
    kind: number,
    detail: number,
    axes: ReadonlyArray<number> = [],
  ) {
    // XOpenDevice, which the server wants before it plays one's input.
    yield* x.ask(request(input, 3, 2, (view) => view.setUint8(4, device)));
    const event = fakeInput(xtest, INPUT.keyDown, detail);
    event[4] = readUint8(xinput, 10) + kind;
    event[35] = device;
    if (axes.length === 0) return assert.isTrue(yield* x.tell([event]));
    // More events follow.
    event[35] = device | 0x80;
    const move = new Uint8Array(event.length + 32);
    move.set(event);
    const view = new DataView(move.buffer);
    view.setUint16(2, move.length / 4, true);
    view.setUint8(36, readUint8(xinput, 10));
    view.setUint8(37, device);
    view.setUint8(42, axes.length);
    axes.forEach((by, axis) => view.setInt32(44 + 4 * axis, by, true));
    assert.isTrue(yield* x.tell([move]));
  });
  const personKey = (keycode: number) =>
    Effect.andThen(personDoes(XVFB_KEYBOARD, 1, keycode), personDoes(XVFB_KEYBOARD, 2, keycode));
  const personButton = (down: boolean) => personDoes(XVFB_MOUSE, down ? 3 : 4, 1);
  /** Moves the pointer a little with their own mouse. */
  const personMoves = personDoes(XVFB_MOUSE, 5, 1, [3, 2]);
  /** Puts the pointer somewhere as the person would. */
  const personAt = (at: { readonly x: number; readonly y: number }) =>
    x.tell([fakeInput(xtest, INPUT.move, 0, { root, ...at })]);
  const pointerAt = Effect.map(x.ask(queryPointer(root)), (reply) => pointerOf(need(reply)));
  /** Opens a plain window, right on the root, as an app with no window manager has it. */
  const openWindow = Effect.fnUntraced(function* (at: { readonly x: number; readonly y: number }) {
    const id = readUint32(x.setup, 12) + ++windows;
    yield* x.tell([
      request(1, 0, 8, (view) => {
        view.setUint32(4, id, true);
        view.setUint32(8, root, true);
        view.setInt16(12, at.x, true);
        view.setInt16(14, at.y, true);
        view.setUint16(16, 200, true);
        view.setUint16(18, 100, true);
      }),
      request(8, 0, 2, (view) => view.setUint32(4, id, true)),
    ]);
    return id;
  });
  /** Gives the keys to a window, as a window manager does. */
  const giveKeys = (id: number) =>
    x.tell([request(42, 1, 3, (view) => view.setUint32(4, id, true))]);
  return {
    x,
    xkb,
    keymap,
    written,
    held: heldOn(x, root),
    personKey,
    personButton,
    personMoves,
    personAt,
    pointerAt,
    openWindow,
    giveKeys,
  };
});
let windows = 0;

/** The mouse and the keyboard Xvfb has beside XTEST's: the last of its devices. */
const XVFB_MOUSE = 6;
const XVFB_KEYBOARD = 7;
const ESCAPE = 9;
const A = 38;

describe.skipIf(XVFB === undefined)("the hands on a real X server", () => {
  const onX = <T, E>(
    test: (server: XServer, stop: () => void) => Effect.Effect<T, E, Scope.Scope>,
  ) =>
    xvfb(XVFB ?? "").pipe(
      Effect.flatMap(({ server, stop }) => test(server, stop)),
      Effect.scoped,
    );
  const nothing = () => {};

  it.live("type any text as it is, Caps Lock on or not, and leave the keyboard as it was", () =>
    onX((server) =>
      Effect.gen(function* () {
        const { x, xkb, keymap, written } = yield* bystander(server);
        const before = spareKeys(yield* keymap);
        yield* x.tell([lockModifiers(xkb, 2, true)]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const hands = yield* openX11Hands(server)(nothing, nothing);
            yield* hands.act({ _tag: "type", text: "Ação, José, 你好, 😀!" });
            assert.strictEqual(yield* written, "Ação, José, 你好, 😀!");
          }),
        );
        assert.deepStrictEqual(spareKeys(yield* keymap), before);
        const state = keyboardStateOf(need(yield* x.ask(getKeyboardState(xkb))));
        assert.strictEqual(state.locked, 2);
      }),
    ),
  );

  const click = (x: number, y: number): HandsAct => ({
    _tag: "click",
    at: { x, y },
    button: "left",
    times: 1,
    held: [],
  });

  it.live("give the pointer back, and hold nothing once interrupted", () =>
    onX((server) =>
      Effect.gen(function* () {
        const { held, personAt, pointerAt, openWindow, giveKeys } = yield* bystander(server);
        // With none in particular, the keys are where the pointer is.
        yield* giveKeys(yield* openWindow({ x: 100, y: 100 }));
        const hands = yield* openX11Hands(server)(nothing, nothing);
        const home = { x: 40, y: 50 };
        yield* personAt(home);
        yield* hands.act({ _tag: "move", to: { x: 1279, y: 799 } });
        assert.deepStrictEqual(yield* pointerAt, { x: 1279, y: 799 });
        yield* hands.act(click(600, 0));
        assert.deepStrictEqual(yield* pointerAt, home);
        const dragging = yield* Effect.forkChild(
          hands.act({ _tag: "drag", from: { x: 1200, y: 700 }, to: { x: 10, y: 10 }, ms: 300 }),
        );
        while ((yield* held).buttons === 0) yield* Effect.yieldNow;
        yield* Fiber.interrupt(dragging);
        assert.deepStrictEqual(yield* held, { keys: false, buttons: 0 });
        assert.deepStrictEqual(yield* pointerAt, home);
      }),
    ),
  );

  it.live("press nothing while the person holds a button", () =>
    onX((server) =>
      Effect.gen(function* () {
        const { personAt, personButton, pointerAt } = yield* bystander(server);
        const hands = yield* openX11Hands(server)(nothing, nothing);
        yield* personAt({ x: 40, y: 50 });
        yield* personButton(true);
        assert.isTrue(yield* hands.holds);
        const { reason } = yield* Effect.flip(hands.act(click(600, 300)));
        assert.strictEqual(reason, "person");
        assert.deepStrictEqual(yield* pointerAt, { x: 40, y: 50 });
        yield* personButton(false);
        assert.isFalse(yield* hands.holds);
      }),
    ),
  );

  it.live("type nothing in the window the keys went to with the pointer, and then keep it", () =>
    onX((server) =>
      Effect.gen(function* () {
        const { written, personAt, pointerAt, openWindow, giveKeys } = yield* bystander(server);
        const bots = yield* openWindow({ x: 100, y: 100 });
        const persons = yield* openWindow({ x: 600, y: 400 });
        const hands = yield* openX11Hands(server)(nothing, nothing);
        yield* personAt({ x: 650, y: 450 });
        yield* giveKeys(bots);
        yield* hands.act(click(150, 150));
        yield* hands.act({ _tag: "type", text: "a" });
        yield* giveKeys(persons);
        const { reason } = yield* Effect.flip(hands.act({ _tag: "type", text: "b" }));
        assert.strictEqual(reason, "person");
        assert.strictEqual(yield* written, "a");
        yield* hands.act(click(150, 150));
        assert.deepStrictEqual(yield* pointerAt, { x: 150, y: 150 });
        yield* giveKeys(bots);
        yield* hands.act({ _tag: "type", text: "b" });
        assert.strictEqual(yield* written, "ab");
      }),
    ),
  );

  it.live("go on typing in a window that opened under the pointer and took the keys", () =>
    onX((server) =>
      Effect.gen(function* () {
        const { written, personAt, pointerAt, openWindow, giveKeys } = yield* bystander(server);
        yield* giveKeys(yield* openWindow({ x: 100, y: 100 }));
        const hands = yield* openX11Hands(server)(nothing, nothing);
        const home = { x: 650, y: 450 };
        yield* personAt(home);
        yield* hands.act(click(150, 150));
        yield* giveKeys(yield* openWindow({ x: 600, y: 400 }));
        yield* hands.act({ _tag: "type", text: "a" });
        assert.strictEqual(yield* written, "a");
        yield* hands.act(click(150, 150));
        assert.deepStrictEqual(yield* pointerAt, home);
      }),
    ),
  );

  it.live("keep the keys from a move of the person's where they are with the pointer", () =>
    onX((server) =>
      Effect.gen(function* () {
        const { written, personAt, personMoves, openWindow } = yield* bystander(server);
        yield* openWindow({ x: 100, y: 100 });
        yield* openWindow({ x: 600, y: 400 });
        const person = yield* Queue.unbounded<PersonInput>();
        const hands = yield* openX11Hands(server)(
          (input) => Queue.offerUnsafe(person, input),
          nothing,
        );
        yield* personAt({ x: 650, y: 450 });
        yield* hands.act(click(150, 150));
        yield* personMoves;
        assert.strictEqual(yield* Queue.take(person), "stirred");
        yield* hands.giveBack;
        const { reason } = yield* Effect.flip(hands.act({ _tag: "type", text: "a" }));
        assert.strictEqual(reason, "person");
        assert.strictEqual(yield* written, "");
      }),
    ),
  );

  it.live("tell the person's input, and Esc twice, from their own", () =>
    onX((server) =>
      Effect.gen(function* () {
        const { personKey } = yield* bystander(server);
        const person = yield* Queue.unbounded<PersonInput>();
        const hands = yield* openX11Hands(server)(
          (input) => Queue.offerUnsafe(person, input),
          nothing,
        );
        yield* hands.act({ _tag: "move", to: { x: 400, y: 300 } });
        yield* hands.act({ _tag: "key", held: [], key: "escape" });
        yield* personKey(A);
        yield* personKey(ESCAPE);
        yield* hands.act({ _tag: "key", held: ["ctrl"], key: "c" });
        yield* personKey(ESCAPE);
        assert.deepStrictEqual(
          [yield* Queue.take(person), yield* Queue.take(person), yield* Queue.take(person)],
          ["used", "used", "escaped"],
        );
      }),
    ),
  );

  it.live("say when they are lost, and not when they are closed", () =>
    onX((server, stop) =>
      Effect.gen(function* () {
        const lost: Array<string> = [];
        yield* Effect.scoped(openX11Hands(server)(nothing, () => lost.push("closed")));
        const gone = yield* Deferred.make<void>();
        yield* openX11Hands(server)(nothing, () => Deferred.doneUnsafe(gone, Effect.void));
        stop();
        yield* Deferred.await(gone);
        assert.deepStrictEqual(lost, []);
      }),
    ),
  );
});
