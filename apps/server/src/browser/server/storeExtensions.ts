// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  askedBeyond,
  askStore,
  BUNDLED_EXTENSIONS,
  compareVersions,
  type ExtensionAccess,
  type ExtensionManifest,
  ExtensionManifestJson,
  installFromStore,
  type StoreAnswer,
} from "@j3-bots/browser/extensions";
import {
  BrowserExtensionId,
  BrowserStoreExtension,
  DeviceId,
  MAX_BROWSER_STORE_EXTENSIONS,
} from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import type { Layout } from "../../Layout.ts";
import { CHROME_VERSION } from "./chrome.ts";

// The extensions the person added from the Chrome Web Store on their
// desktops, which the server's browser runs too, so a bot sees a page there
// as it would in the app (decision 0129). Each desktop tells the server
// which it runs (`extensions.store`), with what the person agreed each may
// use; the server keeps what each desktop last told, in
// `<home>/browser/extensions/followed.json`, so the browser runs them while
// no desktop is connected, and forgets a desktop's once it is revoked.
//
// Each extension any desktop runs is kept in
// `<home>/browser/extensions/store/<id>/`, and the browser runs it while it
// is within what the person agreed to on some desktop. As the browser
// starts, the store is asked about all of them in one question, as J3 Bots
// itself, by name, with the Chromium the browser is: at most once an hour,
// unless one is followed that it was not asked about. A newer version is
// downloaded, verified as the store's and kept in `.next/<id>/` if it asks
// for nothing beyond what the person agreed to; one that asks for more
// waits until a desktop runs it, which the person's yes there brings. It
// takes the place of the one installed as the browser next starts, never
// under a running browser. One Google withdrew is never downloaded, and one
// installed is removed and not run, even while no desktop is connected to
// hear of it; once Google lifts that, it is downloaded again. The browser
// waits for the store only so long as it starts, then runs what it has: the
// store's answer counts from its next start.

/** How long the browser, as it starts, waits for the store before it runs what it has. */
const READY_DEADLINE = Duration.seconds(10);
/** How often, at most, the store is asked about the same extensions, answering or not. */
const ASK_EVERY = Duration.hours(1);
/** In `store/`: the newer versions, verified, waiting for the browser's next start. */
const NEXT = ".next";
/** In `store/`: where each package is unpacked, one folder per attempt. */
const FETCHING = ".fetch";
/** In `store/`: an installed version moved aside while a newer one takes its place. */
const OLD = ".old";

/** Who asks the store: J3 Bots by name, for the Chromium its browser is. */
const ASKER = { userAgent: "j3-bots", chromiumVersion: CHROME_VERSION };

const Followed = Schema.Struct({
  devices: Schema.Array(
    Schema.Struct({
      device: DeviceId,
      extensions: Schema.Array(BrowserStoreExtension).check(
        Schema.isMaxLength(MAX_BROWSER_STORE_EXTENSIONS),
      ),
    }),
  ),
});
type Followed = typeof Followed.Type;
const FollowedJson = Schema.fromJsonString(Followed);
const decodeFollowed = Schema.decodeUnknownEffect(FollowedJson);
const encodeFollowed = Schema.encodeEffect(FollowedJson);
const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifestJson);
const isExtensionId = Schema.is(BrowserExtensionId);

/** The ones that come with J3 Bots, which are never the store's here. */
const BUNDLED = new Set<BrowserExtensionId>(BUNDLED_EXTENSIONS.map((extension) => extension.id));

/** The desktops' extensions from the store, as the server's browser follows them. */
export interface FollowedExtensions {
  /** What `device` runs now, as it told. */
  readonly heard: (
    device: DeviceId,
    extensions: ReadonlyArray<BrowserStoreExtension>,
  ) => Effect.Effect<void>;
  /** `device` was revoked: what it runs is no longer followed. */
  readonly forget: (device: DeviceId) => Effect.Effect<void>;
  /** The desktops heard from. */
  readonly devices: Effect.Effect<ReadonlyArray<DeviceId>>;
  /**
   * The folders of the extensions the desktops run, as the browser starts,
   * once the store has answered or the browser can wait no longer. One that
   * is not ready is left out, and the browser runs without it.
   */
  readonly ready: Effect.Effect<ReadonlyArray<string>>;
}

/** The extensions from the store the server's browser follows, kept under `home`. */
export const makeFollowedExtensions = Effect.fn("browser.followedExtensions")(function* (input: {
  readonly home: string;
  readonly files: Layout["Service"];
  readonly client: HttpClient.HttpClient;
  /** Whose proof a package must carry: `CHROME_WEB_STORE_PUBLISHER`, the store's. */
  readonly publisher: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { files, client } = input;
  const root = path.join(input.home, "browser", "extensions");
  const file = path.join(root, "followed.json");
  const lock = yield* Semaphore.make(1);
  const scope = yield* Effect.scope;
  const provided = <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | HttpClient.HttpClient>,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HttpClient.HttpClient, client),
    );
  /** The store's last answers, and when it was last asked, and about which. */
  let answers: ReadonlyMap<BrowserExtensionId, StoreAnswer> = new Map();
  let askedAt: number | null = null;
  let asked: ReadonlySet<BrowserExtensionId> = new Set();
  /** When a package the store named last failed, by extension. */
  const failedAt = new Map<BrowserExtensionId, number>();
  /** A version downloaded that asked for more than the person agreed to, by extension. */
  const beyond = new Map<BrowserExtensionId, ExtensionManifest>();
  /** The store being asked, and the packages fetched, which a start that could wait no longer left going. */
  let refreshing: { readonly run: object; readonly fiber: Fiber.Fiber<void> } | null = null;
  const read = fs.readFileString(file).pipe(
    Effect.flatMap(decodeFollowed),
    Effect.orElseSucceed((): Followed => ({ devices: [] })),
  );
  const change = (update: (followed: Followed) => Followed) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const before = yield* read;
        const [was, now] = yield* Effect.all([
          encodeFollowed(before),
          encodeFollowed(update(before)),
        ]);
        if (now !== was) yield* files.writeFile(file, new TextEncoder().encode(now));
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("The extensions the desktops run were not kept", cause),
        ),
      ),
    );

  /** The manifest of the extension in `folder`, if one is there. */
  const installed = (folder: string) =>
    fs
      .readFileString(path.join(folder, "manifest.json"))
      .pipe(Effect.flatMap(decodeManifest), Effect.option);

  const removed = (folder: string) => fs.remove(folder, { recursive: true, force: true });

  type Agreements = ReadonlyMap<BrowserExtensionId, ReadonlyArray<ExtensionAccess>>;
  const withinOf = (agreements: ReadonlyArray<ExtensionAccess>) => (manifest: ExtensionManifest) =>
    agreements.some((agreement) => {
      const asked = askedBeyond(manifest, agreement);
      return asked.permissions.length === 0 && asked.hosts.length === 0;
    });
  const versionOf = (manifest: Option.Option<ExtensionManifest>) =>
    Option.match(manifest, { onNone: () => null, onSome: (one) => one.version });

  /**
   * Asks the store about every extension followed, in one question, unless
   * it was asked about them all within the hour, and fetches into `.next`
   * the newer versions within what the person agreed to.
   */
  const refresh = Effect.fn("browser.followedExtensions.refresh")(function* (
    agreed: Agreements,
    store: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const ids = [...agreed.keys()];
    const fetching = path.join(store, FETCHING);
    yield* removed(fetching).pipe(Effect.ignore);
    if (
      askedAt === null ||
      now - askedAt >= Duration.toMillis(ASK_EVERY) ||
      ids.some((id) => !asked.has(id))
    ) {
      const versions = yield* Effect.forEach(ids, (id) =>
        Effect.map(installed(path.join(store, id)), (manifest) => ({
          id,
          version: versionOf(manifest),
        })),
      );
      askedAt = now;
      asked = new Set(ids);
      const got = yield* provided(askStore(versions, ASKER)).pipe(Effect.result);
      if (got._tag === "Failure")
        yield* Effect.logWarning(
          "The store did not answer about the extensions the desktops run",
          got.failure,
        );
      else answers = got.success;
    }
    for (const [id, agreements] of agreed) {
      const answer = answers.get(id);
      if (answer?._tag !== "available" || answer.withdrawn !== null) continue;
      const failed = failedAt.get(id);
      if (failed !== undefined && now - failed < Duration.toMillis(ASK_EVERY)) continue;
      const within = withinOf(agreements);
      const was = beyond.get(id);
      if (was?.version === answer.version && !within(was)) continue;
      // Not one this has, or has waiting, already.
      const version = versionOf(yield* installed(path.join(store, id)));
      const waiting = versionOf(yield* installed(path.join(store, NEXT, id)));
      if (
        [version, waiting].some(
          (have) => have !== null && (compareVersions(have, answer.version) ?? 0) >= 0,
        )
      )
        continue;
      yield* fs.makeDirectory(fetching, { recursive: true, mode: 0o700 });
      const attempt = yield* fs.makeTempDirectory({ directory: fetching, prefix: `${id}-` });
      const into = path.join(attempt, id);
      const got = yield* provided(
        installFromStore(id, answer, {
          installed: version,
          into,
          asker: ASKER,
          publisher: input.publisher,
        }),
      ).pipe(Effect.result);
      if (got._tag === "Failure") {
        failedAt.set(id, now);
        yield* Effect.logWarning("The store did not give an extension a desktop runs", got.failure);
      } else if (!within(got.success)) beyond.set(id, got.success);
      else {
        failedAt.delete(id);
        beyond.delete(id);
        const next = path.join(store, NEXT, id);
        yield* fs.makeDirectory(path.dirname(next), { recursive: true, mode: 0o700 });
        yield* removed(next).pipe(Effect.andThen(fs.rename(into, next)));
      }
      yield* removed(attempt).pipe(Effect.ignore);
    }
  });

  /** Puts the newer version waiting for `id` in place of the one installed, the browser not running. */
  const swapIn = Effect.fn("browser.followedExtensions.swapIn")(function* (
    id: BrowserExtensionId,
    agreements: ReadonlyArray<ExtensionAccess>,
    store: string,
  ) {
    const next = path.join(store, NEXT, id);
    const waiting = yield* installed(next);
    if (Option.isNone(waiting)) return;
    const folder = path.join(store, id);
    const version = versionOf(yield* installed(folder));
    const newer = version === null || (compareVersions(waiting.value.version, version) ?? 0) > 0;
    if (newer && withinOf(agreements)(waiting.value)) {
      const old = path.join(store, OLD, id);
      yield* fs.makeDirectory(path.dirname(old), { recursive: true, mode: 0o700 });
      yield* removed(old);
      if (yield* fs.exists(folder)) yield* fs.rename(folder, old);
      yield* fs.rename(next, folder);
    }
    yield* removed(next);
  });

  const ready = lock
    .withPermits(1)(
      Effect.gen(function* () {
        const followed = yield* read;
        const agreed = new Map<BrowserExtensionId, Array<ExtensionAccess>>();
        for (const { extensions } of followed.devices)
          for (const extension of extensions) {
            if (BUNDLED.has(extension.id)) continue;
            const each = agreed.get(extension.id) ?? [];
            each.push(extension);
            agreed.set(extension.id, each);
          }
        const store = yield* files.writable(path.join(root, "store"));
        yield* fs.makeDirectory(store, { recursive: true, mode: 0o700 });
        // A version a swap had moved aside, should the server have stopped halfway, comes back.
        const old = path.join(store, OLD);
        if (yield* fs.exists(old)) {
          for (const name of yield* fs.readDirectory(old))
            if (!(yield* fs.exists(path.join(store, name))))
              yield* fs.rename(path.join(old, name), path.join(store, name));
          yield* removed(old);
        }
        // What no desktop runs any more goes.
        const next = path.join(store, NEXT);
        for (const [folder, names] of [
          [store, yield* fs.readDirectory(store)],
          [next, (yield* fs.exists(next)) ? yield* fs.readDirectory(next) : []],
        ] as const)
          for (const name of names)
            if (name !== NEXT && name !== FETCHING && !(isExtensionId(name) && agreed.has(name)))
              yield* removed(path.join(folder, name)).pipe(Effect.ignore);
        // The store, for as long as the browser can wait for it.
        if (refreshing === null && agreed.size > 0) {
          const run = {};
          const fiber = yield* refresh(agreed, store).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Asking the store about the desktops' extensions failed", cause),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                if (refreshing?.run === run) refreshing = null;
              }),
            ),
            Effect.forkIn(scope),
          );
          refreshing = { run, fiber };
        }
        const going = refreshing;
        const done =
          going === null
            ? true
            : Option.isSome(
                yield* Fiber.join(going.fiber).pipe(Effect.timeoutOption(READY_DEADLINE)),
              );
        const folders: Array<string> = [];
        for (const [id, agreements] of agreed) {
          const folder = path.join(store, id);
          const answer = answers.get(id);
          if (answer !== undefined && answer._tag !== "unknown" && answer.withdrawn !== null) {
            yield* removed(folder).pipe(Effect.ignore);
            yield* removed(path.join(next, id)).pipe(Effect.ignore);
            continue;
          }
          if (done)
            yield* swapIn(id, agreements, store).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("A newer version of an extension was not put in place", cause),
              ),
            );
          const manifest = yield* installed(folder);
          if (Option.isSome(manifest) && withinOf(agreements)(manifest.value)) folders.push(folder);
        }
        return folders;
      }),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("The server's browser runs no extension from the store", cause).pipe(
          Effect.as([]),
        ),
      ),
    );

  return {
    heard: (device, extensions) =>
      change((followed) => ({
        devices: [
          ...followed.devices.filter((each) => each.device !== device),
          ...(extensions.length === 0 ? [] : [{ device, extensions }]),
        ],
      })),
    forget: (device) =>
      change((followed) => ({
        devices: followed.devices.filter((each) => each.device !== device),
      })),
    devices: Effect.map(read, (followed) => followed.devices.map((each) => each.device)),
    ready,
  } satisfies FollowedExtensions;
});
