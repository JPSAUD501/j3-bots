// SPDX-License-Identifier: AGPL-3.0-or-later
import { siteOfHost } from "@j3-bots/browser";
import type { BrowserCookie } from "@j3-bots/contracts";
import { IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import {
  type ImportedBookmark,
  type ImportedCards,
  ImportPreview,
  ImportRequest,
  ImportResult,
  ImportSignIns,
  type ImportSignInsReach,
  ImportSource,
  ImportSourceId,
} from "@j3-bots/desktop-bridge/browserImport";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { app, ipcMain, type IpcMainInvokeEvent } from "electron";
import type { ImportedVisit } from "../history.ts";
import type { HistoryStore } from "../historyStore.ts";
import type { DesktopBrowser } from "../host.ts";
import { readChromiumAddresses, readFirefoxAddresses } from "./addresses.ts";
import { chromiumCards, readChromiumCards } from "./cards.ts";
import { linkCount } from "./bookmarks.ts";
import {
  chromiumCookies,
  keyVersionsOf,
  readChromiumBookmarks,
  readChromiumCookies,
  readChromiumHistory,
} from "./chromium.ts";
import {
  type CookieKeys,
  deriveKey,
  ITERATIONS,
  LINUX_FALLBACK_PASSWORD,
} from "./chromiumCrypto.ts";
import {
  hasFirefoxCookies,
  readFirefoxBookmarks,
  readFirefoxCookies,
  readFirefoxHistory,
} from "./firefox.ts";
import { browserPassword, onPath } from "./keys.ts";
import { sitesOf, writableCookie } from "./sites.ts";
import { type ChromiumBrowser, findProfiles, type FoundProfile } from "./sources.ts";

// Settings → Browser's import, in the main process: the other browsers'
// profiles are found and read only as the person asks, and their sign-ins
// only once the person asks for them. Their addresses and cards go to the
// page only when the person brings them in, for the server to save in
// Secrets; a card's number is opened only then, under the same key as the
// sign-ins. Cookies never reach the page: they wait
// here, in memory, until the person picks the sites to bring in, and are
// dropped once brought in, or after a while.

/** How long a profile's sign-ins wait for the person's choice before they are dropped. */
const SIGN_INS_KEPT_MS = 10 * 60_000;

const decodeId = Schema.decodeUnknownOption(ImportSourceId);
const decodeRequest = Schema.decodeUnknownOption(ImportRequest);
const encodeSources = Schema.encodeSync(Schema.Array(ImportSource));
const encodePreview = Schema.encodeSync(ImportPreview);
const encodeSignIns = Schema.encodeSync(ImportSignIns);
const encodeResult = Schema.encodeSync(ImportResult);

/** What reading another browser's profile takes. */
type Needs = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner;

type System = "linux" | "darwin" | "win32";
const systemOf = (platform: NodeJS.Platform): System =>
  platform === "darwin" || platform === "win32" ? platform : "linux";

type SignInsRead =
  | { readonly _tag: "cookies"; readonly cookies: ReadonlyArray<BrowserCookie> }
  | { readonly _tag: "refused" | "protected" | "no-tool" | "none" };

/** What the person is shown before anything is read: what reading `profile`'s sign-ins takes. */
const signInsReach = Effect.fn("BrowserImport.signInsReach")(function* (
  profile: FoundProfile,
  system: System,
  nowMs: number,
) {
  if (profile.browser === "firefox")
    return (
      (yield* hasFirefoxCookies(profile.folder)) ? "open" : "none"
    ) satisfies ImportSignInsReach;
  // Windows' app-bound encryption: only the browser itself opens its cookies.
  if (system === "win32") return "protected" satisfies ImportSignInsReach;
  const stored = yield* readChromiumCookies(profile.folder, nowMs);
  if (Option.isNone(stored) || stored.value.rows.length === 0)
    return "none" satisfies ImportSignInsReach;
  return yield* reachOf(keyVersionsOf(stored.value), system);
});

/** The keys `browser`'s values open with, asked of the system where it keeps one. */
const keysFor = Effect.fn("BrowserImport.keysFor")(function* (
  browser: ChromiumBrowser,
  system: "linux" | "darwin",
  versions: ReadonlySet<string>,
) {
  const fallback = system === "linux" ? deriveKey(LINUX_FALLBACK_PASSWORD, ITERATIONS.linux) : null;
  const needsKey =
    system === "darwin" ? versions.has("v10") || versions.has("v11") : versions.has("v11");
  if (!needsKey) return { _tag: "keys", keys: { v10: fallback, v11: null } } as const;
  const answer = yield* browserPassword(browser, system);
  if (answer._tag !== "password") return answer;
  const key = deriveKey(answer.password, ITERATIONS[system]);
  const keys: CookieKeys =
    system === "darwin" ? { v10: key, v11: null } : { v10: fallback, v11: key };
  return { _tag: "keys", keys } as const;
});

/** Whether a Chromium profile's values under `versions` open without asking the system for a key. */
const reachOf = Effect.fn("BrowserImport.reachOf")(function* (
  versions: ReadonlySet<string>,
  system: "linux" | "darwin",
) {
  const keyed =
    system === "darwin" ? versions.has("v10") || versions.has("v11") : versions.has("v11");
  const reach: ImportSignInsReach = !keyed
    ? "open"
    : system === "linux" && !(yield* onPath("secret-tool"))
      ? "no-tool"
      : "ask";
  return reach;
});

/** A profile's cards as its preview says them: how many, and whether they can be read. */
interface CardsReach {
  readonly count: number;
  readonly reach: ImportSignInsReach;
}

const NO_CARDS: CardsReach = { count: 0, reach: "none" };

/** How many cards `profile` keeps, and whether they can be read: counted, never opened. */
const cardsReach = Effect.fn("BrowserImport.cardsReach")(function* (
  profile: FoundProfile,
  system: System,
) {
  if (profile.browser === "firefox") return NO_CARDS;
  const stored = yield* readChromiumCards(profile.folder);
  if (Option.isNone(stored)) return NO_CARDS;
  const count = stored.value.rows.length;
  // Windows' app-bound encryption: only the browser itself opens them.
  if (system === "win32") return { count, reach: "protected" } satisfies CardsReach;
  return { count, reach: yield* reachOf(keyVersionsOf(stored.value), system) } satisfies CardsReach;
});

/** `profile`'s cards, opened with its browser's key, asked of the system where it keeps one. */
const readCards = Effect.fn("BrowserImport.readCards")(function* (
  profile: FoundProfile,
  system: System,
) {
  if (profile.browser === "firefox" || system === "win32")
    return { _tag: "kept" } satisfies ImportedCards;
  const stored = yield* readChromiumCards(profile.folder);
  if (Option.isNone(stored)) return { _tag: "read", cards: [] } satisfies ImportedCards;
  const keys = yield* keysFor(profile.browser, system, keyVersionsOf(stored.value));
  if (keys._tag !== "keys") return { _tag: "kept" } satisfies ImportedCards;
  return { _tag: "read", cards: chromiumCards(stored.value, keys.keys) } satisfies ImportedCards;
});

/** `profile`'s sign-ins, its browser's key asked of the system where it keeps one. */
const readSignIns = Effect.fn("BrowserImport.readSignIns")(function* (
  profile: FoundProfile,
  system: System,
  nowMs: number,
) {
  if (profile.browser === "firefox") {
    const cookies = yield* readFirefoxCookies(profile.folder, nowMs);
    return (
      cookies.length === 0 ? { _tag: "none" } : { _tag: "cookies", cookies }
    ) satisfies SignInsRead;
  }
  if (system === "win32") return { _tag: "protected" } satisfies SignInsRead;
  const stored = yield* readChromiumCookies(profile.folder, nowMs);
  if (Option.isNone(stored) || stored.value.rows.length === 0)
    return { _tag: "none" } satisfies SignInsRead;
  const keys = yield* keysFor(profile.browser, system, keyVersionsOf(stored.value));
  if (keys._tag !== "keys") return keys satisfies SignInsRead;
  return {
    _tag: "cookies",
    cookies: chromiumCookies(stored.value, keys.keys),
  } satisfies SignInsRead;
});

const readBookmarks = (profile: FoundProfile) =>
  profile.browser === "firefox"
    ? readFirefoxBookmarks(profile.folder)
    : readChromiumBookmarks(profile.folder);

const readAddresses = (profile: FoundProfile) =>
  profile.browser === "firefox"
    ? readFirefoxAddresses(profile.folder)
    : readChromiumAddresses(profile.folder);

const readHistory = (profile: FoundProfile) =>
  profile.browser === "firefox"
    ? readFirefoxHistory(profile.folder)
    : readChromiumHistory(profile.folder);

/** An id for `folder` that names it for this launch and says nothing of where it is. */
const idOf = (folder: string): ImportSourceId =>
  ImportSourceId.make(`p${(Hash.string(folder) >>> 0).toString(36)}${folder.length.toString(36)}`);

/**
 * Serves the import to the app's pages for as long as the scope lasts:
 * visits go into `history`, cookies into `browser`'s shared sign-ins.
 */
export const serveImport = (options: {
  readonly fromApp: (event: IpcMainInvokeEvent) => boolean;
  readonly history: HistoryStore;
  readonly browser: Pick<DesktopBrowser, "bringInSignIns">;
}): Effect.Effect<void, never, Scope.Scope | Needs> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<Needs>();
    const runPromise = Effect.runPromiseWith(context);
    const system = systemOf(process.platform);
    /** The profiles found the last time the page asked. */
    let found = new Map<ImportSourceId, FoundProfile>();
    /** A profile's sign-ins, read and waiting for the person's choice. */
    let waiting: {
      readonly source: ImportSourceId;
      readonly cookies: ReadonlyArray<BrowserCookie>;
      readonly until: number;
    } | null = null;
    /** Counts the reads of sign-ins, so a read the person has since asked again for keeps nothing. */
    let reads = 0;
    const scope = yield* Effect.scope;
    /** Drops what waits once its time is up, unless a later read replaced it. */
    const dropLater = (read: number) =>
      Effect.sleep(SIGN_INS_KEPT_MS).pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (read === reads) waiting = null;
          }),
        ),
        Effect.forkIn(scope),
      );

    const sources = Effect.gen(function* () {
      const folderIn = (name: string) =>
        Config.option(Config.NonEmptyString(name)).pipe(Effect.map(Option.getOrUndefined));
      const profiles = yield* findProfiles({
        platform: process.platform,
        home: app.getPath("home"),
        configHome: yield* folderIn("XDG_CONFIG_HOME"),
        localAppData: yield* folderIn("LOCALAPPDATA"),
        appData: yield* folderIn("APPDATA"),
      });
      found = new Map(profiles.map((profile) => [idOf(profile.folder), profile]));
      return encodeSources(
        [...found].map(([id, profile]) => ({
          id,
          browser: profile.browser,
          profile: profile.name.slice(0, 200),
        })),
      );
    }).pipe(Effect.orElseSucceed(() => encodeSources([])));

    const profileOf = (raw: unknown) =>
      Option.flatMap(decodeId(raw), (id) => Option.fromUndefinedOr(found.get(id)));

    const preview = Effect.fn("BrowserImport.preview")(
      function* (raw: unknown) {
        const profile = profileOf(raw);
        if (Option.isNone(profile)) return encodePreview({ _tag: "unreadable" });
        const nowMs = yield* Clock.currentTimeMillis;
        const [bookmarks, history, signIns, addresses, cards] = yield* Effect.all([
          readBookmarks(profile.value),
          readHistory(profile.value),
          signInsReach(profile.value, system, nowMs),
          // A profile whose addresses cannot be read still offers the rest.
          readAddresses(profile.value).pipe(
            Effect.catch((error) =>
              Effect.as(Effect.logWarning("Reading another browser's addresses failed", error), []),
            ),
          ),
          // As with addresses: a profile whose cards cannot be counted still offers the rest.
          cardsReach(profile.value, system).pipe(
            Effect.catch((error) =>
              Effect.as(
                Effect.logWarning("Reading another browser's cards failed", error),
                NO_CARDS,
              ),
            ),
          ),
        ]);
        return encodePreview({
          _tag: "read",
          bookmarks: linkCount(bookmarks),
          history: history.length,
          signIns,
          addresses: addresses.length,
          cards: cards.count,
          cardsReach: cards.reach,
        });
      },
      Effect.catch((error) =>
        Effect.as(
          Effect.logWarning("Reading another browser's profile failed", error),
          encodePreview({ _tag: "unreadable" }),
        ),
      ),
    );

    const signIns = Effect.fn("BrowserImport.signIns")(
      function* (raw: unknown) {
        waiting = null;
        const read = ++reads;
        const id = decodeId(raw);
        const profile = profileOf(raw);
        if (Option.isNone(id) || Option.isNone(profile))
          return encodeSignIns({ _tag: "unreadable" });
        const nowMs = yield* Clock.currentTimeMillis;
        const found = yield* readSignIns(profile.value, system, nowMs);
        if (found._tag !== "cookies") return encodeSignIns(found);
        const cookies = found.cookies.filter(writableCookie);
        if (cookies.length === 0) return encodeSignIns({ _tag: "none" });
        // The person asked again, maybe of another profile, while the system was asking them.
        if (read !== reads) return encodeSignIns({ _tag: "unreadable" });
        waiting = { source: id.value, cookies, until: nowMs + SIGN_INS_KEPT_MS };
        yield* dropLater(read);
        return encodeSignIns({ _tag: "sites", sites: sitesOf(cookies) });
      },
      Effect.catch((error) =>
        Effect.as(
          Effect.logWarning("Reading another browser's sign-ins failed", error),
          encodeSignIns({ _tag: "unreadable" }),
        ),
      ),
    );

    const run = Effect.fn("BrowserImport.run")(
      function* (raw: unknown) {
        const request = decodeRequest(raw);
        if (Option.isNone(request)) return encodeResult({ _tag: "unreadable" });
        const asked = request.value;
        const profile = Option.fromUndefinedOr(found.get(asked.source));
        if (Option.isNone(profile)) return encodeResult({ _tag: "unreadable" });
        const nowMs = yield* Clock.currentTimeMillis;
        const bookmarks: ReadonlyArray<ImportedBookmark> | null = asked.bookmarks
          ? yield* readBookmarks(profile.value)
          : null;
        const visits: ReadonlyArray<ImportedVisit> = asked.history
          ? yield* readHistory(profile.value)
          : [];
        const addresses = asked.addresses ? yield* readAddresses(profile.value) : null;
        const cards = asked.cards ? yield* readCards(profile.value, system) : null;
        const chosen = new Set(asked.sites);
        const held = waiting !== null && waiting.source === asked.source && waiting.until > nowMs;
        const cookies =
          held && waiting !== null
            ? waiting.cookies.filter((cookie) => chosen.has(siteOfHost(cookie.domain)))
            : [];
        waiting = null;
        const added = cookies.length === 0 ? [] : yield* options.browser.bringInSignIns(cookies);
        return encodeResult({
          _tag: "imported",
          history: visits.length === 0 ? 0 : options.history.imported(visits),
          sites: new Set(added.map((cookie) => siteOfHost(cookie.domain))).size,
          bookmarks,
          addresses,
          cards,
        });
      },
      Effect.catch((error) =>
        Effect.as(
          Effect.logWarning("Bringing in another browser's data failed", error),
          encodeResult({ _tag: "unreadable" }),
        ),
      ),
    );

    const handle = (
      channel: string,
      answer: (raw: unknown) => Effect.Effect<unknown, never, Needs>,
    ) =>
      ipcMain.handle(channel, (event, raw: unknown) =>
        options.fromApp(event) ? runPromise(answer(raw)) : null,
      );
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        handle(IPC_CHANNELS.importSources, () => sources);
        handle(IPC_CHANNELS.importPreview, preview);
        handle(IPC_CHANNELS.importSignIns, signIns);
        handle(IPC_CHANNELS.importRun, run);
      }),
      () =>
        Effect.sync(() => {
          waiting = null;
          ipcMain.removeHandler(IPC_CHANNELS.importSources);
          ipcMain.removeHandler(IPC_CHANNELS.importPreview);
          ipcMain.removeHandler(IPC_CHANNELS.importSignIns);
          ipcMain.removeHandler(IPC_CHANNELS.importRun);
        }),
    );
  });
