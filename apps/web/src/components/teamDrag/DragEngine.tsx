// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, RoomId, RosterItem, RosterItemKey } from "@j3-bots/contracts";
import {
  type DropOutcome,
  dropOutcome,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import { motion, playAvatar, poseAvatar, roomPicture, teamMotion } from "@j3-bots/design-tokens";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../app/context";
import { reducedMotion } from "../../lib/motion";
import type { AvatarHandle } from "../avatar/BotAvatar";
import {
  type Aim,
  DragGhost,
  faceTransform,
  GHOST_FACE,
  type GhostGeometry,
  type GhostLeaving,
  type GhostOver,
  type GhostPose,
  type GhostShape,
  type Square,
} from "./DragGhost";
import type { FaceRegistry } from "./faces";
import type { Destination, StripOrder } from "./TeamDrag";
import "./teamDrag.css";

/** How far the pointer moves, in px, before a press becomes a drag. */
const SLOP = 5;
/** The share of a row's height, at the top and at the bottom, that is not a drop on it. */
const ROW_EDGE = 0.22;
/** The share of a tile's width, at each side, that moves it between tiles instead. */
const TILE_EDGE = 0.25;
/**
 * How close to a list's top or bottom edge, in px, the list starts to scroll
 * under a drag: close enough that the middle of the row at its edge still
 * takes a drop. It scrolls faster as the pointer nears the edge, and fastest
 * `SCROLL_PAST` px beyond it.
 */
const SCROLL_EDGE = 12;
const SCROLL_PAST = 36;
/** The fastest a list scrolls under a drag, in px a frame. */
const SCROLL_MOST = 14;

/** How fast a list scrolls with the pointer `inside` px from its edge, negative past it. */
const scrollSpeed = (inside: number) =>
  SCROLL_MOST * Math.min(1, Math.max(0, (SCROLL_EDGE - inside) / (SCROLL_EDGE + SCROLL_PAST)));

/** Where a drag picked its bot up from, which decides how it is drawn and where it drops. */
const shapeOf = (element: HTMLElement): GhostShape =>
  element.closest("[data-pinned-strip]") !== null
    ? "tile"
    : element.closest("[data-roster-rail]") !== null
      ? "face"
      : "row";

/** What the drag is over now. */
type Target =
  | {
      readonly _tag: "team";
      readonly element: HTMLElement;
      readonly key: string;
      readonly outcome: DropOutcome;
    }
  | {
      readonly _tag: "between";
      readonly element: HTMLElement;
      readonly side: "before" | "after";
      readonly to: number;
    };

interface Pressed {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly source: HTMLElement;
  readonly key: string;
  readonly bot: Bot;
}

interface Dragging extends Pressed {
  readonly shape: GhostShape;
  readonly offsetX: number;
  readonly offsetY: number;
  x: number;
  y: number;
  target: Target | null;
}

/** The lifted bot as the ghost draws it. */
interface GhostState {
  /** The row, tile or face it was picked up from, dimmed until it is let go and gone. */
  readonly source: HTMLElement;
  readonly bot: Bot;
  readonly shape: GhostShape;
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly over: GhostOver | null;
  /** How it goes once let go: back to its place, or into the room it was put in. */
  readonly leaving: GhostLeaving | null;
}

/**
 * Where a face dropped on `row` lands: on a bot, over that bot's face, as
 * the two faces of their room's picture; on a room, in the place its
 * picture gives a member more (`roomPicture`).
 */
function landing(row: HTMLElement, outcome: DropOutcome["_tag"], members: number): Square {
  // A room's picture, or a bot's own face.
  const face = (
    row.querySelector("[data-room-picture]") ??
    row.querySelector("svg.avatar") ??
    row
  ).getBoundingClientRect();
  const side = Math.min(face.width, face.height);
  if (outcome !== "join") return { x: face.left, y: face.top, size: side };
  const picture = roomPicture(members + 1);
  const slot = picture.more?.slot ?? picture.faces[members] ?? { x: 0, y: 0, size: 1 };
  return { x: face.left + slot.x * side, y: face.top + slot.y * side, size: slot.size * side };
}

/**
 * `square` on `row`, kept within what the list scrolling `row` shows: a row
 * scrolled out of view takes a face only as far as the list's edge nearest
 * it, so the face never flies out over the roster's header or the window.
 */
function inView(row: HTMLElement, square: Square): Square {
  const list = row.closest<HTMLElement>("[data-roster-scroll]");
  if (list === null) return square;
  const { top, bottom } = list.getBoundingClientRect();
  // Past an edge, it stops clear of it by a quarter of the face: room for an antenna and the
  // flight's overshoot.
  const clear = square.size / 4;
  if (square.y < top) return { ...square, y: top + clear };
  if (square.y + square.size > bottom) return { ...square, y: bottom - square.size - clear };
  return square;
}

/** The row shown for the roster's `key`: in the list, the Pinned strip or the folded rail, whichever is on screen. */
function rowOf(key: string): HTMLElement | null {
  const rows = document.querySelectorAll<HTMLElement>(`[data-roster-row="${CSS.escape(key)}"]`);
  return [...rows].find((row) => row.getClientRects().length > 0) ?? null;
}

/** Shows a row left faint while its bot was held, as the bot is let go. */
function restore(source: HTMLElement) {
  if (!source.hasAttribute("data-drag-source")) return;
  source.removeAttribute("data-drag-source");
  source.style.removeProperty("--drag-source");
  if (reducedMotion()) return;
  source.animate([{ opacity: teamMotion.lift.source }, { opacity: 1 }], {
    duration: motion.slow,
    easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  });
}

/**
 * What lets the operator pick a bot up in the roster with a mouse or a pen
 * and drop it on another bot or on a room (`TeamDrag`). A press on a bot's
 * row, tile or rail face inside `data-team-drag` that moves far enough
 * lifts it; a touch scrolls, as a phone's list does. Held, it is frightened;
 * over another bot the two look at each other; the row it would drop on
 * shows a dashed outline, and over a full room it shakes its head. Escape
 * puts it back. Its code loads after the roster shows.
 */
export function DragEngine({
  items,
  faces,
  strip,
  destination,
  onDrop,
  onArrived,
  announce,
}: {
  readonly items: ReadonlyArray<RosterItem>;
  readonly faces: FaceRegistry;
  /** The Pinned strip shown now, whose tiles a held bot's tile can move between. */
  readonly strip: RefObject<StripOrder | null>;
  /** Where the face of the bot let go last flies now, as the roster has it. */
  readonly destination: Destination;
  /** A bot let go on a bot or a room: what `TeamDrag` puts together. */
  readonly onDrop: (held: Bot, outcome: DropOutcome) => void;
  /** The face let go last is in its room, or gone: the room shows it. */
  readonly onArrived: () => void;
  readonly announce: (text: string) => void;
}) {
  const { t } = useI18n();
  const [ghost, setGhost] = useState<GhostState | null>(null);
  const pressed = useRef<Pressed | null>(null);
  const dragging = useRef<Dragging | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const ghostFace = useRef<HTMLDivElement>(null);
  const pose = useRef<GhostPose>({ x: 0, y: 0, tilt: 0 });
  const geometry = useRef<GhostGeometry | null>(null);
  const heldFace = useRef<AvatarHandle>(null);
  // Bumped by each press, which listens on the window until it ends.
  const [pressing, setPressing] = useState(0);
  // Read by a flying face's frames: where it goes, as the roster is now.
  const goingTo = useRef(destination);
  useLayoutEffect(() => {
    goingTo.current = destination;
  });

  const byKey = new Map(items.map((item) => [rosterKeyText(rosterKeyOf(item)), item]));
  const roomOf = (roomId: RoomId) => {
    const item = byKey.get(rosterKeyText({ _tag: "room", roomId }));
    return item?._tag === "room" ? item.room : undefined;
  };
  const nameOf = (key: RosterItemKey) => {
    const item = byKey.get(rosterKeyText(key));
    if (item === undefined) return t("bot.unknown");
    return item._tag === "bot" ? item.bot.profile.name : item.room.name;
  };

  /** Turns the eyes of the bot under the drag, and of the held one, to each other, or back. */
  const lookAt = (key: string | null, partner: boolean) => {
    for (const face of key === null ? [] : faces.of(key)) {
      face.change((sim) => poseAvatar(sim, partner ? teamMotion.facing : null));
    }
    heldFace.current?.change((sim) =>
      poseAvatar(sim, partner ? teamMotion.heldFacing : teamMotion.held),
    );
  };

  /** What the pointer at (`x`, `y`) is over, for the drag `drag`. */
  const targetAt = (drag: Dragging, x: number, y: number): Target | null => {
    const under = document.elementFromPoint(x, y);
    const element =
      under instanceof Element ? under.closest<HTMLElement>("[data-roster-row]") : null;
    if (element === null) return null;
    const key = element.dataset.rosterRow;
    if (key === undefined) return null;
    const rect = element.getBoundingClientRect();
    const shape = shapeOf(element);
    if (shape === "tile") {
      const at = (x - rect.left) / rect.width;
      const index = Number(element.closest<HTMLElement>("[data-pin-index]")?.dataset.pinIndex);
      const from = Number(drag.source.closest<HTMLElement>("[data-pin-index]")?.dataset.pinIndex);
      const edge = at < TILE_EDGE ? "before" : at > 1 - TILE_EDGE ? "after" : null;
      if (edge !== null) {
        // Between tiles: only a tile of the strip moves there.
        if (shapeOf(drag.source) !== "tile" || strip.current === null || Number.isNaN(index)) {
          return null;
        }
        const slot = edge === "before" ? index : index + 1;
        const to = from < slot ? slot - 1 : slot;
        if (to === from) return null;
        const wrapper = element.closest<HTMLElement>("[data-pin-index]") ?? element;
        return { _tag: "between", element: wrapper, side: edge, to };
      }
    } else if (shape === "row") {
      const at = (y - rect.top) / rect.height;
      if (at < ROW_EDGE || at > 1 - ROW_EDGE) return null;
    }
    const item = byKey.get(key);
    if (item === undefined) return null;
    const outcome = dropOutcome(drag.bot.id, rosterKeyOf(item), roomOf);
    return outcome._tag === "none" ? null : { _tag: "team", element, key, outcome };
  };

  /** Marks what the drag is over, and has its faces answer, as it changes. */
  const aimAt = (drag: Dragging, next: Target | null) => {
    const before = drag.target;
    if (before?.element === next?.element && sameAim(before, next)) return;
    if (before !== null) {
      before.element.removeAttribute("data-drop-over");
      before.element.removeAttribute("data-drop-side");
      if (before._tag === "team") lookAt(before.key, false);
    }
    drag.target = next;
    if (next === null) {
      setGhost((now) => (now === null ? now : { ...now, over: null }));
      return;
    }
    if (next._tag === "between") {
      next.element.setAttribute("data-drop-side", next.side);
      setGhost((now) => (now === null ? now : { ...now, over: null }));
      return;
    }
    next.element.setAttribute("data-drop-over", next.outcome._tag);
    const over = overOf(drag.bot, next.outcome);
    setGhost((now) => (now === null ? now : { ...now, over }));
    if (next.outcome._tag === "form") {
      lookAt(next.key, true);
      announce(t("teamDrag.overBot", { target: nameAt(next.key) }));
    } else if (next.outcome._tag === "join") {
      announce(
        t("teamDrag.overRoom", {
          bot: drag.bot.profile.name,
          room: nameOf({ _tag: "room", roomId: next.outcome.roomId }),
        }),
      );
    } else if (next.outcome._tag === "full") {
      heldFace.current?.change((sim) => playAvatar(sim, teamMotion.refuse));
      announce(t("teamDrag.full", { room: nameOf({ _tag: "room", roomId: next.outcome.roomId }) }));
    }
  };

  /** The name of the bot or room a row's key names. */
  const nameAt = (key: string) => {
    const item = byKey.get(key);
    return item === undefined ? t("bot.unknown") : nameOf(rosterKeyOf(item));
  };

  /** What the ghost shows over a row it would drop on: the face it would join, and what a drop does. */
  const overOf = (held: Bot, outcome: DropOutcome): GhostOver | null => {
    switch (outcome._tag) {
      case "form": {
        const [partnerId] = outcome.members;
        const partner = byKey.get(rosterKeyText({ _tag: "bot", botId: partnerId }));
        return partner?._tag === "bot"
          ? {
              _tag: "form",
              partner: { id: partner.bot.id, avatar: partner.bot.profile.avatar },
              text: t("teamDrag.overBot", { target: partner.bot.profile.name }),
            }
          : null;
      }
      case "join": {
        const room = roomOf(outcome.roomId);
        if (room === undefined) return null;
        const [firstId] = room.members;
        const first =
          firstId === undefined
            ? undefined
            : byKey.get(rosterKeyText({ _tag: "bot", botId: firstId }));
        return {
          _tag: "join",
          partner:
            first?._tag === "bot" ? { id: first.bot.id, avatar: first.bot.profile.avatar } : null,
          text: t("teamDrag.overRoom", { bot: held.profile.name, room: room.name }),
        };
      }
      case "full": {
        const room = roomOf(outcome.roomId);
        return {
          _tag: "full",
          text: t("teamDrag.full", { room: room?.name ?? "" }),
        };
      }
      case "none":
        return null;
    }
  };

  // A press on a bot in the roster may become a drag. Its menu button, and any control
  // inside the row, stay theirs.
  const press = useEffectEvent((event: PointerEvent) => {
    if (dragging.current !== null || pressed.current !== null) return;
    if (event.button !== 0 || event.pointerType === "touch") return;
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-team-drag]") === null) return;
    if (event.target.closest("[data-roster-menu], button:not([data-roster-row])")) return;
    const source = event.target.closest<HTMLElement>("[data-roster-row]");
    const key = source?.dataset.rosterRow;
    if (source === null || key === undefined) return;
    const item = byKey.get(key);
    if (item?._tag !== "bot") return;
    pressed.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      source,
      key,
      bot: item.bot,
    };
    setPressing((n) => n + 1);
  });

  useEffect(() => {
    const onDown = (event: PointerEvent) => press(event);
    // A press that may become a drag keeps the browser from dragging the row's link.
    const onNativeDrag = (event: DragEvent) => {
      if (pressed.current !== null || dragging.current !== null) event.preventDefault();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("dragstart", onNativeDrag, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("dragstart", onNativeDrag, { capture: true });
    };
  }, []);

  // A press that moves far enough is a drag.
  const begin = useEffectEvent((held: Pressed, x: number, y: number) => {
    // A face still on its way from the last drop is there at once.
    if (ghost !== null && ghost.leaving !== null) {
      restore(ghost.source);
      if (ghost.leaving._tag === "in") onArrived();
    }
    const rect = held.source.getBoundingClientRect();
    const shape = shapeOf(held.source);
    const drag: Dragging = {
      ...held,
      shape,
      offsetX: held.startX - rect.left,
      offsetY: held.startY - rect.top,
      x,
      y,
      target: null,
    };
    dragging.current = drag;
    pressed.current = null;
    pose.current = { x: rect.left, y: rect.top, tilt: 0 };
    held.source.setAttribute("data-drag-source", "");
    // What stays in its place shows faintly, until the bot is back or in a room.
    held.source.style.setProperty("--drag-source", String(teamMotion.lift.source));
    document.documentElement.setAttribute("data-team-dragging", "");
    document.getSelection()?.removeAllRanges();
    // The press focused the row; lifted, it lets go of that focus, or Escape would ring it.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && held.source.contains(focused)) focused.blur();
    setGhost({
      source: held.source,
      bot: held.bot,
      shape,
      width: rect.width,
      height: rect.height,
      left: rect.left,
      top: rect.top,
      over: null,
      leaving: null,
    });
    announce(t("teamDrag.lifted", { bot: held.bot.profile.name }));
  });

  const move = useEffectEvent((event: PointerEvent) => {
    const held = pressed.current;
    if (held !== null && event.pointerId === held.pointerId) {
      if (Math.hypot(event.clientX - held.startX, event.clientY - held.startY) < SLOP) return;
      begin(held, event.clientX, event.clientY);
    }
    const drag = dragging.current;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    aimAt(drag, targetAt(drag, drag.x, drag.y));
  });

  const end = useEffectEvent((how: "drop" | "cancel") => {
    pressed.current = null;
    const drag = dragging.current;
    if (drag === null) return;
    dragging.current = null;
    const target = drag.target;
    aimAt(drag, null);
    document.documentElement.removeAttribute("data-team-dragging");
    // The click that ends a drag opens nothing.
    const swallow = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    if (how === "drop" && target?._tag === "between") {
      strip.current?.move({ _tag: "bot", botId: drag.bot.id }, target.to);
      setGhost((now) =>
        now === null
          ? now
          : { ...now, leaving: { _tag: "back", to: target.element.getBoundingClientRect() } },
      );
      return;
    }
    if (how === "drop" && target?._tag === "team" && target.outcome._tag !== "full") {
      const { outcome } = target;
      heldFace.current?.change((sim) => playAvatar(poseAvatar(sim, null), teamMotion.relief));
      const members = outcome._tag === "join" ? (roomOf(outcome.roomId)?.members.length ?? 0) : 1;
      // Where it lands: the room's row once the roster shows it, the row it was let go on until
      // then, each read as the list moves under the face and kept within what the list shows;
      // where it last was once neither is there.
      const { element } = target;
      let last = landing(element, outcome._tag, members);
      const to = (): Aim => {
        const going = goingTo.current;
        if (going._tag === "none") return { _tag: "gone" };
        const room = going._tag === "on" ? rowOf(going.key) : null;
        const row = room ?? (element.isConnected ? element : null);
        if (row !== null) last = inView(row, landing(row, outcome._tag, members));
        return {
          _tag: "flying",
          to: last,
          final: going._tag === "on" && going.final && room !== null,
        };
      };
      // The faces it showed over the row stay with it as it flies there.
      const over = overOf(drag.bot, outcome);
      // What stayed in its place comes back as the face sets off.
      restore(drag.source);
      setGhost((now) =>
        now === null
          ? now
          : { ...now, over, leaving: { _tag: "in", to, together: outcome._tag === "form" } },
      );
      onDrop(drag.bot, outcome);
      return;
    }
    heldFace.current?.change((sim) => poseAvatar(sim, null));
    setGhost((now) =>
      now === null
        ? now
        : { ...now, leaving: { _tag: "back", to: drag.source.getBoundingClientRect() } },
    );
    announce(t("teamDrag.putBack", { bot: drag.bot.profile.name }));
  });

  useEffect(() => {
    if (pressing === 0) return;
    const onMove = (event: PointerEvent) => move(event);
    const onUp = () => end("drop");
    const onCancel = () => end("cancel");
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || dragging.current === null) return;
      event.preventDefault();
      event.stopPropagation();
      end("cancel");
    };
    const onSelect = (event: Event) => {
      if (dragging.current !== null) event.preventDefault();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, { capture: true });
    document.addEventListener("selectstart", onSelect);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, { capture: true });
      document.removeEventListener("selectstart", onSelect);
    };
  }, [pressing]);

  // Read by the drag's frames as the list is then.
  const scrollNear = useEffectEvent((drag: Dragging) => {
    const under = document.elementFromPoint(drag.x, drag.y);
    const list =
      (under instanceof Element ? under.closest<HTMLElement>("[data-roster-scroll]") : null) ??
      drag.source.closest<HTMLElement>("[data-roster-scroll]");
    if (list === null) return;
    const rect = list.getBoundingClientRect();
    // Only over the list's own width: a bot carried out to the conversation scrolls nothing.
    if (drag.x < rect.left || drag.x > rect.right) return;
    const top = drag.y - rect.top;
    const bottom = rect.bottom - drag.y;
    const speed = scrollSpeed(bottom) - scrollSpeed(top);
    if (speed === 0) return;
    list.scrollTop += speed;
    // What is under the pointer moved with the list.
    aimAt(drag, targetAt(drag, drag.x, drag.y));
  });

  // While a drag lasts, the lifted bot follows the pointer, a little behind it and tilted
  // the way it is pulled, its face on it, and a list scrolls as the pointer nears its edge.
  const dragOn = ghost !== null && ghost.leaving === null;
  const faceSize = ghost === null ? 0 : GHOST_FACE[ghost.shape];
  useEffect(() => {
    if (!dragOn) return;
    const still = reducedMotion();
    let frame = 0;
    let last = performance.now();
    let x = Number.NaN;
    let y = 0;
    let tilt = 0;
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      const drag = dragging.current;
      const element = ghostRef.current;
      const face = ghostFace.current;
      const placed = geometry.current;
      if (drag === null || element === null || face === null || placed === null) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const toX = drag.x - drag.offsetX;
      const toY = drag.y - drag.offsetY;
      if (Number.isNaN(x) || still) {
        x = toX;
        y = toY;
      } else {
        const k = 1 - Math.exp(-dt * 26);
        x += (toX - x) * k;
        y += (toY - y) * k;
        tilt += (Math.max(-6, Math.min(6, (toX - x) * 0.12)) - tilt) * (1 - Math.exp(-dt * 12));
      }
      pose.current = { x, y, tilt };
      element.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${tilt}deg)`;
      face.style.transform = faceTransform(placed, pose.current, faceSize);
      scrollNear(drag);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [dragOn, faceSize]);

  return (
    ghost !== null && (
      <DragGhost
        ref={ghostRef}
        faceRef={ghostFace}
        poseNow={() => pose.current}
        onPlaced={(placed) => {
          geometry.current = placed;
        }}
        heldFace={heldFace}
        {...ghost}
        onLanded={onArrived}
        onGone={() => {
          // Its row shows again once the bot is back; the room it was put in shows its face.
          restore(ghost.source);
          if (ghost.leaving?._tag === "in") onArrived();
          setGhost(null);
        }}
      />
    )
  );
}

const sameAim = (a: Target | null, b: Target | null): boolean => {
  if (a === null || b === null) return a === b;
  if (a._tag === "between" && b._tag === "between") return a.side === b.side && a.to === b.to;
  if (a._tag === "team" && b._tag === "team") return a.outcome._tag === b.outcome._tag;
  return false;
};
