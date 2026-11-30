// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A path is held to the folders by its real path, with links followed, and a listing says which entries are links, which only Node's own `realpath` and `lstat` tell.
import * as NodeFs from "node:fs/promises";
import * as NodePath from "node:path";
import {
  COMPUTER_FILE_BYTES,
  COMPUTER_LIST_LIMIT,
  type ComputerEntry,
  type ComputerFailure,
  type ComputerResult,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// The file tools a bot uses on this computer (decision 0143): reading,
// writing and listing, only within the folders the person added. A path is
// held to them by its real path, links followed, so a link inside a folder
// that leads out of it does not count as within it. Commands are not held to
// them: the person is told so before they turn bots on.

/** Why a file tool did nothing, as the bot reads it (`ComputerFailure`), with a short detail. */
export class FileRefused extends Schema.TaggedError<FileRefused>()("FileRefused", {
  reason: Schema.Literals(["outside", "not-found", "too-large", "binary", "failed"]),
  detail: Schema.optionalKey(Schema.String),
}) {}

const errnoOf = (error: unknown): string | undefined =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;

/** A file system call, with what it failed with in the bot's words. */
const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) => {
      const code = errnoOf(error);
      if (code === "ENOENT" || code === "ENOTDIR") return new FileRefused({ reason: "not-found" });
      return new FileRefused({
        reason: "failed",
        detail: code ?? (error instanceof Error ? error.message : "It could not be done."),
      });
    },
  });

/** Whether `inner` is `outer` or within it, as this system compares paths. */
const isWithin = (outer: string, inner: string, path: NodePath.PlatformPath) => {
  const relative = path.relative(outer, inner);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

/** The real paths of the folders that exist now; one that is gone counts as none. */
const realFolders = (folders: ReadonlyArray<string>) =>
  Effect.forEach(folders, (folder) =>
    Effect.promise(() => NodeFs.realpath(folder).catch(() => null)),
  ).pipe(Effect.map((found) => found.filter((folder): folder is string => folder !== null)));

/**
 * `target` by its real path: its own, or for one that does not exist yet,
 * the real path of the nearest folder above it that does, with the rest as
 * written, so a file about to be made is held to the folders too. Only a
 * name with nothing at all there is taken as written: one that is there but
 * has no real path (a link that leads nowhere, a loop, a folder it may not
 * look in) is refused as outside, since writing through it could land
 * anywhere.
 */
const realPathOf = Effect.fnUntraced(function* (target: string, path: NodePath.PlatformPath) {
  let existing = target;
  const rest: Array<string> = [];
  while (true) {
    const looked = existing;
    const real = yield* Effect.promise(() => NodeFs.realpath(looked).catch(() => null));
    if (real !== null) return path.join(real, ...rest);
    const there = yield* Effect.promise(() =>
      NodeFs.lstat(looked).then(
        () => "there",
        (error: unknown) => errnoOf(error) ?? "failed",
      ),
    );
    if (there === "ENOTDIR") return yield* new FileRefused({ reason: "not-found" });
    if (there !== "ENOENT") {
      return yield* new FileRefused({
        reason: "outside",
        detail: "A link on the way leads nowhere, or there is something there it may not see.",
      });
    }
    const parent = path.dirname(looked);
    if (parent === looked) return target;
    rest.unshift(path.basename(looked));
    existing = parent;
  }
});

/**
 * `wanted`, an absolute path, by its real path, once it is within one of
 * `folders`; else refused as outside them.
 */
const withinFolders = Effect.fnUntraced(function* (
  folders: ReadonlyArray<string>,
  wanted: string,
  path: NodePath.PlatformPath = NodePath,
) {
  if (!path.isAbsolute(wanted)) {
    return yield* new FileRefused({ reason: "outside", detail: "Give an absolute path." });
  }
  const real = yield* realPathOf(path.resolve(wanted), path);
  const allowed = yield* realFolders(folders);
  if (!allowed.some((folder) => isWithin(folder, real, path))) {
    return yield* new FileRefused({ reason: "outside" });
  }
  return real;
});

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true });

/** A text file within the folders, whole, up to `COMPUTER_FILE_BYTES`. */
export const readFile = Effect.fnUntraced(function* (
  folders: ReadonlyArray<string>,
  wanted: string,
) {
  const real = yield* withinFolders(folders, wanted);
  const stat = yield* attempt(() => NodeFs.stat(real));
  if (!stat.isFile()) {
    return yield* new FileRefused({ reason: "failed", detail: "It is not a file." });
  }
  if (stat.size > COMPUTER_FILE_BYTES) return yield* new FileRefused({ reason: "too-large" });
  const bytes = yield* attempt(() => NodeFs.readFile(real));
  if (bytes.length > COMPUTER_FILE_BYTES) return yield* new FileRefused({ reason: "too-large" });
  if (bytes.includes(0)) return yield* new FileRefused({ reason: "binary" });
  const content = yield* Effect.try({
    try: () => fatalUtf8.decode(bytes),
    catch: () => new FileRefused({ reason: "binary" }),
  });
  return { path: real, size: bytes.length, content } satisfies ComputerResult<"read">;
});

/**
 * Opens a file to write it whole, made if it is not there, and never through
 * a link: `O_NOFOLLOW` fails on one, where the system has it (not Windows,
 * whose links the real path above already followed).
 */
const WRITE_NOT_FOLLOWING =
  NodeFs.constants.O_WRONLY |
  NodeFs.constants.O_CREAT |
  NodeFs.constants.O_TRUNC |
  (process.platform === "win32" ? 0 : NodeFs.constants.O_NOFOLLOW);

/** Writes `content` as a text file within the folders, whole, making its folder. */
export const writeFile = Effect.fnUntraced(function* (
  folders: ReadonlyArray<string>,
  wanted: string,
  content: string,
) {
  const bytes = Buffer.from(content, "utf8");
  if (bytes.length > COMPUTER_FILE_BYTES) return yield* new FileRefused({ reason: "too-large" });
  const real = yield* withinFolders(folders, wanted);
  const folder = NodePath.dirname(real);
  yield* attempt(() => NodeFs.mkdir(folder, { recursive: true }));
  // A link put in its way since it was checked leads the file out: the folder
  // is checked again once it is there, and the file itself is never followed.
  const madeIn = yield* attempt(() => NodeFs.realpath(folder));
  if (madeIn !== folder) return yield* new FileRefused({ reason: "outside" });
  yield* Effect.tryPromise({
    try: async () => {
      const file = await NodeFs.open(real, WRITE_NOT_FOLLOWING);
      try {
        await file.writeFile(bytes);
      } finally {
        await file.close();
      }
    },
    catch: (error) =>
      errnoOf(error) === "ELOOP"
        ? new FileRefused({ reason: "outside" })
        : new FileRefused({
            reason: "failed",
            detail:
              errnoOf(error) ?? (error instanceof Error ? error.message : "It could not be done."),
          }),
  });
  return { path: real, size: bytes.length } satisfies ComputerResult<"write">;
});

const kindOf = (stat: {
  readonly isSymbolicLink: () => boolean;
  readonly isDirectory: () => boolean;
  readonly isFile: () => boolean;
}): ComputerEntry["kind"] =>
  stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "folder" : stat.isFile() ? "file" : "other";

/** A folder within the folders, its entries by name, at most `COMPUTER_LIST_LIMIT`. */
export const listFolder = Effect.fnUntraced(function* (
  folders: ReadonlyArray<string>,
  wanted: string,
) {
  const real = yield* withinFolders(folders, wanted);
  const names = yield* attempt(() => NodeFs.readdir(real));
  const sorted = names.toSorted((a, b) => a.localeCompare(b));
  const shown = sorted.slice(0, COMPUTER_LIST_LIMIT);
  const entries = yield* Effect.forEach(shown, (name) =>
    Effect.promise(() =>
      NodeFs.lstat(NodePath.join(real, name)).then(
        (stat): ComputerEntry => {
          const kind = kindOf(stat);
          return {
            name,
            kind,
            size: kind === "file" ? stat.size : null,
            modified: stat.mtime.toISOString(),
          };
        },
        // Gone since it was listed, or not to be looked at: listed for what it is called.
        (): ComputerEntry => ({ name, kind: "other", size: null, modified: "" }),
      ),
    ),
  );
  return {
    path: real,
    entries,
    cut: sorted.length > shown.length,
  } satisfies ComputerResult<"list">;
});

/** A refusal as the computer answers it. */
export const failureOf = (refused: FileRefused): { reason: ComputerFailure; detail?: string } =>
  refused.detail === undefined
    ? { reason: refused.reason }
    : { reason: refused.reason, detail: refused.detail };
