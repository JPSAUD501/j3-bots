// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/** The file beside the bundle with the tags its source gives errors, which its build writes. */
export const ERROR_TYPES_FILE = "error-types.json";

/** The types JavaScript, the browser and Node themselves give errors, by their `name`. */
const BUILT_IN_ERROR_TYPES = [
  "Error",
  "AggregateError",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SuppressedError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "AssertionError",
  "SystemError",
  "AbortError",
  "ConstraintError",
  "DataCloneError",
  "DataError",
  "EncodingError",
  "HierarchyRequestError",
  "InvalidAccessError",
  "InvalidCharacterError",
  "InvalidModificationError",
  "InvalidNodeTypeError",
  "InvalidStateError",
  "NetworkError",
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "NotSupportedError",
  "OperationError",
  "OverconstrainedError",
  "QuotaExceededError",
  "ReadOnlyError",
  "SecurityError",
  "TimeoutError",
  "TransactionInactiveError",
  "UnknownError",
  "VersionError",
] as const;

/** What an error report may name: nothing else in an error is J3 Bots' own. */
export class OwnCode extends Context.Service<
  OwnCode,
  {
    /** The types an error is told by: the built-in ones, and the tags J3 Bots' source gives. */
    readonly errorTypes: ReadonlySet<string>;
    /** The folder this copy's bundles are in and their names; null for one that runs from source. */
    readonly bundles: { readonly folder: string; readonly files: ReadonlySet<string> } | null;
  }
>()("@j3-bots/server/telemetry/OwnCode") {}

const decodeTypes = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

/**
 * This copy's, by the module at `moduleUrl`: its bundle sits directly in the
 * bundles' folder. What cannot be read there is told as unknown, as usage
 * data never stops the server.
 */
const read = Effect.fn("OwnCode.read")(function* (moduleUrl: URL) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const errorTypes = new Set<string>(BUILT_IN_ERROR_TYPES);
  if (moduleUrl.pathname.endsWith(".ts")) return OwnCode.of({ errorTypes, bundles: null });
  const bundled = Effect.gen(function* () {
    const folder = path.dirname(yield* path.fromFileUrl(moduleUrl));
    const files = (yield* fs.readDirectory(folder)).filter((name) => name.endsWith(".mjs"));
    const tags = yield* fs
      .readFileString(path.join(folder, ERROR_TYPES_FILE))
      .pipe(Effect.flatMap(decodeTypes));
    for (const tag of tags) errorTypes.add(tag);
    return { folder, files: new Set(files) };
  });
  const bundles = yield* bundled.pipe(
    Effect.catch((cause) =>
      Effect.logWarning("What an error report may name could not be read", { cause }).pipe(
        Effect.as(null),
      ),
    ),
  );
  return OwnCode.of({ errorTypes, bundles });
});

export const layer = Layer.effect(OwnCode, read(new URL(import.meta.url)));
