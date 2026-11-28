// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserTabRef } from "@j3-bots/contracts";
import {
  HISTORY_PAGE,
  HISTORY_SIZE,
  historyPage,
  suggestionsFor,
  type Visit,
  withImported,
  withVisit,
} from "./history.ts";

const visit = (url: string, at: number, title = ""): Visit => ({ url, title, at, byBot: false });

describe("the address bar's suggestions", () => {
  const tab = {
    ref: BrowserTabRef.make("t1"),
    url: "https://docevida.example/",
    title: "Doce Vida",
    icon: null,
  };
  const visits = [
    visit("https://docesdavovo.example/", 3, "Doces da Vovó"),
    visit("https://docevida.example/", 2),
    visit("https://example.org/doce", 1),
  ];

  it("puts the open tab first, then what was visited, then the search", () => {
    const tags = suggestionsFor("doce", [tab], visits, () => null).map((suggestion) =>
      suggestion._tag === "search"
        ? `search:${suggestion.text}`
        : `${suggestion._tag}:${suggestion.url}`,
    );
    assert.deepStrictEqual(tags, [
      "tab:https://docevida.example/",
      "visited:https://docesdavovo.example/",
      "visited:https://example.org/doce",
      "search:doce",
    ]);
  });

  it("offers the sites visited most when nothing is typed", () => {
    const many = [
      visit("https://b.example/2", 5),
      visit("https://a.example/", 4),
      visit("https://b.example/1", 3),
    ];
    const sites = suggestionsFor(" ", [], many, () => null).map((suggestion) =>
      suggestion._tag === "visited" ? suggestion.url : suggestion._tag,
    );
    assert.deepStrictEqual(sites, ["https://b.example/2", "https://a.example/"]);
  });

  it("keeps one visit per address, the latest", () => {
    const kept = withVisit(
      withVisit([], visit("https://a.example/", 1)),
      visit("https://a.example/", 2),
    );
    assert.deepStrictEqual(
      kept.map((entry) => entry.at),
      [2],
    );
  });
});

describe("the history page", () => {
  it("finds a visit by every word of its title or address, the latest first", () => {
    const visits = [
      visit("https://trains.example/night", 3, "Night trains to Lisbon"),
      visit("https://ferries.example/", 2, "Ferries"),
      visit("https://trains.example/day", 1, "Day trains"),
    ];
    assert.deepStrictEqual(
      historyPage(visits, "TRAINS lisbon", undefined).visits.map((found) => found.at),
      [3],
    );
    assert.deepStrictEqual(
      historyPage(visits, " trains.example ", undefined).visits.map((found) => found.at),
      [3, 1],
    );
  });

  it("reads on from before the last visit it showed", () => {
    const visits = Array.from({ length: HISTORY_PAGE + 5 }, (_, n) =>
      visit(`https://site.example/${n}`, HISTORY_PAGE + 5 - n),
    );
    const first = historyPage(visits, "", undefined);
    assert.isTrue(first.more);
    const next = historyPage(visits, "", first.visits.at(-1)?.at);
    assert.deepStrictEqual(
      next.visits.map((found) => found.at),
      [5, 4, 3, 2, 1],
    );
    assert.isFalse(next.more);
  });
});

describe("another browser's history brought in", () => {
  it("keeps each address once, at its latest visit, the latest first, and counts the pages new to it", () => {
    const kept = [visit("https://a.example/", 30), visit("https://b.example/", 10)];
    const imported = [
      visit("https://b.example/", 20, "B, later elsewhere"),
      visit("https://a.example/", 5),
      visit("https://c.example/", 15),
    ];
    const { visits, added } = withImported(kept, imported);
    assert.deepStrictEqual(
      visits.map((kept) => [kept.url, kept.at]),
      [
        ["https://a.example/", 30],
        ["https://b.example/", 20],
        ["https://c.example/", 15],
      ],
    );
    assert.strictEqual(added, 1);
  });

  it("keeps no more than the history holds, dropping the oldest", () => {
    const imported = Array.from({ length: HISTORY_SIZE + 5 }, (_, at) =>
      visit(`https://example.com/${at}`, at),
    );
    const { visits, added } = withImported([visit("https://old.example/", -1)], imported);
    assert.strictEqual(visits.length, HISTORY_SIZE);
    assert.strictEqual(added, HISTORY_SIZE);
    assert.strictEqual(visits.at(-1)?.at, 5);
  });
});
