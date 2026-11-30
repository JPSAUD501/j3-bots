// SPDX-License-Identifier: AGPL-3.0-or-later
import { sharedViewerTab } from "@j3-bots/client-runtime/presentation";
import { BotId, BrowserTabRef, DeviceId, type SharedBrowserTab } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { globeOpens } from "./globe.ts";

const ana = BotId.make("bot_ana");
const lia = BotId.make("bot_lia");
const here = DeviceId.make("dev_phone");

/** A tab of the server's own browser, which `onIt` are on. */
const tab = (ref: string, changes: Partial<SharedBrowserTab> = {}) =>
  sharedViewerTab(
    {
      ref: BrowserTabRef.make(ref),
      url: "https://bakery.example/orders",
      title: "Orders",
      loading: false,
      where: { kind: "server" },
      openedBy: { kind: "person", device: here },
      onIt: [],
      acting: null,
      heldBy: null,
      dialog: null,
      private: false,
      ...changes,
    },
    here,
  );

describe("where the roster's globe opens the live view", () => {
  it("with no bot on a tab, from a server that shares its tabs: the selected bot's front tab, else the first bot's", () => {
    const tabs = [tab("tab_yours")];
    expect(globeOpens({ bots: [ana, lia], selected: lia, tabs, shared: true })).toEqual({
      _tag: "front",
      botId: lia,
    });
    expect(globeOpens({ bots: [ana, lia], selected: null, tabs: [], shared: true })).toEqual({
      _tag: "front",
      botId: ana,
    });
  });

  it("shows no globe from a server before shared tabs while no bot is on a tab, nor with no bot", () => {
    expect(globeOpens({ bots: [ana], selected: ana, tabs: [], shared: false })).toBeNull();
    expect(globeOpens({ bots: [], selected: null, tabs: [], shared: true })).toBeNull();
  });

  it("opens at the selected bot's tab, else at the tab of the bot that most needs the person", () => {
    const anaTab = tab("tab_ana", { onIt: [ana] });
    const liaWaits = tab("tab_lia", {
      onIt: [lia],
      heldBy: { kind: "person", device: here, until: null },
    });
    const tabs = [anaTab, liaWaits];
    expect(globeOpens({ bots: [ana, lia], selected: ana, tabs, shared: true })).toMatchObject({
      _tag: "tab",
      botId: ana,
      tab: { ref: anaTab.ref },
    });
    expect(globeOpens({ bots: [ana, lia], selected: null, tabs, shared: true })).toMatchObject({
      _tag: "tab",
      botId: lia,
      tab: { ref: liaWaits.ref },
    });
  });
});
