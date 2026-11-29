// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "@effect/vitest";
import { cookieHeader, cookieSetBy } from "./sent.ts";

const NOW = 1_800_000_000;

/** The `Cookie` header a request to `to` carries after `line` was set by an answer from `from`. */
const after = (line: string, from: string, to: string) => {
  const cookie = cookieSetBy(line, new URL(from), NOW);
  return cookie === undefined ? undefined : cookieHeader([cookie], new URL(to), NOW);
};

describe("a cookie a redirect sets", () => {
  it("goes on to its own site, and never to another the chain leads to", () => {
    expect(
      after("sid=1; Path=/; Secure", "https://a.example/start", "https://a.example/next"),
    ).toBe("sid=1");
    expect(
      after("sid=1; Path=/; Secure", "https://a.example/start", "https://b.example/next"),
    ).toBeUndefined();
    expect(after("sid=1", "https://a.example/start", "https://www.a.example/next")).toBeUndefined();
  });

  it("goes to the names under the domain it names, and to no domain not its own", () => {
    expect(
      after(
        "sid=1; Domain=.shop.example",
        "https://login.shop.example/",
        "https://www.shop.example/",
      ),
    ).toBe("sid=1");
    expect(cookieSetBy("sid=1; Domain=other.example", new URL("https://shop.example/"), NOW)).toBe(
      undefined,
    );
    expect(cookieSetBy("sid=1; Domain=example", new URL("https://shop.example/"), NOW)).toBe(
      undefined,
    );
  });

  it("keeps to its path, and one already expired goes nowhere", () => {
    expect(after("sid=1", "https://a.example/account/start", "https://a.example/shop")).toBe(
      undefined,
    );
    expect(after("sid=1; Max-Age=0", "https://a.example/", "https://a.example/")).toBeUndefined();
  });
});
