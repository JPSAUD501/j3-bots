// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the fixtures are written as the browsers write them
import * as NodeCrypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import {
  chromiumCookies,
  keyVersionsOf,
  readChromiumBookmarks,
  readChromiumCookies,
  readChromiumHistory,
} from "./chromium.ts";
import { deriveKey, ITERATIONS, IV, LINUX_FALLBACK_PASSWORD } from "./chromiumCrypto.ts";
import {
  hasFirefoxCookies,
  readFirefoxBookmarks,
  readFirefoxCookies,
  readFirefoxHistory,
} from "./firefox.ts";
import { sitesOf, writableCookie } from "./sites.ts";
import { chromiumProfilesIn, firefoxProfilesIn } from "./sources.ts";

// Made-up profiles, written as each browser writes its files.

const NOW = Date.parse("2026-11-20T10:00:00Z");
const DAY_MS = 86_400_000;
/** Milliseconds between 1601-01-01 and the Unix epoch. */
const FROM_1601_MS = 11_644_473_600_000;
/** `ms` since the epoch as Chromium stores a time: microseconds since 1601, past what a double holds exactly. */
const chromiumTime = (ms: number) => (BigInt(ms) + BigInt(FROM_1601_MS)) * 1000n;

/** A made-up password a keyring would keep for the browser. */
const KEYRING_PASSWORD = "a made-up keyring password";

/** A value as Chromium encrypts it, its domain's digest first in a database of version 24. */
const encrypted = (prefix: "v10" | "v11", password: string, domain: string, value: string) => {
  const key = deriveKey(password, ITERATIONS.linux);
  const cipher = NodeCrypto.createCipheriv("aes-128-cbc", key, IV);
  const digest = NodeCrypto.createHash("sha256").update(domain).digest();
  return Buffer.concat([
    Buffer.from(prefix, "latin1"),
    cipher.update(Buffer.concat([digest, Buffer.from(value)])),
    cipher.final(),
  ]);
};

const profileFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
});

const writeChromiumProfile = Effect.fn(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.writeFileString(
    path.join(folder, "Bookmarks"),
    JSON.stringify({
      roots: {
        bookmark_bar: {
          type: "folder",
          name: "Bookmarks bar",
          children: [
            { type: "url", name: "Docs", url: "https://docs.example.com/" },
            {
              type: "folder",
              name: "Work",
              children: [
                { type: "url", name: "Board", url: "https://board.example.com/team" },
                { type: "url", name: "Script", url: "javascript:alert(1)" },
              ],
            },
          ],
        },
        other: {
          type: "folder",
          name: "Other bookmarks",
          children: [{ type: "url", name: "Recipes", url: "http://recipes.example.org/" }],
        },
        synced: { type: "folder", name: "Mobile bookmarks", children: [] },
      },
      version: 1,
    }),
  );
  const history = new DatabaseSync(path.join(folder, "History"));
  history.exec(
    "CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER)",
  );
  const visit = history.prepare(
    "INSERT INTO urls (url, title, last_visit_time, hidden) VALUES (?, ?, ?, ?)",
  );
  visit.run("https://docs.example.com/", "Docs", chromiumTime(NOW - DAY_MS), 0);
  visit.run("https://board.example.com/team", "Board", chromiumTime(NOW - 2 * DAY_MS), 0);
  visit.run("https://hidden.example.com/frame", "Frame", chromiumTime(NOW), 1);
  visit.run("chrome://settings/", "Settings", chromiumTime(NOW), 0);
  history.close();
  yield* fs.makeDirectory(path.join(folder, "Network"));
  const cookies = new DatabaseSync(path.join(folder, "Network", "Cookies"));
  cookies.exec(`
    CREATE TABLE meta (key TEXT, value TEXT);
    INSERT INTO meta VALUES ('version', '24');
    CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT,
      expires_utc INTEGER, has_expires INTEGER, is_secure INTEGER, is_httponly INTEGER,
      samesite INTEGER, top_frame_site_key TEXT, has_cross_site_ancestor INTEGER)`);
  const cookie = cookies.prepare("INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const later = chromiumTime(NOW + 30 * DAY_MS);
  cookie.run(
    ".example.com",
    "sid",
    "",
    encrypted("v11", KEYRING_PASSWORD, ".example.com", "keyring-value"),
    "/",
    later,
    1,
    1,
    1,
    1,
    "",
    0,
  );
  cookie.run(
    "shop.example.org",
    "cart",
    "plain-value",
    new Uint8Array(),
    "/",
    0,
    0,
    0,
    0,
    -1,
    "",
    0,
  );
  cookie.run(
    "a.example.net",
    "basic",
    "",
    encrypted("v10", LINUX_FALLBACK_PASSWORD, "a.example.net", "fallback-value"),
    "/app",
    later,
    1,
    1,
    0,
    0,
    "https://example.net",
    1,
  );
  cookie.run(
    ".old.example.net",
    "gone",
    "old",
    new Uint8Array(),
    "/",
    chromiumTime(NOW - DAY_MS),
    1,
    0,
    0,
    0,
    "",
    0,
  );
  // A value moved from another domain's row does not open as this one's.
  cookie.run(
    "other.example",
    "moved",
    "",
    encrypted("v11", KEYRING_PASSWORD, ".example.com", "keyring-value"),
    "/",
    later,
    1,
    1,
    0,
    0,
    "",
    0,
  );
  cookies.close();
});

describe("a Chromium profile", () => {
  it.effect("gives its web bookmarks, each folder before what it holds", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeChromiumProfile(folder);
      assert.deepStrictEqual(yield* readChromiumBookmarks(folder), [
        { _tag: "link", title: "Docs", url: "https://docs.example.com/", parent: "bar" },
        { _tag: "folder", title: "Work", parent: "bar" },
        { _tag: "link", title: "Board", url: "https://board.example.com/team", parent: 1 },
        { _tag: "link", title: "Recipes", url: "http://recipes.example.org/", parent: "other" },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives the web pages it visited, the latest first, at the time it visited them", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeChromiumProfile(folder);
      assert.deepStrictEqual(yield* readChromiumHistory(folder), [
        { url: "https://docs.example.com/", title: "Docs", at: NOW - DAY_MS, byBot: false },
        {
          url: "https://board.example.com/team",
          title: "Board",
          at: NOW - 2 * DAY_MS,
          byBot: false,
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("opens its cookies only with the keys they were encrypted with", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeChromiumProfile(folder);
      const stored = Option.getOrThrow(yield* readChromiumCookies(folder, NOW));
      assert.deepStrictEqual([...keyVersionsOf(stored)].toSorted(), ["plain", "v10", "v11"]);
      const fallback = deriveKey(LINUX_FALLBACK_PASSWORD, ITERATIONS.linux);
      const withoutKeyring = chromiumCookies(stored, { v10: fallback, v11: null });
      assert.deepStrictEqual(
        withoutKeyring.map((cookie) => cookie.value),
        ["plain-value", "fallback-value"],
      );
      const opened = chromiumCookies(stored, {
        v10: fallback,
        v11: deriveKey(KEYRING_PASSWORD, ITERATIONS.linux),
      });
      const expires = Math.floor((NOW + 30 * DAY_MS) / 1000);
      assert.deepStrictEqual(opened, [
        {
          name: "sid",
          value: "keyring-value",
          domain: "example.com",
          hostOnly: false,
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
          expires,
        },
        {
          name: "cart",
          value: "plain-value",
          domain: "shop.example.org",
          hostOnly: true,
          path: "/",
          secure: false,
          httpOnly: false,
          sameSite: "unspecified",
        },
        {
          name: "basic",
          value: "fallback-value",
          domain: "a.example.net",
          hostOnly: true,
          path: "/app",
          secure: true,
          httpOnly: false,
          sameSite: "no_restriction",
          expires,
          partition: { topLevelSite: "https://example.net", hasCrossSiteAncestor: true },
        },
      ]);
      assert.deepStrictEqual(sitesOf(opened.filter(writableCookie)), [
        { site: "example.com", cookies: 1 },
        { site: "example.net", cookies: 1 },
        { site: "example.org", cookies: 1 },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

const writeFirefoxProfile = Effect.fn(function* (folder: string) {
  const path = yield* Path.Path;
  const places = new DatabaseSync(path.join(folder, "places.sqlite"));
  places.exec(`
    CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT, hidden INTEGER,
      last_visit_date INTEGER);
    CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER,
      position INTEGER, title TEXT, guid TEXT);
    INSERT INTO moz_bookmarks VALUES
      (1, 2, NULL, 0, 0, '', 'root________'),
      (2, 2, NULL, 1, 0, 'menu', 'menu________'),
      (3, 2, NULL, 1, 1, 'toolbar', 'toolbar_____'),
      (4, 2, NULL, 1, 3, 'unfiled', 'unfiled_____'),
      (5, 2, NULL, 1, 4, 'mobile', 'mobile______'),
      (6, 1, 2, 3, 1, 'Mail', 'aaaaaaaaaaaa'),
      (7, 1, 1, 3, 0, 'Docs', 'bbbbbbbbbbbb'),
      (8, 3, NULL, 3, 2, NULL, 'cccccccccccc'),
      (9, 2, NULL, 2, 0, 'Reading', 'dddddddddddd'),
      (10, 1, 4, 9, 0, NULL, 'eeeeeeeeeeee'),
      (11, 1, 3, 4, 0, 'Recent', 'ffffffffffff');`);
  const place = places.prepare(
    "INSERT INTO moz_places (id, url, title, hidden, last_visit_date) VALUES (?, ?, ?, ?, ?)",
  );
  place.run(1, "https://docs.example.com/", "Docs", 0, (NOW - DAY_MS) * 1000);
  place.run(2, "https://mail.example.net/", "Mail", 0, (NOW - 3 * DAY_MS) * 1000);
  place.run(3, "place:sort=8&maxResults=10", null, 0, null);
  place.run(4, "https://news.example.org/today", "News", 0, (NOW - 2 * DAY_MS) * 1000);
  places.close();
  const cookies = new DatabaseSync(path.join(folder, "cookies.sqlite"));
  cookies.exec(`
    CREATE TABLE moz_cookies (originAttributes TEXT, name TEXT, value TEXT, host TEXT, path TEXT,
      expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER)`);
  const cookie = cookies.prepare("INSERT INTO moz_cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  // Seconds in older versions, milliseconds in newer ones: both are read.
  cookie.run(
    "",
    "session",
    "s-value",
    ".mail.example.net",
    "/",
    Math.floor((NOW + DAY_MS) / 1000),
    1,
    1,
    1,
  );
  cookie.run("", "pref", "p-value", "news.example.org", "/", NOW + DAY_MS, 0, 0, 2);
  cookie.run("", "gone", "g-value", "news.example.org", "/", NOW - DAY_MS, 0, 0, 0);
  // A container's cookie stays in its container.
  cookie.run("^userContextId=1", "work", "w-value", "mail.example.net", "/", NOW + DAY_MS, 1, 1, 0);
  cookies.close();
});

describe("a Firefox profile", () => {
  it.effect("gives its web bookmarks under the roots J3 Bots takes, the bar first", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeFirefoxProfile(folder);
      assert.deepStrictEqual(yield* readFirefoxBookmarks(folder), [
        { _tag: "link", title: "Docs", url: "https://docs.example.com/", parent: "bar" },
        { _tag: "link", title: "Mail", url: "https://mail.example.net/", parent: "bar" },
        { _tag: "folder", title: "Reading", parent: "menu" },
        { _tag: "link", title: "", url: "https://news.example.org/today", parent: 2 },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives the web pages it visited, the latest first", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeFirefoxProfile(folder);
      const visits = yield* readFirefoxHistory(folder);
      assert.deepStrictEqual(
        visits.map((visit) => [visit.url, visit.at]),
        [
          ["https://docs.example.com/", NOW - DAY_MS],
          ["https://news.example.org/today", NOW - 2 * DAY_MS],
          ["https://mail.example.net/", NOW - 3 * DAY_MS],
        ],
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("tells it keeps cookies to bring in, unless all are a container's", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeFirefoxProfile(folder);
      assert.isTrue(yield* hasFirefoxCookies(folder));
      const path = yield* Path.Path;
      const containerOnly = new DatabaseSync(path.join(folder, "cookies.sqlite"));
      containerOnly.exec("DELETE FROM moz_cookies WHERE originAttributes = ''");
      containerOnly.close();
      assert.isFalse(yield* hasFirefoxCookies(folder));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives the cookies of its plain sites that have not expired", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeFirefoxProfile(folder);
      const cookies = yield* readFirefoxCookies(folder, NOW);
      assert.deepStrictEqual(
        cookies.map(({ name, domain, hostOnly, sameSite, expires }) => ({
          name,
          domain,
          hostOnly,
          sameSite,
          expires,
        })),
        [
          {
            name: "session",
            domain: "mail.example.net",
            hostOnly: false,
            sameSite: "lax",
            expires: Math.floor((NOW + DAY_MS) / 1000),
          },
          {
            name: "pref",
            domain: "news.example.org",
            hostOnly: true,
            sameSite: "strict",
            expires: Math.floor((NOW + DAY_MS) / 1000),
          },
        ],
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("the profiles a browser lists", () => {
  it("takes Chromium's profile folders by name, never a path", () => {
    const localState = JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: "Ana" },
          "Profile 2": { name: "Work" },
          "../outside": { name: "Elsewhere" },
        },
      },
    });
    assert.deepStrictEqual(chromiumProfilesIn(localState), [
      { folder: "Default", name: "Ana" },
      { folder: "Profile 2", name: "Work" },
    ]);
    assert.deepStrictEqual(chromiumProfilesIn("not json"), []);
  });

  it("takes Firefox's profiles, relative or not", () => {
    const ini = [
      "[Install4F96D1932A9F858E]",
      "Default=abc.default-release",
      "",
      "[Profile1]",
      "Name=default",
      "IsRelative=1",
      "Path=Profiles/xyz.default",
      "",
      "[Profile0]",
      "Name=default-release",
      "IsRelative=0",
      "Path=/srv/firefox/abc.default-release",
      "",
      "[General]",
      "StartWithLastProfile=1",
    ].join("\n");
    assert.deepStrictEqual(firefoxProfilesIn(ini), [
      { name: "default", path: "Profiles/xyz.default", relative: true },
      { name: "default-release", path: "/srv/firefox/abc.default-release", relative: false },
    ]);
  });
});
