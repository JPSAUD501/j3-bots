// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type BrowserHelpEntry,
  BrowserTabRef,
  EntryId,
  EntryOrder,
} from "@j3-bots/contracts";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { at } from "@j3-bots/client-runtime/testing";
import { describe, expect, it } from "vite-plus/test";
import { helpPlace } from "./browserHelp";

const botTab = BrowserTabRef.make("bot-tab");

const PAGE = "https://accounts.example.com/signin?continue=%2Finvoices";

const card = (
  reason: BrowserHelpEntry["reason"],
  site = "accounts.example.com",
  page: string | null = PAGE,
): BrowserHelpEntry => ({
  _tag: "browser-help",
  id: EntryId.make("help-1"),
  order: EntryOrder.make(1),
  author: { _tag: "bot", botId: BotId.make("bot-1") },
  createdAt: at("2026-11-28T10:00:00Z"),
  reason,
  note: "Sign in so I can read the invoices.",
  site,
  ...(page === null ? {} : { page }),
  tab: botTab,
  status: { _tag: "pending" },
});

const tab = (ref: BrowserTabRef, url: string): DesktopBrowserTab => ({
  ref,
  url,
  title: "",
  loading: false,
  waiting: false,
  canGoBack: false,
  canGoForward: false,
  zoom: 100,
  private: false,
  held: false,
  failed: null,
  unsafe: false,
  crashed: false,
  asleep: false,
  internal: null,
  pinned: false,
  audible: false,
  muted: false,
  media: null,
  reader: "unavailable",
  devTools: null,
  icon: null,
  asking: null,
  using: [],
  site: null,
  botOn: false,
  pending: null,
  loginOffer: null,
  signIn: null,
  dialog: null,
  formOffer: null,
  cardOffer: null,
  passkey: null,
  extensionTab: null,
  webApp: null,
  group: null,
  otherBrowser: null,
  blockedPopups: [],
});

const reasons = ["login", "passkey", "captcha", "two-factor", "qr-code", "other"] as const;

describe("where the desktop app opens a bot's request for help", () => {
  it("is the bot's own tab, for every step, when this app runs it", () => {
    for (const reason of reasons) {
      expect(helpPlace(card(reason), [tab(botTab, "https://accounts.example.com/")])).toEqual({
        _tag: "bot-tab",
      });
    }
  });

  it("is a tab of the person's own at the bot's page, for a sign-in or a passkey whose tab runs elsewhere", () => {
    const own = { _tag: "own-tab", address: PAGE };
    const elsewhere = [tab(BrowserTabRef.make("other-tab"), "https://example.com/")];
    expect(helpPlace(card("login"), elsewhere)).toEqual(own);
    expect(helpPlace(card("passkey"), [])).toEqual(own);
  });

  it("is the card's site for a card from before cards kept the page, and nowhere with neither", () => {
    expect(helpPlace(card("login", "accounts.example.com", null), [])).toEqual({
      _tag: "own-tab",
      address: "https://accounts.example.com/",
    });
    expect(helpPlace(card("login", "", null), [])).toBeNull();
  });

  it("is the viewer for any other step in a tab this app does not run", () => {
    for (const reason of ["captcha", "two-factor", "qr-code", "other"] as const) {
      expect(helpPlace(card(reason), [])).toBeNull();
    }
  });
});
