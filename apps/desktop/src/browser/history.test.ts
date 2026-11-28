// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BotId, BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserSuggestion, BrowserVisitor } from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import {
  EMPTY_HISTORY,
  HISTORY_PAGE,
  HISTORY_SIZE,
  History,
  historyPage,
  suggestionsFor,
  withImported,
  withoutVisits,
  withTitle,
  withVisit,
} from "./history.ts";

const PERSON: BrowserVisitor = { _tag: "person" };
const ROSA: BrowserVisitor = { _tag: "bot", bot: { id: BotId.make("bot-rosa"), name: "Rosa" } };

/** A moment of a day whose minute either side stays on that day in every time zone, -12 to +14. */
const ON_A_DAY = Date.UTC(2026, 0, 10, 11);

/** A history of `visits`, the latest last, as the tabs made them. */
const historyOf = (
  ...visits: ReadonlyArray<{
    readonly url: string;
    readonly at: number;
    readonly title?: string;
    readonly by?: BrowserVisitor;
  }>
) =>
  visits.reduce(
    (history, visit) => withVisit(history, { title: "", by: PERSON, ...visit }),
    EMPTY_HISTORY,
  );

/** What a suggestion goes to, as one word and an address. */
const named = (suggestion: BrowserSuggestion) =>
  suggestion._tag === "search"
    ? `search:${suggestion.text}`
    : `${suggestion._tag}:${suggestion.url}`;

const suggest = (text: string, history: History, complete = true) =>
  suggestionsFor(text, complete, [], history, () => null).map(named);

describe("what Enter in the address bar goes to", () => {
  it("goes to the address typed when a page visited holds it but is not its completion", () => {
    // The 0.17 demo: one visit to `apadaria…` took Enter away from `padaria…`.
    const history = historyOf({ url: "http://apadaria.localhost:4792/devagar", at: 1 });
    assert.deepStrictEqual(suggest("padaria.localhost:4792/devagar", history), [
      "go:http://padaria.localhost:4792/devagar",
      "visited:http://apadaria.localhost:4792/devagar",
    ]);
  });

  it("goes to the page visited that completes what was typed, past its scheme and www.", () => {
    const history = historyOf(
      { url: "https://www.docesdavovo.example/", at: 1 },
      { url: "https://example.org/docesdavovo", at: 2 },
    );
    assert.deepStrictEqual(suggest("doces", history), [
      "visited:https://www.docesdavovo.example/",
      "search:doces",
      "visited:https://example.org/docesdavovo",
    ]);
    assert.deepStrictEqual(
      suggest("https://www.doces", history)[0],
      "visited:https://www.docesdavovo.example/",
    );
    // Another scheme typed is another address.
    assert.deepStrictEqual(suggest("http://doces", history)[0], "go:http://doces/");
  });

  it("completes with the page visited most, then the one visited last", () => {
    const history = historyOf(
      { url: "https://shop.example/a", at: 1 },
      { url: "https://shop.example/a", at: 2 },
      { url: "https://shop.example/b", at: 3 },
    );
    assert.strictEqual(suggest("shop.ex", history)[0], "visited:https://shop.example/a");
  });

  it("lists the address typed once when it is the page visited", () => {
    const history = historyOf({ url: "https://shop.example/a", at: 1 });
    assert.deepStrictEqual(suggest("shop.example/a", history), ["visited:https://shop.example/a"]);
  });

  it("searches for what is no address, and lists the pages that hold it after", () => {
    const history = historyOf({ url: "https://example.org/", at: 1, title: "Bolo de fubá" });
    assert.deepStrictEqual(suggest("bolo de fubá", history), [
      "search:bolo de fubá",
      "visited:https://example.org/",
    ]);
  });

  it("completes nothing once the person deleted some of what they typed", () => {
    const history = historyOf({ url: "https://shop.example/basket", at: 1 });
    assert.deepStrictEqual(suggest("shop.example/b", history, false), [
      "go:https://shop.example/b",
      "visited:https://shop.example/basket",
    ]);
  });

  it("offers an open tab that holds it after what Enter goes to", () => {
    const tab = {
      ref: BrowserTabRef.make("t1"),
      url: "https://docevida.example/",
      title: "Doce Vida",
      icon: null,
    };
    assert.deepStrictEqual(
      suggestionsFor("vida", true, [tab], EMPTY_HISTORY, () => null).map(named),
      ["search:vida", "tab:https://docevida.example/"],
    );
  });

  it("offers the sites visited most when nothing is typed", () => {
    const history = historyOf(
      { url: "https://b.example/1", at: 3 },
      { url: "https://a.example/", at: 4 },
      { url: "https://b.example/2", at: 5 },
    );
    assert.deepStrictEqual(suggest(" ", history), [
      "visited:https://b.example/2",
      "visited:https://a.example/",
    ]);
  });
});

describe("who visited a page", () => {
  it("keeps the person's visit and a bot's apart, the bot under its name", () => {
    const history = historyOf(
      { url: "https://shop.example/", at: ON_A_DAY, title: "Shop" },
      { url: "https://shop.example/", at: ON_A_DAY + 60_000, by: ROSA },
    );
    assert.deepStrictEqual(
      historyPage(history, "", undefined).visits.map((visit) => [visit.at, visit.by, visit.title]),
      [
        [ON_A_DAY + 60_000, ROSA, "Shop"],
        [ON_A_DAY, PERSON, "Shop"],
      ],
    );
    // The page is still the person's in the address bar, however recent the bot's visit.
    const [suggested] = suggestionsFor("shop.ex", true, [], history, () => null);
    assert.deepStrictEqual(suggested?._tag === "visited" ? suggested.by : null, PERSON);
  });

  it("shows a page once a day for each who went there, at their latest visit", () => {
    const history = historyOf(
      { url: "https://shop.example/", at: ON_A_DAY - 60_000 },
      { url: "https://shop.example/", at: ON_A_DAY, by: ROSA },
      { url: "https://shop.example/", at: ON_A_DAY + 60_000 },
      { url: "https://shop.example/", at: ON_A_DAY + 86_400_000 },
    );
    const shown = historyPage(history, "", undefined).visits.map((visit) => visit.at);
    assert.deepStrictEqual(shown, [ON_A_DAY + 86_400_000, ON_A_DAY + 60_000, ON_A_DAY]);
    // Reading on from the last shown finds none of that day's again.
    assert.deepStrictEqual(historyPage(history, "", ON_A_DAY).visits, []);
  });

  it("titles a page with the title it settled on", () => {
    const history = withTitle(
      historyOf({ url: "https://shop.example/", at: 1 }),
      "https://shop.example/",
      "Shop",
    );
    assert.strictEqual(historyPage(history, "shop", undefined).visits[0]?.title, "Shop");
  });

  it("forgets a page with its visits", () => {
    const history = withoutVisits(
      historyOf(
        { url: "https://a.example/", at: 1 },
        { url: "https://b.example/", at: 2, by: ROSA },
      ),
      (visit) => visit.url === "https://b.example/",
    );
    assert.deepStrictEqual(
      history.pages.map((page) => page.url),
      ["https://a.example/"],
    );
    assert.deepStrictEqual(
      history.visits.map((visit) => visit.url),
      ["https://a.example/"],
    );
  });

  it("reads the history 0.16 kept, a bot's visit with no name", () => {
    const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.toCodecJson(History)));
    const encode = Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(History)));
    const read = decode(
      JSON.stringify({
        visits: [
          { url: "https://a.example/", title: "A", at: 2, byBot: true },
          { url: "https://b.example/", title: "B", at: 1, byBot: false },
        ],
      }),
    );
    assert.deepStrictEqual(read, {
      pages: [
        { url: "https://a.example/", title: "A" },
        { url: "https://b.example/", title: "B" },
      ],
      visits: [
        { url: "https://a.example/", at: 2, by: { _tag: "bot", bot: null } },
        { url: "https://b.example/", at: 1, by: { _tag: "person" } },
      ],
    });
    // Written again in the shape it is read in now.
    assert.deepStrictEqual(decode(encode(read)), read);
  });
});

describe("the history page", () => {
  it("finds a visit by every word of its title or address, the latest first", () => {
    const history = historyOf(
      { url: "https://trains.example/day", at: 1, title: "Day trains" },
      { url: "https://ferries.example/", at: 2, title: "Ferries" },
      { url: "https://trains.example/night", at: 3, title: "Night trains to Lisbon" },
    );
    assert.deepStrictEqual(
      historyPage(history, "TRAINS lisbon", undefined).visits.map((found) => found.at),
      [3],
    );
    assert.deepStrictEqual(
      historyPage(history, " trains.example ", undefined).visits.map((found) => found.at),
      [3, 1],
    );
  });

  it("reads on from before the last visit it showed", () => {
    const history = historyOf(
      ...Array.from({ length: HISTORY_PAGE + 5 }, (_, n) => ({
        url: `https://site.example/${n}`,
        at: n + 1,
      })),
    );
    const first = historyPage(history, "", undefined);
    assert.isTrue(first.more);
    const next = historyPage(history, "", first.visits.at(-1)?.at);
    assert.deepStrictEqual(
      next.visits.map((found) => found.at),
      [5, 4, 3, 2, 1],
    );
    assert.isFalse(next.more);
  });
});

describe("another browser's history brought in", () => {
  it("keeps its visits as the person's, once, and counts the pages new to the history", () => {
    const kept = historyOf({ url: "https://a.example/", at: 30, title: "A" });
    const imported = [
      { url: "https://a.example/", title: "A elsewhere", at: 5 },
      { url: "https://c.example/", title: "C", at: 15 },
    ];
    const once = withImported(kept, imported);
    assert.strictEqual(once.added, 1);
    assert.deepStrictEqual(
      once.history.visits.map((visit) => [visit.url, visit.at, visit.by._tag]),
      [
        ["https://a.example/", 30, "person"],
        ["https://c.example/", 15, "person"],
        ["https://a.example/", 5, "person"],
      ],
    );
    assert.deepStrictEqual(
      once.history.pages.find((page) => page.url === "https://a.example/")?.title,
      "A",
    );
    const twice = withImported(once.history, imported);
    assert.strictEqual(twice.added, 0);
    assert.strictEqual(twice.history.visits.length, 3);
  });

  it("keeps no more addresses than the history holds, dropping the oldest", () => {
    const imported = Array.from({ length: HISTORY_SIZE + 5 }, (_, at) => ({
      url: `https://example.com/${at}`,
      title: "",
      at,
    }));
    const { history, added } = withImported(
      historyOf({ url: "https://old.example/", at: -1 }),
      imported,
    );
    assert.strictEqual(history.pages.length, HISTORY_SIZE);
    assert.strictEqual(added, HISTORY_SIZE);
    assert.strictEqual(history.visits.at(-1)?.at, 5);
  });
});
