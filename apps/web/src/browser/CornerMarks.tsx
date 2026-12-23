// SPDX-License-Identifier: AGPL-3.0-or-later
import { pointer } from "@j3-bots/design-tokens";
import type { CSSProperties } from "react";

/** Each corner: where it sits, and the two sides of it that are drawn. */
const CORNERS: Readonly<
  Record<"topLeft" | "topRight" | "bottomLeft" | "bottomRight", CSSProperties>
> = {
  topLeft: {
    left: 0,
    top: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: pointer.markRadius,
  },
  topRight: {
    right: 0,
    top: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: pointer.markRadius,
  },
  bottomLeft: {
    left: 0,
    bottom: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: pointer.markRadius,
  },
  bottomRight: {
    right: 0,
    bottom: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: pointer.markRadius,
  },
};

/**
 * The four marks of decision 0184 at the corners of what holds them, in a
 * bot's color. Their edge and shadow, `pointer.markShadow`, are the holder's
 * to draw, once for the four.
 */
export function CornerMarks({ ink }: { readonly ink: string }) {
  return Object.entries(CORNERS).map(([key, corner]) => (
    <span
      key={key}
      className="absolute block"
      style={{
        width: pointer.mark,
        height: pointer.mark,
        borderStyle: "solid",
        borderColor: ink,
        borderWidth: pointer.markWidth,
        ...corner,
      }}
    />
  ));
}
