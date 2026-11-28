// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCookie } from "@j3-bots/contracts";
import { getDomain } from "tldts";

// Another browser's cookies by the sites they are for, as the person picks
// the sites to bring in, and which of them J3 Bots' browser takes.

/** The site a cookie's domain belongs to: its registrable domain, as Settings lists sites. */
export const siteOf = (domain: string): string => {
  const bare = domain.replace(/^\[|\]$/g, "").toLowerCase();
  return getDomain(bare, { allowPrivateDomains: false }) ?? bare;
};

/**
 * Whether Chromium takes `cookie` as it is: a `SameSite=None` cookie must be
 * `Secure`, and so must a `__Secure-` one; a `__Host-` one must be `Secure`,
 * for its host alone, at `/`. Another browser may have kept one it would refuse.
 */
export const writableCookie = (cookie: BrowserCookie): boolean =>
  !(cookie.sameSite === "no_restriction" && !cookie.secure) &&
  !(cookie.name.startsWith("__Secure-") && !cookie.secure) &&
  !(
    cookie.name.startsWith("__Host-") && !(cookie.secure && cookie.hostOnly && cookie.path === "/")
  );

/** The sites `cookies` are for, each with how many, the most first. */
export const sitesOf = (cookies: ReadonlyArray<BrowserCookie>) => {
  const counts = new Map<string, number>();
  for (const cookie of cookies) {
    const site = siteOf(cookie.domain);
    counts.set(site, (counts.get(site) ?? 0) + 1);
  }
  return [...counts]
    .map(([site, count]) => ({ site, cookies: count }))
    .toSorted((a, b) => b.cookies - a.cookies || a.site.localeCompare(b.site));
};
