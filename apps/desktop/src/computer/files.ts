// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A file's real path, and which entries of a listing are links, are what only Node's own `realpath` and `lstat` tell.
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

// The file tools a bot uses on this computer (decisions 0143 and 0148):
// reading, writing and listing, by absolute path, anywhere the person's
// account reaches, as a command does.

/** Why a file tool did nothing, as the bot reads it (`ComputerFailure`), with a short detail. */
export class FileRefused extends Schema.TaggedError<FileRefused>()("FileRefused", {
  reason: Schema.Literals(["not-found", "too-large", "binary", "failed"]),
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

/** `wanted` as an absolute path, made plain; refused when it is not one. */
const absolute = Effect.fnUntraced(function* (wanted: string) {
  if (!NodePath.isAbsolute(wanted)) {
    return yield* new FileRefused({ reason: "failed", detail: "Give an absolute path." });
  }
  return NodePath.resolve(wanted);
});

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true });

/** A text file, whole, up to `COMPUTER_FILE_BYTES`, by its real path. */
export const readFile = Effect.fnUntraced(function* (wanted: string) {
  const real = yield* Effect.flatMap(absolute(wanted), (path) =>
    attempt(() => NodeFs.realpath(path)),
  );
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

/** Writes `content` as a text file, whole, making its folder, and answers its real path. */
export const writeFile = Effect.fnUntraced(function* (wanted: string, content: string) {
  const bytes = Buffer.from(content, "utf8");
  if (bytes.length > COMPUTER_FILE_BYTES) return yield* new FileRefused({ reason: "too-large" });
  const path = yield* absolute(wanted);
  yield* attempt(() => NodeFs.mkdir(NodePath.dirname(path), { recursive: true }));
  yield* attempt(() => NodeFs.writeFile(path, bytes));
  const real = yield* attempt(() => NodeFs.realpath(path));
  return { path: real, size: bytes.length } satisfies ComputerResult<"write">;
});

const kindOf = (stat: {
  readonly isSymbolicLink: () => boolean;
  readonly isDirectory: () => boolean;
  readonly isFile: () => boolean;
}): ComputerEntry["kind"] =>
  stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "folder" : stat.isFile() ? "file" : "other";

/** A folder's entries by name, at most `COMPUTER_LIST_LIMIT`, and its real path. */
export const listFolder = Effect.fnUntraced(function* (wanted: string) {
  const real = yield* Effect.flatMap(absolute(wanted), (path) =>
    attempt(() => NodeFs.realpath(path)),
  );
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
