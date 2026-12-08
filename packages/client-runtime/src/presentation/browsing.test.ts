// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserTabRef, DeviceId, type SharedBrowserTab } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { bot } from "../../test/fixtures.ts";
import { sharedViewerTab } from "./browserTabs.ts";
import { botBrowsing } from "./browsing.ts";

const ana = bot("Ana");
const lia = bot("Lia");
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
describe("botBrowsing", () => {
  it("gives the tab a bot acts on first, then the other tabs it is on", () => {
    const shop = tab("shop");
    const prices = tab("prices", { acting: ana.id });
    const cart = tab("cart", { onIt: [lia.id] });
    const browsing = botBrowsing([shop, prices, cart], ana.id);
    expect(browsing?.tab.ref).toBe(prices.ref);
    expect(browsing?.tabs.map((each) => each.ref)).toEqual([prices.ref, shop.ref]);
    expect(botBrowsing([shop, prices], lia.id)).toBeNull();
  });
});
