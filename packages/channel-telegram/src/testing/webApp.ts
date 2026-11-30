// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- It signs as Telegram does, with node:crypto's HMAC and an Ed25519 key it makes.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import type { BotToken } from "../token.ts";
import type { WebAppUser } from "../webApp.ts";

// Telegram's side of a Mini App's `initData`, for tests: it signs as the Mini
// Apps page says Telegram does, with a key of its own in place of Telegram's,
// whose public half the code under test is given as Telegram's key. Written
// from the page, apart from `verifyWebAppInit`, so the two check each other.

export interface WebAppSigner {
  /** The public key, hex, to verify with in place of Telegram's. */
  readonly telegramKey: string;
  /** The `initData` Telegram would give a page of `token`'s bot that `user` opened at `openedAt`. */
  readonly initData: (input: {
    readonly token: BotToken;
    readonly user: WebAppUser;
    readonly openedAt: DateTime.Utc;
    readonly startParam?: string;
    /**
     * The token the `hash` is made with, when not `token`: Telegram's
     * signature then holds for the bot and the `hash` does not, as only a
     * test of the `hash` alone needs.
     */
    readonly hashedWith?: BotToken;
  }) => string;
}

export const makeWebAppSigner = (): WebAppSigner => {
  const { publicKey, privateKey } = NodeCrypto.generateKeyPairSync("ed25519");
  // An Ed25519 key's SPKI form ends with its 32 bytes.
  const telegramKey = publicKey
    .export({ type: "spki", format: "der" })
    .subarray(-32)
    .toString("hex");
  const checkString = (fields: Record<string, string>): string =>
    Object.keys(fields)
      .sort()
      .map((key) => `${key}=${fields[key]}`)
      .join("\n");
  return {
    telegramKey,
    initData: ({ token, user, openedAt, startParam, hashedWith = token }) => {
      const secretToken = Redacted.value(token);
      const botId = secretToken.slice(0, secretToken.indexOf(":"));
      const fields: Record<string, string> = {
        auth_date: String(Math.floor(DateTime.toEpochMillis(openedAt) / 1000)),
        query_id: NodeCrypto.randomBytes(9).toString("base64url"),
        user: JSON.stringify({ ...user, allows_write_to_pm: true }),
        ...(startParam === undefined ? {} : { start_param: startParam }),
      };
      fields["signature"] = NodeCrypto.sign(
        null,
        Buffer.from(`${botId}:WebAppData\n${checkString(fields)}`),
        privateKey,
      ).toString("base64url");
      const secret = NodeCrypto.createHmac("sha256", "WebAppData")
        .update(Redacted.value(hashedWith))
        .digest();
      fields["hash"] = NodeCrypto.createHmac("sha256", secret)
        .update(checkString(fields))
        .digest("hex");
      return new URLSearchParams(fields).toString();
    },
  };
};
