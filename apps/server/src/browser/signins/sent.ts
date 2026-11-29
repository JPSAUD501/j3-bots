// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCookie } from "@j3-bots/contracts";

/**
 * Whether a browser sends `cookie` with a page's own request to `url` at
 * `nowSeconds`, as RFC 6265 matches a cookie: its domain, its path, `Secure`
 * over HTTPS alone, and not expired. A partitioned cookie is a third-party
 * frame's, never sent with a page's own request.
 */
export const sentWith = (cookie: BrowserCookie, url: URL, nowSeconds: number): boolean => {
  if (cookie.partition !== undefined) return false;
  if (cookie.expires !== undefined && cookie.expires <= nowSeconds) return false;
  if (cookie.secure && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  const domain = cookie.domain.toLowerCase().replace(/^\./, "");
  const domainMatches = cookie.hostOnly
    ? host === domain
    : host === domain || host.endsWith(`.${domain}`);
  if (!domainMatches) return false;
  const path = url.pathname === "" ? "/" : url.pathname;
  return (
    path === cookie.path ||
    (path.startsWith(cookie.path) &&
      (cookie.path.endsWith("/") || path.charAt(cookie.path.length) === "/"))
  );
};

/**
 * The `Cookie` header a browser sends with `cookies` to `url`: longer paths
 * first, as RFC 6265 orders them; none when no cookie goes.
 */
export const cookieHeader = (
  cookies: ReadonlyArray<BrowserCookie>,
  url: URL,
  nowSeconds: number,
): string | undefined => {
  const sent = cookies
    .filter((cookie) => sentWith(cookie, url, nowSeconds))
    .toSorted((a, b) => b.path.length - a.path.length);
  return sent.length === 0
    ? undefined
    : sent.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
};
