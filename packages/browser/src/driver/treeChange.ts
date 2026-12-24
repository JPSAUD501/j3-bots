// SPDX-License-Identifier: AGPL-3.0-or-later
import { keyEnd } from "./frameBoxes.ts";
import { parseTree, type TreeNode } from "./treeNodes.ts";

// What changed between two readings of one page, as a bot reads it: the lines that did, in
// place. It rests on the browser keeping an element's ref for as long as its document, its
// role and its name stay, so a line with the same ref is the same element.

/** `none`: the two say the same. `focus`: only where the page's focus is differs. */
type TreeChangeKind = "none" | "focus" | "changed";

interface TreeChange {
  readonly kind: TreeChangeKind;
  /**
   * The changed lines, each after a mark: `+` one that was not there, `>` one that was elsewhere,
   * `~` one that was here, both as they are now, `-` one that is gone with all that was still under
   * it. A line with no mark did not change: it is there to say where the others are.
   */
  readonly lines: string;
}

type Mark = " " | "+" | ">" | "~" | "-";

/** The longest line kept whole when it only says where another is, or what is gone. */
const PLACE_LINE = 160;

/** `line` as it says where another one is: without its value, when it is a long one. */
const placeLine = (line: string) =>
  line.length <= PLACE_LINE ? line : `${line.slice(0, keyEnd(line))}: …`;

/** A line that is gone, cut short: the bot has it whole from before. */
const goneLine = (node: TreeNode) => {
  const line = node.line.length <= PLACE_LINE ? node.line : `${node.line.slice(0, PLACE_LINE)}…`;
  return node.children.length === 0 ? line.replace(/:$/, "") : line;
};

/** What a line says, whether or not the page's focus is there. */
const sayingOf = (node: TreeNode) => (node.active ? node.line.replace(" [active]", "") : node.line);

/** A name for each sibling that is the same in both trees: its ref, or what it says and how many said it before. */
const keysOf = (siblings: ReadonlyArray<TreeNode>): ReadonlyArray<string> => {
  const said = new Map<string, number>();
  return siblings.map((node) => {
    if (node.ref !== undefined) return node.ref;
    const saying = sayingOf(node);
    const before = said.get(saying) ?? 0;
    said.set(saying, before + 1);
    return `${before} ${saying}`;
  });
};

/** The places in `values` of its longest run that only grows, negative ones left out. */
const longestGrowing = (values: ReadonlyArray<number>): ReadonlySet<number> => {
  /** Where the best run of each length ends, and what comes before each place in its run. */
  const ends: Array<number> = [];
  const before = new Map<number, number>();
  for (const [at, value] of values.entries()) {
    if (value < 0) continue;
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((values[ends[middle] ?? 0] ?? 0) < value) low = middle + 1;
      else high = middle;
    }
    const last = low === 0 ? undefined : ends[low - 1];
    if (last !== undefined) before.set(at, last);
    ends[low] = at;
  }
  const kept = new Set<number>();
  for (let at = ends.at(-1); at !== undefined; at = before.get(at)) kept.add(at);
  return kept;
};

/** What of `now` changed since `before`, both of one document. */
export const treeChange = (before: string, now: string): TreeChange => {
  if (before === now) return { kind: "none", lines: "" };
  const earlier = parseTree(before);
  const later = parseTree(now);
  const out: Array<string> = [];
  let kind: TreeChangeKind = "none";
  /** The unmarked lines above the one being compared, not yet written. */
  const above: Array<TreeNode> = [];

  const write = (mark: Mark, depth: number, line: string) =>
    out.push(`${mark} ${"  ".repeat(depth)}${line}`);
  /** A changed line, after those that say where it is. */
  const changed = (mark: Exclude<Mark, " ">, depth: number, line: string) => {
    for (const place of above)
      // A box that only holds others says nothing of where they are.
      if (place.role !== "generic" || place.children.length === 0)
        write(" ", place.depth, placeLine(place.line));
    above.length = 0;
    write(mark, depth, line);
  };

  /** An element that was not at this place: a new one, or one that moved here and is still itself. */
  const added = (node: TreeNode) => {
    const was = node.ref === undefined ? undefined : earlier.byRef.get(node.ref);
    changed(was === undefined ? "+" : ">", node.depth, node.line);
    if (was === undefined) for (const child of node.children) added(child);
    else siblings(was.children, node.children);
  };

  /** Siblings that left one place, but for those told where they moved to: the first and the last name a long run. */
  const gone = (left: ReadonlyArray<TreeNode>) => {
    const nodes = left.filter(({ ref }) => ref === undefined || !later.byRef.has(ref));
    const [first] = nodes;
    const last = nodes.at(-1);
    if (first === undefined || last === undefined) return;
    if (nodes.length <= 4) {
      for (const node of nodes) changed("-", node.depth, goneLine(node));
      return;
    }
    changed("-", first.depth, goneLine(first));
    write("-", first.depth, `… and the ${nodes.length - 2} after it, up to and with:`);
    write("-", last.depth, goneLine(last));
  };

  /** One element in both trees. */
  const same = (old: TreeNode, node: TreeNode) => {
    if (sayingOf(old) !== sayingOf(node)) {
      kind = "changed";
      changed("~", node.depth, node.line);
      siblings(old.children, node.children);
      return;
    }
    if (node.active && !old.active) {
      if (kind === "none") kind = "focus";
      changed("~", node.depth, node.line);
      siblings(old.children, node.children);
      return;
    }
    above.push(node);
    siblings(old.children, node.children);
    // Written, with the others above it, once a line under it changed.
    if (above.at(-1) === node) above.pop();
  };

  const siblings = (olds: ReadonlyArray<TreeNode>, nows: ReadonlyArray<TreeNode>) => {
    const places = new Map(keysOf(olds).map((key, at) => [key, at]));
    const was = keysOf(nows).map((key) => places.get(key) ?? -1);
    const stays = longestGrowing(was);
    /** The next old sibling to account for. */
    let next = 0;
    /** The sibling just before, when nothing of it was written. */
    let quiet: TreeNode | undefined;

    /** What is between two siblings that stayed: those gone, those new, and those that took another name. */
    const between = (left: ReadonlyArray<TreeNode>, came: ReadonlyArray<TreeNode>) => {
      if (left.length === 0 && came.length === 0) return;
      kind = "changed";
      let from = 0;
      let arrived = 0;
      // One that took another name took another ref with it, and kept what is under it.
      const holding = new Map<string, number>();
      for (const [place, old] of left.entries())
        // One that is elsewhere now moved, whole.
        if (old.ref === undefined || !later.byRef.has(old.ref))
          for (const { ref } of old.children) if (ref !== undefined) holding.set(ref, place);
      for (const [at, node] of came.entries()) {
        if (node.ref !== undefined && earlier.byRef.has(node.ref)) continue;
        const renamed = node.children
          .map(({ ref }) => (ref === undefined ? undefined : holding.get(ref)))
          .find((place) => place !== undefined && place >= from);
        const old = renamed === undefined ? undefined : left[renamed];
        if (renamed === undefined || old === undefined || old.role !== node.role) continue;
        gone(left.slice(from, renamed));
        fresh(came.slice(arrived, at));
        changed("~", node.depth, node.line);
        quiet = undefined;
        siblings(old.children, node.children);
        from = renamed + 1;
        arrived = at + 1;
      }
      gone(left.slice(from));
      fresh(came.slice(arrived));
    };
    const fresh = (nodes: ReadonlyArray<TreeNode>) => {
      if (nodes.length === 0) return;
      // The one before says where they are among their siblings, which their parent alone does not.
      if (quiet !== undefined) above.push(quiet);
      quiet = undefined;
      for (const node of nodes) added(node);
    };

    let came: Array<TreeNode> = [];
    for (const [at, node] of nows.entries()) {
      const place = was[at];
      const old = place === undefined || !stays.has(at) ? undefined : olds[place];
      if (old === undefined || place === undefined) {
        came.push(node);
        continue;
      }
      between(olds.slice(next, place), came);
      came = [];
      next = place + 1;
      const written = out.length;
      same(old, node);
      quiet = out.length === written ? node : undefined;
    }
    between(olds.slice(next), came);
  };

  siblings(earlier.roots, later.roots);
  return { kind, lines: out.join("\n") };
};
