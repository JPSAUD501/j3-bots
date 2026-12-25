// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { linkShown, pastedText, searchFor, typedAddress } from "./address.ts";

const ENGINE = "https://search.example/find?q=%s&src=bar";

describe("what the address bar opens", () => {
  it("opens addresses, with the scheme added when it was left out", () => {
    assert.strictEqual(typedAddress("example.com", ENGINE), "https://example.com/");
    assert.strictEqual(typedAddress(" http://example.com/a?b ", ENGINE), "http://example.com/a?b");
    assert.strictEqual(typedAddress("localhost:5173/x", ENGINE), "http://localhost:5173/x");
    assert.strictEqual(typedAddress("http://intranet", ENGINE), "http://intranet/");
    assert.strictEqual(typedAddress("192.168.0.1", ENGINE), "http://192.168.0.1/");
    assert.strictEqual(typedAddress("nas.local:5000", ENGINE), "http://nas.local:5000/");
    assert.strictEqual(typedAddress("8.8.8.8", ENGINE), "https://8.8.8.8/");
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

describe("what is pasted in the address bar", () => {
  it("joins an address broken over lines, and words wrapped over lines with a space", () => {
    assert.strictEqual(
      pastedText("  https://receitas.example/bolo-\n  de-fuba?forno=180\n"),
      "https://receitas.example/bolo-de-fuba?forno=180",
    );
    assert.strictEqual(pastedText("bolo de\r\nfubá  cremoso"), "bolo de fubá  cremoso");
    assert.strictEqual(pastedText(" \n "), "");
  });
});

describe("a link's address at the foot of the page", () => {
  it("leaves out a plain http: scheme and a bare site's slash, as Chrome does", () => {
    assert.strictEqual(linkShown("http://example.com/"), "example.com");
    assert.strictEqual(linkShown("http://example.com/a/"), "example.com/a/");
    assert.strictEqual(linkShown("https://example.com/"), "https://example.com");
    assert.strictEqual(linkShown("https://example.com/?q=1"), "https://example.com/?q=1");
    assert.strictEqual(linkShown("mailto:ana@example.com"), "mailto:ana@example.com");
  });

  it("never shows a user name or password the link carries, and shows spaces", () => {
    assert.strictEqual(linkShown("https://ana:secret@example.com/a"), "https://example.com/a");
    assert.strictEqual(linkShown("http://example.com/a%20b"), "example.com/a b");
  });
});
