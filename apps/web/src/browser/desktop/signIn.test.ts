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
import { signInAddress } from "./signIn";

const botTab = BrowserTabRef.make("bot-tab");

const card = (
  reason: BrowserHelpEntry["reason"],
  site = "accounts.example.com",
): BrowserHelpEntry => ({
  _tag: "browser-help",
  id: EntryId.make("help-1"),
  order: EntryOrder.make(1),
  author: { _tag: "bot", botId: BotId.make("bot-1") },
  createdAt: at("2026-11-28T10:00:00Z"),
  reason,
  note: "Sign in so I can read the invoices.",
  site,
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
  formOffer: null,
  cardOffer: null,
  passkey: null,
  extensionTab: null,
  webApp: null,
  group: null,
  otherBrowser: null,
});

describe("where the person signs in for a bot", () => {
  it("is the page of the bot's tab, when this app runs it", () => {
    const page = "https://accounts.example.com/signin?continue=%2Finvoices";
    expect(signInAddress(card("login"), [tab(botTab, page)])).toBe(page);
  });

  it("is the card's site, when the bot's tab runs elsewhere or shows no web page", () => {
    expect(signInAddress(card("login"), [])).toBe("https://accounts.example.com/");
    expect(signInAddress(card("login"), [tab(botTab, "about:blank")])).toBe(
      "https://accounts.example.com/",
    );
    expect(signInAddress(card("login", ""), [])).toBeNull();
  });

  it("is the card's site for a passkey, only when the bot's tab runs elsewhere", () => {
    expect(signInAddress(card("passkey"), [])).toBe("https://accounts.example.com/");
    expect(
      signInAddress(card("passkey"), [tab(botTab, "https://accounts.example.com/")]),
    ).toBeNull();
    expect(signInAddress(card("passkey", ""), [])).toBeNull();
  });

  it("is nowhere else for any other step, which is done in the bot's own tab", () => {
    for (const reason of ["captcha", "two-factor", "qr-code", "other"] as const) {
      expect(signInAddress(card(reason), [])).toBeNull();
      expect(
        signInAddress(card(reason), [tab(botTab, "https://accounts.example.com/")]),
      ).toBeNull();
    }
  });
});
