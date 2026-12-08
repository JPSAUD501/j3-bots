// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

// Which Verified Media Path signature the app's binaries carry (decision
// 0177). The release's hook writes a file saying "production" among the
// package's resources as it signs the package for production
// (scripts/vmp.ts), before it signs, so a package that has the file and was
// not signed is one whose signing failed, which the release never ships.
// Every other build, a development one included, carries ECS's development
// signature and no file. The file is outside the app's checked asar: a
// person who writes one only changes whether the browser offers another
// browser for protected video.

/** The file, among the package's resources. */
export const VMP_SIGNATURE_FILE = "vmp-signature.json";

/** The signature the app's binaries carry. */
export const VmpSignature = Schema.Literals(["production", "development"]);
export type VmpSignature = typeof VmpSignature.Type;

/** What the file holds: only a production signature is ever written. */
export const VmpSignatureFile = Schema.Struct({ signature: Schema.Literal("production") });

const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(VmpSignatureFile));

/**
 * The signature of the package whose resources are in `resources`; `null`
 * for a build run from the repository, which has none of its own.
 */
export const readVmpSignature = Effect.fn("VmpSignature.read")(function* (
  resources: string | null,
) {
  if (resources === null) return "development" as const;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(path.join(resources, VMP_SIGNATURE_FILE))
    .pipe(Effect.option);
  return Option.isSome(Option.flatMap(text, decodeFile))
    ? ("production" as const)
    : ("development" as const);
});
