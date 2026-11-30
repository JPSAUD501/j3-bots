// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { compactTree } from "./compact.ts";

const lines = (...rows: ReadonlyArray<string>) => rows.join("\n");

describe("compactTree", () => {
  it("lets an unnamed container of one thing give way to it, and drops one of nothing", () => {
    const tree = lines(
      "- generic [ref=e1] [box=0,0,800,600]:",
      "  - generic [ref=e2] [box=0,0,800,40]:",
      '    - link "Home" [ref=e3] [cursor=pointer] [box=0,0,60,20]:',
      "      - /url: /",
      "  - generic [ref=e4] [box=0,40,800,560]:",
      '    - heading "Living" [level=1] [ref=e5] [box=0,40,200,30]',
      "    - generic [ref=e6] [box=0,80,10,10]",
      '    - button "Load more" [ref=e7] [cursor=pointer] [box=0,100,90,30]',
    );
    assert.strictEqual(
      compactTree(tree),
      lines(
        "- generic [ref=e1] [box=0,0,800,600]:",
        '  - link "Home" [ref=e3] [cursor=pointer] [box=0,0,60,20]:',
        "    - /url: /",
        "  - generic [ref=e4] [box=0,40,800,560]:",
        '    - heading "Living" [level=1] [ref=e5] [box=0,40,200,30]',
        '    - button "Load more" [ref=e7] [cursor=pointer] [box=0,100,90,30]',
      ),
    );
  });

  it("keeps a container that is named, answers a click or has the focus, and its text", () => {
    const tree = lines(
      '- generic "Card" [ref=e1]:',
      "  - generic [ref=e2]: 4.5 out of 5",
      "- generic [ref=e3] [cursor=pointer]",
      "- generic [active] [ref=e4]",
      "- generic [ref=e5]: Free shipping",
    );
    assert.strictEqual(compactTree(tree), tree);
  });

  it("drops text that shows nothing, blank values and zero-width marks", () => {
    const tree = lines(
      "- paragraph [ref=e1]:",
      '  - text: " "',
      "  - text: ​⁠",
      "  - text: 48 items",
      "- generic [ref=e2]: ​",
      '- paragraph [ref=e3]: "\\t"',
    );
    assert.strictEqual(
      compactTree(tree),
      lines("- paragraph [ref=e1]:", "  - text: 48 items", "- paragraph [ref=e3]"),
    );
  });

  it("drops text that repeats the name of what holds it, and keeps other text", () => {
    const tree = lines(
      '- heading "Option group 1" [level=2] [ref=e1]:',
      '  - link "Link to Option group 1" [ref=e2]:',
      '    - /url: "#s1"',
      "  - text: Option group 1",
      '- button "Add to cart" [ref=e3]:',
      "  - generic [ref=e4]:",
      "    - generic [ref=e5]: Add to cart",
      '- link "Cart (0)" [ref=e6]:',
      "  - text: Cart",
      "  - text: (0)",
    );
    assert.strictEqual(
      compactTree(tree),
      lines(
        '- heading "Option group 1" [level=2] [ref=e1]:',
        '  - link "Link to Option group 1" [ref=e2]:',
        '    - /url: "#s1"',
        '- button "Add to cart" [ref=e3]',
        '- link "Cart (0)" [ref=e6]:',
        "  - text: Cart",
        "  - text: (0)",
      ),
    );
  });

  it("keeps a frame and what is in it, with the frame's own refs", () => {
    const tree = lines(
      "- generic [ref=e1]:",
      "  - iframe [ref=e2] [box=0,0,300,200]:",
      "    - generic [ref=f1e1]:",
      "      - generic [ref=f1e2]:",
      '        - textbox "Message" [ref=f1e3]',
      '        - button "Send" [ref=f1e4]',
    );
    assert.strictEqual(
      compactTree(tree),
      lines(
        "- iframe [ref=e2] [box=0,0,300,200]:",
        "  - generic [ref=f1e2]:",
        '    - textbox "Message" [ref=f1e3]',
        '    - button "Send" [ref=f1e4]',
      ),
    );
  });

  it("reads keys and values that Playwright quotes", () => {
    const tree = lines(
      "- 'heading \"Rule: one\" [level=2] [ref=e1]':",
      "  - generic [ref=e2]:",
      '    - text: "Rule: one"',
      "- 'generic \"Note: it''s\" [ref=e3]'",
      "- generic [ref=e4]:",
      '  - text: "\\x0b"',
    );
    assert.strictEqual(
      compactTree(tree),
      lines("- 'heading \"Rule: one\" [level=2] [ref=e1]'", "- 'generic \"Note: it''s\" [ref=e3]'"),
    );
  });

  it("changes nothing more when it runs again", () => {
    const tree = lines(
      "- generic [ref=e1]:",
      "  - generic [ref=e2]:",
      "    - generic [ref=e3]:",
      '      - link "A" [ref=e4]',
      '      - link "B" [ref=e5]',
      "  - generic [ref=e6]:",
      "    - generic [ref=e7]",
    );
    const once = compactTree(tree);
    assert.strictEqual(compactTree(once), once);
  });

  it("leaves a tree it cannot read whole", () => {
    const tree = lines("- generic [ref=e1]:", "      - generic [ref=e2]", "not a line");
    assert.strictEqual(compactTree(tree), tree);
  });
});
