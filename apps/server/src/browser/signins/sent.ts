// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCookie } from "@j3-bots/contracts";

/** Whether `host` is `domain` or a name under it, as RFC 6265 domain-matches them. */
const domainMatch = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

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
  if (cookie.hostOnly ? host !== domain : !domainMatch(host, domain)) return false;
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


/** The path a cookie set by `url` without one gets: its directory, as RFC 6265 defaults it. */
const defaultPath = (url: URL): string => {
  const path = url.pathname;
  if (!path.startsWith("/")) return "/";
  const last = path.lastIndexOf("/");
  return last <= 0 ? "/" : path.slice(0, last);
};

const SAME_SITE: Readonly<Record<string, BrowserCookie["sameSite"]>> = {
  strict: "strict",
  lax: "lax",
  none: "no_restriction",
};

/**
 * The cookie one `Set-Cookie` line of an answer from `url` sets, at
 * `nowSeconds`, as RFC 6265 reads it: host-only unless it names a domain
 * `url`'s host is in, which is not a bare top-level name. None when the line
 * sets nothing a browser would keep; one already expired removes the cookie
 * of its key.
 */
export const cookieSetBy = (
  line: string,
  url: URL,
  nowSeconds: number,
): BrowserCookie | undefined => {
  const [pair = "", ...attributes] = line.split(";");
  const at = pair.indexOf("=");
  if (at < 0) return undefined;
  const name = pair.slice(0, at).trim();
  if (name === "") return undefined;
  const host = url.hostname.toLowerCase();
  let domain: string | undefined;
  let path: string | undefined;
  let secure = false;
  let httpOnly = false;
  let sameSite: BrowserCookie["sameSite"] = "unspecified";
  let maxAge: number | undefined;
  let expires: number | undefined;
  for (const attribute of attributes) {
    const equals = attribute.indexOf("=");
    const key = (equals < 0 ? attribute : attribute.slice(0, equals)).trim().toLowerCase();
    const value = equals < 0 ? "" : attribute.slice(equals + 1).trim();
    switch (key) {
      case "domain":
        if (value !== "") domain = value.toLowerCase().replace(/^\./, "");
        break;
      case "path":
        path = value.startsWith("/") ? value : undefined;
        break;
      case "secure":
        secure = true;
        break;
      case "httponly":
        httpOnly = true;
        break;
      case "samesite":
        sameSite = SAME_SITE[value.toLowerCase()] ?? "unspecified";
        break;
      case "max-age": {
        const seconds = Number(value);
        if (/^-?\d+$/.test(value)) maxAge = seconds;
        break;
      }
      case "expires": {
        const time = Date.parse(value);
        if (!Number.isNaN(time)) expires = Math.floor(time / 1000);
        break;
      }
    }
  }
  if (domain !== undefined && (!domain.includes(".") || !domainMatch(host, domain))) {
    return undefined;
  }
  if (secure && url.protocol !== "https:") return undefined;
  const until = maxAge === undefined ? expires : nowSeconds + maxAge;
  return {
    name,
    value: pair.slice(at + 1).trim(),
    domain: domain ?? host,
    hostOnly: domain === undefined,
    path: path ?? defaultPath(url),
    secure,
    httpOnly,
    sameSite,
    ...(until === undefined ? {} : { expires: until }),
  };
};

/** Whether `a` and `b` have one key, so setting `b` replaces `a`. */
export const sameCookie = (a: BrowserCookie, b: BrowserCookie): boolean =>
  a.name === b.name &&
  a.domain.toLowerCase() === b.domain.toLowerCase() &&
  a.hostOnly === b.hostOnly &&
  a.path === b.path &&
  a.partition === undefined &&
  b.partition === undefined;
