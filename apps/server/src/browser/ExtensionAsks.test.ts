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
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { operatorDevice, TestServerBrowser } from "../testing/browser.ts";
import * as TestDomain from "../testing/domain.ts";
import {
  awaitEntry,
  command,
  createBot,
  engineSession,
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

/** A desktop app, connected until `scope` closes, which runs `fromStore` from the store. */
const desktopIn = (
  scope: Scope.Scope,
  device: DeviceId,
  fromStore: ReadonlyArray<typeof asRun> = [],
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
      const onLaptop = yield* desktopIn(yield* Scope.make(), laptop, [asRun]);
      const server = yield* TestServerBrowser;
      yield* server.storeHas(READER, card);
      resultOf(yield* extensions(bot, { action: "remove", extension: READER }));
      const asked = yield* awaitEntry(bot.botId, "browser-extension");
      assert.strictEqual(asked.ask, "remove");

      yield* (yield* ExtensionAsks).confirm({ commandId: command(), entryId: asked.id });
      assert.deepStrictEqual((yield* server.followed).get(laptop), undefined);
      assert.deepStrictEqual(yield* givenChanges(onLaptop, 1), [{ add: [], remove: [READER] }]);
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
        .open(bot.botId, { url: "https://news.example.test/today" })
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
