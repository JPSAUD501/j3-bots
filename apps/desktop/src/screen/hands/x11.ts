// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenModifier } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import {
  connectX,
  extensionOf,
  parseSetup,
  queryExtension,
  type XConnection,
  type XServer,
} from "../../x11.ts";
import { doubleEscape } from "./doubleEscape.ts";
import { actWith, besideOf, type Fingers } from "./fingers.ts";
import { type Hands, HandsRefused, type OpenHands, type SystemPoint } from "./hands.ts";
import { characterOf, keysymOf, MODIFIER_KEYSYMS, NAMED_KEYSYMS } from "./keysyms.ts";
import {
  CAPS_LOCK,
  type Chord,
  chordForCharacter,
  chordForKeysym,
  chordForShortcut,
  type Keymap,
  keysOf,
  nextStretch,
  parseKeymap,
} from "./x11Keymap.ts";
import {
  fakeInput,
  focusOf,
  getInputFocus,
  getKeyboardState,
  getKeymap,
  getPointerMapping,
  hasRawInput,
  INPUT,
  inputVersion,
  keyboardStateOf,
  lockModifiers,
  mapKey,
  parentOf,
  physicalButton,
  POINTER_ROOT,
  pointerOf,
  queryDevices,
  queryPointer,
  queryTree,
  rawInputOf,
  selectRawInput,
  underPointer,
  useKeyboardExtension,
  xtestDevices,
} from "./x11Requests.ts";

// X11's hands (decision 0193), on the display's own socket (x11.ts). The
// server plays the input as from devices of its own, "XTEST pointer" and
// "XTEST keyboard", and tells every other device's apart, which is how the
// person's is known. X11 says neither that a password is being typed nor that
// a window has more rights, so nothing is refused for either.
//
// A key says only which key it is; the app that gets it asks the server what
// it writes, a little later. So a character the layout has is typed on its own
// key, and any other on a key the keyboard does not have, made to write it.
// Such a key keeps its character for as long as the hands are open: taken
// back at once, an app that is behind would read another in its place.
//
// Each window manager has its own way to say that the window under the pointer
// has the keys, so it is found by watching: once the keys left the app acted
// on for the window the pointer went back to, nothing is typed there, and from
// then on the pointer stays where the hands act (decision 0194). A move of the
// person's is `stirred` then, as it takes the keys along.

/** How long the server has for each request, past the moment another app may hold it whole. */
const ASK_FOR = 2_000;
/** How long apps have to hear that a key now writes something. */
const MAP_HEARD_MS = 60;
/** How long an app that is behind has to read the keys already pressed before one of them writes something else. */
const MAP_READ_MS = 250;
const BETWEEN_CHARACTERS_MS = 6;
/** How long a key stays down when it is not typing. */
const PRESS_MS = 20;
/** How long an app has to take an act up: enough for one that was busy for half a second meanwhile. */
const TAKES_UP_IN_MS = 20;
/** How far off the point the pointer may be found. */
const OFF_BY = 1;

/** The buttons, as apps number them: the wheel's four ways are buttons too. */
const BUTTONS = { left: 1, middle: 2, right: 3 } as const;
const WHEEL = { up: 4, down: 5, left: 6, right: 7 } as const;

const failed = new HandsRefused({ reason: "failed" });
const orFail = <A, R>(
  asked: Effect.Effect<A | null, never, R>,
): Effect.Effect<A, HandsRefused, R> =>
  Effect.filterOrFail(
    asked,
    (answer): answer is A => answer !== null,
    () => failed,
  );
const taken = (told: Effect.Effect<boolean>): Effect.Effect<void, HandsRefused> =>
  Effect.flatMap(told, (all) => (all ? Effect.void : Effect.fail(failed)));

/** An extension's opcode on this server; fails when it has none. */
const opcodeOf = (x: XConnection, name: string) =>
  orFail(
    Effect.map(x.ask(queryExtension(name)), (reply) =>
      reply === null ? null : extensionOf(reply),
    ),
  );

/**
 * Where the pointer is on the X server `server` describes; null when it does
 * not say. Electron knows it there only while it is over the app's windows.
 */
export const x11Pointer = (server: XServer): Effect.Effect<SystemPoint | null> =>
  Effect.gen(function* () {
    const x = yield* connectX({ ...server, timeoutMs: ASK_FOR });
    const root = x === null ? undefined : parseSetup(x.setup)?.screens[server.screen]?.root;
    if (x === null || root === undefined) return null;
    const reply = yield* x.ask(queryPointer(root));
    return reply === null ? null : pointerOf(reply);
  }).pipe(Effect.scoped);

/** Opens the hands of the X server `server` describes, as `OpenHands` says. */
export const openX11Hands =
  (server: XServer): OpenHands =>
  (person, lost) =>
    Effect.gen(function* () {
      let heard: ((event: Uint8Array) => void) | null = null;
      let open = false;
      let ended = false;
      const x = yield* orFail(
        connectX({
          ...server,
          timeoutMs: ASK_FOR,
          onEvent: (event) => heard?.(event),
          onEnd: () => {
            ended = true;
            if (open) lost();
          },
        }),
      );
      const root = parseSetup(x.setup)?.screens[server.screen]?.root;
      if (root === undefined) return yield* failed;
      const xtest = yield* opcodeOf(x, "XTEST");
      const xinput = yield* opcodeOf(x, "XInputExtension");
      const xkb = yield* opcodeOf(x, "XKEYBOARD");
      const version = yield* orFail(x.ask(inputVersion(xinput)));
      yield* orFail(x.ask(useKeyboardExtension(xkb)));
      const devices = xtestDevices(yield* orFail(x.ask(queryDevices(xinput))));
      // Without these two, the person's own input could not be told.
      if (!hasRawInput(version) || devices.keyboard === null) return yield* failed;

      // The map of the keyboard XTEST plays: apps see it from its first key on.
      const keyboard = devices.keyboard;
      let escapes: ReadonlySet<number> = new Set();
      const readKeymap = Effect.gen(function* () {
        const keymap = yield* orFail(
          Effect.map(x.ask(getKeymap(xkb, keyboard)), (reply) =>
            reply === null ? null : parseKeymap(reply),
          ),
        );
        escapes = keysOf(keymap, NAMED_KEYSYMS.escape);
        return keymap;
      });
      yield* readKeymap;

      /** Whether the window under the pointer has the keys, as far as was seen. */
      let follows = false;
      /** Whether no window in particular has them, as last seen: they go to the one under the pointer. */
      let loose = false;
      /**
       * As the pointer last went back: the window with the keys, and those
       * right on the root that it was on, which was acted on, and that it went
       * `back` to. Null while it is lent, and once the person pressed anything,
       * which may move the keys too.
       */
      let left: { readonly keys: number; readonly window: number; readonly back: number } | null =
        null;

      const pressed = doubleEscape();
      heard = (event) => {
        const input = rawInputOf(event, xinput);
        if (input === null || devices.all.has(input.source)) return;
        if (input.kind === "move") return person(follows || loose ? "stirred" : "moved");
        left = null;
        person(pressed(input.kind === "key" && escapes.has(input.key), input.at));
      };
      yield* taken(x.tell([selectRawInput(xinput, root)]));

      /** What is down now, by the request that lets it go. Kept before it is pressed, so nothing down is ever missing. */
      const down = new Map<string, Uint8Array>();
      let capsLocked = false;
      /** The keys the keyboard does not have, and the character each was given. */
      const given = new Map<number, string>();

      /** What puts the keyboard and the mouse back as they were. */
      const letGoRequests = () => [
        ...[...down.values()].toReversed(),
        ...(capsLocked ? [lockModifiers(xkb, CAPS_LOCK, true)] : []),
      ];
      const letGo = Effect.gen(function* () {
        const requests = letGoRequests();
        if (requests.length === 0) return;
        if (!(yield* x.tell(requests))) {
          // The server keeps a key down after the connection that pressed it
          // is gone: another one lets it go.
          const again = yield* connectX({ ...server, timeoutMs: ASK_FOR });
          if (again !== null) {
            yield* again.ask(useKeyboardExtension(xkb));
            yield* again.tell(requests);
          }
        }
        down.clear();
        capsLocked = false;
      }).pipe(Effect.scoped, Effect.uninterruptible);

      const key = (keycode: number, isDown: boolean) =>
        Effect.suspend(() => {
          const up = fakeInput(xtest, INPUT.keyUp, keycode);
          if (isDown) {
            down.set(`key ${keycode}`, up);
            return taken(x.tell([fakeInput(xtest, INPUT.keyDown, keycode)]));
          }
          return Effect.map(taken(x.tell([up])), () => void down.delete(`key ${keycode}`));
        });

      const button = Effect.fnUntraced(function* (asApps: number, isDown: boolean) {
        const mapping = yield* orFail(x.ask(getPointerMapping()));
        const pressing = physicalButton(mapping, asApps);
        const up = fakeInput(xtest, INPUT.buttonUp, pressing);
        if (isDown) {
          down.set(`button ${pressing}`, up);
          return yield* taken(x.tell([fakeInput(xtest, INPUT.buttonDown, pressing)]));
        }
        yield* taken(x.tell([up]));
        down.delete(`button ${pressing}`);
      });

      const modifierKey = (keymap: Keymap, group: number, modifier: ScreenModifier) => {
        const [left, right] = MODIFIER_KEYSYMS[modifier];
        const chord = chordForKeysym(keymap, group, left) ?? chordForKeysym(keymap, group, right);
        return chord === null ? Effect.fail(failed) : Effect.succeed(chord.keycode);
      };

      /** The layout in use, with Caps Lock out of the way until the hands let go. */
      const layout = Effect.gen(function* () {
        const { locked, group } = keyboardStateOf(yield* orFail(x.ask(getKeyboardState(xkb))));
        if ((locked & CAPS_LOCK) !== 0) {
          capsLocked = true;
          yield* taken(x.tell([lockModifiers(xkb, CAPS_LOCK, false)]));
        }
        return group;
      });

      /** The map with keys for as many of `characters` as it takes, and how many those are. */
      const mapFor = Effect.fnUntraced(function* (
        group: number,
        characters: ReadonlyArray<string>,
      ) {
        const keymap = yield* readKeymap;
        // Another program may have changed the layout, and these keys with it.
        for (const [keycode, character] of given) {
          const held = keymap.keys.get(keycode)?.keysyms[0] ?? 0;
          if (characterOf(held) !== character) given.delete(keycode);
        }
        const stretch = nextStretch(keymap, group, new Set(given.keys()), characters);
        if (stretch.length === 0) return yield* failed;
        if (stretch.remap.size === 0) return { keymap, length: stretch.length };
        if ([...stretch.remap.keys()].some((keycode) => given.has(keycode))) {
          yield* Effect.sleep(MAP_READ_MS);
        }
        for (const [keycode, character] of stretch.remap) given.set(keycode, character);
        yield* taken(
          x.tell(
            [...stretch.remap].map(([keycode, character]) => mapKey(keycode, keysymOf(character))),
          ),
        );
        yield* Effect.sleep(MAP_HEARD_MS);
        return { keymap: yield* readKeymap, length: stretch.length };
      });

      const chordIn = (keymap: Keymap, group: number, character: string) => {
        const chord = chordForCharacter(keymap, group, character);
        return chord === null ? Effect.fail(failed) : Effect.succeed(chord);
      };

      /** A chord pressed and let go in one write to the server, so no key of it can stay down. */
      const strike = ({ keycode, held }: Chord): ReadonlyArray<Uint8Array> => [
        ...held.map((around) => fakeInput(xtest, INPUT.keyDown, around)),
        fakeInput(xtest, INPUT.keyDown, keycode),
        fakeInput(xtest, INPUT.keyUp, keycode),
        ...held.toReversed().map((around) => fakeInput(xtest, INPUT.keyUp, around)),
      ];

      const askPointer = orFail(x.ask(queryPointer(root)));
      const askWindow = Effect.map(askPointer, (reply) => underPointer(reply).window);
      const askFocus = Effect.map(orFail(x.ask(getInputFocus())), (reply) => {
        const focus = focusOf(reply);
        loose = focus === POINTER_ROOT;
        return focus;
      });
      const moveTo = (point: SystemPoint) =>
        fakeInput(xtest, INPUT.move, 0, { root, x: Math.round(point.x), y: Math.round(point.y) });

      /** The window right on the root that `window` is in, or is. */
      const outermost = Effect.fnUntraced(function* (window: number) {
        for (let at = window; ;) {
          const parent = parentOf(yield* orFail(x.ask(queryTree(at))));
          if (parent === root || parent === 0) return at;
          at = parent;
        }
      });
      /** Refuses to press a key once the keys went where the pointer did. */
      const keysStayed = Effect.gen(function* () {
        if (left === null) return;
        const { keys, window: actedOn, back } = left;
        const focus = yield* askFocus;
        if (loose) {
          if ((yield* askWindow) === actedOn) return;
        } else {
          // Another window that came meanwhile, and took the keys, is the app's own.
          if (focus === keys || focus === 0 || back === actedOn) return;
          if ((yield* outermost(focus)) !== back) return;
          follows = true;
        }
        return yield* new HandsRefused({ reason: "person" });
      });

      const fingers: Fingers = {
        pointer: Effect.map(askPointer, (reply) => ({
          at: pointerOf(reply),
          ...underPointer(reply),
        })),
        jump: Effect.fnUntraced(function* (to) {
          left = null;
          yield* taken(x.tell([moveTo(besideOf(to)), moveTo(to)]));
          const at = pointerOf(yield* askPointer);
          if (Math.abs(at.x - to.x) > OFF_BY || Math.abs(at.y - to.y) > OFF_BY) {
            return yield* failed;
          }
        }),
        drag: (to) => Effect.suspend(() => taken(x.tell([moveTo(to)]))),
        shift: Effect.fnUntraced(function* (by) {
          const keys = yield* askFocus;
          const window = yield* askWindow;
          const move = { root, x: Math.round(by.x), y: Math.round(by.y) };
          yield* taken(x.tell([fakeInput(xtest, INPUT.move, 1, move)]));
          left = { keys, window, back: yield* askWindow };
        }),
        followsPointer: Effect.suspend(() =>
          follows
            ? Effect.succeed(true)
            : askFocus.pipe(
                Effect.map(() => loose),
                Effect.orElseSucceed(() => false),
              ),
        ),
        takesUpIn: TAKES_UP_IN_MS,
        button: (which, isDown) => button(BUTTONS[which], isDown),
        wheel: (direction) =>
          button(WHEEL[direction], true).pipe(Effect.andThen(button(WHEEL[direction], false))),
        modifier: Effect.fnUntraced(function* (modifier, isDown) {
          const group = keyboardStateOf(yield* orFail(x.ask(getKeyboardState(xkb)))).group;
          yield* key(yield* modifierKey(yield* readKeymap, group, modifier), isDown);
        }),
        key: Effect.fnUntraced(function* (pressing, modifiers) {
          yield* keysStayed;
          const group = yield* layout;
          let keymap = yield* readKeymap;
          let chord: Chord | null;
          if (pressing.length > 1) {
            const named = Object.entries(NAMED_KEYSYMS).find(([name]) => name === pressing);
            chord = named === undefined ? null : chordForKeysym(keymap, group, named[1]);
          } else if (modifiers.some((modifier) => modifier !== "shift")) {
            // Never a key only made to write it: an app knows a shortcut by the keyboard's own.
            const own = [...keymap.keys].filter(([keycode]) => !given.has(keycode));
            chord = chordForShortcut({ ...keymap, keys: new Map(own) }, group, pressing);
          } else {
            keymap = (yield* mapFor(group, [pressing])).keymap;
            chord = chordForCharacter(keymap, group, pressing);
          }
          if (chord === null) return yield* failed;
          const held = new Set<number>();
          for (const modifier of modifiers) held.add(yield* modifierKey(keymap, group, modifier));
          for (const around of chord.held) held.add(around);
          for (const around of held) yield* key(around, true);
          yield* key(chord.keycode, true);
          yield* Effect.sleep(PRESS_MS);
          yield* key(chord.keycode, false);
          for (const around of [...held].toReversed()) yield* key(around, false);
        }),
        type: Effect.fnUntraced(function* (text) {
          const characters = [...text];
          const group = yield* layout;
          for (let at = 0; at < characters.length;) {
            const { keymap, length } = yield* mapFor(group, characters.slice(at));
            for (const character of characters.slice(at, at + length)) {
              yield* keysStayed;
              yield* taken(x.tell(strike(yield* chordIn(keymap, group, character))));
              yield* Effect.sleep(BETWEEN_CHARACTERS_MS);
            }
            at += length;
          }
        }),
        letGo,
      };

      // Before the connection closes, the keys made to write a character write
      // nothing again, once an app that is behind has read them.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          if (given.size === 0) return;
          yield* Effect.sleep(MAP_READ_MS);
          yield* x.tell([...given.keys()].map((keycode) => mapKey(keycode, null)));
        }),
      );
      const hands = yield* actWith(fingers);
      if (ended) return yield* failed;
      open = true;
      return { ...hands, hearsEscape: true, tellsPresses: true } satisfies Hands;
    });
