// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  accessOf,
  askedBeyond,
  askStore,
  type ExtensionManifest,
  ExtensionManifestJson,
  installFromStore,
  type StoreAnswer,
  type StoreAsker,
} from "@j3-bots/browser/extensions";
import {
  BrowserExtensionId,
  type BrowserStoreExtension,
  MAX_BROWSER_STORE_EXTENSIONS,
} from "@j3-bots/contracts";
import type { ExtensionWithdrawal } from "@j3-bots/desktop-bridge/extensions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

// Extensions from the Chrome Web Store, for the desktop's browser (decision
// 0129): J3's own installer, not Chrome's. An extension is asked of the
// store's update service, its package downloaded, checked against the size
// and SHA-256 the service named and verified as the store's (CRX3, with the
// store's own proof), then unpacked into a folder of its own under the app's
// data, its key written into its manifest. What the person is asked about
// is read from that package, never from a page. Nothing is added before the
// person's yes; a newer version that asks for more waits for it too.
//
// The store's side of it is here, apart from Electron: what is installed,
// what Google withdrew, the updates, and what the server's browser is told
// runs here. The browser loads and unloads them as this says.

/** The store's pages: an extension's is `/detail/<name>/<id>`, or `/detail/<id>`. */
const STORE_HOSTS = new Set(["chromewebstore.google.com", "chrome.google.com"]);

/**
 * The extension `from` names: its id, or a link to its page in the Chrome
 * Web Store (the store's, or the older one under `chrome.google.com/webstore`).
 */
export const storeExtensionOf = (from: string): BrowserExtensionId | null => {
  const given = from.trim();
  const bare = Schema.decodeOption(BrowserExtensionId)(given);
  if (Option.isSome(bare)) return bare.value;
  const url = URL.parse(given);
  if (url === null || url.protocol !== "https:" || !STORE_HOSTS.has(url.hostname)) return null;
  const parts = url.pathname.split("/").filter((part) => part !== "");
  const at = parts.indexOf("detail");
  const named =
    at === -1 || (url.hostname === "chrome.google.com" && parts[0] !== "webstore")
      ? undefined
      : parts.slice(at + 1).findLast((part) => /^[a-p]{32}$/.test(part));
  return named === undefined ? null : BrowserExtensionId.make(named);
};

/** Where the extensions from the store live in the app's data, each in a folder named by its id. */
export const storeFolder = (path: Path.Path, userData: string) =>
  path.join(userData, "browser-extensions");

/** An extension fetched and unpacked, not yet in place: in a folder of its own under `.staging`. */
export interface Fetched {
  readonly id: BrowserExtensionId;
  readonly folder: string;
  readonly manifest: ExtensionManifest;
}

/** What `next` can reach that `now` cannot: the APIs and sites it asks for anew. */
export const askedAnew = (now: ExtensionManifest, next: ExtensionManifest) =>
  askedBeyond(next, accessOf(now));

/** A store extension as the person keeps it: its id, and whether Google withdrew it. */
export interface StoreKept {
  readonly id: BrowserExtensionId;
  readonly withdrawn: ExtensionWithdrawal | null;
}

/** Where each package is unpacked before it is in place, in a folder of its own per attempt. */
const STAGING = ".staging";

type Available = Extract<StoreAnswer, { readonly _tag: "available" }>;

export interface StoreHost {
  /** The folder the extensions are in, each in one named by its id. */
  readonly root: string;
  readonly asker: StoreAsker;
  /** The SHA-256 of the store's publisher key: the store's own, `CHROME_WEB_STORE_PUBLISHER`. */
  readonly publisher: string;
  /** The person's store extensions, kept between launches with their other choices. */
  readonly kept: {
    readonly get: () => ReadonlyArray<StoreKept>;
    readonly set: (next: ReadonlyArray<StoreKept>) => void;
  };
  /** Whether the person has the extension on. */
  readonly isOn: (id: BrowserExtensionId) => boolean;
  /** Its folder holds another version, or Google no longer withdraws it: read it again, and run it if it is on. */
  readonly placed: (
    id: BrowserExtensionId,
  ) => Effect.Effect<void, never, FileSystem.FileSystem | Path.Path>;
  /** The extension stops: its folder is about to change, or Google withdrew it. */
  readonly stop: (id: BrowserExtensionId) => void;
}

const sameList = (
  a: ReadonlyArray<BrowserStoreExtension>,
  b: ReadonlyArray<BrowserStoreExtension>,
) =>
  a.length === b.length &&
  a.every((one, at) => {
    const other = b[at];
    return (
      other !== undefined &&
      one.id === other.id &&
      one.version === other.version &&
      one.permissions.join("\n") === other.permissions.join("\n") &&
      one.hosts.join("\n") === other.hosts.join("\n")
    );
  });

/**
 * The person's extensions from the store, kept in `host.root`. As it is
 * made, a swap an update left halfway (the app quit, or the machine went
 * down) is put back, and what was being unpacked is cleared.
 */
export const makeStoreExtensions = Effect.fn("DesktopBrowser.storeExtensions")(function* (
  host: StoreHost,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const context = yield* Effect.context<never>();
  const lock = yield* Semaphore.make(1);
  const folderOf = (id: BrowserExtensionId) => path.join(host.root, id);
  const staging = path.join(host.root, STAGING);
  /** The manifest of each one's version installed here. */
  const installed = new Map<BrowserExtensionId, ExtensionManifest>();
  /** The newer versions that ask for more than the person agreed to, until their yes. */
  const updates = new Map<BrowserExtensionId, Fetched>();
  const keptOf = (id: BrowserExtensionId) => host.kept.get().find((each) => each.id === id);
  const withdrawalOf = (id: BrowserExtensionId) => keptOf(id)?.withdrawn ?? null;

  /**
   * The ones that run, with what their version asks for, as the server's
   * browser is told of them. What does not fit the server's limits is left
   * out, never cut: the server's browser runs only what the person agreed
   * to, and an agreement told in part would read as less.
   */
  const runningNow = (): ReadonlyArray<BrowserStoreExtension> =>
    host.kept
      .get()
      .flatMap((each) => {
        const manifest = installed.get(each.id);
        if (manifest === undefined || each.withdrawn !== null || !host.isOn(each.id)) return [];
        const { permissions, hosts } = accessOf(manifest);
        const fits =
          manifest.version.length <= 64 &&
          permissions.length <= 200 &&
          permissions.every((one) => one.length <= 128) &&
          hosts.length <= 200 &&
          hosts.every((one) => one.length <= 1024);
        return fits ? [{ id: each.id, version: manifest.version, permissions, hosts }] : [];
      })
      .slice(0, MAX_BROWSER_STORE_EXTENSIONS);

  const readManifest = (folder: string) =>
    fs
      .readFileString(path.join(folder, "manifest.json"))
      .pipe(Effect.flatMap(Schema.decodeUnknownEffect(ExtensionManifestJson)), Effect.option);

  const setWithdrawn = (id: BrowserExtensionId, withdrawn: ExtensionWithdrawal | null) =>
    host.kept.set(host.kept.get().map((each) => (each.id === id ? { id, withdrawn } : each)));

  /** Unpacks `available` into a folder of this attempt's own. */
  const stage = Effect.fn("DesktopBrowser.storeExtensions.stage")(
    function* (id: BrowserExtensionId, available: Available, version: string | null) {
      yield* fs.makeDirectory(staging, { recursive: true });
      const attempt = yield* fs.makeTempDirectory({ directory: staging, prefix: `${id}-` });
      const into = path.join(attempt, id);
      const manifest = yield* installFromStore(id, available, {
        installed: version,
        into,
        asker: host.asker,
        publisher: host.publisher,
      }).pipe(
        Effect.tapError(() =>
          fs.remove(attempt, { recursive: true, force: true }).pipe(Effect.ignore),
        ),
      );
      return { id, folder: into, manifest } satisfies Fetched;
    },
    Effect.mapError((cause) =>
      cause._tag === "StoreFetchFailed" ? cause.reason : ("package" as const),
    ),
  );

  const discard = (fetched: Fetched) =>
    fs.remove(path.dirname(fetched.folder), { recursive: true, force: true }).pipe(Effect.ignore);

  const dropUpdate = (id: BrowserExtensionId) => {
    const waiting = updates.get(id);
    updates.delete(id);
    return waiting === undefined ? Effect.void : discard(waiting);
  };

  // -------------------------------------------------------------------------
  // As the browser starts

  yield* fs.remove(staging, { recursive: true, force: true }).pipe(Effect.ignore);
  for (const each of host.kept.get()) {
    const folder = folderOf(each.id);
    const old = `${folder}.old`;
    // An update moves the folder aside, then the new one in, then removes the old one.
    const there = yield* fs.exists(folder).pipe(Effect.orElseSucceed(() => false));
    if (!there) yield* fs.rename(old, folder).pipe(Effect.ignore);
    else yield* fs.remove(old, { recursive: true, force: true }).pipe(Effect.ignore);
    const manifest = yield* readManifest(folder);
    if (Option.isSome(manifest)) installed.set(each.id, manifest.value);
  }
  const running = yield* SubscriptionRef.make(runningNow());
  /** Tells the server's browser of what runs now, read as it is told. */
  const refresh = Effect.suspend(() => SubscriptionRef.set(running, runningNow()));

  /** Puts `fetched`, a newer version, in place of the one installed. */
  const apply = Effect.fn("DesktopBrowser.storeExtensions.apply")(function* (fetched: Fetched) {
    const { id } = fetched;
    if (updates.get(id) === fetched) updates.delete(id);
    host.stop(id);
    const folder = folderOf(id);
    const old = `${folder}.old`;
    const swapped = yield* fs.remove(old, { recursive: true, force: true }).pipe(
      Effect.andThen(fs.rename(folder, old)),
      Effect.andThen(fs.rename(fetched.folder, folder)),
      Effect.andThen(fs.remove(old, { recursive: true, force: true }).pipe(Effect.ignore)),
      Effect.as(true),
      Effect.catch((cause) =>
        // The old version stays, or comes back, as it was.
        Effect.logWarning("An extension's update could not be put in place", cause).pipe(
          Effect.andThen(fs.exists(folder)),
          Effect.flatMap((there) => (there ? Effect.void : fs.rename(old, folder))),
          Effect.ignore,
          Effect.as(false),
        ),
      ),
    );
    if (swapped) installed.set(id, fetched.manifest);
    yield* discard(fetched);
    yield* refresh;
    yield* host.placed(id);
  });

  /** Google withdrew it: it stops, and stays stopped until Google lifts that. */
  const withdraw = Effect.fn("DesktopBrowser.storeExtensions.withdraw")(function* (
    id: BrowserExtensionId,
    why: ExtensionWithdrawal,
  ) {
    if (withdrawalOf(id) === why) return;
    setWithdrawn(id, why);
    host.stop(id);
    yield* dropUpdate(id);
    yield* refresh;
  });

  /**
   * Google no longer withdraws it: it runs again, if it is on, as Chromium
   * enables again one whose flag the update service no longer gives (**Read**:
   * `OnBlocklistStateRemoved` in `chrome/browser/extensions/omaha_attributes_handler.cc`
   * at Chromium ceb0caaad899b1fa84dab5848551b2b568aacc6e).
   */
  const lift = Effect.fn("DesktopBrowser.storeExtensions.lift")(function* (id: BrowserExtensionId) {
    setWithdrawn(id, null);
    yield* refresh;
    yield* host.placed(id);
  });

  /** The store has `available` of one installed: in place, or waiting for the person's yes. */
  const offer = Effect.fn("DesktopBrowser.storeExtensions.offer")(function* (
    id: BrowserExtensionId,
    now: ExtensionManifest,
    available: Available,
  ) {
    if (updates.get(id)?.manifest.version === available.version) return;
    const fetched = yield* stage(id, available, now.version).pipe(
      Effect.tapError((reason) =>
        Effect.logWarning(`An update of the extension ${id} could not be had: ${reason}`),
      ),
      Effect.option,
    );
    if (Option.isNone(fetched)) return;
    const anew = askedAnew(now, fetched.value.manifest);
    yield* dropUpdate(id);
    if (anew.permissions.length === 0 && anew.hosts.length === 0) yield* apply(fetched.value);
    else updates.set(id, fetched.value);
  });

  return {
    folderOf,
    has: (id: BrowserExtensionId) => keptOf(id) !== undefined,
    withdrawalOf,
    /** Whether it may run: not one Google withdrew. */
    mayRun: (id: BrowserExtensionId) => withdrawalOf(id) === null,
    /** The newer version waiting for the person's yes, and the one installed. */
    updateOf: (id: BrowserExtensionId) => {
      const next = updates.get(id);
      const now = installed.get(id);
      return next === undefined || now === undefined ? null : { now, next: next.manifest };
    },
    /** What runs here, as the server's browser is told of it: what runs now first. */
    running: SubscriptionRef.changes(running).pipe(Stream.changesWith(sameList)),
    /** The person turned one on or off. */
    refresh: () => Effect.runSyncWith(context)(refresh),
    /**
     * Fetches `id`, not installed here, for the person to be asked about.
     * Fails with why it could not be, as the extensions page says it.
     */
    fetch: Effect.fn("DesktopBrowser.storeExtensions.fetch")(function* (id: BrowserExtensionId) {
      const answers = yield* askStore([{ id, version: null }], host.asker).pipe(
        Effect.mapError(() => "unreachable" as const),
      );
      const answer = answers.get(id);
      // Asked from no version, the store never answers that one is current.
      if (answer === undefined || answer._tag !== "available")
        return yield* Effect.fail(
          answer !== undefined && answer._tag === "current" && answer.withdrawn !== null
            ? ("withdrawn" as const)
            : ("unknown" as const),
        );
      if (answer.withdrawn !== null) return yield* Effect.fail("withdrawn" as const);
      return yield* stage(id, answer, null);
    }),
    discard,
    /** Puts `fetched` in place, the person's from now on: whether it could be. */
    adopt: Effect.fn("DesktopBrowser.storeExtensions.adopt")(function* (fetched: Fetched) {
      const folder = folderOf(fetched.id);
      const placed = yield* fs.remove(folder, { recursive: true, force: true }).pipe(
        Effect.andThen(fs.rename(fetched.folder, folder)),
        Effect.as(true),
        Effect.catch((cause) =>
          Effect.logWarning("An extension from the store could not be put in place", cause).pipe(
            Effect.as(false),
          ),
        ),
      );
      yield* discard(fetched);
      if (!placed) return false;
      installed.set(fetched.id, fetched.manifest);
      host.kept.set([
        ...host.kept.get().filter((each) => each.id !== fetched.id),
        { id: fetched.id, withdrawn: null },
      ]);
      yield* refresh;
      return true;
    }, lock.withPermits(1)),
    /** The person said yes to the newer version waiting for it. */
    applyUpdate: (id: BrowserExtensionId) =>
      Effect.suspend(() => {
        const fetched = updates.get(id);
        return fetched === undefined ? Effect.void : apply(fetched);
      }).pipe(lock.withPermits(1)),
    /**
     * Asks the store about every one installed, in one question: one Google
     * withdrew stops, one it no longer withdraws runs again, a newer version
     * that asks for no more is put in place, and one that asks for more waits
     * for the person's yes.
     */
    check: Effect.gen(function* () {
      const asked = host.kept.get().flatMap((each) => {
        const manifest = installed.get(each.id);
        return manifest === undefined ? [] : [{ id: each.id, manifest }];
      });
      if (asked.length === 0) return;
      const answers = yield* askStore(
        asked.map(({ id, manifest }) => ({ id, version: manifest.version })),
        host.asker,
      );
      for (const { id, manifest } of asked) {
        const answer = answers.get(id);
        // Removed, or changed, while the store answered.
        if (answer === undefined || answer._tag === "unknown" || installed.get(id) !== manifest)
          continue;
        if (answer.withdrawn !== null) {
          yield* withdraw(id, answer.withdrawn);
          continue;
        }
        if (withdrawalOf(id) !== null) yield* lift(id);
        if (answer._tag === "available") yield* offer(id, manifest, answer);
      }
    }).pipe(lock.withPermits(1)),
    /** The person removed it: its folder goes. */
    forget: Effect.fn("DesktopBrowser.storeExtensions.forget")(function* (id: BrowserExtensionId) {
      installed.delete(id);
      yield* dropUpdate(id);
      host.kept.set(host.kept.get().filter((each) => each.id !== id));
      yield* refresh;
      const folder = folderOf(id);
      yield* fs.remove(folder, { recursive: true, force: true }).pipe(Effect.ignore);
      yield* fs.remove(`${folder}.old`, { recursive: true, force: true }).pipe(Effect.ignore);
    }, lock.withPermits(1)),
  };
});
