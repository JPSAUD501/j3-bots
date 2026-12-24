// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { type FakePageHost, makeFakePageHost } from "@j3-bots/browser/testing";
import {
  type BotId,
  type BrowserAction,
  BrowserExtensionId,
  BrowserHostError,
  BrowserTabRef,
  DeviceId,
  MAX_ATTACHMENT_SIZE,
  type BrowserHostHello,
  type SharedBrowserTab,
} from "@j3-bots/contracts";
import { BROWSER_NOTES } from "@j3-bots/prompts";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { by, operatorDevice, TestServerBrowser } from "../testing/browser.ts";
import * as TestDomain from "../testing/domain.ts";
import { createBot } from "../testing/turns.ts";
import { Browser, DESKTOP_GRACE, SERVER_TAB_CAP } from "./Browser.ts";
import type { ServerBrowserUnavailable } from "./server/ServerBrowser.ts";
import { TabAccess } from "./TabAccess.ts";
import { BOT_LEASE, PERSON_HOLD } from "./TabControl.ts";

const laptop = DeviceId.make("device-laptop");

/** The tabs as the person sees them, once the list has caught up with `until`. */
const tabsWhen = (until: (tabs: ReadonlyArray<SharedBrowserTab>) => boolean) =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const found = yield* browser.all.pipe(
      Stream.map(({ tabs }) => tabs),
      Stream.filter(until),
      Stream.runHead,
    );
    return Option.getOrThrow(found);
  });

/** A desktop app's browser for `device`, attached until the returned scope closes. */
const desktop = (device: DeviceId, capabilities?: BrowserHostHello["capabilities"]) =>
  Effect.gen(function* () {
    const host = yield* makeFakePageHost({
      host: { kind: "desktop", device },
      ...(capabilities === undefined ? {} : { capabilities }),
    });
    const attached = yield* attach(host);
    yield* heard(host);
    return { host, attached };
  });

/** Waits until the server hears `host`'s events. */
const heard = (host: FakePageHost) =>
  Effect.gen(function* () {
    while (!(yield* host.calls).some((call) => call.call === "host.events")) {
      yield* Effect.yieldNow;
    }
  });

const attach = (host: FakePageHost) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* (yield* Browser)
      .attachHost(host, yield* host.hello.pipe(Effect.orDie))
      .pipe(Scope.provide(scope));
    return scope;
  });

const open = (botId: BotId, url: string) =>
  Effect.gen(function* () {
    const opened = yield* (yield* Browser).tools.open(by(botId), { url }).pipe(Effect.orDie);
    return opened.tab;
  });

it.effect(
  "opens a bot's tab in the app the person used, parks it once the app has been gone a while, and opens it again on the server when the bot uses it",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const server = yield* TestServerBrowser;
      const bot = yield* createBot("Ana");
      const { host, attached } = yield* desktop(laptop);
      const ref = yield* open(bot.id, "https://news.example.test/");
      assert.deepStrictEqual(
        (yield* host.tabs).map((tab) => tab.tab),
        [ref],
      );
      assert.isTrue(Option.isNone(yield* server.current));

      yield* Scope.close(attached, Exit.void);
      yield* TestClock.adjust(DESKTOP_GRACE);
      yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.where.kind === "parked"));

      const read = yield* browser.tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
      assert.strictEqual(read.url, "https://news.example.test/");
      assert.strictEqual(read.notice, BROWSER_NOTES.reopened);
      const running = yield* server.running;
      assert.deepStrictEqual(
        (yield* running.tabs).map((tab) => tab.tab),
        [ref],
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps a desktop's tabs where they ran when it comes back within the grace", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const { host, attached } = yield* desktop(laptop);
    const ref = yield* open(bot.id, "https://news.example.test/");
    yield* Scope.close(attached, Exit.void);
    yield* attach(host);
    yield* TestClock.adjust(DESKTOP_GRACE);
    const tabs = yield* tabsWhen((all) => all.some((tab) => tab.ref === ref));
    assert.deepStrictEqual(
      tabs.map((tab) => tab.where),
      [{ kind: "desktop", device: laptop }],
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "takes back the tabs a desktop opened again after a restart, under their refs, and closes one closed meanwhile",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const bot = yield* createBot("Ana");
      const { attached } = yield* desktop(laptop);
      const kept = yield* open(bot.id, "https://news.example.test/");
      const closed = yield* open(bot.id, "https://shop.example.test/");
      // The app quits; its tabs wait, then are parked, and one is closed from a phone.
      yield* Scope.close(attached, Exit.void);
      yield* TestClock.adjust(DESKTOP_GRACE);
      yield* tabsWhen((tabs) => tabs.every((tab) => tab.where.kind === "parked"));
      yield* browser.close(closed);

      // It starts again, with both tabs open under the refs it saved.
      const restarted = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
      for (const [tab, url] of [
        [kept, "https://news.example.test/"],
        [closed, "https://shop.example.test/"],
      ] as const) {
        yield* restarted.open({ tab, url, background: false, private: false });
      }
      const hello = yield* restarted.hello.pipe(Effect.orDie);
      yield* browser
        .attachHost(restarted, { ...hello, restored: [kept, closed] })
        .pipe(Scope.provide(yield* Scope.make()));

      const tabs = yield* tabsWhen((all) => all.some((tab) => tab.where.kind === "desktop"));
      assert.deepStrictEqual(
        tabs.map((tab) => [tab.ref, tab.where.kind, tab.url]),
        [[kept, "desktop", "https://news.example.test/"]],
      );
      assert.deepStrictEqual(
        (yield* restarted.tabs).map((tab) => tab.tab),
        [kept],
      );
      // The bot goes on with the same tab, where the desktop has it.
      const read = yield* browser.tools.snapshot(by(bot.id), { tab: kept }).pipe(Effect.orDie);
      assert.strictEqual(read.url, "https://news.example.test/");
      assert.isUndefined(read.notice);
    }).pipe(Effect.provide(TestDomain.layer)),
);

/** Once the server has asked `host` for its events `times` times, as each link does after its hello. */
const eventsAsked = (host: FakePageHost, times: number) =>
  Effect.gen(function* () {
    while ((yield* host.calls).filter((call) => call.call === "host.events").length < times) {
      yield* Effect.yieldNow;
    }
  });

it.effect(
  "takes a desktop's word again for the tabs its hello named, keeping their order and when they were last used",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const bot = yield* createBot("Ana");
      const { host, attached } = yield* desktop(laptop);
      const first = yield* open(bot.id, "https://news.example.test/");
      const second = yield* open(bot.id, "https://shop.example.test/");
      const usedAt = () =>
        sql<{
          readonly ref: string;
          readonly used_at: number;
        }>`SELECT ref, used_at FROM browser_tabs ORDER BY created_at`.pipe(Effect.orDie);
      const used = yield* usedAt();
      // Later the app links again, and what it told as its hello read the tabs comes after it:
      // each tab opened, an older page of it, then the page the hello named.
      yield* TestClock.adjust(Duration.minutes(10));
      yield* Scope.close(attached, Exit.void);
      yield* attach(host);
      yield* eventsAsked(host, 2);
      const pages = yield* host.tabs;
      for (const ref of [second, first]) {
        const page = pages.find((each) => each.tab === ref);
        assert.isDefined(page);
        yield* host.emit({ type: "tab.opened", page, opener: null, private: false });
        yield* host.emit({ type: "tab.changed", page: { ...page, title: "Loading" } });
        yield* host.emit({ type: "tab.changed", page });
      }
      const tabs = yield* tabsWhen(
        (all) =>
          all.length === 2 &&
          all.every((tab) => tab.where.kind === "desktop" && tab.title !== "Loading"),
      );
      assert.deepStrictEqual(
        tabs.map((tab) => tab.ref),
        [first, second],
      );
      assert.deepStrictEqual(yield* usedAt(), used);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "takes back a person's tab on a page of the app's that a desktop opened again after its hello, rather than closing it",
  () =>
    Effect.gen(function* () {
      const { host, attached } = yield* desktop(laptop);
      // The history, say: a person's tab with no address.
      const history = BrowserTabRef.make("tab-history");
      const page = yield* host.open({ tab: history, private: false, background: false });
      yield* host.emit({ type: "tab.opened", page, opener: null, private: false });
      yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === history));
      yield* Scope.close(attached, Exit.void);

      // The app starts again and links while that tab is still opening: its hello leaves it out,
      // and the server lets it go.
      const restarted = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
      yield* attach(restarted);
      yield* eventsAsked(restarted, 1);
      yield* tabsWhen((tabs) => !tabs.some((tab) => tab.ref === history));

      // Then it opens, told as one opened again: it is the person's still, on the desktop.
      const reopened = yield* restarted.open({ tab: history, private: false, background: true });
      yield* restarted.emit({
        type: "tab.opened",
        page: reopened,
        opener: null,
        private: false,
        restored: true,
      });
      const tabs = yield* tabsWhen((all) => all.some((tab) => tab.ref === history));
      assert.deepStrictEqual(
        tabs.map((tab) => [tab.ref, tab.where, tab.openedBy]),
        [[history, { kind: "desktop", device: laptop }, { kind: "person", device: laptop }]],
      );
      assert.notInclude(
        (yield* restarted.calls).map((call) => call.call),
        "tab.close",
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "takes back a person's tab on a page of the app's that its desktop, away past the grace, opened again",
  () =>
    Effect.gen(function* () {
      const { host, attached } = yield* desktop(laptop);
      const history = BrowserTabRef.make("tab-history");
      const page = yield* host.open({ tab: history, private: false, background: false });
      yield* host.emit({ type: "tab.opened", page, opener: null, private: false });
      yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === history));
      yield* Scope.close(attached, Exit.void);
      yield* TestClock.adjust(DESKTOP_GRACE);
      yield* tabsWhen((tabs) => tabs.length === 0);

      const restarted = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
      yield* restarted.open({ tab: history, private: false, background: true });
      const hello = yield* restarted.hello.pipe(Effect.orDie);
      const browser = yield* Browser;
      yield* browser
        .attachHost(restarted, { ...hello, restored: [history] })
        .pipe(Scope.provide(yield* Scope.make()));
      assert.deepStrictEqual(
        (yield* restarted.tabs).map((tab) => tab.tab),
        [history],
      );
      const tabs = yield* tabsWhen((all) => all.some((tab) => tab.ref === history));
      assert.deepStrictEqual(
        tabs.map((tab) => [tab.where, tab.openedBy]),
        [
          [
            { kind: "desktop", device: laptop },
            { kind: "person", device: laptop },
          ],
        ],
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("says a desktop's tabs' pictures show the bots' pointers when its app draws them", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    yield* desktop(laptop, { screencast: true, input: true, pointers: true });
    const ref = yield* open(bot.id, "https://news.example.test/");
    const tabs = yield* tabsWhen((all) => all.some((tab) => tab.ref === ref));
    assert.deepStrictEqual(
      tabs.map((tab) => tab.where),
      [{ kind: "desktop", device: laptop, pointers: true }],
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

/** What `host` was told of the bots on `tab`, in order: `tab.open`'s and `tab.automation`'s. */
const toldAutomated = (host: FakePageHost, tab: BrowserTabRef) =>
  Effect.map(host.calls, (calls) =>
    calls.flatMap((call) =>
      call.tab === tab && call.automated !== undefined ? [`${call.call} ${call.automated}`] : [],
    ),
  );

it.effect(
  "tells a desktop whose pages say when a bot drives them that a bot is on a tab, and once none is",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const bot = yield* createBot("Ana");
      const { host } = yield* desktop(laptop, { screencast: true, input: true, automation: true });
      const ref = yield* open(bot.id, "https://news.example.test/");
      assert.deepStrictEqual(yield* toldAutomated(host, ref), ["tab.open true"]);

      // The person's own tab, which no bot is on.
      const mine = BrowserTabRef.make("tab-mine");
      const page = yield* host.open({ tab: mine, private: false, background: false });
      yield* host.emit({ type: "tab.opened", page, opener: null, private: false });
      yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === mine));

      // The bot's face leaves the tab half an hour after it last used it, and so does automation.
      yield* TestClock.adjust(Duration.minutes(31));
      assert.deepStrictEqual(yield* toldAutomated(host, ref), [
        "tab.open true",
        "tab.automation false",
      ]);
      assert.notInclude(yield* toldAutomated(host, mine), "tab.automation true");

      // Back on it, the page says so before the bot reads it.
      yield* browser.tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
      const calls = (yield* host.calls).filter((call) => call.tab === ref);
      assert.deepStrictEqual(
        calls.slice(-2).map((call) => call.call),
        ["tab.automation", "tab.snapshot"],
      );
      assert.isTrue(calls.at(-2)?.automated);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells a desktop again when it did not answer, whatever it may have taken late", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop, { screencast: true, input: true, automation: true });
    const ref = yield* open(bot.id, "https://news.example.test/");
    // The host misses being told the bot left, and may yet have taken it.
    yield* host.failNext("tab.automation");
    // The first sweep past the half hour.
    yield* TestClock.adjust(Duration.sum(Duration.minutes(30), Duration.seconds(30)));
    assert.deepStrictEqual(yield* toldAutomated(host, ref), [
      "tab.open true",
      "tab.automation false",
    ]);

    // The bot comes back before the next sweep: the host is told, though the last it
    // heard for sure was true.
    yield* (yield* Browser).tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
    assert.deepStrictEqual((yield* toldAutomated(host, ref)).at(-1), "tab.automation true");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "opens a parked tab again for a bot saying from its first page that a bot drives it",
  () =>
    Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      const away = yield* desktop(laptop, { screencast: true, input: true, automation: true });
      const ref = yield* open(bot.id, "https://news.example.test/");
      // Overnight: the app closes, and the bot's face leaves the parked tab.
      yield* Scope.close(away.attached, Exit.void);
      yield* TestClock.adjust(DESKTOP_GRACE);
      yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.where.kind === "parked"));
      yield* TestClock.adjust(Duration.minutes(31));

      const { host } = yield* desktop(DeviceId.make("device-desk"), {
        screencast: true,
        input: true,
        automation: true,
      });
      yield* (yield* Browser).tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
      assert.deepStrictEqual(yield* toldAutomated(host, ref), ["tab.open true"]);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "asks a desktop to put a bot's tab for a task in a group of that name, in the bot's color",
  () =>
    Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      const { host } = yield* desktop(laptop);
      const { tools } = yield* Browser;
      const asked = (tab: BrowserTabRef) =>
        Effect.map(
          host.calls,
          (calls) => calls.find((call) => call.call === "tab.open" && call.tab === tab)?.group,
        );
      const trip = yield* tools
        .open(by(bot.id), { url: "https://flights.example.test/", group: "Trip to Lisbon" })
        .pipe(Effect.orDie);
      const group = yield* asked(trip.tab);
      assert.strictEqual(group?.name, "Trip to Lisbon");
      assert.strictEqual(group?.color, bot.profile.avatar.color);
      const plain = yield* open(bot.id, "https://news.example.test/");
      assert.isUndefined(yield* asked(plain));
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells a desktop without `automation` nothing of the bots on its tabs", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const ref = yield* open(bot.id, "https://news.example.test/");
    yield* TestClock.adjust(Duration.minutes(31));
    yield* (yield* Browser).tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
    assert.isFalse((yield* host.calls).some((call) => call.call === "tab.automation"));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "shows the person's private tabs to them only, through a reconnect, and forgets one once it closes",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const bot = yield* createBot("Ana");
      const { host, attached } = yield* desktop(laptop);
      const ref = BrowserTabRef.make("tab-private");
      const page = yield* host.open({ tab: ref, private: true, background: false });
      yield* host.emit({ type: "tab.opened", page, opener: null, private: true });
      const all = yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref));
      assert.isTrue(all.find((tab) => tab.ref === ref)?.private);
      assert.deepStrictEqual(yield* browser.tools.tabs(bot.id), []);
      const refused = yield* browser.tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.flip);
      assert.strictEqual(refused.text, BROWSER_NOTES.noTab(ref));

      // A reconnect keeps it: the host lists its private tabs apart.
      yield* Scope.close(attached, Exit.void);
      yield* attach(host);
      yield* TestClock.adjust(DESKTOP_GRACE);
      const again = yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref));
      assert.isTrue(again.find((tab) => tab.ref === ref)?.private);

      yield* host.emit({ type: "tab.closed", tab: ref, crashed: false });
      yield* tabsWhen((tabs) => !tabs.some((tab) => tab.ref === ref));
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "has a bot's action wait while the person uses the tab, then gives it the page they left instead",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const bot = yield* createBot("Ana");
      const ref = yield* open(bot.id, "https://shop.example.test/");
      const phone = yield* operatorDevice("Phone");
      assert.isTrue(yield* browser.personUsed(ref, phone));
      const press = browser.tools.act(by(bot.id), ref, { action: "press", key: "Enter" });
      const waiting = yield* press.pipe(Effect.flip, Effect.forkChild);
      const read = yield* browser.tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
      assert.strictEqual(read.notice, BROWSER_NOTES.personUsing);
      // Another device's input is not the holder's.
      assert.isFalse(yield* browser.personUsed(ref, yield* operatorDevice("Laptop")));
      yield* TestClock.adjust(PERSON_HOLD);
      const refused = yield* Fiber.join(waiting);
      assert.strictEqual(refused.text, BROWSER_NOTES.personStopped);
      assert.strictEqual(refused.page?.url, "https://shop.example.test/");
      // The next goes on from there, with no news: the refusal told it.
      assert.isUndefined((yield* press).notice);

      // Used between two of its calls, the next was meant for the page before that too.
      yield* browser.personUsed(ref, phone);
      yield* TestClock.adjust(PERSON_HOLD);
      const late = yield* press.pipe(Effect.flip);
      assert.strictEqual(late.text, BROWSER_NOTES.personStopped);
      assert.strictEqual(late.page?.url, "https://shop.example.test/");
      assert.isUndefined((yield* press).notice);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("runs nothing of a bot's once the person uses the page as its action is about to", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const { host } = yield* desktop(laptop);
    const bot = yield* createBot("Ana");
    const ref = yield* open(bot.id, "https://shop.example.test/");
    const phone = yield* operatorDevice("Phone");
    const watched = Option.getOrThrow(yield* browser.watch(ref));
    yield* watched.beforeActs(Effect.asVoid(browser.personUsed(ref, phone)));
    const refused = yield* browser.tools
      .act(by(bot.id), ref, { action: "press", key: "Enter" })
      .pipe(Effect.flip);
    assert.isTrue(refused.person);
    assert.isFalse((yield* host.calls).some((call) => call.call === "tab.act"));
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "opens a page the person asked the bots to wait on nowhere else, so their computer still has it when it comes back",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const { host, attached } = yield* desktop(laptop);
      const bot = yield* createBot("Ana");
      const ref = yield* open(bot.id, "https://shop.example.test/checkout");
      const { control } = Option.getOrThrow(yield* browser.handsOf(ref));
      yield* control.waitForMe(yield* operatorDevice("Laptop"));
      yield* Scope.close(attached, Exit.void);
      yield* TestClock.adjust(DESKTOP_GRACE);
      yield* tabsWhen((tabs) => tabs.some((tab) => tab.where.kind === "parked"));
      const read = browser.tools.snapshot(by(bot.id), { tab: ref });
      const refused = yield* read.pipe(Effect.flip);
      assert.include(refused.text, BROWSER_NOTES.notOpenWhileWaiting);

      yield* attach(host);
      yield* tabsWhen((tabs) => tabs.some((tab) => tab.where.kind === "desktop"));
      assert.deepStrictEqual(
        (yield* host.tabs).map((tab) => tab.tab),
        [ref],
      );
      assert.strictEqual((yield* read).notice, BROWSER_NOTES.personAsked);
    }).pipe(Effect.provide(TestDomain.layer)),
);

/** A shop whose tree carries boxes, with a frame. */
const boxedShop = {
  title: "Shop",
  tree: [
    '- button "Buy" [ref=e1] [box=10,20,30,40]',
    "- iframe [ref=e2] [box=0,100,300,200]:",
    '  - button "Chat" [ref=f1e1] [box=5,5,40,20]',
  ].join("\n"),
};

it.effect(
  "takes the boxes out of an older desktop's tree unless asked, and those in its frames always",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const bot = yield* createBot("Ana");
      // A desktop without `snapshotBoxes` gives boxes always, and a frame's in the frame's own viewport.
      const { host } = yield* desktop(laptop);
      yield* host.serve("https://shop.example.test/", boxedShop);
      const ref = yield* open(bot.id, "https://shop.example.test/");
      const plain = yield* browser.tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
      assert.notInclude(plain.tree, "[box=");
      const boxed = yield* browser.tools
        .snapshot(by(bot.id), { tab: ref, boxes: true })
        .pipe(Effect.orDie);
      assert.include(boxed.tree, "[box=10,20,30,40]");
      assert.include(boxed.tree, "[box=0,100,300,200]");
      assert.notInclude(boxed.tree, "[box=5,5,40,20]");
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("asks a desktop that places its boxes for them only when the bot does", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop, { screencast: true, input: true, snapshotBoxes: true });
    yield* host.serve("https://shop.example.test/", boxedShop);
    const ref = yield* open(bot.id, "https://shop.example.test/");
    const plain = yield* browser.tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
    assert.notInclude(plain.tree, "[box=");
    const boxed = yield* browser.tools
      .snapshot(by(bot.id), { tab: ref, boxes: true })
      .pipe(Effect.orDie);
    assert.include(boxed.tree, "[box=5,5,40,20]");
  }).pipe(Effect.provide(TestDomain.layer)),
);

/** What a bot reads of a shop, and presses. */
const refNamed = (tree: string | undefined, name: string) =>
  new RegExp(`"${name}".*?\\[ref=([^\\]]+)\\]`).exec(tree ?? "")?.[1] ?? "";

it.effect("answers an action with what it changed since the bot read the page, read once", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({
      host: { kind: "desktop", device: laptop },
      capabilities: { screencast: true, input: true, snapshotBoxes: true, readers: true },
    });
    const url = "https://shop.example.test/";
    const button = '- button "Buy" [ref=e1]';
    yield* fake.serve(url, { title: "Shop", tree: button });
    yield* attach({
      ...fake,
      act: (input) =>
        Effect.ensuring(
          fake.act(input),
          fake.serve(url, { title: "Shop", tree: `${button}\n- status [ref=e2]: 1 in the basket` }),
        ),
    });
    yield* heard(fake);
    const ref = yield* open(bot.id, url);
    const unread = yield* tools
      .act(by(bot.id), ref, { action: "press", key: "Tab" })
      .pipe(Effect.orDie);
    assert.include(unread.tree ?? "", "Buy");
    yield* fake.serve(url, { title: "Shop", tree: button });
    const { tree } = yield* tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
    const click = { action: "click", locator: `aria-ref=${refNamed(tree, "Buy")}` } as const;
    const bought = yield* tools.act(by(bot.id), ref, click).pipe(Effect.orDie);
    assert.match(bought.change ?? "", /^\+ .*1 in the basket$/m);
    assert.isUndefined(bought.tree);
    const again = yield* tools.act(by(bot.id), ref, click).pipe(Effect.orDie);
    assert.strictEqual(again.change, BROWSER_NOTES.unchanged);

    // Another session of the bot, as a routine's run, has read none of it.
    const routine = yield* tools.act(by(bot.id, "routine"), ref, click).pipe(Effect.orDie);
    assert.isUndefined(routine.change);
    assert.include(routine.tree ?? "", "1 in the basket");

    // A batch reads the page once, at its end, however many of its steps act.
    const reads = Effect.map(
      fake.calls,
      (calls) => calls.filter(({ call }) => call === "tab.changes").length,
    );
    const before = yield* reads;
    const step = { _tag: "act", snapshot: false, action: click } as const;
    const done = yield* tools.batch(by(bot.id), ref, [step, step, step]).pipe(Effect.orDie);
    assert.strictEqual(done.result.page.change, BROWSER_NOTES.unchanged);
    assert.strictEqual((yield* reads) - before, 1);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("stands by an action whose page could not be read after it, and says why", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({
      host: { kind: "desktop", device: laptop },
      capabilities: { screencast: true, input: true, readers: true },
    });
    const failure = new BrowserHostError({ reason: "timeout" });
    yield* attach({ ...fake, changes: () => Effect.fail(failure) });
    yield* heard(fake);
    const ref = yield* open(bot.id, "https://shop.example.test/");
    const done = yield* tools
      .act(by(bot.id), ref, { action: "press", key: "Enter" })
      .pipe(Effect.orDie);
    assert.strictEqual(done.unread, failure.message);
    assert.strictEqual(done.url, "https://shop.example.test/");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("says when the page an action left waits on a dialog, or on its server", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({
      host: { kind: "desktop", device: laptop },
      capabilities: { screencast: true, input: true, readers: true },
    });
    const dialog = { kind: "alert", message: "Saved", defaultValue: "" } as const;
    const left = yield* Ref.make<{ dialog: typeof dialog } | { waiting: true }>({ dialog });
    yield* attach({
      ...fake,
      changes: (input) =>
        Effect.gen(function* () {
          const { change: _, tree, ...page } = yield* fake.changes(input);
          const now = yield* Ref.get(left);
          return "waiting" in now ? { ...page, tree: tree ?? "", ...now } : { ...page, ...now };
        }),
    });
    yield* heard(fake);
    const ref = yield* open(bot.id, "https://shop.example.test/");
    const press = tools.act(by(bot.id), ref, { action: "press", key: "Enter" }).pipe(Effect.orDie);
    assert.strictEqual((yield* press).unread, BROWSER_NOTES.dialogWaits);
    yield* Ref.set(left, { waiting: true });
    const waits = yield* press;
    assert.strictEqual(waits.waiting, BROWSER_NOTES.stillWaiting);
    assert.isUndefined(waits.unread);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("sends a bot to a snapshot on a desktop too old to say what changed or read a part", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const url = "https://shop.example.test/";
    yield* host.serve(url, { title: "Shop", tree: '- button "Buy" [ref=e1]' });
    const ref = yield* open(bot.id, url);
    const act = { action: "press", key: "Enter" } as const;
    const done = yield* tools.act(by(bot.id), ref, act).pipe(Effect.orDie);
    assert.strictEqual(done.unread, BROWSER_NOTES.cannotCompare);
    const refused = yield* tools.snapshot(by(bot.id), { tab: ref, find: "Buy" }).pipe(Effect.flip);
    assert.include(refused.text, BROWSER_NOTES.wholeOnly);
    const batch = yield* tools
      .batch(by(bot.id), ref, [{ _tag: "act", snapshot: false, action: act }])
      .pipe(Effect.orDie);
    assert.include(batch.result.page.tree ?? "", "Buy");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps the server's browser to its cap by parking the tab used least recently", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const refs: Array<BrowserTabRef> = [];
    for (let n = 0; n <= SERVER_TAB_CAP; n++) {
      refs.push(yield* open(bot.id, `https://page${n}.example.test/`));
      // The bot's lease on the tab it opened lapses: it is idle.
      yield* TestClock.adjust(BOT_LEASE);
    }
    const running = yield* (yield* TestServerBrowser).running;
    assert.strictEqual((yield* running.tabs).length, SERVER_TAB_CAP);
    const tabs = yield* tabsWhen((all) => all.length === refs.length);
    assert.strictEqual(tabs.find((tab) => tab.ref === refs[0])?.where.kind, "parked");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells a bot that no browser can run its tab when the server's cannot start", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const bot = yield* createBot("Ana");
    yield* (yield* TestServerBrowser).refuse("sandbox");
    const refused = yield* browser.tools
      .open(by(bot.id), { url: "https://news.example.test/" })
      .pipe(Effect.flip);
    assert.strictEqual(refused.text, BROWSER_NOTES.unavailable("sandbox"));
    assert.deepStrictEqual(
      yield* browser.serverProblem.pipe(Stream.runHead, Effect.map(Option.flatten)),
      Option.some("sandbox"),
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("ends a person's wait for me once the device that holds it is revoked", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const bot = yield* createBot("Ana");
    const ref = yield* open(bot.id, "https://shop.example.test/");
    const phone = yield* operatorDevice("Phone");
    const control = Option.getOrThrow(yield* browser.handsOf(ref)).control;
    assert.isTrue(yield* control.waitForMe(phone));
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.heldBy !== null));

    yield* (yield* DeviceAuth).revoke(phone);
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.heldBy === null));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("follows the extensions from the store a desktop runs, until it is revoked", () =>
  Effect.gen(function* () {
    const server = yield* TestServerBrowser;
    const computer = yield* operatorDevice("Laptop");
    const { host } = yield* desktop(computer, { storeExtensions: true });
    const followedBy = (until: (extensions: number | undefined) => boolean) =>
      Effect.gen(function* () {
        while (!until((yield* server.followed).get(computer)?.length)) yield* Effect.yieldNow;
      });
    const extension = {
      id: BrowserExtensionId.make("abcdefghijklmnopabcdefghijklmnop"),
      version: "1.0",
      permissions: ["storage"],
      hosts: ["https://example.test/*"],
      runs: true,
      sites: { access: { _tag: "all" }, blocked: [] },
    } as const;
    yield* host.runFromStore([extension]);
    yield* followedBy((count) => count === 1);
    assert.deepStrictEqual((yield* server.followed).get(computer), [extension]);

    yield* (yield* DeviceAuth).revoke(computer);
    yield* followedBy((count) => count === undefined);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("stops following a desktop that comes back unable to run extensions", () =>
  Effect.gen(function* () {
    const server = yield* TestServerBrowser;
    const computer = yield* operatorDevice("Laptop");
    const first = yield* desktop(computer, { storeExtensions: true });
    yield* first.host.runFromStore([
      {
        id: BrowserExtensionId.make("abcdefghijklmnopabcdefghijklmnop"),
        version: "1.0",
        permissions: [],
        hosts: [],
        runs: true,
        sites: { access: { _tag: "all" }, blocked: [] },
      },
    ]);
    while (!(yield* server.followed).has(computer)) yield* Effect.yieldNow;
    yield* Scope.close(first.attached, Exit.void);
    // Started again with Chromium's sandbox off, where no extension runs.
    yield* desktop(computer, {});
    assert.isFalse((yield* server.followed).has(computer));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps a private pop-up from the bot whose tab opened it", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const opener = yield* open(bot.id, "https://shop.example.test/");
    const popup = BrowserTabRef.make("tab-private-popup");
    const page = yield* host.open({ tab: popup, private: true, background: false });
    yield* host.emit({ type: "tab.opened", page, opener, private: true });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === popup));
    // A call without a tab still works on the bot's own tab, never the private one.
    const read = yield* browser.tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
    assert.strictEqual(read.tab, opener);
    const shared = yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === popup));
    assert.deepStrictEqual(shared.find((tab) => tab.ref === popup)?.onIt, []);

    // What the private tab opens in turn is private, though its host says not.
    const next = BrowserTabRef.make("tab-from-private");
    const nextPage = yield* host.open({ tab: next, private: false, background: false });
    yield* host.emit({ type: "tab.opened", page: nextPage, opener: popup, private: false });
    const listed = yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === next));
    assert.isTrue(listed.find((tab) => tab.ref === next)?.private);
    const refused = yield* browser.tools.snapshot(by(bot.id), { tab: next }).pipe(Effect.flip);
    assert.strictEqual(refused.text, BROWSER_NOTES.noTab(next));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps a new tab of the person's from the bots until it has a page", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const ref = BrowserTabRef.make("tab-new");
    const page = yield* host.open({ tab: ref, private: false, background: false });
    yield* host.emit({ type: "tab.opened", page, opener: null, private: false });
    yield* host.emit({ type: "tab.focused", tab: ref });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref));
    assert.deepStrictEqual(yield* browser.tools.tabs(bot.id), []);
    const unnamed = yield* browser.tools.snapshot(by(bot.id), {}).pipe(Effect.flip);
    assert.strictEqual(unnamed.text, BROWSER_NOTES.noCurrent);
    const named = yield* browser.tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.flip);
    assert.strictEqual(named.text, BROWSER_NOTES.noTab(ref));

    // Gone with its app, it leaves nothing to park: nothing would ever open it again.
    const blank = BrowserTabRef.make("tab-blank");
    const blankPage = yield* host.open({ tab: blank, private: false, background: false });
    yield* host.emit({ type: "tab.opened", page: blankPage, opener: null, private: false });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === blank));
    yield* host.emit({ type: "tab.closed", tab: blank, crashed: true });
    yield* tabsWhen((tabs) => !tabs.some((tab) => tab.ref === blank));

    // The person types an address: the tab is a page like any other, in front of them.
    const url = "https://news.example.test/";
    yield* host.emit({ type: "tab.changed", page: { ...page, url } });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.url === url));
    assert.deepStrictEqual(
      (yield* browser.tools.tabs(bot.id)).map((tab) => [tab.tab, tab.looking]),
      [[ref, true]],
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("acts on nothing a desktop's replaced connection still says", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const { host: stale } = yield* desktop(laptop);
    const ref = yield* open(bot.id, "https://shop.example.test/");
    // The same app connects again before the old connection has ended.
    const fresh = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    yield* fresh.open({ tab: ref, private: false, background: false });
    yield* attach(fresh);

    yield* stale.emit({ type: "tab.closed", tab: ref, crashed: false });
    for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
    const tabs = yield* tabsWhen((all) => all.some((tab) => tab.ref === ref));
    assert.deepStrictEqual(
      tabs.map((tab) => tab.where),
      [{ kind: "desktop", device: laptop }],
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells the bot a download that was cancelled left no file, and takes nothing", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const ana = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const ref = yield* open(ana.id, "https://files.example.test/");
    const started = yield* host.startDownload(ref, "report.pdf", new Uint8Array(10));
    yield* started.end("cancelled");

    const cancelled = BROWSER_NOTES.downloadCancelled("report.pdf");
    let read = yield* browser.tools.snapshot(by(ana.id), { tab: ref }).pipe(Effect.orDie);
    while (!(read.notice ?? "").includes(cancelled)) {
      yield* Effect.yieldNow;
      read = yield* browser.tools.snapshot(by(ana.id), { tab: ref }).pipe(Effect.orDie);
    }
    assert.isFalse((yield* host.calls).some((call) => call.call === "download.take"));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "has a bot wait for each file its actions make a tab download, and no longer than asked",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const ana = yield* createBot("Ana");
      const { host } = yield* desktop(laptop);
      const ref = yield* open(ana.id, "https://files.example.test/");
      const wait = { _tag: "wait", snapshot: false, input: { download: true } } as const;
      const running = yield* browser.tools
        .batch(by(ana.id), ref, [wait, wait])
        .pipe(Effect.orDie, Effect.forkChild);
      const one = yield* host.startDownload(ref, "one.pdf", new Uint8Array(10));
      yield* one.end("cancelled");
      const two = yield* host.startDownload(ref, "two.pdf", new Uint8Array(10));
      yield* two.end("failed");
      const { notice = "" } = (yield* Fiber.join(running)).result;
      assert.include(notice, BROWSER_NOTES.downloadCancelled("one.pdf"));
      assert.include(notice, BROWSER_NOTES.downloadFailed("two.pdf"));

      const late = yield* browser.tools
        .waitFor(by(ana.id), { tab: ref, download: true, timeoutMs: 1_000 })
        .pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(1_000);
      assert.include((yield* Fiber.join(late)).text, BROWSER_NOTES.noDownload);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("never asks an app from before for what it would leave out of an action", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const ref = yield* open(bot.id, "https://shop.example.test/");
    const refused = (action: BrowserAction) =>
      browser.tools.act(by(bot.id), ref, action).pipe(
        Effect.flip,
        Effect.map(({ text }) => text),
      );
    const held = yield* refused({ action: "click", locator: "a", modifiers: ["Control"] });
    assert.strictEqual(held, BROWSER_NOTES.oldApp);
    const files = yield* refused({ action: "upload", paths: ["cv.pdf"] });
    assert.strictEqual(files, BROWSER_NOTES.noFileRequests);
    assert.isFalse((yield* host.calls).some((call) => call.call === "tab.act"));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("gives a download to the bot whose action started it, not to one acting as it ends", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const ana = yield* createBot("Ana");
    const bea = yield* createBot("Bea");
    const { host } = yield* desktop(laptop);
    const ref = yield* open(ana.id, "https://files.example.test/");
    // Too large to keep, so its bot is told without a workspace to keep it in.
    const started = yield* host.startDownload(
      ref,
      "report.pdf",
      new Uint8Array(MAX_ATTACHMENT_SIZE + 1),
    );
    yield* TestClock.adjust(BOT_LEASE);
    yield* browser.tools.act(by(bea.id), ref, { action: "press", key: "Enter" }).pipe(Effect.orDie);
    yield* started.finish;
    while (!(yield* host.calls).some((call) => call.call === "download.take")) {
      yield* Effect.yieldNow;
    }

    const tooLarge = BROWSER_NOTES.downloadTooLarge("report.pdf");
    const anaRead = yield* browser.tools.snapshot(by(ana.id), { tab: ref }).pipe(Effect.orDie);
    assert.include(anaRead.notice ?? "", tooLarge);
    const beaRead = yield* browser.tools.snapshot(by(bea.id), { tab: ref }).pipe(Effect.orDie);
    assert.notInclude(beaRead.notice ?? "", tooLarge);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("refuses a new tab once every tab of the server's browser is in use", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const bot = yield* createBot("Ana");
    const phone = yield* operatorDevice("Phone");
    for (let n = 0; n < SERVER_TAB_CAP; n++) {
      const ref = yield* open(bot.id, `https://page${n}.example.test/`);
      const control = Option.getOrThrow(yield* browser.handsOf(ref)).control;
      assert.isTrue(yield* control.waitForMe(phone));
    }
    const refused = yield* browser.tools
      .open(by(bot.id), { url: "https://one-more.example.test/" })
      .pipe(Effect.flip);
    assert.strictEqual(refused.text, BROWSER_NOTES.serverFull);
    const running = yield* (yield* TestServerBrowser).running;
    assert.strictEqual((yield* running.tabs).length, SERVER_TAB_CAP);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("opens a parked tab once when two calls find it parked together", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const ana = yield* createBot("Ana");
    const bea = yield* createBot("Bea");
    const { attached } = yield* desktop(laptop);
    const ref = yield* open(ana.id, "https://news.example.test/");
    yield* Scope.close(attached, Exit.void);
    yield* TestClock.adjust(DESKTOP_GRACE);
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.where.kind === "parked"));

    // Another desktop, whose browser takes its time to open a tab.
    const fake = yield* makeFakePageHost({
      host: { kind: "desktop", device: DeviceId.make("device-desk") },
    });
    const gate = yield* Deferred.make<void>();
    yield* attach({
      ...fake,
      open: (input) => Effect.andThen(Deferred.await(gate), fake.open(input)),
    });
    const reads = yield* Effect.forEach(
      [ana, bea],
      (bot) => browser.tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie),
      { concurrency: "unbounded" },
    ).pipe(Effect.forkChild);
    for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
    yield* Deferred.succeed(gate, undefined);
    yield* Fiber.join(reads);
    const opens = (yield* fake.calls).filter(
      (call) => call.call === "tab.open" && call.tab === ref,
    );
    assert.strictEqual(opens.length, 1);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("refuses a fill whose tab lost its browser while the fill waited its turn", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const bot = yield* createBot("Ana");
    // A desktop whose browser holds a bot's action until the test lets it go.
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const reached = yield* Deferred.make<void>();
    const gate = yield* Deferred.make<void>();
    const attached = yield* attach({
      ...fake,
      act: (input) =>
        Deferred.succeed(reached, undefined).pipe(
          Effect.andThen(Deferred.await(gate)),
          Effect.andThen(fake.act(input)),
        ),
    });
    while (!(yield* fake.calls).some((call) => call.call === "host.events")) yield* Effect.yieldNow;
    const ref = yield* open(bot.id, "https://login.example.test/");
    const acting = yield* browser.tools
      .act(by(bot.id), ref, { action: "press", key: "Enter" })
      .pipe(Effect.forkChild);
    yield* Deferred.await(reached);

    const hold = yield* (yield* TabAccess)
      .holdForFill(ref)
      .pipe(Effect.scoped, Effect.flip, Effect.forkChild);
    // The fill finds the tab on its browser and waits for the bot's action.
    for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
    // The desktop goes: its tab has no browser, well within the fill's wait.
    yield* Scope.close(attached, Exit.void);
    yield* Deferred.succeed(gate, undefined);
    yield* Fiber.join(acting).pipe(Effect.ignore);

    assert.strictEqual((yield* Fiber.join(hold)).reason, "unavailable");
    const hands = Option.getOrThrow(yield* browser.handsOf(ref));
    assert.notStrictEqual((yield* hands.control.state).holder?.kind, "fill");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("says why no tab opened for the person: no browser, an app-only server, a full one", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const server = yield* TestServerBrowser;
    const phone = yield* operatorDevice("Phone");
    const reasonOf = (problem: ServerBrowserUnavailable["reason"] | null) =>
      Effect.gen(function* () {
        yield* server.refuse(problem);
        const ref = BrowserTabRef.make(`tab-${problem ?? "full"}`);
        const refused = yield* browser
          .openForPerson({ device: phone, ref, url: "https://news.example.test/" })
          .pipe(Effect.flip);
        // Nothing is left behind of a tab that did not open.
        assert.isTrue(Option.isNone(yield* browser.handsOf(ref)));
        return refused.reason;
      });
    assert.strictEqual(yield* reasonOf("sandbox"), "browser-unavailable");
    assert.strictEqual(yield* reasonOf("failed"), "browser-unavailable");
    assert.strictEqual(yield* reasonOf("off"), "browser-app-only");
    assert.strictEqual(yield* reasonOf("platform"), "browser-app-only");

    const bot = yield* createBot("Ana");
    yield* server.refuse(null);
    for (let n = 0; n < SERVER_TAB_CAP; n++) {
      const ref = yield* open(bot.id, `https://page${n}.example.test/`);
      assert.isTrue(yield* Option.getOrThrow(yield* browser.handsOf(ref)).control.waitForMe(phone));
    }
    assert.strictEqual(yield* reasonOf(null), "browser-full");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("goes on starting the browser for a person's tab when their request is cut off", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const server = yield* TestServerBrowser;
    const phone = yield* operatorDevice("Phone");
    const downloaded = yield* Deferred.make<void>();
    yield* server.startsTake(Deferred.await(downloaded));
    const ref = BrowserTabRef.make("tab-first-run");
    const input = { device: phone, ref, url: "https://news.example.test/" };

    // The phone's socket drops while the browser downloads, which ends its request.
    const first = yield* browser.openForPerson(input).pipe(Effect.forkChild);
    while ((yield* server.starts) === 0) yield* Effect.yieldNow;
    yield* Fiber.interrupt(first);
    // On its next socket the phone asks again, and waits for the same start.
    const again = yield* browser.openForPerson(input).pipe(Effect.forkChild);
    yield* Deferred.succeed(downloaded, undefined);
    yield* Fiber.join(again);

    assert.strictEqual(yield* server.starts, 1);
    const listed = yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref));
    assert.deepStrictEqual(
      listed.map((tab) => tab.ref),
      [ref],
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("counts a person's tab idle from when it opened, not from a long start before", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const server = yield* TestServerBrowser;
    const phone = yield* operatorDevice("Phone");
    const downloaded = yield* Deferred.make<void>();
    yield* server.startsTake(Deferred.await(downloaded));
    const ref = BrowserTabRef.make("tab-after-download");

    const opening = yield* browser
      .openForPerson({ device: phone, ref, url: "https://news.example.test/" })
      .pipe(Effect.forkChild);
    yield* TestClock.adjust(Duration.minutes(6));
    yield* Deferred.succeed(downloaded, undefined);
    yield* Fiber.join(opening);
    // The next sweep finds a tab the person has only just been given.
    yield* TestClock.adjust(Duration.minutes(1));

    const open = yield* (yield* server.running).tabs;
    assert.isTrue(open.some((page) => page.tab === ref));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("says why the browser that took the person's tab did not open its page", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const failure = yield* Ref.make(new BrowserHostError({ reason: "timeout" }));
    // As a real host does, it takes the tab before its page fails.
    yield* attach({
      ...fake,
      open: (input) =>
        fake.open(input).pipe(Effect.andThen(Effect.flatMap(Ref.get(failure), Effect.fail))),
    });
    const reasonOf = (error: BrowserHostError) =>
      Effect.gen(function* () {
        yield* Ref.set(failure, error);
        const ref = BrowserTabRef.make(`tab-${error.reason}`);
        const refused = yield* browser
          .openForPerson({ device: laptop, ref, url: "https://slow.example.test/" })
          .pipe(Effect.flip);
        assert.isTrue(Option.isNone(yield* browser.handsOf(ref)));
        // Nor on the host: it was closed there.
        assert.deepStrictEqual(yield* fake.tabs, []);
        return refused.reason;
      });
    assert.strictEqual(
      yield* reasonOf(new BrowserHostError({ reason: "timeout" })),
      "browser-page-timeout",
    );
    assert.strictEqual(
      yield* reasonOf(new BrowserHostError({ reason: "refused", detail: "Not that address." })),
      "browser-address-refused",
    );
    assert.strictEqual(
      yield* reasonOf(new BrowserHostError({ reason: "page", detail: "Target crashed." })),
      "browser-page-failed",
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "lists a desktop's tab as away, with no host for its viewers, as soon as its app goes, and live again once it is back",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const bot = yield* createBot("Ana");
      const { host, attached } = yield* desktop(laptop);
      const ref = yield* open(bot.id, "https://news.example.test/");
      const watched = Option.getOrThrow(yield* browser.watch(ref));
      const hosts = yield* Queue.unbounded<Option.Option<unknown>>();
      yield* watched.host.pipe(
        Stream.runForEach((each) => Queue.offer(hosts, each)),
        Effect.forkScoped,
      );
      assert.isTrue(Option.isSome(yield* Queue.take(hosts)));

      yield* Scope.close(attached, Exit.void);
      // At once: no time passes.
      assert.isTrue(Option.isNone(yield* Queue.take(hosts)));
      yield* tabsWhen((tabs) =>
        tabs.some(
          (tab) => tab.ref === ref && tab.where.kind === "desktop" && tab.where.away === true,
        ),
      );

      yield* attach(host);
      assert.isTrue(Option.isSome(yield* Queue.take(hosts)));
      const back = yield* tabsWhen((tabs) =>
        tabs.some((tab) => tab.ref === ref && tab.where.kind === "desktop" && !tab.where.away),
      );
      assert.deepStrictEqual(back.find((tab) => tab.ref === ref)?.where, {
        kind: "desktop",
        device: laptop,
      });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "opens a bot's tab on the server while no window of the person's app is on screen to draw it, not on a desktop they left",
  () =>
    Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      // A desktop at home, left on, that the person is not at.
      const home = yield* desktop(DeviceId.make("device-desk"), { screencast: true, input: true });
      yield* TestClock.adjust(Duration.minutes(1));
      const host = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
      const hello = yield* host.hello.pipe(Effect.orDie);
      yield* (yield* Browser)
        .attachHost(host, { ...hello, paints: false })
        .pipe(Scope.provide(yield* Scope.make()));
      const ref = yield* open(bot.id, "https://news.example.test/");
      assert.deepStrictEqual(yield* host.tabs, []);
      assert.deepStrictEqual(yield* home.host.tabs, []);
      const running = yield* (yield* TestServerBrowser).running;
      assert.deepStrictEqual(
        (yield* running.tabs).map((tab) => tab.tab),
        [ref],
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("lists a tab with the icon its browser drew, and without one once it has none", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop, { screencast: true, input: true, icons: true });
    const ref = yield* open(bot.id, "https://news.example.test/");
    const [page] = yield* host.tabs;
    assert.isDefined(page);
    const icon = "data:image/png;base64,iVBORw0KGgo=";
    yield* host.emit({ type: "tab.changed", page, icon });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.icon === icon));
    yield* host.emit({ type: "tab.changed", page, icon: null });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.icon === undefined));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("lists a tab in the group its desktop's strip has it in, until it leaves the group", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop, { screencast: true, input: true, groups: true });
    const ref = yield* open(bot.id, "https://news.example.test/");
    const [page] = yield* host.tabs;
    assert.isDefined(page);
    const group = { id: "g1", title: "Lisbon trip", color: "sky" } as const;
    yield* host.emit({ type: "tab.changed", page, group });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.group?.id === "g1"));
    // A change of its page alone says nothing of its group: it stays in it.
    yield* host.emit({ type: "tab.changed", page: { ...page, title: "News" } });
    const listed = yield* tabsWhen((tabs) =>
      tabs.some((tab) => tab.ref === ref && tab.title === "News"),
    );
    assert.deepStrictEqual(listed.find((tab) => tab.ref === ref)?.group, group);
    yield* host.emit({ type: "tab.changed", page, group: null });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.group === undefined));
  }).pipe(Effect.provide(TestDomain.layer)),
);

/** Fake `host`, whose page opens `ref` at `url` when a bot presses a key in `opener`. */
const openingOnKey = (
  host: FakePageHost,
  opener: () => BrowserTabRef,
  popup: { readonly ref: BrowserTabRef; readonly url: string },
): FakePageHost => ({
  ...host,
  act: (input) =>
    host.act(input).pipe(
      Effect.tap(() =>
        host
          .open({ tab: popup.ref, url: popup.url, private: false, background: true })
          .pipe(
            Effect.flatMap((page) =>
              host.emit({ type: "tab.opened", page, opener: opener(), private: false }),
            ),
          ),
      ),
      Effect.map((done) => ({ ...done, opened: true as const })),
    ),
});

it.effect("tells the bot of the tab its action made the page open, in the action's answer", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const popup = { ref: BrowserTabRef.make("tab-pay"), url: "https://pay.example.test/" };
    let shop = popup.ref;
    yield* attach(openingOnKey(fake, () => shop, popup));
    yield* heard(fake);
    shop = yield* open(bot.id, "https://shop.example.test/");

    const done = yield* tools
      .act(by(bot.id), undefined, { action: "press", key: "Enter" })
      .pipe(Effect.orDie);
    assert.deepStrictEqual(done.opened, { tab: popup.ref, url: popup.url, title: "" });
    // The page it gets is the new tab's: its work goes on there.
    assert.strictEqual(done.tab, popup.ref);
    // Told once: the read that follows, on the new tab, has nothing to add.
    const read = yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
    assert.strictEqual(read.tab, popup.ref);
    assert.isUndefined(read.notice);
  }).pipe(Effect.provide(TestDomain.layer)),
);

/** `opener`'s page on `host` opens the tab `ref`, some time after the action that led to it. */
const opensLater = (host: FakePageHost, opener: BrowserTabRef, ref: BrowserTabRef) =>
  Effect.gen(function* () {
    const page = yield* host.open({
      tab: ref,
      url: "https://pay.example.test/",
      private: false,
      background: true,
    });
    yield* host.emit({ type: "tab.opened", page, opener, private: false });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref));
  });

it.effect("tells the bot with its next result of a tab its page opened after the action", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const shop = yield* open(bot.id, "https://shop.example.test/");
    const pay = BrowserTabRef.make("tab-pay");
    const done = yield* tools
      .act(by(bot.id), undefined, { action: "press", key: "Enter" })
      .pipe(Effect.orDie);
    assert.isUndefined(done.opened);
    yield* opensLater(host, shop, pay);
    // It named the tab it was on, so it hears where the work went.
    const back = yield* tools.snapshot(by(bot.id), { tab: shop }).pipe(Effect.orDie);
    assert.strictEqual(back.notice, BROWSER_NOTES.pageOpenedTab(pay));
    assert.isUndefined((yield* tools.snapshot(by(bot.id), { tab: pay }).pipe(Effect.orDie)).notice);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells the bot of the tab its page opened later in the refusal of its next call", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const url = "https://shop.example.test/";
    yield* host.serve(url, { title: "Shop", tree: '- button "Pay" [ref=e5]' });
    const shop = yield* open(bot.id, url);
    const { tree } = yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
    const ref = /\[ref=([^\]]+)\]/.exec(tree)?.[1] ?? "";
    yield* opensLater(host, shop, BrowserTabRef.make("tab-pay"));
    // It does not know it is on another page, where a ref of the shop's names nothing.
    const refused = yield* tools
      .act(by(bot.id), undefined, { action: "click", locator: `aria-ref=${ref}` })
      .pipe(Effect.flip);
    assert.include(refused.text, BROWSER_NOTES.pageOpenedThis);
    assert.isUndefined((yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie)).notice);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells the bot of a tab opened later though a call was cut off in between", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const waiting = yield* Deferred.make<void>();
    yield* attach({
      ...fake,
      waitFor: () => Effect.andThen(Deferred.succeed(waiting, undefined), Effect.never),
    });
    yield* heard(fake);
    const shop = yield* open(bot.id, "https://shop.example.test/");
    yield* opensLater(fake, shop, BrowserTabRef.make("tab-pay"));
    const cut = yield* tools.waitFor(by(bot.id), { text: "Thanks" }).pipe(Effect.forkChild);
    yield* Deferred.await(waiting);
    yield* Fiber.interrupt(cut);
    const read = yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
    assert.strictEqual(read.notice, BROWSER_NOTES.pageOpenedThis);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("stops a batch at the tab a dialog's answer opened, and at one that came late", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const { tools } = browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const pay = BrowserTabRef.make("tab-pay");
    let shop = pay;
    const opens = Effect.suspend(() => opensLater(fake, shop, pay)).pipe(
      Effect.provideService(Browser, browser),
    );
    yield* attach({
      ...fake,
      // The page goes on as the dialog closes, and opens its tab.
      dialog: () => Effect.as(opens, { opened: true as const }),
      // It opens its tab while the bot waits, with no word of its host.
      waitFor: () => opens,
    });
    yield* heard(fake);
    for (const step of [
      { _tag: "dialog", snapshot: false, input: { accept: true } },
      { _tag: "wait", snapshot: false, input: { text: "Added" } },
    ] as const) {
      shop = yield* open(bot.id, "https://shop.example.test/");
      const done = yield* tools
        .batch(by(bot.id), shop, [
          step,
          { _tag: "act", snapshot: false, action: { action: "press", key: "Enter" } },
        ])
        .pipe(Effect.orDie);
      assert.deepStrictEqual(done.ran, { done: 1, stopped: "new-tab" });
      assert.strictEqual(done.result.page.tab, pay);
      // The batch told of it, and once.
      assert.isUndefined(done.result.notice);
      const next = yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
      assert.strictEqual(next.tab, pay);
      assert.isUndefined(next.notice);
      yield* tools.close(by(bot.id), {}).pipe(Effect.orDie);
    }
    assert.isFalse((yield* fake.calls).some((call) => call.call === "tab.act"));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "goes on in the tab that came of a window while the page that asked for it was read",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const { tools } = browser;
      const bot = yield* createBot("Ana");
      const fake = yield* makeFakePageHost({
        host: { kind: "desktop", device: laptop },
        capabilities: { screencast: true, input: true, readers: true },
      });
      const url = "https://shop.example.test/";
      const button = '- button "Pay" [ref=e1]';
      const pay = BrowserTabRef.make("tab-pay");
      let shop = pay;
      let orders = 0;
      let closesAsRead = false;
      yield* attach({
        ...fake,
        // Each press makes an order, and asks for a window.
        act: (input) =>
          Effect.gen(function* () {
            const done = yield* fake.act(input);
            orders++;
            const tree = `${button}\n- status [ref=e2]: Order ${orders} waits for payment`;
            yield* fake.serve(url, { title: "Shop", tree });
            return { ...done, opened: true as const };
          }),
        changes: (input) =>
          Effect.gen(function* () {
            if (input.tab === pay && closesAsRead) {
              yield* tools.close(by(bot.id), { tab: pay }).pipe(Effect.orDie);
              return yield* new BrowserHostError({ reason: "closed" });
            }
            if (input.tab === shop && !(yield* fake.tabs).some((page) => page.tab === pay))
              yield* opensLater(fake, shop, pay).pipe(Effect.provideService(Browser, browser));
            return yield* fake.changes(input);
          }),
      });
      yield* heard(fake);
      const press = { action: "press", key: "Enter" } as const;
      /** `call`, past the wait for the tab of the window its action asked for. */
      const pastTheWait = <A, E>(call: Effect.Effect<A, E>) =>
        Effect.gen(function* () {
          const running = yield* Effect.forkChild(call);
          yield* TestClock.adjust(Duration.seconds(3));
          return yield* Fiber.join(running);
        });

      yield* fake.serve(url, { title: "Shop", tree: button });
      shop = yield* open(bot.id, url);
      const acted = yield* pastTheWait(tools.act(by(bot.id), shop, press));
      // Told of the tab, and not also that none has come.
      assert.isUndefined(acted.opening);
      assert.strictEqual(acted.notice, BROWSER_NOTES.pageOpenedCurrent(pay));
      yield* tools.close(by(bot.id), { tab: pay });

      const step = { _tag: "act", snapshot: false, action: press } as const;
      const batch = yield* pastTheWait(tools.batch(by(bot.id), shop, [step, step]));
      assert.deepStrictEqual(batch.ran, { done: 1, stopped: "new-tab" });
      assert.strictEqual(batch.result.page.tab, pay);
      assert.isUndefined(batch.result.notice);
      // The page before it was read too: the bot is told what the step did there.
      const [before] = batch.result.snapshots ?? [];
      assert.strictEqual(before?.after, 1);
      assert.strictEqual(before?.tab, shop);
      assert.include(before?.change ?? "", "Order 2 waits for payment");
      yield* tools.close(by(bot.id), { tab: pay });

      closesAsRead = true;
      const asked = { ...step, snapshot: true };
      const back = yield* pastTheWait(tools.batch(by(bot.id), shop, [asked, step]));
      assert.strictEqual(back.result.page.tab, shop);
      // Once, also for a step that asked for it.
      assert.lengthOf(back.result.snapshots ?? [], 1);
      assert.include(back.result.snapshots?.[0]?.change ?? "", "Order 3 waits for payment");
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("gives a page whole again after a reading of it never reached the bot", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({
      host: { kind: "desktop", device: laptop },
      capabilities: { screencast: true, input: true, readers: true },
    });
    const url = "https://shop.example.test/";
    const button = '- button "Buy" [ref=e1]';
    yield* fake.serve(url, { title: "Shop", tree: button });
    const waiting = yield* Deferred.make<void>();
    /** Whether the link to the host drops with what it read on its way. */
    let dropped = false;
    yield* attach({
      ...fake,
      act: (input) =>
        Effect.ensuring(
          fake.act(input),
          fake.serve(url, { title: "Shop", tree: `${button}\n- status [ref=e2]: 1 in the basket` }),
        ),
      waitFor: () => Effect.andThen(Deferred.succeed(waiting, undefined), Effect.never),
      changes: (input) =>
        Effect.tap(fake.changes(input), () =>
          dropped ? Effect.fail(new BrowserHostError({ reason: "closed" })) : Effect.void,
        ),
    });
    yield* heard(fake);
    const ref = yield* open(bot.id, url);
    yield* tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
    const press = { action: "press", key: "Enter" } as const;
    const cut = yield* tools
      .batch(by(bot.id), ref, [
        { _tag: "act", snapshot: true, action: press },
        { _tag: "wait", snapshot: false, input: { text: "Thanks" } },
      ])
      .pipe(Effect.forkChild);
    yield* Deferred.await(waiting);
    yield* Fiber.interrupt(cut);
    // The bot never got what the first step changed, though the host had read it to it.
    const next = yield* tools.act(by(bot.id), ref, press).pipe(Effect.orDie);
    assert.include(next.tree ?? "", "1 in the basket");
    const again = yield* tools.act(by(bot.id), ref, press).pipe(Effect.orDie);
    assert.strictEqual(again.change, BROWSER_NOTES.unchanged);

    dropped = true;
    assert.isDefined((yield* tools.act(by(bot.id), ref, press).pipe(Effect.orDie)).unread);
    dropped = false;
    // A part of it tells none of the rest.
    const part = yield* tools.snapshot(by(bot.id), { tab: ref, find: "Buy" }).pipe(Effect.orDie);
    assert.notInclude(part.tree, "in the basket");
    const back = yield* tools.act(by(bot.id), ref, press).pipe(Effect.orDie);
    assert.include(back.tree ?? "", "1 in the basket");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps another bot off the page a batch takes long to read between two steps", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const ana = yield* createBot("Ana");
    const rui = yield* createBot("Rui");
    const fake = yield* makeFakePageHost({
      host: { kind: "desktop", device: laptop },
      capabilities: { screencast: true, input: true, readers: true },
    });
    const pressed: Array<string> = [];
    const reading = yield* Deferred.make<void>();
    const loaded = yield* Deferred.make<void>();
    yield* attach({
      ...fake,
      act: (input) => {
        if (input.action.action === "press") pressed.push(input.action.key);
        return fake.act(input);
      },
      changes: (input) =>
        Deferred.succeed(reading, undefined).pipe(
          Effect.andThen(Deferred.await(loaded)),
          Effect.andThen(fake.changes(input)),
        ),
    });
    yield* heard(fake);
    const ref = yield* open(ana.id, "https://shop.example.test/");
    const press = (key: string) => ({ action: "press", key }) as const;
    const anas = yield* tools
      .batch(by(ana.id), ref, [
        { _tag: "act", snapshot: true, action: press("n") },
        { _tag: "act", snapshot: false, action: press("c") },
      ])
      .pipe(Effect.forkChild);
    yield* Deferred.await(reading);
    const ruis = yield* tools.act(by(rui.id), ref, press("r")).pipe(Effect.forkChild);
    yield* TestClock.adjust(Duration.times(BOT_LEASE, 2));
    yield* Deferred.succeed(loaded, undefined);
    assert.deepStrictEqual((yield* Fiber.join(anas)).ran, { done: 2 });
    yield* TestClock.adjust(BOT_LEASE);
    yield* Fiber.join(ruis);
    assert.deepStrictEqual(pressed, ["n", "c", "r"]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("goes on with a batch when the tab its page opened closes before it loads", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const pay = BrowserTabRef.make("tab-pay");
    let shop = pay;
    yield* attach({
      ...fake,
      waitFor: () =>
        Effect.gen(function* () {
          const page = yield* fake.open({ tab: pay, private: false, background: true });
          const loading = { ...page, loading: true };
          yield* fake.emit({ type: "tab.opened", page: loading, opener: shop, private: false });
        }),
    });
    yield* heard(fake);
    shop = yield* open(bot.id, "https://shop.example.test/");
    const batch = yield* tools
      .batch(by(bot.id), shop, [
        { _tag: "wait", snapshot: false, input: { text: "Added" } },
        { _tag: "act", snapshot: false, action: { action: "press", key: "Enter" } },
      ])
      .pipe(Effect.orDie, Effect.forkChild);
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === pay));
    yield* Effect.repeat(Effect.yieldNow, { times: 50 });
    yield* fake.emit({ type: "tab.closed", tab: pay, crashed: false });
    const done = yield* Fiber.join(batch);
    assert.deepStrictEqual(done.ran, { done: 2 });
    assert.strictEqual(done.result.page.tab, shop);
    assert.isUndefined(done.result.notice);
    assert.strictEqual((yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie)).tab, shop);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells the bot of the tab its page opened though the batch that saw it was cut off", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const { tools } = browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const pay = BrowserTabRef.make("tab-pay");
    let shop = pay;
    const reading = yield* Deferred.make<void>();
    let cutOff = false;
    yield* attach({
      ...fake,
      waitFor: () =>
        Effect.suspend(() => opensLater(fake, shop, pay)).pipe(
          Effect.provideService(Browser, browser),
        ),
      snapshot: (input) =>
        Effect.suspend(() =>
          cutOff
            ? fake.snapshot(input)
            : Effect.andThen(Deferred.succeed(reading, undefined), Effect.never),
        ),
    });
    yield* heard(fake);
    shop = yield* open(bot.id, "https://shop.example.test/");
    const batch = yield* tools
      .batch(by(bot.id), shop, [{ _tag: "wait", snapshot: false, input: { text: "Added" } }])
      .pipe(Effect.forkChild);
    yield* Deferred.await(reading);
    yield* Fiber.interrupt(batch);
    cutOff = true;
    const read = yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
    assert.strictEqual(read.tab, pay);
    assert.strictEqual(read.notice, BROWSER_NOTES.pageOpenedThis);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells the bot of a tab that came late beside the one its next action opened", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const popup = { ref: BrowserTabRef.make("tab-pay"), url: "https://pay.example.test/" };
    const late = BrowserTabRef.make("tab-offers");
    let shop = popup.ref;
    yield* attach(openingOnKey(fake, () => shop, popup));
    yield* heard(fake);
    shop = yield* open(bot.id, "https://shop.example.test/");
    yield* opensLater(fake, shop, late);
    const done = yield* tools
      .act(by(bot.id), shop, { action: "press", key: "Enter" })
      .pipe(Effect.orDie);
    assert.strictEqual(done.opened?.tab, popup.ref);
    assert.strictEqual(done.notice, BROWSER_NOTES.pageOpenedTab(late));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells of the tab an action opened though the bot read another page meanwhile", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const popup = { ref: BrowserTabRef.make("tab-pay"), url: "https://pay.example.test/" };
    let shop = popup.ref;
    const opens = openingOnKey(fake, () => shop, popup);
    const pressed = yield* Deferred.make<void>();
    const ready = yield* Deferred.make<void>();
    yield* attach({
      ...fake,
      act: (input) =>
        Deferred.succeed(pressed, undefined).pipe(
          Effect.andThen(Deferred.await(ready)),
          Effect.andThen(opens.act(input)),
        ),
    });
    yield* heard(fake);
    const docs = yield* open(bot.id, "https://docs.example.test/");
    shop = yield* open(bot.id, "https://shop.example.test/");
    const press = yield* tools
      .act(by(bot.id), shop, { action: "press", key: "Enter" })
      .pipe(Effect.orDie, Effect.forkChild);
    yield* Deferred.await(pressed);
    yield* tools.snapshot(by(bot.id), { tab: docs }).pipe(Effect.orDie);
    yield* Deferred.succeed(ready, undefined);
    assert.strictEqual((yield* Fiber.join(press)).opened?.tab, popup.ref);
    // The answer called it the bot's current tab, so it is.
    assert.strictEqual((yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie)).tab, popup.ref);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("says a tab the bot closed was a new one it did not know it was on", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const closing = yield* Deferred.make<void>();
    let cutOff = false;
    yield* attach({
      ...fake,
      close: (tab) =>
        Effect.suspend(() =>
          cutOff
            ? fake.close(tab)
            : Effect.andThen(Deferred.succeed(closing, undefined), Effect.never),
        ),
    });
    yield* heard(fake);
    const shop = yield* open(bot.id, "https://shop.example.test/");
    yield* opensLater(fake, shop, BrowserTabRef.make("tab-pay"));
    // A close cut off tells the bot nothing, so the next one still does.
    const cut = yield* tools.close(by(bot.id), {}).pipe(Effect.forkChild);
    yield* Deferred.await(closing);
    yield* Fiber.interrupt(cut);
    cutOff = true;
    const closed = yield* tools.close(by(bot.id), {}).pipe(Effect.orDie);
    assert.strictEqual(closed.notice, BROWSER_NOTES.closedNewTab(shop));
    assert.strictEqual((yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie)).tab, shop);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells a bot its tab closed before it acts on the page it is back on", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const pay = BrowserTabRef.make("tab-pay");
    const press = { action: "press", key: "Enter" } as const;
    const acts = Effect.map(host.calls, (calls) => calls.filter(({ call }) => call === "tab.act"));
    const closes = Effect.andThen(
      host.emit({ type: "tab.closed", tab: pay, crashed: false }),
      tabsWhen((tabs) => tabs.every((tab) => tab.ref !== pay)),
    );
    const shop = yield* open(bot.id, "https://shop.example.test/");
    yield* opensLater(host, shop, pay);
    assert.strictEqual((yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie)).tab, pay);
    yield* closes;
    const refused = yield* tools.act(by(bot.id), undefined, press).pipe(Effect.flip);
    assert.include(refused.text, BROWSER_NOTES.currentClosed(shop));
    // One sent with it, before the bot read that, was meant for the closed page too.
    const beside = yield* tools.act(by(bot.id), undefined, press).pipe(Effect.flip);
    assert.include(beside.text, BROWSER_NOTES.currentClosed(shop));
    assert.deepStrictEqual(yield* acts, []);
    // A bot that names its tab knows where it is.
    assert.isUndefined((yield* tools.act(by(bot.id), shop, press).pipe(Effect.orDie)).notice);
    yield* tools.act(by(bot.id), undefined, press).pipe(Effect.orDie);
    assert.deepStrictEqual(yield* acts, [
      { call: "tab.act", tab: shop },
      { call: "tab.act", tab: shop },
    ]);

    // A read touches nothing, so it goes through, and says so.
    yield* host.close(pay);
    yield* opensLater(host, shop, pay);
    yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
    yield* closes;
    const read = yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
    assert.strictEqual(read.tab, shop);
    assert.strictEqual(read.notice, BROWSER_NOTES.currentClosed(shop));
    assert.isUndefined((yield* tools.act(by(bot.id), undefined, press).pipe(Effect.orDie)).notice);

    // One the bot was never told of, or closed itself, is no news.
    yield* host.close(pay);
    yield* opensLater(host, shop, pay);
    yield* closes;
    assert.isUndefined((yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie)).notice);
    yield* host.close(pay);
    yield* opensLater(host, shop, pay);
    yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie);
    assert.deepStrictEqual(yield* tools.close(by(bot.id), { tab: pay }).pipe(Effect.orDie), {});
    assert.isUndefined((yield* tools.snapshot(by(bot.id), {}).pipe(Effect.orDie)).notice);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("puts no bot on a page it never used when the tab that page opened closes", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const ana = yield* createBot("Ana");
    const rui = yield* createBot("Rui");
    const { host } = yield* desktop(laptop);
    const pay = BrowserTabRef.make("tab-pay");
    const shop = yield* open(ana.id, "https://shop.example.test/");
    yield* opensLater(host, shop, pay);
    yield* tools.snapshot(by(rui.id), { tab: pay }).pipe(Effect.orDie);
    yield* host.emit({ type: "tab.closed", tab: pay, crashed: false });
    yield* tabsWhen((tabs) => tabs.every((tab) => tab.ref !== pay));
    const refused = yield* tools.snapshot(by(rui.id), {}).pipe(Effect.flip);
    assert.strictEqual(refused.text, BROWSER_NOTES.noCurrent);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "keeps a tab with something typed on its page past the time an unused one is let go",
  () =>
    Effect.gen(function* () {
      const { tools } = yield* Browser;
      const bot = yield* createBot("Ana");
      const typed = yield* open(bot.id, "https://form.example.test/");
      yield* tools.act(by(bot.id), typed, { action: "type", text: "Lisbon" }).pipe(Effect.orDie);
      const read = yield* open(bot.id, "https://news.example.test/");
      yield* TestClock.adjust(Duration.minutes(10));
      const tabs = yield* tabsWhen((all) => all.some((tab) => tab.where.kind === "parked"));
      const kindOf = (ref: BrowserTabRef) => tabs.find((tab) => tab.ref === ref)?.where.kind;
      assert.strictEqual(kindOf(read), "parked");
      assert.strictEqual(kindOf(typed), "server");

      // For long, not for ever.
      yield* TestClock.adjust(Duration.hours(1));
      yield* tabsWhen((all) => all.every((tab) => tab.where.kind === "parked"));
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "tells a bot that waited for the tab of what another's action opened, not as its own",
  () =>
    Effect.gen(function* () {
      const { tools } = yield* Browser;
      const ana = yield* createBot("Ana");
      const rui = yield* createBot("Rui");
      const fake = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
      const popup = { ref: BrowserTabRef.make("tab-pay"), url: "https://pay.example.test/" };
      let shop = popup.ref;
      const opens = openingOnKey(fake, () => shop, popup);
      const pressed = yield* Deferred.make<void>();
      const ready = yield* Deferred.make<void>();
      yield* attach({
        ...fake,
        act: (input) =>
          input.action.action === "press"
            ? Deferred.succeed(pressed, undefined).pipe(
                Effect.andThen(Deferred.await(ready)),
                Effect.andThen(opens.act(input)),
              )
            : fake.act(input),
      });
      yield* heard(fake);
      shop = yield* open(ana.id, "https://shop.example.test/");
      yield* tools.snapshot(by(rui.id), { tab: shop }).pipe(Effect.orDie);

      const anas = yield* tools
        .act(by(ana.id), shop, { action: "press", key: "Enter" })
        .pipe(Effect.forkChild);
      yield* Deferred.await(pressed);
      const types = {
        _tag: "act",
        snapshot: false,
        action: { action: "type", text: "42" },
      } as const;
      const ruis = yield* tools.batch(by(rui.id), shop, [types, types]).pipe(Effect.forkChild);
      yield* Effect.repeat(Effect.yieldNow, { times: 50 });
      yield* Deferred.succeed(ready, undefined);
      assert.strictEqual((yield* Fiber.join(anas)).opened?.tab, popup.ref);
      // Ana keeps the tab for a moment after her action.
      yield* TestClock.adjust(Duration.seconds(6));
      const typed = yield* Fiber.join(ruis);
      assert.deepStrictEqual(typed.ran, { done: 2 });
      assert.strictEqual(typed.result.page.tab, shop);
      assert.include(typed.result.notice ?? "", BROWSER_NOTES.pageOpenedTab(popup.ref));
      const next = yield* tools.snapshot(by(rui.id), {}).pipe(Effect.orDie);
      assert.strictEqual(next.tab, shop);
      assert.isUndefined(next.notice);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps what was typed on a page whose script changes its address, until it is left", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const ref = yield* open(bot.id, "https://shop.example.test/checkout/address");
    yield* tools.act(by(bot.id), ref, { action: "type", text: "Lisbon" }).pipe(Effect.orDie);
    const host = yield* (yield* TestServerBrowser).running;
    yield* heard(host);
    const goesTo = (url: string, document: number) =>
      Effect.gen(function* () {
        const page = (yield* host.tabs).find((each) => each.tab === ref);
        assert.isDefined(page);
        yield* host.emit({
          type: "tab.changed",
          page: { ...page, url },
          document,
        });
        yield* tabsWhen((tabs) => tabs.some((tab) => tab.url === url));
      });
    const kind = Effect.map(
      tabsWhen(() => true),
      (tabs) => tabs[0]?.where.kind,
    );
    // Word of the document it was typed on, which may come only after the typing.
    yield* goesTo("https://shop.example.test/checkout/review", 1);
    yield* TestClock.adjust(Duration.minutes(10));
    assert.strictEqual(yield* kind, "server");
    yield* goesTo("https://shop.example.test/thanks", 2);
    yield* TestClock.adjust(Duration.minutes(1));
    assert.strictEqual(yield* kind, "parked");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("counts nothing as typed on the page a tab gets on another browser", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const { attached } = yield* desktop(laptop);
    const ref = yield* open(bot.id, "https://form.example.test/");
    // A later document than any the server's page gets to.
    yield* tools.navigate(by(bot.id), { url: "https://form.example.test/2" }).pipe(Effect.orDie);
    yield* tools.act(by(bot.id), ref, { action: "type", text: "Lisbon" }).pipe(Effect.orDie);
    yield* Scope.close(attached, Exit.void);
    // Within the grace: the tab still waits for its desktop.
    yield* tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.orDie);
    assert.strictEqual((yield* whereNow(ref))?.kind, "server");
    yield* TestClock.adjust(Duration.minutes(6));
    assert.strictEqual((yield* whereNow(ref))?.kind, "parked");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps what the person types on a page that opened again and still loads", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const server = yield* TestServerBrowser;
    const bot = yield* createBot("Ana");
    const [ref] = yield* fourParked(bot.id);
    assert.isDefined(ref);
    const loaded = yield* Deferred.make<void>();
    yield* server.opensTake(Deferred.await(loaded));
    const looking = yield* looksAt(ref);
    yield* opening(ref);
    const host = yield* server.running;
    yield* heard(host);
    const says = (title: string, document: number) =>
      Effect.gen(function* () {
        const page = (yield* host.tabs).find((each) => each.tab === ref);
        assert.isDefined(page);
        yield* host.emit({ type: "tab.changed", page: { ...page, title }, document });
        yield* Effect.repeat(Effect.yieldNow, { times: 50 });
      });
    // Its document begins before the tab is there, and is done loading after the person typed.
    yield* says("Form", 1);
    yield* Deferred.succeed(loaded, undefined);
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.where.kind === "server"));
    yield* browser.typedIn(ref);
    yield* says("Form, loaded", 1);
    yield* Scope.close(looking, Exit.void);
    yield* TestClock.adjust(Duration.minutes(10));
    assert.strictEqual((yield* whereNow(ref))?.kind, "server");
    yield* says("Thanks", 2);
    yield* TestClock.adjust(Duration.minutes(1));
    assert.strictEqual((yield* whereNow(ref))?.kind, "parked");
  }).pipe(Effect.provide(TestDomain.layer)),
);

/** Four tabs the server's browser let go of, unused. */
const fourParked = (botId: BotId) =>
  Effect.gen(function* () {
    const refs = yield* Effect.forEach([0, 1, 2, 3], (n) =>
      // The bot keeps each for a moment after it opens it.
      Effect.tap(open(botId, `https://page${n}.example.test/`), TestClock.adjust(BOT_LEASE)),
    );
    yield* TestClock.adjust(Duration.minutes(6));
    yield* tabsWhen((tabs) => tabs.every((tab) => tab.where.kind === "parked"));
    return refs;
  });

/** Where `ref` runs, as a client reads it now. */
const whereNow = (ref: BrowserTabRef) =>
  Effect.map(
    tabsWhen(() => true),
    (tabs) => tabs.find((tab) => tab.ref === ref)?.where,
  );

/** The person looks at `ref`, and opens it again when it is parked, until the scope this gives closes. */
const looksAt = (ref: BrowserTabRef) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const watched = yield* (yield* Browser).watch(ref).pipe(Scope.provide(scope));
    yield* Option.getOrThrow(watched).open;
    return scope;
  });

/** Waits until the server's browser has begun to open `ref`'s page. */
const opening = (ref: BrowserTabRef) =>
  Effect.gen(function* () {
    const server = yield* TestServerBrowser;
    while (true) {
      const running = yield* server.current;
      if (Option.isSome(running) && (yield* running.value.tabs).some((tab) => tab.tab === ref))
        return;
      yield* Effect.yieldNow;
    }
  });

it.effect("opens the page a person stops at, giving up those they passed before they opened", () =>
  Effect.gen(function* () {
    const server = yield* TestServerBrowser;
    const bot = yield* createBot("Ana");
    const [first, second, third, last] = yield* fourParked(bot.id);
    assert.isDefined(last);
    // Pages that take longer to load than the person takes to pass them.
    yield* server.opensTake(Effect.never);
    for (const ref of [first, second, third]) {
      assert.isDefined(ref);
      const looking = yield* looksAt(ref);
      yield* opening(ref);
      yield* Scope.close(looking, Exit.void);
    }
    yield* server.opensTake(Effect.void);
    yield* looksAt(last);
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === last && tab.where.kind === "server"));
    assert.deepStrictEqual(
      (yield* (yield* server.running).tabs).map((tab) => tab.tab),
      [last],
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("waits for the place of a tab closed while it opened, and pauses no other for it", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const server = yield* TestServerBrowser;
    const bot = yield* createBot("Ana");
    const [closed] = yield* fourParked(bot.id);
    assert.isDefined(closed);
    // In use, so neither gives its place up.
    const busy = [
      yield* open(bot.id, "https://shop.example.test/"),
      yield* open(bot.id, "https://mail.example.test/"),
    ];
    yield* server.opensTake(Effect.never);
    yield* looksAt(closed);
    yield* opening(closed);
    yield* browser.close(closed);
    yield* server.opensTake(Effect.void);
    const next = yield* open(bot.id, "https://maps.example.test/");
    assert.deepStrictEqual(
      new Set((yield* (yield* server.running).tabs).map((tab) => tab.tab)),
      new Set([...busy, next]),
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps a tab its app brought back while it opened, once the person left", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const { attached } = yield* desktop(laptop);
    const ref = yield* open(bot.id, "https://news.example.test/");
    yield* Scope.close(attached, Exit.void);
    yield* TestClock.adjust(DESKTOP_GRACE);
    // The computer it ran on is named only while it is away.
    assert.deepStrictEqual(yield* whereNow(ref), {
      kind: "parked",
      opens: "asked",
      device: laptop,
    });

    const back = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
    const asked = yield* Deferred.make<void>();
    yield* attach({
      ...back,
      open: () => Effect.andThen(Deferred.succeed(asked, undefined), Effect.never),
    });
    yield* heard(back);
    const looking = yield* looksAt(ref);
    yield* Deferred.await(asked);
    const page = yield* back.open({
      tab: ref,
      url: "https://news.example.test/",
      private: false,
      background: true,
    });
    yield* back.emit({ type: "tab.opened", page, opener: null, private: false });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.where.kind === "desktop"));
    yield* Scope.close(looking, Exit.void);
    yield* Effect.repeat(Effect.yieldNow, { times: 50 });
    assert.deepStrictEqual(yield* whereNow(ref), { kind: "desktop", device: laptop });
    assert.isFalse((yield* back.calls).some((call) => call.call === "tab.close"));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("gives up the server's opening of a tab its own computer came back with", () =>
  Effect.gen(function* () {
    const server = yield* TestServerBrowser;
    const bot = yield* createBot("Ana");
    const { host, attached } = yield* desktop(laptop);
    const ref = yield* open(bot.id, "https://news.example.test/");
    yield* Scope.close(attached, Exit.void);
    yield* TestClock.adjust(DESKTOP_GRACE);
    yield* server.opensTake(Effect.never);
    // The person still looks at it: the computer has it, so the server's page is for nothing.
    yield* looksAt(ref);
    yield* opening(ref);
    yield* attach(host);
    const running = yield* server.running;
    while ((yield* running.tabs).length > 0) yield* Effect.yieldNow;
    assert.deepStrictEqual(yield* whereNow(ref), { kind: "desktop", device: laptop });
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("opens a page for who looks again while its opening is still being given up", () =>
  Effect.gen(function* () {
    const server = yield* TestServerBrowser;
    const bot = yield* createBot("Ana");
    const [ref] = yield* fourParked(bot.id);
    assert.isDefined(ref);
    // A browser that cannot stop at once, as one that is making the page.
    const made = yield* Deferred.make<void>();
    yield* server.opensTake(Effect.uninterruptible(Deferred.await(made)));
    const looking = yield* looksAt(ref);
    yield* opening(ref);
    yield* Scope.close(looking, Exit.void);
    yield* looksAt(ref);
    yield* Effect.repeat(Effect.yieldNow, { times: 50 });
    yield* server.opensTake(Effect.void);
    yield* Deferred.succeed(made, undefined);
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.ref === ref && tab.where.kind === "server"));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("names no computer for a page that crashed on one still connected", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");
    const { host } = yield* desktop(laptop);
    const ref = yield* open(bot.id, "https://news.example.test/");
    yield* host.emit({ type: "tab.closed", tab: ref, crashed: true });
    yield* tabsWhen((tabs) => tabs.some((tab) => tab.where.kind === "parked"));
    assert.deepStrictEqual(yield* whereNow(ref), { kind: "parked", opens: "asked" });
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("goes on opening a page for the bot that asked for it too, once the person left", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const server = yield* TestServerBrowser;
    const bot = yield* createBot("Ana");
    const [ref] = yield* fourParked(bot.id);
    assert.isDefined(ref);
    const loaded = yield* Deferred.make<void>();
    yield* server.opensTake(Deferred.await(loaded));
    const looking = yield* looksAt(ref);
    yield* opening(ref);
    const read = yield* tools
      .snapshot(by(bot.id), { tab: ref })
      .pipe(Effect.orDie, Effect.forkChild);
    yield* Effect.repeat(Effect.yieldNow, { times: 50 });
    yield* Scope.close(looking, Exit.void);
    yield* Deferred.succeed(loaded, undefined);
    assert.strictEqual((yield* Fiber.join(read)).tab, ref);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells why a page did not open only to who watched it, and opens it afresh later", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const server = yield* TestServerBrowser;
    const bot = yield* createBot("Ana");
    const [ref] = yield* fourParked(bot.id);
    assert.isDefined(ref);
    yield* server.refuse("sandbox");
    // The bot's try, with nobody there to see it fail.
    yield* tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.flip);
    assert.deepStrictEqual(yield* whereNow(ref), { kind: "parked", opens: "now" });

    const looking = yield* looksAt(ref);
    const failed = yield* tabsWhen((tabs) =>
      tabs.some(({ where }) => where.kind === "parked" && where.problem !== undefined),
    );
    assert.deepStrictEqual(failed.find((tab) => tab.ref === ref)?.where, {
      kind: "parked",
      opens: "asked",
      problem: "browser-unavailable",
    });
    yield* Scope.close(looking, Exit.void);
    assert.deepStrictEqual(yield* whereNow(ref), { kind: "parked", opens: "now" });
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("makes room with a tab bots used a while ago before one a person just looked at", () =>
  Effect.gen(function* () {
    const { tools } = yield* Browser;
    const bot = yield* createBot("Ana");
    const read = yield* open(bot.id, "https://news.example.test/");
    const looking = yield* looksAt(read);
    yield* TestClock.adjust(Duration.minutes(1));
    const older = yield* open(bot.id, "https://shop.example.test/");
    yield* open(bot.id, "https://mail.example.test/");
    yield* TestClock.adjust(Duration.minutes(1));
    yield* Scope.close(looking, Exit.void);
    yield* tools.open(by(bot.id), { url: "https://maps.example.test/" }).pipe(Effect.orDie);
    assert.strictEqual((yield* whereNow(read))?.kind, "server");
    assert.strictEqual((yield* whereNow(older))?.kind, "parked");
  }).pipe(Effect.provide(TestDomain.layer)),
);
