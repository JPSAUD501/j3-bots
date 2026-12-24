// SPDX-License-Identifier: AGPL-3.0-or-later
import { avatarEye, type BotSkin } from "@j3-bots/design-tokens";
import { type Ref, useId, useImperativeHandle, useRef } from "react";
import { EYE, type EyeLook, type Gaze, LENS } from "./barEye";

/** How far the pupil goes from the middle of the lens, and where its glint is, in px. */
const REACH = { x: 4.4, y: 4 } as const;
const GLINT = { x: 1.9, y: -2.1, radius: 1.7 } as const;
/** How far off the pointer is when the eye has turned to it as far as it goes, in px. */
const FAR = 70;
const SMILE = "M-8 3.5Q0 -8.5 8 3.5";
/** The lid's side: it covers the lens however it is turned. */
const LID = 32;

export interface EyeHandle {
  readonly draw: (look: EyeLook) => void;
  /** Where a pointer at this place of the page is, for the eye. */
  readonly towards: (x: number, y: number) => Gaze;
}

const attributes = (element: Element | null, values: Readonly<Record<string, number | string>>) => {
  for (const [name, value] of Object.entries(values)) {
    const next = typeof value === "number" ? value.toFixed(2) : value;
    if (element?.getAttribute(name) !== next) element?.setAttribute(name, next);
  }
};

/** The bar's eye, drawn from outside React: the lens of the bot's avatar, with a lid of its color. */
export function LensEye({ skin, ref }: { readonly skin: BotSkin; readonly ref: Ref<EyeHandle> }) {
  const svg = useRef<SVGSVGElement>(null);
  const lens = useRef<SVGGElement>(null);
  const pupil = useRef<SVGCircleElement>(null);
  const glint = useRef<SVGCircleElement>(null);
  const lid = useRef<SVGRectElement>(null);
  const smile = useRef<SVGPathElement>(null);
  const id = useId();
  useImperativeHandle(
    ref,
    () => ({
      draw: (look) => {
        const x = look.x * REACH.x;
        const y = look.y * REACH.y;
        attributes(pupil.current, { cx: x, cy: y, r: look.pupil });
        attributes(glint.current, { cx: x + GLINT.x, cy: y + GLINT.y });
        const shut = 2 * LENS + 1;
        attributes(lid.current, {
          y: -LENS - LID + shut * Math.min(1, Math.max(0, look.lid)),
          transform: `rotate(${look.turned.toFixed(1)})`,
        });
        attributes(lens.current, { opacity: 1 - look.smile });
        attributes(smile.current, {
          opacity: look.smile,
          transform: `translate(0 ${(3 * (1 - look.smile)).toFixed(2)})`,
        });
      },
      towards: (x, y) => {
        const box = svg.current?.getBoundingClientRect();
        if (box === undefined) return { x: 0, y: 0 };
        const side = (off: number) => Math.min(1, Math.max(-1, off / FAR));
        return { x: side(x - box.left - EYE / 2), y: side(y - box.top - EYE / 2) };
      },
    }),
    [],
  );
  return (
    <svg
      ref={svg}
      aria-hidden
      width={EYE}
      height={EYE}
      viewBox={`${-EYE / 2} ${-EYE / 2} ${EYE} ${EYE}`}
      className="block"
    >
      <clipPath id={id}>
        <circle r={LENS} />
      </clipPath>
      <g ref={lens} clipPath={`url(#${id})`}>
        <circle r={LENS} fill={avatarEye.lens} />
        <circle ref={pupil} fill={avatarEye.pupil} />
        <circle ref={glint} r={GLINT.radius} fill={avatarEye.lens} />
      </g>
      {/* Not clipped to the lens, whose rim would show through where the two are blended. */}
      <rect ref={lid} x={-LID / 2} width={LID} height={LID} fill={skin.fill} />
      <path
        ref={smile}
        d={SMILE}
        fill="none"
        stroke={skin.ink}
        strokeWidth={3.2}
        strokeLinecap="round"
      />
    </svg>
  );
}
