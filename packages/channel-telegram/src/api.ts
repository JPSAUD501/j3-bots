// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import {
  type MethodName,
  type ParamsOf,
  RESULTS,
  type ResultOf,
  type UploadName,
  type Uploads,
} from "./methods.ts";
import { Message } from "./schema.ts";
import type { BotToken } from "./token.ts";

// The Bot API over HTTPS (https://core.telegram.org/bots/api, "Making
// requests", **Read** at 10.5): one POST per method to
// `<origin>/bot<token>/<method>`, answered `{ ok, result }` or
// `{ ok: false, error_code, description, parameters }`, with the status of
// the error code. The token is in the path, so no request here is traced, no
// trace header leaves, no redirect is followed, and a failure carries only
// what kind it was: never the address, the answer's words or what was sent.

/** Where Telegram serves the Bot API. */
export const TELEGRAM_ORIGIN = "https://api.telegram.org";

/**
 * Why a call failed, in the terms J3 Bots acts on:
 * - `unauthorized`: the token no longer works (401), as after it was revoked.
 * - `blocked`: the person blocked the bot, or their account is gone (403).
 * - `forbidden`: any other refusal to act in that chat (403).
 * - `not-modified`: an edit that changes nothing (400), which is done already.
 * - `message-gone`: the message to edit, delete or react to is not there or
 *   can no longer be changed (400).
 * - `too-big`: a file past what a bot may send or download (400).
 * - `bad-request`: any other refusal of what was sent (400).
 * - `conflict`: another reader of the same bot's updates, or a webhook (409).
 * - `rate-limited`: too many messages; `retryAfter` seconds to wait (429).
 * - `unavailable`: no answer that reads as one: the network, a timeout, a
 *   5xx, a body that does not decode. The same call may pass later.
 */
export const TelegramFailureReason = Schema.Literals([
  "unauthorized",
  "blocked",
  "forbidden",
  "not-modified",
  "message-gone",
  "too-big",
  "bad-request",
  "conflict",
  "rate-limited",
  "unavailable",
]);
export type TelegramFailureReason = typeof TelegramFailureReason.Type;

export class TelegramApiFailed extends Schema.TaggedError<TelegramApiFailed>()(
  "TelegramApiFailed",
  {
    method: Schema.String,
    reason: TelegramFailureReason,
    /** For `rate-limited`: how many seconds Telegram asked to wait. */
    retryAfter: Schema.optionalKey(Schema.Number),
  },
) {}

/** Whether the same call may pass if made again later. */
export const isTransient = (error: TelegramApiFailed): boolean =>
  error.reason === "rate-limited" || error.reason === "unavailable";

const Answer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), result: Schema.Unknown }),
  Schema.Struct({
    ok: Schema.Literal(false),
    error_code: Schema.optionalKey(Schema.Int),
    description: Schema.optionalKey(Schema.String),
    parameters: Schema.optionalKey(
      Schema.Struct({ retry_after: Schema.optionalKey(Schema.Number) }),
    ),
  }),
]);

/**
 * The kind of a refusal, from its code and Telegram's words. The words are
 * read only to tell these cases apart, and kept nowhere: the reference names
 * no codes finer than the status.
 */
export const reasonOf = (code: number, description: string): TelegramFailureReason => {
  const words = description.toLowerCase();
  switch (code) {
    case 401:
      return "unauthorized";
    case 403:
      return /blocked|deactivated|kicked/.test(words) ? "blocked" : "forbidden";
    case 409:
      return "conflict";
    case 429:
      return "rate-limited";
    case 400:
      if (words.includes("not modified")) return "not-modified";
      if (/too big|too large/.test(words)) return "too-big";
      if (
        /message to .* not found|message can't be|message_id_invalid|message not found/.test(words)
      ) {
        return "message-gone";
      }
      return "bad-request";
    default:
      return code >= 500 ? "unavailable" : "bad-request";
  }
};

/** A file to send: its name as the person sees it, its type and its bytes. */
export interface OutgoingFile {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

export interface TelegramBotApiShape {
  /** One method, with `token`, its answer read with the method's schema. */
  readonly call: <M extends MethodName>(
    token: BotToken,
    method: M,
    params: ParamsOf<M>,
  ) => Effect.Effect<ResultOf<M>, TelegramApiFailed>;
  /** A method that sends a file, the file in its parameter. */
  readonly upload: <U extends UploadName>(
    token: BotToken,
    method: U,
    params: Uploads[U]["params"],
    file: OutgoingFile,
  ) => Effect.Effect<Message, TelegramApiFailed>;
  /** `setMyProfilePhoto` with a static photo (9.4), uploaded with the call. */
  readonly setProfilePhoto: (
    token: BotToken,
    photo: OutgoingFile,
  ) => Effect.Effect<void, TelegramApiFailed>;
  /**
   * The file at `filePath`, as `getFile` gave it, if it is at most `maxBytes`
   * (`too-big` otherwise). Bots download at most 20 MB.
   */
  readonly download: (
    token: BotToken,
    filePath: string,
    maxBytes: number,
  ) => Effect.Effect<Uint8Array, TelegramApiFailed>;
}

export class TelegramBotApi extends Context.Service<TelegramBotApi, TelegramBotApiShape>()(
  "@j3-bots/channel-telegram/api/TelegramBotApi",
) {}

/** How long a call may take; `getUpdates` waits up to its own `timeout` on top. */
const CALL_TIMEOUT = Duration.seconds(30);
/** How long an upload or a download may take. */
const FILE_TIMEOUT = Duration.minutes(3);

const methodUrl = (origin: string, token: BotToken, method: string) =>
  `${origin}/bot${Redacted.value(token)}/${method}`;

/** A form field's value: text as it is, anything else as JSON, as the Bot API reads forms. */
const formValue = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value);

/** The Bot API at `origin`, which tests point at a fake. */
export const layerAt = (origin: string) =>
  Layer.effect(
    TelegramBotApi,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;

      /** Sends `request` and reads its answer as `M`'s, mapping every failure to its kind. */
      const send = <A>(
        method: string,
        request: HttpClientRequest.HttpClientRequest,
        result: Schema.Codec<A, unknown>,
        timeout: Duration.Duration,
      ): Effect.Effect<A, TelegramApiFailed> => {
        const failed = (reason: TelegramFailureReason, retryAfter?: number) =>
          new TelegramApiFailed(
            retryAfter === undefined ? { method, reason } : { method, reason, retryAfter },
          );
        return Effect.gen(function* () {
          const response: HttpClientResponse.HttpClientResponse =
            yield* HttpClient.withScope(client).execute(request);
          const answer = yield* Schema.decodeUnknownEffect(Answer)(yield* response.json);
          if (!answer.ok) {
            const code = answer.error_code ?? response.status;
            return yield* failed(
              reasonOf(code, answer.description ?? ""),
              answer.parameters?.retry_after,
            );
          }
          return yield* Schema.decodeUnknownEffect(result)(answer.result);
        }).pipe(
          Effect.scoped,
          Effect.timeoutOrElse({
            duration: timeout,
            orElse: () => Effect.fail(failed("unavailable")),
          }),
          Effect.catchTags({
            HttpClientError: () => Effect.fail(failed("unavailable")),
            SchemaError: () => Effect.fail(failed("unavailable")),
          }),
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        );
      };

      const call = <M extends MethodName>(token: BotToken, method: M, params: ParamsOf<M>) => {
        const waits =
          method === "getUpdates" && "timeout" in params && typeof params.timeout === "number"
            ? Duration.sum(CALL_TIMEOUT, Duration.seconds(params.timeout))
            : CALL_TIMEOUT;
        const request = HttpClientRequest.post(methodUrl(origin, token, method)).pipe(
          HttpClientRequest.acceptJson,
          HttpClientRequest.bodyJsonUnsafe(params),
        );
        return send(method, request, RESULTS[method], waits);
      };

      const form = (params: object, field: string, file: OutgoingFile) => {
        const body = new FormData();
        for (const [key, value] of Object.entries(params)) {
          if (value !== undefined) body.set(key, formValue(value));
        }
        body.set(field, new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
        return body;
      };

      const UPLOAD_FIELDS: { readonly [U in UploadName]: Uploads[U]["field"] } = {
        sendPhoto: "photo",
        sendDocument: "document",
        sendVoice: "voice",
      };

      const upload = <U extends UploadName>(
        token: BotToken,
        method: U,
        params: Uploads[U]["params"],
        file: OutgoingFile,
      ) =>
        send(
          method,
          HttpClientRequest.post(methodUrl(origin, token, method)).pipe(
            HttpClientRequest.acceptJson,
            HttpClientRequest.bodyFormData(form(params, UPLOAD_FIELDS[method], file)),
          ),
          Message,
          FILE_TIMEOUT,
        );

      const setProfilePhoto = (token: BotToken, photo: OutgoingFile) =>
        send(
          "setMyProfilePhoto",
          HttpClientRequest.post(methodUrl(origin, token, "setMyProfilePhoto")).pipe(
            HttpClientRequest.acceptJson,
            HttpClientRequest.bodyFormData(
              form({ photo: { type: "static", photo: "attach://avatar" } }, "avatar", photo),
            ),
          ),
          Schema.Literal(true),
          FILE_TIMEOUT,
        ).pipe(Effect.asVoid);

      const download = (token: BotToken, filePath: string, maxBytes: number) => {
        const failed = (reason: TelegramFailureReason) =>
          new TelegramApiFailed({ method: "file", reason });
        const url = `${origin}/file/bot${Redacted.value(token)}/${filePath}`;
        return Effect.gen(function* () {
          const response = yield* HttpClient.withScope(client).get(url);
          if (response.status === 401) return yield* failed("unauthorized");
          if (response.status !== 200) return yield* failed("unavailable");
          const declared = Number(response.headers["content-length"] ?? "0");
          if (declared > maxBytes) return yield* failed("too-big");
          // Counted as it comes, so a file without its length, or longer than
          // it said, stops at the limit and is never held whole.
          const read = yield* Stream.runFoldEffect(
            response.stream,
            (): { readonly chunks: ReadonlyArray<Uint8Array>; readonly size: number } => ({
              chunks: [],
              size: 0,
            }),
            (held, chunk) => {
              const size = held.size + chunk.byteLength;
              return size > maxBytes
                ? Effect.fail(failed("too-big"))
                : Effect.succeed({ chunks: [...held.chunks, chunk], size });
            },
          );
          const bytes = new Uint8Array(read.size);
          let at = 0;
          for (const chunk of read.chunks) {
            bytes.set(chunk, at);
            at += chunk.byteLength;
          }
          return bytes;
        }).pipe(
          Effect.scoped,
          Effect.timeoutOrElse({
            duration: FILE_TIMEOUT,
            orElse: () => Effect.fail(failed("unavailable")),
          }),
          Effect.catchTags({ HttpClientError: () => Effect.fail(failed("unavailable")) }),
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        );
      };

      return TelegramBotApi.of({ call, upload, setProfilePhoto, download });
    }),
  );

/** The Bot API at Telegram. */
export const layer = layerAt(TELEGRAM_ORIGIN);
