// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type FolderDigest,
  FolderHostError,
  type FolderHostHello,
  FolderHostRpcs,
  type FolderListing,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import type * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

/**
 * A computer that has folders the person gave bots (decision 0130): the
 * server's own, in its process, or a desktop app's, across its link. One
 * method per call of `FolderHostRpcs`, so the server watches a folder on
 * either alike. A host lists and reads; it decides nothing.
 */
export interface FolderHost {
  /** The folder's files now, or `unchanged` when their digest is `digest`. */
  readonly list: (
    path: string,
    digest: FolderDigest | null,
  ) => Effect.Effect<FolderListing, FolderHostError>;
  /** The bytes of the file `name` at the folder's top level, in pieces. */
  readonly read: (path: string, name: string) => Stream.Stream<Uint8Array, FolderHostError>;
  /** Each of `paths` once it may have changed, until the stream ends. */
  readonly changes: (paths: ReadonlyArray<string>) => Stream.Stream<string, FolderHostError>;
}

/** The folder host protocol's calls, as one union. */
type FolderHostRpc = RpcGroup.Rpcs<typeof FolderHostRpcs>;

/** A host's client, as the server holds one: a call the connection loses fails as `closed`. */
export type FolderHostClient = RpcClient.RpcClient<FolderHostRpc, RpcClientError.RpcClientError>;

/** The handlers a host answers the server with, saying it is `hello`. */
export const folderHostHandlers = (host: FolderHost, hello: FolderHostHello) =>
  FolderHostRpcs.toLayer({
    "host.hello": () => Effect.succeed(hello),
    "folder.list": ({ path, digest }) => host.list(path, digest),
    "folder.read": ({ path, name }) => host.read(path, name),
    "folder.changes": ({ paths }) => host.changes(paths),
  });

const lost = () => new FolderHostError({ reason: "closed" });

/** Who the host at the other end of `client` says it is. */
export const remoteHello = (client: FolderHostClient) =>
  client["host.hello"]().pipe(Effect.catchTag("RpcClientError", () => Effect.fail(lost())));

/** The host at the other end of `client`, for the server. */
export const remoteFolderHost = (client: FolderHostClient): FolderHost => ({
  list: (path, digest) =>
    client["folder.list"]({ path, digest }).pipe(
      Effect.catchTag("RpcClientError", () => Effect.fail(lost())),
    ),
  read: (path, name) =>
    client["folder.read"]({ path, name }).pipe(
      Stream.catchTag("RpcClientError", () => Stream.fail(lost())),
    ),
  changes: (paths) =>
    client["folder.changes"]({ paths }).pipe(
      Stream.catchTag("RpcClientError", () => Stream.fail(lost())),
    ),
});
