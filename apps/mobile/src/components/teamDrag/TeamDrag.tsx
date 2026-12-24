// SPDX-License-Identifier: AGPL-3.0-or-later
import { refusedWith } from "@j3-bots/client-runtime";
import {
  type Delivery,
  deliveredFaces,
  deliveryPlace,
  type DropOutcome,
  dropOutcome,
  rosterKeyOf,
  rosterKeyText,
} from "@j3-bots/client-runtime/presentation";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import {
  putTogether,
  takeBack,
  type TeamAnswer,
  type TeamIntents,
  type UndoOffer,
} from "@j3-bots/client-runtime/teamDrag";
import {
  type Bot,
  type BotId,
  ROOM_UNDO_SECONDS,
  type RoomId,
  type RosterItem,
  type RosterItemKey,
} from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AccessibilityInfo, type GestureResponderEvent, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useLeaveScreenOf } from "../../details/actions.ts";
import { useI18n } from "../../i18n.ts";
import { useReducedMotion } from "../../motion.ts";
import { feelLanding, feelLift, feelRefusal } from "../../platform/haptics.ts";
import { useBots } from "../../presentation.tsx";
import type { AvatarHandle } from "../avatar/BotAvatar.tsx";
import {
  DragGhost,
  type GhostAim,
  type GhostLeaving,
  type GhostOver,
  type GhostPlace,
  landing,
} from "./DragGhost.tsx";
import { motion, teamMotion } from "@j3-bots/design-tokens";
import { type DropShape, type DropTarget, type Mark, Marks, measured, type Rect } from "./marks.ts";
import { posed, refusing, relieved } from "./moves.ts";
import { TeamUndo } from "./TeamUndo.tsx";

/** How far, in px, a finger that held a bot down moves before the menu gives way and the bot lifts. */
const SLOP = 10;
/** The share of a row's height at its top and bottom that is not a place to let go. */
const ROW_EDGE = 0.15;
/** How close, in px, to the list's top or bottom edge the finger scrolls it. */
const SCROLL_EDGE = 56;
/** The most the list scrolls in a frame, in px, with the finger at its very edge. */
const SCROLL_MOST = 12;
/** How many frames the list scrolls under a held bot before its places are measured again. */
const REMEASURE = 10;
/** How long Undo is offered, in ms: a second less than the server waits to wake the bots. */
const UNDO_FOR = (ROOM_UNDO_SECONDS - 1) * 1000;
/** How often, in ms, the place a face flies to is measured again while it flies. */
const AIM_EVERY = 80;

/**
 * The row of a room a bot let go on a row is flying into, and the faces its
 * picture keeps hidden until they land there: the room arrived through the
 * flight, so it has no entrance of its own.
 */
export interface Arriving {
  readonly key: string;
  readonly faces: ReadonlySet<string>;
}

/** The roster list's scroll, which a bot held at its edge moves. */
export interface DragScroll {
  /** How far it is scrolled now, in px. */
  readonly at: () => number;
  readonly by: (dy: number) => void;
}

/** A long press on a bot's row or tile: the menu opens, and a move from here lifts the bot. */
interface Armed {
  readonly key: string;
  readonly bot: Bot;
  readonly x: number;
  readonly y: number;
}

/** A place as it was measured, with how far the list was scrolled then. */
interface Placed {
  readonly target: DropTarget;
  readonly rect: Rect;
  readonly at: number;
}

interface Aim {
  readonly target: DropTarget;
  readonly outcome: DropOutcome;
}

interface Dragging {
  readonly bot: Bot;
  readonly source: Placed;
  /** Where the roster's list is on screen, which the ghost is drawn in. */
  readonly frame: Rect;
  /** Where in the source the finger took it. */
  readonly grab: { readonly x: number; readonly y: number };
  placed: ReadonlyArray<Placed>;
  /** Frames the list has scrolled since the places were last measured. */
  scrolled: number;
  x: number;
  y: number;
  aim: Aim | null;
}

interface GhostState {
  readonly bot: Bot;
  /** The place it was picked up from, faded until the ghost is gone. */
  readonly source: string;
  readonly shape: DropShape;
  readonly width: number;
  readonly over: GhostOver | null;
  readonly leaving: GhostLeaving | null;
}

interface Teams {
  /** What putting `held` on `target` does. */
  readonly outcome: (held: BotId, target: RosterItemKey) => DropOutcome;
  /** Puts `held` on `target`, as a drop does: from the menu's Form a room with. */
  readonly put: (held: BotId, target: RosterItemKey) => void;
  /** Asks the server for what a drop of `held` with `outcome` does, and says what came of it. */
  readonly land: (held: Bot, outcome: DropOutcome, delivered?: Delivery | null) => void;
  readonly register: (target: DropTarget) => () => void;
  readonly arm: (armed: Armed) => void;
  readonly marks: Marks;
  readonly arriving: Arriving | null;
}

const TeamDragContext = createContext<Teams | null>(null);

/** Null where bots cannot be put together: a server that does not, or no roster shown. */
export const useTeams = (): Teams | null => use(TeamDragContext);

const marksOff = new Marks();

/** The faces the picture of the roster's `key` keeps hidden while they fly into it, if any. */
export const useArrivingFaces = (key: string): ReadonlySet<string> | undefined => {
  const arriving = use(TeamDragContext)?.arriving;
  return arriving?.key === key ? arriving.faces : undefined;
};

/** How the place `key` is marked while a bot is held. */
function useMark(teams: Teams | null, key: string): Mark | null {
  const marks = teams?.marks ?? marksOff;
  return useSyncExternalStore(marks.subscribe, () => marks.of(key));
}

const announce = (text: string) => AccessibilityInfo.announceForAccessibility(text);

/** What the server is asked as bots are put together, from a server that forms rooms so. */
function useTeamIntents(): TeamIntents | null {
  const client = useJ3Client();
  const formsRooms = useReadable(client.formsRooms);
  const leaveScreenOf = useLeaveScreenOf();
  return useMemo(
    () =>
      formsRooms
        ? {
            form: (members, name) =>
              client
                .formRoom(name, members)
                .then((result) => (result._tag === "done" ? result.value : null)),
            join: (roomId, botId) =>
              client
                .joinRoom(roomId, botId)
                .then((result) => (result._tag === "done" ? result.value : null)),
            undoForm: (roomId) => {
              leaveScreenOf({ _tag: "room", roomId });
              return client.deleteRoom(roomId).then((result) => result._tag === "done");
            },
            undoJoin: (roomId, botId) =>
              client.undoJoin(roomId, botId).then((result) => {
                if (result._tag === "done") return "undone";
                return refusedWith(result, "undo-passed") ? "too-late" : "failed";
              }),
          }
        : null,
    [client, formsRooms, leaveScreenOf],
  );
}

/** The roster's bots and rooms by key, and their names. */
function rosterBook(items: ReadonlyArray<RosterItem>, { t }: I18n) {
  const byKey = new Map(items.map((item) => [rosterKeyText(rosterKeyOf(item)), item]));
  return {
    roomOf: (roomId: RoomId) => {
      const item = byKey.get(rosterKeyText({ _tag: "room", roomId }));
      return item?._tag === "room" ? item.room : undefined;
    },
    nameOf: (key: RosterItemKey) => {
      const item = byKey.get(rosterKeyText(key));
      if (item === undefined) return t("bot.unknown");
      return item._tag === "bot" ? item.bot.profile.name : item.room.name;
    },
  };
}

/**
 * A bot or room in the roster list that a held bot can be put on, and, for
 * a bot, picked up from: `children` is given what its long press calls. It
 * fades while its bot is held, and is outlined while a bot held over it
 * would be put there, in `blocked` where its room is full.
 */
export function DropPlace({
  dropKey,
  item,
  shape,
  bot,
  avatar = null,
  children,
}: {
  readonly dropKey: string;
  readonly item: RosterItemKey;
  readonly shape: DropShape;
  /** The bot it is, which a long press may pick up; null for a room. */
  readonly bot: Bot | null;
  readonly avatar?: RefObject<AvatarHandle | null> | null;
  readonly children: (onHold: ((x: number, y: number) => void) | undefined) => ReactNode;
}) {
  const teams = useTeams();
  const view = useRef<ComponentRef<typeof View>>(null);
  const mark = useMark(teams, dropKey);
  // Faint while its bot is held; back, as the bot is let go, within one fade.
  const reduced = useReducedMotion();
  const shown = useSharedValue(1);
  const source = mark === "source";
  useEffect(() => {
    const to = source ? teamMotion.lift.source : 1;
    shown.set(reduced ? to : withTiming(to, { duration: source ? motion.fast : motion.slow }));
  }, [source, reduced, shown]);
  const faded = useAnimatedStyle(() => ({ opacity: shown.get() }));
  useEffect(
    () => teams?.register({ key: dropKey, item, shape, view, avatar }),
    [teams, dropKey, item, shape, avatar],
  );
  const onHold =
    teams === null || bot === null
      ? undefined
      : (x: number, y: number) => teams.arm({ key: dropKey, bot, x, y });
  return (
    <Animated.View ref={view} collapsable={false} style={faded}>
      {children(onHold)}
      {(mark === "over" || mark === "full") && (
        <View
          pointerEvents="none"
          className={`absolute rounded-lg border-2 border-dashed ${shape === "row" ? "inset-y-0 inset-x-2" : "inset-0"} ${mark === "full" ? "border-blocked bg-blocked/7" : "border-accent bg-accent/8"}`}
        />
      )}
    </Animated.View>
  );
}

/**
 * Puts bots together by hand on a touch screen (decision 0188). A long press
 * on a bot's row or Pinned tile opens its menu, as ever; once the finger
 * moves, the menu gives way and the bot lifts off the list, frightened, under
 * the finger. Over another bot the two look at each other, and letting go
 * forms a room of them; over a room, it joins it; a full room turns it down.
 * Near the list's edge the list scrolls. Let go anywhere else, it goes back.
 * What a drop did is offered back for a few seconds, before the bots are
 * woken. Screen readers hear each step. `children` is given whether the list
 * may scroll by itself, not while a bot is held or about to be, and the row of
 * a room a let-go face is flying into, which has no entrance of its own.
 */
export function TeamDrag({
  items,
  scroll,
  onLift,
  children,
}: {
  readonly items: ReadonlyArray<RosterItem>;
  readonly scroll: DragScroll;
  /** A held bot lifts: the menu its long press opened gives way. */
  readonly onLift: () => void;
  readonly children: (scrolls: boolean, arriving: Arriving | null) => ReactNode;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const reduced = useReducedMotion();
  const intents = useTeamIntents();
  const bots = useBots();
  const [marks] = useState(() => new Marks());
  const [targets] = useState(() => new Map<string, DropTarget>());
  const [ghost, setGhost] = useState<GhostState | null>(null);
  const [offer, setOffer] = useState<UndoOffer | null>(null);
  const [scrolls, setScrolls] = useState(true);
  // Bumped by each lift, whose loop scrolls the list while the finger is at its edge.
  const [lifted, setLifted] = useState(0);
  const frameView = useRef<ComponentRef<typeof View>>(null);
  const armed = useRef<Armed | null>(null);
  const dragging = useRef<Dragging | null>(null);
  // Where the finger is, and which lift it belongs to: a lift let go before it is measured is off.
  const finger = useRef({ x: 0, y: 0, lift: 0 });
  const heldFace = useRef<AvatarHandle>(null);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const tilt = useSharedValue(0);
  const place = useMemo<GhostPlace>(() => ({ x, y, tilt }), [x, y, tilt]);
  const flyTo = useSharedValue<GhostAim>({ x: 0, y: 0, size: 0, final: false, gone: false });
  const book = useMemo(() => rosterBook(items, i18n), [items, i18n]);
  // The bot let go on a row whose face is flying into its room, until it lands, and the
  // row it was let go on, which it flies toward until the room shows.
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const letGoOn = useRef<{
    readonly target: DropTarget;
    readonly frame: Rect;
    readonly join: boolean;
    /** How many the room it joins held as it was let go. */
    readonly members: number;
  } | null>(null);
  const rooms = useMemo(
    () => items.flatMap((item) => (item._tag === "room" ? [item.room] : [])),
    [items],
  );
  const deliveredTo = delivery === null ? null : deliveryPlace(delivery, rooms);
  const deliveredKey =
    deliveredTo === null ? null : rosterKeyText({ _tag: "room", roomId: deliveredTo.room });
  const arriving = useMemo<Arriving | null>(
    () =>
      delivery === null || deliveredKey === null
        ? null
        : { key: deliveredKey, faces: new Set(deliveredFaces(delivery)) },
    [delivery, deliveredKey],
  );

  const answered = useCallback((answer: TeamAnswer) => {
    setOffer(answer.offer);
    announce(answer.said);
  }, []);

  const value = useMemo<Teams | null>(() => {
    if (intents === null) return null;
    const land = (held: Bot, outcome: DropOutcome, delivered: Delivery | null = null) =>
      void putTogether(intents, held, outcome, { i18n, nameOf: book.nameOf })?.then((answer) => {
        answered(answer);
        // Turned down: the face it threw goes nowhere.
        if (answer.offer?._tag === "failed") {
          setDelivery((now) => (now === delivered ? null : now));
        }
      });
    return {
      outcome: (held, target) => dropOutcome(held, target, book.roomOf),
      put: (held, target) => {
        const bot = bots.get(held);
        if (bot !== undefined) land(bot, dropOutcome(held, target, book.roomOf));
      },
      land,
      register: (target) => {
        targets.set(target.key, target);
        return () => {
          if (targets.get(target.key) === target) targets.delete(target.key);
        };
      },
      arm: (press) => {
        armed.current = press;
        setScrolls(false);
      },
      marks,
      arriving,
    };
  }, [intents, i18n, book, bots, targets, marks, answered, arriving]);

  // While a face flies into a room, where it lands is measured again and again: the room's
  // row once the list shows it, the row it was let go on until then, as the list moves.
  const flyingIn = ghost?.leaving?._tag === "in";
  const deliveredFinal = deliveredTo?.final === true;
  const delivering = delivery !== null;
  useEffect(() => {
    if (!flyingIn) return;
    const measure = () => {
      const from = letGoOn.current;
      if (!delivering || from === null) {
        flyTo.set({ ...flyTo.get(), gone: true });
        return;
      }
      const room =
        deliveredKey === null
          ? undefined
          : [...targets.values()].find((target) => rosterKeyText(target.item) === deliveredKey);
      const target = room ?? from.target;
      void measured(target.view.current).then((rect) => {
        if (rect === null) return;
        const square = landing(
          { ...rect, x: rect.x - from.frame.x, y: rect.y - from.frame.y },
          target.shape,
          from.join,
          from.members,
        );
        // A row scrolled out of view takes the face only as far as the list's edge nearest it,
        // where it stops clear of the edge by a quarter of the face: room for an antenna and the
        // flight's overshoot.
        const clear = square.size / 4;
        const bottom = from.frame.height - square.size;
        const y = square.y < 0 ? clear : square.y > bottom ? bottom - clear : square.y;
        flyTo.set({ ...square, y, final: deliveredFinal && room !== undefined, gone: false });
      });
    };
    measure();
    const every = setInterval(measure, AIM_EVERY);
    return () => clearInterval(every);
  }, [flyingIn, delivering, deliveredKey, deliveredFinal, targets, flyTo]);

  /** Measures every place again, as the list stands now. */
  const measureAll = (drag: Dragging) => {
    const at = scroll.at();
    drag.scrolled = 0;
    void Promise.all(
      [...targets.values()].map((target) =>
        measured(target.view.current).then((rect) => (rect === null ? null : { target, rect, at })),
      ),
    ).then((placed) => {
      if (dragging.current !== drag) return;
      drag.placed = placed.filter((each) => each !== null);
      aim(drag);
    });
  };

  /** Where `placed` is now, the list having scrolled since it was measured. */
  const nowAt = (placed: Placed): Rect => ({
    ...placed.rect,
    y: placed.rect.y - (scroll.at() - placed.at),
  });

  /** Where `rect`, on screen, is in the ghost's own coordinates. */
  const inFrame = (drag: Dragging, rect: Rect): Rect => ({
    ...rect,
    x: rect.x - drag.frame.x,
    y: rect.y - drag.frame.y,
  });

  const aimAt = (drag: Dragging): Aim | null => {
    for (const placed of drag.placed) {
      const rect = nowAt(placed);
      const edge = placed.target.shape === "row" ? rect.height * ROW_EDGE : 0;
      const inside =
        drag.x >= rect.x &&
        drag.x <= rect.x + rect.width &&
        drag.y >= rect.y + edge &&
        drag.y <= rect.y + rect.height - edge;
      if (!inside) continue;
      const outcome = dropOutcome(drag.bot.id, placed.target.item, book.roomOf);
      return outcome._tag === "none" ? null : { target: placed.target, outcome };
    }
    return null;
  };

  const overOf = (drag: Dragging, outcome: DropOutcome): GhostOver | null => {
    switch (outcome._tag) {
      case "form": {
        const partner = bots.get(outcome.members[0]);
        return partner === undefined
          ? null
          : {
              _tag: "form",
              partner: { id: partner.id, avatar: partner.profile.avatar },
              text: t("teamDrag.overBot", { target: partner.profile.name }),
            };
      }
      case "join": {
        const room = book.roomOf(outcome.roomId);
        const firstId = room?.members[0];
        const first = firstId === undefined ? undefined : bots.get(firstId);
        return {
          _tag: "join",
          partner: first === undefined ? null : { id: first.id, avatar: first.profile.avatar },
          text: t("teamDrag.overRoom", { bot: drag.bot.profile.name, room: room?.name ?? "" }),
        };
      }
      case "full":
        return {
          _tag: "full",
          text: t("teamDrag.full", { room: book.nameOf({ _tag: "room", roomId: outcome.roomId }) }),
        };
      case "none":
        return null;
    }
  };

  /** Lights the place under the held bot, and turns the two bots' eyes to each other. */
  const aim = (drag: Dragging) => {
    const next = aimAt(drag);
    const was = drag.aim;
    if (was?.target.key === next?.target.key && was?.outcome._tag === next?.outcome._tag) return;
    if (was !== null) {
      marks.set(was.target.key, null);
      was.target.avatar?.current?.change(posed(null));
    }
    drag.aim = next;
    const facing = next !== null && next.outcome._tag === "form";
    if (facing) next.target.avatar?.current?.change(posed(teamMotion.facing));
    heldFace.current?.change(posed(facing ? teamMotion.heldFacing : teamMotion.held));
    const over = next === null ? null : overOf(drag, next.outcome);
    setGhost((now) => (now === null ? now : { ...now, over }));
    if (next === null) return;
    marks.set(next.target.key, next.outcome._tag === "full" ? "full" : "over");
    if (next.outcome._tag === "full") {
      feelRefusal();
      heldFace.current?.change(refusing);
    }
    if (over !== null) announce(over.text);
  };

  /** Moves the ghost under the finger, leaning the way it goes. */
  const follow = (drag: Dragging, toX: number, toY: number) => {
    const dx = toX - drag.x;
    drag.x = toX;
    drag.y = toY;
    x.set(toX - drag.grab.x - drag.frame.x);
    y.set(toY - drag.grab.y - drag.frame.y);
    if (!reduced) tilt.set(withSpring(Math.max(-6, Math.min(6, dx * 0.8)), { duration: 300 }));
    aim(drag);
  };

  // Near the list's edge, the list scrolls under the held bot.
  const scrollStep = useEffectEvent(() => {
    const drag = dragging.current;
    if (drag === null) return;
    const top = drag.y - drag.frame.y;
    const bottom = drag.frame.y + drag.frame.height - drag.y;
    const speed =
      top < SCROLL_EDGE
        ? -SCROLL_MOST * (1 - Math.max(0, top) / SCROLL_EDGE)
        : bottom < SCROLL_EDGE
          ? SCROLL_MOST * (1 - Math.max(0, bottom) / SCROLL_EDGE)
          : 0;
    if (speed === 0) return;
    scroll.by(speed);
    drag.scrolled += 1;
    if (drag.scrolled >= REMEASURE) measureAll(drag);
    aim(drag);
  });
  useEffect(() => {
    if (lifted === 0) return;
    let frame = 0;
    const step = () => {
      scrollStep();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [lifted]);

  const lift = () => {
    const press = armed.current;
    armed.current = null;
    const source = press === null ? undefined : targets.get(press.key);
    if (press === null || source === undefined) return;
    const lift = finger.current.lift;
    // A face still on its way from the last drop is there at once.
    if (ghost !== null && ghost.leaving !== null) {
      marks.set(ghost.source, null);
      if (ghost.leaving._tag === "in") setDelivery(null);
    }
    onLift();
    feelLift();
    announce(t("teamDrag.liftedTouch", { bot: press.bot.profile.name }));
    void Promise.all([measured(frameView.current), measured(source.view.current)]).then(
      ([frame, rect]) => {
        if (finger.current.lift !== lift) return;
        if (frame === null || rect === null) {
          setScrolls(true);
          return;
        }
        const drag: Dragging = {
          bot: press.bot,
          source: { target: source, rect, at: scroll.at() },
          frame,
          grab: { x: press.x - rect.x, y: press.y - rect.y },
          placed: [],
          scrolled: 0,
          x: press.x,
          y: press.y,
          aim: null,
        };
        dragging.current = drag;
        marks.set(source.key, "source");
        tilt.set(0);
        setGhost({
          bot: press.bot,
          source: source.key,
          shape: source.shape,
          width: rect.width,
          over: null,
          leaving: null,
        });
        follow(drag, finger.current.x, finger.current.y);
        measureAll(drag);
        setLifted((n) => n + 1);
      },
    );
  };

  /** Lets go of the held bot: into the place it is over, or back to its own. */
  const drop = (letGo: boolean) => {
    finger.current.lift += 1;
    const drag = dragging.current;
    dragging.current = null;
    setScrolls(true);
    setLifted(0);
    if (drag === null) return;
    const aimed = letGo ? drag.aim : null;
    if (drag.aim !== null) {
      marks.set(drag.aim.target.key, null);
      drag.aim.target.avatar?.current?.change(posed(null));
    }
    if (aimed !== null && (aimed.outcome._tag === "form" || aimed.outcome._tag === "join")) {
      const placed = drag.placed.find((each) => each.target.key === aimed.target.key);
      const { outcome } = aimed;
      const join = outcome._tag === "join";
      const members = join ? (book.roomOf(outcome.roomId)?.members.length ?? 0) : 1;
      // It sets off toward the row it was let go on; the room's row, once there, takes over.
      flyTo.set({
        ...landing(inFrame(drag, nowAt(placed ?? drag.source)), aimed.target.shape, join, members),
        final: false,
        gone: false,
      });
      letGoOn.current = { target: aimed.target, frame: drag.frame, join, members };
      const delivered: Delivery = {
        bot: drag.bot.id,
        outcome,
        known: new Set(rooms.map((room) => room.id)),
      };
      setDelivery(delivered);
      heldFace.current?.change(relieved);
      feelLanding();
      // What stayed in its place comes back as the face sets off.
      marks.set(drag.source.target.key, null);
      setGhost((now) =>
        now === null ? now : { ...now, leaving: { _tag: "in", together: !join } },
      );
      value?.land(drag.bot, outcome, delivered);
      return;
    }
    heldFace.current?.change(posed(null));
    if (aimed?.outcome._tag === "full") value?.land(drag.bot, aimed.outcome);
    else announce(t("teamDrag.putBack", { bot: drag.bot.profile.name }));
    const to = inFrame(drag, nowAt(drag.source));
    setGhost((now) => (now === null ? now : { ...now, leaving: { _tag: "back", to } }));
  };

  const undo = (offered: Exclude<UndoOffer, { readonly _tag: "failed" }>) => {
    if (intents === null) return;
    setOffer(null);
    void takeBack(intents, offered, i18n).then(answered);
  };

  /** A long press let go without moving leaves its menu open, and the list free. */
  const disarm = () => {
    if (armed.current === null) return;
    armed.current = null;
    setScrolls(true);
  };

  return (
    <TeamDragContext value={value}>
      <View
        ref={frameView}
        collapsable={false}
        className="flex-1"
        onMoveShouldSetResponderCapture={({ nativeEvent }: GestureResponderEvent) => {
          const press = armed.current;
          return (
            press !== null &&
            Math.hypot(nativeEvent.pageX - press.x, nativeEvent.pageY - press.y) > SLOP
          );
        }}
        onResponderGrant={({ nativeEvent }: GestureResponderEvent) => {
          finger.current = { ...finger.current, x: nativeEvent.pageX, y: nativeEvent.pageY };
          lift();
          // The list's own scroll does not take the finger back.
          return true;
        }}
        onResponderMove={({ nativeEvent }: GestureResponderEvent) => {
          finger.current = { ...finger.current, x: nativeEvent.pageX, y: nativeEvent.pageY };
          const drag = dragging.current;
          if (drag !== null) follow(drag, nativeEvent.pageX, nativeEvent.pageY);
        }}
        onResponderRelease={() => drop(true)}
        onResponderTerminate={() => drop(false)}
        onResponderTerminationRequest={() => false}
        onTouchEnd={disarm}
        onTouchCancel={disarm}
      >
        {children(scrolls, arriving)}
        {ghost !== null && (
          <DragGhost
            bot={ghost.bot}
            shape={ghost.shape}
            width={ghost.width}
            over={ghost.over}
            leaving={ghost.leaving}
            place={place}
            aim={flyTo}
            heldFace={heldFace}
            onLanded={() => setDelivery(null)}
            onGone={() => {
              marks.set(ghost.source, null);
              // The room it was let go into shows its face, landed or not.
              if (ghost.leaving?._tag === "in") setDelivery(null);
              setGhost(null);
            }}
          />
        )}
        <TeamUndo offer={offer} undoFor={UNDO_FOR} onUndo={undo} onDone={() => setOffer(null)} />
      </View>
    </TeamDragContext>
  );
}
