// SPDX-License-Identifier: AGPL-3.0-or-later

// Chrome's match patterns (**Read**,
// https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns,
// and Chromium's `extensions/common/url_pattern.cc` at `c80493afbd9b`):
// `<all_urls>`, or `<scheme>://<host><path>`. The scheme `*` is any of the
// web's; the host `*` is any, `*.<name>` is that name and any under it, and
// a host may end with a port, `:<number>` or `:*`, any port when it names
// none; the path starts with `/`, and `*` in it is any run of characters,
// matched against the address's path and query. A `file` pattern names no
// host. A pattern that is none of these matches nothing.
//
// A site is a pattern for one host, or a host and those under it, on the
// web's schemes, at any path: what the person names for an extension's site
// access, and what it can be narrowed to (`narrowToSite`).

/** The schemes `*` stands for. */
const WEB: ReadonlySet<string> = new Set(["http", "https", "ws", "wss"]);
/** The schemes `<all_urls>` covers. */
const ALL_URLS: ReadonlySet<string> = new Set([...WEB, "ftp", "file"]);
/** The schemes a site may name: one of them, or `*` for both. */
const SITE_SCHEMES: ReadonlySet<string> = new Set(["http", "https"]);

/** A pattern's host: any, a name and those under it, a name alone, or none, as a `file` pattern has. */
type Host =
  | { readonly _tag: "any" }
  | { readonly _tag: "name"; readonly name: string; readonly under: boolean }
  | { readonly _tag: "none" };

export interface MatchPattern {
  readonly schemes: ReadonlySet<string>;
  readonly host: Host;
  /** A port, as digits, or `*` for any. */
  readonly port: string;
  readonly path: string;
  /** The pattern as Chrome writes it, which `matchPattern` reads back to the same. */
  readonly text: string;
}

/** A pattern for a site: the web's schemes, a named host, any path. */
export interface SitePattern extends MatchPattern {
  readonly host: { readonly _tag: "name"; readonly name: string; readonly under: boolean };
  readonly path: "/*";
}

/** Whether `text` fits `glob`, where `*` in `glob` is any run of characters, and every other one itself. */
export const globMatches = (glob: string, text: string): boolean => {
  let at = 0;
  let from = 0;
  // Where the last `*` was, and where in `text` it was last tried to end.
  let star = -1;
  let starAt = 0;
  while (at < text.length) {
    if (from < glob.length && glob[from] === "*") {
      star = from;
      starAt = at;
      from += 1;
    } else if (from < glob.length && glob[from] === text[at]) {
      from += 1;
      at += 1;
    } else if (star !== -1) {
      from = star + 1;
      starAt += 1;
      at = starAt;
    } else return false;
  }
  while (from < glob.length && glob[from] === "*") from += 1;
  return from === glob.length;
};

const isDigits = (text: string) =>
  text.length > 0 && [...text].every((character) => character >= "0" && character <= "9");

/** A host's name with no `*` and none of the characters that end a host in an address. */
const isHostName = (name: string) =>
  name.length > 0 &&
  ![...name].some((character) => "*/?#@\\ ".includes(character) || character.charCodeAt(0) < 32);

const schemeText = (schemes: ReadonlySet<string>) =>
  schemes === WEB || (schemes.size === WEB.size && [...WEB].every((each) => schemes.has(each)))
    ? "*"
    : ([...schemes][0] ?? "");

const hostText = (host: Host) =>
  host._tag === "any" ? "*" : host._tag === "none" ? "" : `${host.under ? "*." : ""}${host.name}`;

const textOf = (parts: Omit<MatchPattern, "text">) =>
  parts.schemes === ALL_URLS
    ? "<all_urls>"
    : `${schemeText(parts.schemes)}://${hostText(parts.host)}${parts.port === "*" ? "" : `:${parts.port}`}${parts.path}`;

const patternOf = (parts: Omit<MatchPattern, "text">): MatchPattern => ({
  ...parts,
  text: textOf(parts),
});

/** The pattern `text`, or `null` when Chrome would not take it. */
export const matchPattern = (text: string): MatchPattern | null => {
  if (text === "<all_urls>")
    return { schemes: ALL_URLS, host: { _tag: "any" }, port: "*", path: "/*", text };
  const split = text.indexOf("://");
  if (split <= 0) return null;
  const scheme = text.slice(0, split);
  if (scheme !== "*" && !ALL_URLS.has(scheme)) return null;
  const rest = text.slice(split + 3);
  const slash = rest.indexOf("/");
  if (slash === -1) return null;
  const authority = rest.slice(0, slash);
  const path = rest.slice(slash);
  if (scheme === "file") {
    if (authority !== "" && authority !== "*") return null;
    return patternOf({ schemes: new Set(["file"]), host: { _tag: "none" }, port: "*", path });
  }
  // A port follows the host's last colon, past an IPv6 address's brackets.
  const close = authority.lastIndexOf("]");
  const colon = authority.lastIndexOf(":");
  const hasPort = colon > close;
  const hostPart = (hasPort ? authority.slice(0, colon) : authority).toLowerCase();
  const port = hasPort ? authority.slice(colon + 1) : "*";
  if (port !== "*" && !(isDigits(port) && Number(port) <= 65_535)) return null;
  const host: Host | null =
    hostPart === "*"
      ? { _tag: "any" }
      : hostPart.startsWith("*.") && isHostName(hostPart.slice(2))
        ? { _tag: "name", name: hostPart.slice(2), under: true }
        : isHostName(hostPart)
          ? { _tag: "name", name: hostPart, under: false }
          : null;
  if (host === null) return null;
  return patternOf({ schemes: scheme === "*" ? WEB : new Set([scheme]), host, port, path });
};

/** The site `text` names, or `null` when it is not one: a pattern for a named host on the web, at any path. */
export const sitePattern = (text: string): SitePattern | null => {
  const pattern = matchPattern(text);
  if (pattern === null || pattern.host._tag !== "name" || pattern.path !== "/*") return null;
  if (![...pattern.schemes].every((scheme) => WEB.has(scheme))) return null;
  if (![...pattern.schemes].some((scheme) => SITE_SCHEMES.has(scheme))) return null;
  return { ...pattern, host: pattern.host, path: "/*" };
};

/** Whether the host rule `rule` takes every host `host` takes. */
const hostWithin = (host: Host, rule: Host): boolean => {
  if (rule._tag === "any") return true;
  if (rule._tag === "none" || host._tag === "none") return rule._tag === host._tag;
  if (host._tag === "any") return false;
  if (!rule.under) return !host.under && host.name === rule.name;
  return host.name === rule.name || host.name.endsWith(`.${rule.name}`);
};

/** The hosts both `a` and `b` take, as one rule, or `null` when they share none. */
const hostsBoth = (a: Host, b: Host): Host | null => {
  if (hostWithin(a, b)) return a;
  if (hostWithin(b, a)) return b;
  return null;
};

const portWithin = (port: string, rule: string) => rule === "*" || port === rule;

const schemesBoth = (a: ReadonlySet<string>, b: ReadonlySet<string>): ReadonlySet<string> => {
  if (a === b) return a;
  const both = new Set([...a].filter((scheme) => b.has(scheme)));
  // `*` again where both are the web's, so it writes as `*`.
  return both.size === WEB.size && [...WEB].every((scheme) => both.has(scheme)) ? WEB : both;
};

/** Whether `pattern` covers `url`. */
const patternMatches = (pattern: MatchPattern, url: URL): boolean => {
  const scheme = url.protocol.slice(0, -1);
  if (!pattern.schemes.has(scheme)) return false;
  if (scheme !== "file") {
    const host: Host = { _tag: "name", name: url.hostname.toLowerCase(), under: false };
    if (!hostWithin(host, pattern.host)) return false;
    if (pattern.port !== "*" && url.port !== pattern.port) return false;
  }
  return globMatches(pattern.path, `${url.pathname}${url.search}`);
};

/**
 * Whether every address `inner` covers, `outer` covers too. A path with
 * `*` in it counts as written, so `/*` covers `/a*` and `/a*` does not
 * cover `/*`.
 */
const patternCovers = (outer: MatchPattern, inner: MatchPattern): boolean =>
  [...inner.schemes].every((scheme) => outer.schemes.has(scheme)) &&
  hostWithin(inner.host, outer.host) &&
  portWithin(inner.port, outer.port) &&
  globMatches(outer.path, inner.path);

/**
 * What `pattern` covers on `site`: the addresses both cover, as one pattern
 * (a site's path takes any, so the pattern's own stays), or `null` when
 * they share none.
 */
export const narrowToSite = (pattern: MatchPattern, site: SitePattern): MatchPattern | null => {
  const schemes = schemesBoth(pattern.schemes, site.schemes);
  if (schemes.size === 0) return null;
  const host = hostsBoth(pattern.host, site.host);
  if (host === null) return null;
  const port =
    pattern.port === "*" || pattern.port === site.port
      ? site.port
      : site.port === "*"
        ? pattern.port
        : null;
  if (port === null) return null;
  return patternOf({ schemes, host, port, path: pattern.path });
};

/** Whether `site` covers every address `pattern` does. */
export const withinSite = (pattern: MatchPattern, site: SitePattern): boolean =>
  patternCovers(site, pattern);

/** Whether any of `patterns` covers `url`; a pattern Chrome would not take covers nothing. */
export const anyMatches = (patterns: Iterable<string>, url: string): boolean => {
  const parsed = URL.parse(url);
  if (parsed === null) return false;
  for (const each of patterns) {
    const pattern = matchPattern(each);
    if (pattern !== null && patternMatches(pattern, parsed)) return true;
  }
  return false;
};

/** Whether one of `patterns` covers every address `pattern` covers. */
export const anyCovers = (patterns: Iterable<string>, pattern: string): boolean => {
  const inner = matchPattern(pattern);
  if (inner === null) return false;
  for (const each of patterns) {
    const outer = matchPattern(each);
    if (outer !== null && patternCovers(outer, inner)) return true;
  }
  return false;
};
