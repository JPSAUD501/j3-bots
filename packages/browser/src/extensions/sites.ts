// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionId } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { UBLOCK_ORIGIN_LITE } from "./bundled.ts";

// An extension's own switch for one site, as J3 Bots turns it for a bot
// (decision 0129): Chromium and Electron have no switch that turns an
// extension off for one tab or one site, so only an extension that has one
// of its own can be turned off there. uBlock Origin Lite has one, its
// filtering mode for a site, which its popup sets: none (0), basic (1),
// optimal (2) or complete (3). Its service worker takes
// `{ what: "setFilteringMode", hostname, level }` and
// `{ what: "getFilteringMode", hostname }`, and `getDefaultFilteringMode`,
// only from a page of its own origin (`js/background.js` and
// `js/mode-manager.js` of uBO Lite 2026.1124.1811, **Read**), so they are
// sent from one of its pages, `dashboard.html`, opened where no person sees
// it. The mode is for that host alone, not those under it, and a page
// already open takes it as it next loads (**Verified** on Chrome for Testing
// 151.0.7922.34 with that version: a site's ad request blocked, loaded after
// its mode went to none and the page loaded again, while another site's
// stayed blocked). Back on, a site takes the extension's default mode, or
// basic should its default be none.

/** An extension's switch for one site: the page of its own it is turned from, and the scripts that read and turn it. */
export interface SiteSwitch {
  readonly page: string;
  /** An expression that answers whether the extension is on for `site`. */
  readonly read: (site: string) => string;
  /** An expression that turns it on or off for `site`, and answers whether it is on there now. */
  readonly turn: (site: string, on: boolean) => string;
}

const UBOL_SWITCH: SiteSwitch = {
  page: "dashboard.html",
  read: (site) =>
    `chrome.runtime.sendMessage({ what: "getFilteringMode", hostname: ${JSON.stringify(site)} }).then((level) => level > 0)`,
  turn: (site, on) => `(async () => {
    const level = ${on ? `Math.max(1, await chrome.runtime.sendMessage({ what: "getDefaultFilteringMode" }))` : "0"};
    const set = await chrome.runtime.sendMessage({ what: "setFilteringMode", hostname: ${JSON.stringify(site)}, level });
    return set > 0;
  })()`,
};

/** The switch for one site of the extension `id`, if it has one. */
export const siteSwitchOf = (id: BrowserExtensionId): SiteSwitch | null =>
  id === UBLOCK_ORIGIN_LITE.id ? UBOL_SWITCH : null;

/** What a switch's script answers. */
export const decodeSiteOn = Schema.decodeUnknownEffect(Schema.Boolean);
