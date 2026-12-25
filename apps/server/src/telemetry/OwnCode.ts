// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config.ts";
import { OWN_CODE_FILE } from "./ownCodeFile.ts";

/** What `OWN_CODE_FILE` holds. */
const OwnCodeFile = Schema.Struct({
  /** The tags the source gives errors. */
  errorTypes: Schema.Array(Schema.String),
  /** The names the desktop app's bundles can have, which name the module each begins with. */
  desktopBundles: Schema.Array(Schema.String),
  /** The classes of the Android app's own Kotlin. */
  androidClasses: Schema.Array(Schema.String),
});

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

/**
 * The types Android gives the errors that end an app, by their class's name.
 * The app tells one of its own, or of a library, by the nearest of Android's
 * it is a kind of (its CrashNotes.kt).
 */
export const ANDROID_ERROR_TYPES: ReadonlySet<string> = new Set([
  "Throwable",
  "Exception",
  "RuntimeException",
  "ArithmeticException",
  "ArrayIndexOutOfBoundsException",
  "ArrayStoreException",
  "CancellationException",
  "ClassCastException",
  "ClassNotFoundException",
  "CompletionException",
  "ConcurrentModificationException",
  "DateTimeException",
  "ExecutionException",
  "IllegalArgumentException",
  "IllegalMonitorStateException",
  "IllegalStateException",
  "IllegalThreadStateException",
  "IndexOutOfBoundsException",
  "InterruptedException",
  "InvocationTargetException",
  "JSONException",
  "NegativeArraySizeException",
  "NoSuchElementException",
  "NoSuchFieldException",
  "NoSuchMethodException",
  "NullPointerException",
  "NumberFormatException",
  "RejectedExecutionException",
  "SecurityException",
  "StringIndexOutOfBoundsException",
  "TimeoutException",
  "UnsupportedOperationException",
  // Files, the network and keys.
  "ConnectException",
  "EOFException",
  "ErrnoException",
  "FileNotFoundException",
  "GeneralSecurityException",
  "IOException",
  "InterruptedIOException",
  "KeyPermanentlyInvalidatedException",
  "KeyStoreException",
  "MalformedURLException",
  "SSLException",
  "SocketException",
  "SocketTimeoutException",
  "URISyntaxException",
  "UncheckedIOException",
  "UnknownHostException",
  // What the runtime cannot go on from.
  "Error",
  "AbstractMethodError",
  "AssertionError",
  "ExceptionInInitializerError",
  "IncompatibleClassChangeError",
  "InternalError",
  "LinkageError",
  "NoClassDefFoundError",
  "NoSuchFieldError",
  "NoSuchMethodError",
  "OutOfMemoryError",
  "StackOverflowError",
  "UnsatisfiedLinkError",
  "VerifyError",
  // The system's own.
  "ActivityNotFoundException",
  "AndroidRuntimeException",
  "BackgroundServiceStartNotAllowedException",
  "BadForegroundServiceNotificationException",
  "BadParcelableException",
  "BadTokenException",
  "CalledFromWrongThreadException",
  "CannotDeliverBroadcastException",
  "CannotPostForegroundServiceNotificationException",
  "CursorWindowAllocationException",
  "DeadObjectException",
  "DeadSystemException",
  "DeadSystemRuntimeException",
  "ForegroundServiceDidNotStartInTimeException",
  "ForegroundServiceDidNotStopInTimeException",
  "ForegroundServiceStartNotAllowedException",
  "InflateException",
  "InvalidDisplayException",
  "InvalidForegroundServiceTypeException",
  "MissingForegroundServiceTypeException",
  "NameNotFoundException",
  "NetworkOnMainThreadException",
  "NotFoundException",
  "ReceiverCallNotAllowedException",
  "RemoteException",
  "RemoteServiceException",
  "SQLiteCantOpenDatabaseException",
  "SQLiteDatabaseCorruptException",
  "SQLiteDatabaseLockedException",
  "SQLiteDiskIOException",
  "SQLiteException",
  "SQLiteFullException",
  "StartForegroundCalledOnStoppedServiceException",
  "SuperNotCalledException",
  "TransactionTooLargeException",
]);

/** What an error report may name: nothing else in an error is J3 Bots' own. */
export class OwnCode extends Context.Service<
  OwnCode,
  {
    /** The types an error is told by: the built-in ones, and the tags J3 Bots' source gives. */
    readonly errorTypes: ReadonlySet<string>;
    /** The folder this copy's bundles are in and their names; null for one that runs from source. */
    readonly bundles: { readonly folder: string; readonly files: ReadonlySet<string> } | null;
    /** The scripts of the web client this server serves, by file name. */
    readonly webFiles: ReadonlySet<string>;
    /** The names of the desktop app's bundles, without what follows them (`checkedReport`). */
    readonly desktopBundles: ReadonlySet<string>;
    /** The classes of the Android app's own Kotlin. */
    readonly androidClasses: ReadonlySet<string>;
  }
>()("@j3-bots/server/telemetry/OwnCode") {}

const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(OwnCodeFile));

/**
 * This copy's, by the module at `moduleUrl`: its bundle sits directly in the
 * bundles' folder. What cannot be read there is told as unknown, as usage
 * data never stops the server.
 */
const read = Effect.fn("OwnCode.read")(function* (moduleUrl: URL) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { webClient } = yield* ServerConfig;
  // A web client that is not there is served to no one, so none reports its errors.
  const webFiles = new Set(
    (yield* fs
      .readDirectory(path.join(webClient.directory, "assets"))
      .pipe(Effect.orElseSucceed(() => []))).filter((name) => name.endsWith(".js")),
  );
  const unread = OwnCode.of({
    errorTypes: new Set(BUILT_IN_ERROR_TYPES),
    bundles: null,
    webFiles,
    desktopBundles: new Set(),
    androidClasses: new Set(),
  });
  if (moduleUrl.pathname.endsWith(".ts")) return unread;
  return yield* Effect.gen(function* () {
    const folder = path.dirname(yield* path.fromFileUrl(moduleUrl));
    const files = (yield* fs.readDirectory(folder)).filter((name) => name.endsWith(".mjs"));
    const { errorTypes, desktopBundles, androidClasses } = yield* fs
      .readFileString(path.join(folder, OWN_CODE_FILE))
      .pipe(Effect.flatMap(decodeFile));
    return OwnCode.of({
      errorTypes: new Set([...BUILT_IN_ERROR_TYPES, ...errorTypes]),
      bundles: { folder, files: new Set(files) },
      webFiles,
      desktopBundles: new Set(desktopBundles),
      androidClasses: new Set(androidClasses),
    });
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("What an error report may name could not be read", { cause }).pipe(
        Effect.as(unread),
      ),
    ),
  );
});

export const layer = Layer.effect(OwnCode, read(new URL(import.meta.url)));
