// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  type BotId,
  type PinKey,
  type Room,
  type RoomId,
  ROOM_UNDO_SECONDS,
  type RosterItem,
  type RosterItemKey,
} from "@j3-bots/contracts";
import {
  type DropOutcome,
  dropOutcome,
  rosterKeyOf,
  rosterKeyText,
  standInName,
} from "@j3-bots/client-runtime/presentation";
import {
  createContext,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../app/context";
import { reducedMotion } from "../../lib/motion";
import { FaceRegistry, isBotFace } from "./faces";
import { DragGhost, type GhostOver, type GhostShape } from "./DragGhost";
import { TeamUndo, type UndoOffer } from "./TeamUndo";
import type { AvatarHandle } from "../avatar/BotAvatar";

/**
 * What putting bots together asks of the server (decision 0185): a room of
 * two is formed, or a bot joins a room; for a few seconds either is taken back.
 */
export interface TeamIntents {
  /** Forms a room of `members`, called `name` until they name it; the room, or null when it failed. */
  readonly form: (members: readonly [BotId, BotId], name: string) => Promise<Room | null>;
  /** The bot joins the room; the room, or null when it failed. */
  readonly join: (roomId: RoomId, botId: BotId) => Promise<Room | null>;
  /** Deletes a room just formed; whether it was. */
  readonly undoForm: (roomId: RoomId) => Promise<boolean>;
  /** Takes a join back while the bot has not been woken. */
  readonly undoJoin: (roomId: RoomId, botId: BotId) => Promise<"undone" | "too-late" | "failed">;
}

/** The Pinned strip's own order, which a bot's tile dropped between two others changes. */
export interface StripOrder {
  readonly move: (key: PinKey, to: number) => void;
}

/** What the roster's rows, tiles and faces share with the drag. */
interface TeamDragValue {
  readonly faces: FaceRegistry;
  /** Null where bots cannot be put together: a server that does not, or no roster shown. */
  readonly teams: Teams | null;
}

interface Teams {
  /** The roster's bots and rooms, which a bot can be put with. */
  readonly items: ReadonlyArray<RosterItem>;
  /** On a roster, rail or strip: a press on a bot's row may become a drag. */
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  /** A press that may become a drag keeps the browser from dragging the row's link. */
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  /** What putting `held` on `target` does. */
  readonly outcome: (held: BotId, target: RosterItemKey) => DropOutcome;
  /** Puts `held` on `target`, as a drop does: from the menu's Form a room with. */
  readonly put: (held: BotId, target: RosterItemKey) => void;
  /** The strip shown now, whose tiles a held bot's tile can move between. */
  readonly setStrip: (strip: StripOrder | null) => void;
}

const fallback: TeamDragValue = { faces: new FaceRegistry(), teams: null };
const TeamDragContext = createContext<TeamDragValue>(fallback);

export const useTeamDrag = (): TeamDragValue => use(TeamDragContext);

/** How far the pointer moves, in px, before a press becomes a drag. */
const SLOP = 5;
/** The share of a row's height, at the top and at the bottom, that is not a drop on it. */
const ROW_EDGE = 0.22;
/** The share of a tile's width, at each side, that moves it between tiles instead. */
const TILE_EDGE = 0.25;
/** How close to a list's top or bottom edge, in px, the list scrolls under a drag. */
const SCROLL_EDGE = 44;
/** The fastest a list scrolls under a drag, in px a frame. */
const SCROLL_MOST = 14;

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

/**
 * Lets the operator pick a bot up in the roster and drop it on another bot,
 * which forms a room of the two, or on a room, which it joins (decision
 * 0185). The bot is lifted from its row, tile or rail face with a mouse or a
 * pen; a touch scrolls, as a phone's list does. Held, it is frightened; over
 * another bot the two look at each other; the row it would drop on shows a
 * dashed outline, and a full room shakes its head. Escape puts it back. A
 * drop leaves Undo for a few seconds, before the bots are woken. Every step
 * is announced.
 */
export function TeamDrag({
  items,
  intents,
  children,
}: {
  readonly items: ReadonlyArray<RosterItem>;
  /** Null from a server that does not form rooms with a gesture. */
  readonly intents: TeamIntents | null;
  readonly children: ReactNode;
}) {
  const { t, locale } = useI18n();
  const [faces] = useState(() => new FaceRegistry());
  const [ghost, setGhost] = useState<GhostState | null>(null);
  const [offer, setOffer] = useState<UndoOffer | null>(null);
  const [said, setSaid] = useState("");
  const pressed = useRef<Pressed | null>(null);
  const dragging = useRef<Dragging | null>(null);
  const strip = useRef<StripOrder | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const heldFace = useRef<AvatarHandle>(null);
  // Bumped by each press, which listens on the window until it ends.
  const [pressing, setPressing] = useState(0);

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
  const announce = (text: string) => setSaid(text);

  /** Turns the eyes of the bot under the drag, and of the held one, to each other, or back. */
  const lookAt = (key: string | null, partner: boolean) => {
    for (const face of key === null ? [] : faces.of(key)) {
      if (isBotFace(face)) face.face(partner ? [0.15, -0.75] : null);
    }
    heldFace.current?.face(partner ? [-0.55, -0.45] : null);
  };

  const put = (held: Bot, outcome: DropOutcome) => {
    if (intents === null) return;
    switch (outcome._tag) {
      case "form": {
        const names = outcome.members.map((id) => nameOf({ _tag: "bot", botId: id }));
        const name = standInName(names, locale);
        void intents.form(outcome.members, name).then((room) => {
          if (room === null) {
            setOffer({ _tag: "failed", text: t("teamDrag.formFailed") });
            announce(t("teamDrag.formFailed"));
            return;
          }
          const text = t("teamDrag.formed", { names: name });
          setOffer({ _tag: "formed", text, roomId: room.id, id: Date.now() });
          announce(text);
        });
        return;
      }
      case "join": {
        const room = nameOf({ _tag: "room", roomId: outcome.roomId });
        const bot = held.profile.name;
        void intents.join(outcome.roomId, held.id).then((joined) => {
          if (joined === null) {
            const text = t("teamDrag.joinFailed", { bot, room });
            setOffer({ _tag: "failed", text });
            announce(text);
            return;
          }
          const text = t("teamDrag.joined", { bot, room });
          setOffer({
            _tag: "joined",
            text,
            roomId: outcome.roomId,
            botId: held.id,
            id: Date.now(),
          });
          announce(text);
        });
        return;
      }
      case "full":
        announce(t("teamDrag.full", { room: nameOf({ _tag: "room", roomId: outcome.roomId }) }));
        return;
      case "none":
        return;
    }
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
      for (const face of faces.of(next.key)) face.poke("refuse");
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

  const value: TeamDragValue = {
    faces,
    teams:
      intents === null
        ? null
        : {
            items,
            onPointerDown: (event) => {
              if (dragging.current !== null || pressed.current !== null) return;
              if (event.button !== 0 || event.pointerType === "touch") return;
              if (!(event.target instanceof Element)) return;
              // Its menu button, and any control inside the row, stay theirs.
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
            },
            onDragStart: (event) => {
              if (pressed.current !== null || dragging.current !== null) event.preventDefault();
            },
            outcome: (held, target) => dropOutcome(held, target, roomOf),
            put: (held, target) => {
              const item = byKey.get(rosterKeyText({ _tag: "bot", botId: held }));
              if (item?._tag !== "bot") return;
              put(item.bot, dropOutcome(held, target, roomOf));
            },
            setStrip: (next) => {
              strip.current = next;
            },
          },
  };

  // A press that moves far enough is a drag.
  const begin = useEffectEvent((press: Pressed, x: number, y: number) => {
    const rect = press.source.getBoundingClientRect();
    const shape = shapeOf(press.source);
    const drag: Dragging = {
      ...press,
      shape,
      offsetX: press.startX - rect.left,
      offsetY: press.startY - rect.top,
      x,
      y,
      target: null,
    };
    dragging.current = drag;
    pressed.current = null;
    press.source.setAttribute("data-drag-source", "");
    document.documentElement.setAttribute("data-team-dragging", "");
    document.getSelection()?.removeAllRanges();
    setGhost({
      source: press.source,
      bot: press.bot,
      shape,
      width: rect.width,
      height: rect.height,
      left: rect.left,
      top: rect.top,
      over: null,
      leaving: null,
    });
    announce(t("teamDrag.lifted", { bot: press.bot.profile.name }));
  });

  const move = useEffectEvent((event: PointerEvent) => {
    const press = pressed.current;
    if (press !== null && event.pointerId === press.pointerId) {
      if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) < SLOP) return;
      begin(press, event.clientX, event.clientY);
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
      heldFace.current?.poke("relief");
      setGhost((now) =>
        now === null
          ? now
          : { ...now, leaving: { _tag: "in", to: target.element.getBoundingClientRect() } },
      );
      put(drag.bot, target.outcome);
      return;
    }
    heldFace.current?.hold(false);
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

  // While a drag lasts, the lifted bot follows the pointer, a little behind it and tilted
  // the way it is pulled, and a list scrolls as the pointer nears its edge.
  const dragOn = ghost !== null && ghost.leaving === null;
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
      if (drag === null || element === null) return;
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
      element.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${tilt}deg)`;
      scrollNear(drag);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [dragOn]);

  const scrollNear = (drag: Dragging) => {
    const under = document.elementFromPoint(drag.x, drag.y);
    const list =
      (under instanceof Element ? under.closest<HTMLElement>("[data-roster-scroll]") : null) ??
      drag.source.closest<HTMLElement>("[data-roster-scroll]");
    if (list === null) return;
    const rect = list.getBoundingClientRect();
    const top = drag.y - rect.top;
    const bottom = rect.bottom - drag.y;
    const speed =
      top < SCROLL_EDGE
        ? -SCROLL_MOST * (1 - Math.max(0, top) / SCROLL_EDGE)
        : bottom < SCROLL_EDGE
          ? SCROLL_MOST * (1 - Math.max(0, bottom) / SCROLL_EDGE)
          : 0;
    if (speed === 0) return;
    list.scrollTop += speed;
    // What is under the pointer moved with the list.
    aimAt(drag, targetAt(drag, drag.x, drag.y));
  };

  const undo = (offered: UndoOffer) => {
    if (intents === null) return;
    setOffer(null);
    if (offered._tag === "formed") {
      void intents.undoForm(offered.roomId).then((undone) => {
        const text = undone ? t("teamDrag.undone") : t("teamDrag.undoFailed");
        if (!undone) setOffer({ _tag: "failed", text });
        announce(text);
      });
    } else if (offered._tag === "joined") {
      void intents.undoJoin(offered.roomId, offered.botId).then((result) => {
        const text = result === "undone" ? t("teamDrag.undone") : t("teamDrag.undoFailed");
        if (result !== "undone") setOffer({ _tag: "failed", text });
        announce(text);
      });
    }
  };

  return (
    <TeamDragContext value={value}>
      {children}
      {ghost !== null && (
        <DragGhost
          ref={ghostRef}
          heldFace={heldFace}
          {...ghost}
          onGone={() => {
            // Its row shows again once the bot is back, or in the row it was dropped on.
            ghost.source.removeAttribute("data-drag-source");
            setGhost(null);
          }}
        />
      )}
      <TeamUndo
        offer={offer}
        undoFor={(ROOM_UNDO_SECONDS - 1) * 1000}
        onUndo={undo}
        onDone={() => setOffer(null)}
      />
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {said}
      </p>
    </TeamDragContext>
  );
}

/** The lifted bot as the ghost draws it. */
export interface GhostState {
  /** The row, tile or face it was picked up from, dimmed until it is let go and gone. */
  readonly source: HTMLElement;
  readonly bot: Bot;
  readonly shape: GhostShape;
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly over: GhostOver | null;
  /** How it goes once let go: back to its place, or into the row it was dropped on. */
  readonly leaving: { readonly _tag: "back" | "in"; readonly to: DOMRect } | null;
}

const sameAim = (a: Target | null, b: Target | null): boolean => {
  if (a === null || b === null) return a === b;
  if (a._tag === "between" && b._tag === "between") return a.side === b.side && a.to === b.to;
  if (a._tag === "team" && b._tag === "team") return a.outcome._tag === b.outcome._tag;
  return false;
};
