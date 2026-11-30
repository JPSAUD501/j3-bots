// SPDX-License-Identifier: AGPL-3.0-or-later
import { getDomain } from "tldts";

// Sites as a linked browser shares them, as the server's sign-ins scope it
// (decision 0141): registrable domains by the whole Public Suffix List, its
// private names included. `mail.example.co.uk` is `example.co.uk`'s, and
// `myapp.vercel.app` is a site of its own, not all of `vercel.app`. An
// address or `localhost` is never one.

/** `host` without a cookie domain's leading dot or an IPv6 address's brackets, lowercase. */
const bareHost = (host: string) =>
  host
    .replace(/^\./, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();

/** The site `host` is shared as, if it is of one. */
export const siteOfHost = (host: string): string | undefined =>
  getDomain(bareHost(host), { allowPrivateDomains: true }) ?? undefined;

/** The site of a web address's origin, such as a partitioned cookie's top-level site. */
export const siteOfOrigin = (origin: string): string | undefined => {
  try {
    const url = new URL(origin);
    return url.protocol === "https:" || url.protocol === "http:"
      ? siteOfHost(url.hostname)
      : undefined;
  } catch {
    return undefined;
  }
};

/** The site of the page at `url`, when it is one that can be shared: an `https:` page of a site. */
export const shareableSite = (url: string | undefined): string | undefined => {
  if (url === undefined) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? siteOfHost(parsed.hostname) : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The site access to `origin` stands for: a site's own name over `https:`
 * (`https://example.com/*`), as the popup's Share asks for it, or the
 * browser's own settings give it. None for any other access.
 */
export const siteOfAccess = (origin: string): string | undefined => {
  const own = /^https:\/\/([^/*]+)\/\*$/.exec(origin)?.[1];
  return own !== undefined && siteOfHost(own) === own ? own : undefined;
};

/**
 * The host permissions a site takes: its own name and every name under it.
 * Over `http:` too: Chrome gives an extension a cookie that is not `Secure`
 * only with access to the site over `http:`.
 */
export const originsOf = (site: string): Array<string> => [
  `https://${site}/*`,
  `https://*.${site}/*`,
  `http://${site}/*`,
  `http://*.${site}/*`,
];
