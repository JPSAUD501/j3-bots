// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotColor,
  eases,
  motion as durations,
  type SpeechArea,
  speechColors,
  speechEdge,
} from "@j3-bots/design-tokens";
import {
  SCREEN_STROKE_MS,
  type ScreenSpot,
  type ScreenStroke,
} from "@j3-bots/desktop-bridge/screen";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { play } from "../lib/motion";
import { longestLine } from "./Speech";

type ScreenSize = Pick<SpeechArea, "width" | "height">;
type Weight = ScreenStroke["pen"]["weight"];

/** How thick a line is, and how large words are, in px. */
const LINE: Readonly<Record<Weight, number>> = { thin: 2.5, normal: 5, thick: 10 };
const WORDS: Readonly<Record<Weight, number>> = { thin: 17, normal: 24, thick: 38 };
/** How wide its words may be before they wrap, in their own size, and how far from the screen's edge they stay, in px. */
const WORDS_WIDEST = 20;
const WORDS_IN = 8;
const QUICK = { duration: SCREEN_STROKE_MS / 3, easing: "linear" };
/** The white edge around all of it: it reads over any page, as the bot's frames do. */
const EDGE = 1.75;
const SHADOW = "drop-shadow(0 0 1px rgb(0 0 0 / 0.4)) drop-shadow(0 2px 4px rgb(0 0 0 / 0.22))";
/** How long an arrow's head is, beside how thick its line is, and how far it opens to each side, in degrees. */
const HEAD = { least: 11, by: 2.4, opens: 32 } as const;

const at = ({ x, y }: ScreenSpot) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** A line through `points`; a smooth one bends at each towards the next, as a hand does (Catmull-Rom). */
const pathOf = (points: ReadonlyArray<ScreenSpot>, smooth: boolean): string => {
  const [first, ...rest] = points;
  if (first === undefined) return "";
  if (!smooth) return `M${at(first)}${rest.map((point) => `L${at(point)}`).join("")}`;
  const bends = rest.map((to, nth) => {
    const from = points[nth] ?? to;
    const before = points[nth - 1] ?? from;
    const after = points[nth + 2] ?? to;
    const leaves = { x: from.x + (to.x - before.x) / 6, y: from.y + (to.y - before.y) / 6 };
    const comes = { x: to.x - (after.x - from.x) / 6, y: to.y - (after.y - from.y) / 6 };
    return `C${at(leaves)} ${at(comes)} ${at(to)}`;
  });
  return `M${at(first)}${bends.join("")}`;
};

/** The head at the end of `points`, for a line this thick. */
const headOf = (points: ReadonlyArray<ScreenSpot>, thick: number): string => {
  const tip = points.at(-1);
  // The last of them may be the same place twice.
  const from = points.findLast((point) => point.x !== tip?.x || point.y !== tip.y);
  if (tip === undefined || from === undefined) return "";
  const back = Math.atan2(from.y - tip.y, from.x - tip.x);
  const [one, other] = [-1, 1].map((side) => {
    const angle = back + (side * HEAD.opens * Math.PI) / 180;
    const long = HEAD.least + HEAD.by * thick;
    return at({ x: tip.x + long * Math.cos(angle), y: tip.y + long * Math.sin(angle) });
  });
  return `M${one}L${at(tip)}L${other}`;
};

/**
 * What the bot drew over the screen, each line coming as a hand would draw
 * it. All of it has one white edge around it, under every line, so that lines
 * that cross or touch are one drawing. It fades as the bot takes it away.
 */
export function ScreenDrawing({
  drawing,
  screen,
  color,
}: {
  readonly drawing: ReadonlyArray<ScreenStroke>;
  readonly screen: ScreenSize;
  readonly color: BotColor;
}) {
  const [shown, setShown] = useState(drawing);
  if (drawing.length > 0 && shown !== drawing) setShown(drawing);
  const leaves = drawing.length === 0 && shown.length > 0;
  useEffect(() => {
    if (!leaves) return;
    const timer = window.setTimeout(() => setShown([]), durations.state);
    return () => window.clearTimeout(timer);
  }, [leaves]);
  if (shown.length === 0) return null;
  const { ink } = speechColors(color);
  const lines = shown.flatMap(({ id, shape, pen }) =>
    shape._tag === "text" ? [] : [{ id, shape, pen }],
  );
  return (
    <div
      aria-hidden
      className="absolute inset-0"
      style={{
        opacity: leaves ? 0 : 1,
        transition: leaves ? `opacity ${durations.state}ms ${eases.out}` : undefined,
      }}
    >
      <svg className="block size-full" strokeLinecap="round" strokeLinejoin="round">
        <g style={{ filter: SHADOW }}>
          {lines.map(({ id, shape, pen }) => (
            <Stroke key={id} shape={shape} weight={pen.weight} ink="#ffffff" edge={EDGE} />
          ))}
        </g>
        {lines.map(({ id, shape, pen }) => (
          <Stroke key={id} shape={shape} weight={pen.weight} ink={pen.color ?? ink} edge={0} />
        ))}
      </svg>
      {shown.map(({ id, shape, pen }) =>
        shape._tag === "text" ? (
          <Words
            key={id}
            text={shape.text}
            at={shape.at}
            screen={screen}
            size={WORDS[pen.weight]}
            ink={pen.color ?? ink}
          />
        ) : null,
      )}
    </div>
  );
}

/** Words it wrote, their middle at a point, or as near it as they are whole on the screen. */
function Words({
  text,
  at: { x, y },
  screen,
  size,
  ink,
}: {
  readonly text: string;
  readonly at: ScreenSpot;
  readonly screen: ScreenSize;
  readonly size: number;
  readonly ink: string;
}) {
  const words = useRef<HTMLSpanElement>(null);
  const comes = useEffectEvent(() => {
    if (words.current === null) return;
    // What holds them on the screen goes by how wide they show.
    words.current.style.width = `${Math.ceil(longestLine(words.current)) + 1}px`;
    play(words.current, [{ opacity: 0 }, { opacity: 1 }], QUICK);
  });
  useLayoutEffect(() => comes(), []);
  /** How far back from the point, a share of the words' own size, holds them on a side this long. */
  const back = (from: number, side: number) =>
    `clamp(${WORDS_IN - from}px, -50%, calc(${side - WORDS_IN - from}px - 100%))`;
  return (
    <span
      ref={words}
      className="absolute top-0 left-0 block w-max text-center leading-tight text-balance break-words"
      style={{
        left: x,
        top: y,
        transform: `translate(${back(x, screen.width)}, ${back(y, screen.height)})`,
        maxWidth: Math.min(size * WORDS_WIDEST, screen.width - 2 * WORDS_IN),
        fontSize: size,
        fontWeight: 650,
        color: ink,
        // Their edge goes with them: words may stand on what was drawn before them.
        WebkitTextStroke: `${2 * EDGE + 1}px ${speechEdge(ink)}`,
        paintOrder: "stroke",
      }}
    >
      {text}
    </span>
  );
}

/** One line or shape it drew, or with an `edge` the white that shows around it. */
function Stroke({
  shape,
  weight,
  ink,
  edge,
}: {
  readonly shape: Exclude<ScreenStroke["shape"], { readonly _tag: "text" }>;
  readonly weight: Weight;
  readonly ink: string;
  readonly edge: number;
}) {
  const group = useRef<SVGGElement>(null);
  const comes = useEffectEvent(() => {
    const timing = { duration: SCREEN_STROKE_MS, easing: eases.out };
    for (const line of group.current?.querySelectorAll("[data-line]") ?? []) {
      play(
        line,
        [
          { strokeDasharray: "1 1", strokeDashoffset: 1, fillOpacity: 0 },
          { strokeDasharray: "1 1", strokeDashoffset: 0, fillOpacity: 1 },
        ],
        timing,
      );
    }
    for (const rest of group.current?.querySelectorAll("[data-after]") ?? []) {
      play(rest, [{ opacity: 0 }, { opacity: 1 }], QUICK, { delay: SCREEN_STROKE_MS * 0.6 });
    }
  });
  useLayoutEffect(() => comes(), []);
  const thick = LINE[weight];
  const lines = (filled: boolean) => ({
    "data-line": "",
    pathLength: 1,
    fill: filled ? ink : "none",
    stroke: ink,
    strokeWidth: thick + 2 * edge,
  });
  const drawn = () => {
    switch (shape._tag) {
      case "path":
        return (
          <>
            <path d={pathOf(shape.points, shape.smooth)} {...lines(shape.filled)} />
            {shape.arrow && (
              <path
                data-after=""
                d={headOf(shape.points, thick)}
                fill="none"
                stroke={ink}
                strokeWidth={thick + 2 * edge}
              />
            )}
          </>
        );
      case "oval": {
        const { from, to } = shape.area;
        return (
          <ellipse
            cx={(from.x + to.x) / 2}
            cy={(from.y + to.y) / 2}
            rx={(to.x - from.x) / 2}
            ry={(to.y - from.y) / 2}
            {...lines(shape.filled)}
          />
        );
      }
      case "rect": {
        const { from, to } = shape.area;
        return (
          <rect
            x={from.x}
            y={from.y}
            width={to.x - from.x}
            height={to.y - from.y}
            {...lines(shape.filled)}
          />
        );
      }
    }
  };
  return <g ref={group}>{drawn()}</g>;
}
