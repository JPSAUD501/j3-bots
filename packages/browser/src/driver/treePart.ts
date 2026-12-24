// SPDX-License-Identifier: AGPL-3.0-or-later
import { keyEnd } from "./frameBoxes.ts";
import { ancestorsOf, type ParsedTree, parseTree, type TreeNode } from "./treeNodes.ts";

// What a bot is given of a tree too long for one answer, or of the part it asked for. Where
// lines were left out stands a line of its own that starts with `…`, as no line of a page
// does, and names where to read on from: a ref, or a ref and how far past its line's start.

/** A tree, or a part of one, as it goes to a bot. */
interface TreePart {
  readonly tree: string;
  /** Some of what was asked for is left out. */
  readonly truncated: boolean;
}

/** What a search found: `found` is how many places hold the text, shown or not. */
interface TreeFinds extends TreePart {
  readonly found: number;
}

/** The most places a search shows. */
const MAX_FINDS = 20;
/** The longest element a search shows whole around what it found, its buttons included. */
const WHOLE_FIND = 800;
/** How much a search shows of a longer text before and after what it found there. */
const AROUND_FIND = 300;
/** A list is this many lines or more under one element, and this many of its first are always shown. */
const LIST_LENGTH = 10;
const LIST_SHOWN = 5;
/** Room for the `…` lines. */
const NOTES_ROOM = 600;

/** The most of `text` that fits `limit`, up to a line's end when one is near, never inside a character. */
const fitting = (text: string, limit: number): number => {
  if (text.length <= limit) return text.length;
  const line = text.lastIndexOf("\n", limit);
  if (line > limit / 2) return line;
  return outsideCharacter(text, limit);
};

/** `at`, or the place before it when that is inside a character. */
const outsideCharacter = (text: string, at: number): number => {
  const before = text.charCodeAt(at - 1);
  return before >= 0xd800 && before <= 0xdbff ? at - 1 : at;
};

const written = (node: TreeNode) => "  ".repeat(node.depth) + node.line;

/** Where the lines of a node end in the tree's text. */
const endOf = (tree: ParsedTree, node: TreeNode) =>
  tree.nodes[node.end]?.start ?? tree.text.length + 1;

/** The first `limit` characters of the text from `start`, and where the rest is. */
const forward = (tree: ParsedTree, start: number, limit: number): TreePart => {
  const rest = tree.text.slice(start);
  if (rest.length <= limit) return { tree: rest, truncated: false };
  const length = fitting(rest, limit - NOTES_ROOM);
  const stop = start + length + (rest[length] === "\n" ? 1 : 0);
  // The line it stopped in, or before.
  const last = tree.nodes.findLast((node) => node.start <= stop)?.at ?? 0;
  return {
    tree: `${rest.slice(0, length)}\n… ${tree.nodes.length - last} more lines${readOnFrom(tree, last, stop)}`,
    truncated: true,
  };
};

/** Where a line's key ends in the tree's text. */
const keyEndsAt = (node: TreeNode) => node.start + 2 * node.depth + keyEnd(node.line);

/** How much of a line comes after its key, its end included. */
const saidLength = (node: TreeNode) => node.line.length - keyEnd(node.line) + 1;

/**
 * Where `from` reads on from the character `stop`, in the line `at`: by the ref there or before
 * it, and how much further. Only what lines say after their keys is counted, as an element's box
 * or its focus in a key may not be in the next reading.
 */
const readOnFrom = (tree: ParsedTree, at: number, stop: number): string => {
  const named = tree.nodes.slice(0, at + 1).findLast((node) => node.ref !== undefined);
  const stopped = tree.nodes[at];
  if (named === undefined || stopped === undefined) return "";
  const past = tree.nodes
    .slice(named.at, at)
    .reduce((sum, node) => sum + saidLength(node), Math.max(0, stop - keyEndsAt(stopped)));
  return past === 0 ? ` from ${named.ref}` : ` from ${named.ref}+${past}`;
};

/** The lines of `tree` within `limit`, as `treeWithin` and `cutTree` give them. */
const fitted = (tree: ParsedTree, limit: number): TreePart => {
  if (tree.text.length <= limit) return { tree: tree.text, truncated: false };
  const lists = [tree.roots, ...tree.nodes.map((node) => node.children)]
    .flatMap((items) => {
      const spare = items.slice(LIST_SHOWN);
      const [first] = spare;
      const last = spare.at(-1);
      return first === undefined || last === undefined || items.length < LIST_LENGTH
        ? []
        : [{ spare, last, length: endOf(tree, last) - first.start }];
    })
    .sort((a, b) => b.length - a.length);

  /** What each list leaves out, by the place of the first line of it: how many, and up to where. */
  const cuts = new Map<number, { readonly count: number; readonly end: number }>();
  let over = tree.text.length - (limit - NOTES_ROOM);
  for (const { spare, last } of lists) {
    if (over <= 0) break;
    // A list within one that was cut already is not shown at all.
    if ([...cuts].some(([from, { end }]) => last.at >= from && last.at < end)) continue;
    // The fewest from its end that make room, from one there is a ref to read on from.
    const end = endOf(tree, last);
    const enough = spare.findLastIndex(
      (node) => node.ref !== undefined && end - node.start >= over,
    );
    const from = enough >= 0 ? enough : spare.findIndex((node) => node.ref !== undefined);
    const first = spare[from];
    if (first === undefined) continue;
    cuts.set(first.at, { count: spare.length - from, end: last.end });
    over -= end - first.start;
  }
  if (over > 0) return forward(tree, 0, limit);

  const lines: Array<string> = [];
  for (let at = 0; at < tree.nodes.length;) {
    const node = tree.nodes[at];
    if (node === undefined) break;
    const cut = cuts.get(at);
    if (cut === undefined) {
      lines.push(written(node));
      at += 1;
    } else {
      lines.push(`${"  ".repeat(node.depth)}… ${cut.count} more from ${node.ref}`);
      at = cut.end;
    }
  }
  const cut = lines.join("\n");
  return cut.length > limit ? forward(tree, 0, limit) : { tree: cut, truncated: true };
};

/**
 * A tree within `limit`. The ends of its longest lists are left out first, so what comes after
 * them, such as the button of a page's next results, still shows; when that is not enough, or
 * there is no list, the end of the tree is.
 */
export const cutTree = (text: string, limit: number): TreePart =>
  text.length <= limit ? { tree: text, truncated: false } : fitted(parseTree(text), limit);

/** One element of a tree and all that is under it: undefined when the tree does not have it. */
export const treeWithin = (text: string, ref: string, limit: number): TreePart | undefined => {
  const tree = parseTree(text);
  const node = tree.byRef.get(ref);
  return node === undefined
    ? undefined
    : fitted(parseTree(text.slice(node.start, endOf(tree, node) - 1)), limit);
};

/**
 * Lines of what changed (`treeChange.ts`) within `limit`. What is left out is on the page: the
 * place named is of the first line left out that is there still, or of the element before it when
 * that line has no ref.
 */
export const cutLines = (lines: string, limit: number) => {
  if (lines.length <= limit) return { lines, truncated: false };
  const length = fitting(lines, limit - NOTES_ROOM);
  const marks = lines.split("\n").map((line) => line.slice(0, 1));
  // Without their marks they are lines of a tree, and each lies two characters a line earlier.
  const tree = parseTree(
    lines
      .split("\n")
      .map((line) => line.slice(2))
      .join("\n"),
  );
  const shown = lines.slice(0, length).split("\n").length;
  const inside = lines[length] !== "\n";
  const first = inside ? shown - 1 : shown;
  const isThere = (node: TreeNode) => /[+>~]/.test(marks[node.at] ?? "");
  const next = tree.nodes.slice(first).find(isThere);
  const named = tree.nodes
    .slice(0, (next?.at ?? -1) + 1)
    .findLast((node) => node.ref !== undefined && marks[node.at] !== "-");
  const stop = length - 2 * shown;
  const place =
    next === undefined || named === undefined
      ? ""
      : inside && next.at === first && named === next
        ? readOnFrom(tree, first, stop)
        : ` from ${named.ref}`;
  return {
    lines: `${lines.slice(0, length)}\n… ${tree.nodes.length - first} more lines${place}`,
    truncated: true,
  };
};

const PLACE = /^(.+?)(?:\+(\d+))?$/;

/**
 * The tree from where a `…` line said, whole up to the limit, after the lines that say what it
 * is under: undefined when the tree does not have that ref.
 */
export const treeFrom = (text: string, from: string, limit: number): TreePart | undefined => {
  const [, ref = "", further = "0"] = PLACE.exec(from) ?? [];
  const tree = parseTree(text);
  const node = tree.byRef.get(ref);
  if (node === undefined) return undefined;
  let first = node;
  let past = Number(further);
  for (
    let next = tree.nodes[first.at + 1];
    next !== undefined && past >= saidLength(first);
    next = tree.nodes[first.at + 1]
  ) {
    past -= saidLength(first);
    first = next;
  }
  const start = past === 0 ? first.start : Math.min(keyEndsAt(first) + past, text.length);
  const under = placesOf(first)
    .map((each) => `${written(each)}\n`)
    .join("");
  const above = under.length > limit / 2 ? "" : under;
  // The line a cut fell inside goes on here.
  const goesOn = first.start === start ? "" : `${"  ".repeat(first.depth)}…`;
  const { tree: rest, truncated } = forward(tree, start, limit - above.length - goesOn.length);
  return { tree: above + goesOn + rest, truncated };
};

/** The lines that say where `node` is: a box that only holds others says nothing of it. */
const placesOf = (node: TreeNode) => ancestorsOf(node).filter((each) => each.role !== "generic");

/** Words as a search compares them: in any case, with or without accents. */
const wordsOf = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}|"/gu, "")
    .replace(/\s+/gu, " ")
    .toLowerCase();

/** A character of a value the tree wrote in quotes, its escape read back: a control one parts words. */
const ESCAPE = /\\(x[\da-f]{2}|.)/gi;
const unescaped = (_escape: string, code: string) =>
  code.length > 1
    ? String.fromCharCode(Number.parseInt(code.slice(1), 16))
    : /[bfnrt]/.test(code)
      ? " "
      : code;

/** Where a line's value starts, past its key. */
const valueAt = (line: string) => Math.min(keyEnd(line) + 2, line.length);

/** The words of what follows a line's key. */
const valueWords = (value: string) =>
  wordsOf(value.startsWith('"') ? value.replace(ESCAPE, unescaped) : value).trim();

/** A property of an element, as a link's `/url`: no part of what the page says. */
const isProperty = (node: TreeNode) => node.line.startsWith("- /");

/**
 * What a line holds of the page's own words: its name, or all of a key that is no element's, and
 * its value. Of a property, its value alone.
 */
const saidBy = (node: TreeNode) => {
  const key = isProperty(node)
    ? ""
    : node.role === undefined
      ? node.line.slice(2, keyEnd(node.line))
      : (node.name ?? "");
  const name = wordsOf(key).trim();
  const value = valueWords(node.line.slice(valueAt(node.line)));
  return { name, words: name === "" || value === "" ? name + value : `${name} ${value}` };
};

/**
 * Where in `value` each character of its `valueWords` comes from. Read only for a text too long
 * to show whole, a character at a time, since what a search compares drops and joins some.
 */
const wordPlaces = (value: string): ReadonlyArray<number> => {
  const places: Array<number> = [];
  const pieces = value.startsWith('"') ? /\\(?:x[\da-f]{2}|.)|[^]/giu : /[^]/gu;
  let parted = true;
  for (const { 0: piece, index } of value.matchAll(pieces)) {
    const words = wordsOf(piece.length > 1 ? piece.replace(ESCAPE, unescaped) : piece);
    if (words === " " && parted) continue;
    if (words !== "") parted = words === " ";
    for (let i = 0; i < words.length; i++) places.push(index);
  }
  return places;
};

/** What a sentence is made of, besides the links and buttons in it. */
const RUNNING_TEXT = new Set([
  "text",
  "strong",
  "emphasis",
  "code",
  "mark",
  "time",
  "insertion",
  "deletion",
  "subscript",
  "superscript",
]);

/** What stands apart from what is beside it, whatever either says. */
const BLOCKS = new Set([
  "cell",
  "gridcell",
  "columnheader",
  "rowheader",
  "row",
  "listitem",
  "option",
  "term",
  "definition",
  "paragraph",
  "heading",
]);

/**
 * Whether what is said in `before` and then in `after` would be read as one word without a space.
 * A sign may touch what is beside it, as in the parts of a price.
 */
const needSpace = (before: string, after: string) =>
  /[\p{L}\p{N}]$/u.test(before) && /^[\p{L}\p{N}]/u.test(after);

/** What one line of the tree adds to the page's words. */
interface Said {
  readonly node: TreeNode;
  readonly words: string;
}

/** `node` and the lines it is under, up to the first that holds `other` too. */
const apartFrom = (node: TreeNode, other: TreeNode): ReadonlyArray<TreeNode> => {
  const lines: Array<TreeNode> = [];
  for (
    let at: TreeNode | undefined = node;
    at !== undefined && !(at.at <= other.at && other.at < at.end);
    at = at.parent
  )
    lines.push(at);
  return lines;
};

/**
 * Whether `after`, the next that says something, may follow `before` with no space: the tree does
 * not say whether one stands between them. Two words in elements of their own have one, and so
 * have two blocks, or the cells `1` and `2` would hold `12`, and `1.` and `50` would hold `1.50`.
 */
const mayTouch = (before: Said, after: Said): boolean => {
  const left = apartFrom(before.node, after.node);
  const right = apartFrom(after.node, before.node);
  const among = (roles: ReadonlySet<string>) => (node: TreeNode | undefined) =>
    node?.role !== undefined && roles.has(node.role);
  if ([...left, ...right].some(among(BLOCKS))) return false;
  const runsOn = left.length > 0 && [left.at(-1), right.at(-1)].some(among(RUNNING_TEXT));
  return runsOn || !needSpace(before.words, after.words);
};

/**
 * What each line adds to the page's words, by its place. An element whose name only says again
 * what is under it, as a link with a box in it, adds nothing: the page says it once.
 */
const wordsAdded = (tree: ParsedTree): ReadonlyArray<string> => {
  const added = tree.nodes.map(() => "");
  // From the last, so what is under an element is known before it.
  for (const node of tree.nodes.toReversed()) {
    if (isProperty(node)) continue;
    const { words } = saidBy(node);
    let rest = words;
    for (let at = node.at + 1; at < node.end && rest !== ""; at++) {
      const under = added[at] ?? "";
      const after = rest.slice(under.length);
      // A name that joins two of its parts in one word says what they do not.
      if (!rest.startsWith(under) || needSpace(under, after)) break;
      rest = after.trimStart();
    }
    if (rest !== "") added[node.at] = words;
  }
  return added;
};

/** Between the words of two lines that may have no space between them. */
const MAYBE_SPACE = "\n";

/** Matches `wanted`, words as `wordsOf` gives them, in lines joined by spaces and `MAYBE_SPACE`. */
const joinedWords = (wanted: string) =>
  new RegExp(
    wanted
      .split(" ")
      .map((word) =>
        // Each character by its code, as some mean something in a pattern.
        Array.from(
          { length: word.length },
          (_, i) => `\\u${word.charCodeAt(i).toString(16).padStart(4, "0")}`,
        ).join(`${MAYBE_SPACE}?`),
      )
      .join(`[ ${MAYBE_SPACE}]`),
    "g",
  );

/** One place that holds what was looked for: the lines it runs over, and its words' place in each it was found in. */
interface FindPlace {
  readonly first: number;
  readonly last: number;
  /** From where to where the match goes in the words of `first` and of `last`. */
  readonly from: number;
  to: number;
}

/** The places in `tree` that hold `wanted`, in the page's order. */
const placesHolding = (tree: ParsedTree, wanted: string): ReadonlyArray<FindPlace> => {
  const places: Array<FindPlace> = [];
  // The whole page's words in one line, as a phrase may run over several elements. A property
  // stands in the middle of what its element says, so it is looked through apart.
  const added = wordsAdded(tree);
  let all = "";
  let before: Said | undefined;
  const starts = tree.nodes.map((node) => {
    const words = added[node.at] ?? "";
    if (words === "") return all.length;
    const said = { node, words };
    if (before !== undefined) all += mayTouch(before, said) ? MAYBE_SPACE : " ";
    before = said;
    const start = all.length;
    all += words;
    return start;
  });
  const startOf = (at: number) => starts[at] ?? all.length;
  let at = 0;
  for (const { 0: match, index: found } of all.matchAll(joinedWords(wanted))) {
    const end = found + match.length;
    while (startOf(at + 1) <= found) at += 1;
    let last = at;
    while (startOf(last + 1) < end) last += 1;
    const from = found - startOf(at);
    const to = end - startOf(last);
    const before = places.at(-1);
    // A line shown whole is one place, and so is what is shown together of a longer one.
    if (
      before?.first === at &&
      before.last === at &&
      last === at &&
      ((tree.nodes[at]?.line.length ?? 0) <= WHOLE_FIND || from - before.to <= 2 * AROUND_FIND)
    )
      before.to = to;
    else places.push({ first: at, last, from, to });
  }
  for (const node of tree.nodes) {
    if (!isProperty(node)) continue;
    const from = saidBy(node).words.indexOf(wanted);
    if (from >= 0) places.push({ first: node.at, last: node.at, from, to: from + wanted.length });
  }
  return places.sort((a, b) => a.first - b.first);
};

/** What of a long line a search shows: from where to where in its value. */
type Shown = readonly [from: number, to: number];

/** `line`, too long to show whole, with only `parts` of its value, and where to read on past each. */
const lineParts = (tree: ParsedTree, node: TreeNode, parts: ReadonlyArray<Shown>): string => {
  const value = valueAt(node.line);
  const indent = "  ".repeat(node.depth);
  const joined: Array<[from: number, to: number]> = [];
  for (const [from, to] of parts.toSorted((a, b) => a[0] - b[0])) {
    const before = joined.at(-1);
    if (before !== undefined && from <= before[1]) before[1] = Math.max(before[1], to);
    else joined.push([from, to]);
  }
  // Found in its name alone.
  if (joined.length === 0) joined.push([value, value]);
  const lines = [`${indent}${node.line.slice(0, value)}`];
  for (const [from, to] of joined) {
    const text = `${from > value ? "…" : ""}${node.line.slice(from, to)}`;
    if (lines.length === 1) lines[0] += text;
    else lines.push(`${indent}  ${text}`);
    if (to < node.line.length) {
      const stop = node.start + indent.length + to;
      lines.push(`${indent}  … more of this text${readOnFrom(tree, node.at, stop)}`);
    }
  }
  return lines.join("\n");
};

/** What is shown of `node`'s value around the words from `from` to `to`: none when they are all in its name. */
const aroundWords = (node: TreeNode, from: number, to: number): ReadonlyArray<Shown> => {
  const { name } = saidBy(node);
  const before = name === "" ? 0 : name.length + 1;
  if (to <= before) return [];
  const { line } = node;
  const value = valueAt(line);
  const places = wordPlaces(line.slice(value));
  const placeOf = (word: number) => value + (places[Math.max(0, word - before)] ?? 0);
  const start = placeOf(from) - AROUND_FIND;
  const end = placeOf(to - 1) + 1 + AROUND_FIND;
  // From a word's start to a word's end, where there is one near.
  const space = line.indexOf(" ", start);
  const stop = line.lastIndexOf(" ", end);
  return [
    [
      start <= value
        ? value
        : space >= 0 && space - start < AROUND_FIND / 2
          ? space + 1
          : outsideCharacter(line, start),
      end >= line.length
        ? line.length
        : end - stop < AROUND_FIND / 2
          ? stop
          : outsideCharacter(line, end),
    ],
  ];
};

/**
 * Where a tree holds `find`, each place under the lines that say where it is, with the short
 * element around it whole, so a row comes with its own buttons. Of a text too long for that,
 * what is around the match, and where to read on.
 */
export const treeFind = (text: string, find: string, limit: number): TreeFinds => {
  const tree = parseTree(text);
  const wanted = wordsOf(find).trim();
  const places = wanted === "" ? [] : placesHolding(tree, wanted);
  /** The lines shown so far, with the parts shown of one too long: null for a whole one. */
  const shown = new Map<TreeNode, ReadonlyArray<Shown> | null>();
  /** The lines a place is under, unless they would leave no room for it. */
  const above = (node: TreeNode) => {
    const lines = placesOf(node);
    return lines.reduce((sum, each) => sum + written(each).length, 0) > limit / 2 ? [] : lines;
  };
  let length = 0;
  let told = 0;
  for (const place of places.slice(0, MAX_FINDS)) {
    const more = new Map<TreeNode, ReadonlyArray<Shown> | null>();
    const first = tree.nodes[place.first];
    if (first === undefined) break;
    const whole = [...ancestorsOf(first), first].find(
      (each) => each.end > place.last && sizeOf(tree, each) <= WHOLE_FIND,
    );
    if (whole !== undefined) {
      for (const each of above(whole)) more.set(each, null);
      for (const each of tree.nodes.slice(whole.at, whole.end)) more.set(each, null);
    } else
      for (const node of tree.nodes.slice(place.first, place.last + 1)) {
        // One between that says nothing is no part of the match.
        if (place.first !== place.last && (isProperty(node) || saidBy(node).words === "")) continue;
        for (const each of above(node)) more.set(each, null);
        const from = node.at === place.first ? place.from : 0;
        const to = node.at === place.last ? place.to : saidBy(node).words.length;
        more.set(
          node,
          node.line.length <= WHOLE_FIND
            ? null
            : [...(shown.get(node) ?? []), ...aroundWords(node, from, to)],
        );
      }
    let size = 0;
    for (const [node, parts] of more)
      if (parts !== null || !shown.has(node))
        size += (parts === null ? written(node) : lineParts(tree, node, parts)).length + 1;
    if (told > 0 && length + size > limit - NOTES_ROOM) break;
    for (const [node, parts] of more) shown.set(node, parts);
    length += size;
    told += 1;
  }
  const lines = [...shown]
    .sort(([a], [b]) => a.at - b.at)
    .map(([node, parts]) => (parts === null ? written(node) : lineParts(tree, node, parts)))
    .join("\n");
  const left = places.length - told;
  if (left === 0 && lines.length <= limit)
    return { tree: lines, truncated: false, found: places.length };
  const cut = fitting(lines, limit - NOTES_ROOM);
  // A place too long to show to its end is gone on with from its start.
  const next = places[cut < lines.length ? told - 1 : told];
  const more = left > 0 ? `${left} more places` : "more";
  return {
    tree: `${lines.slice(0, cut)}\n… ${more}${next === undefined ? "" : placeStart(tree, next)}`,
    truncated: true,
    found: places.length,
  };
};

/** Where `from` reads on from a place: the start of its line, or of what is shown of a longer one. */
const placeStart = (tree: ParsedTree, { first, last, from, to }: FindPlace): string => {
  const node = tree.nodes[first];
  if (node === undefined) return "";
  const [part] =
    node.line.length <= WHOLE_FIND
      ? []
      : aroundWords(node, from, first === last ? to : saidBy(node).words.length);
  const at = part === undefined || part[0] <= valueAt(node.line) ? 0 : 2 * node.depth + part[0];
  return readOnFrom(tree, first, node.start + at);
};

const sizeOf = (tree: ParsedTree, node: TreeNode) => endOf(tree, node) - node.start;
