// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserSuggestion, SearchEngineId } from "@j3-bots/desktop-bridge";
import { describe, expect, it } from "vite-plus/test";
import { asDotCom, completionKept, completionOf } from "./completion";

const visited = (url: string): BrowserSuggestion => ({
  _tag: "visited",
  url,
  title: "",
  icon: null,
  by: { _tag: "person" },
  at: 1,
});

describe("the completion shown in the address", () => {
  it("is the rest of the page's address past what was typed", () => {
    expect(
      completionOf("apadaria.localhost:4792/de", visited("http://apadaria.localhost:4792/devagar")),
    ).toBe("vagar");
  });

  it("writes the address as Chromium does: no scheme, no www., no root slash, unless typed", () => {
    expect(completionOf("shop", visited("https://www.shop.example/"))).toBe(".example");
    expect(completionOf("www.sh", visited("https://www.shop.example/"))).toBe("op.example");
    expect(completionOf("https://sh", visited("https://shop.example/"))).toBe("op.example");
    expect(completionOf("shop.example/", visited("https://shop.example/"))).toBe("");
  });

  it("matches the host in any case and keeps the path's case", () => {
    expect(completionOf("SHOP.ex", visited("https://shop.example/Cart"))).toBe("ample/Cart");
    expect(completionOf("shop.example/c", visited("https://shop.example/Cart"))).toBe("");
  });

  it("is none for a page that does not continue what was typed", () => {
    expect(completionOf("http://sh", visited("https://shop.example/"))).toBe("");
    expect(completionOf("shop ", visited("https://shop.example/"))).toBe("");
    expect(
      completionOf("shop", {
        _tag: "search",
        text: "shop",
        engine: SearchEngineId.make("google"),
        url: "https://www.google.com/search?q=shop",
      }),
    ).toBe("");
  });

  it("completes a host typed alone to the site the first row goes to", () => {
    expect(completionOf("pad", { _tag: "go", url: "http://padaria.localhost:4792/" })).toBe(
      "aria.localhost:4792",
    );
  });
});

describe("the completion kept while typing on", () => {
  it("keeps what is left when the person types what it shows, in any case", () => {
    expect(completionKept("shop", ".example", "shop.ex")).toBe("ample");
    expect(completionKept("shop", ".example", "shop.EX")).toBe("ample");
    expect(completionKept("shop", ".example", "shop.example")).toBe("");
  });

  it("keeps none when the person types something else", () => {
    expect(completionKept("shop", ".example", "shopx")).toBe("");
    expect(completionKept("shop", ".example", "shp")).toBe("");
    expect(completionKept("shop", ".example", "shop")).toBe("");
  });
});

describe("Ctrl+Enter in the address", () => {
  it("makes a single word a .com site, and leaves anything else as typed", () => {
    expect(asDotCom("exemplo")).toBe("www.exemplo.com");
    expect(asDotCom(" padaria-sol ")).toBe("www.padaria-sol.com");
    expect(asDotCom("exemplo.org")).toBe("exemplo.org");
    expect(asDotCom("pão de queijo")).toBe("pão de queijo");
  });
});
