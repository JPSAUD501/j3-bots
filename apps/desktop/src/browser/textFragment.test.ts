// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { firstMatch, highlightLink, textDirectiveOf } from "./textFragment.ts";

/** The directive for the first `selected` in `text` after `after`. */
const directiveFor = (text: string, selected: string, after = 0) => {
  const from = text.indexOf(selected, after);
  return textDirectiveOf(text, from, from + selected.length);
};

/** What a directive's parts are, decoded. */
const parts = (directive: string | null) => {
  assert.isNotNull(directive);
  const terms = (directive ?? "")
    .replace(/^text=/, "")
    .split(",")
    .map(decodeURIComponent);
  const prefix = terms[0]?.endsWith("-") === true ? (terms.shift() ?? "").slice(0, -1) : "";
  const suffix = terms.at(-1)?.startsWith("-") === true ? (terms.pop() ?? "").slice(1) : "";
  return { prefix, start: terms[0] ?? "", end: terms[1] ?? "", suffix };
};

describe("a link to a highlight", () => {
  it("names a selection found once by its own words, widened to whole words", () => {
    const text = "The quick brown fox jumps over the lazy dog";
    const from = text.indexOf("uick");
    assert.strictEqual(textDirectiveOf(text, from, from + "uick bro".length), "text=quick%20brown");
    // In the page's own case, which the match does not mind.
    assert.strictEqual(directiveFor(text, "The quick"), "text=The%20quick");
  });

  it("adds the words around a selection found more than once until its own match comes first", () => {
    const text = "Dogs bark.\nCats sleep all day.\nBirds sleep all night.";
    const directive = directiveFor(text, "sleep all", text.indexOf("Birds"));
    const named = parts(directive);
    const lowered = {
      prefix: named.prefix.toLowerCase(),
      start: named.start.toLowerCase(),
      end: named.end.toLowerCase(),
      suffix: named.suffix.toLowerCase(),
    };
    assert.deepStrictEqual(firstMatch(text.toLowerCase(), lowered), {
      start: text.indexOf("sleep all", text.indexOf("Birds")),
      end: text.indexOf("sleep all", text.indexOf("Birds")) + "sleep all".length,
    });
    assert.strictEqual(named.prefix, "Birds");
  });

  it("takes as context the punctuation right against the selection", () => {
    const text = "Roses are red.\nRoses are red, my love.";
    assert.strictEqual(
      directiveFor(text, "Roses are red", text.indexOf("\n")),
      "text=Roses%20are%20red,-%2C",
    );
  });

  it("names a selection across blocks by its first and last words", () => {
    const text = "Intro here.\nFirst paragraph starts here and goes on.\nSecond one ends there.";
    const from = text.indexOf("First");
    const to = text.indexOf("there.") + "there".length;
    const named = parts(textDirectiveOf(text, from, to));
    assert.strictEqual(named.start, "First");
    assert.strictEqual(named.end, "there");
    assert.deepStrictEqual(
      firstMatch(text.toLowerCase(), { ...named, start: named.start.toLowerCase() }),
      { start: from, end: to },
    );
  });

  it("escapes the dash, which the directive's syntax takes for context", () => {
    const text = "a well-known fact";
    assert.strictEqual(directiveFor(text, "well-known"), "text=well%2Dknown");
  });

  it("gives up rather than name another place when no context sets the selection apart", () => {
    const text = "echo\necho";
    assert.isNull(directiveFor(text, "echo", 1));
  });

  it("keeps the page's own fragment and replaces any directive it had", () => {
    assert.strictEqual(
      highlightLink("https://example.com/a?b=1#part:~:text=old", "text=new"),
      "https://example.com/a?b=1#part:~:text=new",
    );
    assert.strictEqual(
      highlightLink("https://example.com/a", "text=new"),
      "https://example.com/a#:~:text=new",
    );
  });
});
