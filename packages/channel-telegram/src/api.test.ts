// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { layerAt, reasonOf, TelegramApiFailed, TelegramBotApi } from "./api.ts";
import * as FakeBotApi from "./testing/FakeBotApi.ts";
import { parseBotToken, type BotToken } from "./token.ts";

const PERSON = { id: 4242, is_bot: false, first_name: "Ana" };

/** The fake, a bot on it, and the client pointed at it. */
const withFake = <A, E>(
  body: (input: {
    readonly fake: FakeBotApi.FakeBotApi;
    readonly token: BotToken;
    readonly api: typeof TelegramBotApi.Service;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fake = yield* FakeBotApi.make;
    const made = fake.createBot({ username: "ana_bot", name: "Ana's bot" });
    const token = parseBotToken(made.token);
    if (token === null) return yield* Effect.die("The fake's token does not read as one");
    const api = yield* Effect.service(TelegramBotApi).pipe(
      Effect.provide(layerAt(fake.origin).pipe(Layer.provide(FetchHttpClient.layer))),
    );
    return yield* body({ fake, token, api });
  }).pipe(Effect.scoped);

const failureOf = <A>(exit: Exit.Exit<A, TelegramApiFailed>) => {
  if (Exit.isSuccess(exit)) throw new Error("The call passed");
  const error = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  if (error === undefined) throw new Error("The call died");
  return error.error;
};

describe("reasonOf", () => {
  it("tells the refusals J3 Bots acts on apart", () => {
    assert.strictEqual(reasonOf(403, "Forbidden: bot was blocked by the user"), "blocked");
    assert.strictEqual(reasonOf(403, "Forbidden: user is deactivated"), "blocked");
    assert.strictEqual(reasonOf(403, "Forbidden: bot can't initiate conversation"), "forbidden");
    assert.strictEqual(reasonOf(400, "Bad Request: message is not modified"), "not-modified");
    assert.strictEqual(reasonOf(400, "Bad Request: message to edit not found"), "message-gone");
    assert.strictEqual(reasonOf(400, "Bad Request: file is too big"), "too-big");
    assert.strictEqual(reasonOf(400, "Bad Request: chat not found"), "bad-request");
    assert.strictEqual(reasonOf(502, "Bad Gateway"), "unavailable");
  });
});

describe("TelegramBotApi", () => {
  it.effect("reads getMe, with what the bot may do", () =>
    withFake(({ fake, token, api }) =>
      Effect.gen(function* () {
        const manager = parseBotToken(
          fake.createBot({ username: "hub_bot", name: "Hub", canManageBots: true }).token,
        );
        assert.isNotNull(manager);
        if (manager === null) return;
        assert.isFalse((yield* api.call(token, "getMe", {})).can_manage_bots);
        assert.isTrue((yield* api.call(manager, "getMe", {})).can_manage_bots);
      }),
    ),
  );

  it.effect("waits in a long poll until the person writes", () =>
    withFake(({ fake, token, api }) =>
      Effect.gen(function* () {
        const poll = yield* Effect.forkChild(api.call(token, "getUpdates", { timeout: 20 }));
        yield* fake.awaitCall("getUpdates");
        fake.sendText(Redacted.value(token), PERSON, "hello");
        const updates = yield* Fiber.join(poll);
        assert.strictEqual(updates.length, 1);
      }),
    ),
  );

  it.effect("gives the seconds to wait when Telegram limits the bot", () =>
    withFake(({ fake, token, api }) =>
      Effect.gen(function* () {
        fake.refuseNext("sendMessage", {
          code: 429,
          description: "Too Many Requests: retry after 7",
          retryAfter: 7,
        });
        const error = failureOf(
          yield* Effect.exit(api.call(token, "sendMessage", { chat_id: PERSON.id, text: "hi" })),
        );
        assert.strictEqual(error.reason, "rate-limited");
        assert.strictEqual(error.retryAfter, 7);
      }),
    ),
  );

  it.effect("fails a revoked token as unauthorized, and never says the token", () =>
    withFake(({ fake, token, api }) =>
      Effect.gen(function* () {
        fake.revoke(Redacted.value(token));
        const error = failureOf(yield* Effect.exit(api.call(token, "getMe", {})));
        assert.strictEqual(error.reason, "unauthorized");
        const secret = Redacted.value(token).split(":")[1] ?? "";
        assert.notInclude(JSON.stringify(error), secret);
        assert.notInclude(String(error), secret);
        assert.notInclude(String(error.stack), secret);
      }),
    ),
  );

  it.effect("sends a file as a form, with its parameters", () =>
    withFake(({ fake, token, api }) =>
      Effect.gen(function* () {
        const sent = yield* api.upload(
          token,
          "sendDocument",
          { chat_id: PERSON.id, caption: "the report", reply_parameters: { message_id: 3 } },
          { name: "report.pdf", type: "application/pdf", bytes: new Uint8Array(1200) },
        );
        assert.strictEqual(sent.caption, "the report");
        const call = fake.calls().find((c) => c.method === "sendDocument");
        assert.deepStrictEqual(call?.file, {
          name: "report.pdf",
          type: "application/pdf",
          size: 1200,
        });
        assert.deepStrictEqual(call?.params["reply_parameters"], { message_id: 3 });
      }),
    ),
  );

  it.effect("downloads a file, and refuses one past the limit before reading it", () =>
    withFake(({ fake, token, api }) =>
      Effect.gen(function* () {
        const { file_id } = fake.addFile(new Uint8Array([1, 2, 3, 4, 5]));
        const file = yield* api.call(token, "getFile", { file_id });
        const path = file.file_path ?? "";
        assert.deepStrictEqual([...(yield* api.download(token, path, 5))], [1, 2, 3, 4, 5]);
        const error = failureOf(yield* Effect.exit(api.download(token, path, 4)));
        assert.strictEqual(error.reason, "too-big");
      }),
    ),
  );

  it.effect("stops a download that does not say its length at the limit", () =>
    withFake(({ fake, token, api }) =>
      Effect.gen(function* () {
        const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
        const { file_id } = fake.addFile(bytes, { withoutLength: true });
        const path = (yield* api.call(token, "getFile", { file_id })).file_path ?? "";
        assert.deepStrictEqual([...(yield* api.download(token, path, 7))], [...bytes]);
        const error = failureOf(yield* Effect.exit(api.download(token, path, 4)));
        assert.strictEqual(error.reason, "too-big");
      }),
    ),
  );
});
