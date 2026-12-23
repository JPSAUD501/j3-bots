// SPDX-License-Identifier: AGPL-3.0-or-later
import { eases, pointer } from "@j3-bots/design-tokens";
import type { CSSProperties, Ref } from "react";

// What a bot's pointer is drawn with, over a page it browses and over the
// person's screen (`pointer` in the design tokens). Each part stands on the
// point it is about: the corner of the element that holds it.

/** The arrow, its tip on the point. */
export function PointerArrow({
  ink,
  ref,
}: {
  readonly ink: string;
  readonly ref?: Ref<SVGSVGElement>;
}) {
  return (
    <svg
      ref={ref}
      aria-hidden
      width={pointer.box}
      height={pointer.box}
      viewBox={`0 0 ${pointer.box} ${pointer.box}`}
      className="absolute block overflow-visible"
      style={{ left: -pointer.tip.x, top: -pointer.tip.y, filter: pointer.arrowShadow }}
    >
      <path
        d={pointer.arrow}
        fill={ink}
        stroke={pointer.light}
        strokeWidth={pointer.outline}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The ring around the point, which shows as `spreadRing` plays it, or while the pointer `holds` the button. */
export function PointerRing({
  ink,
  holds = false,
  ref,
}: {
  readonly ink: string;
  readonly holds?: boolean;
  readonly ref?: Ref<HTMLSpanElement>;
}) {
  return (
    <span
      ref={ref}
      aria-hidden
      className={`absolute block rounded-pill border-2 ${holds ? "opacity-100" : "opacity-0"}`}
      style={{
        left: -pointer.ringSize / 2,
        top: -pointer.ringSize / 2,
        width: pointer.ringSize,
        height: pointer.ringSize,
        borderColor: ink,
        boxShadow: pointer.ringEdge,
      }}
    />
  );
}

/** Plays a click: the ring spreads and fades, at full strength until `ringHold`. */
export const spreadRing = (ring: HTMLElement, reduced: boolean): void => {
  const hold = pointer.ringHold / pointer.ring;
  ring.animate(
    reduced
      ? [{ opacity: 1 }, { opacity: 1, offset: hold }, { opacity: 0 }]
      : [
          { transform: `scale(${pointer.ringFrom})`, opacity: 1, easing: eases.out },
          { opacity: 1, offset: hold },
          { transform: `scale(${pointer.ringTo})`, opacity: 0 },
        ],
    { duration: pointer.ring },
  );
};

/** The tag beside the arrow, placed by `tagSide` and `tagOffset`. */
export const POINTER_TAG =
  "absolute top-0 left-0 block w-max rounded-sm px-2 py-0.5 text-xs font-semibold break-words";
export const pointerTagLook = (ink: string): CSSProperties => ({
  maxWidth: pointer.tagWidest,
  background: pointer.light,
  color: pointer.ink,
  border: `${pointer.tagEdge}px solid ${ink}`,
  boxShadow: pointer.tagShadow,
});
