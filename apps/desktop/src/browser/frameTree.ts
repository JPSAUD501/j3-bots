// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";

/** A frame of a page's tree, as `Page.getFrameTree` gives it. */
export interface FrameNode {
  readonly frame: { readonly id: string; readonly securityOrigin: string };
  readonly childFrames?: ReadonlyArray<FrameNode>;
}
const FrameNode: Schema.Codec<FrameNode> = Schema.Struct({
  frame: Schema.Struct({ id: Schema.String, securityOrigin: Schema.String }),
  childFrames: Schema.optionalKey(Schema.Array(Schema.suspend(() => FrameNode))),
});
export const decodeFrameTree = Schema.decodeUnknownOption(Schema.Struct({ frameTree: FrameNode }));
