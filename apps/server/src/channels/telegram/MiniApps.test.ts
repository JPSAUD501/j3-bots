// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { assert, it } from "@effect/vitest";
import { type BotToken, parseBotToken } from "@j3-bots/channel-telegram";
import { makeWebAppSigner, type WebAppSigner } from "@j3-bots/channel-telegram/testing";
import {
  BROWSER_CLOSE_CODES,
  type BotAppId,
  type BotId,
  type BrowserTabRef,
  type ConnectorAppEntry,
  EntryOrder,
  HTTP_PATHS,
  J3Rpcs,
  MCP_APP_MIME_TYPE,
  MiniAppRpcs,
  type SecretDraft,
  SecretId,
  secretRequestFieldId,
  SiteOrigin,
  SocketTicketGrant,
} from "@j3-bots/contracts";
import type { SessionId, TurnId } from "@j3-bots/engine-t3";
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
import * as Redacted from "effect/Redacted";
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
import { Entries } from "../../entries/Entries.ts";
import * as Http from "../../http.ts";
import { Rooms } from "../../rooms/Rooms.ts";
import { Routines } from "../../routines/Routines.ts";
import { Secrets } from "../../secrets/Secrets.ts";
import * as Ports from "../../system/Ports.ts";
import { botOpens } from "../../testing/browser.ts";
import { fakeConnector, reachFakes } from "../../testing/connectors.ts";
import * as TestDomain from "../../testing/domain.ts";
import { onTelegram, person, statusWhere } from "../../testing/telegramAccount.ts";
import {
  awaitEntry,
  command,
  createBot,
  engineSession,
  nextTurn,
  sendToBot,
  turnEnded,
} from "../../testing/turns.ts";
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

/** The bot, in its running turn, calls `tool`: what the tool answers it. */
const callsInTurn = (sessionId: SessionId, turnId: TurnId, tool: string, input: Schema.Json) =>
  Effect.gen(function* () {
    yield* (yield* TestEngineControl).toolCall({ sessionId, turnId, tool, input, recorded: "now" });
    return yield* (yield* BotTools).call({
      requestId: `mini-app-call-${++calls}`,
      sessionId,
      tool,
      arguments: input,
    });
  });

/** The bot, woken by `text` from its operator in its own conversation: its session and turn. */
const workingOn = (botId: BotId, text: string) =>
  Effect.gen(function* () {
    const sessionId = yield* engineSession(botId);
    yield* sendToBot(botId, text);
    return { sessionId, turnId: yield* nextTurn(botId) };
  });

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

    const { sessionId, turnId } = yield* workingOn(botId, "Make us a shopping list.");
    yield* callsInTurn(sessionId, turnId, "publish_app", { slug: "shopping" });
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

it.effect("keeps a bot's last eight tickets, dropping the oldest for a ninth", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const data = yield* initData(token);
    const grants: Array<SocketTicketGrant> = [];
    for (let index = 0; index < 9; index++) grants.push(yield* opened(bot.id, data));
    const [oldest, next] = grants;
    if (oldest === undefined || next === undefined) return assert.fail("no tickets");
    const dropped = yield* HttpClient.get(
      `${HTTP_PATHS.telegramMiniAppSocket}?ticket=${encodeURIComponent(oldest.ticket)}`,
    );
    assert.strictEqual(dropped.status, 401);
    // The next still opens the socket.
    const panel = yield* Stream.runHead((yield* miniAppClient(next.ticket))["miniApp.subscribe"]());
    assert.isTrue(Option.isSome(panel));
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
    // Not its conversation (a suggested reply), its job, its model or its settings: only what
    // its face and its panel show.
    assert.deepStrictEqual(Object.keys(sent.value).sort(), [
      "browser",
      "id",
      "moment",
      "profile",
      "state",
      "stoppable",
      "stopping",
      "temperament",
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

const LOGIN_ASK = {
  name: "example-work",
  kind: "login",
  origin: "https://example.com/login",
  note: "To read the invoices on your Example account.",
};

const loginDraft: SecretDraft = {
  _tag: "login",
  origins: [SiteOrigin.make("https://example.com")],
  username: Redacted.make("username-value@example.com"),
  password: Redacted.make("login-password-value"),
  totp: null,
};

/** The bot asks its operator, in its own conversation, for a login: the card it waits on. */
const asksForLogin = (botId: BotId) =>
  Effect.gen(function* () {
    const { sessionId, turnId } = yield* workingOn(botId, "Find last month's invoice on Example.");
    yield* callsInTurn(sessionId, turnId, "ask_for_secret", LOGIN_ASK);
    return yield* awaitEntry(botId, "secret-ask");
  });

/** The bot, its mail's sign-in open in a tab of its own, asks its operator to sign in: the card. */
const asksToSignIn = (botId: BotId) =>
  Effect.gen(function* () {
    yield* botOpens(botId, "https://mail.example.com/signin");
    const { sessionId, turnId } = yield* workingOn(botId, "Has the invoice from Lena arrived?");
    yield* callsInTurn(sessionId, turnId, "request_browser_help", {
      reason: "login",
      note: "Sign in to your mail, so I can find the invoice.",
    });
    return yield* awaitEntry(botId, "browser-help");
  });

/** A request a test expects the server to refuse. */
type Refusable = Effect.Effect<unknown, { readonly _tag: string }>;

/** The tag of the failure `effect` ends with, or "success". */
const outcomeOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), failureTag);

it.effect("lists the cards its bot waits on in its own conversation, and answers only those", () =>
  Effect.gen(function* () {
    const { bot, token } = yield* onTelegram;
    const otto = yield* createBot("Otto");
    const lias = yield* asksForLogin(bot.id);
    const ottos = yield* asksForLogin(otto.id);

    const client = yield* miniAppClient((yield* opened(bot.id, yield* initData(token))).ticket);
    const panel = Option.getOrThrow(yield* Stream.runHead(client["miniApp.subscribe"]()));
    assert.deepStrictEqual(
      panel.waiting.map((card) => card.id),
      [lias.id],
    );

    // Lia's own card, as if it were in her Telegram conversation or in a room.
    const entries = yield* Entries;
    const { id: _id, order: _order, createdAt: _createdAt, ...card } = lias;
    const inTelegram = yield* entries.append({
      target: { _tag: "telegram", botId: bot.id },
      entry: card,
    });
    const room = yield* (yield* Rooms).create({
      commandId: command(),
      name: "Launch",
      members: [bot.id, otto.id],
    });
    const inRoom = yield* entries.append({
      target: { _tag: "room", roomId: room.id },
      entry: card,
    });

    const id = SecretId.make("sec_aaaaaaaaaaaaaaaa");
    const refusals: Readonly<Record<string, Refusable>> = {
      // Its own bot's card, in another conversation.
      inTelegram: client["miniApp.secretAsk.save"]({
        entryId: inTelegram.id,
        id,
        draft: loginDraft,
      }),
      inRoom: client["miniApp.secretAsk.decline"]({ commandId: command(), entryId: inRoom.id }),
      // Another bot's card.
      save: client["miniApp.secretAsk.save"]({ entryId: ottos.id, id, draft: loginDraft }),
      saveValues: client["miniApp.secretAsk.saveValues"]({
        entryId: ottos.id,
        values: [
          {
            field: secretRequestFieldId(0),
            id,
            value: Redacted.make("a-token-value"),
          },
        ],
      }),
      decline: client["miniApp.secretAsk.decline"]({ commandId: command(), entryId: ottos.id }),
      // Its own bot's card, as a card of another kind.
      provide: client["miniApp.secret.provide"]({
        entryId: lias.id,
        answer: { _tag: "provide", value: Redacted.make("a-token-value") },
      }),
      answer: client["miniApp.browserHelp.answer"]({
        commandId: command(),
        entryId: lias.id,
        outcome: "declined",
      }),
      view: client["miniApp.browserHelp.view"]({ entryId: lias.id }),
      // Not what its Telegram conversation shows.
      shown: client["miniApp.shown"]({ entryId: lias.id }),
    };
    for (const [name, refused] of Object.entries(refusals)) {
      assert.strictEqual(yield* outcomeOf(refused), "NotFound", name);
    }
    assert.deepStrictEqual(yield* (yield* Secrets).list, []);
    assert.strictEqual((yield* awaitEntry(otto.id, "secret-ask")).status._tag, "pending");

    // Saved from Telegram, it is the asking bot's alone.
    yield* client["miniApp.secretAsk.save"]({ entryId: lias.id, id, draft: loginDraft });
    const [saved, ...more] = yield* (yield* Secrets).list;
    assert.deepStrictEqual(more, []);
    assert.deepStrictEqual(saved?.access, { _tag: "bots", botIds: [bot.id] });
    const after = Option.getOrThrow(yield* Stream.runHead(client["miniApp.subscribe"]()));
    assert.deepStrictEqual(after.waiting, []);
  }).pipe(Effect.scoped, Effect.provide(server)),
);

/** What a Mini App's view of a tab received: a message, or the code it was closed with. */
type Viewed =
  | { readonly _tag: "message"; readonly gone: boolean }
  | { readonly _tag: "closed"; readonly code: number };

/** A Mini App's view of `ref` with `ticket`, open in the test's scope: what it receives, in order. */
const viewOf = (ticket: string, ref: BrowserTabRef) =>
  Effect.gen(function* () {
    const url = yield* socketUrl(HTTP_PATHS.telegramMiniAppBrowser, ticket);
    const socket = yield* Socket.makeWebSocket(`${url}&ref=${encodeURIComponent(ref)}`).pipe(
      Effect.provide(NodeSocket.layerWebSocketConstructor),
    );
    const reader = yield* socket.reader;
    const received = yield* Queue.unbounded<Viewed>();
    yield* Stream.fromEffectRepeat(reader.pull).pipe(
      Stream.flatMap((chunks) => Stream.fromIterable(chunks)),
      Stream.runForEach((chunk) =>
        Queue.offer(received, {
          _tag: "message",
          gone: typeof chunk === "string" && chunk.includes('"type":"gone"'),
        }),
      ),
      Effect.catch((error) =>
        Queue.offer(received, {
          _tag: "closed",
          code: error.reason._tag === "SocketCloseError" ? error.reason.code : 0,
        }),
      ),
      Effect.forkScoped,
    );
    return Queue.take(received);
  });

/** Waits until `next` gives the view's close. */
const closedView = (next: Effect.Effect<Viewed>) =>
  Effect.gen(function* () {
    while (true) {
      const viewed = yield* next;
      if (viewed._tag === "closed") return viewed.code;
    }
  });

it.effect(
  "shows the tab its bot waits on, and no other, with a ticket of its own, until the card closes",
  () =>
    Effect.gen(function* () {
      const { bot, token } = yield* onTelegram;
      const otto = yield* createBot("Otto");
      const lias = yield* asksToSignIn(bot.id);
      const ottos = yield* asksToSignIn(otto.id);
      const client = yield* miniAppClient((yield* opened(bot.id, yield* initData(token))).ticket);
      const view = client["miniApp.browserHelp.view"]({ entryId: lias.id });

      assert.strictEqual(
        yield* outcomeOf(client["miniApp.browserHelp.view"]({ entryId: ottos.id })),
        "NotFound",
      );
      assert.strictEqual(
        yield* outcomeOf(
          client["miniApp.browserHelp.answer"]({
            commandId: command(),
            entryId: ottos.id,
            outcome: "declined",
          }),
        ),
        "NotFound",
      );

      // A view's ticket opens no Mini App socket, and a Mini App socket's no view.
      const forSocket = yield* view;
      const onSocket = yield* HttpClient.get(
        `${HTTP_PATHS.telegramMiniAppSocket}?ticket=${encodeURIComponent(forSocket.ticket)}`,
      );
      assert.strictEqual(onSocket.status, 401);
      const socketTicket = yield* opened(bot.id, yield* initData(token));
      const onView = yield* HttpClient.get(
        `${HTTP_PATHS.telegramMiniAppBrowser}?ticket=${encodeURIComponent(socketTicket.ticket)}&ref=${encodeURIComponent(lias.tab)}`,
      );
      assert.strictEqual(onView.status, 401);

      // Another tab, even its own bot's, with a ticket for the card's.
      const elsewhere = yield* viewOf((yield* view).ticket, ottos.tab);
      assert.strictEqual(yield* closedView(elsewhere), BROWSER_CLOSE_CODES.invalid);

      const shown = yield* viewOf((yield* view).ticket, lias.tab);
      assert.deepStrictEqual(yield* shown, { _tag: "message", gone: false });
      yield* client["miniApp.browserHelp.answer"]({
        commandId: command(),
        entryId: lias.id,
        outcome: "declined",
      });
      yield* closedView(shown).pipe(Effect.timeout("5 seconds"));
      assert.strictEqual(yield* outcomeOf(view), "NotFound");
    }).pipe(Effect.scoped, Effect.provide(server)),
);

/** A shop's connector, whose `stock` opens an app. */
const shop = fakeConnector({
  name: "Wheelhouse",
  tools: [
    {
      name: "stock",
      inputSchema: { type: "object", properties: { model: { type: "string" } } },
      _meta: { ui: { resourceUri: "ui://wheelhouse/stock" } },
    },
  ],
  resources: (uri) =>
    uri === "ui://wheelhouse/stock"
      ? [{ uri, mimeType: MCP_APP_MIME_TYPE, text: "<p>Ridge 7: 2 in stock</p>" }]
      : undefined,
});

/** The connector apps the bot's Telegram conversation shows, oldest first. */
const telegramApps = (botId: BotId) =>
  Effect.gen(function* () {
    const page = yield* (yield* Entries).history({
      target: { _tag: "telegram", botId },
      before: EntryOrder.make(Number.MAX_SAFE_INTEGER),
      limit: 500,
    });
    return page.entries.filter(
      (entry): entry is ConnectorAppEntry => entry._tag === "connector-app",
    );
  });

it.effect(
  "opens and runs only the connector apps its bot's Telegram conversation shows",
  () =>
    Effect.gen(function* () {
      const connector = yield* shop;
      const { fake, hub, bot, token } = yield* onTelegram;
      const otto = yield* createBot("Otto");
      yield* (yield* Telegram).addBot(otto.id);
      const ottoToken = fake.createManagedBot(hub.token, person, {
        username: "otto_j3bot",
        name: "Otto",
      }).token;
      yield* statusWhere((status) => status.bots.some((one) => one.botId === otto.id));
      yield* connector.grant([bot.id, otto.id]);
      const stock = { model: "Ridge 7" };

      // Asked on Telegram, each bot shows the app there.
      const showsOnTelegram = (botId: BotId, botToken: string) =>
        Effect.gen(function* () {
          const sessionId = yield* engineSession(botId);
          fake.sendText(botToken, person, "Is the Ridge 7 in stock?");
          const turnId = yield* nextTurn(botId);
          yield* callsInTurn(sessionId, turnId, "wheelhouse__stock", stock);
          yield* callsInTurn(sessionId, turnId, "say", { text: "Two are in stock.", done: true });
          yield* (yield* TestEngineControl).finishTurn({
            sessionId,
            turnId,
            outcome: { _tag: "completed" },
          });
          yield* turnEnded(botId);
          const [shown] = yield* telegramApps(botId);
          return shown ?? assert.fail("the bot showed no app on Telegram");
        });
      const lias = yield* showsOnTelegram(bot.id, token);
      const ottos = yield* showsOnTelegram(otto.id, ottoToken);
      // Lia's own, in her conversation in the apps.
      const working = yield* workingOn(bot.id, "Is the Ridge 7 in stock?");
      yield* callsInTurn(working.sessionId, working.turnId, "wheelhouse__stock", stock);
      const liasInApp = yield* awaitEntry(bot.id, "connector-app");

      const client = yield* miniAppClient((yield* opened(bot.id, yield* initData(token))).ticket);
      assert.deepStrictEqual(yield* client["miniApp.shown"]({ entryId: lias.id }), {
        _tag: "connector-app",
        app: lias.app,
      });
      const view = yield* client["miniApp.connectorApp.open"]({ viewId: lias.app.viewId });
      assert.strictEqual(view.html, "<p>Ridge 7: 2 in stock</p>");

      // Each is refused: one of its own bot's in another conversation, and
      // one of another bot's in that bot's Telegram conversation.
      for (const [whose, entry] of [
        ["in the apps", liasInApp],
        ["another bot's", ottos],
      ] as const) {
        const { viewId } = entry.app;
        const refusals: Readonly<Record<string, Refusable>> = {
          shown: client["miniApp.shown"]({ entryId: entry.id }),
          open: client["miniApp.connectorApp.open"]({ viewId }),
          callTool: client["miniApp.connectorApp.callTool"]({
            viewId,
            name: "stock",
            arguments: stock,
            allowed: true,
          }),
          readResource: client["miniApp.connectorApp.readResource"]({
            viewId,
            uri: "ui://wheelhouse/stock",
          }),
          setContext: client["miniApp.connectorApp.setContext"]({
            viewId,
            context: { text: "Ridge 7 picked.", structured: null },
          }),
        };
        for (const [name, refused] of Object.entries(refusals)) {
          assert.strictEqual(yield* outcomeOf(refused), "NotFound", `${whose}: ${name}`);
        }
      }
      // Only the bots' own calls reached the shop.
      assert.strictEqual((yield* connector.calls).length, 3);
    }).pipe(Effect.scoped, Effect.provide(server.pipe(Layer.provide(reachFakes)))),
  // Its connector's secret is sealed in a vault, whose key takes a while to derive.
  20_000,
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
