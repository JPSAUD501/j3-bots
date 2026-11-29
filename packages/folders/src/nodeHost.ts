// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a folder's change notices (`fs.watch`) and a file's inode as a bigint are Node's own.
import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import {
  FOLDER_READ_CHUNK_BYTES,
  type FolderDigest,
  type FolderEntry,
  FolderHostError,
  type FolderListing,
  MAX_FOLDER_ENTRIES,
} from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { FolderHost } from "./FolderHost.ts";

// A folder host over this computer's own disk (decision 0130), for the
// server's folders and for the desktop app's. It lists a folder's top level
// and reads one file of it at a time; what arrived is the server's to say.

/** How long a folder's change notices gather before the host tells one. */
export const NOTICES_GATHER = Duration.seconds(1);

const fail = (reason: FolderHostError["reason"]) => Effect.fail(new FolderHostError({ reason }));

/** A file's name that names nothing but a file in the folder: no folder in it, no `.` or `..`. */
const isPlainName = (name: string): boolean =>
  name.length > 0 && !/[\\/\u0000]/.test(name) && name !== "." && name !== "..";

/** A folder's own identity on its disk, which a folder deleted and made again does not keep. */
const folderIdentity = (path: string) =>
  Effect.tryPromise({
    try: () => NodeFs.promises.stat(path, { bigint: true }),
    catch: () => new FolderHostError({ reason: "gone" }),
  }).pipe(
    Effect.flatMap((stats) =>
      stats.isDirectory() ? Effect.succeed(`${stats.dev}:${stats.ino}`) : fail("gone"),
    ),
  );

/** One file of the folder as it is now; none once it is gone, or is no file. */
const entryOf = (folder: string, name: string) =>
  Effect.promise(() =>
    NodeFs.promises.lstat(NodePath.join(folder, name), { bigint: true }).then(
      (stats): FolderEntry | undefined =>
        stats.isFile()
          ? {
              name,
              size: Number(stats.size),
              modifiedMs: Number(stats.mtimeMs),
              identity: stats.ino.toString(),
            }
          : undefined,
      () => undefined,
    ),
  );

/** A digest of `entries`, in the order they are listed. */
export const digestOf = (entries: ReadonlyArray<FolderEntry>): FolderDigest =>
  NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify(
        entries.map((entry) => [entry.name, entry.size, entry.modifiedMs, entry.identity]),
      ),
    )
    .digest("base64url");

/** The bytes of `file`, a piece at a time, never following a link put in its place. */
async function* piecesOf(file: string): AsyncGenerator<Uint8Array> {
  const handle = await NodeFs.promises.open(
    file,
    NodeFs.constants.O_RDONLY | (NodeFs.constants.O_NOFOLLOW ?? 0),
  );
  try {
    while (true) {
      const buffer = new Uint8Array(FOLDER_READ_CHUNK_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) return;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}

/** A folder whose notices are armed, and the identity it had then. */
interface Armed {
  readonly identity: string;
  readonly watcher: NodeFs.FSWatcher;
}

/** What a `changes` stream keeps of one folder it listens to. */
interface Listener {
  armed: Armed | null;
  readonly tell: () => void;
}

/** Arms `listener`'s notices on the folder at `path`, as it is now (`identity`). */
const arm = (path: string, identity: string, listener: Listener): void => {
  listener.armed?.watcher.close();
  try {
    const watcher = NodeFs.watch(path, { persistent: false }, () => listener.tell());
    watcher.on("error", () => {
      watcher.close();
      if (listener.armed?.watcher === watcher) listener.armed = null;
      listener.tell();
    });
    listener.armed = { identity, watcher };
  } catch {
    // The folder cannot be watched now: the server's look every minute finds what changed.
    listener.armed = null;
  }
};

/**
 * The folders on this computer, as `given` lets them be seen: a folder it
 * does not give is refused, whatever the server asks.
 */
export const nodeFolderHost = (options: {
  readonly given: (path: string) => Effect.Effect<boolean>;
}): FolderHost => {
  const isGiven = (path: string) =>
    Effect.flatMap(options.given(path), (given) => (given ? Effect.void : fail("not-given")));

  /**
   * The folders each `changes` stream listens to, with what tells it of
   * them. A stream the server calls anew may run beside the one it replaces
   * for a moment, so each keeps its own.
   */
  const streams = new Set<Map<string, Listener>>();

  /**
   * Arms a folder's notices anew where they are not armed, or were armed on
   * a folder of another identity: on Linux and macOS, a folder deleted and
   * made again is no longer watched.
   */
  const rearm = (path: string, identity: string) =>
    Effect.sync(() => {
      for (const listeners of streams) {
        const listener = listeners.get(path);
        if (listener !== undefined && listener.armed?.identity !== identity) {
          arm(path, identity, listener);
        }
      }
    });

  const list = Effect.fn("nodeFolderHost.list")(function* (
    path: string,
    digest: FolderDigest | null,
  ) {
    yield* isGiven(path);
    const identity = yield* folderIdentity(path);
    yield* rearm(path, identity);
    const names = yield* Effect.tryPromise({
      try: () => NodeFs.promises.readdir(path),
      catch: () => new FolderHostError({ reason: "gone" }),
    });
    if (names.length > MAX_FOLDER_ENTRIES) return yield* fail("too-many");
    const entries = (yield* Effect.forEach(names.toSorted(), (name) => entryOf(path, name), {
      concurrency: 16,
    })).filter((entry): entry is FolderEntry => entry !== undefined);
    const listed = digestOf(entries);
    return (
      listed === digest ? { _tag: "unchanged" } : { _tag: "listed", digest: listed, entries }
    ) satisfies FolderListing;
  });

  const read = (path: string, name: string): Stream.Stream<Uint8Array, FolderHostError> =>
    Stream.unwrap(
      Effect.gen(function* () {
        yield* isGiven(path);
        if (!isPlainName(name)) return yield* fail("gone");
        return Stream.fromAsyncIterable(
          piecesOf(NodePath.join(path, name)),
          () => new FolderHostError({ reason: "gone" }),
        );
      }),
    );

  const changes = (paths: ReadonlyArray<string>): Stream.Stream<string, FolderHostError> =>
    Stream.callback<string, FolderHostError>((queue) =>
      Effect.gen(function* () {
        const listeners = new Map<string, Listener>();
        yield* Effect.acquireRelease(
          Effect.sync(() => streams.add(listeners)),
          () =>
            Effect.sync(() => {
              streams.delete(listeners);
              for (const listener of listeners.values()) listener.armed?.watcher.close();
            }),
        );
        for (const path of new Set(paths)) {
          if (!(yield* options.given(path))) continue;
          const listener: Listener = { armed: null, tell: () => Queue.offerUnsafe(queue, path) };
          listeners.set(path, listener);
          const identity = yield* Effect.option(folderIdentity(path));
          if (identity._tag === "Some") arm(path, identity.value, listener);
        }
        return yield* Effect.never;
      }),
    ).pipe(
      Stream.groupedWithin(1_000, NOTICES_GATHER),
      Stream.flatMap((told) => Stream.fromIterable(new Set(told))),
    );

  return { list, read, changes };
};
