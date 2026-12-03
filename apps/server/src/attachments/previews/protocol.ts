// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Transferable from "effect/workers/Transferable";

/**
 * What the server asks of the preview worker (`worker.ts`): a preview of an
 * image's bytes, or null when the image is better shown as it is
 * (`makePreview`). The bytes move to the worker and back without a copy.
 */
export class PreviewRpcs extends RpcGroup.make(
  Rpc.make("preview", {
    payload: { bytes: Transferable.Uint8Array, mediaType: Schema.String },
    success: Schema.NullOr(Transferable.Uint8Array),
  }),
) {}
