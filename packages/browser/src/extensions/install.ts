// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { unzip } from "../unzip.ts";
import { ExtensionManifest, extensionIdOf } from "./manifest.ts";

// An extension's archive, unpacked into the folder the browser loads it
// from. Its public key goes into its manifest as `key`, which Chromium takes
// the id of an extension from, and only without one the id of its folder
// (`ComputeExtensionID`, Read in `extensions/common/extension.cc` at
// 152.0.7977.169): the id is then the Chrome Web Store's, wherever the
// folder lies, and what the extension keeps under that id stays its own
// across a move or an update. That key is the only change made to the
// extension's files.

/** Why an extension could not be installed from its archive. */
export class ExtensionInstallFailed extends Schema.TaggedError<ExtensionInstallFailed>()(
  "ExtensionInstallFailed",
  {
    /**
     * - `archive`: not a zip this reader unpacks, or one that leads out of its folder.
     * - `manifest`: no `manifest.json`, or not one an extension has.
     * - `id`: the key is not the extension's, or the manifest names another.
     * - `files`: a folder could not be written.
     */
    reason: Schema.Literals(["archive", "manifest", "id", "files"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `The extension was not installed (${this.reason}): ${this.detail}`;
  }
}

/** The most an extension's files may come to, unpacked: the store's packages are at most 256 MB. */
const MOST_UNPACKED_BYTES = 512 * 1024 * 1024;

const failed = (reason: ExtensionInstallFailed["reason"], detail: string) =>
  new ExtensionInstallFailed({ reason, detail });

const RawManifest = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));
const decodeRaw = Schema.decodeUnknownEffect(RawManifest);
const encodeRaw = Schema.encodeEffect(RawManifest);
const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifest);

/**
 * Unpacks the zip `archive` of extension `id`, whose public key is `key`,
 * into `into`, replacing what is there only once all of it is unpacked.
 * Answers its manifest.
 */
export const installExtensionArchive = Effect.fn("extensions.installArchive")(function* (input: {
  readonly archive: string;
  readonly into: string;
  readonly id: BrowserExtensionId;
  readonly key: Uint8Array;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (extensionIdOf(input.key) !== input.id)
    return yield* failed("id", `The key is not the key of ${input.id}.`);
  const filesFailed = (cause: unknown) => failed("files", String(cause));
  const staging = `${input.into}.staging`;
  yield* fs.remove(staging, { recursive: true, force: true }).pipe(Effect.mapError(filesFailed));
  yield* fs
    .makeDirectory(staging, { recursive: true, mode: 0o755 })
    .pipe(Effect.mapError(filesFailed));
  return yield* Effect.gen(function* () {
    yield* unzip(input.archive, staging, { links: false, maxBytes: MOST_UNPACKED_BYTES }).pipe(
      Effect.mapError((cause) => failed("archive", cause.detail)),
    );
    const manifestFile = path.join(staging, "manifest.json");
    const text = yield* fs
      .readFileString(manifestFile)
      .pipe(Effect.mapError(() => failed("manifest", "The archive has no manifest.json.")));
    const raw = yield* decodeRaw(text).pipe(
      Effect.mapError(() => failed("manifest", "manifest.json is not JSON.")),
    );
    const manifest = yield* decodeManifest(raw).pipe(
      Effect.mapError(() => failed("manifest", "manifest.json is not an extension's.")),
    );
    const key = Base64.encode(input.key);
    if (manifest.key !== undefined && manifest.key !== key)
      return yield* failed("id", "The manifest names another key.");
    const written = yield* encodeRaw({ ...raw, key }).pipe(
      Effect.mapError(() => failed("manifest", "manifest.json could not be written again.")),
    );
    yield* fs.writeFileString(manifestFile, written).pipe(Effect.mapError(filesFailed));
    yield* fs
      .remove(input.into, { recursive: true, force: true })
      .pipe(Effect.mapError(filesFailed));
    yield* fs.rename(staging, input.into).pipe(Effect.mapError(filesFailed));
    return { ...manifest, key };
  }).pipe(
    Effect.tapError(() => fs.remove(staging, { recursive: true, force: true }).pipe(Effect.ignore)),
  );
});
