// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BotId, BrowserTabRef } from "@j3-bots/contracts";
import {
  type BrowserSuggestion,
  type BrowserVisitor,
  DEFAULT_SEARCH_ENGINE,
  SearchEngineId,
} from "@j3-bots/desktop-bridge";
import { EMPTY_HISTORY, type History, withVisit } from "./history.ts";
import { addressBarOf, defaultEngine } from "./searchEngines.ts";
import { mayAsk, suggestedIn } from "./searchSuggest.ts";
import { MAX_SUGGESTIONS, type SuggestFrom, suggestionsFor } from "./suggestions.ts";

const PERSON: BrowserVisitor = { _tag: "person" };
const ROSA: BrowserVisitor = { _tag: "bot", bot: { id: BotId.make("bot-rosa"), name: "Rosa" } };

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

const ADDRESS_BAR = addressBarOf({
  engine: DEFAULT_SEARCH_ENGINE,
  custom: [],
  suggest: true,
  fullUrls: false,
});
const SEARCH = { engines: ADDRESS_BAR.engines, engine: defaultEngine(ADDRESS_BAR), keyword: null };

const FROM: SuggestFrom = {
  tabs: [],
  history: EMPTY_HISTORY,
  bookmarks: [],
  iconOf: () => null,
  search: SEARCH,
  searches: [],
};

const suggest = (
  text: string,
  history: History,
  complete = true,
  from: Partial<SuggestFrom> = {},
) => suggestionsFor(text, complete, { ...FROM, history, ...from }).map(named);

describe("what Enter in the address bar goes to", () => {
  it("goes to the address typed when a page visited holds it but is not its completion", () => {
    // The 0.17 demo: one visit to `apadaria…` took Enter away from `padaria…`.
    const history = historyOf({ url: "http://apadaria.localhost:4792/devagar", at: 1 });
    assert.deepStrictEqual(suggest("padaria.localhost:4792/devagar", history), [
      "go:http://padaria.localhost:4792/devagar",
      "search:padaria.localhost:4792/devagar",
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
      "search:padaria.localhost:4792",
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
    assert.deepStrictEqual(suggest("shop.example/a", history), [
      "visited:https://shop.example/a",
      "search:shop.example/a",
    ]);
  });

  it("completes with no page only bots went to", () => {
    const history = historyOf({ url: "https://code.example/org/repo/issues/5", at: 1, by: ROSA });
    assert.deepStrictEqual(suggest("code.example/org", history), [
      "go:https://code.example/org",
      "search:code.example/org",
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
      "search:shop.example/b",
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
    assert.deepStrictEqual(suggest("vida", EMPTY_HISTORY, true, { tabs: [tab] }), [
      "search:vida",
      "tab:https://docevida.example/",
    ]);
  });

  it("searches with an engine named by its shortcut, and only with it once the person chose it", () => {
    const history = historyOf({ url: "https://bing.com.example/", at: 1 });
    const bing = SEARCH.engines.find((engine) => engine.id === "bing") ?? null;
    assert.deepStrictEqual(
      suggestionsFor("bing.com  pão de queijo", true, { ...FROM, history })[0],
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
      suggest("bing.com", history, true, {
        search: { ...SEARCH, keyword: bing },
        searches: ["bing.com", "bing.com rewards"],
      }),
      ["search:bing.com", "search:bing.com rewards"],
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

describe("the person's bookmarks in the address bar", () => {
  const recipes = { url: "https://receitas.example/bolo-de-fuba", title: "Bolo da vó" };

  it("lists a bookmark that holds what was typed above the pages visited, by its title", () => {
    const history = historyOf({ url: "https://blog.example/bolo", at: 1, title: "Um bolo" });
    assert.deepStrictEqual(suggest("bolo", history, true, { bookmarks: [recipes] }), [
      "search:bolo",
      "bookmark:https://receitas.example/bolo-de-fuba",
      "visited:https://blog.example/bolo",
    ]);
  });

  it("completes with a bookmark when no page visited does", () => {
    assert.deepStrictEqual(
      suggest("receitas", EMPTY_HISTORY, true, { bookmarks: [recipes] })[0],
      "bookmark:https://receitas.example/bolo-de-fuba",
    );
    const history = historyOf({ url: "https://receitas.example/", at: 1 });
    assert.deepStrictEqual(suggest("receitas", history, true, { bookmarks: [recipes] }), [
      "visited:https://receitas.example/",
      "search:receitas",
      "bookmark:https://receitas.example/bolo-de-fuba",
    ]);
  });

  it("shows a page bookmarked and visited once, as the bookmark", () => {
    const history = historyOf({ url: recipes.url, at: 1, title: "Bolo de fubá — Receitas" });
    assert.deepStrictEqual(suggest("fuba", history, true, { bookmarks: [recipes] }), [
      "search:fuba",
      "bookmark:https://receitas.example/bolo-de-fuba",
    ]);
  });
});

describe("the searches the engine suggests", () => {
  it("lists them after what Enter goes to, above the pages, without what was typed again", () => {
    const history = historyOf({ url: "https://example.org/", at: 1, title: "Pão caseiro" });
    assert.deepStrictEqual(
      suggest("pão", history, true, { searches: ["Pão", "pão de queijo", "pão caseiro"] }),
      ["search:pão", "search:pão de queijo", "search:pão caseiro", "visited:https://example.org/"],
    );
  });

  it("keeps no more rows than Chrome's list, the best scored", () => {
    const history = historyOf(
      ...Array.from({ length: 5 }, (_, at) => ({ url: `https://bolo${at}.example/`, at })),
    );
    const searches = Array.from({ length: 10 }, (_, at) => `bolo ${at}`);
    const rows = suggest("bolo", history, true, { searches });
    assert.strictEqual(rows.length, MAX_SUGGESTIONS);
    // The pages visited outscore the engine's searches, so only its best two are kept, but they
    // come before the pages.
    assert.deepStrictEqual(rows, [
      "visited:https://bolo4.example/",
      "search:bolo",
      "search:bolo 0",
      "search:bolo 1",
      "visited:https://bolo3.example/",
      "visited:https://bolo2.example/",
      "visited:https://bolo1.example/",
      "visited:https://bolo0.example/",
    ]);
  });

  it("reads an engine's OpenSearch answer, leaving out what Google says is no search", () => {
    assert.deepStrictEqual(
      suggestedIn([
        "pão",
        ["pão de queijo", "padaria.example", "", "= 4", "pão francês"],
        [],
        [],
        { "google:suggesttype": ["QUERY", "NAVIGATION", "QUERY", "CALCULATOR", "ENTITY"] },
      ]),
      ["pão de queijo", "pão francês"],
    );
    assert.deepStrictEqual(suggestedIn(["pão", ["pão de ló"]]), ["pão de ló"]);
    assert.deepStrictEqual(suggestedIn({ suggestions: ["pão"] }), []);
  });

  it("asks for words and plain addresses, never for what may say what the person reads", () => {
    for (const text of [
      "pão de queijo",
      "example.com",
      "example.com/receitas",
      "http://a.example/b",
    ]) {
      assert.isTrue(mayAsk(text), text);
    }
    for (const text of [
      "",
      "https://mail.example/inbox",
      "example.com/busca?q=1",
      "example.com/#topo",
      "localhost:3000",
      "https://ana@example.com/",
      "file:///home/ana/notas.txt",
    ]) {
      assert.isFalse(mayAsk(text), text);
    }
  });
});
