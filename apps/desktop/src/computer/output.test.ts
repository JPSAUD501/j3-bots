// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { COMPUTER_OUTPUT_LENGTH, COMPUTER_OUTPUT_PIECE } from "@j3-bots/contracts";
import { makeCapture, makePieces } from "./output.ts";

describe("what a command wrote, for the bot", () => {
  it("keeps a short output whole", () => {
    const capture = makeCapture();
    capture.add("one\n");
    capture.add("two\n");
    assert.deepStrictEqual(capture.captured(), { output: "one\ntwo\n", cut: false });
  });

  it("keeps the start and the end of a long one, within the limit, in order", () => {
    const capture = makeCapture(200);
    capture.add("S".repeat(100));
    for (let at = 0; at < 50; at++) capture.add("m".repeat(20));
    capture.add("E".repeat(30));
    const { output, cut } = capture.captured();
    assert.isTrue(cut);
    assert.isAtMost(output.length, 200);
    assert.isTrue(output.startsWith("S"));
    assert.isTrue(output.endsWith("E".repeat(30)));
    assert.match(output, /\n… \d+ characters left out …\n/u);
    // Nothing written after the end began goes back into the start.
    assert.notInclude(output.slice(0, output.indexOf("\n…")), "E");
  });

  it("never splits a character written in two", () => {
    const capture = makeCapture(120);
    capture.add("😀".repeat(200));
    const { output } = capture.captured();
    // In a Unicode pattern, a surrogate matches only one left without its other half.
    assert.notMatch(output, /[\uD800-\uDFFF]/u);
  });

  it("holds the whole within the bot's limit", () => {
    const capture = makeCapture();
    capture.add("x".repeat(COMPUTER_OUTPUT_LENGTH * 3));
    assert.isAtMost(capture.captured().output.length, COMPUTER_OUTPUT_LENGTH);
  });
});

describe("what a running command wrote, for the person", () => {
  it("sends the newest of what came since the last piece, then nothing until more comes", () => {
    const pieces = makePieces();
    pieces.add("a".repeat(COMPUTER_OUTPUT_PIECE));
    pieces.add("last line\n");
    const piece = pieces.take();
    assert.strictEqual(piece?.length, COMPUTER_OUTPUT_PIECE);
    assert.isTrue(piece?.endsWith("last line\n"));
    assert.isNull(pieces.take());
  });
});
