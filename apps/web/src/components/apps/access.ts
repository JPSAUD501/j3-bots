// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AppOpenResult, BotAppChange, BotAppDataHandle } from "@j3-bots/client-runtime";
import type { BotAppId, BotAppVersion, BotId } from "@j3-bots/contracts";

/** Where the Apps screen is: the list of every app, or one app on its own, with its versions open. */
export type AppsPlace =
  | { readonly _tag: "list" }
  | { readonly _tag: "app"; readonly appId: BotAppId; readonly versions: boolean };

/**
 * What the client does for the person's bot apps (decision 0131), wherever
 * one shows: in a reply, on its own screen, on the Apps page, in its own
 * window. Each change resolves true once the server took it.
 */
export interface BotAppAccess {
  /** Where the client runs, as an app is told: a browser, or the desktop app. */
  readonly platform: "web" | "desktop";
  /** A version of an app, ready to draw; its current one without `version`. */
  readonly open: (appId: BotAppId, version?: number) => Promise<AppOpenResult>;
  /** The app's records, live until `release`, and the person's writes to them. */
  readonly data: (appId: BotAppId) => BotAppDataHandle;
  /** What the bots call the person, which an app shows as who changed a record; null until they gave one. */
  readonly operatorName: () => string | null;
  /** Sends `text` to the bot as the person's own message; true once it went. */
  readonly sendMessage: (botId: BotId, text: string) => Promise<boolean>;
  /** Opens `url` in the person's browser, outside the client. */
  readonly openLink: (url: URL) => void;
  readonly update: (appId: BotAppId, changes: BotAppChange) => Promise<boolean>;
  readonly remove: (appId: BotAppId) => Promise<boolean>;
  /** The versions the server keeps, newest first; null when they could not be read. */
  readonly versions: (appId: BotAppId) => Promise<ReadonlyArray<BotAppVersion> | null>;
  readonly restore: (appId: BotAppId, version: number) => Promise<boolean>;
  /**
   * Opens the app in a window of its own, or brings forward the one it has:
   * on the desktop app only, and not from that window itself; null elsewhere.
   */
  readonly openWindow: ((appId: BotAppId) => void) | null;
  /** Shows the Apps page, or an app on its own screen. */
  readonly show: (place: AppsPlace) => void;
}

/**
 * What an app's frame needs, wherever it is drawn, before the screen that
 * shows the apps adds where the Apps page opens (`show`).
 */
export type BotAppServer = Omit<BotAppAccess, "show">;

/**
 * What drawing an app needs, wherever it is drawn: in the apps, or in a
 * Mini App (decision 0136), which can neither change the app nor send its
 * bot a message, so `update` and `sendMessage` are null there.
 */
export interface BotAppHostAccess extends Pick<
  BotAppAccess,
  "platform" | "open" | "data" | "operatorName" | "openLink" | "openWindow"
> {
  readonly update: BotAppAccess["update"] | null;
  readonly sendMessage: BotAppAccess["sendMessage"] | null;
}
