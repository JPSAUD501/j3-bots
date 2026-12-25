// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { linkShown, pastedText, searchFor, typedAddress } from "./address.ts";

const ENGINE = "https://search.example/find?q=%s&src=bar";

describe("what the address bar opens", () => {
  it("opens addresses, with the scheme added when it was left out", () => {
    for (const [typed, url, bare] of [
      ["example.com", "http://example.com/", true],
      [" http://example.com/a?b ", "http://example.com/a?b", false],
      ["localhost:5173/x", "http://localhost:5173/x", false],
      ["http://intranet", "http://intranet/", false],
      ["192.168.0.1", "http://192.168.0.1/", true],
      ["example.com:8443/a", "http://example.com:8443/a", true],
    ] as const)
      assert.deepStrictEqual(typedAddress(typed, ENGINE), { url, bare });
  });

  it("searches for words, and for one word that is no host, with the engine given", () => {
    for (const [typed, url] of [
      [" pão de queijo ", "https://search.example/find?q=p%C3%A3o+de+queijo&src=bar"],
      ["queijo", searchFor(ENGINE, "queijo")],
      ["file:///etc/passwd", searchFor(ENGINE, "file:///etc/passwd")],
    ] as const)
      assert.deepStrictEqual(typedAddress(typed, ENGINE), { url, bare: false });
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
