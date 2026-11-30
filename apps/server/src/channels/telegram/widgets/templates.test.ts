// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- Telegram counts a widget's size with zlib, as Node's does within a few dozen bytes; a template's script runs on a page's own timers and clock.
import { deflateSync } from "node:zlib";
import { afterEach, assert, describe, it } from "@effect/vitest";
import { MAX_WIDGET_COMPRESSED_BYTES, MAX_WIDGET_HTML_BYTES } from "@j3-bots/channel-telegram";
import type { TelegramWidget } from "@j3-bots/contracts";
import { Window } from "happy-dom";
import { templateOf } from "./templates.ts";

// Each template as Telegram runs it: its script over a page with the root it
// draws in (happy-dom's), given a stand-in for `TelegramWidget` (Widgets, "A
// first look in a browser") that records what the widget asks and opens, and
// answers when the test says.

const KINDS: ReadonlyArray<TelegramWidget["_tag"]> = [
  "routine",
  "app",
  "chart",
  "scoreboard",
  "search",
  "route",
];

/**
 * Room under Telegram's compressed limit: Node's zlib may count a few dozen
 * bytes apart from Telegram's (Widgets, "Counting the size").
 */
const COMPRESSED_MARGIN = 512;

interface Asked {
  readonly data: string;
  readonly answer: (result: string) => void;
  readonly fail: (code: string) => void;
}

/** The page the template last mounted draws on. */
let page = new Window();

/** Runs the template of `kind` over `state`, its chat state. */
const mount = (kind: TelegramWidget["_tag"], state: object) => {
  const html = templateOf(kind);
  const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? assert.fail("no script");
  page = new Window();
  const { document } = page;
  document.body.innerHTML = html.replace(/<script>[\s\S]*<\/script>/, "");
  const asked: Array<Asked> = [];
  const opened: Array<string> = [];
  const handlers = new Map<string, () => void>();
  const widget = {
    chatData: JSON.stringify(state),
    colorScheme: "light",
    isActive: true,
    request: (data: string) =>
      new Promise((resolve, reject) => {
        asked.push({
          data,
          answer: (result) => resolve({ result }),
          fail: (code) => reject(Object.assign(new Error(code), { code })),
        });
      }),
    onEvent: (type: string, handler: () => void) => handlers.set(type, handler),
    openLink: (url: string) => opened.push(url),
  };
  Reflect.set(page, "TelegramWidget", widget);
  // The template's script, as Telegram's sandbox runs it, over the page's own globals.
  new Function("window", "document", "navigator", "setInterval", script)(
    page,
    document,
    page.navigator,
    page.setInterval.bind(page),
  );
  return {
    document,
    asked,
    opened,
    widget,
    text: () => document.getElementById("r")?.textContent ?? "",
    buttons: () => [...document.querySelectorAll("button")],
    fire: (type: string) => handlers.get(type)?.(),
  };
};

/** Lets the widget's promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const button = <B extends { readonly textContent: string | null }>(
  buttons: ReadonlyArray<B>,
  text: string,
) => buttons.find((each) => each.textContent === text) ?? assert.fail(`no button ${text}`);

const COLORS = ["#c2410c", "#fb923c"];

afterEach(() => page.happyDOM.close());

describe("widget templates", () => {
  it("fit Telegram's limits for a widget's HTML, compressed as Telegram counts it", () => {
    for (const kind of KINDS) {
      const html = new TextEncoder().encode(templateOf(kind));
      assert.isAtMost(html.byteLength, MAX_WIDGET_HTML_BYTES, kind);
      assert.isAtMost(
        deflateSync(html, { level: 9 }).byteLength,
        MAX_WIDGET_COMPRESSED_BYTES - COMPRESSED_MARGIN,
        kind,
      );
    }
  });

  it("draw a routine, ask for it again at once, and pause it with a tap", async () => {
    const view = mount("routine", {
      c: COLORS,
      l: {
        run: "Run now",
        pause: "Pause",
        resume: "Resume",
        next: "Next run",
        never: "Not yet",
        err: "Failed",
      },
      n: "Weekly list",
      on: true,
      nx: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      lt: null,
      ls: "",
    });
    assert.include(view.text(), "Weekly list");
    assert.include(view.text(), "Next run");
    assert.include(view.text(), "Not yet");
    assert.deepStrictEqual(
      view.asked.map((each) => each.data),
      ["s"],
    );
    view.asked[0]?.answer(JSON.stringify({ on: true }));
    await settle();

    button(view.buttons(), "Pause").click();
    assert.strictEqual(view.asked[1]?.data, "pause");
    assert.isTrue(button(view.buttons(), "Run now").disabled);
    view.asked[1]?.answer(JSON.stringify({ on: false }));
    await settle();
    assert.isFalse(button(view.buttons(), "Run now").disabled);
    button(view.buttons(), "Resume").click();
    assert.strictEqual(view.asked[2]?.data, "resume");
  });

  it("show a refusal's words, and a failure's, after a tap", async () => {
    const view = mount("routine", {
      c: COLORS,
      l: { run: "Run now", pause: "Pause", no: "Not yours", err: "Failed" },
      n: "Weekly list",
      on: true,
    });
    view.asked[0]?.answer(JSON.stringify({}));
    await settle();
    button(view.buttons(), "Run now").click();
    view.asked[1]?.answer(JSON.stringify({ x: "no" }));
    await settle();
    assert.include(view.text(), "Not yours");
    button(view.buttons(), "Run now").click();
    view.asked[2]?.fail("TIMEOUT");
    await settle();
    assert.include(view.text(), "Failed");
  });

  it("list an app's records and check one with a tap, drawn as the answer says", async () => {
    const view = mount("app", {
      c: COLORS,
      l: {},
      n: "Shopping",
      s: "2 items · 0 done",
      k: [
        ["rec_milk00000000", "Milk", false],
        ["rec_eggs00000000", "Eggs", true],
      ],
      m: "",
    });
    assert.include(view.text(), "2 items · 0 done");
    view.asked[0]?.answer(JSON.stringify({}));
    await settle();
    const [milk, eggs] = view.buttons();
    assert.isFalse(milk?.classList.contains("on"));
    assert.isTrue(eggs?.classList.contains("on"));
    milk?.click();
    assert.strictEqual(view.asked[1]?.data, "c1:rec_milk00000000");
    view.asked[1]?.answer(
      JSON.stringify({
        s: "2 items · 1 done",
        k: [
          ["rec_milk00000000", "Milk", true],
          ["rec_eggs00000000", "Eggs", true],
        ],
      }),
    );
    await settle();
    assert.isTrue(view.buttons()[0]?.classList.contains("on"));
    view.buttons()[1]?.click();
    assert.strictEqual(view.asked[2]?.data, "c0:rec_eggs00000000");
  });

  it("ask once as they start, and not again within 6 seconds when shown again", () => {
    const view = mount("app", { c: COLORS, n: "Shopping", k: [] });
    assert.strictEqual(view.asked.length, 1);
    view.asked[0]?.answer("{}");
    view.fire("activated");
    // Shown again within 6 seconds of the first: nothing more.
    assert.strictEqual(view.asked.length, 1);
  });

  it("draw a chart's bars, the largest's value shown and the tapped one's after a tap", () => {
    const view = mount("chart", {
      c: COLORS,
      t: "Spending",
      u: "R$",
      b: [
        ["Mon", 12],
        ["Tue", 128],
        ["Wed", 30],
      ],
    });
    assert.include(view.text(), "Spending");
    assert.include(view.text(), "R$ 128");
    view.buttons()[2]?.click();
    assert.include(view.text(), "R$ 30");
    assert.notInclude(view.text(), "R$ 128");
    assert.deepStrictEqual(view.asked, []);
  });

  it("draw a scoreboard, the leader in the bot's color", () => {
    const view = mount("scoreboard", {
      c: COLORS,
      t: "Truco",
      r: [
        ["Us", 9],
        ["Them", 7],
      ],
    });
    assert.include(view.text(), "Truco");
    const leader = view.document.querySelector(".top");
    assert.include(leader?.textContent, "Us");
  });

  it("open a search result's address on a tap, and nothing else", () => {
    const view = mount("search", {
      c: COLORS,
      l: { open: "Open" },
      t: "Lisbon flights",
      r: [["08:40 Aérea Sul", "https://example.com/f/1", "1 stop"]],
    });
    assert.include(view.text(), "example.com · 1 stop");
    button(view.buttons(), "Open").click();
    assert.deepStrictEqual(view.opened, ["https://example.com/f/1"]);
    assert.deepStrictEqual(view.asked, []);
  });

  it("sketch a route through its points, with its ends named", () => {
    const view = mount("route", {
      c: COLORS,
      t: "Hotel to airport",
      n: "32 min",
      f: "Hotel",
      o: "Airport",
      p: [40, 560, 500, 300, 960, 40],
    });
    assert.strictEqual(
      view.document.querySelector("polyline")?.getAttribute("points")?.trim(),
      "40,560 500,300 960,40",
    );
    assert.include(view.text(), "Hotel");
    assert.include(view.text(), "Airport");
    assert.include(view.text(), "32 min");
  });

  it("show every word of the bot's as written, and run none of it as markup", async () => {
    const img = "<img src=x onerror=alert(1)>";
    const svg = '"><svg onload=alert(2)>';
    const both = `${img}${svg}`;
    const states: ReadonlyArray<readonly [TelegramWidget["_tag"], object]> = [
      [
        "chart",
        {
          c: COLORS,
          t: both,
          u: both,
          b: [
            [both, 3],
            [img, 1],
          ],
        },
      ],
      [
        "scoreboard",
        {
          c: COLORS,
          t: both,
          r: [
            [both, 9],
            [svg, 7],
          ],
        },
      ],
      [
        "search",
        { c: COLORS, l: { open: "Open" }, t: both, r: [[both, "https://example.com/", both]] },
      ],
      ["route", { c: COLORS, t: both, n: both, f: img, o: svg, p: [40, 560, 960, 40] }],
      ["routine", { c: COLORS, l: {}, n: both, on: false, lt: null, ls: "" }],
      ["app", { c: COLORS, l: {}, n: both, s: both, k: [["rec_a", both, false]], m: both }],
    ];
    for (const [kind, state] of states) {
      const view = mount(kind, state);
      await settle();
      const marked = view.document.querySelectorAll("img, [onerror], [onload]");
      assert.strictEqual(marked.length, 0, kind);
      assert.include(view.document.body.textContent, img, kind);
      assert.include(view.document.body.textContent, svg, kind);
    }
  });

  it("draw numbers only as numbers, whatever the state holds in their place", () => {
    const view = mount("route", {
      c: COLORS,
      t: "Walk",
      p: ['1"/><image href=x onerror=alert(1) x="', 2, 3, 4],
    });
    assert.strictEqual(view.document.querySelectorAll("image, [onerror]").length, 0);
    assert.strictEqual(
      view.document.querySelector("polyline")?.getAttribute("points")?.trim(),
      "0,2 3,4",
    );
  });

  it("take no second tap on an app's record while one waits", async () => {
    const view = mount("app", {
      c: COLORS,
      n: "Shopping",
      k: [
        ["rec_a", "Milk", false],
        ["rec_b", "Eggs", false],
      ],
    });
    view.asked[0]?.answer("{}");
    await settle();
    view.buttons()[0]?.click();
    view.buttons()[1]?.click();
    assert.deepStrictEqual(
      view.asked.map((each) => each.data),
      ["s", "c1:rec_a"],
    );
  });

  it("take the bot's color for the chat's scheme, and again when it changes", () => {
    const view = mount("chart", { c: COLORS, t: "Spending", b: [["Mon", 1]] });
    const root = view.document.documentElement;
    assert.strictEqual(root.style.getPropertyValue("--b"), COLORS[0]);
    view.widget.colorScheme = "dark";
    view.fire("themeChanged");
    assert.strictEqual(root.style.getPropertyValue("--b"), COLORS[1]);
  });
});
