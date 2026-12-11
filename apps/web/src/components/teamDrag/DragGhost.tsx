// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot } from "@j3-bots/contracts";
import {
  type Flight,
  flightLanded,
  flightStart,
  flightStep,
  layout,
  motion,
  poseAvatar,
  roomPicture,
  teamMotion,
} from "@j3-bots/design-tokens";
import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";
import { reducedMotion } from "../../lib/motion";
import { type AvatarHandle, BotAvatar } from "../avatar/BotAvatar";
import { LiveBotAvatar } from "../avatar/mood";
import type { RoomAvatarMember } from "../avatar/RoomAvatar";

/** Where the bot was picked up: a roster row, a Pinned tile or a face on the folded rail. */
export type GhostShape = "row" | "tile" | "face";

/**
 * What the lifted bot is over: a bot it would form a room with, whose face
 * it shows behind its own; a room it would join, with the room's first face;
 * or a full room, which turns it down.
 */
export type GhostOver =
  | { readonly _tag: "form"; readonly partner: RoomAvatarMember; readonly text: string }
  | { readonly _tag: "join"; readonly partner: RoomAvatarMember | null; readonly text: string }
  | { readonly _tag: "full"; readonly text: string };

/** A square on the page, in viewport px. */
export interface Square {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

/**
 * Where a face let go into a room flies at this frame: to a place, there for
 * good once it is `final`, the room holding it; or nowhere, the put having
 * failed.
 */
export type Aim =
  | { readonly _tag: "flying"; readonly to: Square; readonly final: boolean }
  | { readonly _tag: "gone" };

/**
 * How the ghost goes once let go: back to its place, card and face together;
 * or into a room, its face flying where `to` says at each frame, as its card
 * fades. Into a room it forms, the face behind its own flies with it, the two
 * as their room's picture (`together`); into a room it joins, the room's face
 * it showed fades and its own flies to its place there.
 */
export type GhostLeaving =
  | { readonly _tag: "back"; readonly to: DOMRect }
  | { readonly _tag: "in"; readonly to: () => Aim; readonly together: boolean };

/** Where the card is drawn and how far it leans, in degrees, which its face follows. */
export interface GhostPose {
  readonly x: number;
  readonly y: number;
  readonly tilt: number;
}

/** The card's size and the face's place on it, in the card's own px, as laid out. */
export interface GhostGeometry {
  readonly width: number;
  readonly height: number;
  readonly faceX: number;
  readonly faceY: number;
}

/** The held face's size, in px, by where it was picked up. */
export const GHOST_FACE: Record<GhostShape, number> = {
  row: layout.rosterAvatar.pointer,
  tile: 52,
  face: 40,
};

/** The two places of a room of the held bot and the one it is over. */
const [PAIR_BACK, PAIR_FRONT] = roomPicture(2).faces;

/** How long a face waits, in ms from its drop, for a room that does not show, before it fades where it is. */
const WAIT = 2500;
/** How fast the face's lean straightens as it flies, a second. */
const UNLEAN = 9;

/** How much larger the lifted card and its face are drawn. */
const liftScale = () => (reducedMotion() ? 1 : teamMotion.lift.scale);

/** The middle of the face, in viewport px, for the card at `pose`, turning and lifting about the card's middle. */
function faceMiddle(geometry: GhostGeometry, pose: GhostPose, size: number) {
  const lift = liftScale();
  const angle = (pose.tilt * Math.PI) / 180;
  const dx = (geometry.faceX + size / 2 - geometry.width / 2) * lift;
  const dy = (geometry.faceY + size / 2 - geometry.height / 2) * lift;
  return {
    x: pose.x + geometry.width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: pose.y + geometry.height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
}

/** The face's transform for the card at `pose`: on the card, as it leans and lifts. */
export function faceTransform(
  geometry: GhostGeometry,
  pose: GhostPose,
  size: number,
  lift = liftScale(),
): string {
  const middle = faceMiddle(geometry, pose, size);
  return `translate3d(${middle.x - size / 2}px, ${middle.y - size / 2}px, 0) rotate(${pose.tilt}deg) scale(${lift})`;
}

/**
 * The bot the operator holds: its row lifted off the roster as a card, a
 * little larger over a wide soft shadow, following the pointer (`DragEngine`
 * moves the card and its face). Its face is frightened while held
 * (`teamMotion`); over a bot or a room it would join, that face shows behind
 * its own, as their room's faces will. Let go on a place, its face is thrown
 * on the flight's spring, along a curve, toward its place in the room's
 * picture wherever that is at each frame, as the card fades; once there for
 * good it hands over to the picture (`onLanded`) and fades into it. Anywhere
 * else, card and face go back together. Under reduced motion it neither
 * lifts, tilts nor flies: it fades.
 */
export function DragGhost({
  bot,
  shape,
  width,
  height,
  left,
  top,
  over,
  leaving,
  heldFace,
  poseNow,
  onPlaced,
  onLanded,
  onGone,
  ref,
  faceRef,
}: {
  readonly bot: Bot;
  readonly shape: GhostShape;
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly over: GhostOver | null;
  readonly leaving: GhostLeaving | null;
  readonly heldFace: RefObject<AvatarHandle | null>;
  /** Where the card is now, as the engine moves it. */
  readonly poseNow: () => GhostPose;
  /** Told where the face sits on the card, once it is laid out, for the engine to move it with the card. */
  readonly onPlaced: (geometry: GhostGeometry) => void;
  /** Its face landed in the room it was let go into, which shows it from now. */
  readonly onLanded: () => void;
  readonly onGone: () => void;
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly faceRef: RefObject<HTMLDivElement | null>;
}) {
  const size = GHOST_FACE[shape];
  const partner = over !== null && over._tag !== "full" ? over.partner : null;
  const gone = useEffectEvent(onGone);
  const arrived = useEffectEvent(onLanded);
  const spot = useRef<HTMLSpanElement>(null);
  const geometry = useRef<GhostGeometry | null>(null);
  const placedNow = useEffectEvent(onPlaced);
  const posed = useEffectEvent(poseNow);

  // Picked up, it is frightened.
  useEffect(() => {
    heldFace.current?.change((sim) => poseAvatar(sim, teamMotion.held));
  }, [heldFace]);

  // It starts where its row is, its face on it, before its first frame.
  useLayoutEffect(() => {
    const card = ref.current;
    const face = faceRef.current;
    const place = spot.current;
    if (card === null || face === null || place === null) return;
    const placed: GhostGeometry = {
      width: card.offsetWidth,
      height: card.offsetHeight,
      faceX: place.offsetLeft,
      faceY: place.offsetTop,
    };
    geometry.current = placed;
    placedNow(placed);
    card.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    face.style.transform = faceTransform(placed, { x: left, y: top, tilt: 0 }, size);
  }, [ref, faceRef, left, top, size]);

  useEffect(() => {
    const card = ref.current;
    const face = faceRef.current;
    const placed = geometry.current;
    if (leaving === null || card === null || face === null || placed === null) return;
    const flights: Array<Animation> = [];
    if (reducedMotion()) {
      // It neither goes back nor flies: it fades, and a room it went into shows its faces as it comes.
      if (leaving._tag === "in") arrived();
      for (const element of [face, card]) {
        flights.push(
          element.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: motion.fast,
            fill: "forwards",
          }),
        );
      }
    } else if (leaving._tag === "back") {
      const home: GhostPose = { x: leaving.to.left, y: leaving.to.top, tilt: 0 };
      const ease = {
        duration: motion.state,
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
        fill: "forwards",
      } as const;
      flights.push(
        face.animate(
          [
            { transform: face.style.transform },
            { transform: faceTransform(placed, home, size, 1) },
          ],
          ease,
        ),
        card.animate(
          [
            { transform: card.style.transform },
            { transform: `translate3d(${home.x}px, ${home.y}px, 0)` },
          ],
          ease,
        ),
      );
    } else {
      // The face is thrown into its place, on the flight's spring along each axis, following
      // that place as the list moves under it and as the room's row comes in.
      const from = posed();
      const lift = liftScale();
      if (!leaving.together) {
        // Alone into its place: the room's face it showed behind its own goes.
        face.querySelector(".drag-partner")?.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: motion.fast,
          fill: "forwards",
        });
        const held = face.querySelector<HTMLElement>(".drag-held");
        if (held !== null) held.style.scale = "1";
      }
      flights.push(
        card.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: motion.state,
          easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
          fill: "forwards",
        }),
      );
      const middle = faceMiddle(placed, from, size);
      let flight: Flight | null = null;
      let frame = 0;
      // Counted from its first frame: the page's work on the drop does not eat its start.
      let began: number | null = null;
      let last = 0;
      /** The face fades where it is, then the flight is over. */
      const fade = (done: () => void) => {
        const out = face.animate(
          [{ opacity: Number(getComputedStyle(face).opacity) }, { opacity: 0 }],
          { duration: motion.fast, fill: "forwards" },
        );
        flights.push(out);
        out.finished.then(done, done);
      };
      const landed = new Promise<void>((resolve) => {
        const step = (now: number) => {
          began ??= now;
          const seconds = Math.min(0.05, (now - (last || now)) / 1000);
          last = now;
          const aim = leaving.to();
          if (aim._tag === "gone" || now - began > WAIT) {
            // Turned down, or no room to go to: it fades where it is.
            fade(resolve);
            return;
          }
          const square = aim.to;
          const place = {
            x: square.x + square.size / 2,
            y: square.y + square.size / 2,
            scale: square.size / size,
          };
          flight = flightStep(
            flight ?? flightStart({ ...middle, scale: lift }, place),
            place,
            seconds,
          );
          const lean = from.tilt * Math.exp(-UNLEAN * ((now - began) / 1000));
          face.style.transform = `translate3d(${flight.x.x - size / 2}px, ${flight.y.x - size / 2}px, 0) rotate(${lean}deg) scale(${flight.scale.x})`;
          if (aim.final && flightLanded(flight, place)) {
            // Landed: the room's picture shows its faces under it, and it fades into them.
            face.style.transform = `translate3d(${place.x - size / 2}px, ${place.y - size / 2}px, 0) scale(${place.scale})`;
            arrived();
            fade(resolve);
            return;
          }
          frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
      });
      void Promise.all([landed, ...flights.map((flight) => flight.finished)]).then(
        () => gone(),
        () => undefined,
      );
      return () => {
        cancelAnimationFrame(frame);
        flights.forEach((flight) => flight.cancel());
      };
    }
    void Promise.all(flights.map((flight) => flight.finished)).then(
      () => gone(),
      () => undefined,
    );
    return () => flights.forEach((flight) => flight.cancel());
  }, [leaving, ref, faceRef, size]);

  return createPortal(
    <>
      <div
        ref={ref}
        aria-hidden
        className="drag-ghost pointer-events-none fixed top-0 left-0"
        style={shape === "row" ? { width } : undefined}
      >
        <div
          data-shape={shape}
          data-over={over?._tag}
          className={cn(
            "drag-lift bg-surface",
            shape === "row"
              ? "flex items-center gap-3 rounded-xl px-3 py-2"
              : "flex flex-col items-center gap-1 rounded-2xl p-1.5",
          )}
          style={{ minHeight: shape === "row" ? height : undefined, scale: liftScale() }}
        >
          {/* The face's place: the face itself is drawn apart, so it can fly on its own. */}
          <span ref={spot} className="block shrink-0" style={{ width: size, height: size }} />
          {shape === "row" ? (
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{bot.profile.name}</span>
              <span
                className={cn(
                  "truncate text-xs",
                  over?._tag === "full" ? "text-blocked" : "text-muted-foreground",
                )}
              >
                {over?.text ?? bot.profile.title}
              </span>
            </span>
          ) : (
            over !== null && (
              <span
                className={cn(
                  "max-w-40 truncate rounded-pill bg-foreground px-2 py-0.5 text-2xs text-background",
                  over._tag === "full" && "bg-blocked",
                )}
              >
                {over.text}
              </span>
            )
          )}
        </div>
      </div>
      <div
        ref={faceRef}
        aria-hidden
        className="drag-ghost drag-face pointer-events-none fixed top-0 left-0"
        style={{ width: size, height: size }}
      >
        <span className="relative block" style={{ width: size, height: size }}>
          {partner !== null && PAIR_BACK !== undefined && (
            <span className="drag-partner absolute top-0 left-0" key={partner.id}>
              <BotAvatar
                avatar={partner.avatar}
                seed={partner.id}
                state="idle"
                size={Math.round(size * PAIR_BACK.size)}
                still
              />
            </span>
          )}
          <span
            className="drag-held absolute inset-0 origin-bottom-right"
            style={{ scale: partner === null || PAIR_FRONT === undefined ? 1 : PAIR_FRONT.size }}
          >
            <LiveBotAvatar bot={bot} size={size} ref={heldFace} />
          </span>
        </span>
      </div>
    </>,
    document.body,
  );
}
