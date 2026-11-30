// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { fromTelegram, splitText, toTelegram } from "./entities.ts";

describe("toTelegram", () => {
  it("turns a fence into a pre entity with its language, and inline code into code", () => {
    const sent = toTelegram("Run `pnpm test` first:\n```sh\npnpm test\n```\nthen 🎉 `done`");
    assert.strictEqual(sent.text, "Run pnpm test first:\npnpm test\nthen 🎉 done");
    assert.deepStrictEqual(sent.entities, [
      { type: "code", offset: 4, length: 9 },
      { type: "pre", offset: 21, length: 9, language: "sh" },
      // The emoji is two UTF-16 code units, as Telegram counts offsets.
      { type: "code", offset: 39, length: 4 },
    ]);
  });

  it("leaves text without code as it is", () => {
    assert.deepStrictEqual(toTelegram("See https://example.com today"), {
      text: "See https://example.com today",
      entities: [],
    });
  });
});

describe("fromTelegram", () => {
  it("writes code back in backticks and a block as a fence on its own lines", () => {
    const text = "Try npm ci then:\nconst a = 1\ndone";
    const read = fromTelegram(text, [
      { type: "code", offset: 4, length: 6 },
      { type: "pre", offset: 17, length: 11, language: "ts" },
      { type: "bold", offset: 0, length: 3 },
    ]);
    assert.strictEqual(read, "Try `npm ci` then:\n```ts\nconst a = 1\n```\ndone");
  });

  it("keeps a link's address beside its words", () => {
    const read = fromTelegram("read the docs", [
      { type: "text_link", offset: 9, length: 4, url: "https://example.com/docs" },
    ]);
    assert.strictEqual(read, "read the docs (https://example.com/docs)");
  });

  it("reads back what toTelegram sent", () => {
    const written = "Look:\n```py\nprint(1)\n```\nand `x` too";
    const sent = toTelegram(written);
    assert.strictEqual(fromTelegram(sent.text, sent.entities), written);
  });
});

describe("splitText", () => {
  it("cuts at the last paragraph break that fits", () => {
    const first = "a".repeat(60);
    const second = "b".repeat(30);
    assert.deepStrictEqual(splitText(`${first}\n\n${second}`, 80), [first, second]);
  });

  it("closes a fence cut in two and opens it again in the next piece", () => {
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
    const pieces = splitText(`\`\`\`ts\n${lines}\n\`\`\``, 60);
    assert.isAbove(pieces.length, 1);
    for (const piece of pieces) {
      assert.isAtMost(piece.length, 60);
      assert.strictEqual((piece.match(/^```/gm) ?? []).length % 2, 0);
    }
    assert.isTrue(pieces[1]?.startsWith("```ts\n"));
  });

  it("keeps the indentation of the line a fence cut in two goes on with", () => {
    const lines = Array.from({ length: 12 }, (_, i) => `    step(${i})`).join("\n");
    const pieces = splitText(`\`\`\`py\ndef run():\n${lines}\n\`\`\``, 80);
    assert.isAbove(pieces.length, 1);
    for (const piece of pieces.slice(1)) assert.match(piece, /^```py\n {4}step\(\d+\)/);
  });

  it("cuts before inline code rather than at a space inside it", () => {
    assert.deepStrictEqual(splitText("some words and `foo bar baz qux` end", 30), [
      "some words and",
      "`foo bar baz qux` end",
    ]);
  });

  it("never cuts an emoji in half", () => {
    const pieces = splitText("😀".repeat(50), 41);
    for (const piece of pieces) assert.notMatch(piece, /[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/);
    assert.strictEqual(pieces.join(""), "😀".repeat(50));
  });
});
