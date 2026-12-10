// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot } from "@j3-bots/contracts";
import { layout, motion, poseAvatar, roomAvatarShare, teamMotion } from "@j3-bots/design-tokens";
import { type RefObject, useEffect, useEffectEvent, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";
import { reducedMotion } from "../../lib/motion";
import { type AvatarHandle, BotAvatar, type RoomAvatarMember } from "../avatar/BotAvatar";
import { LiveBotAvatar } from "../avatar/mood";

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

const AVATAR: Record<GhostShape, number> = {
  row: layout.rosterAvatar.pointer,
  tile: 52,
  face: 40,
};

/**
 * The bot the operator holds: its row lifted off the roster, with a soft
 * shadow, following the pointer (`DragEngine` moves it). Its face is
 * frightened while held (`teamMotion`); over a bot or a room it would join,
 * that face shows behind its own, as their room's faces will. Let go, it
 * flies back to its place or into the row it was dropped on, then is gone.
 * Under reduced motion it neither tilts nor flies: it fades.
 */
export function DragGhost({
  bot,
  shape,
  width,
  left,
  top,
  over,
  leaving,
  heldFace,
  onGone,
  ref,
}: {
  readonly bot: Bot;
  readonly shape: GhostShape;
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly over: GhostOver | null;
  readonly leaving: { readonly _tag: "back" | "in"; readonly to: DOMRect } | null;
  readonly heldFace: RefObject<AvatarHandle | null>;
  readonly onGone: () => void;
  readonly ref: RefObject<HTMLDivElement | null>;
}) {
  const size = AVATAR[shape];
  const partner = over !== null && over._tag !== "full" ? over.partner : null;
  const gone = useEffectEvent(onGone);

  // Picked up, it is frightened.
  useEffect(() => {
    heldFace.current?.change((sim) => poseAvatar(sim, teamMotion.held));
  }, [heldFace]);

  // It starts where its row is, before its first frame.
  useLayoutEffect(() => {
    const element = ref.current;
    if (element !== null) element.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  }, [ref, left, top]);

  useEffect(() => {
    const element = ref.current;
    if (leaving === null || element === null) return;
    const still = reducedMotion();
    const to =
      leaving._tag === "back"
        ? `translate3d(${leaving.to.left}px, ${leaving.to.top}px, 0) rotate(0deg)`
        : `translate3d(${leaving.to.left + 8}px, ${leaving.to.top + leaving.to.height / 2 - size / 2}px, 0) scale(0.55)`;
    const flight = element.animate(
      still
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { transform: element.style.transform, opacity: 1 },
            { transform: to, opacity: leaving._tag === "in" ? 0 : 1 },
          ],
      {
        duration: still ? motion.fast : leaving._tag === "in" ? motion.state + 60 : motion.state,
        easing:
          leaving._tag === "in"
            ? "cubic-bezier(0.5, 0, 0.75, 0)"
            : "cubic-bezier(0.2, 0.8, 0.2, 1)",
        fill: "forwards",
        // The relief plays as it goes in.
        delay: leaving._tag === "in" && !still ? 120 : 0,
      },
    );
    flight.onfinish = () => gone();
    return () => flight.cancel();
  }, [leaving, ref, size]);

  const face = (
    <span className="relative block shrink-0" style={{ width: size, height: size }}>
      {partner !== null && (
        <span className="drag-partner absolute top-0 left-0" key={partner.id}>
          <BotAvatar
            avatar={partner.avatar}
            seed={partner.id}
            state="idle"
            size={Math.round(size * roomAvatarShare)}
            still
          />
        </span>
      )}
      <span
        className="drag-held absolute inset-0 origin-bottom-right"
        style={{ scale: partner === null ? 1 : roomAvatarShare }}
      >
        <LiveBotAvatar bot={bot} size={size} ref={heldFace} />
      </span>
    </span>
  );

  return createPortal(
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
          "drag-lift",
          shape === "row"
            ? "flex items-center gap-3 rounded-lg bg-surface px-3 py-2"
            : "flex flex-col items-center gap-1 rounded-xl bg-surface p-1.5",
        )}
      >
        {face}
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
    </div>,
    document.body,
  );
}
