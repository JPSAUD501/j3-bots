// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { type FakePageHost, makeFakePageHost } from "@j3-bots/browser/testing";
import { UBLOCK_ORIGIN_LITE } from "@j3-bots/browser/extensions";
import {
  type BotId,
  type BrowserExtensionCard,
  BrowserExtensionId,
  type BrowserHostHello,
  type DeviceId,
} from "@j3-bots/contracts";
import type { SessionId, TurnId } from "@j3-bots/engine-t3";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import { EXTENSION_NOTES } from "@j3-bots/prompts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { by, operatorDevice, TestServerBrowser } from "../testing/browser.ts";
import * as TestDomain from "../testing/domain.ts";
import {
  awaitEntry,
  command,
  createBot,
  engineSession,
  eventually,
  nextTurn,
  received,
  sendToBot,
  turnEnded,
} from "../testing/turns.ts";
import { BotTools } from "../tools/BotTools.ts";
import { Cards } from "../turns/Cards.ts";
import { Browser } from "./Browser.ts";
import { ExtensionAsks } from "./ExtensionAsks.ts";
import { ServerBrowser } from "./server/ServerBrowser.ts";
import { MAX_WAITING_CHANGES } from "./server/storeExtensions.ts";

/**
 * A bot's asks to add or remove an extension from the Chrome Web Store
 * (decision 0129), which change the person's browsers only on their yes,
 * and its switch for a site on its tabs.
 */

const READER = BrowserExtensionId.make("kgcnbmplodafpbbhmhnhcjnaphhdaeoh");

const card: BrowserExtensionCard = {
  id: READER,
  version: "2.4.1",
  icon: null,
  texts: [{ language: "en", name: "Reading Ruler", description: "A bar that follows your line." }],
  permissions: ["storage"],
  hosts: ["<all_urls>"],
  missing: [],
  onServer: [],
};
const asRun = { id: READER, version: "2.4.1", permissions: ["storage"], hosts: ["<all_urls>"] };
/** As a desktop that has it tells, running it or not. */
const held = (runs: boolean) => ({
  ...asRun,
  runs,
  sites: { access: { _tag: "all" }, blocked: [] } as const,
});

const CAPABILITIES: BrowserHostHello["capabilities"] = {
  automation: true,
  storeExtensions: true,
  extensionChanges: true,
  extensionSites: true,
};

interface Working {
  readonly botId: BotId;
  readonly session: SessionId;
  readonly turnId: TurnId;
}

/** A bot working on a message from the person. */
const working = Effect.gen(function* () {
  const bot = yield* createBot("Ana");
  const session = yield* engineSession(bot.id);
  yield* sendToBot(bot.id, "Something to help me read long pages, please.");
  return { botId: bot.id, session, turnId: yield* nextTurn(bot.id) } satisfies Working;
});

let requests = 0;

/** The bot calls `tool` in its running turn: what the tool answers it. */
const callTool = (bot: Working, tool: string, input: Schema.Json) =>
  Effect.gen(function* () {
    yield* (yield* TestEngineControl).toolCall({
      sessionId: bot.session,
      turnId: bot.turnId,
      tool,
      input,
      recorded: "now",
    });
    return yield* (yield* BotTools).call({
      requestId: `extensions-${++requests}`,
      sessionId: bot.session,
      tool,
      arguments: input,
    });
  });
const extensions = (bot: Working, input: Schema.Json) => callTool(bot, "browser_extensions", input);

/** The bot ends its turn. */
const finish = (bot: Working) =>
  Effect.gen(function* () {
    yield* callTool(bot, "say", { text: "Done.", done: true });
    yield* (yield* TestEngineControl).finishTurn({
      sessionId: bot.session,
      turnId: bot.turnId,
      outcome: { _tag: "completed" },
    });
    yield* turnEnded(bot.botId);
  });

const resultOf = (reply: { readonly _tag: string; readonly value?: unknown }) =>
  reply._tag === "result"
    ? reply.value
    : assert.fail(`expected a result: ${JSON.stringify(reply)}`);
const refusalOf = (reply: { readonly _tag: string; readonly message?: string }) =>
  reply._tag === "refused"
    ? (reply.message ?? "")
    : assert.fail(`expected a refusal: ${JSON.stringify(reply)}`);

/** A desktop app, connected until `scope` closes, which has `fromStore` from the store. */
const desktopIn = (
  scope: Scope.Scope,
  device: DeviceId,
  fromStore: ReadonlyArray<ReturnType<typeof held>> = [],
) =>
  Effect.gen(function* () {
    const host = yield* makeFakePageHost({
      host: { kind: "desktop", device },
      capabilities: CAPABILITIES,
    });
    yield* host.runFromStore(fromStore);
    yield* (yield* Browser)
      .attachHost(host, yield* host.hello.pipe(Effect.orDie))
      .pipe(Scope.provide(scope));
    // Heard from: a card's change reaches it.
    const { storeExtensions } = yield* ServerBrowser;
    while (!(yield* storeExtensions.devices).includes(device)) yield* Effect.yieldNow;
    while (!(yield* host.calls).some((call) => call.call === "host.events")) yield* Effect.yieldNow;
    return host;
  });

/** Waits until the host has been given `count` changes. */
const givenChanges = (host: FakePageHost, count: number) =>
  Effect.gen(function* () {
    while ((yield* host.changesGiven).length < count) yield* Effect.yieldNow;
    return yield* host.changesGiven;
  });

it.effect(
  "adds an extension a bot asked for only on the person's yes, on each desktop as it connects, and tells the bot",
  () =>
    Effect.gen(function* () {
      const bot = yield* working;
      const laptop = yield* operatorDevice("Laptop");
      const desk = yield* operatorDevice("Desk");
      const laptopScope = yield* Scope.make();
      const deskScope = yield* Scope.make();
      const onLaptop = yield* desktopIn(laptopScope, laptop);
      // The desk was heard from, then went away.
      yield* desktopIn(deskScope, desk);
      yield* Scope.close(deskScope, Exit.void);

      yield* (yield* TestServerBrowser).storeHas(READER, card);
      assert.deepInclude(resultOf(yield* extensions(bot, { action: "add", extension: READER })), {
        status: "asked",
      });
      const asked = yield* awaitEntry(bot.botId, "browser-extension");
      assert.deepInclude(asked, { status: "pending", ask: "add" });
      assert.deepStrictEqual(asked.extension, card);
      assert.deepStrictEqual(yield* onLaptop.changesGiven, []);
      yield* finish(bot);

      yield* (yield* ExtensionAsks).confirm({ commandId: command(), entryId: asked.id });
      assert.strictEqual((yield* awaitEntry(bot.botId, "browser-extension")).status, "done");
      assert.deepStrictEqual(yield* givenChanges(onLaptop, 1), [{ add: [asRun], remove: [] }]);

      // The desk, back, is given it too; the store did not answer it, so it is given it again later.
      const backScope = yield* Scope.make();
      const deskHost = yield* makeFakePageHost({
        host: { kind: "desktop", device: desk },
        capabilities: CAPABILITIES,
      });
      yield* deskHost.storeSilentFor([READER]);
      yield* (yield* Browser)
        .attachHost(deskHost, yield* deskHost.hello.pipe(Effect.orDie))
        .pipe(Scope.provide(backScope));
      assert.deepStrictEqual(yield* givenChanges(deskHost, 1), [{ add: [asRun], remove: [] }]);
      yield* Scope.close(backScope, Exit.void);
      const again = yield* makeFakePageHost({
        host: { kind: "desktop", device: desk },
        capabilities: CAPABILITIES,
      });
      yield* (yield* Browser)
        .attachHost(again, yield* again.hello.pipe(Effect.orDie))
        .pipe(Scope.provide(yield* Scope.make()));
      assert.deepStrictEqual(yield* givenChanges(again, 1), [{ add: [asRun], remove: [] }]);
      // The laptop did it: it is given nothing more.
      yield* (yield* Browser).extensionsDecided;
      yield* Effect.yieldNow;
      assert.lengthOf(yield* onLaptop.changesGiven, 1);

      yield* nextTurn(bot.botId, bot.turnId);
      assert.include((yield* received(bot.session)).at(-1)?.text ?? "", "said yes to adding");
      yield* Scope.close(laptopScope, Exit.void);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("changes nothing on the person's no, and tells the bot", () =>
  Effect.gen(function* () {
    const bot = yield* working;
    const onLaptop = yield* desktopIn(yield* Scope.make(), yield* operatorDevice("Laptop"));
    yield* (yield* TestServerBrowser).storeHas(READER, card);
    resultOf(yield* extensions(bot, { action: "add", extension: READER }));
    const asked = yield* awaitEntry(bot.botId, "browser-extension");
    yield* finish(bot);

    yield* (yield* Cards).answer({
      commandId: command(),
      entryId: asked.id,
      answer: { _tag: "dismiss" },
    });
    assert.strictEqual((yield* awaitEntry(bot.botId, "browser-extension")).status, "declined");
    const late = yield* Effect.flip(
      (yield* ExtensionAsks).confirm({ commandId: command(), entryId: asked.id }),
    );
    assert.deepInclude(late, { _tag: "Conflict", reason: "card-closed" });
    yield* (yield* Browser).extensionsDecided;
    yield* Effect.yieldNow;
    assert.deepStrictEqual(yield* onLaptop.changesGiven, []);
    yield* nextTurn(bot.botId, bot.turnId);
    assert.include((yield* received(bot.session)).at(-1)?.text ?? "", "said no to adding");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "stops the server's browser following an extension on the person's yes to removing it, before the desktop has",
  () =>
    Effect.gen(function* () {
      const bot = yield* working;
      const laptop = yield* operatorDevice("Laptop");
      const onLaptop = yield* desktopIn(yield* Scope.make(), laptop, [held(true)]);
      const server = yield* TestServerBrowser;
      yield* server.keeps(card);
      resultOf(yield* extensions(bot, { action: "remove", extension: READER }));
      const asked = yield* awaitEntry(bot.botId, "browser-extension");
      assert.strictEqual(asked.ask, "remove");
      assert.deepStrictEqual(asked.extension, card);

      yield* (yield* ExtensionAsks).confirm({ commandId: command(), entryId: asked.id });
      assert.deepStrictEqual((yield* server.followed).get(laptop), undefined);
      assert.deepStrictEqual(yield* givenChanges(onLaptop, 1), [{ add: [], remove: [READER] }]);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "asks to remove one Google withdrew, its card read from the desktop's own copy and never the store",
  () =>
    Effect.gen(function* () {
      const bot = yield* working;
      // Withdrawn, it runs nowhere, and the server keeps no copy of it.
      const onLaptop = yield* desktopIn(yield* Scope.make(), yield* operatorDevice("Laptop"), [
        held(false),
      ]);
      const server = yield* TestServerBrowser;
      yield* server.storeHas(READER, "withdrawn");
      assert.strictEqual(
        refusalOf(yield* extensions(bot, { action: "remove", extension: READER })),
        EXTENSION_NOTES.noCopy(READER),
      );
      yield* onLaptop.holdCards([card]);
      assert.deepInclude(
        resultOf(yield* extensions(bot, { action: "remove", extension: READER })),
        { status: "asked" },
      );
      const asked = yield* awaitEntry(bot.botId, "browser-extension");
      assert.deepInclude(asked, { ask: "remove", status: "pending" });
      assert.deepStrictEqual(asked.extension, card);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("refuses an ask while the bot has the other one open for the extension", () =>
  Effect.gen(function* () {
    const bot = yield* working;
    const onLaptop = yield* desktopIn(yield* Scope.make(), yield* operatorDevice("Laptop"));
    yield* (yield* TestServerBrowser).storeHas(READER, card);
    resultOf(yield* extensions(bot, { action: "add", extension: READER }));
    // The person added it themselves meanwhile.
    yield* onLaptop.runFromStore([held(true)]);
    const server = yield* TestServerBrowser;
    while (!(yield* server.followed).has(yield* operatorDevice("Laptop"))) yield* Effect.yieldNow;
    yield* server.keeps(card);
    assert.strictEqual(
      refusalOf(yield* extensions(bot, { action: "remove", extension: READER })),
      EXTENSION_NOTES.otherOpen(READER, "add"),
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "tells the person and the bot when a desktop finds the store's version asks for more than the card showed",
  () =>
    Effect.gen(function* () {
      const bot = yield* working;
      const onLaptop = yield* desktopIn(yield* Scope.make(), yield* operatorDevice("Laptop"));
      yield* onLaptop.storeAsksMoreFor([READER]);
      yield* (yield* TestServerBrowser).storeHas(READER, card);
      resultOf(yield* extensions(bot, { action: "add", extension: READER }));
      const asked = yield* awaitEntry(bot.botId, "browser-extension");
      yield* finish(bot);

      yield* (yield* ExtensionAsks).confirm({ commandId: command(), entryId: asked.id });
      const notice = yield* awaitEntry(bot.botId, "notice");
      assert.deepStrictEqual(notice.notice, {
        _tag: "extension-not-added",
        botId: bot.botId,
        extension: "Reading Ruler",
        reason: "asks-more",
      });
      // Not given again at its next connection.
      assert.deepStrictEqual(
        yield* (yield* ServerBrowser).storeExtensions.changesFor(yield* operatorDevice("Laptop")),
        { add: [], remove: [] },
      );
      // The yes wakes the bot first; what came of it, then or in its next turn.
      yield* finish({ ...bot, turnId: yield* nextTurn(bot.botId, bot.turnId) });
      yield* eventually(
        Effect.map(received(bot.session), (all) =>
          Option.liftPredicate(all, (each) =>
            each.some((one) => one.text.includes("asks for more than the card showed")),
          ),
        ),
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "hands each yes on once, in order: answered again, it changes nothing, and one a stop cut off is handed on next",
  () =>
    Effect.gen(function* () {
      const bot = yield* working;
      const laptop = yield* operatorDevice("Laptop");
      // Away since it was heard from, so each yes waits for it, in order.
      const away = yield* Scope.make();
      yield* desktopIn(away, laptop);
      const followed = (yield* ServerBrowser).storeExtensions;
      while (!(yield* followed.devices).includes(laptop)) yield* Effect.yieldNow;
      yield* Scope.close(away, Exit.void);
      const server = yield* TestServerBrowser;
      const asks = yield* ExtensionAsks;
      yield* server.storeHas(READER, card);
      resultOf(yield* extensions(bot, { action: "add", extension: READER }));
      const adding = yield* awaitEntry(bot.botId, "browser-extension");
      const added = command();
      yield* asks.confirm({ commandId: added, entryId: adding.id });
      assert.isTrue(yield* followed.follows(READER));

      // Asked again later, to remove it: yes.
      yield* server.keeps(card);
      resultOf(yield* extensions(bot, { action: "remove", extension: READER }));
      const removing = yield* awaitEntry(bot.botId, "browser-extension");
      yield* asks.confirm({ commandId: command(), entryId: removing.id });
      assert.isFalse(yield* followed.follows(READER));
      // The first yes, answered again from its receipt, adds nothing back.
      yield* asks.confirm({ commandId: added, entryId: adding.id });
      assert.isFalse(yield* followed.follows(READER));

      // A yes kept, and the server stopped before it handed it on.
      resultOf(yield* extensions(bot, { action: "add", extension: READER }));
      const again = yield* awaitEntry(bot.botId, "browser-extension");
      yield* server.failNextDecide;
      assert.isTrue(
        Exit.hasDies(yield* Effect.exit(asks.confirm({ commandId: command(), entryId: again.id }))),
      );
      assert.isFalse(yield* followed.follows(READER));
      assert.strictEqual((yield* awaitEntry(bot.botId, "browser-extension")).status, "done");
      // The next yes hands it on first.
      const other = BrowserExtensionId.make("a".repeat(32));
      yield* server.storeHas(other, { ...card, id: other });
      resultOf(yield* extensions(bot, { action: "add", extension: other }));
      const next = yield* awaitEntry(bot.botId, "browser-extension");
      yield* asks.confirm({ commandId: command(), entryId: next.id });
      assert.deepStrictEqual(
        (yield* followed.changesFor(laptop)).add.map((each) => each.id),
        [READER, other],
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("refuses an ask once as many changes wait as a desktop is given at once", () =>
  Effect.gen(function* () {
    const bot = yield* working;
    const laptop = yield* operatorDevice("Laptop");
    // Away since it was heard from.
    const away = yield* Scope.make();
    yield* desktopIn(away, laptop);
    const followed = (yield* ServerBrowser).storeExtensions;
    while (!(yield* followed.devices).includes(laptop)) yield* Effect.yieldNow;
    yield* Scope.close(away, Exit.void);
    for (let at = 0; at < MAX_WAITING_CHANGES - 1; at++)
      yield* followed.decide({
        _tag: "remove",
        // Extension ids are written in the letters a to p.
        id: BrowserExtensionId.make(
          at
            .toString()
            .padStart(32, "0")
            .replace(/[0-9]/g, (digit) => String.fromCharCode(97 + Number(digit))),
        ),
      });
    assert.strictEqual(yield* followed.mostWaiting, MAX_WAITING_CHANGES - 1);
    yield* (yield* TestServerBrowser).storeHas(READER, card);
    // One more fits: this ask may become one more change.
    resultOf(yield* extensions(bot, { action: "add", extension: READER }));
    const other = BrowserExtensionId.make("c".repeat(32));
    yield* (yield* TestServerBrowser).storeHas(other, { ...card, id: other });
    assert.strictEqual(
      refusalOf(yield* extensions(bot, { action: "add", extension: other })),
      EXTENSION_NOTES.tooMany,
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("asks nothing it cannot change", () =>
  Effect.gen(function* () {
    const bot = yield* working;
    // No app runs extensions from the store.
    assert.strictEqual(
      refusalOf(yield* extensions(bot, { action: "add", extension: READER })),
      EXTENSION_NOTES.noApp,
    );
    yield* desktopIn(yield* Scope.make(), yield* operatorDevice("Laptop"));
    assert.strictEqual(
      refusalOf(yield* extensions(bot, { action: "add", extension: UBLOCK_ORIGIN_LITE.id })),
      EXTENSION_NOTES.installed(UBLOCK_ORIGIN_LITE.id),
    );
    assert.strictEqual(
      refusalOf(yield* extensions(bot, { action: "remove", extension: UBLOCK_ORIGIN_LITE.id })),
      EXTENSION_NOTES.comesWithJ3(UBLOCK_ORIGIN_LITE.id),
    );
    assert.strictEqual(
      refusalOf(yield* extensions(bot, { action: "remove", extension: READER })),
      EXTENSION_NOTES.notFollowed(READER),
    );
    assert.strictEqual(
      refusalOf(yield* extensions(bot, { action: "add", extension: READER })),
      EXTENSION_NOTES.unknown(READER),
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "turns an extension off for a tab's site by its own switch, and refuses one with none",
  () =>
    Effect.gen(function* () {
      const bot = yield* working;
      const onLaptop = yield* desktopIn(yield* Scope.make(), yield* operatorDevice("Laptop"));
      yield* onLaptop.runExtensions([
        {
          id: UBLOCK_ORIGIN_LITE.id,
          name: "uBO Lite",
          version: "2026.1124.1811",
          source: "bundled",
          switch: true,
        },
        { id: READER, name: "Reading Ruler", version: "2.4.1", source: "store", switch: false },
      ]);
      const opened = yield* (yield* Browser).tools
        .open(by(bot.botId), { url: "https://news.example.test/today" })
        .pipe(Effect.orDie);
      assert.deepInclude(resultOf(yield* extensions(bot, { action: "list", tab: opened.tab })), {
        status: "listed",
        site: "news.example.test",
        extensions: [
          {
            id: UBLOCK_ORIGIN_LITE.id,
            name: "uBO Lite",
            version: "2026.1124.1811",
            from: "j3",
            site: true,
          },
          { id: READER, name: "Reading Ruler", version: "2.4.1", from: "store" },
        ],
      });

      const navigations = (yield* onLaptop.calls).filter((call) => call.call === "tab.navigate");
      assert.deepInclude(
        resultOf(
          yield* extensions(bot, {
            action: "site",
            tab: opened.tab,
            extension: UBLOCK_ORIGIN_LITE.id,
            on: false,
          }),
        ),
        { note: EXTENSION_NOTES.turned("uBO Lite", "news.example.test", false) },
      );
      // The person sees it where the bot speaks: it reaches their tabs of the site too.
      assert.deepStrictEqual((yield* awaitEntry(bot.botId, "notice")).notice, {
        _tag: "extension-site",
        botId: bot.botId,
        extension: "uBO Lite",
        site: "news.example.test",
        on: false,
      });
      assert.deepStrictEqual(
        [...(yield* onLaptop.sitesOff)],
        [`${UBLOCK_ORIGIN_LITE.id} news.example.test`],
      );
      // The tab loaded again, to take it.
      assert.lengthOf(
        (yield* onLaptop.calls).filter((call) => call.call === "tab.navigate"),
        navigations.length + 1,
      );

      assert.strictEqual(
        refusalOf(
          yield* extensions(bot, { action: "site", tab: opened.tab, extension: READER, on: false }),
        ),
        EXTENSION_NOTES.noSwitch("Reading Ruler"),
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "turns no switch for a page whose host is no site of its own, as uBO Lite's name for every site is not",
  () =>
    Effect.gen(function* () {
      const bot = yield* working;
      const onLaptop = yield* desktopIn(yield* Scope.make(), yield* operatorDevice("Laptop"));
      yield* onLaptop.runExtensions([
        {
          id: UBLOCK_ORIGIN_LITE.id,
          name: "uBO Lite",
          version: "2026.1124.1811",
          source: "bundled",
          switch: true,
        },
      ]);
      // `all-urls` is the mode of every site, and a public suffix's holds for every site under it.
      for (const url of ["http://all-urls/", "http://github.io/"]) {
        const opened = yield* (yield* Browser).tools
          .open(by(bot.botId), { url })
          .pipe(Effect.orDie);
        assert.strictEqual(
          refusalOf(
            yield* extensions(bot, {
              action: "site",
              tab: opened.tab,
              extension: UBLOCK_ORIGIN_LITE.id,
              on: false,
            }),
          ),
          EXTENSION_NOTES.notSite,
        );
      }
      assert.deepStrictEqual([...(yield* onLaptop.sitesOff)], []);
      assert.isFalse((yield* onLaptop.calls).some((call) => call.call === "extensions.site"));
    }).pipe(Effect.provide(TestDomain.layer)),
);
