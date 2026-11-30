// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCookie, BrowserCookieKey } from "@j3-bots/contracts";

// A cookie as `chrome.cookies` gives and takes it, and as the sign-ins carry
// it (`BrowserCookie`): the domain without its leading dot, the expiry of a
// session cookie left out, and a partitioned cookie under its whole
// partition. Chrome's SameSite values are the sign-ins' own.

/** The parts of `chrome.cookies.Cookie` the link reads. */
export interface ChromeCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: "no_restriction" | "lax" | "strict" | "unspecified";
  readonly session: boolean;
  readonly expirationDate?: number | undefined;
  readonly partitionKey?:
    | {
        readonly topLevelSite?: string | undefined;
        readonly hasCrossSiteAncestor?: boolean | undefined;
      }
    | undefined;
}

/** What `chrome.cookies.set` takes. */
export interface ChromeCookieSet {
  readonly url: string;
  readonly name: string;
  readonly value: string;
  readonly domain?: string;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: "no_restriction" | "lax" | "strict" | "unspecified";
  readonly expirationDate?: number;
  readonly partitionKey?: { readonly topLevelSite: string; readonly hasCrossSiteAncestor: boolean };
}

/** What `chrome.cookies.remove` takes. */
export interface ChromeCookieRemove {
  readonly url: string;
  readonly name: string;
  readonly partitionKey?: { readonly topLevelSite: string; readonly hasCrossSiteAncestor: boolean };
}

/**
 * `cookie` as the sign-ins carry it. None for one under an opaque partition,
 * which no address names and so cannot be set again.
 */
export const fromChrome = (cookie: ChromeCookie): BrowserCookie | undefined => {
  const partition = cookie.partitionKey;
  if (partition !== undefined && (partition.topLevelSite ?? "") === "") return undefined;
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain.replace(/^\./, ""),
    hostOnly: cookie.hostOnly,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    ...(cookie.session || cookie.expirationDate === undefined
      ? {}
      : { expires: cookie.expirationDate }),
    ...(partition?.topLevelSite === undefined
      ? {}
      : {
          partition: {
            topLevelSite: partition.topLevelSite,
            hasCrossSiteAncestor: partition.hasCrossSiteAncestor ?? false,
          },
        }),
  };
};

/**
 * The address a cookie is set and removed at: its own domain and path, over
 * `https:` for a secure one. A domain cookie is set at its domain's own
 * name, which it covers too.
 */
const urlOf = (cookie: BrowserCookieKey & { readonly secure?: boolean }) =>
  `${cookie.secure === false ? "http" : "https"}://${cookie.domain}${cookie.path}`;

/** What `chrome.cookies.set` takes to set `cookie`. */
export const toChromeSet = (cookie: BrowserCookie): ChromeCookieSet => ({
  url: urlOf(cookie),
  name: cookie.name,
  value: cookie.value,
  // Without a domain, Chrome sets a cookie for the address's host alone.
  ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
  path: cookie.path,
  secure: cookie.secure,
  httpOnly: cookie.httpOnly,
  sameSite: cookie.sameSite,
  ...(cookie.expires === undefined ? {} : { expirationDate: cookie.expires }),
  ...(cookie.partition === undefined ? {} : { partitionKey: cookie.partition }),
});

/** What `chrome.cookies.remove` takes to remove the cookie of `key`. */
export const toChromeRemove = (key: BrowserCookieKey): ChromeCookieRemove => ({
  url: urlOf(key),
  name: key.name,
  ...(key.partition === undefined ? {} : { partitionKey: key.partition }),
});

/** A string that names a cookie as its key does: setting one of the same key replaces it. */
export const keyText = (key: BrowserCookieKey): string =>
  JSON.stringify([
    key.name,
    key.domain,
    key.hostOnly,
    key.path,
    key.partition?.topLevelSite ?? null,
    key.partition?.hasCrossSiteAncestor ?? null,
  ]);

/** The key of `cookie`. */
export const keyOf = (cookie: BrowserCookie): BrowserCookieKey => ({
  name: cookie.name,
  domain: cookie.domain,
  hostOnly: cookie.hostOnly,
  path: cookie.path,
  ...(cookie.partition === undefined ? {} : { partition: cookie.partition }),
});
