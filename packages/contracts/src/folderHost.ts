// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The folder host protocol (decision 0130): what the J3 Bots server asks of
 * a computer that has folders the person gave bots. Two hosts speak it: the
 * desktop app, over a link of its own to the server, for the folders the
 * person picked on its computer, and the server itself, in its process,
 * for the folders on its own disk. The server is the caller; the host
 * lists and reads. Every rule about what arrived is the server's.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { DeviceId, NonNegativeInt, PositiveInt } from "./base.ts";
import { FolderFileName, FolderPath } from "./folder.ts";

/** Bumped when a change would break a host and a server built a version apart. */
export const FOLDER_HOST_PROTOCOL_VERSION = 1;

/** The most entries a host lists in one folder; a folder with more is `too-many`. */
export const MAX_FOLDER_ENTRIES = 10_000;

/** How many bytes of a file one message carries, well under a socket message's limit. */
export const FOLDER_READ_CHUNK_BYTES = 1024 * 1024;

/** What the server learns of a host before it asks it anything. */
export const FolderHostHello = Schema.Struct({
  protocol: PositiveInt,
  device: DeviceId,
  platform: Schema.Literals(["linux", "darwin", "win32"]),
});
export type FolderHostHello = typeof FolderHostHello.Type;

/**
 * One file at a folder's top level, as its computer has it. `identity` is
 * the file's own number on its disk (an inode), which a rename keeps, as a
 * decimal string since it may pass what a number holds exactly. `modifiedMs`
 * is when it was last written, in milliseconds since the epoch. Subfolders
 * and anything else that is not a file are not listed.
 */
export const FolderEntry = Schema.Struct({
  name: FolderFileName,
  size: NonNegativeInt,
  modifiedMs: Schema.Number,
  identity: Schema.String.check(Schema.isMaxLength(40)),
});
export type FolderEntry = typeof FolderEntry.Type;

/** A digest of a listing, which a host answers with when nothing in it changed. */
export const FolderDigest = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128));
export type FolderDigest = typeof FolderDigest.Type;

/** A folder's listing, or that it is as the server last saw it. */
export const FolderListing = Schema.Union([
  Schema.TaggedStruct("unchanged", {}),
  Schema.TaggedStruct("listed", {
    digest: FolderDigest,
    entries: Schema.Array(FolderEntry).check(Schema.isMaxLength(MAX_FOLDER_ENTRIES)),
  }),
]);
export type FolderListing = typeof FolderListing.Type;

/** A piece of a file's bytes, as it crosses the connection. */
const FileChunk = Schema.Uint8ArrayFromBase64.check(
  Schema.makeFilter(
    (bytes: Uint8Array) =>
      (bytes.length > 0 && bytes.length <= FOLDER_READ_CHUNK_BYTES) || "one chunk",
  ),
);

/**
 * Why a host could not do what the server asked.
 *
 * - `not-given`: the folder is not one the person picked on this computer.
 * - `gone`: the folder, or the file, is not there, or cannot be read.
 * - `too-many`: the folder holds more than `MAX_FOLDER_ENTRIES` entries.
 * - `closed`: the host closed during the call.
 */
export class FolderHostError extends Schema.TaggedError<FolderHostError>()("FolderHostError", {
  reason: Schema.Literals(["not-given", "gone", "too-many", "closed"]),
}) {
  override get message(): string {
    return FOLDER_HOST_ERROR_TEXT[this.reason];
  }
}

const FOLDER_HOST_ERROR_TEXT: Record<FolderHostError["reason"], string> = {
  "not-given": "This computer does not give that folder.",
  gone: "The folder or the file is not there.",
  "too-many": "The folder holds too many entries to watch.",
  closed: "The computer closed the link.",
};

const folder = { path: FolderPath };

/** What a folder host answers, with the server as the caller. */
export const FolderHostRpcs = RpcGroup.make(
  /** Who the host is. Asked first, and again after every reconnect. */
  Rpc.make("host.hello", { success: FolderHostHello, error: FolderHostError }),
  /**
   * The folder's files now. With the `digest` of the listing the server
   * keeps, a host whose listing has the same digest answers `unchanged`.
   */
  Rpc.make("folder.list", {
    payload: { ...folder, digest: Schema.NullOr(FolderDigest) },
    success: FolderListing,
    error: FolderHostError,
  }),
  /**
   * The bytes of one file at the folder's top level, in order, in chunks of
   * at most `FOLDER_READ_CHUNK_BYTES`. The server asks only for files of up
   * to an attachment's size, and stops reading past it.
   */
  Rpc.make("folder.read", {
    payload: { ...folder, name: FolderFileName },
    success: FileChunk,
    error: FolderHostError,
    stream: true,
  }),
  /**
   * A folder's path each time it may have changed, for the folders named,
   * until the call ends. A host gathers its system's notices for a second
   * before it tells one. The server calls it again when the folders it
   * watches change.
   */
  Rpc.make("folder.changes", {
    payload: { paths: Schema.Array(FolderPath) },
    success: FolderPath,
    error: FolderHostError,
    stream: true,
  }),
);
