// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { assert, it } from "@effect/vitest";
import { type BotToken, parseBotToken } from "@j3-bots/channel-telegram";
import { makeWebAppSigner, type WebAppSigner } from "@j3-bots/channel-telegram/testing";
import {
  type BotAppId,
  type BotId,
  HTTP_PATHS,
  J3Rpcs,
  MiniAppRpcs,
  SocketTicketGrant,
} from "@j3-bots/contracts";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import { AppData } from "../../apps/AppData.ts";
import { BotApps } from "../../apps/BotApps.ts";
import { DeviceAuth } from "../../auth/DeviceAuth.ts";
import { BotStore } from "../../bots/BotStore.ts";
import { Bots } from "../../bots/Bots.ts";
import * as Http from "../../http.ts";
import { Routines } from "../../routines/Routines.ts";
import * as Ports from "../../system/Ports.ts";
import * as TestDomain from "../../testing/domain.ts";
import { onTelegram, person } from "../../testing/telegramAccount.ts";
import { command, createBot, engineSession, nextTurn, sendToBot } from "../../testing/turns.ts";
import * as TestUpdates from "../../testing/update.ts";
import { BotTools } from "../../tools/BotTools.ts";
import * as RefusedNames from "../../web/RefusedNames.ts";
import * as WebClient from "../../web/WebClient.ts";
import { MiniApps } from "./MiniApps.ts";
import { Telegram, TelegramWebAppKey } from "./Telegram.ts";

// A Mini App's session (decision 0136), over the server's routes and the fake
// Bot API: a page opened in a bot's Telegram conversation proves itself with
// `initData` signed as Telegram signs it, by a key the test holds in place of
// Telegram's, and acts for that bot alone.

/** Telegram, as these tests sign for it, in place of its own key. */
const telegram = makeWebAppSigner();

const server = Ports.serve(Http.app, NodeHttpServer.layerTest, { logAddress: false }).pipe(
  Layer.provide([WebClient.statusLayer, RefusedNames.layer, TestUpdates.layer]),
  Layer.provideMerge(
    TestDomain.layerWithTelegram.pipe(
      Layer.provide(Layer.succeed(TelegramWebAppKey, telegram.telegramKey)),
    ),
  ),
);

const tokenOf = (text: string): BotToken =>
  parseBotToken(text) ?? assert.fail(`not a token: ${text}`);

/** What Telegram gives the bot's Mini App as the person opens it now. */
const initData = (
  token: string,
  {
    signer = telegram,
    user = person,
    ago = Duration.zero,
  }: {
    readonly signer?: WebAppSigner;
    readonly user?: { readonly id: number; readonly first_name: string };
    /** How long ago Telegram opened the page. */
    readonly ago?: Duration.Duration;
  } = {},
) =>
  Effect.map(DateTime.now, (now) =>
    signer.initData({
      token: tokenOf(token),
      user: { id: user.id, first_name: user.first_name },
      openedAt: DateTime.subtractDuration(now, ago),
    }),
  );

/** POSTs `body` where a Mini App proves itself. */
const postOpen = (body: string, contentType = "application/json") =>
  HttpClientRequest.post(HTTP_PATHS.telegramMiniApp).pipe(
    HttpClientRequest.bodyText(body, contentType),
    HttpClient.execute,
  );

/** The ticket a Mini App of `botId` gets for `data`. */
const opened = (botId: BotId, data: string) =>
  postOpen(JSON.stringify({ botId, initData: data })).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(SocketTicketGrant)),
  );

const statusOfOpen = (botId: BotId, data: string) =>
  Effect.map(postOpen(JSON.stringify({ botId, initData: data })), (response) => response.status);

const socketUrl = (path: string, ticket: string) =>
  Effect.gen(function* () {
    const { address } = yield* HttpServer.HttpServer;
    if (!NetAddress.isInetAddress(address)) {
      return yield* Effect.die("The test server listens on a TCP port");
    }
    return `ws://127.0.0.1:${address.port}${path}?ticket=${encodeURIComponent(ticket)}`;
  });

/** A client of the Mini App socket, open in the test's scope. */
const miniAppClient = (ticket: string) =>
  Effect.gen(function* () {
    const url = yield* socketUrl(HTTP_PATHS.telegramMiniAppSocket, ticket);
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket().pipe(
        Layer.provide(NodeSocket.layerWebSocket(url)),
        Layer.provide(RpcSerialization.layerJson),
      ),
    );
    return yield* RpcClient.make(MiniAppRpcs).pipe(Effect.provide(protocol));
  });

/** The Mini App socket as frames, open in the test's scope: what it received, and a way to send. */
const rawSocket = (ticket: string) =>
  Effect.gen(function* () {
    const socket = yield* Socket.makeWebSocket(
      yield* socketUrl(HTTP_PATHS.telegramMiniAppSocket, ticket),
    ).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor));
    const writer = yield* socket.writer;
    const reader = yield* socket.reader;
    const frames = yield* Queue.unbounded<string>();
    const closed = yield* Stream.fromEffectRepeat(reader.pull).pipe(
      Stream.flatMap((chunks) => Stream.fromIterable(chunks)),
      Stream.runForEach((chunk) =>
        typeof chunk === "string" ? Queue.offer(frames, chunk) : Effect.void,
      ),
      Effect.ignore,
      Effect.forkScoped,
    );
    return {
      next: Queue.take(frames),
      send: (frame: string) => writer.write(frame).pipe(Effect.orDie),
      closed,
    };
  });

const SHOPPING = {
  format: 1,
  name: "Shopping",
  icon: "shopping-basket",
  collections: { items: { fields: { name: { type: "text", required: true } } } },
};

let calls = 0;

/** The bot, working on a message, publishes an app of its own: the app's id. */
const appBy = (botId: BotId) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stored = yield* (yield* BotStore).find(botId);
    const folder = path.join(Option.getOrThrow(stored).workspacePath, "apps", "shopping");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(path.join(folder, "app.json"), JSON.stringify(SHOPPING));
    yield* fs.writeFileString(path.join(folder, "index.html"), "<!doctype html><ul></ul>");

    const sessionId = yield* engineSession(botId);
    yield* sendToBot(botId, "Make us a shopping list.");
    const turnId = yield* nextTurn(botId);
    const input = { slug: "shopping" };
    yield* (yield* TestEngineControl).toolCall({
      sessionId,
      turnId,
      tool: "publish_app",
      input,
      recorded: "now",
    });
    yield* (yield* BotTools).call({
      requestId: `mini-app-publish-${++calls}`,
      sessionId,
      tool: "publish_app",
      arguments: input,
    });
    const { apps } = yield* (yield* BotApps).library;
    const app = apps.find((each) => each.madeBy === botId);
    return app?.id ?? assert.fail("the bot published no app");
  });

const failureTag = (exit: Exit.Exit<unknown, { readonly _tag: string }>) =>
  Exit.isFailure(exit)
    ? Option.match(Exit.findErrorOption(exit), {
        onNone: () => "defect",
        onSome: (error) => error._tag,
      })
    : "success";

it.effect(
  "opens a session only with what Telegram signed for the bot, opened by the linked account",
  () =>
    Effect.gen(function* () {
      const { bot, token } = yield* onTelegram;
      const otto = yield* createBot("Otto");

      const signed = yield* initData(token);
      const grant = yield* opened(bot.id, signed);
      const client = yield* miniAppClient(grant.ticket);
      const panel = yield* Stream.runHead(client["miniApp.subscribe"]());
      assert.strictEqual(Option.getOrThrow(panel).bot.id, bot.id);

      // Made with the bot's token, but not by Telegram: what a token that leaked can make.
      assert.strictEqual(
        yield* statusOfOpen(bot.id, yield* initData(token, { signer: makeWebAppSigner() })),
        401,
      );
      assert.strictEqual(
        yield* statusOfOpen(
          bot.id,
          yield* initData(token, { user: { id: 999_001, first_name: "Someone" } }),
        ),
        401,
      );
      // Telegram's for Lia's Telegram bot, offered as Otto's, which is not on Telegram.
      assert.strictEqual(yield* statusOfOpen(otto.id, yield* initData(token)), 401);
      assert.strictEqual((yield* postOpen("{}")).status, 401);
      assert.strictEqual((yield* postOpen("{}", "text/plain")).status, 415);

      // What Telegram opened the page with opens a session again within the
      // hour, as a page that reconnects does, and not after.
      const since = (minutes: number) => initData(token, { ago: Duration.minutes(minutes) });
      assert.strictEqual(yield* statusOfOpen(bot.id, signed), 200);
      assert.strictEqual(yield* statusOfOpen(bot.id, yield* since(59)), 200);
      assert.strictEqual(yield* statusOfOpen(bot.id, yield* since(61)), 401);
    }).pipe(
      Effect.scoped,
      Effect.provide(server),
      // Past the test clock's start, so a page can have been opened an hour
      // before; set before the server starts, which would otherwise run all
      // it does every few minutes over the years between.
      (test) => Effect.andThen(TestClock.setTime(Date.UTC(2026, 10, 30, 9)), test),
    ),
);

it.effect("gives a ticket that opens the Mini App socket once, and no other socket", () =>
  Effect.gen(function* () {
    const { bot, token, status } = yield* onTelegram;
    const deviceId = status.account?.deviceId ?? assert.fail("no linked account");

    const forApps = yield* opened(bot.id, yield* initData(token));
    const onAppsSocket = yield* HttpClient.get(
      `${HTTP_PATHS.rpc}?ticket=${encodeURIComponent(forApps.ticket)}`,
    );
    assert.strictEqual(onAppsSocket.status, 401);

    const once = yield* opened(bot.id, yield* initData(token));
    // The client connects with its first request.
    yield* Stream.runHead((yield* miniAppClient(once.ticket))["miniApp.subscribe"]());
    const again = yield* HttpClient.get(
      `${HTTP_PATHS.telegramMiniAppSocket}?ticket=${encodeURIComponent(once.ticket)}`,
    );
    assert.strictEqual(again.status, 401);

    // The linked account's own ticket, as a paired device's: not a Mini App's.
    const deviceTicket = yield* (yield* DeviceAuth).issueTicket(deviceId);
    const asDevice = yield* HttpClient.get(
      `${HTTP_PATHS.telegramMiniAppSocket}?ticket=${encodeURIComponent(deviceTicket.ticket)}`,
    );
    assert.strictEqual(asDevice.status, 401);
  }).pipe(Effect.scoped, Effect.provide(server)),
);

it.effect("refuses every request of the apps' socket", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const grant = yield* opened(bot.id, yield* initData(token));
    const socket = yield* rawSocket(grant.ticket);
    const tags = [...J3Rpcs.requests.keys()];
    for (const [index, tag] of tags.entries()) {
      yield* socket.send(
        JSON.stringify({ _tag: "Request", id: String(index + 1), tag, payload: {}, headers: [] }),
      );
    }
    const refused = new Set<string>();
    while (refused.size < tags.length) {
      const frame = yield* socket.next;
      for (const tag of tags) if (frame.includes(`Unknown request tag: ${tag}"`)) refused.add(tag);
    }
    assert.deepStrictEqual([...refused].sort(), [...tags].sort());
  }).pipe(Effect.scoped, Effect.provide(server)),
);

/** A frame of the panel as the socket sends it: its bot with whatever fields it has. */
const PanelChunk = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.TaggedStruct("Chunk", {
      values: Schema.Array(Schema.Struct({ bot: Schema.Record(Schema.String, Schema.Unknown) })),
    }),
  ),
);
const decodeFields = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));

it.effect("sends of its bot only what the panel shows", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const socket = yield* rawSocket((yield* opened(bot.id, yield* initData(token))).ticket);
    yield* socket.send(
      JSON.stringify({
        _tag: "Request",
        id: "1",
        tag: "miniApp.subscribe",
        payload: null,
        headers: [],
      }),
    );
    let sent = Option.none<Readonly<Record<string, unknown>>>();
    while (Option.isNone(sent)) {
      const frame = yield* socket.next;
      if (frame.includes('"_tag":"Exit"')) assert.fail(`the panel ended: ${frame}`);
      sent = Option.flatMap(PanelChunk(frame), (chunk) =>
        Option.fromNullishOr(chunk.values[0]?.bot),
      );
    }
    // Not its conversation (a suggested reply), its job, its model or its settings.
    assert.deepStrictEqual(Object.keys(sent.value).sort(), [
      "browser",
      "id",
      "profile",
      "state",
      "stoppable",
    ]);
    assert.deepStrictEqual(Object.keys(decodeFields(sent.value["profile"])).sort(), [
      "avatar",
      "name",
      "title",
    ]);
  }).pipe(Effect.scoped, Effect.provide(server)),
);

it.effect("acts only on its own bot's routines and apps", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const otto = yield* createBot("Otto");
    const own = yield* appBy(bot.id);
    const others: BotAppId = yield* appBy(otto.id);
    const routines = yield* Routines;
    const operator = { _tag: "operator" } as const;
    const draft = {
      name: "Morning check",
      instruction: "Tell me what changed.",
      trigger: { _tag: "schedule", cron: "0 9 * * *", timeZone: "UTC" },
    } as const;
    const lias = yield* routines.create({
      commandId: command(),
      botId: bot.id,
      draft,
      author: operator,
    });
    const ottos = yield* routines.create({
      commandId: command(),
      botId: otto.id,
      draft,
      author: operator,
    });

    const client = yield* miniAppClient((yield* opened(bot.id, yield* initData(token))).ticket);
    const panel = Option.getOrThrow(yield* Stream.runHead(client["miniApp.subscribe"]()));
    assert.deepStrictEqual(
      panel.apps.map((app) => app.id),
      [own],
    );
    assert.deepStrictEqual(
      panel.routines.map((routine) => routine.id),
      [lias.id],
    );

    assert.strictEqual((yield* client["miniApp.app.open"]({ appId: own })).app.id, own);
    assert.strictEqual(
      failureTag(yield* Effect.exit(client["miniApp.app.open"]({ appId: others }))),
      "NotFound",
    );
    assert.strictEqual(
      failureTag(
        yield* Effect.exit(
          Stream.runHead(client["miniApp.app.data.subscribe"]({ appId: others, after: null })),
        ),
      ),
      "NotFound",
    );
    assert.strictEqual(
      failureTag(
        yield* Effect.exit(
          client["miniApp.app.data.write"]({
            commandId: command(),
            appId: others,
            version: 1,
            ops: [{ op: "create", collection: "items", fields: { name: "Milk" } }],
          }),
        ),
      ),
      "NotFound",
    );
    assert.deepStrictEqual((yield* (yield* AppData).snapshot(others)).records, []);

    const paused = yield* client["miniApp.setRoutine"]({
      commandId: command(),
      routineId: lias.id,
      enabled: false,
    });
    assert.isFalse(paused.enabled);
    assert.strictEqual(
      failureTag(
        yield* Effect.exit(
          client["miniApp.setRoutine"]({
            commandId: command(),
            routineId: ottos.id,
            enabled: false,
          }),
        ),
      ),
      "NotFound",
    );
    const ottoRoutine = (yield* routines.list(otto.id)).find((each) => each.id === ottos.id);
    assert.isTrue(ottoRoutine?.enabled);
  }).pipe(Effect.scoped, Effect.provide(server)),
);

it.effect("closes the session's socket once its bot is taken off Telegram", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const socket = yield* rawSocket((yield* opened(bot.id, yield* initData(token))).ticket);
    yield* (yield* Telegram).removeBot(bot.id);
    yield* Fiber.join(socket.closed).pipe(Effect.timeout("5 seconds"));
    // Telegram's initData still holds for the hour, but the bot is no longer there.
    assert.strictEqual(yield* statusOfOpen(bot.id, yield* initData(token)), 401);
  }).pipe(Effect.scoped, Effect.provide(server)),
);

it.effect("closes the session's socket once its bot is deleted", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const socket = yield* rawSocket((yield* opened(bot.id, yield* initData(token))).ticket);
    yield* (yield* Bots).remove({ commandId: command(), botId: bot.id, deleteFiles: true });
    yield* Fiber.join(socket.closed).pipe(Effect.timeout("5 seconds"));
    const status = yield* (yield* Telegram).status.pipe(Stream.runHead);
    assert.deepStrictEqual(
      Option.map(status, (each) => each.bots.map((row) => row.botId)),
      Option.some([]),
    );
  }).pipe(Effect.scoped, Effect.provide(server)),
);

it.effect("closes the session's socket once the hour of what Telegram opened it with is over", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const lately = yield* initData(token, { ago: Duration.minutes(59) });
    const socket = yield* rawSocket((yield* opened(bot.id, lately)).ticket);
    yield* TestClock.adjust("2 minutes");
    yield* Fiber.join(socket.closed).pipe(Effect.timeout("5 seconds"));
  }).pipe(
    Effect.scoped,
    Effect.provide(server),
    // A page opened an hour before needs a clock past its start: set before the server starts.
    (test) => Effect.andThen(TestClock.setTime(Date.UTC(2026, 10, 30, 9)), test),
  ),
);

it.effect("ends a session once the account that opened it is unlinked", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const miniApps = yield* MiniApps;
    const grant = yield* opened(bot.id, yield* initData(token));
    const session = yield* miniApps.authenticate(grant.ticket);
    const ended = yield* Effect.forkScoped(miniApps.ended(session));
    yield* (yield* Telegram).unlink;
    yield* Fiber.join(ended).pipe(Effect.timeout("5 seconds"));
  }).pipe(Effect.scoped, Effect.provide(server)),
);
