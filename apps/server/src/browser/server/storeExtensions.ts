// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  askedBeyond,
  BUNDLED_EXTENSIONS,
  type ExtensionAccess,
  type ExtensionManifest,
  ExtensionManifestJson,
  fetchFromStore,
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
// As the browser starts, each extension any desktop runs is made ready in
// `<home>/browser/extensions/store/<id>/`. One there at a version a desktop
// runs, within what the person agreed to, is used as it is, without asking
// the store. Otherwise the store is asked for its newest version, which is
// downloaded, verified as the store's and used only if it asks for nothing
// beyond what the person agreed to on some desktop: one that asks for more
// waits until a desktop runs it, which the person's yes there brings. One
// Google withdrew is never downloaded, and one installed is removed. The
// store is asked as J3 Bots itself, by name, with the Chromium the browser
// is. An ask that fails is not repeated for an hour, and meanwhile the
// browser runs what it has.

/** How long the store's answer and the package's download may take, whole. */
const FETCH_TIMEOUT = Duration.seconds(45);
/** How long after an ask that failed the store is asked again. */
const RETRY_AFTER = Duration.hours(1);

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
   * The folders of the extensions the desktops run, each made ready first.
   * One that cannot be is left out, and the browser runs without it.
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
  /** When the store was last asked for an extension and failed, in milliseconds since the epoch. */
  const failedAt = new Map<BrowserExtensionId, number>();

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

  /**
   * The folder of extension `id`, made ready, if a version of it within what
   * the person agreed to (`agreed`, with the versions the desktops run) can be.
   */
  const readyOne = Effect.fn("browser.followedExtension")(function* (
    id: BrowserExtensionId,
    agreed: ReadonlyArray<ExtensionAccess & { readonly version: string }>,
    store: string,
  ) {
    const within = (manifest: ExtensionManifest) =>
      agreed.some((agreement) => {
        const beyond = askedBeyond(manifest, agreement);
        return beyond.permissions.length === 0 && beyond.hosts.length === 0;
      });
    const folder = yield* files.writable(path.join(store, id));
    const there = Option.filter(yield* installed(folder), within);
    const keep = Option.isSome(there) ? folder : null;
    if (Option.isSome(there) && agreed.some(({ version }) => version === there.value.version))
      return keep;

    const now = yield* Clock.currentTimeMillis;
    const failed = failedAt.get(id);
    if (failed !== undefined && now - failed < Duration.toMillis(RETRY_AFTER)) return keep;

    const into = yield* files.writable(path.join(store, ".fetch", id));
    const got = yield* fetchFromStore(id, {
      version: Option.match(yield* installed(folder), {
        onNone: () => null,
        onSome: (manifest) => manifest.version,
      }),
      into,
      asker: ASKER,
      publisher: input.publisher,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.timeoutOption(FETCH_TIMEOUT),
      Effect.result,
    );
    if (got._tag === "Failure" || Option.isNone(got.success)) {
      yield* removed(into).pipe(Effect.ignore);
      failedAt.set(id, now);
      if (got._tag === "Failure")
        yield* Effect.logWarning("The store did not give an extension a desktop runs", got.failure);
      return keep;
    }
    failedAt.delete(id);
    const answer = got.success.value;
    if (answer._tag === "current") {
      if (answer.withdrawn === null) return keep;
      yield* removed(folder).pipe(Effect.ignore);
      return null;
    }
    if (!within(answer.manifest)) {
      yield* removed(into).pipe(Effect.ignore);
      return keep;
    }
    yield* removed(folder).pipe(Effect.andThen(fs.rename(into, folder)));
    return folder;
  });

  const ready = lock
    .withPermits(1)(
      Effect.gen(function* () {
        const followed = yield* read;
        const agreed = new Map<
          BrowserExtensionId,
          Array<ExtensionAccess & { readonly version: string }>
        >();
        for (const { extensions } of followed.devices)
          for (const extension of extensions) {
            if (BUNDLED.has(extension.id)) continue;
            const each = agreed.get(extension.id) ?? [];
            each.push(extension);
            agreed.set(extension.id, each);
          }
        const store = yield* files.writable(path.join(root, "store"));
        yield* fs.makeDirectory(store, { recursive: true, mode: 0o700 });
        // What no desktop runs any more goes, with what was left of a fetch.
        for (const name of yield* fs.readDirectory(store))
          if (!(isExtensionId(name) && agreed.has(name)))
            yield* removed(path.join(store, name)).pipe(Effect.ignore);
        const folders = yield* Effect.forEach(
          agreed,
          ([id, agreements]) =>
            readyOne(id, agreements, store).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("The server's browser runs without an extension", cause).pipe(
                  Effect.as(null),
                ),
              ),
            ),
          { concurrency: 4 },
        );
        return folders.filter((folder) => folder !== null);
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
