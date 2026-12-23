// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Reply, readUint8, readUint16, readUint32, request } from "../../x11.ts";

// The requests X11's hands send (x11.ts), and what they read of the replies
// and events: the XTEST extension plays input, version 2 of the X Input
// extension tells whose input is whose, and the X Keyboard Extension (XKB)
// gives and changes the keyboard's map. Each extension's requests take the
// opcode the server gave it.

/** The kinds of input XTEST plays, by the core protocol's events. */
export const INPUT = {
  keyDown: 2,
  keyUp: 3,
  buttonDown: 4,
  buttonUp: 5,
  move: 6,
} as const;
type InputKind = (typeof INPUT)[keyof typeof INPUT];

/**
 * XTestFakeInput: `detail` is a keycode or a button. For a move, `at` is
 * where, on the screen whose root it names or, with a `detail` of 1, by how
 * much from where the pointer is.
 */
export const fakeInput = (
  xtest: number,
  kind: InputKind,
  detail: number,
  at: { readonly root: number; readonly x: number; readonly y: number } | null = null,
): Uint8Array =>
  request(xtest, 2, 9, (view) => {
    view.setUint8(4, kind);
    view.setUint8(5, detail);
    if (at === null) return;
    view.setUint32(12, at.root, true);
    view.setInt16(24, at.x, true);
    view.setInt16(26, at.y, true);
  });

export const queryPointer = (window: number): Uint8Array =>
  request(38, 0, 2, (view) => view.setUint32(4, window, true));

/** Where a QueryPointer reply has the pointer, on the root window it is on. */
export const pointerOf = (reply: Reply): { readonly x: number; readonly y: number } => {
  const view = new DataView(reply.buffer, reply.byteOffset, reply.byteLength);
  return { x: view.getInt16(16, true), y: view.getInt16(18, true) };
};

const ANY_BUTTON = 0x1f00;
/** Shift, Ctrl, Alt (Mod1) and Super (Mod4). */
const MODIFIERS = 0x01 | 0x04 | 0x08 | 0x40;

/** What a QueryPointer reply has down, and the window under the pointer, of those right on the root: 0 for none. */
export const underPointer = (
  reply: Reply,
): { readonly pressed: boolean; readonly modified: boolean; readonly window: number } => ({
  pressed: (readUint16(reply, 24) & ANY_BUTTON) !== 0,
  modified: (readUint16(reply, 24) & MODIFIERS) !== 0,
  window: readUint32(reply, 12),
});

export const getInputFocus = (): Uint8Array => request(43, 0, 1);
/** What a GetInputFocus reply has for the keys going wherever the pointer is, no window having them. */
export const POINTER_ROOT = 1;
/** The window with the keys. */
export const focusOf = (reply: Reply): number => readUint32(reply, 8);

export const queryTree = (window: number): Uint8Array =>
  request(15, 0, 2, (view) => view.setUint32(4, window, true));
/** The window a QueryTree reply's own is in. */
export const parentOf = (reply: Reply): number => readUint32(reply, 12);

export const getPointerMapping = (): Uint8Array => request(117, 0, 1);

/** The button to press so that apps see `button`: a person may have swapped them. */
export const physicalButton = (mapping: Reply, button: number): number => {
  const at = mapping.subarray(32, 32 + readUint8(mapping, 1)).indexOf(button);
  return at === -1 ? button : at + 1;
};

/**
 * ChangeKeyboardMapping of one key, to write `keysym` with or without Shift;
 * `null` has it write nothing. Every keyboard of the session takes the change.
 */
export const mapKey = (keycode: number, keysym: number | null): Uint8Array =>
  request(100, 1, 4, (view) => {
    view.setUint8(4, keycode);
    view.setUint8(5, 2);
    view.setUint32(8, keysym ?? 0, true);
    view.setUint32(12, keysym ?? 0, true);
  });

/** XIQueryVersion: the server then treats the app as one of version 2.2, whose raw events come even while a menu holds the pointer. */
export const inputVersion = (xinput: number): Uint8Array =>
  request(xinput, 47, 2, (view) => {
    view.setUint16(4, 2, true);
    view.setUint16(6, 2, true);
  });

/** Whether an XIQueryVersion reply is of 2.2 or later. */
export const hasRawInput = (reply: Reply): boolean =>
  readUint16(reply, 8) > 2 || (readUint16(reply, 8) === 2 && readUint16(reply, 10) >= 2);

/** XIQueryDevice of every device. */
export const queryDevices = (xinput: number): Uint8Array => request(xinput, 48, 2);

/**
 * The devices XTEST's input comes from: the server makes a pointer and a
 * keyboard with these names for every pair it has. `keyboard` is the first one.
 */
export const xtestDevices = (
  reply: Reply,
): { readonly all: ReadonlySet<number>; readonly keyboard: number | null } => {
  const text = new TextDecoder();
  const all = new Set<number>();
  let keyboard: number | null = null;
  let at = 32;
  for (let left = readUint16(reply, 8); left > 0 && at + 12 <= reply.length; left -= 1) {
    const id = readUint16(reply, at);
    const classes = readUint16(reply, at + 6);
    const nameLength = readUint16(reply, at + 8);
    const name = text.decode(reply.subarray(at + 12, at + 12 + nameLength));
    at += 12 + Math.ceil(nameLength / 4) * 4;
    for (let index = 0; index < classes && at + 4 <= reply.length; index += 1) {
      at += readUint16(reply, at + 2) * 4;
    }
    if (/ XTEST (?:pointer|keyboard)$/.test(name)) all.add(id);
    if (name.endsWith(" XTEST keyboard")) keyboard ??= id;
  }
  return { all, keyboard };
};

const RAW = { keyDown: 13, buttonDown: 15, move: 17, touchDown: 22 } as const;

/** XISelectEvents on the root window, of every device's raw input: keys, buttons, the wheel among them, moves and touches. */
export const selectRawInput = (xinput: number, root: number): Uint8Array =>
  request(xinput, 46, 5, (view) => {
    view.setUint32(4, root, true);
    view.setUint16(8, 1, true);
    // XIAllMasterDevices: each device's input once, as its master passes it on.
    view.setUint16(12, 1, true);
    view.setUint16(14, 1, true);
    view.setUint32(
      16,
      Object.values(RAW).reduce((mask, event) => mask | (1 << event), 0),
      true,
    );
  });

/** What a raw event tells: the device it came from, and whether it moved the pointer, pressed `key`, or did anything else. */
export type RawInput =
  | { readonly kind: "move"; readonly source: number }
  | { readonly kind: "press"; readonly source: number; readonly at: number }
  | { readonly kind: "key"; readonly source: number; readonly at: number; readonly key: number };

/** The raw input an event tells of; `null` for any other event. */
export const rawInputOf = (event: Uint8Array, xinput: number): RawInput | null => {
  if (event.length < 32 || (readUint8(event, 0) & 0x7f) !== 35 || readUint8(event, 1) !== xinput) {
    return null;
  }
  const source = readUint16(event, 20);
  const at = readUint32(event, 12);
  switch (readUint16(event, 8)) {
    case RAW.move:
      return { kind: "move", source };
    case RAW.keyDown:
      return { kind: "key", source, at, key: readUint32(event, 16) };
    case RAW.buttonDown:
    case RAW.touchDown:
      return { kind: "press", source, at };
    default:
      return null;
  }
};

/** XkbUseExtension, version 1.0, before any other request of it. */
export const useKeyboardExtension = (xkb: number): Uint8Array =>
  request(xkb, 0, 2, (view) => view.setUint16(4, 1, true));

/** XKB's name for the keyboard apps see, whichever one its input came from. */
export const CORE_KEYBOARD = 0x100;

/** XkbGetMap: every key's types, keysyms and modifiers, on one keyboard. */
export const getKeymap = (xkb: number, device: number): Uint8Array =>
  request(xkb, 8, 7, (view) => {
    view.setUint16(4, device, true);
    view.setUint16(6, 1 | 2 | 4, true);
  });

/** XkbGetState of the keyboard apps see. */
export const getKeyboardState = (xkb: number): Uint8Array =>
  request(xkb, 4, 2, (view) => view.setUint16(4, CORE_KEYBOARD, true));

export const keyboardStateOf = (
  reply: Reply,
): { readonly locked: number; readonly group: number } => ({
  locked: readUint8(reply, 11),
  group: readUint8(reply, 12),
});

/** XkbLatchLockState: turns the locks in `modifiers` on or off, with no key pressed. */
export const lockModifiers = (xkb: number, modifiers: number, on: boolean): Uint8Array =>
  request(xkb, 5, 4, (view) => {
    view.setUint16(4, CORE_KEYBOARD, true);
    view.setUint8(6, modifiers);
    view.setUint8(7, on ? modifiers : 0);
  });
