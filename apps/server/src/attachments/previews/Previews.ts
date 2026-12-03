// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Effect's Node worker platform runs the worker thread it is handed, which only node:worker_threads makes.
import * as NodeWorkerThreads from "node:worker_threads";
import * as NodeWorker from "@effect/platform-node/NodeWorker";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import { installation } from "../../installation.ts";
import { PreviewRpcs } from "./protocol.ts";

/** What making a preview came to. */
export type Made =
  /** The preview's bytes: WebP. */
  | { readonly _tag: "preview"; readonly bytes: Uint8Array }
  /** The image is better shown as it is, and always will be (`makePreview`). */
  | { readonly _tag: "original" }
  /** The worker failed: the image shows as it is this time, and is tried again. */
  | { readonly _tag: "failed" };

/**
 * Makes photos' previews (decision 0156) on a thread of their own, the
 * preview worker, one at a time. The worker starts when a preview is asked
 * for and ends once none has been for `IDLE`, which gives its memory back.
 */
export class Previews extends Context.Service<
  Previews,
  { readonly make: (bytes: Uint8Array, mediaType: string) => Effect.Effect<Made> }
>()("@j3-bots/server/attachments/previews/Previews") {}

/** How long the worker waits for another preview before it ends. */
const IDLE = "30 seconds";

const spawner = Layer.unwrap(
  Effect.gen(function* () {
    // A release whose manifest does not decode stops the server before it serves anything.
    const { previewWorkerEntryPoint } = yield* installation.pipe(Effect.orDie);
    return NodeWorker.layer(() => new NodeWorkerThreads.Worker(previewWorkerEntryPoint));
  }),
);

export const layer = Layer.effect(
  Previews,
  Effect.gen(function* () {
    const client = yield* RpcClient.make(PreviewRpcs);
    const make = Effect.fn("Previews.make")(function* (bytes: Uint8Array, mediaType: string) {
      // A copy in a buffer of its own moves to the worker: a small file's
      // bytes may share a buffer with others, which a move would take away.
      return yield* client.preview({ bytes: new Uint8Array(bytes), mediaType }).pipe(
        Effect.map((preview): Made =>
          preview === null ? { _tag: "original" } : { _tag: "preview", bytes: preview },
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("A photo's preview was not made", cause).pipe(
            Effect.as<Made>({ _tag: "failed" }),
          ),
        ),
      );
    });
    return Previews.of({ make });
  }),
).pipe(
  Layer.provide(
    RpcClient.layerProtocolWorker({ minSize: 0, maxSize: 1, concurrency: 1, timeToLive: IDLE }),
  ),
  Layer.provide(spawner),
  Layer.orDie,
);
