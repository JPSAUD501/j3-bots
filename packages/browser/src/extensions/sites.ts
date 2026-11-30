// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserExtensionId, BrowserSiteHost } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { parse } from "tldts";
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
// it. A page already open takes the mode as it next loads (**Verified** on
// Chrome for Testing 151.0.7922.34 with that version: a site's ad request
// blocked, loaded after its mode went to none and the page loaded again,
// while another site's stayed blocked).
//
// A host's mode holds for the hosts under it too, which have none of their
// own (`lookupFilteringMode`, **Read**), and `all-urls` names the mode of
// every site. So a switch is turned only for a site a page can be on: an IP
// address, or a name with a domain of its own under the public suffix list,
// never a suffix such as `co.uk` or `github.io`, nor a name such as
// `all-urls` or `localhost`. Back on, a site takes the mode it had before it
// was turned off, or the extension's default should that not be known, or
// basic should the default be none.

/** Names uBO Lite keeps for a mode that is no single site's. */
const RESERVED = new Set(["all-urls", "*"]);

/** Whether `host` names one site: an IP address, or a name with a domain of its own. */
const isOneSite = (host: string): boolean => {
  if (RESERVED.has(host)) return false;
  const parsed = parse(host, { allowPrivateDomains: true });
  return parsed.isIp === true || parsed.domain !== null;
};

/**
 * A site an extension's switch may be turned for: the host of a page's
 * address, as `URL` gives it, that names one site.
 */
export const SwitchableSite = BrowserSiteHost.check(
  Schema.makeFilter((host: string) =>
    isOneSite(host) ? true : "Not a site of its own: an extension's switch is not turned for it.",
  ),
).pipe(Schema.brand("SwitchableSite"));
export type SwitchableSite = typeof SwitchableSite.Type;

const decodeSite = Schema.decodeUnknownOption(SwitchableSite);

/** `host` as a site a switch may be turned for, if it is one. */
export const switchableSite = (host: string): SwitchableSite | null => {
  const site = decodeSite(host);
  return site._tag === "Some" ? site.value : null;
};

/** The mode a site had on, as the extension names it, to turn it back to. */
export const SiteMode = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }));
export type SiteMode = typeof SiteMode.Type;

/** Where a switch is turned to: off, or on again with the mode the site had, when it is known. */
export type SiteTurn =
  | { readonly on: false }
  | { readonly on: true; readonly mode: SiteMode | null };

/** An extension's switch for one site: the page of its own it is turned from, and the scripts that read and turn it. */
export interface SiteSwitch {
  readonly page: string;
  /** An expression that answers whether the extension is on for `site`. */
  readonly read: (site: SwitchableSite) => string;
  /**
   * An expression that turns it for `site`, and answers, as `SiteTurned`,
   * the mode the site had before, and whether it is on there now.
   */
  readonly turn: (site: SwitchableSite, to: SiteTurn) => string;
}

const UBOL_SWITCH: SiteSwitch = {
  page: "dashboard.html",
  read: (site) =>
    `chrome.runtime.sendMessage({ what: "getFilteringMode", hostname: ${JSON.stringify(site)} }).then((level) => level > 0)`,
  turn: (site, to) => `(async () => {
    const hostname = ${JSON.stringify(site)};
    const before = await chrome.runtime.sendMessage({ what: "getFilteringMode", hostname });
    const level = ${
      !to.on
        ? "0"
        : to.mode !== null
          ? String(to.mode)
          : `Math.max(1, await chrome.runtime.sendMessage({ what: "getDefaultFilteringMode" }))`
    };
    const now = await chrome.runtime.sendMessage({ what: "setFilteringMode", hostname, level });
    return { before: before > 0 ? before : null, on: now > 0 };
  })()`,
};

/** The switch for one site of the extension `id`, if it has one. */
export const siteSwitchOf = (id: BrowserExtensionId): SiteSwitch | null =>
  id === UBLOCK_ORIGIN_LITE.id ? UBOL_SWITCH : null;

/** What a switch's `read` answers. */
export const decodeSiteOn = Schema.decodeUnknownEffect(Schema.Boolean);

/** What a switch's `turn` answers: the mode the site had before, null when it was off, and whether it is on now. */
const SiteTurned = Schema.Struct({ before: Schema.NullOr(SiteMode), on: Schema.Boolean });
export type SiteTurned = typeof SiteTurned.Type;
export const decodeSiteTurned = Schema.decodeUnknownEffect(SiteTurned);
