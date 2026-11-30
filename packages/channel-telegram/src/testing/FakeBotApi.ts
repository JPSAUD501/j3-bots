// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- A fake Bot API for tests, on Node's own HTTP server on loopback, whose long poll waits on a timer, whose messages carry the wall clock's time, and which counts a widget's size with Node's zlib.
import * as Effect from "effect/Effect";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { deflateSync } from "node:zlib";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// A stand-in for the Bot API, for tests: an HTTP server on loopback that
// answers the methods J3 Bots calls the way the reference says Telegram does
// (Bot API 10.5), keeps what was sent where a test can read it, and lets a
// test play the person: send a message, tap a button or a widget, create a
// managed bot, stop a draft. No real token is ever needed: the fake makes its own.

export interface FakeUser {
  readonly id: number;
  readonly is_bot: boolean;
  readonly first_name: string;
  readonly username?: string;
  readonly language_code?: string;
}

/** A call the fake answered: which bot, which method, and what it was sent. */
export interface FakeCall {
  readonly botId: number;
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
  /** For an upload: the file's name, type and size. */
  readonly file?: { readonly name: string; readonly type: string; readonly size: number };
}

/** A message a bot sent and still has, as the fake keeps it. */
export interface FakeMessage {
  readonly message_id: number;
  readonly chatId: number;
  text: string;
  entities: ReadonlyArray<unknown>;
  replyMarkup: unknown;
  readonly kind: "text" | "photo" | "document" | "voice" | "widget";
  reaction: string | null;
  /** A widget's code, which never changes, and its chat state; null for other kinds. */
  readonly html: string | null;
  chatData: string | null;
  readonly allowQueries: boolean;
}

interface FakeBot {
  readonly user: FakeUser;
  readonly token: string;
  canManageBots: boolean;
  /** Telegram takes `setMySettings(can_manage_bots)` from it, yet leaves management off. */
  readonly keepsManagementOff: boolean;
  /** The bot that manages this one, and who owns it. */
  readonly manager: { readonly botId: number; readonly owner: FakeUser } | null;
  accessRestricted: boolean;
  revoked: boolean;
  webhook: string;
  nextUpdateId: number;
  nextMessageId: number;
  readonly updates: Array<{ readonly update_id: number; readonly [kind: string]: unknown }>;
  readonly messages: Map<number, FakeMessage>;
  /** People who blocked the bot. */
  readonly blockedBy: Set<number>;
  waiting: Array<() => void>;
}

/** Where a widget's query comes from, when not the message's own chat. */
export interface FakeQueryPlace {
  readonly chat?: { readonly id: number; readonly type: string } | null;
  readonly withoutMessage?: boolean;
}

/** A refusal the next call of a method gets, as Telegram words one. */
export interface FakeRefusal {
  readonly code: number;
  readonly description: string;
  readonly retryAfter?: number;
  /** Only this bot's call, when another bot calls the same method too. */
  readonly token?: string;
}

export interface FakeBotApi {
  /** Where the fake serves, for `layerAt`. */
  readonly origin: string;
  /**
   * A bot made by hand in BotFather; `canManageBots` turns on its management
   * mode, which `setMySettings` turns on too, unless `keepsManagementOff`.
   */
  readonly createBot: (input: {
    readonly username: string;
    readonly name: string;
    readonly canManageBots?: boolean;
    readonly keepsManagementOff?: boolean;
  }) => { readonly token: string; readonly user: FakeUser };
  /**
   * The person `owner` confirms the creation of a bot managed by `managerToken`:
   * the manager gets a `managed_bot` update and a message saying so.
   */
  readonly createManagedBot: (
    managerToken: string,
    owner: FakeUser,
    input: { readonly username: string; readonly name: string },
  ) => { readonly token: string; readonly user: FakeUser };
  /**
   * A person sends the bot a message of `content`, the fields beside its id,
   * sender, chat and date: a voice message, a forward. Returns the message as
   * Telegram gives it.
   */
  readonly sendMessage: (
    token: string,
    from: FakeUser,
    content: Readonly<Record<string, unknown>>,
  ) => Record<string, unknown>;
  /** A person writes to the bot. Returns the message as Telegram gives it. */
  readonly sendText: (
    token: string,
    from: FakeUser,
    text: string,
    extra?: Readonly<Record<string, unknown>>,
  ) => Record<string, unknown>;
  /** Any update, as given, to the bot with `token`. Returns its id. */
  readonly pushUpdate: (token: string, update: Readonly<Record<string, unknown>>) => number;
  /**
   * A person's widget in the bot's message `messageId` asks the bot `data`,
   * on a tap or while on screen. Returns the query's id. It comes from the
   * message's chat, or from `where` says: another chat, as a forwarded
   * widget's, or none, and no message, as an inline one's.
   */
  readonly widgetQuery: (
    token: string,
    from: FakeUser,
    messageId: number,
    data: string,
    where?: FakeQueryPlace,
  ) => string;
  /** The answers given to widgets' queries, by the query's id. */
  readonly widgetAnswers: () => ReadonlyMap<string, string | null>;
  /** A person taps a button with `data` under the bot's message `messageId`. Returns the query's id. */
  readonly tap: (token: string, from: FakeUser, messageId: number, data: string) => string;
  /**
   * A file Telegram keeps, which `getFile` and the download find by its id;
   * served `withoutLength`, in pieces with no Content-Length, when asked.
   */
  readonly addFile: (
    bytes: Uint8Array,
    options?: { readonly withoutLength?: boolean },
  ) => {
    readonly file_id: string;
    readonly file_unique_id: string;
  };
  /** The next call to `method` fails as `refusal` says. */
  readonly refuseNext: (method: string, refusal: FakeRefusal) => void;
  /**
   * The next call to `method` does what it does, telling whom it tells, but
   * its answer waits until `release`: what the caller does meanwhile meets
   * what Telegram did.
   */
  readonly holdNext: (method: string) => { readonly release: () => void };
  /** The token stops working, as after a revocation: every call answers 401. */
  readonly revoke: (token: string) => void;
  /** The person blocks the bot: sending to them answers 403, and the bot is told. */
  readonly block: (token: string, user: FakeUser) => void;
  /** The person unblocks the bot, which is told. */
  readonly unblock: (token: string, user: FakeUser) => void;
  /**
   * The owner of a managed bot changes its token, as in BotFather: the old
   * one stops working, and the manager gets a `managed_bot` update. Returns
   * the new token.
   */
  readonly changeManagedToken: (token: string) => string;
  /** Every call so far, in order. */
  readonly calls: () => ReadonlyArray<FakeCall>;
  /** Waits for the `n`th call (from 1) to `method` by any bot, and answers it. */
  readonly awaitCall: (method: string, n?: number) => Effect.Effect<FakeCall>;
  /** The messages a bot sent and keeps, in order. */
  readonly messages: (token: string) => ReadonlyArray<FakeMessage>;
  /** A bot's token by its id: a managed bot's comes only from `getManagedBotToken`. */
  readonly tokenOf: (botId: number) => string;
}

/** Answers held until a test releases them (`holdNext`). */
const heldUntil = new WeakMap<ServerResponse, Promise<void>>();

const json = (response: ServerResponse, status: number, body: unknown) => {
  const answer = () => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const held = heldUntil.get(response);
  if (held === undefined) answer();
  else void held.then(answer);
};

const ok = (response: ServerResponse, result: unknown) => json(response, 200, { ok: true, result });

const refuse = (response: ServerResponse, code: number, description: string, retryAfter?: number) =>
  json(response, code, {
    ok: false,
    error_code: code,
    description,
    ...(retryAfter === undefined ? {} : { parameters: { retry_after: retryAfter } }),
  });

const decodeParams = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));

/** The body of a request as parameters: JSON, or a form whose non-file fields hold text or JSON. */
const readParams = async (request: IncomingMessage) => {
  const chunks: Array<Buffer> = [];
  for await (const chunk of request) {
    const piece: unknown = chunk;
    if (Buffer.isBuffer(piece)) chunks.push(piece);
    else if (typeof piece === "string") chunks.push(Buffer.from(piece, "utf8"));
  }
  const body = Buffer.concat(chunks);
  const type = request.headers["content-type"] ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await new Request("http://fake/", {
      method: "POST",
      headers: { "content-type": type },
      body,
    }).formData();
    const params: Record<string, unknown> = {};
    let file: FakeCall["file"];
    for (const [key, value] of form.entries()) {
      if (typeof value === "string") {
        try {
          params[key] = /^[[{]/.test(value) ? JSON.parse(value) : value;
        } catch {
          params[key] = value;
        }
      } else {
        file = { name: value.name, type: value.type, size: value.size };
        params[key] = `<file ${value.name}>`;
      }
    }
    return { params, file };
  }
  const text = body.toString("utf8");
  const parsed: unknown = text === "" ? {} : JSON.parse(text);
  return {
    params: Option.getOrElse(decodeParams(parsed), (): Readonly<Record<string, unknown>> => ({})),
    file: undefined,
  };
};

const numberOf = (value: unknown): number => (typeof value === "number" ? value : Number(value));

/** A fake Bot API on a loopback port, closed with its scope. */
export const make: Effect.Effect<FakeBotApi, never, import("effect/Scope").Scope> = Effect.gen(
  function* () {
    const bots = new Map<number, FakeBot>();
    const byToken = new Map<string, FakeBot>();
    const files = new Map<
      string,
      { readonly path: string; readonly bytes: Uint8Array; readonly withoutLength: boolean }
    >();
    const refusals = new Map<string, Array<FakeRefusal>>();
    const holds = new Map<string, Array<Promise<void>>>();
    const calls: Array<FakeCall> = [];
    let callWaiters: Array<{ method: string; n: number; resolve: (call: FakeCall) => void }> = [];
    let nextBotId = 7_000_000_001;
    let nextUserIdForFiles = 1;
    let nextQueryId = 1;
    /** Widget queries asked and not yet answered, and the answers given. */
    const openQueries = new Set<string>();
    const answers = new Map<string, string | null>();
    const now = () => Math.floor(Date.now() / 1000);

    const tokenFor = (id: number) => `${id}:FAKE${"x".repeat(31)}${id.toString(36)}`;

    const addBot = (
      input: {
        readonly username: string;
        readonly name: string;
        readonly canManageBots?: boolean;
        readonly keepsManagementOff?: boolean;
      },
      manager: FakeBot["manager"],
    ): FakeBot => {
      const id = nextBotId++;
      const bot: FakeBot = {
        user: { id, is_bot: true, first_name: input.name, username: input.username },
        token: tokenFor(id),
        canManageBots: input.canManageBots === true,
        keepsManagementOff: input.keepsManagementOff === true,
        manager,
        accessRestricted: false,
        revoked: false,
        webhook: "",
        nextUpdateId: 100,
        nextMessageId: 1,
        updates: [],
        messages: new Map(),
        blockedBy: new Set(),
        waiting: [],
      };
      bots.set(id, bot);
      byToken.set(bot.token, bot);
      return bot;
    };

    const botOf = (token: string): FakeBot => {
      const bot = byToken.get(token);
      if (bot === undefined) throw new Error("No such fake bot");
      return bot;
    };

    const wake = (bot: FakeBot) => {
      const waiting = bot.waiting;
      bot.waiting = [];
      for (const each of waiting) each();
    };

    const pushUpdate = (token: string, update: Readonly<Record<string, unknown>>) => {
      const bot = botOf(token);
      const update_id = bot.nextUpdateId++;
      bot.updates.push({ update_id, ...update });
      wake(bot);
      return update_id;
    };

    /**
     * A managed bot's token replaced, by its owner in BotFather or by its
     * manager: the old one answers 401 from now on, and the manager gets a
     * `managed_bot` update, as Telegram sends for a token update.
     */
    const replaceToken = (bot: FakeBot, suffix: string): FakeBot => {
      if (bot.manager === null) throw new Error("Only a managed bot's token is replaced");
      const changed: FakeBot = { ...bot, token: `${bot.token}${suffix}`, waiting: [] };
      byToken.set(changed.token, changed);
      bots.set(changed.user.id, changed);
      bot.revoked = true;
      wake(bot);
      const manager = bots.get(bot.manager.botId);
      if (manager !== undefined) {
        pushUpdate(manager.token, { managed_bot: { user: bot.manager.owner, bot: bot.user } });
      }
      return changed;
    };

    const sendMessage = (
      token: string,
      from: FakeUser,
      content: Readonly<Record<string, unknown>>,
    ) => {
      const bot = botOf(token);
      const message = {
        message_id: bot.nextMessageId++,
        from,
        chat: privateChat(from),
        date: now(),
        ...content,
      };
      pushUpdate(token, { message });
      return message;
    };

    /** The bot's status in the person's chat changed, which only a block or an unblock does there. */
    const memberUpdate = (token: string, user: FakeUser, before: string, after: string) => {
      const bot = botOf(token);
      pushUpdate(token, {
        my_chat_member: {
          chat: privateChat(user),
          from: user,
          date: now(),
          old_chat_member: { status: before, user: bot.user },
          new_chat_member: { status: after, user: bot.user },
        },
      });
    };

    const privateChat = (user: FakeUser) => ({
      id: user.id,
      type: "private",
      first_name: user.first_name,
      ...(user.username === undefined ? {} : { username: user.username }),
    });

    const record = (call: FakeCall) => {
      calls.push(call);
      const count = calls.filter((c) => c.method === call.method).length;
      const ready = callWaiters.filter((w) => w.method === call.method && w.n === count);
      callWaiters = callWaiters.filter((w) => !ready.includes(w));
      for (const waiter of ready) waiter.resolve(call);
    };

    const sendOf = (
      bot: FakeBot,
      chatId: number,
      kind: FakeMessage["kind"],
      params: Readonly<Record<string, unknown>>,
    ) => {
      const message: FakeMessage = {
        message_id: bot.nextMessageId++,
        chatId,
        text: String(params["text"] ?? params["caption"] ?? ""),
        entities: Array.isArray(params["entities"]) ? params["entities"] : [],
        replyMarkup: params["reply_markup"] ?? null,
        kind,
        reaction: null,
        html: kind === "widget" ? String(params["html"] ?? "") : null,
        chatData: kind === "widget" ? String(params["chat_data"] ?? "") : null,
        allowQueries: params["allow_queries"] === true,
      };
      bot.messages.set(message.message_id, message);
      return {
        message_id: message.message_id,
        from: bot.user,
        chat: { id: chatId, type: "private" },
        date: now(),
        ...(kind === "text" ? { text: message.text } : { caption: message.text }),
      };
    };

    const handle = async (
      bot: FakeBot,
      method: string,
      request: IncomingMessage,
      response: ServerResponse,
    ) => {
      const { params, file } = await readParams(request);
      if (bot.revoked) return refuse(response, 401, "Unauthorized");
      const queued = refusals.get(method) ?? [];
      const at = queued.findIndex((each) => each.token === undefined || each.token === bot.token);
      const planned = at < 0 ? undefined : queued.splice(at, 1)[0];
      const held = holds.get(method)?.shift();
      if (held !== undefined) heldUntil.set(response, held);
      record({ botId: bot.user.id, method, params, ...(file === undefined ? {} : { file }) });
      if (planned !== undefined) {
        return refuse(response, planned.code, planned.description, planned.retryAfter);
      }
      const chatId = numberOf(params["chat_id"]);
      if ("chat_id" in params && bot.blockedBy.has(chatId)) {
        return refuse(response, 403, "Forbidden: bot was blocked by the user");
      }
      const message = (): FakeMessage | undefined =>
        bot.messages.get(numberOf(params["message_id"]));
      switch (method) {
        case "getMe":
          return ok(response, {
            ...bot.user,
            can_join_groups: false,
            can_read_all_group_messages: false,
            supports_inline_queries: false,
            can_manage_bots: bot.canManageBots,
          });
        case "getUpdates": {
          const offset = numberOf(params["offset"] ?? 0);
          const timeout = numberOf(params["timeout"] ?? 0);
          if (bot.webhook !== "")
            return refuse(
              response,
              409,
              "Conflict: can't use getUpdates method while webhook is active",
            );
          // Confirmed updates go.
          while (bot.updates.length > 0 && (bot.updates[0]?.update_id ?? 0) < offset)
            bot.updates.shift();
          if (bot.updates.length === 0 && timeout > 0) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, timeout * 1000);
              bot.waiting.push(() => {
                clearTimeout(timer);
                resolve();
              });
              request.once("close", () => {
                clearTimeout(timer);
                resolve();
              });
            });
          }
          // A token revoked while the request waited is refused, as Telegram does.
          if (bot.revoked) return refuse(response, 401, "Unauthorized");
          return ok(response, bot.updates.slice(0, numberOf(params["limit"] ?? 100)));
        }
        case "deleteWebhook":
          bot.webhook = "";
          return ok(response, true);
        case "getWebhookInfo":
          return ok(response, {
            url: bot.webhook,
            has_custom_certificate: false,
            pending_update_count: 0,
          });
        case "sendMessage":
          return ok(response, sendOf(bot, chatId, "text", params));
        case "sendPhoto":
          return ok(response, sendOf(bot, chatId, "photo", params));
        case "sendDocument":
          return ok(response, sendOf(bot, chatId, "document", params));
        case "sendVoice":
          return ok(response, sendOf(bot, chatId, "voice", params));
        case "sendWidget": {
          // As Telegram checks a widget (sendWidget; Widgets, "Limits").
          const html = Buffer.from(String(params["html"] ?? ""), "utf8");
          if (html.byteLength === 0 || html.byteLength > 32_768) {
            return refuse(response, 400, "Bad Request: INPUT_MEDIA_WIDGET_TOO_LARGE");
          }
          if (deflateSync(html, { level: 9 }).byteLength > 4_096) {
            return refuse(response, 400, "Bad Request: INPUT_MEDIA_WIDGET_TOO_LARGE");
          }
          if (Buffer.byteLength(String(params["chat_data"] ?? ""), "utf8") > 1_024) {
            return refuse(response, 400, "Bad Request: INPUT_MEDIA_WIDGET_DATA_TOO_LARGE");
          }
          return ok(response, sendOf(bot, chatId, "widget", params));
        }
        case "answerWidgetQuery": {
          const id = String(params["widget_query_id"] ?? "");
          if (!openQueries.delete(id)) {
            return refuse(
              response,
              400,
              "Bad Request: query is too old and response timeout expired or query ID is invalid",
            );
          }
          const data = params["data"];
          if (typeof data === "string" && Buffer.byteLength(data, "utf8") > 1_024) {
            openQueries.add(id);
            return refuse(response, 400, "Bad Request: WIDGET_RESULT_TOO_LARGE");
          }
          answers.set(id, typeof data === "string" ? data : null);
          return ok(response, true);
        }
        case "editMessageWidgetData": {
          const kept = message();
          if (kept === undefined || kept.kind !== "widget") {
            return refuse(response, 400, "Bad Request: message to edit not found");
          }
          const data = params["chat_data"];
          if (typeof data !== "string" || data === kept.chatData) {
            return refuse(response, 400, "Bad Request: message is not modified");
          }
          if (Buffer.byteLength(data, "utf8") > 1_024) {
            return refuse(response, 400, "Bad Request: WIDGET_DATA_TOO_LARGE");
          }
          kept.chatData = data;
          return ok(response, true);
        }
        case "editMessageText": {
          const kept = message();
          if (kept === undefined)
            return refuse(response, 400, "Bad Request: message to edit not found");
          const text = String(params["text"] ?? "");
          const markup = params["reply_markup"] ?? null;
          if (kept.text === text && JSON.stringify(kept.replyMarkup) === JSON.stringify(markup)) {
            return refuse(response, 400, "Bad Request: message is not modified");
          }
          kept.text = text;
          kept.entities = Array.isArray(params["entities"]) ? params["entities"] : [];
          kept.replyMarkup = markup;
          return ok(response, {
            message_id: kept.message_id,
            chat: { id: kept.chatId, type: "private" },
            date: now(),
            text,
          });
        }
        case "editMessageReplyMarkup": {
          const kept = message();
          if (kept === undefined)
            return refuse(response, 400, "Bad Request: message to edit not found");
          kept.replyMarkup = params["reply_markup"] ?? null;
          return ok(response, {
            message_id: kept.message_id,
            chat: { id: kept.chatId, type: "private" },
            date: now(),
            text: kept.text,
          });
        }
        case "deleteMessage":
          if (!bot.messages.delete(numberOf(params["message_id"]))) {
            return refuse(response, 400, "Bad Request: message to delete not found");
          }
          return ok(response, true);
        case "setMessageReaction": {
          const kept = message();
          if (kept === undefined)
            return refuse(response, 400, "Bad Request: message to react not found");
          const reaction = params["reaction"];
          const first = Array.isArray(reaction)
            ? (reaction[0] as { emoji?: unknown } | undefined)
            : undefined;
          kept.reaction = typeof first?.emoji === "string" ? first.emoji : null;
          return ok(response, true);
        }
        case "getFile": {
          const kept = files.get(String(params["file_id"]));
          if (kept === undefined) return refuse(response, 400, "Bad Request: invalid file_id");
          return ok(response, {
            file_id: String(params["file_id"]),
            file_unique_id: `u${String(params["file_id"])}`,
            file_size: kept.bytes.byteLength,
            file_path: kept.path,
          });
        }
        case "getManagedBotToken":
        case "replaceManagedBotToken": {
          const managed = bots.get(numberOf(params["user_id"]));
          if (managed === undefined || managed.manager?.botId !== bot.user.id) {
            return refuse(response, 400, "Bad Request: bot not found");
          }
          if (method === "replaceManagedBotToken") {
            return ok(response, replaceToken(managed, "r").token);
          }
          return ok(response, managed.token);
        }
        case "setManagedBotAccessSettings": {
          const managed = bots.get(numberOf(params["user_id"]));
          if (managed === undefined || managed.manager?.botId !== bot.user.id) {
            return refuse(response, 400, "Bad Request: bot not found");
          }
          managed.accessRestricted = params["is_access_restricted"] === true;
          return ok(response, true);
        }
        case "sendMessageDraft":
        case "sendChatAction":
        case "answerCallbackQuery":
        case "setMyName":
        case "setMyShortDescription":
        case "setMyDescription":
        case "setMySettings": {
          const manages = params["can_manage_bots"];
          if (typeof manages === "boolean" && !bot.keepsManagementOff) bot.canManageBots = manages;
          return ok(response, true);
        }
        case "setMyCommands":
        case "setMyProfilePhoto":
        case "setChatMenuButton":
          return ok(response, true);
        default:
          return refuse(response, 404, "Not Found: method not found");
      }
    };

    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://fake");
      const file = /^\/file\/bot([^/]+)\/(.+)$/.exec(url.pathname);
      if (file !== null) {
        const bot = byToken.get(file[1] ?? "");
        if (bot === undefined || bot.revoked) return refuse(response, 401, "Unauthorized");
        const kept = [...files.values()].find((f) => f.path === file[2]);
        if (kept === undefined) return refuse(response, 404, "Not Found");
        if (kept.withoutLength) {
          // Chunked, as a server that does not say the length sends it.
          response.writeHead(200);
          for (let at = 0; at < kept.bytes.byteLength; at += 2)
            response.write(Buffer.from(kept.bytes.subarray(at, at + 2)));
          return response.end();
        }
        response.writeHead(200, { "content-length": String(kept.bytes.byteLength) });
        return response.end(Buffer.from(kept.bytes));
      }
      const call = /^\/bot([^/]+)\/(\w+)$/.exec(url.pathname);
      const bot = call === null ? undefined : byToken.get(call[1] ?? "");
      if (call === null || bot === undefined) return refuse(response, 401, "Unauthorized");
      handle(bot, call[2] ?? "", request, response).catch(() =>
        refuse(response, 500, "Internal Server Error"),
      );
    });
    yield* Effect.acquireRelease(
      Effect.callback<void>((resume) => {
        server.listen(0, "127.0.0.1", () => resume(Effect.void));
      }),
      () =>
        Effect.callback<void>((resume) => {
          server.closeAllConnections();
          server.close(() => resume(Effect.void));
        }),
    );
    const address = server.address();
    if (address === null || typeof address === "string") {
      return yield* Effect.die("The fake Bot API listens on no port");
    }
    const { port } = address;

    return {
      origin: `http://127.0.0.1:${port}`,
      createBot: (input) => {
        const bot = addBot(input, null);
        return { token: bot.token, user: bot.user };
      },
      createManagedBot: (managerToken, owner, input) => {
        const manager = botOf(managerToken);
        const bot = addBot(input, { botId: manager.user.id, owner });
        pushUpdate(managerToken, { managed_bot: { user: owner, bot: bot.user } });
        return { token: bot.token, user: bot.user };
      },
      sendMessage,
      sendText: (token, from, text, extra = {}) => sendMessage(token, from, { text, ...extra }),
      pushUpdate,
      widgetQuery: (token, from, messageId, data, where = {}) => {
        const bot = botOf(token);
        const id = `w${nextQueryId++}`;
        const kept = bot.messages.get(messageId);
        const chat =
          where.chat === undefined ? { id: kept?.chatId ?? from.id, type: "private" } : where.chat;
        openQueries.add(id);
        pushUpdate(token, {
          widget_query: {
            id,
            from,
            ...(chat === null ? {} : { chat }),
            ...(where.withoutMessage === true ? {} : { message_id: messageId }),
            chat_instance: "fake",
            type: { type: "data" },
            data,
          },
        });
        return id;
      },
      widgetAnswers: () => new Map(answers),
      tap: (token, from, messageId, data) => {
        const bot = botOf(token);
        const id = `q${nextQueryId++}`;
        const kept = bot.messages.get(messageId);
        pushUpdate(token, {
          callback_query: {
            id,
            from,
            chat_instance: "fake",
            data,
            message: {
              message_id: messageId,
              chat: { id: kept?.chatId ?? from.id, type: "private" },
              date: now(),
            },
          },
        });
        return id;
      },
      addFile: (bytes, options = {}) => {
        const id = `file${nextUserIdForFiles++}`;
        files.set(id, {
          path: `files/${id}`,
          bytes,
          withoutLength: options.withoutLength === true,
        });
        return { file_id: id, file_unique_id: `u${id}` };
      },
      refuseNext: (method, refusal) => {
        const planned = refusals.get(method) ?? [];
        planned.push(refusal);
        refusals.set(method, planned);
      },
      holdNext: (method) => {
        let release = () => {};
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        holds.set(method, [...(holds.get(method) ?? []), held]);
        return { release };
      },
      revoke: (token) => {
        const bot = botOf(token);
        bot.revoked = true;
        wake(bot);
      },
      block: (token, user) => {
        botOf(token).blockedBy.add(user.id);
        memberUpdate(token, user, "member", "kicked");
      },
      unblock: (token, user) => {
        botOf(token).blockedBy.delete(user.id);
        memberUpdate(token, user, "kicked", "member");
      },
      changeManagedToken: (token) => replaceToken(botOf(token), "c").token,
      calls: () => [...calls],
      awaitCall: (method, n = 1) =>
        Effect.callback<FakeCall>((resume) => {
          const done = calls.filter((c) => c.method === method)[n - 1];
          if (done !== undefined) return resume(Effect.succeed(done));
          callWaiters.push({ method, n, resolve: (call) => resume(Effect.succeed(call)) });
        }),
      messages: (token) => [...botOf(token).messages.values()],
      tokenOf: (botId) => {
        const bot = bots.get(botId);
        if (bot === undefined) throw new Error("No such fake bot");
        return bot.token;
      },
    } satisfies FakeBotApi;
  },
);
