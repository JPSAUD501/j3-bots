// SPDX-License-Identifier: AGPL-3.0-or-later
// The rules follow ego-lite's docs/native-snapshot-ref-requirement.md (MIT License,
// Copyright (c) Citro Labs): blank text goes, an unnamed container with one child gives
// way to it, refs and frame boundaries stay. Only the idea is taken; the code is our own.
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** One line of Playwright's `ai` tree, past its indent and dash, and the lines under it. */
interface Line {
  /** The key as written: the role, the name and the attributes, quoted when YAML needs it. */
  readonly key: string;
  /** What follows the key: nothing, `:` before lines under it, or `: ` and a value. */
  readonly tail: string;
  readonly children: ReadonlyArray<Line>;
}

/** What a line says, as far as compaction needs to know. */
interface Parsed {
  /** `text` for a text line, `/url` or `/placeholder` for a property, else the role. */
  readonly role: string;
  /** The accessible name, when the line shows one. */
  readonly name: string | undefined;
  /** The bracketed attributes by their names: `ref`, `box`, `cursor`, `active`… */
  readonly attributes: ReadonlyArray<string>;
  /** The text after `: `, decoded, when the line has one. */
  readonly value: string | undefined;
}

const decodeName = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));

const ESCAPES: Readonly<Record<string, string>> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

/** A value as Playwright writes it, read back: double-quoted with JSON's escapes and `\xHH`. */
const valueOf = (written: string): string =>
  written.length >= 2 && written.startsWith('"') && written.endsWith('"')
    ? written
        .slice(1, -1)
        .replace(/\\(x[\da-fA-F]{2}|.)/g, (_match, escape: string) =>
          escape.length === 3
            ? String.fromCharCode(Number.parseInt(escape.slice(1), 16))
            : (ESCAPES[escape] ?? escape),
        )
    : written;

/** Where a line's key ends: past its closing quote when YAML made Playwright quote it. */
const keyEnd = (text: string): number => {
  if (!text.startsWith("'")) {
    const colon = text.search(/:(?: |$)/);
    return colon === -1 ? text.length : colon;
  }
  let at = 1;
  for (;;) {
    const quote = text.indexOf("'", at);
    if (quote === -1) return text.length;
    if (text[quote + 1] !== "'") return quote + 1;
    at = quote + 2;
  }
};

const KEY = /^(\S+)(?: ("(?:[^"\\]|\\.)*"))?((?: \[[^\]]+\])*)$/;

const parse = (line: Line): Parsed => {
  const key = line.key.startsWith("'") ? line.key.slice(1, -1).replaceAll("''", "'") : line.key;
  const value = line.tail.startsWith(": ") ? valueOf(line.tail.slice(2)) : undefined;
  const found = KEY.exec(key);
  if (found === null) return { role: key, name: undefined, attributes: [], value };
  const [, role = key, quoted, attributes = ""] = found;
  const name = quoted === undefined ? undefined : Option.getOrUndefined(decodeName(quoted));
  return {
    role,
    name: name === "" ? undefined : name,
    attributes: Array.from(attributes.matchAll(/\[([^\]=]+)/g), (match) => match[1] ?? ""),
    value,
  };
};

/** Text that shows nothing: white space and the zero-width characters. */
const isBlank = (text: string) => /^[\s​-‍⁠﻿]*$/u.test(text);

/**
 * A container that only groups: a `generic` with no name and no sign that
 * it answers a click. Playwright gives a ref to every element a pointer can
 * reach, so a ref alone makes no target; a pointer cursor or the focus does.
 */
const isPlainContainer = (node: Parsed) =>
  node.role === "generic" &&
  node.name === undefined &&
  node.attributes.every((attribute) => attribute === "ref" || attribute === "box");

/** The tree read back into lines, or nothing when a line is not one Playwright writes. */
const read = (tree: string): ReadonlyArray<Line> | undefined => {
  interface Open {
    readonly depth: number;
    readonly children: Array<Line>;
  }
  const root: Array<Line> = [];
  const open: Array<Open> = [{ depth: -1, children: root }];
  for (const raw of tree.split("\n")) {
    const found = /^((?: {2})*)- (.+)$/.exec(raw);
    if (found === null) return undefined;
    const depth = (found[1] ?? "").length / 2;
    while (open.length > 1 && (open[open.length - 1]?.depth ?? -1) >= depth) open.pop();
    const parent = open[open.length - 1];
    // A line deeper than one under the last is not Playwright's.
    if (parent === undefined || depth > parent.depth + 1) return undefined;
    const text = found[2] ?? "";
    const end = keyEnd(text);
    const children: Array<Line> = [];
    parent.children.push({ key: text.slice(0, end), tail: text.slice(end), children });
    open.push({ depth, children });
  }
  return root;
};

const write = (lines: ReadonlyArray<Line>, depth: number, out: Array<string>) => {
  for (const line of lines) {
    // A line whose lines all went, and a value that went, leave the key alone.
    const tail = line.tail === ":" && line.children.length === 0 ? "" : line.tail;
    out.push(`${"  ".repeat(depth)}- ${line.key}${tail}`);
    write(line.children, depth + 1, out);
  }
};

const compactLines = (lines: ReadonlyArray<Line>, named: string | undefined): Array<Line> =>
  lines.flatMap((line): Array<Line> => {
    const parsed = parse(line);
    if (parsed.role === "text") {
      const text = parsed.value ?? "";
      // Blank text shows nothing; text that repeats the name of what holds it says nothing new.
      return isBlank(text) || text === named ? [] : [line];
    }
    const children = compactLines(line.children, parsed.name ?? named);
    const value = parsed.value !== undefined && isBlank(parsed.value) ? undefined : parsed.value;
    const tail = value === undefined ? (children.length > 0 ? ":" : "") : line.tail;
    const kept: Line = { key: line.key, tail, children };
    if (!isPlainContainer(parsed)) return [kept];
    if (value !== undefined) return value === named ? [] : [kept];
    // A container of one thing gives way to it, and one of nothing goes.
    return children.length <= 1 ? children : [kept];
  });

/**
 * Playwright's `ai` tree without what tells a reader nothing: text that
 * shows nothing, text that repeats the name of what holds it, and unnamed
 * containers that hold one thing or none, which give way to what they hold.
 * Every line with a role of its own, a name, a value or a sign that it
 * answers a click stays as it was, with its ref; so does every frame, with
 * what is in it, and the order of what stays. A tree in another shape is
 * left whole.
 */
export const compactTree = (tree: string): string => {
  const lines = read(tree);
  if (lines === undefined) return tree;
  const out: Array<string> = [];
  write(compactLines(lines, undefined), 0, out);
  return out.join("\n");
};
