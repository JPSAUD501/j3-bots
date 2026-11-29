// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserAsk } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";
import { appended, askedPage, askedText } from "./browserAsk";

const asked = (about: BrowserAsk["about"]): BrowserAsk => ({
  bot: BotId.make("bot-scout"),
  tab: BrowserTabRef.make("tab-1"),
  place: "panel",
  page: { url: "https://example.com/garden", title: "A garden" },
  about,
});

describe("what a page hands a bot's composer", () => {
  it("asks about the page itself for a selection of nothing but space, and keeps the tab", () => {
    expect(askedPage(asked({ _tag: "selection", text: " \n " }))).toStrictEqual(
      Option.some({
        tab: BrowserTabRef.make("tab-1"),
        url: "https://example.com/garden",
        title: "A garden",
        asked: { _tag: "page" },
      }),
    );
  });

  it("keeps a link's words only when it has some, and an image's address only when it has one", () => {
    const what = (about: BrowserAsk["about"]) =>
      Option.map(askedPage(asked(about)), (page) => page.asked);
    expect(what({ _tag: "link", url: "https://example.com/rose", text: "  " })).toStrictEqual(
      Option.some({ _tag: "link", url: "https://example.com/rose" }),
    );
    expect(what({ _tag: "link", url: "https://example.com/rose", text: " Roses " })).toStrictEqual(
      Option.some({ _tag: "link", url: "https://example.com/rose", text: "Roses" }),
    );
    expect(what({ _tag: "image", url: "", file: null })).toStrictEqual(
      Option.some({ _tag: "image" }),
    );
  });

  it("quotes a selection line by line, with the page it is from", () => {
    expect(
      askedText(asked({ _tag: "selection", text: "  Plant in spring.\n\nWater often.  " })),
    ).toBe("> Plant in spring.\n>\n> Water often.\n\nhttps://example.com/garden");
  });

  it("gives an image's address only when its file did not come, and the page without either", () => {
    const image = { url: "https://example.com/rose.png" };
    expect(askedText(asked({ _tag: "image", ...image, file: null }))).toBe(image.url);
    const file = { name: "rose.png", type: "image/png", bytes: new Uint8Array([1]) };
    expect(askedText(asked({ _tag: "image", ...image, file }))).toBe("https://example.com/garden");
    expect(askedText(asked({ _tag: "image", url: "", file: null }))).toBe(
      "https://example.com/garden",
    );
  });

  it("adds to what the draft already says, a blank line between", () => {
    expect(appended("", "https://example.com/")).toBe("https://example.com/");
    expect(appended("Look at this", "https://example.com/")).toBe(
      "Look at this\n\nhttps://example.com/",
    );
    expect(appended("Look at this\n", "https://example.com/")).toBe(
      "Look at this\n\nhttps://example.com/",
    );
  });
});
