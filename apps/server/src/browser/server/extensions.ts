// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BUNDLED_EXTENSIONS,
  type BundledExtension,
  ExtensionManifestJson,
  installExtensionArchive,
} from "@j3-bots/browser/extensions";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { sha256 } from "../../hash.ts";
import type { Layout } from "../../Layout.ts";

// The extensions the server's browser runs (decision 0129): those that come
// with J3 Bots, uBlock Origin Lite. Each pinned archive is downloaded on the
// browser's first start into `<home>/browser/extensions/`, checked whole
// against its pinned size and SHA-256 before anything in it is unpacked, and
// installed into `<home>/browser/extensions/<id>/`, which is kept. One already
// there at its pinned version is used as it is. A download gets
// `DOWNLOAD_TIMEOUT`; one that failed is remembered in `<id>.failed.json` for
// `RETRY_AFTER`, during which the browser starts without the extension and
// asks nothing, and `j3-bots doctor` says so.

/** How long the archive's download may take, whole. */
const DOWNLOAD_TIMEOUT = Duration.seconds(45);
/** How long a failed install is remembered before one is tried again. */
const RETRY_AFTER = Duration.hours(1);

const FailureReason = Schema.Literals(["unreachable", "timeout", "checksum", "files", "install"]);
type FailureReason = typeof FailureReason.Type;

/** Why an extension that comes with J3 Bots could not be made ready. */
class BundledExtensionFailed extends Schema.TaggedError<BundledExtensionFailed>()(
  "BundledExtensionFailed",
  {
    extension: Schema.String,
    reason: FailureReason,
  },
) {
  override get message(): string {
    return `${this.extension}, which comes with the browser, could not be installed: ${this.reason}.`;
  }
}

/** A failed install, as remembered: when, in milliseconds since the epoch, and why. */
const FailedInstall = Schema.Struct({ at: Schema.Number, reason: FailureReason });
const FailedInstallJson = Schema.fromJsonString(FailedInstall);

const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifestJson);

/** Where the extensions live under the home. */
const extensionsFolder = (path: Path.Path, home: string) =>
  path.join(home, "browser", "extensions");

/** Whether `extension` is installed in `root` at its pinned version. */
const installedIn = Effect.fn("browser.bundledExtensionInstalled")(function* (
  root: string,
  extension: BundledExtension,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manifest = yield* fs
    .readFileString(path.join(root, extension.id, "manifest.json"))
    .pipe(Effect.flatMap(decodeManifest), Effect.option);
  return manifest._tag === "Some" && manifest.value.version === extension.version;
});

/** Where a failed install of `extension` is remembered. */
const failedFile = (path: Path.Path, root: string, extension: BundledExtension) =>
  path.join(root, `${extension.id}.failed.json`);

/** The install of `extension` that failed last, if one is remembered. */
const lastFailure = Effect.fn("browser.bundledExtensionLastFailure")(function* (
  root: string,
  extension: BundledExtension,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs
    .readFileString(failedFile(path, root, extension))
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(FailedInstallJson)), Effect.option);
});

/** An extension that comes with J3 Bots and is not installed under the home. */
export interface MissingExtension {
  readonly name: string;
  /** Its last install, which failed: why, and when one is tried again, in milliseconds since the epoch. */
  readonly failed: { readonly reason: FailureReason; readonly retryAt: number } | null;
}

/** The extensions that come with J3 Bots and are not installed under `home` yet. */
export const missingBundledExtensions = Effect.fn("browser.missingBundledExtensions")(function* (
  home: string,
) {
  const path = yield* Path.Path;
  const root = extensionsFolder(path, home);
  const missing = yield* Effect.filter(BUNDLED_EXTENSIONS, (extension) =>
    Effect.map(installedIn(root, extension), (installed) => !installed),
  );
  return yield* Effect.forEach(missing, (extension) =>
    Effect.map(lastFailure(root, extension), (failed): MissingExtension => ({
      name: extension.name,
      failed: Option.match(failed, {
        onNone: () => null,
        onSome: ({ at, reason }) => ({ reason, retryAt: at + Duration.toMillis(RETRY_AFTER) }),
      }),
    })),
  );
});

/** Downloads `extension`'s pinned archive, checks it and installs it into `into`. */
const install = Effect.fn("browser.installBundledExtension")(function* (
  extension: BundledExtension,
  input: {
    readonly root: string;
    readonly into: string;
    readonly files: Layout["Service"];
    readonly client: HttpClient.HttpClient;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { into } = input;
  const fail = (reason: FailureReason) =>
    new BundledExtensionFailed({ extension: extension.name, reason });
  const checked = (location: string) =>
    input.files.writable(location).pipe(Effect.mapError(() => fail("files")));
  const { size, sha256: pinned, url } = extension.archive;
  const chunks: Array<Uint8Array> = [];
  let received = 0;
  const hash = sha256();
  yield* Effect.gen(function* () {
    const response = yield* HttpClient.withScope(input.client)
      .execute(HttpClientRequest.get(url))
      .pipe(Effect.mapError(() => fail("unreachable")));
    if (response.status !== 200) return yield* fail("unreachable");
    yield* response.stream.pipe(
      Stream.mapError(() => fail("unreachable")),
      Stream.runForEach((chunk) => {
        received += chunk.byteLength;
        if (received > size) return Effect.fail(fail("checksum"));
        chunks.push(chunk);
        hash.update(chunk);
        return Effect.void;
      }),
    );
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: DOWNLOAD_TIMEOUT,
      orElse: () => Effect.fail(fail("timeout")),
    }),
  );
  if (received !== size || hash.hex() !== pinned) return yield* fail("checksum");

  const archive = yield* checked(path.join(input.root, `${extension.id}.zip.partial`));
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  yield* input.files.writeFile(archive, bytes).pipe(Effect.mapError(() => fail("files")));
  yield* checked(`${into}.staging`);
  yield* installExtensionArchive({ archive, into, id: extension.id, key: extension.key }).pipe(
    Effect.tapError((cause) => Effect.logWarning("A bundled extension did not install", cause)),
    Effect.mapError(() => fail("install")),
    Effect.ensuring(fs.remove(archive, { force: true }).pipe(Effect.ignore)),
  );
  return into;
});

/** The folder `extension` is loaded from, installing it first when it is not there at its pinned version. */
const ensureOne = Effect.fn("browser.ensureBundledExtension")(function* (
  extension: BundledExtension,
  input: {
    readonly root: string;
    readonly files: Layout["Service"];
    readonly client: HttpClient.HttpClient;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const fail = (reason: BundledExtensionFailed["reason"]) =>
    new BundledExtensionFailed({ extension: extension.name, reason });
  const checked = (location: string) =>
    input.files.writable(location).pipe(Effect.mapError(() => fail("files")));
  const into = yield* checked(path.join(input.root, extension.id));
  const failure = yield* checked(failedFile(path, input.root, extension));

  if (yield* installedIn(input.root, extension)) return into;

  // One that failed lately is not asked again yet: the browser starts without it.
  const now = yield* Clock.currentTimeMillis;
  const remembered = yield* lastFailure(input.root, extension);
  if (Option.isSome(remembered) && now - remembered.value.at < Duration.toMillis(RETRY_AFTER))
    return yield* fail(remembered.value.reason);

  return yield* install(extension, { ...input, into }).pipe(
    Effect.tap(() => fs.remove(failure, { force: true }).pipe(Effect.ignore)),
    Effect.tapError((failed) =>
      input.files
        .writeFile(
          failure,
          new TextEncoder().encode(
            Schema.encodeSync(FailedInstallJson)({ at: now, reason: failed.reason }),
          ),
        )
        .pipe(Effect.ignore),
    ),
  );
});

/**
 * The folders of the extensions that come with J3 Bots, each installed
 * first when it is not there yet. One that cannot be is left out, and the
 * browser runs without it.
 */
export const ensureBundledExtensions = Effect.fn("browser.ensureBundledExtensions")(
  function* (input: {
    readonly home: string;
    readonly files: Layout["Service"];
    readonly client: HttpClient.HttpClient;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = extensionsFolder(path, input.home);
    const ready = yield* input.files.writable(root).pipe(
      Effect.flatMap((checked) => fs.makeDirectory(checked, { recursive: true, mode: 0o700 })),
      Effect.as(true),
      Effect.catch((cause) =>
        Effect.logWarning("The server's browser has no folder for its extensions", cause).pipe(
          Effect.as(false),
        ),
      ),
    );
    if (!ready) return [];
    const folders = yield* Effect.forEach(BUNDLED_EXTENSIONS, (extension) =>
      ensureOne(extension, { root, files: input.files, client: input.client }).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("The server's browser runs without an extension", cause),
        ),
        Effect.option,
      ),
    );
    return folders.flatMap((folder) => (folder._tag === "Some" ? [folder.value] : []));
  },
);
