// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserTabRef, DeviceId, EntryId, type SharedBrowserTab } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, bot } from "../../test/fixtures.ts";
import { sharedViewerTab } from "./browserTabs.ts";
import { browsingBots, browsingTabs } from "./browsing.ts";

const working = {
  _tag: "working",
  since: at("2026-11-20T14:00:00Z"),
  stalled: false,
  typing: false,
  retrying: false,
  activity: null,
  activityKind: "tool",
  tool: "browser",
  littleOnes: 0,
} as const;
const ana = bot("Ana", working);
const lia = bot("Lia", working);
const here = DeviceId.make("dev_phone");

const tab = (name: string, changes: Partial<SharedBrowserTab> = {}) =>
  sharedViewerTab(
    {
      ref: BrowserTabRef.make(`tab_${name}`),
      url: `https://${name}.example`,
      title: "",
      loading: false,
      where: { kind: "server" },
      openedBy: { kind: "bot", botId: ana.id },
      onIt: [ana.id],
      acting: null,
      heldBy: null,
      dialog: null,
      private: false,
      ...changes,
    },
    here,
  );
const nothingInView = () => false;

describe("browsingBots", () => {
  it("names each bot on a tab while its turn is under way, the tab it acts on first", () => {
    const shop = tab("shop");
    const prices = tab("prices", { acting: ana.id });
    const cart = tab("cart", { onIt: [lia.id] });
    const browsing = browsingBots([ana, lia], [shop, prices, cart], nothingInView);
    expect(browsing.map(({ botId, tab }) => [botId, tab.ref])).toEqual([
      [ana.id, prices.ref],
      [lia.id, cart.ref],
    ]);
    expect(browsing[0]?.tabs.map((each) => each.ref)).toEqual([prices.ref, shop.ref]);
    expect(browsingTabs(browsing).map((each) => each.ref)).toEqual([
      prices.ref,
      shop.ref,
      cart.ref,
    ]);
  });

  it("leaves out a bot whose turn has ended, and one whose tab the person sees", () => {
    const shop = tab("shop", { onIt: [ana.id, lia.id] });
    const done = bot("Ana", { _tag: "idle" });
    expect(browsingBots([done], [shop], nothingInView)).toEqual([]);
    // A turn held on an approval is still under way; a question between turns is not.
    const card = EntryId.make("entry_card");
    const approving = bot("Ana", { _tag: "waiting", entryId: card, since: working.since });
    expect(browsingBots([approving], [shop], nothingInView)).toHaveLength(1);
    const asked = bot("Ana", { _tag: "waiting", entryId: card, since: null });
    expect(browsingBots([asked], [shop], nothingInView)).toEqual([]);
    const seen = browsingBots([ana, lia], [shop], (botId) => botId === ana.id);
    expect(seen.map(({ botId }) => botId)).toEqual([lia.id]);
    // The tab in view need not be the one the bar would name: watching any of a bot's tabs is enough.
    const prices = tab("prices", { acting: ana.id });
    const watched = browsingBots([ana], [prices, shop], (_, ref) => ref === shop.ref);
    expect(watched).toEqual([]);
  });
});
