// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DeviceId } from "@j3-bots/contracts";
import { type FolderHost, nodeFolderHost } from "@j3-bots/folders";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The computers that look at folders for the server (decision 0130): the
 * server's own disk, always there, and each desktop app linked at
 * `HTTP_PATHS.folderHost` for as long as its link lasts. `null` stands for
 * the server's own computer.
 */
export class FolderHosts extends Context.Service<
  FolderHosts,
  {
    /** The host of `device`'s folders, or of the server's own: none while that app is not linked. */
    readonly of: (device: DeviceId | null) => Effect.Effect<Option.Option<FolderHost>>;
    /**
     * Takes `host` as `device`'s, in place of any it had, until the scope
     * ends or another takes its place; `ended` then completes.
     */
    readonly attach: (
      device: DeviceId,
      host: FolderHost,
    ) => Effect.Effect<{ readonly ended: Effect.Effect<void> }, never, Scope.Scope>;
    /** Each device whose app linked, or whose link ended, as it happens. */
    readonly changes: Stream.Stream<DeviceId>;
  }
>()("@j3-bots/server/folders/FolderHosts") {}

export const layer = Layer.effect(
  FolderHosts,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // The server's own disk gives the folders the person gave on it, and nothing else.
    const local = nodeFolderHost({
      given: (path) =>
        sql<{ readonly found: number }>`
          SELECT 1 AS found FROM folders WHERE device_id IS NULL AND path = ${path}
        `.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orElseSucceed(() => false),
        ),
    });
    const linked = new Map<
      DeviceId,
      { readonly host: FolderHost; readonly ended: Deferred.Deferred<void> }
    >();
    const told = yield* PubSub.unbounded<DeviceId>();

    const attach = Effect.fn("FolderHosts.attach")(function* (device: DeviceId, host: FolderHost) {
      const ended = yield* Deferred.make<void>();
      yield* Effect.acquireRelease(
        Effect.gen(function* () {
          const before = linked.get(device);
          linked.set(device, { host, ended });
          if (before !== undefined) yield* Deferred.succeed(before.ended, undefined);
          yield* PubSub.publish(told, device);
        }),
        () =>
          Effect.gen(function* () {
            if (linked.get(device)?.ended === ended) {
              linked.delete(device);
              yield* PubSub.publish(told, device);
            }
            yield* Deferred.succeed(ended, undefined);
          }),
      );
      return { ended: Deferred.await(ended) };
    });

    const of = (device: DeviceId | null) =>
      Effect.sync(() =>
        device === null
          ? Option.some(local)
          : Option.map(Option.fromNullishOr(linked.get(device)), (entry) => entry.host),
      );

    return FolderHosts.of({
      of,
      attach,
      changes: Stream.fromPubSub(told),
    });
  }),
);
