// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BUNDLED_EXTENSIONS,
  type BundledExtension,
  ExtensionManifestJson,
  installExtensionArchive,
} from "@j3-bots/browser/extensions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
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
// there at its pinned version is used as it is.

/** Why an extension that comes with J3 Bots could not be made ready. */
class BundledExtensionFailed extends Schema.TaggedError<BundledExtensionFailed>()(
  "BundledExtensionFailed",
  {
    extension: Schema.String,
    reason: Schema.Literals(["unreachable", "checksum", "files", "install"]),
  },
) {
  override get message(): string {
    return `${this.extension}, which comes with the browser, could not be installed: ${this.reason}.`;
  }
}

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

/** The names of the extensions that come with J3 Bots and are not installed under `home` yet. */
export const missingBundledExtensions = Effect.fn("browser.missingBundledExtensions")(function* (
  home: string,
) {
  const path = yield* Path.Path;
  const root = extensionsFolder(path, home);
  const missing = yield* Effect.filter(BUNDLED_EXTENSIONS, (extension) =>
    Effect.map(installedIn(root, extension), (installed) => !installed),
  );
  return missing.map((extension) => extension.name);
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

  if (yield* installedIn(input.root, extension)) return into;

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
  }).pipe(Effect.scoped);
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
