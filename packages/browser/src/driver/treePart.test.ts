// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { cutLines, cutTree, treeFind, treeFrom, treeWithin } from "./treePart.ts";
import { treeChange } from "./treeChange.ts";

const LIMIT = 4_000;
const row = (n: number) => [
  `    - row "Order ${n}" [ref=e${n * 10}]:`,
  `      - cell "Order ${n}" [ref=e${n * 10 + 1}]`,
  `      - button "Refund order ${n}" [ref=e${n * 10 + 2}]`,
];
const orders = [
  "- main [ref=e1]:",
  '  - heading "Orders" [level=1] [ref=e2]',
  "  - table [ref=e3]:",
  ...Array.from({ length: 300 }, (_, i) => row(i + 1)).flat(),
  '  - button "Next page" [ref=e9000]',
].join("\n");

/** The same tree as a reading with boxes gives it. */
const withBoxes = (tree: string) =>
  tree.replace(/ \[ref=[^\]]+\]/g, (ref) => `${ref} [box=8,80,1264,3000]`);

/** Where a part's last `…` line says to read on. */
const goesOnAt = (tree: string) => /… \d+ more(?: lines)? from (\S+)$/m.exec(tree)?.[1];

it("keeps what comes after a long list, and says where the rest of the list is", () => {
  const { tree, truncated } = cutTree(orders, LIMIT);
  assert.isTrue(truncated);
  assert.isAtMost(tree.length, LIMIT);
  assert.include(tree, 'button "Refund order 1"');
  assert.include(tree, 'button "Next page"');
  assert.isDefined(goesOnAt(tree));
});

it("reads every line of a long page, each once, by going on from where each answer stopped", () => {
  const seen: Array<string> = [];
  const collect = (tree: string) => {
    for (const [, n] of tree.matchAll(/button "Refund order (\d+)"/g)) seen.push(n ?? "");
  };
  const first = cutTree(orders, LIMIT);
  collect(first.tree);
  let from = goesOnAt(first.tree);
  for (let answers = 0; from !== undefined && answers < 30; answers++) {
    const part = treeFrom(orders, from, LIMIT);
    assert.isDefined(part);
    assert.isAtMost(part?.tree.length ?? 0, LIMIT);
    collect(part?.tree ?? "");
    from = goesOnAt(part?.tree ?? "");
  }
  assert.deepStrictEqual(
    seen,
    Array.from({ length: 300 }, (_, i) => String(i + 1)),
  );
});

it("reads a text longer than an answer to its end, by how far into it each one stopped", () => {
  const words = Array.from({ length: 3_000 }, (_, i) => `w${i}`).join(" ");
  const page = `- article [ref=e1]:\n  - paragraph [ref=e2]: ${words}`;
  let read = "";
  // Boxes come and go between the readings, and move nothing.
  let part = cutTree(withBoxes(page), LIMIT);
  for (let answers = 0; answers < 30; answers++) {
    read += part.tree
      .replace(/ \[box=[^\]]+\]/g, "")
      .split("\n")
      .filter((line) => !/^\s*…\s\d+ more/.test(line))
      .map((line) => line.replace(/^\s*(?:- article \[ref=e1\]:|- paragraph \[ref=e2\]: |…)/, ""))
      .join("");
    const from = goesOnAt(part.tree);
    if (from === undefined) break;
    part = treeFrom(answers % 2 === 0 ? page : withBoxes(page), from, LIMIT) ?? part;
  }
  assert.strictEqual(read, words);
});

it("finds a text wherever it is on the page, with the whole row it is in", () => {
  const { tree, found } = treeFind(orders, "órder 287", LIMIT);
  assert.isAbove(found, 0);
  assert.include(tree, 'button "Refund order 287" [ref=e2872]');
  assert.include(tree, "- table [ref=e3]:");
  assert.notInclude(tree, "Order 286");
  assert.deepStrictEqual(treeFind(orders, "Invoice", LIMIT), {
    tree: "",
    truncated: false,
    found: 0,
  });
});

it("finds a phrase that runs over several elements", () => {
  const page = [
    "- paragraph [ref=e1]:",
    "  - text: Total to",
    "  - strong [ref=e2]: pay today",
    "  - text: is 40",
  ].join("\n");
  assert.include(treeFind(page, "to pay today is", LIMIT).tree, "- strong [ref=e2]: pay today");
});

it("finds a phrase whether or not the page has a space between its parts, each said once", () => {
  const page = [
    "- main [ref=e1]:",
    "  - paragraph [ref=e2]:",
    "    - text: By ordering you accept the",
    '    - link "terms of sale" [ref=e3]:',
    "      - /url: /terms",
    '    - text: ", and the"',
    '    - link "privacy policy" [ref=e4]:',
    "      - /url: /privacy",
    "    - text: .",
    "  - paragraph [ref=e5]:",
    '    - text: "Total:"',
    '    - strong [ref=e6]: "40"',
    '    - text: ",00"',
    '  - row "1 2" [ref=e7]:',
    '    - cell "1" [ref=e8]',
    '    - cell "2" [ref=e9]',
    '  - row "1. 50 points" [ref=e17]:',
    '    - cell "1." [ref=e18]',
    '    - cell "50 points" [ref=e19]',
    "  - generic [ref=e10]:",
    "    - generic [ref=e11]: R$",
    '    - generic [ref=e12]: "59"',
    '    - generic [ref=e13]: ",90"',
    "  - paragraph [ref=e14]:",
    "    - text: Read the",
    '    - link "cookie policy" [ref=e15]:',
    "      - /url: /cookies",
    "      - generic [ref=e16]: cookie",
    "      - text: policy",
    '    - text: ", please"',
  ].join("\n");
  for (const phrase of [
    "accept the terms of sale, and the privacy policy.",
    "privacy policy.",
    "total: 40,00",
    "R$59,90",
    "cookie policy",
    "read the cookie policy, please",
  ])
    assert.strictEqual(treeFind(page, phrase, LIMIT).found, 1, phrase);
  // Cells stand apart: no 12 and no 1.50 is on the page.
  for (const number of ["12", "1.50"])
    assert.strictEqual(treeFind(page, number, LIMIT).found, 0, number);
});

it("finds a phrase that goes on past a link, in a paragraph too long to show whole", () => {
  const page = [
    "- main [ref=e1]:",
    "  - paragraph [ref=e2]:",
    `    - text: ${"Before you order, a few words. ".repeat(40)}By ordering you accept the`,
    '    - link "terms of sale" [ref=e3]:',
    "      - /url: /terms",
    "    - generic [ref=e4]:",
    "      - text: before you pay.",
  ].join("\n");
  for (const phrase of ["accept the terms of sale", "terms of sale before you pay"]) {
    const { tree, found } = treeFind(page, phrase, LIMIT);
    assert.strictEqual(found, 1, phrase);
    assert.include(tree, '- link "terms of sale" [ref=e3]:');
    assert.include(tree, "- paragraph [ref=e2]:");
  }
  // An address is looked for apart from what the page says, and the tree's own word for it never.
  assert.include(treeFind(page, "/terms", LIMIT).tree, "- /url: /terms");
  assert.strictEqual(treeFind(page, "url", LIMIT).found, 0);
});

it("shows what is around each match in one long text, and where that text goes on", () => {
  const log = Array.from({ length: 2_000 }, (_, i) =>
    i === 700 || i === 1_990 ? `[${i}] FATAL \\"Nëedle\\" here` : `[${i}] ok: built 𝒙`,
  ).join("\\n");
  const page = `- main [ref=e1]:\n  - generic [ref=e2]:\n    - text: "${log}"`;
  const { tree, found, truncated } = treeFind(page, 'fatal "needle" here', LIMIT);
  assert.strictEqual(found, 2);
  assert.isFalse(truncated);
  assert.isBelow(tree.length, 2_000);
  assert.include(tree, "[700] FATAL");
  assert.include(tree, "[1990] FATAL");
  const from = /… more of this text from (\S+)$/m.exec(tree)?.[1] ?? "";
  // Reading on from there gives what follows the last word shown.
  const shown = tree.split("\n").find((line) => line.includes("[700]")) ?? "";
  const rest = (treeFrom(page, from, LIMIT)?.tree ?? "").split("\n").at(-2) ?? "";
  assert.include(page, shown.slice(-40) + rest.trim().slice(1, 40));
});

it("says how many places it leaves out, and where the next one is", () => {
  const { tree, found, truncated } = treeFind(orders, "refund", LIMIT);
  assert.strictEqual(found, 300);
  assert.isTrue(truncated);
  assert.isAtMost(tree.length, LIMIT);
  const shown = [...tree.matchAll(/button "Refund/g)].length;
  assert.isAbove(shown, 1);
  const [, left, from = ""] = /… (\d+) more places from (\S+)$/.exec(tree) ?? [];
  assert.strictEqual(Number(left), 300 - shown);
  const next = treeFrom(orders, from, LIMIT)?.tree ?? "";
  assert.strictEqual(/"Refund order (\d+)"/.exec(next)?.[1], String(shown + 1));
});

it("says where on the page the rest of a long change is", () => {
  const { lines } = treeChange('- main [ref=e1]:\n  - heading "Orders" [level=1] [ref=e2]', orders);
  const cut = cutLines(lines, LIMIT);
  assert.isTrue(cut.truncated);
  assert.isAtMost(cut.lines.length, LIMIT);
  const last = [...cut.lines.matchAll(/"Refund order (\d+)"/g)].at(-1)?.[1];
  const next = treeFrom(orders, goesOnAt(cut.lines) ?? "", LIMIT)?.tree ?? "";
  assert.strictEqual(/"Refund order (\d+)"/.exec(next)?.[1], String(Number(last) + 1));
});

it("gives one element with what is under it, and nothing for one the page does not have", () => {
  assert.strictEqual(treeWithin(orders, "e50", LIMIT)?.tree.trim(), row(5).join("\n").trim());
  assert.isUndefined(treeWithin(orders, "e7", LIMIT));
  assert.isUndefined(treeFrom(orders, "e7+20", LIMIT));
});
