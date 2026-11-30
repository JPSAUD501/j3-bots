// SPDX-License-Identifier: AGPL-3.0-or-later
import { getDomain } from "tldts";

// Sites as J3 Bots names them: registrable domains, by the public suffix
// list's ICANN part alone, as the server's sign-ins do, so `mail.example.co.uk`
// is `example.co.uk`'s.

/** The site of `host`, or itself when it has none, as an address of the computer's. */
export const siteOfHost = (host: string): string => {
  const bare = host
    .replace(/^\./, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  return getDomain(bare, { allowPrivateDomains: false }) ?? bare;
};

/**
 * The site of the page at `url`, when it is one that can be shared: an
 * `https:` page of a name under a public suffix. None for anything else.
 */
export const shareableSite = (url: string | undefined): string | undefined => {
  if (url === undefined) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return undefined;
    const site = getDomain(parsed.hostname, { allowPrivateDomains: false });
    return site === null ? undefined : site;
  } catch {
    return undefined;
  }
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
