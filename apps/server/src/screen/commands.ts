// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ComputerSystem,
  MAX_LABEL_LENGTH,
  MAX_SCREEN_TEXT_LENGTH,
  SCREEN_MODIFIERS,
  SCREEN_NAMED_KEYS,
  type ScreenArea,
  ScreenCommand,
  type ScreenModifier,
  type ScreenPen,
  type ScreenPoint,
} from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * The commands a model writes on a screen run, one per line, as
 * `packages/prompts/src/screen.ts` teaches them. A line is read once it ends,
 * so each command leaves for the app while the model still writes the next;
 * the words of a `say`, a `done` or a `leave`, the frame of a `box` and the way to a
 * `click` can be shown before that (`soFar`), and a text typed (`textOf`).
 */

/** What one line of a reply says. */
export type ReadLine =
  /** The commands it stands for, in order: one, but for a `fill`, or a `type` that is long or has tabs in it. */
  | { readonly _tag: "commands"; readonly commands: ReadonlyArray<ScreenCommand> }
  /** Nothing to do before the person says more. */
  | { readonly _tag: "listen" }
  /** Nothing to run: blank, a code fence, or words that are no command. */
  | { readonly _tag: "nothing" }
  /** It starts as a command and cannot be read as one. */
  | { readonly _tag: "unread" };

const NOTHING: ReadLine = { _tag: "nothing" };
const UNREAD: ReadLine = { _tag: "unread" };

const VERBS = new Set([
  "click",
  "move",
  "drag",
  "scroll",
  "key",
  "type",
  "erase",
  "fill",
  "wait",
  "doing",
  "box",
  "draw",
  "clear",
  "say",
  "ask",
  "done",
  "leave",
  "listen",
]);

const decodeCommand = Schema.decodeUnknownOption(ScreenCommand);

const commandsOf = (commands: ReadonlyArray<unknown>): ReadLine => {
  const decoded = Option.all(commands.map((command) => decodeCommand(command)));
  return Option.match(decoded, {
    onNone: () => UNREAD,
    onSome: (read) => ({ _tag: "commands", commands: read }),
  });
};

/** Text no longer than a label may be, on one line; null when it says nothing. */
const labelOf = (text: string): string | null => {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  return trimmed.length <= MAX_LABEL_LENGTH
    ? trimmed
    : `${trimmed.slice(0, MAX_LABEL_LENGTH - 1).trimEnd()}…`;
};

const wordsOf = (text: string): string | null => {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed.slice(0, MAX_SCREEN_TEXT_LENGTH);
};

/** Text to type, in pieces no longer than one command takes, no character cut in two. */
const pieces = (text: string): ReadonlyArray<string> => {
  const found: Array<string> = [];
  let piece = "";
  for (const character of text) {
    if (piece.length + character.length > MAX_SCREEN_TEXT_LENGTH) {
      found.push(piece);
      piece = "";
    }
    piece += character;
  }
  if (piece !== "") found.push(piece);
  return found;
};

/** `text` as the hands take it: a tab in it is the key, and nothing else in it is one. */
export const typing = (text: string): ReadonlyArray<ScreenCommand> =>
  text
    .split("\t")
    .flatMap((part, at) => [
      ...(at === 0 ? [] : [{ _tag: "key", held: [], key: "tab" } as const]),
      ...pieces(part.replace(/\p{Cc}/gu, "")).map(
        (piece) => ({ _tag: "type", text: piece }) as const,
      ),
    ]);

/** The text that `commands` type, as `typing` was given it. */
export const typedBy = (commands: ReadonlyArray<ScreenCommand>): string =>
  commands
    .map((command) => {
      if (command._tag === "type") return command.text;
      return command._tag === "key" && command.key === "tab" ? "\t" : "";
    })
    .join("");

/** The screen a line is for: whose keys it presses, and the picture its points are on. */
export interface ReadOn {
  readonly system: ComputerSystem;
  readonly picture: { readonly width: number; readonly height: number };
}

const POINT = /^(\d{1,5}),(\d{1,5})$/;

/**
 * A point of the picture; null when it is none. One on its far edge is its
 * last pixel; one beyond is a mistake, better told than clicked somewhere near.
 */
const pointOn =
  ({ width, height }: ReadOn["picture"]) =>
  (word: string | undefined): ScreenPoint | null => {
    const match = word === undefined ? null : POINT.exec(word);
    if (match === null) return null;
    const x = Number(match[1]);
    const y = Number(match[2]);
    return x > width || y > height
      ? null
      : { x: Math.min(x, width - 1), y: Math.min(y, height - 1) };
  };

/** The area between two points of the picture, whichever corners they are; null when either is none. */
const areaOn = (picture: ReadOn["picture"]) => {
  const pointOf = pointOn(picture);
  return (one: string | undefined, other: string | undefined): ScreenArea | null => {
    const [a, b] = [pointOf(one), pointOf(other)];
    return a === null || b === null
      ? null
      : {
          from: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
          to: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) },
        };
  };
};

/** `412, 300` as `412,300`. */
const joined = (head: string): string => head.replace(/(\d)\s*,\s*(?=\d)/g, "$1,");

const isModifier = (word: string): word is ScreenModifier =>
  SCREEN_MODIFIERS.some((modifier) => modifier === word);

/** Other names models give a key, as this grammar's own. */
const KEY_ALIASES: ReadonlyMap<string, string> = new Map([
  ["control", "ctrl"],
  ["cmd", "meta"],
  ["command", "meta"],
  ["win", "meta"],
  ["super", "meta"],
  ["option", "alt"],
  ["return", "enter"],
  ["esc", "escape"],
  ["del", "delete"],
  ["pgup", "pageup"],
  ["pgdn", "pagedown"],
]);

const keyName = (word: string): string => {
  const lower = word.toLowerCase();
  return KEY_ALIASES.get(lower) ?? lower;
};

const NAMED = new Set<string>(SCREEN_NAMED_KEYS);

/** `ctrl+shift+s` as the keys held and the one pressed; null when it is neither. */
const chordOf = (word: string) => {
  const names = word.split("+").map(keyName);
  const key = names.at(-1);
  const held = names.slice(0, -1);
  if (key === undefined || !(NAMED.has(key) || key.length === 1)) return null;
  return held.every(isModifier) ? { held: [...new Set(held)], key } : null;
};

const BUTTONS = new Set(["left", "right", "middle"]);
const TIMES: ReadonlyMap<string, number> = new Map([
  ["double", 2],
  ["triple", 3],
]);

const clickOf = (words: ReadonlyArray<string>, at: ScreenPoint | null, name: string): ReadLine => {
  let button = "left";
  let times = 1;
  const held = new Set<ScreenModifier>();
  for (const word of words) {
    const count = TIMES.get(word);
    const keys = word.split("+").map(keyName);
    if (BUTTONS.has(word)) button = word;
    else if (count !== undefined) times = count;
    else if (keys.every(isModifier)) for (const key of keys) held.add(key);
    else return UNREAD;
  }
  return commandsOf([{ _tag: "click", at, button, times, held: [...held], target: labelOf(name) }]);
};

/** The colors a drawing's are named by. Any other is written as `#1f6feb`. */
const COLORS: ReadonlyMap<string, string> = new Map([
  ["red", "#e03131"],
  ["orange", "#f76707"],
  ["yellow", "#ffd43b"],
  ["green", "#2f9e44"],
  ["blue", "#1971c2"],
  ["purple", "#9c36b5"],
  ["pink", "#f06595"],
  ["brown", "#8f5a34"],
  ["gray", "#868e96"],
  ["black", "#1a1a1a"],
  ["white", "#ffffff"],
]);

/** What `draw` was given to draw, how it looks and where, in whatever order that is written. */
const drawOf = (
  [kind, ...rest]: ReadonlyArray<string>,
  picture: ReadOn["picture"],
  text: string,
): ReadLine => {
  let color: ScreenPen["color"] = null;
  let weight: ScreenPen["weight"] = "normal";
  let filled = false;
  const places: Array<string> = [];
  for (const word of rest) {
    const named = COLORS.get(word) ?? (/^#[\da-f]{6}$/i.test(word) ? word.toLowerCase() : null);
    if (/^\d/.test(word)) places.push(word);
    else if (named !== null) color = named;
    else if (word === "thin" || word === "thick") weight = word;
    else if (word === "filled") filled = true;
    else return UNREAD;
  }
  const shape = () => {
    switch (kind) {
      case "line":
      case "curve":
      case "arrow":
        return {
          _tag: "path",
          points: places.map(pointOn(picture)),
          smooth: kind !== "line",
          arrow: kind === "arrow",
          filled,
        };
      case "circle":
      case "rect":
        return {
          _tag: kind === "rect" ? "rect" : "oval",
          area: places.length === 2 ? areaOn(picture)(places[0], places[1]) : null,
          filled,
        };
      case "text":
        return { _tag: "text", at: pointOn(picture)(places[0]), text: labelOf(text) };
      default:
        return null;
    }
  };
  return commandsOf([{ _tag: "draw", shape: shape(), pen: { color, weight } }]);
};

/** A line in its parts: its verb, the words after it, and its text, null before a colon opens one. */
const partsOf = (written: string) => {
  const line = written.replace(/\r$/, "");
  const colon = line.indexOf(":");
  const [verb = "", ...words] = joined(colon === -1 ? line : line.slice(0, colon))
    .trim()
    .split(/\s+/);
  // One space after the colon is the grammar's; any other is the text's.
  return { verb, words, text: colon === -1 ? null : line.slice(colon + 1).replace(/^ /, "") };
};

/** What types a text, whole or still being written: what is done `before` the first of it. */
export interface TextLine {
  readonly before: ReadonlyArray<ScreenCommand>;
  readonly text: string;
}

/** The text a `type` or a `fill` types, from its colon on; null for any other line. */
export const textOf = (line: string, { system, picture }: ReadOn): TextLine | null => {
  const { verb, words, text } = partsOf(line);
  if (text === null) return null;
  if (verb === "type") return words.length === 0 ? { before: [], text } : null;
  if (verb !== "fill" || words.length !== 1) return null;
  const at = pointOn(picture)(words[0]);
  if (at === null) return null;
  const all = system === "macos" ? "meta" : "ctrl";
  return {
    before: [
      { _tag: "click", at, button: "left", times: 1, held: [], target: null },
      { _tag: "key", held: [all], key: "a" },
    ],
    text,
  };
};

/** What empties a field whose text is all selected, for a `fill` with none of its own. */
export const EMPTIES: ScreenCommand = { _tag: "key", held: [], key: "delete" };

/** What a whole line says. Where it gives words, they follow the first colon, as they are. */
export const readLine = (line: string, on: ReadOn): ReadLine => {
  const { picture } = on;
  const pointOf = pointOn(picture);
  const areaOf = areaOn(picture);
  const { verb, words, text: given } = partsOf(line);
  if (!VERBS.has(verb)) return NOTHING;
  const text = given ?? "";
  const plain = words.length === 0;
  switch (verb) {
    case "click":
      return clickOf(words.slice(0, -1), pointOf(words.at(-1)), text);
    case "move":
      return commandsOf([{ _tag: "move", at: pointOf(words[0]) }]);
    case "drag":
      return commandsOf([{ _tag: "drag", from: pointOf(words[0]), to: pointOf(words[1]) }]);
    case "box":
      return commandsOf([{ _tag: "box", area: areaOf(words[0], words[1]), text: labelOf(text) }]);
    case "draw":
      return drawOf(words, picture, text);
    case "clear":
      return plain ? commandsOf([{ _tag: "clear" }]) : NOTHING;
    case "scroll": {
      const [direction, steps, at] = words;
      return commandsOf([
        { _tag: "scroll", direction, steps: Number(steps ?? Number.NaN), at: pointOf(at) },
      ]);
    }
    case "key": {
      const chord = chordOf(words[0] ?? "");
      return chord === null || words.length > 1
        ? UNREAD
        : commandsOf([{ _tag: "key", held: chord.held, key: chord.key }]);
    }
    case "type":
    case "fill": {
      const types = textOf(line, on);
      if (types === null || (verb === "type" && text === "")) return UNREAD;
      return commandsOf([...types.before, ...(text === "" ? [EMPTIES] : typing(text))]);
    }
    case "erase":
      return plain && text !== "" ? commandsOf([{ _tag: "erase", text }]) : UNREAD;
    case "wait":
      return words[0] === "user"
        ? commandsOf([{ _tag: "wait-user" }])
        : commandsOf([{ _tag: "wait", ms: Number(words[0] ?? Number.NaN) }]);
    case "doing":
      return plain ? commandsOf([{ _tag: "doing", text: labelOf(text) }]) : NOTHING;
    case "say":
      return plain ? commandsOf([{ _tag: "say", text: wordsOf(text) }]) : NOTHING;
    case "ask":
      // It is about the box before it: a place written here too says nothing more.
      return words.every((word) => POINT.test(word))
        ? commandsOf([{ _tag: "ask", text: labelOf(text) }])
        : UNREAD;
    case "done":
    case "leave":
      return plain
        ? commandsOf([{ _tag: "done", text: wordsOf(text), leaves: verb === "leave" }])
        : NOTHING;
    case "listen":
      return plain ? { _tag: "listen" } : NOTHING;
    default:
      return NOTHING;
  }
};

/** What a line still being written can already show: its words so far, the frame they are about, or where it clicks. */
export type SoFar =
  | { readonly _tag: "words"; readonly text: string }
  | { readonly _tag: "aim"; readonly at: ScreenPoint }
  | { readonly _tag: "frame"; readonly area: ScreenArea };

const SPOKEN = /^\s*(?:say|done|leave)\s*:\s*(\S.*)$/s;
const CLICKS = /^\s*click\s(?:[^:]*\s)?(\d+\s*,\s*\d+)\s*:/;
const FRAMED = /^\s*box\s+(\d+\s*,\s*\d+)\s+(\d+\s*,\s*\d+)\s*:/;

/** What an unfinished `say`, `done`, `leave`, `box` or `click` can already show; null for any other line. */
export const soFar = (unfinished: string, { picture }: Pick<ReadOn, "picture">): SoFar | null => {
  const spoken = SPOKEN.exec(unfinished)?.[1];
  if (spoken !== undefined) {
    return { _tag: "words", text: spoken.slice(0, MAX_SCREEN_TEXT_LENGTH) };
  }
  const clicks = CLICKS.exec(unfinished)?.[1];
  if (clicks !== undefined) {
    const at = pointOn(picture)(joined(clicks));
    return at === null ? null : { _tag: "aim", at };
  }
  const [, from, to] = FRAMED.exec(unfinished) ?? [];
  if (from === undefined || to === undefined) return null;
  const area = areaOn(picture)(joined(from), joined(to));
  return area === null ? null : { _tag: "frame", area };
};

/** Cuts a reply into its lines as its pieces come. */
export const lineCutter = () => {
  let rest = "";
  return {
    /** The lines `piece` completes, in order. */
    take: (piece: string): ReadonlyArray<string> => {
      const lines = (rest + piece).split("\n");
      rest = lines.pop() ?? "";
      return lines;
    },
    /** The line still being written. */
    unfinished: () => rest,
    /** The last line, once the reply ended without closing it. */
    end: (): string => {
      const last = rest;
      rest = "";
      return last;
    },
  };
};
