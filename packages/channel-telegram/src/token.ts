// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

// A bot's token, as BotFather and `getManagedBotToken` give it: the bot's id,
// a colon and a secret (Bot API, "Authorizing your bot", **Read** at 10.5).
// It is the whole of the bot's authority, so it is redacted as soon as it is
// decoded: printing it, logging it or putting it in an error shows
// `<redacted>`.

const TOKEN = /^(\d{1,20}):[A-Za-z0-9_-]{30,64}$/;

/** A bot's token, redacted from the moment it is decoded. */
export const BotToken = Schema.Redacted(Schema.String).check(
  Schema.makeFilter((token: Redacted.Redacted<string>) => TOKEN.test(Redacted.value(token)), {
    expected: "a bot token: the bot's id, a colon and its secret",
  }),
);
export type BotToken = typeof BotToken.Type;

/**
 * A token from text the operator pasted, with the spaces around it trimmed,
 * or null when it is not one.
 */
export const parseBotToken = (text: string): BotToken | null => {
  const trimmed = text.trim();
  return TOKEN.test(trimmed) ? Redacted.make(trimmed) : null;
};

/** The id of the bot a token belongs to, which is the token's part before the colon. */
export const botIdOfToken = (token: BotToken): number =>
  Number(Redacted.value(token).slice(0, Redacted.value(token).indexOf(":")));
