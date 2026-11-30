// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserSite } from "@j3-bots/contracts";
import { getDomain } from "tldts";

// What J3 Bots calls a site, wherever it names one: the shared sign-ins and
// their list in Settings, a page's permissions, what is brought in from
// another browser, and what a linked browser shares (decision 0141). A site
// is a registrable domain by the whole Public Suffix List, its private names
// included, as browsers draw a site's bounds: `myapp.vercel.app` and
// `otherapp.vercel.app` are two sites, not one `vercel.app`.

/** `host` without a cookie domain's leading dot or an IPv6 address's brackets, lowercase. */
const bareHost = (host: string) =>
  host
    .replace(/^\./, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();

/**
 * The registrable domain `host` belongs to. None for an address,
 * `localhost` or a public suffix (`co.uk`, `vercel.app`).
 */
export const registrableSiteOf = (host: string): BrowserSite | undefined =>
  getDomain(bareHost(host), { allowPrivateDomains: true }) ?? undefined;

/** The site `host` belongs to: its registrable domain, or the host itself where it has none. */
export const siteOfHost = (host: string): BrowserSite => registrableSiteOf(host) ?? bareHost(host);
