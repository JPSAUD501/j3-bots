// SPDX-License-Identifier: AGPL-3.0-or-later
import { elementLine } from "./targetName.ts";

// An accessibility tree as Playwright writes it, read back as the lines it is made of: what
// `treePart.ts` and `treeChange.ts` work on. A line's place is its indent, two spaces a level.

/** One line of a tree, and the lines under it. */
export interface TreeNode {
  /** The line without its indent: `- role "name" [attribute]…: value`. */
  readonly line: string;
  readonly depth: number;
  /** Its place among the tree's lines, and where the lines under it end. */
  readonly at: number;
  end: number;
  /** Where the line starts in the tree's text, its indent included. */
  readonly start: number;
  readonly role: string | undefined;
  readonly name: string | undefined;
  readonly ref: string | undefined;
  /** It has the page's focus. */
  readonly active: boolean;
  readonly parent: TreeNode | undefined;
  readonly children: ReadonlyArray<TreeNode>;
}

export interface ParsedTree {
  readonly text: string;
  readonly roots: ReadonlyArray<TreeNode>;
  /** Every line, in the tree's order. */
  readonly nodes: ReadonlyArray<TreeNode>;
  readonly byRef: ReadonlyMap<string, TreeNode>;
}

export const parseTree = (text: string): ParsedTree => {
  const roots: Array<TreeNode> = [];
  const nodes: Array<TreeNode> = [];
  const byRef = new Map<string, TreeNode>();
  /** The lines the next one may be under, outermost first. */
  const open: Array<{ readonly node: TreeNode; readonly children: Array<TreeNode> }> = [];
  let start = 0;
  for (const whole of text === "" ? [] : text.split("\n")) {
    const line = whole.trimStart();
    const depth = (whole.length - line.length) / 2;
    while ((open.at(-1)?.node.depth ?? -1) >= depth) open.pop();
    const above = open.at(-1);
    const element = elementLine(line);
    const children: Array<TreeNode> = [];
    const node: TreeNode = {
      line,
      depth,
      at: nodes.length,
      end: nodes.length + 1,
      start,
      role: element?.role,
      name: element?.name,
      ref: element?.ref,
      active: element?.attributes.includes(" [active]") ?? false,
      parent: above?.node,
      children,
    };
    nodes.push(node);
    (above?.children ?? roots).push(node);
    for (const each of open) each.node.end = nodes.length;
    open.push({ node, children });
    if (node.ref !== undefined) byRef.set(node.ref, node);
    start += whole.length + 1;
  }
  return { text, roots, nodes, byRef };
};

/** The lines `node` is under, outermost first. */
export const ancestorsOf = (node: TreeNode): ReadonlyArray<TreeNode> => {
  const above: Array<TreeNode> = [];
  for (let at = node.parent; at !== undefined; at = at.parent) above.unshift(at);
  return above;
};
