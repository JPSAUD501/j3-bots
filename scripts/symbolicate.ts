// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- a tool run by plain Node, outside any Effect program.
//
// Says where in the source each position of a stack is, from the symbols file
// of the release the stack is of, without a network:
//
//   node scripts/symbolicate.ts j3-bots-<version>-symbols.tar.gz < stack.txt
//   node scripts/symbolicate.ts j3-bots-<version>-symbols.tar.gz server/bin.mjs:812:14 ...
//
// The text may be anything that holds stacks, such as a server's log. It is
// printed as it came, but each frame in a bundle of the release names the
// function, the source file and the line, and each position on its own is
// followed by them. `dist/symbols`, what scripts/stage-symbols.ts takes from a
// build made here, does as the file.
//
// Lines and columns are as the engine prints them: from 1, but for a column in
// android/index.android.bundle, which is an offset from 0 in Hermes' bytecode.
// Where two systems built a bundle differently, a position with two meanings
// is given both, each with the builds it is of (mergeSymbols in scripts/symbols.ts).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import { SourceMap } from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { text as textOf } from "node:stream/consumers";
import { Visitor, parseSync } from "vite-plus";
import { readJson, text } from "./release-layout.ts";
import { ARTIFACTS, type Artifact, type FunctionMap, buildsIn, readSourceMap } from "./symbols.ts";

// ---------------------------------------------------------------------------
// The function a place in a source file is in. A map says which token a
// position is, not which function holds it, so the source itself is read.

interface Span {
  readonly start: number;
  readonly end: number;
}

interface Named extends Span {
  readonly name: string;
}

const holds = (outer: Span, inner: Span) => outer.start <= inner.start && inner.end <= outer.end;

/** The smallest of `spans` around `inner`. */
const innermost = <A extends Span>(spans: ReadonlyArray<A>, inner: Span): A | undefined => {
  let found: A | undefined;
  for (const span of spans) {
    if (holds(span, inner) && (found === undefined || holds(found, span))) found = span;
  }
  return found;
};

/** The offset in `code` of a line and a column, both from 0. */
const offsetOf = (code: string, line: number, column: number) => {
  let start = 0;
  for (let passed = 0; passed < line; passed += 1) start = code.indexOf("\n", start) + 1;
  return start + column;
};

/** What names the function around a line and a column of a source, both from 0. */
type NameAt = (line: number, column: number) => string | undefined;

/** `a.b.c`, with nothing computed in it. */
const DOTTED = /^[\w$#]+(?:\.[\w$#]+)*$/;

/**
 * The names in a source of JavaScript or TypeScript, or nothing when it does
 * not parse as either. A function with no name of its own goes by what it is
 * written into (a constant, a property, a method), as `Effect.fn` and a
 * component's callbacks are.
 */
const namesInCode = (file: string, code: string): NameAt | undefined => {
  const { program } = parseSync(file, code);
  if (program.body.length === 0) return undefined;
  const functions: Array<Span> = [];
  const classes: Array<Named> = [];
  /** `member` is of the class around it, which its name then starts with. */
  const names: Array<Named & { readonly member: boolean }> = [];
  const name = ({ start, end }: Span, id: Span | null, member = false) => {
    if (id !== null) names.push({ start, end, name: code.slice(id.start, id.end), member });
  };
  const functionNode = (node: Span & { readonly id: Span | null }) => {
    functions.push(node);
    name(node, node.id);
  };
  const classNode = ({ start, end, id }: Span & { readonly id: Span | null }) => {
    if (id !== null) classes.push({ start, end, name: code.slice(id.start, id.end) });
  };
  const member = (node: Span & { readonly key: Span }) => name(node, node.key, true);
  new Visitor({
    FunctionDeclaration: functionNode,
    FunctionExpression: functionNode,
    ArrowFunctionExpression: (node) => void functions.push(node),
    ClassDeclaration: classNode,
    ClassExpression: classNode,
    MethodDefinition: member,
    PropertyDefinition: member,
    Property: (node) => name(node, node.key),
    VariableDeclarator: ({ start, end, id }) => {
      if (id.type === "Identifier") names.push({ start, end, name: id.name, member: false });
    },
    AssignmentExpression: ({ start, end, left }) => {
      const target = code.slice(left.start, left.end);
      if (!DOTTED.test(target)) return;
      const own = target
        .replace(/^(?:this|(?:module\.)?exports)\./, "")
        .replace(".prototype.", ".");
      names.push({ start, end, name: own, member: target.startsWith("this.") });
    },
  }).visit(program);

  return (line, column) => {
    const offset = offsetOf(code, line, column);
    const inside = innermost(functions, { start: offset, end: offset });
    const named = inside && innermost(names, inside);
    const owner = named?.member ? innermost(classes, named) : undefined;
    return owner === undefined ? named?.name : `${owner.name}.${named?.name}`;
  };
};

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** The numbers in a segment of a map's mappings (base64 VLQ). */
const decodeVlq = (segment: string): ReadonlyArray<number> => {
  const numbers: Array<number> = [];
  let value = 0;
  let shift = 0;
  for (const digit of segment) {
    const bits = BASE64.indexOf(digit);
    value += (bits & 31) << shift;
    shift += 5;
    if ((bits & 32) !== 0) continue;
    numbers.push((value & 1) === 1 ? -(value >> 1) : value >> 1);
    value = 0;
    shift = 0;
  }
  return numbers;
};

/**
 * The names Metro wrote into the map of the Android bundle, for a source that
 * does not parse here: React Native's own are written in Flow.
 */
const namesInMap = ({ names, mappings }: FunctionMap): NameAt => {
  const starts: Array<{ line: number; column: number; name: string | undefined }> = [];
  let line = 0;
  let index = 0;
  for (const group of mappings.split(";")) {
    let column = 0;
    for (const segment of group.split(",")) {
      const [columns = 0, indexes = 0, lines = 0] = decodeVlq(segment);
      column += columns;
      index += indexes;
      line += lines;
      starts.push({ line, column, name: names[index] });
    }
  }
  return (atLine, atColumn) => {
    const name = starts.findLast(
      (start) => start.line < atLine || (start.line === atLine && start.column <= atColumn),
    )?.name;
    // `<global>` and `<anonymous>`: in no function, or in one with no name.
    return name?.startsWith("<") ? undefined : name;
  };
};

// ---------------------------------------------------------------------------
// The symbols.

interface Place {
  readonly name: string | undefined;
  /** The source file from the repository's root, the line and the column. */
  readonly at: string;
}

/** Reads one bundle's map: where a line and a column, as the engine prints them, are in the source. */
const openMap = (artifact: Artifact, file: string) => {
  const { names, mappings, sources, sourcesContent, functionMaps } = readSourceMap(file);
  const map = new SourceMap({
    file: "",
    version: 3,
    sourceRoot: "",
    names: [...names],
    mappings,
    // By index: two versions of a dependency have the same path in the symbols.
    sources: sources.map((_, index) => String(index)),
    sourcesContent: [],
  });
  const read = new Map<number, NameAt>();
  const readNames = (index: number, source: string): NameAt => {
    const code = sourcesContent[index];
    const functions = functionMaps[index];
    return (
      (typeof code === "string" ? namesInCode(source, code) : undefined) ??
      (functions === undefined ? () => undefined : namesInMap(functions))
    );
  };
  return (line: number, column: number): Place | undefined => {
    const entry = map.findEntry(line - 1, artifact === "android" ? column : column - 1);
    // Past the end of a line's mappings, Node answers with an earlier line's last one.
    if (!("originalSource" in entry) || entry.generatedLine !== line - 1) return undefined;
    const index = Number(entry.originalSource);
    const source = sources[index];
    if (typeof source !== "string") return undefined;
    const nameAt = read.get(index) ?? readNames(index, source);
    read.set(index, nameAt);
    return {
      name: nameAt(entry.originalLine, entry.originalColumn),
      at: `${source}:${entry.originalLine + 1}:${entry.originalColumn + 1}`,
    };
  };
};

/** A place, and the builds of the bundle it is right for when they differ. */
interface PlaceInBuild extends Place {
  readonly build: string | undefined;
}

/**
 * The symbols in `folder`: where a position in a bundle, named with or without
 * its folder, is. More than one place only where the builds of a bundle differ.
 */
const openSymbols = (folder: string) => {
  const opened = new Map<string, ReturnType<typeof openMap>>();
  return (path: string, line: number, column: number): ReadonlyArray<PlaceInBuild> => {
    const [name = "", parent] = path.split(/[\\/]/).reverse();
    const holding = ARTIFACTS.filter((artifact) =>
      NodeFS.existsSync(NodePath.join(folder, artifact, `${name}.map`)),
    );
    const artifact =
      holding.find((each) => each === parent) ?? (holding.length === 1 ? holding[0] : undefined);
    if (artifact === undefined) return [];
    const places: Array<PlaceInBuild> = [];
    for (const build of [undefined, ...buildsIn(NodePath.join(folder, artifact))]) {
      const file = NodePath.join(folder, artifact, build ?? "", `${name}.map`);
      if (!NodeFS.existsSync(file)) continue;
      const placeAt = opened.get(file) ?? openMap(artifact, file);
      opened.set(file, placeAt);
      const place = placeAt(line, column);
      if (place !== undefined && !places.some(({ at }) => at === place.at)) {
        places.push({ ...place, build });
      }
    }
    return places;
  };
};

// ---------------------------------------------------------------------------
// The text.

/**
 * The end of a position in a bundle. What is before it is read backwards from
 * here: a pattern that began with the path would try each letter of a long
 * run of them, such as a file in base64 in a log, as its start.
 */
const POSITION = /\.(?:[cm]?js|bundle):(?<line>\d+):(?<column>\d+)/g;

/** What may stand right before a position on its own. */
const BEFORE_PATH = /[\s"'`,;=<>[\]{}|]/;

interface Reference {
  /** The path of the bundle, but for its suffix. */
  readonly path: string;
  /** For a frame: how much of the text comes before what the place replaces. */
  readonly kept?: number;
  /** For a frame whose path is in parentheses: the function the engine names. */
  readonly name?: string;
}

/** Where the last match of `pattern` that leaves something after it ends. */
const endOfLast = (pattern: RegExp, text: string): number | undefined => {
  let end: number | undefined;
  for (const match of text.matchAll(pattern)) {
    if (match.index + match[0].length < text.length) end = match.index + match[0].length;
  }
  return end;
};

/** What is after the last parenthesis of `text`. */
const afterParentheses = (text: string) =>
  text.slice(Math.max(text.lastIndexOf("("), text.lastIndexOf(")")) + 1);

/**
 * What the text of a line up to a bundle's suffix ends with: a frame as V8 and
 * Hermes print one (`at name (path`, `at path`), whose path may hold spaces, or
 * a path on its own.
 */
const readReference = (before: string): Reference => {
  const tail = afterParentheses(before);
  const start = before.length - tail.length;
  // Hermes writes `address at` before the path.
  const pathIn = (text: string) => text.replace(/^address at /, "");
  if (before[start - 1] === "(") {
    const head = afterParentheses(before.slice(0, start - 1));
    const at = head.endsWith(" ") ? endOfLast(/\bat (?:async )?/g, head) : undefined;
    if (at !== undefined) {
      return { path: pathIn(tail), kept: start - 1 - head.length + at, name: head.slice(at, -1) };
    }
  } else {
    // At the start of a line, which in a line of JSON is after a written-out `\n`.
    const at = endOfLast(/(?:^|\\n)\s*at (?:async )?/g, tail);
    if (at !== undefined) return { path: pathIn(tail.slice(at)), kept: start + at };
  }
  return { path: tail.split(BEFORE_PATH).at(-1) ?? "" };
};

/** `input`, with the places of the positions in it, and how many had one. */
const symbolicate = (input: string, placesAt: ReturnType<typeof openSymbols>) => {
  let output = "";
  let copied = 0;
  let searched = 0;
  let found = 0;
  for (const match of input.matchAll(POSITION)) {
    const { line, column } = match.groups ?? {};
    const between = input.slice(searched, match.index);
    const before = between.slice(between.lastIndexOf("\n") + 1);
    const end = match.index + match[0].length;
    searched = end;
    const { path, kept, name } = readReference(before);
    const suffix = match[0].slice(0, match[0].indexOf(":"));
    const places = placesAt(`${path}${suffix}`, Number(line), Number(column));
    if (places.length === 0) continue;
    found += 1;
    const where = places
      .map((place) => {
        const called = place.name ?? name;
        const at = called === undefined ? place.at : `${called} (${place.at})`;
        return place.build === undefined ? at : `${at} in the build of ${place.build}`;
      })
      .join(" or ");
    if (kept === undefined) {
      output += `${input.slice(copied, end)} -> ${where}`;
      copied = end;
    } else {
      output += `${input.slice(copied, match.index - before.length + kept)}${where}`;
      // The parenthesis after a frame's path is in `where`; any other is the text's.
      copied = name !== undefined && input[end] === ")" ? end + 1 : end;
    }
  }
  return { output: output + input.slice(copied), found };
};

const [symbols, ...positions] = process.argv.slice(2);
if (symbols === undefined) {
  throw new Error("Name the release's symbols file: j3-bots-<version>-symbols.tar.gz.");
}
const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-symbolicate-"));
try {
  let folder = symbols;
  if (!NodeFS.statSync(symbols).isDirectory()) {
    folder = work;
    NodeChildProcess.execFileSync(
      "tar",
      ["-xzf", NodePath.resolve(symbols), "--strip-components=1"],
      { cwd: work, stdio: "inherit" },
    );
  }
  const release = NodePath.join(folder, "release.json");
  const version = NodeFS.existsSync(release) ? text(readJson(release), "version") : undefined;
  if (version !== undefined) console.error(`Symbols of J3 Bots ${version}`);

  const input = positions.length > 0 ? positions.join("\n") : await textOf(process.stdin);
  const { output, found } = symbolicate(input, openSymbols(folder));
  process.stdout.write(output.endsWith("\n") ? output : `${output}\n`);
  if (found === 0) {
    console.error(
      "No position in it is in a bundle of these symbols. Are they of the same version?",
    );
    process.exitCode = 1;
  }
} finally {
  NodeFS.rmSync(work, { recursive: true, force: true });
}
