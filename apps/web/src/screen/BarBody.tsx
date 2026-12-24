// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  SCREEN_BAR,
  type ScreenBarPart,
  type ScreenBarStand,
  type ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import type { BotSkin } from "@j3-bots/design-tokens";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { animate, reducedMotion, type Running } from "../components/avatar/ticker";
import { cn } from "../lib/cn";
import { type Sprung, sprung } from "../lib/sprung";
import type { Level } from "../record/level";
import { EYE, type Gaze, makeEye, type Mood } from "./barEye";
import { type Pointed, useDrag, useOut } from "./barPointer";
import { barOutline, louder } from "./barShape";
import { type EyeHandle, LensEye } from "./LensEye";
import { voiceHeights } from "./VoiceBars";

/** Where the middle of the eye is, alone and with words after it, in px. */
export const EYE_AT = { alone: 37, first: 24 } as const;
/** How far the eye is at least from the end of what hangs under it: its beak points there. */
const BEAK_CLEAR = 28;
/** Two shadows: a line that parts it from a page of its own color, and a soft one that lifts it. */
const SHADOW = "drop-shadow(0 0 0.7px rgb(0 0 0 / 0.45)) drop-shadow(0 4px 7px rgb(0 0 0 / 0.26))";

/** How long the window has to make room before the shape grows into it, in ms. */
const MAKES_ROOM = 34;

const colorsOf = ({ fill, ink, soft }: BotSkin): CSSProperties & Record<`--${string}`, string> => ({
  color: ink,
  "--bar-fill": fill,
  "--bar-ink": ink,
  "--bar-soft": soft,
});

/** What the bar takes: itself, and what hangs under it. */
export interface BarSize {
  readonly bar: ScreenBarPart;
  readonly under: ScreenBarPart | null;
}

/** The bar as it is to be drawn: where its middle is from where it hangs, its size, and its eye. */
interface Shape {
  readonly aside: number;
  readonly width: number;
  readonly height: number;
  readonly eye: number;
}

const sameShape = (one: Shape, other: Shape) =>
  one.aside === other.aside &&
  one.width === other.width &&
  one.height === other.height &&
  one.eye === other.eye;

type Travels = Record<
  | keyof Shape
  /** Where it hangs. */
  | "x"
  | "y"
  /** How far it still has to come out of the edge, below 0. */
  | "drop"
  /** From 1, hanging from the edge, to -1, free of it. */
  | "hangs"
  | "thinks",
  number
>;

const NOWHERE: Travels = {
  x: 0,
  y: 0,
  aside: 0,
  width: 0,
  height: 0,
  eye: EYE_AT.alone,
  drop: 0,
  hangs: 1,
  thinks: 0,
};

/**
 * The bar as the bot itself: its color, its one eye, and a shape that hangs
 * from the screen's edge and fits what is in it. The shape and the eye are
 * drawn a frame at a time outside React, on the page's one loop; what is in
 * it is laid out at once at the size it needs, and the shape, on a spring,
 * uncovers it.
 */
export function BarBody({
  skin,
  stand,
  mood,
  level,
  alone,
  reaches,
  pointed,
  leaves,
  label,
  under,
  onSize,
  onDrag,
  children,
}: {
  readonly skin: BotSkin;
  readonly stand: ScreenBarStand;
  readonly mood: Mood;
  /** How loud the person is; null while nothing hears them. */
  readonly level: Level | null;
  /** There is nothing after the eye but the buttons, when they are out. */
  readonly alone: boolean;
  /** How far those of its buttons that come out push the others: these keep their place, and the bar grows away from them. */
  readonly reaches: number;
  /** What the app last saw of the pointer, anew each time: whether it is over the bar. */
  readonly pointed: Pointed | null;
  /** The bar goes back up into the edge. */
  readonly leaves: boolean;
  readonly label: string;
  /** What hangs under it, as wide as the bar may be. */
  readonly under: ReactNode;
  /** The size it takes, with what hangs under it: told before it grows, and before it shrinks. */
  readonly onSize: (size: BarSize) => void;
  readonly onDrag: (held: ScreenSpot | null) => void;
  /** What is in it, `out` being whether its buttons are. */
  readonly children: (out: boolean) => ReactNode;
}) {
  const { systemDrags } = stand;
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const clip = useRef<HTMLElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  const hung = useRef<HTMLDivElement>(null);
  const outline = useRef<SVGPathElement>(null);
  const eye = useRef<EyeHandle>(null);
  const motion = useRef<Sprung<keyof Travels>>(null);
  /** What it is on its way to, with its buttons out or not. */
  const aims = useRef<(Shape & { readonly out: boolean }) | null>(null);
  const running = useRef<Running>(null);
  const gaze = useRef<Gaze | null>(null);
  /** The size of what is in it, and what hangs under it. */
  const size = useRef({ width: 0, height: 0, under: 0 });
  /** The room there is for all of it: the window's. */
  const room = useRef({ width: 0, height: 0 });
  /** Until what is in it has a size, there is no bar: the first yes may still be on its way (`consent.ts`). */
  const [sized, setSized] = useState(false);
  const [face] = useState(() => makeEye(mood));
  const { out, on: hover } = useOut(systemDrags, pointed);
  const drag = useDrag(onDrag);

  /** Where the voice has the lower edge. */
  const edge = useRef({ loud: 0, at: 0 });
  const drawn = useRef("");
  const draw = useEffectEvent((now: Travels) => {
    const { aside, width, height, eye: eyeAt, drop, hangs, thinks } = now;
    const tall = Math.max(0, height + drop);
    const { style } = root.current ?? {};
    if (style === undefined || body.current === null || height === 0) return;
    // Whole in the window, wherever it hangs from.
    const { side, foot } = SCREEN_BAR;
    const within = (middle: number, wide: number) => {
      const most = Math.max(0, (room.current.width - wide) / 2 - side);
      return Math.min(most, Math.max(-most, middle)) - wide / 2;
    };
    // Where the system places the window, one that takes another width keeps its left side.
    const left = systemDrags ? side - room.current.width / 2 : within(now.x + aside, width);
    // What hangs under it has the eye over it, clear of its corner.
    const under = Math.min(within(now.x, SCREEN_BAR.widest), left + eyeAt - BEAK_CLEAR);
    const lowest = room.current.height - height - size.current.under - foot;
    const y = Math.max(0, Math.min(now.y, lowest));
    body.current.style.transform = `translate(${left.toFixed(2)}px, ${y.toFixed(2)}px)`;
    // Free of the edge, it has nothing to come out of.
    const shows = Math.min(1, tall / height).toFixed(3);
    body.current.style.opacity = hangs > 0 ? "" : shows;
    style.setProperty("--bar-under", `${under.toFixed(2)}px`);
    style.setProperty("--bar-foot", `${(y + tall).toFixed(2)}px`);
    style.setProperty("--bar-eye", `${(left + eyeAt - under).toFixed(2)}px`);
    style.setProperty("--bar-shows", shows);
    if (inside.current !== null) {
      const { style: within } = inside.current;
      within.transform = `translateY(${drop.toFixed(2)}px)`;
      within.setProperty("--bar-eye-at", `${eyeAt.toFixed(2)}px`);
      // How far its end is from where it will be, and from its eye, for the buttons (`BarButtons.tsx`).
      within.setProperty("--bar-end", (width - size.current.width).toFixed(2));
      within.setProperty("--bar-clear", (width - eyeAt - EYE / 2).toFixed(2));
    }
    const next = barOutline(width, tall, hangs, {
      ...edge.current,
      thinks,
      still: reducedMotion(),
    });
    if (next === drawn.current) return;
    drawn.current = next;
    outline.current?.setAttribute("d", next);
    // What is in it shows as far as the shape goes, round corners and all.
    if (clip.current !== null) clip.current.style.clipPath = `path("${next}")`;
  });
  const redraw = useEffectEvent(() => {
    if (motion.current !== null) draw(motion.current.now());
  });

  useLayoutEffect(() => {
    const travels = sprung<keyof Travels>(NOWHERE, "soft", (now) => draw(now));
    motion.current = travels;
    return () => {
      travels.stop();
      motion.current = null;
      aims.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const reading = level?.open() ?? null;
    /** How loud the person is `seconds` on: only that and its thinking move the edge of a bar at rest. */
    const hear = (seconds: number) => {
      const { loud: was, at } = edge.current;
      const loud = louder(was, reading?.read() ?? 0, seconds);
      edge.current = { loud, at: at + seconds };
      if (was > 0 || loud > 0 || (motion.current?.now().thinks ?? 0) > 0) redraw();
      if (reading !== null) {
        for (const [name, height] of voiceHeights(loud, at, reducedMotion())) {
          inside.current?.style.setProperty(name, height);
        }
      }
      return loud;
    };
    const loop = animate({
      size: Number.POSITIVE_INFINITY,
      measure: null,
      moving: () => true,
      step: (seconds) => {
        eye.current?.draw(face.step(seconds, hear(seconds), gaze.current));
      },
      rest: (seconds) => {
        eye.current?.draw(face.still(hear(seconds)));
      },
      still: () => {
        eye.current?.draw(face.still(0));
        redraw();
      },
    });
    running.current = loop;
    return () => {
      loop.stop();
      reading?.close();
    };
  }, [level, face]);

  useLayoutEffect(() => {
    face.feel(mood);
    running.current?.restate();
  }, [face, mood]);

  useLayoutEffect(() => {
    if (pointed?.over === false) gaze.current = null;
  }, [pointed]);

  /** The size last told. */
  const told = useRef("");
  /** The pointer came to rest on the button at its end: `:hover` forgets it as things move under it. */
  const atEnd = useRef(false);
  /** What it is laid out by, besides the size of what is in it. */
  const laid = useRef({ out, alone, reaches, leaves, systemDrags });
  const asideOf = (width: number): number => {
    const { out, reaches, systemDrags } = laid.current;
    const was = aims.current;
    if (was !== null && was.width === width && was.out === out) return was.aside;
    // The button under the pointer stays there, whatever the bar says meanwhile.
    if (!out) atEnd.current = false;
    if (!out || systemDrags) return 0;
    if (was !== null && atEnd.current) return was.aside + (was.width - width) / 2;
    return -reaches / 2;
  };
  const fit = useEffectEvent(() => {
    const element = inside.current;
    const travels = motion.current;
    if (element === null || travels === null) return;
    const { out, alone, leaves } = laid.current;
    const { offsetWidth: width, offsetHeight: height } = element;
    if (width === 0 || height === 0) return;
    const below = hung.current?.offsetHeight ?? 0;
    size.current = { width, height, under: below };
    const was = aims.current;
    const eye = alone && !out ? EYE_AT.alone : EYE_AT.first;
    const shape: Shape = { aside: asideOf(width), width, height, eye };
    aims.current = { ...shape, out };
    const up = -height - 1;
    if (was === null) {
      travels.jump({ ...shape, hangs: stand.hangs ? 1 : -1, drop: up });
      travels.to({ drop: 0 }, { delay: MAKES_ROOM });
      setSized(true);
    } else if (!sameShape(shape, was)) {
      // Past its end, a smaller one would cut what it has just come to fit.
      const spring = width < was.width || height < was.height ? "slide" : "soft";
      travels.to(shape, { spring, delay: MAKES_ROOM });
    }
    if (leaves) {
      travels.to({ drop: up });
      return;
    }
    redraw();
    const left = shape.aside - width / 2 + eye - BEAK_CLEAR;
    const now: BarSize = {
      bar: { aside: Math.round(shape.aside), width, height },
      under:
        below === 0
          ? null
          : {
              aside: Math.round(Math.min(0, left + SCREEN_BAR.widest / 2)),
              width: SCREEN_BAR.widest,
              height: below,
            },
    };
    const next = JSON.stringify(now);
    if (next === told.current) return;
    told.current = next;
    onSize(now);
  });
  useLayoutEffect(() => {
    // The window moved by as much: on the screen it stays where it is.
    motion.current?.jump({ x: stand.at.x, y: stand.at.y });
  }, [stand.at.x, stand.at.y]);
  useLayoutEffect(() => {
    motion.current?.to({ hangs: stand.hangs ? 1 : -1, thinks: mood === "thinking" ? 1 : 0 });
  }, [stand.hangs, mood]);
  useLayoutEffect(() => {
    laid.current = { out, alone, reaches, leaves, systemDrags };
    fit();
  }, [out, alone, reaches, leaves, systemDrags]);
  useEffect(() => {
    const window = root.current?.parentElement ?? null;
    const observer = new ResizeObserver(() => {
      if (window !== null) {
        room.current = { width: window.clientWidth, height: window.clientHeight };
      }
      fit();
    });
    for (const each of [window, inside.current, hung.current]) {
      if (each !== null) observer.observe(each);
    }
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={root}
      className="absolute top-0 left-1/2 text-sm leading-5 font-medium select-none"
      style={{ ...colorsOf(skin), opacity: sized ? 1 : 0 }}
    >
      <div
        ref={body}
        {...hover}
        {...(!systemDrags && drag)}
        onPointerMove={(event) => {
          gaze.current = eye.current?.towards(event.clientX, event.clientY) ?? null;
          const { target } = event;
          atEnd.current = target instanceof Element && target.closest("[data-last]") !== null;
          hover.onPointerMove();
          if (!systemDrags) drag.onPointerMove(event);
        }}
        onPointerLeave={() => {
          gaze.current = null;
          hover.onPointerLeave();
        }}
      >
        <svg
          aria-hidden
          width={1}
          height={1}
          className="absolute block overflow-visible"
          style={{ filter: SHADOW }}
        >
          <path ref={outline} data-own fill={skin.fill} />
        </svg>
        <section
          ref={clip}
          aria-label={label}
          className={cn("absolute", systemDrags && "[-webkit-app-region:drag]")}
        >
          <div ref={inside} className="relative w-max">
            <span
              className="absolute top-[7px] left-0"
              style={{ transform: "translateX(calc(var(--bar-eye-at) - 50%))" }}
            >
              <LensEye skin={skin} ref={eye} />
            </span>
            {children(out)}
          </div>
        </section>
      </div>
      <div
        ref={hung}
        data-own
        className="absolute"
        style={{
          width: SCREEN_BAR.widest,
          transform: `translate(var(--bar-under), var(--bar-foot))`,
          opacity: "var(--bar-shows)",
        }}
      >
        {under}
      </div>
    </div>
  );
}
