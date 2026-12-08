// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  anyCovers,
  anyMatches,
  globMatches,
  matchPattern,
  narrowToSite,
  type SitePattern,
  sitePattern,
  withinSite,
} from "./matchPattern.ts";

const site = (text: string): SitePattern => {
  const parsed = sitePattern(text);
  if (parsed === null) throw new Error(`${text} is not a site`);
  return parsed;
};

/** What `pattern` covers on `on`, as written, or null. */
const narrowed = (pattern: string, on: string) => {
  const parsed = matchPattern(pattern);
  if (parsed === null) throw new Error(`${pattern} is not a pattern`);
  return narrowToSite(parsed, site(on))?.text ?? null;
};

it("takes only what Chrome takes as a match pattern", () => {
  for (const good of [
    "<all_urls>",
    "*://*/*",
    "https://*.example.com/*",
    "http://localhost:8080/a*b",
    "http://127.0.0.1:*/*",
    "http://[::1]:3000/*",
    "file:///home/*",
    "ws://chat.example/*",
  ])
    assert.isNotNull(matchPattern(good), good);
  for (const bad of [
    "",
    "example.com",
    "https://example.com",
    "https://*example.com/*",
    "https://a.*.example.com/*",
    "chrome://settings/*",
    "https:///*",
    "file://host/*",
    "https://example.com:http/*",
    "https://example.com:99999/*",
  ])
    assert.isNull(matchPattern(bad), bad);
});

it("matches addresses by scheme, host, port and path, with the query in the path", () => {
  assert.isTrue(anyMatches(["*://*.example.com/*"], "https://example.com/"));
  assert.isTrue(anyMatches(["*://*.example.com/*"], "http://a.b.example.com/x"));
  assert.isFalse(anyMatches(["*://*.example.com/*"], "https://badexample.com/"));
  assert.isFalse(anyMatches(["*://*.example.com/*"], "ftp://example.com/"));
  assert.isTrue(anyMatches(["<all_urls>"], "file:///etc/hosts"));
  assert.isTrue(anyMatches(["https://example.com/*"], "https://example.com:8443/"));
  assert.isFalse(anyMatches(["https://example.com:443/*"], "https://example.com:8443/"));
  assert.isTrue(anyMatches(["https://example.com/a*?q=1"], "https://example.com/abc?q=1"));
  assert.isFalse(anyMatches(["https://example.com/a"], "https://example.com/a?q=1"));
  assert.isFalse(anyMatches(["not a pattern"], "https://example.com/"));
});

it("globs as Chrome does, `*` any run of characters and nothing else special", () => {
  assert.isTrue(globMatches("*", ""));
  assert.isTrue(globMatches("/a*c*e", "/abcde"));
  assert.isTrue(globMatches("/a*b", "/aXbYb"));
  assert.isFalse(globMatches("/a*b", "/aXbY"));
  assert.isTrue(globMatches("/a.(b)?", "/a.(b)?"));
  assert.isFalse(globMatches("/a.b", "/aXb"));
});

it("covers a pattern only where it covers every address the other does", () => {
  assert.isTrue(anyCovers(["<all_urls>"], "https://*.example.com/*"));
  assert.isTrue(anyCovers(["*://*.example.com/*"], "https://a.example.com/x*"));
  assert.isFalse(anyCovers(["https://example.com/*"], "*://example.com/*"));
  assert.isFalse(anyCovers(["https://example.com/a*"], "https://example.com/*"));
  assert.isFalse(anyCovers(["https://example.com:443/*"], "https://example.com/*"));
});

it("names a site: a named host on the web's schemes, at any path", () => {
  assert.strictEqual(site("*://example.com/*").text, "*://example.com/*");
  assert.strictEqual(site("https://*.example.com:8443/*").text, "https://*.example.com:8443/*");
  for (const bad of [
    "<all_urls>",
    "*://*/*",
    "https://example.com/a*",
    "file:///*",
    "ws://a.test/*",
  ])
    assert.isNull(sitePattern(bad), bad);
});

it("narrows a pattern to a site: the addresses both cover, its own path kept", () => {
  assert.strictEqual(narrowed("<all_urls>", "*://example.com/*"), "*://example.com/*");
  assert.strictEqual(narrowed("*://*/*", "https://*.example.com/*"), "https://*.example.com/*");
  assert.strictEqual(
    narrowed("https://*.example.com/docs/*", "*://mail.example.com/*"),
    "https://mail.example.com/docs/*",
  );
  assert.strictEqual(
    narrowed("*://*.example.com/*", "*://*.mail.example.com/*"),
    "*://*.mail.example.com/*",
  );
  assert.strictEqual(narrowed("*://example.com/*", "*://*.example.com/*"), "*://example.com/*");
  assert.strictEqual(narrowed("http://*/*", "*://example.com:8080/*"), "http://example.com:8080/*");
  assert.strictEqual(
    narrowed("*://example.com:8080/*", "*://example.com/*"),
    "*://example.com:8080/*",
  );
  // None shared: another host, another scheme, another port, a sibling under one domain.
  assert.isNull(narrowed("*://other.test/*", "*://example.com/*"));
  assert.isNull(narrowed("http://example.com/*", "https://example.com/*"));
  assert.isNull(narrowed("*://example.com:8080/*", "*://example.com:9090/*"));
  assert.isNull(narrowed("*://a.example.com/*", "*://b.example.com/*"));
  assert.isNull(narrowed("file:///*", "*://example.com/*"));
  assert.isNull(narrowed("ftp://*/*", "*://example.com/*"));
});

it("holds a pattern within a site only when the site covers all of it", () => {
  const within = (pattern: string, on: string) => {
    const parsed = matchPattern(pattern);
    return parsed !== null && withinSite(parsed, site(on));
  };
  assert.isTrue(within("https://example.com/a*", "*://example.com/*"));
  assert.isTrue(within("*://a.example.com/*", "*://*.example.com/*"));
  assert.isFalse(within("*://*.example.com/*", "*://example.com/*"));
  assert.isFalse(within("<all_urls>", "*://example.com/*"));
  assert.isFalse(within("*://example.com/*", "https://example.com/*"));
});
