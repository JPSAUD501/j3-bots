// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCookie, BrowserCookieSameSite } from "@j3-bots/contracts";
import type { ImportedBookmark } from "@j3-bots/desktop-bridge/browserImport";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import { HISTORY_SIZE, type ImportedVisit } from "../history.ts";
import { type BookmarkNode, flattenBookmarks } from "./bookmarks.ts";
import { type CookieKeys, decryptValue } from "./chromiumCrypto.ts";
import { ImportUnreadable, openCopy } from "./database.ts";

// A Chromium profile's bookmarks, history and cookies (Chrome, Chromium,
// Edge, Brave), from its own files. Read in Chromium's source and checked
// against profiles of Chromium 152: `Bookmarks` is JSON; `History` and
// `Network/Cookies` (`Cookies` before Chromium 96) are SQLite, with times in
// microseconds since 1601.

/** Milliseconds between 1601-01-01 and the Unix epoch. */
const FROM_1601_MS = 11_644_473_600_000;

/** How many visits are read: as many as J3 Bots' history keeps. */
export const VISITS_READ = HISTORY_SIZE;

// ---------------------------------------------------------------------------
// Bookmarks

interface ChromiumNode {
  readonly type: string;
  readonly name: string;
  readonly url?: string;
  readonly children?: ReadonlyArray<ChromiumNode>;
}

const ChromiumNode: Schema.Codec<ChromiumNode> = Schema.Struct({
  type: Schema.String,
  name: Schema.String,
  url: Schema.optionalKey(Schema.String),
  children: Schema.optionalKey(
    Schema.Array(Schema.suspend((): Schema.Codec<ChromiumNode> => ChromiumNode)),
  ),
});

const BookmarksFile = Schema.fromJsonString(
  Schema.Struct({
    roots: Schema.Struct({
      bookmark_bar: Schema.optionalKey(ChromiumNode),
      other: Schema.optionalKey(ChromiumNode),
      synced: Schema.optionalKey(ChromiumNode),
    }),
  }),
);
const decodeBookmarksFile = Schema.decodeUnknownOption(BookmarksFile);

const nodeOf = (node: ChromiumNode): ReadonlyArray<BookmarkNode> =>
  node.type === "url" && node.url !== undefined
    ? [{ _tag: "link", title: node.name, url: node.url }]
    : node.type === "folder"
      ? [{ _tag: "folder", title: node.name, children: (node.children ?? []).flatMap(nodeOf) }]
      : [];

const childrenOf = (root: ChromiumNode | undefined) => (root?.children ?? []).flatMap(nodeOf);

/** The bookmarks a `Bookmarks` file holds; none when it is not one. */
const chromiumBookmarks = (text: string): Option.Option<ReadonlyArray<ImportedBookmark>> =>
  Option.map(decodeBookmarksFile(text), ({ roots }) =>
    flattenBookmarks([
      ["bar", childrenOf(roots.bookmark_bar)],
      ["other", childrenOf(roots.other)],
      ["mobile", childrenOf(roots.synced)],
    ]),
  );

/** The bookmarks of the profile in `folder`: none when it keeps none. */
export const readChromiumBookmarks = Effect.fn("BrowserImport.chromiumBookmarks")(function* (
  folder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(folder, "Bookmarks");
  if (!(yield* fs.exists(file))) return [];
  const text = yield* fs.readFileString(file);
  return yield* Effect.fromOption(chromiumBookmarks(text)).pipe(
    Effect.mapError(() => new ImportUnreadable({ detail: "The bookmarks file is damaged." })),
  );
});

// ---------------------------------------------------------------------------
// History

const HistoryRow = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  visited: Schema.Number,
});

/** A page of the history as J3 Bots keeps it, or none for a page it does not keep. */
const visitOf = (url: string, title: string, at: number): ReadonlyArray<ImportedVisit> =>
  url.length <= 8192 && /^https?:\/\//i.test(url) && Number.isSafeInteger(at) && at > 0
    ? [{ url, title: title.slice(0, 1024), at }]
    : [];

/** The latest visits of the profile in `folder`, the latest first: none when it keeps no history. */
export const readChromiumHistory = Effect.fn("BrowserImport.chromiumHistory")(function* (
  folder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(folder, "History");
  if (!(yield* fs.exists(file))) return [];
  const sql = yield* openCopy(file);
  // In milliseconds since 1601, so the number stays exact.
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: HistoryRow,
    execute: () => sql`
      SELECT url, title, CAST(last_visit_time / 1000 AS INTEGER) AS visited
      FROM urls WHERE hidden = 0 AND last_visit_time > 0
      ORDER BY last_visit_time DESC LIMIT ${VISITS_READ}`,
  })(undefined);
  return rows.flatMap((row) => visitOf(row.url, row.title, row.visited - FROM_1601_MS));
}, Effect.scoped);

// ---------------------------------------------------------------------------
// Cookies

/** The cookies' database of the profile in `folder`: under `Network` since Chromium 96. */
const cookiesFile = Effect.fn("BrowserImport.chromiumCookiesFile")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const file of [path.join(folder, "Network", "Cookies"), path.join(folder, "Cookies")]) {
    if (yield* fs.exists(file)) return Option.some(file);
  }
  return Option.none<string>();
});

/** What the cookies' table holds of a cookie, its times in seconds since 1601. */
const CookieRow = Schema.Struct({
  host_key: Schema.String,
  name: Schema.String,
  value: Schema.String,
  encrypted_value: Schema.Uint8Array,
  path: Schema.String,
  expires: Schema.Number,
  has_expires: Schema.Number,
  is_secure: Schema.Number,
  is_httponly: Schema.Number,
  samesite: Schema.Number,
  top_frame_site_key: Schema.String,
  has_cross_site_ancestor: Schema.Number,
});
type CookieRow = typeof CookieRow.Type;

const sameSiteOf = (samesite: number): BrowserCookieSameSite =>
  samesite === 0
    ? "no_restriction"
    : samesite === 1
      ? "lax"
      : samesite === 2
        ? "strict"
        : "unspecified";

/** A profile's cookies, still encrypted, and the version of the database that holds them. */
export interface StoredCookies {
  readonly version: number;
  readonly rows: ReadonlyArray<CookieRow>;
}

/**
 * The cookies of the profile in `folder`, as stored, none expired: their
 * values still encrypted. None when it keeps no cookies.
 */
export const readChromiumCookies = Effect.fn("BrowserImport.chromiumCookies")(function* (
  folder: string,
  nowMs: number,
) {
  const file = yield* cookiesFile(folder);
  if (Option.isNone(file)) return Option.none<StoredCookies>();
  const sql = yield* openCopy(file.value);
  const versions = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ value: Schema.String }),
    execute: () => sql`SELECT value FROM meta WHERE key = 'version'`,
  })(undefined);
  const version = Number(versions[0]?.value ?? "0");
  const columns = new Set(
    (yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ name: Schema.String }),
      execute: () => sql`SELECT name FROM pragma_table_info('cookies')`,
    })(undefined)).map((column) => column.name),
  );
  // Older databases lack the partition's columns, and the oldest SameSite.
  const optional = (column: string, otherwise: string) =>
    sql.unsafe(columns.has(column) ? column : `${otherwise} AS ${column}`);
  const nowSince1601 = Math.floor((nowMs + FROM_1601_MS) / 1000);
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: CookieRow,
    execute: () => sql`
      SELECT host_key, name, value, COALESCE(CAST(encrypted_value AS BLOB), X'') AS encrypted_value, path,
        CAST(expires_utc / 1000000 AS INTEGER) AS expires, has_expires, is_secure, is_httponly,
        ${optional("samesite", "-1")}, ${optional("top_frame_site_key", "''")},
        ${optional("has_cross_site_ancestor", "0")}
      FROM cookies
      WHERE has_expires = 0 OR expires_utc / 1000000 > ${nowSince1601}`,
  })(undefined);
  return Option.some({ version: Number.isInteger(version) ? version : 0, rows });
}, Effect.scoped);

/** The versions of the keys `stored`'s values name: `v10`, `v11`, or none for a value stored plain. */
export const keyVersionsOf = (stored: {
  readonly rows: ReadonlyArray<{ readonly encrypted_value: Uint8Array }>;
}): ReadonlySet<string> =>
  new Set(
    stored.rows.map((row) =>
      row.encrypted_value.length === 0
        ? "plain"
        : Buffer.from(row.encrypted_value.subarray(0, 3)).toString("latin1"),
    ),
  );

/**
 * `stored`'s cookies opened with `keys`, as every host writes them. A cookie
 * whose value does not open is left out.
 */
export const chromiumCookies = (
  stored: StoredCookies,
  keys: CookieKeys,
): ReadonlyArray<BrowserCookie> =>
  stored.rows.flatMap((row): ReadonlyArray<BrowserCookie> => {
    const value = decryptValue({
      plain: row.value,
      encrypted: row.encrypted_value,
      domain: row.host_key,
      version: stored.version,
      keys,
    });
    const domain = row.host_key.replace(/^\./, "");
    if (value === null || domain === "" || !row.path.startsWith("/")) return [];
    return [
      {
        name: row.name,
        value,
        domain,
        hostOnly: !row.host_key.startsWith("."),
        path: row.path,
        secure: row.is_secure === 1,
        httpOnly: row.is_httponly === 1,
        sameSite: sameSiteOf(row.samesite),
        ...(row.has_expires === 1 ? { expires: row.expires - FROM_1601_MS / 1000 } : {}),
        ...(row.top_frame_site_key === ""
          ? {}
          : {
              partition: {
                topLevelSite: row.top_frame_site_key,
                hasCrossSiteAncestor: row.has_cross_site_ancestor === 1,
              },
            }),
      },
    ];
  });
