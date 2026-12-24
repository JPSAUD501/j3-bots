// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { treeChange } from "./treeChange.ts";
import { ancestorsOf, parseTree } from "./treeNodes.ts";

const shop = [
  "- main [ref=e1]:",
  "  - generic [ref=e2]:",
  '    - heading "Basket" [level=2] [ref=e3]',
  "    - list [ref=e4]:",
  "      - listitem [ref=e5]:",
  "        - text: Tea",
  '        - button "Remove tea" [ref=e6]',
  "      - listitem [ref=e7]:",
  "        - text: Milk",
  '        - button "Remove milk" [ref=e8]',
  "    - paragraph [ref=e9]: 2 items",
  '    - button "Pay" [disabled] [ref=e10]',
];
const text = (lines: ReadonlyArray<string>) => lines.join("\n");

it("gives each changed line with its mark, under the lines that say where it is", () => {
  const now = text([
    ...shop.slice(0, 4),
    ...shop.slice(7, 10),
    "      - listitem [ref=e11]:",
    "        - text: Bread",
    '        - button "Remove bread" [ref=e12]',
    "    - paragraph [ref=e9]: 2 things",
    '    - button "Pay" [ref=e10]',
  ]);
  assert.deepStrictEqual(treeChange(text(shop), now), {
    kind: "changed",
    lines: [
      "  - main [ref=e1]:",
      "      - list [ref=e4]:",
      "-       - listitem [ref=e5]:",
      "        - listitem [ref=e7]:",
      "+       - listitem [ref=e11]:",
      "+         - text: Bread",
      '+         - button "Remove bread" [ref=e12]',
      "~     - paragraph [ref=e9]: 2 things",
      '~     - button "Pay" [ref=e10]',
    ].join("\n"),
  });
});

it("says nothing changed, or that only the focus moved, apart from a change", () => {
  const before = text(shop);
  assert.deepStrictEqual(treeChange(before, before), { kind: "none", lines: "" });
  const focused = before.replace("[ref=e8]", "[active] [ref=e8]");
  const moved = treeChange(before, focused);
  assert.strictEqual(moved.kind, "focus");
  assert.include(moved.lines, '~         - button "Remove milk" [active] [ref=e8]');
  // Where the focus was is no change of its own.
  assert.strictEqual(treeChange(focused, before).kind, "none");
});

it("gives a container that took another name as changed, not all it holds as new", () => {
  const before = text(['- dialog "Step 1" [ref=e1]:', '  - textbox "City" [ref=e2]']);
  const now = text(['- dialog "Step 2" [ref=e3]:', '  - textbox "City" [ref=e2]: Lisbon']);
  assert.strictEqual(
    treeChange(before, now).lines,
    ['~ - dialog "Step 2" [ref=e3]:', '~   - textbox "City" [ref=e2]: Lisbon'].join("\n"),
  );
});

it("tells an element that moved from one that is gone, and what changed in it meanwhile", () => {
  const item = (ref: number, name: string, left: number) => [
    `  - listitem [ref=e${ref}]:`,
    `    - text: ${left} left`,
    `    - button "Move ${name} up" [ref=e${ref + 1}]`,
  ];
  const before = text(["- list [ref=e1]:", ...item(10, "tea", 1), ...item(20, "milk", 2)]);
  const now = text(["- list [ref=e1]:", ...item(20, "milk", 3), ...item(10, "tea", 1)]);
  const { lines } = treeChange(before, now);
  const moved = lines.split("\n").filter((line) => line.startsWith(">"));
  assert.strictEqual(moved.length, 1);
  assert.notMatch(lines, /^[-+] .*\[ref=/m);
  assert.match(lines, /^\+ .*text: 3 left$/m);
  assert.notInclude(lines, "1 left");
});

it("names the first and the last of a long run that is gone, and how many went with them", () => {
  const rows = Array.from({ length: 30 }, (_, i) => `  - listitem [ref=e${i + 2}]: Row ${i}`);
  const { lines } = treeChange(text(["- list [ref=e1]:", ...rows]), "- list [ref=e1]");
  assert.include(lines, "-   - listitem [ref=e2]: Row 0");
  assert.include(lines, "… and the 28 after it");
  assert.include(lines, "-   - listitem [ref=e31]: Row 29");
  assert.notInclude(lines, "Row 15");
});

/** Trees of one page drawn again and again, each from a seed: elements move, go, come and change what they say. */
const drawn = (seed: number) => {
  let state = seed;
  const next = (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
  const lines: Array<string> = [];
  const pool = Array.from({ length: 24 }, (_, i) => i + 1);
  const under = (depth: number) => {
    for (let left = next(5) + 1; left > 0 && pool.length > 0; left--) {
      const [id] = pool.splice(next(pool.length), 1);
      lines.push(`${"  ".repeat(depth)}- group "G${id}" [ref=e${id}]: ${next(2)}`);
      if (depth < 3 && next(2) === 0) under(depth + 1);
    }
  };
  under(0);
  return text(lines);
};

it("hides nothing: each line that is new or says something else, and each element gone, is told", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const before = drawn(seed);
    const now = drawn(seed + 1_000);
    const { lines } = treeChange(before, now);
    const told = lines.split("\n");
    const known = new Set(before.split("\n").map((line) => line.trim()));
    for (const line of now.split("\n"))
      if (!known.has(line.trim()))
        assert.isTrue(
          told.some((each) => /^[+>~]/.test(each) && each.slice(2) === line),
          `seed ${seed}: ${line}`,
        );
    // Nothing that is still there is told as gone. What is gone is told by its own line or by one
    // it was under. One whose elements stayed has another name now, and a long run is cut.
    if (lines.includes("… and the")) continue;
    const old = parseTree(before);
    const left = parseTree(now).byRef;
    for (const each of told) {
      const ref = each.startsWith("-") ? /\[ref=([^\]]+)\]/.exec(each)?.[1] : undefined;
      assert.isFalse(ref !== undefined && left.has(ref), `seed ${seed}: not gone ${each}`);
    }
    for (const node of old.nodes) {
      if (left.has(node.ref ?? "")) continue;
      if (node.children.some((child) => left.has(child.ref ?? ""))) continue;
      assert.isTrue(
        [...ancestorsOf(node), node].some(({ ref }) =>
          told.some((each) => each.startsWith("-") && each.includes(`[ref=${ref}]`)),
        ),
        `seed ${seed}: gone ${node.line}`,
      );
    }
  }
});
