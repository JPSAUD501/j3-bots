// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserExtensionId } from "@j3-bots/contracts";
import { ERRORS_KEPT, type HeardError, makeExtensionErrorBook } from "./extensionErrors.ts";

const EXTENSION = BrowserExtensionId.make("aoaeigbcgjagkdmogbinjiceojdldhap");

const worker = (message: string, line = 1): HeardError => ({
  from: "worker",
  message,
  source: { url: `chrome-extension://${EXTENSION}/sw.js`, line },
  page: null,
});

describe("an extension's errors", () => {
  it("counts the same error again on the first, which becomes the latest", () => {
    const book = makeExtensionErrorBook();
    book.add(EXTENSION, worker("Uncaught Error: a"));
    book.add(EXTENSION, worker("Uncaught Error: b"));
    book.add(EXTENSION, worker("Uncaught Error: a"));
    const [latest, earlier] = book.of(EXTENSION);
    assert.strictEqual(book.count(EXTENSION), 2);
    assert.strictEqual(latest?.message, "Uncaught Error: a");
    assert.strictEqual(latest?.count, 2);
    assert.strictEqual(earlier?.message, "Uncaught Error: b");
    // The same message from another line is another error.
    book.add(EXTENSION, worker("Uncaught Error: a", 9));
    assert.strictEqual(book.count(EXTENSION), 3);
  });

  it("keeps the latest ones, and a repeat drops none", () => {
    const book = makeExtensionErrorBook();
    for (let index = 0; index < ERRORS_KEPT + 5; index += 1)
      book.add(EXTENSION, worker(`error ${index}`));
    assert.strictEqual(book.count(EXTENSION), ERRORS_KEPT);
    assert.strictEqual(book.of(EXTENSION).at(-1)?.message, "error 5");
    book.add(EXTENSION, worker("error 5"));
    assert.strictEqual(book.count(EXTENSION), ERRORS_KEPT);
    assert.strictEqual(book.of(EXTENSION)[0]?.message, "error 5");
    assert.strictEqual(book.of(EXTENSION).at(-1)?.message, "error 6");
  });

  it("clears one, all, or those from loading once it loads", () => {
    const book = makeExtensionErrorBook();
    book.add(EXTENSION, { from: "load", message: "No manifest", source: null, page: null });
    book.add(EXTENSION, worker("a"));
    book.add(EXTENSION, worker("b"));
    book.loaded(EXTENSION);
    assert.deepStrictEqual(
      book.of(EXTENSION).map((each) => each.message),
      ["b", "a"],
    );
    const b = book.of(EXTENSION)[0];
    if (b !== undefined) book.clear(EXTENSION, b.id);
    assert.deepStrictEqual(
      book.of(EXTENSION).map((each) => each.message),
      ["a"],
    );
    book.clear(EXTENSION, null);
    assert.strictEqual(book.count(EXTENSION), 0);
  });
});
