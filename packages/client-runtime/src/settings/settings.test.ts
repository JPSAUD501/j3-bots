// SPDX-License-Identifier: AGPL-3.0-or-later
import { Settings } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { androidSettings, type AndroidSettingsContext } from "./android.ts";
import { offeredPages, offeredSettings, type SettingsContext } from "./define.ts";
import { type WebAbility, webSettings, type WebSettingsContext } from "./web.ts";

/** What a server older than every optional setting answers. */
const old = Schema.decodeSync(Settings)({
  operatorName: null,
  timeZone: "UTC",
  budgets: { hops: 4, fanOut: 2, concurrentTurns: 2 },
  notifications: { enabled: true, previews: true },
});

const current: Settings = {
  ...old,
  suggestReplies: true,
  telemetry: { enabled: true, heldOff: false },
  providerCheckMinutes: 5,
  idleCompaction: "on-return",
  backgroundCompaction: true,
  screenProvider: null,
  automaticUpdates: true,
  passwordLeakDetection: true,
};

const facing = {
  old: {
    settings: old,
    engine: null,
    telegram: false,
    voice: false,
    serverUpdate: null,
    diagnostics: false,
    whatsNew: true,
  },
  current: {
    settings: current,
    engine: null,
    telegram: true,
    voice: true,
    serverUpdate: { able: true },
    diagnostics: true,
    whatsNew: true,
  },
} satisfies Record<string, SettingsContext>;

const can = (...abilities: ReadonlyArray<WebAbility>): WebSettingsContext["can"] => ({
  quickAccessShortcut: abilities.includes("quickAccessShortcut"),
  windowReading: abilities.includes("windowReading"),
  screenShortcut: abilities.includes("screenShortcut"),
  computerForBots: abilities.includes("computerForBots"),
  tailscale: abilities.includes("tailscale"),
  appUpdate: abilities.includes("appUpdate"),
  appAutomaticUpdates: abilities.includes("appAutomaticUpdates"),
  updateChannel: abilities.includes("updateChannel"),
  endpoint: abilities.includes("endpoint"),
  passwordCheckup: abilities.includes("passwordCheckup"),
});

const web = (context: WebSettingsContext) => {
  const offered = offeredSettings(webSettings, context);
  return { offered, pages: offeredPages(webSettings, offered) };
};

describe("what Settings offers", () => {
  it("in a browser, holds nothing of a computer, nor what an older server lacks", () => {
    const { offered, pages } = web({ ...facing.old, desktop: null, can: can() });
    expect(pages).toEqual([
      ["general", "appearance", "notifications"],
      ["accounts", "usage", "connectors", "secrets", "browser"],
      ["devices", "about"],
    ]);
    expect(offered.has("suggestReplies")).toBe(false);
    expect(offered.has("usageData")).toBe(false);
    expect(offered.has("signOut")).toBe(true);
  });

  it("in the desktop app, tells the bots that run here from those on a server", () => {
    const shared = can("quickAccessShortcut", "windowReading", "screenShortcut", "appUpdate");
    const here = web({
      ...facing.current,
      serverUpdate: null,
      desktop: "here",
      can: { ...shared, endpoint: true },
    });
    const server = web({
      ...facing.current,
      desktop: "server",
      can: { ...shared, computerForBots: true },
    });
    const everyPage = [
      ["general", "appearance", "notifications", "voice", "computer"],
      ["accounts", "usage", "connectors", "secrets", "browser"],
      ["devices", "telegram", "where", "about"],
    ];
    expect(here.pages).toEqual(everyPage);
    expect(server.pages).toEqual(everyPage);
    // Each side's own, which the other does not offer.
    expect([...here.offered.difference(server.offered)]).toEqual([
      "startWithSystem",
      "endpoint",
      "phoneAccess",
      "botsHere",
      "moveBots",
      "stopUsingComputer",
    ]);
    expect([...server.offered.difference(here.offered)]).toEqual([
      "serverVersion",
      "automaticUpdates",
      "computerForBots",
      "botsOnServer",
      "changeServer",
      "signOut",
    ]);
  });

  it("offers what a notification says only while there are notifications", () => {
    const silent = { ...current, notifications: { enabled: false, previews: true } };
    const { offered } = web({ ...facing.current, settings: silent, desktop: null, can: can() });
    expect(offered.has("notifications")).toBe(true);
    expect(offered.has("notificationText")).toBe(false);
  });

  it("on Android, has the phone's page where a computer has its own", () => {
    const context: AndroidSettingsContext = {
      ...facing.current,
      phoneLink: true,
      appAutomaticUpdates: true,
      updateChannel: true,
    };
    expect(offeredPages(androidSettings, offeredSettings(androidSettings, context))).toEqual([
      ["general", "appearance", "notifications", "voice", "phone"],
      ["accounts", "usage", "connectors", "secrets", "browser"],
      ["devices", "telegram", "where", "about"],
    ]);
  });
});
