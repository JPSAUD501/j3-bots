// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  DeviceId,
  type TelegramAccount,
  type TelegramBot,
  type TelegramHub,
  type TelegramStatus,
  type TelegramSummary,
  TelegramUsername,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { suggestHubUsername, telegramButton, telegramPlace } from "./telegram.ts";

const summary = (fields: Partial<TelegramSummary> = {}): TelegramSummary => ({
  username: TelegramUsername.make("lia_j3bot"),
  state: "active",
  blocked: false,
  unread: false,
  waiting: false,
  live: false,
  undelivered: [],
  lastEntry: null,
  lastActivityAt: null,
  ...fields,
});

describe("telegramButton", () => {
  it("says the most pressing of what the Telegram conversation holds", () => {
    expect(
      telegramButton(summary({ unread: true, live: true, waiting: true, blocked: true })),
    ).toBe("stopped");
    expect(telegramButton(summary({ state: "token-revoked", waiting: true }))).toBe("stopped");
    expect(telegramButton(summary({ unread: true, live: true, waiting: true }))).toBe("waiting");
    expect(telegramButton(summary({ unread: true, live: true }))).toBe("live");
    expect(telegramButton(summary({ unread: true }))).toBe("unread");
    expect(telegramButton(summary())).toBe("quiet");
  });
});

describe("telegramPlace", () => {
  const lia = BotId.make("lia");
  const hub: TelegramHub = {
    username: TelegramUsername.make("rita_hub_bot"),
    name: "Rita's hub",
    canManageBots: true,
    state: "active",
  };
  const account: TelegramAccount = {
    name: "Rita",
    username: null,
    linkedAt: DateTime.makeUnsafe("2026-11-20T12:00:00Z"),
    deviceId: DeviceId.make("device-telegram"),
  };
  const bot: TelegramBot = {
    botId: lia,
    username: TelegramUsername.make("lia_j3bot"),
    managed: true,
    state: "token-revoked",
    blocked: false,
  };
  const status = (fields: Partial<TelegramStatus>): TelegramStatus => ({
    hub: null,
    account: null,
    bots: [],
    creating: null,
    miniApps: true,
    ...fields,
  });

  it("gives the step that moves a bot on, from no hub to a Telegram bot of its own", () => {
    expect(telegramPlace(status({}), lia)).toEqual({ _tag: "not-set-up" });
    expect(telegramPlace(status({ hub }), lia)).toEqual({ _tag: "not-linked" });
    expect(telegramPlace(status({ hub, account }), lia)).toEqual({ _tag: "not-on", managed: true });
    expect(telegramPlace(status({ hub: { ...hub, canManageBots: false }, account }), lia)).toEqual({
      _tag: "not-on",
      managed: false,
    });
    expect(telegramPlace(status({ hub, account, creating: lia }), lia)).toEqual({
      _tag: "creating",
    });
    expect(telegramPlace(status({ hub, account, creating: BotId.make("bento") }), lia)).toEqual({
      _tag: "not-on",
      managed: true,
    });
  });

  it("keeps a bot's Telegram bot in view after the hub or the account went", () => {
    expect(telegramPlace(status({ bots: [bot] }), lia)).toEqual({ _tag: "on", bot });
  });
});

describe("suggestHubUsername", () => {
  it("suggests a username BotFather takes, whatever is drawn", () => {
    for (const drawn of [0, 0.5, 0.999_999]) {
      const username = suggestHubUsername(() => drawn);
      expect(Schema.is(TelegramUsername)(username)).toBe(true);
      expect(username.endsWith("_bot")).toBe(true);
    }
  });
});
