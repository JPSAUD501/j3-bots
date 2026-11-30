// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Result from "effect/Result";
import { makeWebAppSigner } from "./testing/webApp.ts";
import { type BotToken, parseBotToken } from "./token.ts";
import { verifyWebAppInit, type WebAppInitRefusal } from "./webApp.ts";

const tokenOf = (text: string): BotToken => {
  const token = parseBotToken(text);
  if (token === null) throw new Error(`not a token: ${text}`);
  return token;
};

const BOT = tokenOf("7000000001:AAHk3pY2a1b2c3d4e5f6g7h8i9j0kLmNoPq");
const OTHER_BOT = tokenOf("7000000002:AAHk3pY2a1b2c3d4e5f6g7h8i9j0kLmNoPq");
const ANA = { id: 4242, first_name: "Ana", language_code: "pt-br" };
const NOW = DateTime.makeUnsafe("2026-11-30T12:00:00Z");
const telegram = makeWebAppSigner();

const verify = (initData: string, now = NOW, token = BOT) =>
  verifyWebAppInit({
    initData,
    token,
    now,
    maxAge: Duration.hours(1),
    telegramKey: telegram.telegramKey,
  });

const refusalOf = (result: ReturnType<typeof verify>): WebAppInitRefusal | null =>
  Result.isFailure(result) ? result.failure : null;

describe("verifyWebAppInit", () => {
  it("reads who opened a Mini App Telegram signed for this bot, when and from what link", () => {
    const initData = telegram.initData({
      token: BOT,
      user: ANA,
      openedAt: DateTime.subtract(NOW, { minutes: 5 }),
      startParam: "app-42",
    });
    const read = verify(initData);
    assert.isTrue(Result.isSuccess(read));
    if (Result.isFailure(read)) return;
    assert.deepStrictEqual(read.success.user, ANA);
    assert.strictEqual(read.success.startParam, "app-42");
    assert.isTrue(
      DateTime.Equivalence(read.success.openedAt, DateTime.subtract(NOW, { minutes: 5 })),
    );
  });

  it("refuses one whose fields were changed after Telegram signed it", () => {
    const initData = new URLSearchParams(
      telegram.initData({ token: BOT, user: ANA, openedAt: NOW }),
    );
    initData.set("user", JSON.stringify({ ...ANA, id: 9999 }));
    assert.strictEqual(refusalOf(verify(initData.toString())), "forged");
  });

  it("refuses one made for another bot", () => {
    const initData = telegram.initData({ token: OTHER_BOT, user: ANA, openedAt: NOW });
    assert.strictEqual(refusalOf(verify(initData)), "forged");
  });

  it("refuses one Telegram signed for the bot whose hash another token made", () => {
    // The same bot, so Telegram's signature holds: only the `hash` is wrong.
    const notItsToken = tokenOf("7000000001:BBZz9yX8w7v6u5t4s3r2q1p0oNmLkJiHgFe");
    const initData = telegram.initData({
      token: BOT,
      user: ANA,
      openedAt: NOW,
      hashedWith: notItsToken,
    });
    assert.strictEqual(refusalOf(verify(initData)), "forged");
  });

  it("refuses one made with the bot's token but not signed by Telegram", () => {
    // Whoever holds the token can make the `hash`: only Telegram's key makes the `signature`.
    const someoneElse = makeWebAppSigner();
    const initData = someoneElse.initData({ token: BOT, user: ANA, openedAt: NOW });
    assert.strictEqual(refusalOf(verify(initData)), "forged");
  });

  it("refuses one opened over an hour ago, or later than now", () => {
    const old = telegram.initData({
      token: BOT,
      user: ANA,
      openedAt: DateTime.subtract(NOW, { minutes: 61 }),
    });
    assert.strictEqual(refusalOf(verify(old)), "stale");
    const ahead = telegram.initData({
      token: BOT,
      user: ANA,
      openedAt: DateTime.add(NOW, { minutes: 5 }),
    });
    assert.strictEqual(refusalOf(verify(ahead)), "stale");
  });

  it("refuses one without its signature, or with a field twice", () => {
    const signed = telegram.initData({ token: BOT, user: ANA, openedAt: NOW });
    const unsigned = new URLSearchParams(signed);
    unsigned.delete("signature");
    assert.strictEqual(refusalOf(verify(unsigned.toString())), "malformed");
    const twice = `${signed}&user=${encodeURIComponent(JSON.stringify(ANA))}`;
    assert.strictEqual(refusalOf(verify(twice)), "malformed");
  });
});
