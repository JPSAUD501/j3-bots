// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BotId, BrowserTabRef } from "@j3-bots/contracts";
import {
  type BrowserSuggestion,
  type BrowserVisitor,
  DEFAULT_SEARCH_ENGINE,
  SearchEngineId,
} from "@j3-bots/desktop-bridge";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import {
  EMPTY_HISTORY,
  HISTORY_FILE,
  HISTORY_FILE_OF_016,
  HISTORY_PAGE,
  HISTORY_SIZE,
  type History,
  historyPage,
  historyToStart,
  suggestionsFor,
  withImported,
  withoutVisits,
  withTitle,
  withVisit,
} from "./history.ts";
import { addressBarOf, defaultEngine } from "./searchEngines.ts";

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
    (history, visit) => withVisit(history, { title: "", by: PERSON, ...visit }, false),
    EMPTY_HISTORY,
  );

/** What a suggestion goes to, as one word and an address. */
const named = (suggestion: BrowserSuggestion) =>
  suggestion._tag === "search"
    ? `search:${suggestion.text}`
    : `${suggestion._tag}:${suggestion.url}`;

const ADDRESS_BAR = addressBarOf({ engine: DEFAULT_SEARCH_ENGINE, custom: [] });
const SEARCH = { engines: ADDRESS_BAR.engines, engine: defaultEngine(ADDRESS_BAR), keyword: null };

const suggest = (text: string, history: History, complete = true) =>
  suggestionsFor(text, complete, [], history, () => null, SEARCH).map(named);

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

  it("completes with the page the person visited most, then the one visited last", () => {
    const history = historyOf(
      { url: "https://shop.example/a", at: 1 },
      { url: "https://shop.example/a", at: 2 },
      { url: "https://shop.example/b", at: 3 },
      { url: "https://shop.example/b", at: 4, by: ROSA },
      { url: "https://shop.example/b", at: 5, by: ROSA },
    );
    assert.strictEqual(suggest("shop.example/", history)[0], "visited:https://shop.example/a");
  });

  it("completes a host typed alone to its site, as Chromium promotes the site's root", () => {
    // The 0.17 demo again: the person had only visited a page of the bakery.
    const history = historyOf({ url: "http://padaria.localhost:4792/devagar", at: 1 });
    assert.deepStrictEqual(suggest("padaria.localhost:4792", history), [
      "go:http://padaria.localhost:4792/",
      "visited:http://padaria.localhost:4792/devagar",
    ]);
  });

  it("goes to the address typed when it is a page visited, over a longer one visited more", () => {
    const history = historyOf(
      { url: "https://shop.example/", at: 1 },
      { url: "https://shop.example/a", at: 2 },
      { url: "https://shop.example/a", at: 3 },
      { url: "https://shop.example/a", at: 4 },
    );
    assert.strictEqual(suggest("shop.example", history)[0], "visited:https://shop.example/");
    assert.strictEqual(
      suggest("https://shop.example/", history)[0],
      "visited:https://shop.example/",
    );
    assert.deepStrictEqual(suggest("shop.example/a", history), ["visited:https://shop.example/a"]);
  });

  it("completes with no page only bots went to", () => {
    const history = historyOf({ url: "https://code.example/org/repo/issues/5", at: 1, by: ROSA });
    assert.deepStrictEqual(suggest("code.example/org", history), [
      "go:https://code.example/org",
      "visited:https://code.example/org/repo/issues/5",
    ]);
  });

  it("completes past a page's www. but not past one typed, and keeps the case of its path", () => {
    const history = historyOf({ url: "https://example.com/Shop", at: 1 });
    assert.strictEqual(suggest("example.com/S", history)[0], "visited:https://example.com/Shop");
    assert.strictEqual(suggest("www.example.com/S", history)[0], "go:https://www.example.com/S");
    assert.strictEqual(suggest("example.com/s", history)[0], "go:https://example.com/s");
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
      suggestionsFor("vida", true, [tab], EMPTY_HISTORY, () => null, SEARCH).map(named),
      ["search:vida", "tab:https://docevida.example/"],
    );
  });

  it("searches with an engine named by its shortcut, and only with it once the person chose it", () => {
    const history = historyOf({ url: "https://bing.com.example/", at: 1 });
    const bing = SEARCH.engines.find((engine) => engine.id === "bing") ?? null;
    assert.deepStrictEqual(
      suggestionsFor("bing.com  pão de queijo", true, [], history, () => null, SEARCH)[0],
      {
        _tag: "search",
        text: "pão de queijo",
        engine: SearchEngineId.make("bing"),
        url: "https://www.bing.com/search?q=p%C3%A3o+de+queijo",
      },
    );
    // The shortcut alone is a word to search for, or a page to complete, until Tab or a space.
    assert.deepStrictEqual(suggest("bing.com", history)[0], "visited:https://bing.com.example/");
    assert.deepStrictEqual(
      suggestionsFor("bing.com", true, [], history, () => null, { ...SEARCH, keyword: bing }).map(
        named,
      ),
      ["search:bing.com"],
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
    const [suggested] = suggestionsFor("shop.ex", true, [], history, () => null, SEARCH);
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

  it("titles a page with the title it settled on, which a visit with none yet keeps", () => {
    const history = withTitle(
      historyOf({ url: "https://shop.example/", at: 1 }),
      "https://shop.example/",
      "Shop",
    );
    const again = withVisit(
      history,
      { url: "https://shop.example/", title: "", at: 2, by: ROSA },
      false,
    );
    assert.deepStrictEqual(
      historyPage(again, "shop", undefined).visits.map((visit) => visit.title),
      ["Shop", "Shop"],
    );
  });

  it("keeps the person's visits however much a bot browses", () => {
    const person = historyOf(
      ...Array.from({ length: 50 }, (_, at) => ({ url: `https://read.example/${at}`, at })),
    );
    // A bot went to 3,000 pages 12,000 times since, and goes to one more.
    const bots = Array.from({ length: 12_000 }, (_, n) => ({
      url: `https://status.example/${n % 3_000}`,
      at: 100 + n,
      by: ROSA,
    }));
    const flooded = withVisit(
      {
        pages: [...person.pages, ...bots.slice(0, 3_000).map(({ url }) => ({ url, title: "" }))],
        visits: [...bots.toReversed(), ...person.visits],
      },
      { url: "https://status.example/new", title: "", at: 20_000, by: ROSA },
      false,
    );
    const mine = flooded.visits.filter((visit) => visit.by._tag === "person");
    assert.strictEqual(mine.length, 50);
    assert.isTrue(flooded.pages.some((page) => page.url === "https://read.example/0"));
    // The bots keep their own 2,000 pages beside the person's.
    assert.strictEqual(flooded.pages.length, 50 + HISTORY_SIZE);
  });

  it("lists a reload at its time, but counts it for no visit, as Chromium", () => {
    const history = withVisit(
      historyOf(
        { url: "https://shop.example/a", at: ON_A_DAY },
        { url: "https://shop.example/a", at: ON_A_DAY + 1 },
        { url: "https://shop.example/b", at: ON_A_DAY + 2 },
      ),
      { url: "https://shop.example/b", title: "", at: ON_A_DAY + 3, by: PERSON },
      true,
    );
    assert.deepStrictEqual(
      historyPage(history, "", undefined).visits.map((visit) => [visit.url, visit.at]),
      [
        ["https://shop.example/b", ON_A_DAY + 3],
        ["https://shop.example/a", ON_A_DAY + 1],
      ],
    );
    // Reloading b, visited once, does not make it visited as often as a.
    assert.strictEqual(suggest("shop.example/", history)[0], "visited:https://shop.example/a");
  });

  it("counts the reload of a page its visitor has no visit to kept", () => {
    const history = withVisit(
      historyOf({ url: "https://shop.example/", at: 1, by: ROSA }),
      { url: "https://shop.example/", title: "", at: 2, by: PERSON },
      true,
    );
    assert.strictEqual(suggest("shop", history)[0], "visited:https://shop.example/");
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
});

describe("the history 0.16 kept", () => {
  const OF_016 = JSON.stringify({
    visits: [
      { url: "https://a.example/", title: "A", at: 2, byBot: true },
      { url: "https://b.example/", title: "B", at: 1, byBot: false },
    ],
  });

  it.effect("starts the history once, a bot's visit unnamed, and is left as it was", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      const file = `${folder}/${HISTORY_FILE}`;
      const old = `${folder}/${HISTORY_FILE_OF_016}`;
      yield* fs.writeFileString(old, OF_016);
      assert.deepStrictEqual(yield* historyToStart(file, old), {
        pages: [
          { url: "https://a.example/", title: "A" },
          { url: "https://b.example/", title: "B" },
        ],
        visits: [
          { url: "https://a.example/", at: 2, by: { _tag: "bot", bot: null } },
          { url: "https://b.example/", at: 1, by: { _tag: "person" } },
        ],
      });
      // Once the history has a file of its own, even an empty one, the old one is not read again.
      yield* fs.writeFileString(file, JSON.stringify(EMPTY_HISTORY));
      assert.isNull(yield* historyToStart(file, old));
      assert.strictEqual(yield* fs.readFileString(old), OF_016);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("starts an empty history where 0.16 kept none", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      assert.deepStrictEqual(
        yield* historyToStart(`${folder}/${HISTORY_FILE}`, `${folder}/${HISTORY_FILE_OF_016}`),
        EMPTY_HISTORY,
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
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
