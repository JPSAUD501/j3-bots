// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- initData is checked synchronously, with node:crypto's HMAC compared in constant time and its Ed25519, which Effect has no API for.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { type BotToken, botIdOfToken } from "./token.ts";

// What Telegram gives a Mini App's page as it opens it: `initData`, a query
// string it signs twice (Mini Apps, "Validating data received via the Mini
// App" and "Validating data for Third-Party Use", https://core.telegram.org/
// bots/webapps, **Read** on 2026-11-30):
// - `hash`: the hex HMAC-SHA-256, under HMAC-SHA-256 of the bot's token keyed
//   by "WebAppData", of every other field as `key=value` lines sorted by key;
// - `signature`: the base64url Ed25519 signature, by Telegram's own key, of
//   `<bot id>:WebAppData` and the same lines without `hash` and `signature`.
//
// Both must hold. The first says it was made with this bot's token, which
// only Telegram and J3 Bots hold; the second says Telegram made it, for this
// bot, so a token that leaked still forges nothing.

/** Telegram's public keys for `signature`, hex, as the Mini Apps page gives them (**Read**). */
export const TELEGRAM_WEB_APP_KEYS = {
  production: "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d",
  test: "40055058a4ee38156a06562e52eece92a771bcd8346a8c4615cb7376eddf72ec",
} as const;

/** `WebAppUser`, the person who opened the Mini App: only the fields J3 Bots reads. */
export const WebAppUser = Schema.Struct({
  id: Schema.Int,
  first_name: Schema.String,
  last_name: Schema.optionalKey(Schema.String),
  username: Schema.optionalKey(Schema.String),
  language_code: Schema.optionalKey(Schema.String),
});
export type WebAppUser = typeof WebAppUser.Type;

const decodeUser = Schema.decodeUnknownOption(Schema.fromJsonString(WebAppUser));

/** An `initData` both signatures hold for, as J3 Bots reads it. */
export interface WebAppInit {
  readonly user: WebAppUser;
  /** When Telegram opened the Mini App (`auth_date`). */
  readonly openedAt: DateTime.Utc;
  /** `start_param`: what the link that opened it carried after `startapp=`. */
  readonly startParam: string | null;
}

/**
 * Why an `initData` is refused:
 * - `malformed`: not a query string with one of each field, a `hash`, a
 *   `signature`, an `auth_date` and a `user`;
 * - `forged`: either signature does not hold for this bot;
 * - `stale`: opened longer ago than the most allowed, or later than now.
 */
export type WebAppInitRefusal = "malformed" | "forged" | "stale";

/** How far ahead of the server's clock an `auth_date` may be, for a clock a little off. */
const CLOCK_SKEW = Duration.minutes(1);

export interface VerifyWebAppInit {
  readonly initData: string;
  /** The token of the bot whose Mini App it is. */
  readonly token: BotToken;
  readonly now: DateTime.Utc;
  /** The oldest `auth_date` accepted. */
  readonly maxAge: Duration.Duration;
  /** Telegram's key, hex; `TELEGRAM_WEB_APP_KEYS.production` in use. */
  readonly telegramKey: string;
}

/** Checks an `initData` as the top of this file says, and reads it. */
export const verifyWebAppInit = (
  input: VerifyWebAppInit,
): Result.Result<WebAppInit, WebAppInitRefusal> => {
  const fields = fieldsOf(input.initData);
  if (fields === null) return Result.fail("malformed");
  const hash = fields.get("hash");
  const signature = fields.get("signature");
  const authDate = fields.get("auth_date");
  const user = Option.getOrNull(decodeUser(fields.get("user")));
  if (hash === undefined || signature === undefined || authDate === undefined || user === null) {
    return Result.fail("malformed");
  }
  if (!/^\d{1,12}$/.test(authDate)) return Result.fail("malformed");

  const signed = lines(fields, ["hash"]);
  const secret = NodeCrypto.createHmac("sha256", "WebAppData")
    .update(Redacted.value(input.token))
    .digest();
  const expected = NodeCrypto.createHmac("sha256", secret).update(signed).digest();
  if (!sameBytes(Buffer.from(hash, "hex"), expected)) return Result.fail("forged");

  const byTelegram = `${botIdOfToken(input.token)}:WebAppData\n${lines(fields, ["hash", "signature"])}`;
  if (!telegramSigned(byTelegram, signature, input.telegramKey)) return Result.fail("forged");

  const openedAt = DateTime.makeUnsafe(Number(authDate) * 1000);
  const age = DateTime.toEpochMillis(input.now) - DateTime.toEpochMillis(openedAt);
  if (age > Duration.toMillis(input.maxAge) || -age > Duration.toMillis(CLOCK_SKEW)) {
    return Result.fail("stale");
  }
  return Result.succeed({ user, openedAt, startParam: fields.get("start_param") ?? null });
};

/** The fields of a query string, or null when one comes twice. */
const fieldsOf = (initData: string): ReadonlyMap<string, string> | null => {
  const fields = new Map<string, string>();
  for (const [key, value] of new URLSearchParams(initData)) {
    if (fields.has(key)) return null;
    fields.set(key, value);
  }
  return fields;
};

/** The fields but `without`, as `key=value` lines sorted by key. */
const lines = (fields: ReadonlyMap<string, string>, without: ReadonlyArray<string>): string =>
  [...fields]
    .filter(([key]) => !without.includes(key))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

const sameBytes = (given: Buffer, expected: Buffer): boolean =>
  given.length === expected.length && NodeCrypto.timingSafeEqual(given, expected);

const telegramSigned = (data: string, signature: string, keyHex: string): boolean => {
  const key = NodeCrypto.createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(keyHex, "hex").toString("base64url") },
    format: "jwk",
  });
  const bytes = Buffer.from(signature, "base64url");
  return bytes.length === 64 && NodeCrypto.verify(null, Buffer.from(data), key, bytes);
};
