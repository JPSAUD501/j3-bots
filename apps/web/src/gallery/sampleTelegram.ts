// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Telegram as the gallery takes it: each action changes the sample's status
 * at once, as the server's would. Development only.
 */
import type { IntentResult } from "@j3-bots/client-runtime";
import {
  type BotId,
  type TelegramLink,
  type TelegramStatus,
  type TelegramToken,
  type TelegramTokenSaved,
  TelegramUsername,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import type { TelegramIntents } from "../shell/data";

/** How long a sample link works, as the server's do. */
const LINK_MINUTES = 10;

const done = <A>(value: A): Promise<IntentResult<A>> => Promise.resolve({ _tag: "done", value });

/** A bot token's shape, as BotFather gives it: the bot's number, a colon, then its secret. */
const TOKEN = /^\d+:[\w-]{30,}$/;

/** Telegram's answer to a pasted token: the sample takes any that looks like one. */
const checked = (token: TelegramToken): TelegramTokenSaved =>
  TOKEN.test(Redacted.value(token))
    ? { _tag: "saved" }
    : { _tag: "refused", reason: "not-a-token" };

const link = (path: string): TelegramLink => ({
  url: `https://t.me/${path}`,
  expiresAt: DateTime.makeUnsafe(Date.now() + LINK_MINUTES * 60_000),
});

/** A username for the Telegram bot the sample makes for a bot. */
const usernameOf = (botId: BotId) =>
  TelegramUsername.make(`${botId.replace(/[^A-Za-z0-9]/g, "").slice(0, 20)}_j3_bot`);

export function sampleTelegramIntents(
  get: () => TelegramStatus,
  set: (change: (status: TelegramStatus) => TelegramStatus) => void,
): TelegramIntents {
  const withBot = (botId: BotId, managed: boolean) =>
    set((status) => ({
      ...status,
      creating: status.creating === botId ? null : status.creating,
      bots: [
        ...status.bots.filter((bot) => bot.botId !== botId),
        { botId, username: usernameOf(botId), managed, state: "active", blocked: false },
      ],
    }));
  return {
    setHub: (token) => {
      const saved = checked(token);
      if (saved._tag === "saved") {
        set((status) => ({
          ...status,
          account: null,
          hub: {
            username: TelegramUsername.make("my_j3_hub_bot"),
            name: "My J3 hub",
            canManageBots: true,
            state: "active",
          },
        }));
      }
      return done(saved);
    },
    disconnect: () => {
      set((status) => ({ ...status, hub: null, account: null, bots: [], creating: null }));
      return done(undefined);
    },
    // The account links in Telegram, from the link: the sample's stays as it is.
    startLink: () => done(link("my_j3_hub_bot?start=sample")),
    unlink: () => {
      set((status) => ({ ...status, account: null }));
      return done(undefined);
    },
    addBot: (botId) => {
      set((status) => ({ ...status, creating: botId }));
      return done(link(`newbot/my_j3_hub_bot/${usernameOf(botId)}`));
    },
    setBotToken: (botId, token) => {
      const saved = checked(token);
      if (saved._tag === "saved") withBot(botId, false);
      return done(saved);
    },
    reconnectBot: (botId) => {
      const bot = get().bots.find((each) => each.botId === botId);
      if (bot !== undefined) withBot(botId, bot.managed);
      return done(undefined);
    },
    // The sample's roster says nothing is undelivered, so there is nothing to send again.
    retryDelivery: () => done(undefined),
    removeBot: (botId) => {
      set((status) => ({ ...status, bots: status.bots.filter((bot) => bot.botId !== botId) }));
      return done(undefined);
    },
  };
}
