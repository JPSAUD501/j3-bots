// SPDX-License-Identifier: AGPL-3.0-or-later

// The two programs macOS's hands run (mac.ts), in macOS's own JavaScript for
// Automation, which calls the system's functions through its Objective-C
// bridge. The first plays input, one command at a time; the second says what
// the hardware did. They are two because a script that waits for a command
// can do nothing else meanwhile.
//
// What each constant and function means is Read in Apple's headers and
// documentation (Core Graphics' CGEvent.h, CGEventTypes.h and CGEventSource.h,
// HIToolbox's CarbonEventsCore.h); none of it has run on a Mac here. What the
// documentation does not say is marked Assumed.

/**
 * Plays what each line of its input asks, `{"id":…,"do":…}`, and answers each
 * on a line: `{"id":…,"done":…}`, or `{"id":…,"refused":"password"|"failed"}`.
 * Its input ending, as when the app is gone, lets go of everything held.
 */
export const PLAYER = String.raw`
ObjC.import("AppKit");
ObjC.import("Carbon");
ObjC.import("CoreGraphics");
ObjC.import("Foundation");

const SESSION = 1; // kCGSessionEventTap: past the hardware's own, which the watcher counts.
const HARDWARE = 1; // kCGEventSourceStateHIDSystemState: what the person holds, and nothing played here.
const HELD_KEYS = 0x20000 | 0x40000 | 0x80000 | 0x100000; // Shift, Control, Option, Command.
const FLAGS_OF_THE_KEY = 0x200000 | 0x800000; // Numeric pad and fn, which macOS gives the arrows and the like.
const SHIFT = 0x20000;
const CLICK_STATE = 1; // kCGMouseEventClickState
const LINES = 1; // kCGScrollEventUnitLine
const LINES_PER_STEP = 3;
const BUTTONS = {
  left: { number: 0, down: 1, up: 2, dragged: 6 },
  right: { number: 1, down: 3, up: 4, dragged: 7 },
  middle: { number: 2, down: 25, up: 26, dragged: 27 },
};
const MOVED = 5;
const ARRIVES_WITHIN = 0.04; // How long the system may take to say the pointer is where it was put, in seconds.

// A source of its own (kCGEventSourceStatePrivate): the keys the person holds
// are not in what it plays.
const source = $.CGEventSourceCreate(-1);
// By default macOS drops the person's own input for a quarter of a second
// after each event an app plays: here they always come first.
$.CGEventSourceSetLocalEventsSuppressionInterval(source, 0);
for (const state of [0, 1]) $.CGEventSourceSetLocalEventsFilterDuringSuppressionState(source, 7, state);

let button = null;
let modifiers = [];
const flags = () => modifiers.reduce((all, modifier) => all | modifier.flag, 0);
const post = (event) => $.CGEventPost(SESSION, event);
const where = () => {
  const at = $.CGEventGetLocation($.CGEventCreate($()));
  return { x: at.x, y: at.y };
};
// Puts the pointer somewhere without an event of it. Tied to the mouse again at
// once, or the person's own would not move it for a quarter of a second.
const warp = ({ x, y }) => {
  $.CGWarpMouseCursorPosition({ x, y });
  $.CGAssociateMouseAndMouseCursorPosition(true);
};
const mouse = (type, at, number, nth) => {
  const event = $.CGEventCreateMouseEvent(source, type, { x: at.x, y: at.y }, number);
  if (nth > 0) $.CGEventSetIntegerValueField(event, CLICK_STATE, nth);
  $.CGEventSetFlags(event, flags());
  post(event);
};
const keyEvent = (code, down, held) => {
  const event = $.CGEventCreateKeyboardEvent(source, code, down);
  $.CGEventSetFlags(event, (Number($.CGEventGetFlags(event)) & FLAGS_OF_THE_KEY) | held);
  return event;
};
// What an app reads of a keyboard event, by the layout in use or the string set on it.
const writes = (event) => ObjC.unwrap($.NSEvent.eventWithCGEvent(event).characters);
const press = (code, held) => {
  post(keyEvent(code, true, held));
  $.NSThread.sleepForTimeInterval(0.02);
  post(keyEvent(code, false, held));
};
const modify = (modifier, down) => {
  modifiers = modifiers.filter((held) => held.code !== modifier.code);
  if (down) modifiers.push(modifier);
  post(keyEvent(modifier.code, down, flags()));
};
const letGo = () => {
  if (button !== null) {
    const { of, nth, at } = button;
    button = null;
    mouse(of.up, at, of.number, nth);
  }
  for (const modifier of modifiers.slice().reverse()) modify(modifier, false);
};

// Two ways to hand the system a string's bytes through the bridge. Which one
// this macOS takes is Assumed, so an event is posted only once it reads back
// as the text it should type.
const strings = [
  (event, length, bytes) => $.CGEventKeyboardSetUnicodeString(event, length, bytes),
  (event, length, bytes) => {
    ObjC.bindFunction("CGEventKeyboardSetUnicodeString", ["void", ["void *", "unsigned long", "void *"]]);
    $.CGEventKeyboardSetUnicodeString(event, length, bytes);
  },
];
const written = (text, down) => {
  const data = $(text).dataUsingEncoding($.NSUTF16LittleEndianStringEncoding);
  while (strings.length > 0) {
    const event = keyEvent(0, down, 0);
    try {
      strings[0](event, text.length, data.bytes);
      if (writes(event) === text) return event;
    } catch (error) {}
    strings.shift();
  }
  throw new Error("no way to set the text");
};

// The key the layout in use has a character on, plain or with Shift.
const keyFor = (character) => {
  for (const shift of [0, SHIFT]) {
    for (let code = 0; code <= 0x32; code++) {
      if (writes(keyEvent(code, true, shift)) === character) return { code, shift };
    }
  }
  return null;
};

const acts = {
  ready: () => Boolean($.CGPreflightPostEventAccess()),
  pointer: () => ({
    at: where(),
    pressed: [0, 1, 2].some((number) => Boolean($.CGEventSourceButtonState(HARDWARE, number))),
    modified: (Number($.CGEventSourceFlagsState(HARDWARE)) & HELD_KEYS) !== 0,
  }),
  jump: ({ x, y }) => {
    warp({ x, y });
    mouse(MOVED, { x, y }, 0, 0);
    for (let waited = 0; ; waited += 0.004) {
      const at = where();
      if (Math.abs(at.x - x) <= 1 && Math.abs(at.y - y) <= 1) return;
      if (waited >= ARRIVES_WITHIN) throw new Error("the pointer did not get there");
      $.NSThread.sleepForTimeInterval(0.004);
    }
  },
  drag: ({ x, y }) => {
    button.at = { x, y };
    mouse(button.of.dragged, button.at, button.of.number, 0);
  },
  // No event at the end of it: nothing there is told that the pointer came.
  shift: ({ x, y }) => {
    const at = where();
    warp({ x: at.x + x, y: at.y + y });
  },
  // At the point asked for, wherever the pointer is by now.
  button: ({ button: name, down, nth, x, y }) => {
    const of = BUTTONS[name];
    const at = { x, y };
    button = down ? { of, nth, at } : null;
    mouse(down ? of.down : of.up, at, of.number, nth);
  },
  wheel: ({ down, right }) =>
    post(
      $.CGEventCreateScrollWheelEvent2(source, LINES, 2, -down * LINES_PER_STEP, -right * LINES_PER_STEP, 0),
    ),
  modifier: ({ modifier, down }) => modify(modifier, down),
  key: ({ code, character, held }) => {
    let key = character === null ? null : keyFor(character);
    if (key === null && character !== null && held.length === 0) {
      post(written(character, true));
      return post(written(character, false));
    }
    // A layout without the character, as a Cyrillic one: a shortcut is then
    // on the key a US keyboard has it on.
    if (key === null) key = { code, shift: 0 };
    for (const modifier of held) modify(modifier, true);
    press(key.code, flags() | key.shift);
    letGo();
  },
  text: ({ text }) => {
    if ($.IsSecureEventInputEnabled()) throw "password";
    const down = written(text, true);
    const up = written(text, false);
    post(down);
    post(up);
  },
  letGo,
};

function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput;
  const output = $.NSFileHandle.fileHandleWithStandardOutput;
  const answer = (said) =>
    output.writeData($(JSON.stringify(said) + "\n").dataUsingEncoding($.NSUTF8StringEncoding));
  let unread = "";
  for (;;) {
    const data = input.availableData;
    if (Number(data.length) === 0) break;
    unread += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
    const lines = unread.split("\n");
    unread = lines.pop();
    for (const line of lines) {
      const { id, do: asked } = JSON.parse(line);
      try {
        const done = acts[asked.act](asked);
        answer({ id, done: done === undefined ? null : done });
      } catch (error) {
        answer({ id, refused: error === "password" ? "password" : "failed" });
      }
    }
  }
  letGo();
}
`;

/**
 * Prints a reading of the hardware each time it changes, and once a second
 * besides, so that it ends when nobody reads it: `{"moved":…,"used":…,
 * "escape":…,"hears":…}`. The counts are of the hardware's events alone
 * (kCGEventSourceStateHIDSystemState): what an app plays past it is not in
 * them (Read; that the session's events stay out of them is Assumed). No key
 * but Esc is ever asked for.
 */
export const WATCHER = String.raw`
ObjC.import("CoreGraphics");
ObjC.import("Foundation");
const HARDWARE = 1;
const ESCAPE = 0x35;
const MOVES = [5, 6, 7, 27]; // Moved, and dragged with each button.
const USES = [1, 3, 25, 10, 12, 22]; // Buttons down, a key down, a modifier, the wheel.
function run() {
  const output = $.NSFileHandle.fileHandleWithStandardOutput;
  const count = (types) =>
    types.reduce((sum, type) => sum + Number($.CGEventSourceCounterForEventType(HARDWARE, type)), 0);
  const hears = Boolean($.CGPreflightListenEventAccess());
  let printed = "";
  let quiet = 0;
  for (;;) {
    const line = JSON.stringify({
      moved: count(MOVES),
      used: count(USES),
      escape: Boolean($.CGEventSourceKeyState(HARDWARE, ESCAPE)),
      hears,
    });
    quiet += 1;
    if (line !== printed || quiet >= 60) {
      output.writeData($(line + "\n").dataUsingEncoding($.NSUTF8StringEncoding));
      printed = line;
      quiet = 0;
    }
    $.NSThread.sleepForTimeInterval(1 / 60);
  }
}
`;
