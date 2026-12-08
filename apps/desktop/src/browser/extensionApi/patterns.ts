// SPDX-License-Identifier: AGPL-3.0-or-later

// Chrome's match patterns (**Read**,
// https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns):
// `<all_urls>`, or `<scheme>://<host><path>`, where the scheme `*` is any of
// the web's, the host `*` any, `*.` before a host that host and any under it,
// and `*` in the path any run of characters. A pattern that is none of these
// matches nothing.

/** The schemes `*` stands for. */
const WEB = new Set(["http", "https", "ws", "wss"]);
/** The schemes `<all_urls>` covers. */
const ALL_URLS = new Set([...WEB, "ftp", "file"]);

export interface MatchPattern {
  /** Whether it covers `url`. */
  readonly matches: (url: URL) => boolean;
  /** Whether every address `other` covers, it covers too. */
  readonly covers: (other: MatchPattern) => boolean;
  /** The pattern as written. */
  readonly text: string;
}

/** A pattern's parts: the schemes it covers, its host (`*`, `*.<host>`, `<host>`, or none for files), and its path. */
interface Parts {
  readonly schemes: ReadonlySet<string>;
  readonly host: string;
  readonly path: string;
}

const glob = (path: string) =>
  new RegExp(
    `^${path
      .split("*")
      .map((part) => part.replaceAll(/[\\^$+?.()|[\]{}]/g, "\\$&"))
      .join(".*")}$`,
    "s",
  );

/** Whether the host rule `rule` takes the host `host`, itself a rule when `*` is in it. */
const hostTakes = (rule: string, host: string) => {
  if (rule === "*") return true;
  if (!rule.startsWith("*.")) return host === rule;
  const under = rule.slice(2);
  const named = host.startsWith("*.") ? host.slice(2) : host;
  return named === under || named.endsWith(`.${under}`);
};

const partsOf = (text: string): Parts | null => {
  if (text === "<all_urls>") return { schemes: ALL_URLS, host: "*", path: "/*" };
  const parsed = /^(\*|[a-z][a-z0-9+.-]*):\/\/([^/]*)(\/.*)$/.exec(text);
  if (parsed === null) return null;
  const [, scheme = "", host = "", path = ""] = parsed;
  if (scheme !== "*" && !ALL_URLS.has(scheme)) return null;
  if (scheme === "file" ? host !== "" && host !== "*" : host === "") return null;
  if (
    host.includes("*") &&
    host !== "*" &&
    !(host.startsWith("*.") && !host.slice(2).includes("*"))
  )
    return null;
  return {
    schemes: scheme === "*" ? WEB : new Set([scheme]),
    host: scheme === "file" ? "*" : host.replace(/:\d+$/, "").toLowerCase(),
    path,
  };
};

/** The pattern `text`, or `null` when Chrome would not take it. */
export const matchPattern = (text: string): MatchPattern | null => {
  const parts = partsOf(text);
  if (parts === null) return null;
  const pathRule = glob(parts.path);
  const pattern: MatchPattern = {
    text,
    matches: (url) =>
      parts.schemes.has(url.protocol.slice(0, -1)) &&
      (url.protocol === "file:" || hostTakes(parts.host, url.hostname.toLowerCase())) &&
      pathRule.test(`${url.pathname}${url.search}`),
    covers: (other) => {
      const inner = partsOf(other.text);
      return (
        inner !== null &&
        [...inner.schemes].every((scheme) => parts.schemes.has(scheme)) &&
        hostTakes(parts.host, inner.host) &&
        // A path with `*` in it is text the glob takes too: `*` takes `*`.
        pathRule.test(inner.path)
      );
    },
  };
  return pattern;
};

/** Whether one of `patterns` covers every address `pattern` covers. */
export const anyCovers = (patterns: Iterable<string>, pattern: string): boolean => {
  const inner = matchPattern(pattern);
  if (inner === null) return false;
  for (const each of patterns) if (matchPattern(each)?.covers(inner) === true) return true;
  return false;
};

/** Whether any of `patterns` covers `url`. */
export const anyMatches = (patterns: Iterable<string>, url: string): boolean => {
  const parsed = URL.parse(url);
  if (parsed === null) return false;
  for (const pattern of patterns) if (matchPattern(pattern)?.matches(parsed) === true) return true;
  return false;
};

/** Whether `title` fits `pattern`, where `*` is any run of characters, as `tabs.query` takes it. */
export const titleMatches = (pattern: string, title: string): boolean => glob(pattern).test(title);
