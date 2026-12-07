// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { searchFor, typedAddress } from "./address.ts";

const ENGINE = "https://search.example/find?q=%s&src=bar";

describe("what the address bar opens", () => {
  it("opens addresses, with the scheme added when it was left out", () => {
    assert.strictEqual(typedAddress("example.com", ENGINE), "https://example.com/");
    assert.strictEqual(typedAddress(" http://example.com/a?b ", ENGINE), "http://example.com/a?b");
    assert.strictEqual(typedAddress("localhost:5173/x", ENGINE), "http://localhost:5173/x");
    assert.strictEqual(typedAddress("http://intranet", ENGINE), "http://intranet/");
  });

  it("searches for words, and for one word that is no host, with the engine given", () => {
    assert.strictEqual(
      typedAddress(" pão de queijo ", ENGINE),
      "https://search.example/find?q=p%C3%A3o+de+queijo&src=bar",
    );
    assert.strictEqual(typedAddress("queijo", ENGINE), searchFor(ENGINE, "queijo"));
    assert.strictEqual(
      typedAddress("file:///etc/passwd", ENGINE),
      searchFor(ENGINE, "file:///etc/passwd"),
    );
    assert.strictEqual(
      new URL(searchFor(ENGINE, "a&b=c#d")).searchParams.get("q"),
      "a&b=c#d",
      "the words are the query's, not its syntax",
    );
    assert.strictEqual(
      searchFor("https://wiki.example/w/%s", "a b/c"),
      "https://wiki.example/w/a%20b%2Fc",
      "in a path, a space is escaped as a path writes it",
    );
  });
});
