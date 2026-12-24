// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserActTarget,
  BrowserTargetName,
  BrowserTargetRole,
  MAX_BROWSER_TARGET_NAME,
} from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What an action's step names its element by (`BrowserActDid`): the role and the
// accessible name the page's accessibility tree gives it, read from the lines of a
// tree as Playwright writes it (`ariaSnapshot`), the bot's snapshot alike. A line is
// `- role "name" [attribute]…`, the name JSON-quoted, and the whole key single-quoted,
// its `'` doubled, where YAML needs it; a value may follow a `:`.

/** An element as a tree's line names it. `checked` as the tree last showed it. */
export interface TreeTarget {
  readonly role: string;
  readonly name: string;
  readonly checked: boolean | "mixed" | undefined;
}

const QUOTED_KEY = /^\s*- '((?:[^']|'')*)'(?::.*)?$/;
const PLAIN_KEY = /^\s*- ([^'].*)$/;
const KEY = /^([a-z]+)(?: ("(?:[^"\\]|\\.)*"))?((?: \[[^\]]*\])*)(?::.*)?$/;
const REF = / \[ref=([^\]]+)\]/;

const decodeName = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));
const isRole = Schema.is(BrowserTargetRole);
const isName = Schema.is(BrowserTargetName);

/** A line's key: what stands between `- ` and its value. */
const keyOf = (line: string): string | undefined => {
  const quoted = QUOTED_KEY.exec(line);
  if (quoted !== null) return quoted[1]?.replaceAll("''", "'");
  return PLAIN_KEY.exec(line)?.[1];
};

/** What a tree's line says of its element: none for a line of text's own, as a link's `/url`. */
interface ElementLine {
  readonly role: string;
  /** Its accessible name, when the tree gives it one. */
  readonly name: string | undefined;
  readonly attributes: string;
  readonly ref: string | undefined;
}

export const elementLine = (line: string): ElementLine | undefined => {
  const key = keyOf(line);
  const parts = key === undefined ? null : KEY.exec(key);
  if (parts === null) return undefined;
  const [, role = "", quoted, attributes = ""] = parts;
  return {
    role,
    name: quoted === undefined ? undefined : Option.getOrUndefined(decodeName(quoted)),
    attributes,
    ref: REF.exec(attributes)?.[1],
  };
};

/** The element a tree's line names, and the ref it carries: none for a line with no name. */
const lineTarget = (
  line: string,
): { readonly target: TreeTarget; readonly ref: string | undefined } | undefined => {
  const element = elementLine(line);
  if (element === undefined) return undefined;
  const { role, name, attributes, ref } = element;
  if (!isRole(role) || name === undefined) return undefined;
  const checked = attributes.includes(" [checked=mixed]")
    ? "mixed"
    : attributes.includes(" [checked]")
      ? true
      : undefined;
  return { target: { role, name, checked }, ref };
};

/** Every element a tree names, by the ref its line carries. */
export const treeTargets = (tree: string): ReadonlyMap<string, TreeTarget> => {
  const targets = new Map<string, TreeTarget>();
  for (const line of tree.split("\n")) {
    const found = lineTarget(line);
    if (found?.ref !== undefined) targets.set(found.ref, found.target);
  }
  return targets;
};

/**
 * A name as a step keeps it: on one line, its runs of space as one, and cut
 * with an ellipsis past `MAX_BROWSER_TARGET_NAME`. None when nothing is left.
 */
export const stepName = (name: string): string | undefined => {
  const plain = name.replace(/\s+/gu, " ").trim();
  if (plain.length <= MAX_BROWSER_TARGET_NAME) return isName(plain) ? plain : undefined;
  // Cut between characters, never inside one, leaving room for the ellipsis.
  let kept = "";
  for (const character of plain) {
    if (kept.length + character.length > MAX_BROWSER_TARGET_NAME - 1) break;
    kept += character;
  }
  const cut = `${kept.trimEnd()}…`;
  return isName(cut) ? cut : undefined;
};

/** An element as a step names it, its `checked` once the action is done: none without a name. */
export const actTarget = (
  target: TreeTarget,
  checked?: boolean | undefined,
): BrowserActTarget | undefined => {
  const name = stepName(target.name);
  if (name === undefined) return undefined;
  return checked === undefined ? { role: target.role, name } : { role: target.role, name, checked };
};
