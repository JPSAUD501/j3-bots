// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeWorkerRunner from "@effect/platform-node/NodeWorkerRunner";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcServer from "effect/rpc/RpcServer";
import { makePreview } from "./codecs.ts";
import { PreviewRpcs } from "./protocol.ts";

// The preview worker: a thread of the server's own that makes previews, so
// that decoding a photo, which holds a thread for a good part of a second on
// a Raspberry Pi, never holds the one that serves everything else. The
// bundled build runs it as `previewWorker.mjs` (`installation.ts`).

const handlers = PreviewRpcs.toLayer({
  // A decoder that fails outright is a bug of its own, not a picture shown as it is.
  preview: ({ bytes, mediaType }) => Effect.promise(() => makePreview(bytes, mediaType)),
});

RpcServer.layer(PreviewRpcs).pipe(
  Layer.provide(handlers),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(NodeWorkerRunner.layer),
  Layer.launch,
  NodeRuntime.runMain,
);
