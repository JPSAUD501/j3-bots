// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BotId } from "@j3-bots/contracts";
import type { History } from "../history.ts";
import { pageIdOf, searchHistory } from "./history.ts";

const PERSON = { _tag: "person" } as const;
const ROSA = { _tag: "bot", bot: { id: BotId.make("bot-rosa"), name: "Rosa" } } as const;

// The visits, the latest first, as the history keeps them.
const HISTORY: History = {
  pages: [
    { url: "https://harbor.example/", title: "Harbor News" },
    { url: "https://tides.example/", title: "Tide tables" },
    { url: "https://ferry.example/", title: "Ferry times" },
  ],
  visits: [
    { url: "https://ferry.example/", at: 5_000, by: ROSA },
    { url: "https://harbor.example/", at: 4_000, by: PERSON, reload: true },
    { url: "https://tides.example/", at: 3_000, by: PERSON },
    { url: "https://harbor.example/", at: 2_000, by: PERSON },
    { url: "https://harbor.example/", at: 1_000, by: PERSON },
  ],
};
const ALL = { text: "", start: 0, end: 10_000, max: 100 };

describe("history search", () => {
  it("finds each of the person's pages once, at its latest visit, the latest first", () => {
    assert.deepStrictEqual(searchHistory(HISTORY, ALL), [
      {
        id: pageIdOf("https://harbor.example/"),
        url: "https://harbor.example/",
        title: "Harbor News",
        lastVisitTime: 4_000,
        // A reload is no visit.
        visitCount: 2,
        typedCount: 0,
      },
      {
        id: pageIdOf("https://tides.example/"),
        url: "https://tides.example/",
        title: "Tide tables",
        lastVisitTime: 3_000,
        visitCount: 1,
        typedCount: 0,
      },
    ]);
  });

  it("keeps to the words, the span and the most asked", () => {
    const urls = (asked: Partial<typeof ALL>) =>
      searchHistory(HISTORY, { ...ALL, ...asked }).map((item) => item.url);
    assert.deepStrictEqual(urls({ text: "TIDE tables" }), ["https://tides.example/"]);
    assert.deepStrictEqual(urls({ text: "harbor.example" }), ["https://harbor.example/"]);
    assert.deepStrictEqual(urls({ end: 2_500 }), ["https://harbor.example/"]);
    assert.deepStrictEqual(urls({ max: 1 }), ["https://harbor.example/"]);
    // A bot's visits are not the person's: the ferry is never found.
    assert.deepStrictEqual(urls({ text: "ferry" }), []);
  });
});
