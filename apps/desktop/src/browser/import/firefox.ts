// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCookie, BrowserCookieSameSite } from "@j3-bots/contracts";
import type { ImportBookmarkRoot, ImportedBookmark } from "@j3-bots/desktop-bridge/browserImport";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Visit } from "../history.ts";
import { type BookmarkNode, flattenBookmarks } from "./bookmarks.ts";
import { VISITS_READ } from "./chromium.ts";
import { openCopy } from "./database.ts";

// A Firefox profile's bookmarks, history and cookies. Read in Firefox's
// source: `places.sqlite` holds the pages (`moz_places`, last visits in
// microseconds since the epoch) and the bookmarks (`moz_bookmarks`), and
// `cookies.sqlite` the cookies (`moz_cookies`), not encrypted.

// ---------------------------------------------------------------------------
// Bookmarks

/** Firefox's root folders, by their fixed ids, as J3 Bots names them. */
const ROOTS: ReadonlyMap<string, ImportBookmarkRoot> = new Map([
  ["toolbar_____", "bar"],
  ["menu________", "menu"],
  ["unfiled_____", "other"],
  ["mobile______", "mobile"],
]);

/** The roots in the order Firefox shows them: the bar first. */
const ROOT_ORDER: ReadonlyArray<ImportBookmarkRoot> = ["bar", "menu", "other", "mobile"];

/** A row of `moz_bookmarks`: 1 a bookmark, 2 a folder, 3 a separator. */
const BookmarkRow = Schema.Struct({
  id: Schema.Number,
  type: Schema.Number,
  parent: Schema.Number,
  title: Schema.NullOr(Schema.String),
  guid: Schema.String,
  url: Schema.NullOr(Schema.String),
});
type BookmarkRow = typeof BookmarkRow.Type;

/** The bookmarks `rows` hold, in their folders' order, under the roots J3 Bots takes. */
export const firefoxBookmarks = (
  rows: ReadonlyArray<BookmarkRow>,
): ReadonlyArray<ImportedBookmark> => {
  const children = new Map<number, Array<BookmarkRow>>();
  for (const row of rows) {
    const siblings = children.get(row.parent);
    if (siblings === undefined) children.set(row.parent, [row]);
    else siblings.push(row);
  }
  /** A folder's tree; a folder seen on the way down is not entered again. */
  const under = (id: number, seen: ReadonlySet<number>): ReadonlyArray<BookmarkNode> =>
    (children.get(id) ?? []).flatMap((row): ReadonlyArray<BookmarkNode> => {
      if (row.type === 1 && row.url !== null)
        return [{ _tag: "link", title: row.title ?? "", url: row.url }];
      if (row.type !== 2 || seen.has(row.id)) return [];
      return [
        {
          _tag: "folder",
          title: row.title ?? "",
          children: under(row.id, new Set([...seen, row.id])),
        },
      ];
    });
  const roots = rows
    .flatMap((row) => {
      const root = ROOTS.get(row.guid);
      return root === undefined ? [] : [[root, row.id] as const];
    })
    .toSorted(([a], [b]) => ROOT_ORDER.indexOf(a) - ROOT_ORDER.indexOf(b));
  return flattenBookmarks(roots.map(([root, id]) => [root, under(id, new Set([id]))] as const));
};

/** The bookmarks of the profile in `folder`. */
export const readFirefoxBookmarks = Effect.fn("BrowserImport.firefoxBookmarks")(function* (
  folder: string,
) {
  const path = yield* Path.Path;
  const sql = yield* openCopy(path.join(folder, "places.sqlite"));
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: BookmarkRow,
    execute: () => sql`
      SELECT b.id, b.type, b.parent, b.title, b.guid, p.url
      FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk
      ORDER BY b.parent, b.position`,
  })(undefined);
  return firefoxBookmarks(rows);
}, Effect.scoped);

// ---------------------------------------------------------------------------
// History

const HistoryRow = Schema.Struct({
  url: Schema.String,
  title: Schema.NullOr(Schema.String),
  visited: Schema.Number,
});

/** The latest visits of the profile in `folder`, the latest first. */
export const readFirefoxHistory = Effect.fn("BrowserImport.firefoxHistory")(function* (
  folder: string,
) {
  const path = yield* Path.Path;
  const sql = yield* openCopy(path.join(folder, "places.sqlite"));
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: HistoryRow,
    execute: () => sql`
      SELECT url, title, CAST(last_visit_date / 1000 AS INTEGER) AS visited
      FROM moz_places WHERE hidden = 0 AND last_visit_date IS NOT NULL
      ORDER BY last_visit_date DESC LIMIT ${VISITS_READ}`,
  })(undefined);
  return rows.flatMap(({ url, title, visited }): ReadonlyArray<Visit> =>
    url.length <= 8192 && /^https?:\/\//i.test(url) && visited > 0
      ? [{ url, title: (title ?? "").slice(0, 1024), at: visited, byBot: false }]
      : [],
  );
}, Effect.scoped);

// ---------------------------------------------------------------------------
// Cookies

/**
 * A row of `moz_cookies`. Only cookies of the profile's plain sites are
 * read: `originAttributes` is empty. A container's, a private window's and a
 * partitioned cookie's name what they are kept apart for, and stay out.
 */
const CookieRow = Schema.Struct({
  name: Schema.String,
  value: Schema.String,
  host: Schema.String,
  path: Schema.String,
  expiry: Schema.Number,
  isSecure: Schema.Number,
  isHttpOnly: Schema.Number,
  sameSite: Schema.Number,
});
type CookieRow = typeof CookieRow.Type;

/**
 * Firefox's SameSite: 1 Lax, 2 Strict. Its 0 is both "None" and "not given",
 * which Chromium tells apart; it is taken as not given, which Chromium reads
 * as Lax, and which never refuses a cookie that is not `Secure`.
 */
const sameSiteOf = (sameSite: number): BrowserCookieSameSite =>
  sameSite === 1 ? "lax" : sameSite === 2 ? "strict" : "unspecified";

/** A cookie of `rows` as every host writes it, none expired at `nowMs`. */
export const firefoxCookies = (
  rows: ReadonlyArray<CookieRow>,
  nowMs: number,
): ReadonlyArray<BrowserCookie> =>
  rows.flatMap((row): ReadonlyArray<BrowserCookie> => {
    // In seconds in older versions of Firefox and in milliseconds in newer
    // ones (Assumed): a value too large to be seconds is milliseconds.
    const expires = row.expiry > 100_000_000_000 ? row.expiry / 1000 : row.expiry;
    const domain = row.host.replace(/^\./, "");
    if (expires * 1000 <= nowMs || domain === "" || !row.path.startsWith("/")) return [];
    return [
      {
        name: row.name,
        value: row.value,
        domain,
        hostOnly: !row.host.startsWith("."),
        path: row.path,
        secure: row.isSecure === 1,
        httpOnly: row.isHttpOnly === 1,
        sameSite: sameSiteOf(row.sameSite),
        expires: Math.floor(expires),
      },
    ];
  });

/**
 * Whether the profile in `folder` keeps any cookie J3 Bots would read, told
 * without reading one: what Settings shows before the person asks for them.
 */
export const hasFirefoxCookies = Effect.fn("BrowserImport.hasFirefoxCookies")(function* (
  folder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(folder, "cookies.sqlite");
  if (!(yield* fs.exists(file))) return false;
  const sql = yield* openCopy(file);
  const [found] = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ some: Schema.Number }),
    execute: () => sql`
      SELECT EXISTS (SELECT 1 FROM moz_cookies WHERE originAttributes = '') AS some`,
  })(undefined);
  return found !== undefined && found.some === 1;
}, Effect.scoped);

/** The cookies of the profile in `folder`, none expired: none when it keeps none. */
export const readFirefoxCookies = Effect.fn("BrowserImport.firefoxCookies")(function* (
  folder: string,
  nowMs: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(folder, "cookies.sqlite");
  if (!(yield* fs.exists(file))) return [];
  const sql = yield* openCopy(file);
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: CookieRow,
    execute: () => sql`
      SELECT name, value, host, path, expiry, isSecure, isHttpOnly, sameSite
      FROM moz_cookies WHERE originAttributes = ''`,
  })(undefined);
  return firefoxCookies(rows, nowMs);
}, Effect.scoped);
