// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCursor } from "@j3-bots/client-runtime";
import {
  arrivingAt,
  type DrawnRect,
  type PageSize,
  pointerAside,
  pointerBounds,
  type PointerMotion,
  restingAt,
  startMove,
  stepPointer,
} from "@j3-bots/client-runtime/presentation";
import type { Bot, BotId, BrowserTabRef } from "@j3-bots/contracts";
import { easeOutCurve, motion as durations, moveResponse, pointer } from "@j3-bots/design-tokens";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  interpolate,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Path } from "react-native-svg";
import { useBots } from "../presentation.tsx";
import { useBotInk } from "../conversation/tint.ts";
import { useReducedMotion } from "../motion.ts";

const easeOut = Easing.bezier(...easeOutCurve);
/** The longest a frame counts for, in seconds: a pointer whose callback was off sets off from rest. */
const LONGEST_FRAME = 0.1;

/** Each bot's newest pointer on the tab, by bot. */
export type Cursors = ReadonlyMap<BotId, BrowserCursor>;

/**
 * Adds `cursor` to `cursors`. A pointer from a server before shared tabs
 * names no bot: it is the tab's one bot's.
 */
export const withCursor = (
  cursors: Cursors,
  cursor: BrowserCursor,
  onIt: ReadonlyArray<BotId>,
): Cursors => {
  const botId = cursor.botId ?? onIt[0];
  if (botId === undefined) return cursors;
  return new Map(cursors).set(botId, cursor);
};

/**
 * Each bot's pointer over the page, drawn as the web draws it
 * (`BotCursor.tsx`) and moving on the same core (`pointerMotion` in the
 * client runtime): a rounded arrow in the bot's color that leans into a move
 * on its tip, and a small ring at a click. A touch screen has no pointer to
 * rest on it, so it shows no name: the bar's faces say who is on the tab.
 * While the person holds the tab (`held`) the pointers move aside, faded.
 * Only bots on the tab show, the one that pointed last on top. A pointer
 * comes in from behind its arrow where it first points; one from another
 * tab, or from before the page went to `address`, waits to show again where
 * it next points.
 */
export function BotCursors({
  cursors,
  tab,
  address,
  onIt,
  drawn,
  page,
  held,
}: {
  readonly cursors: Cursors;
  readonly tab: BrowserTabRef;
  readonly address: string;
  readonly onIt: ReadonlyArray<BotId>;
  readonly drawn: DrawnRect;
  readonly page: PageSize;
  readonly held: boolean;
}) {
  const bots = useBots();
  // The pointers there were as the tab or its page last changed, which no longer say where the bots are.
  const place = `${tab} ${address}`;
  const [since, setSince] = useState<{ readonly place: string; readonly stale: Cursors }>({
    place,
    stale: new Map(),
  });
  if (since.place !== place) setSince({ place, stale: cursors });
  // The click each bot's pointer last answered, so a pointer that shows again does not answer it twice.
  const [answered, setAnswered] = useState<ReadonlyMap<BotId, number>>(new Map());

  // Each new point draws its bot's pointer on top.
  const [layers, setLayers] = useState<{
    readonly of: ReadonlyMap<BotId, { readonly cursor: BrowserCursor; readonly layer: number }>;
    readonly top: number;
  }>({ of: new Map(), top: 0 });
  const live = new Map<BotId, BrowserCursor>();
  for (const botId of onIt) {
    const cursor = cursors.get(botId);
    if (cursor !== undefined && cursor !== since.stale.get(botId)) live.set(botId, cursor);
  }
  const moved = [...live].filter(([botId, cursor]) => layers.of.get(botId)?.cursor !== cursor);
  if (moved.length > 0) {
    const of = new Map(layers.of);
    let top = layers.top;
    for (const [botId, cursor] of moved) {
      top += 1;
      of.set(botId, { cursor, layer: top });
    }
    setLayers({ of, top });
  }

  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {onIt.flatMap((botId) => {
        const cursor = live.get(botId);
        const bot = bots.get(botId);
        if (cursor === undefined || bot === undefined || page.width <= 0 || page.height <= 0) {
          return [];
        }
        return [
          <Pointer
            key={botId}
            bot={bot}
            cursor={cursor}
            page={page}
            drawn={drawn}
            layer={layers.of.get(botId)?.layer ?? 0}
            held={held}
            answered={answered.get(botId) ?? null}
            onAnswered={(click) => setAnswered((now) => new Map(now).set(botId, click))}
          />,
        ];
      })}
    </View>
  );
}

function Pointer({
  bot,
  cursor,
  page,
  drawn,
  layer,
  held,
  answered,
  onAnswered,
}: {
  readonly bot: Bot;
  readonly cursor: BrowserCursor;
  readonly page: PageSize;
  readonly drawn: DrawnRect;
  readonly layer: number;
  readonly held: boolean;
  /** The sequence of the bot's click this pointer last answered, null before any. */
  readonly answered: number | null;
  readonly onAnswered: (click: number) => void;
}) {
  const ink = useBotInk(bot.profile.avatar);
  const reduced = useReducedMotion();

  // The motion, in the page's px, stepped on the UI thread by one frame callback while anything
  // of it moves. Each move is a new `move`, and each time the callback is put to work again a new
  // `version`: the callback says which move it arrived on and which version it came to rest on,
  // and an answer about an older one is let go.
  const motion = useSharedValue<PointerMotion | null>(null);
  const instant = useSharedValue(reduced);
  const move = useSharedValue(0);
  const version = useSharedValue(0);
  const restedOn = useSharedValue(-1);
  const latestMove = useRef(0);
  const latest = useRef(0);
  /** The click to play when the pointer arrives; a newer point drops it. */
  const pending = useRef<number | null>(null);
  const ring = useSharedValue(1);
  // The ring's strength: full as it spreads, until `ringHold`, then fading.
  const ringShown = useSharedValue(0);

  // The pointer lands: a click to answer plays there, a small ring that spreads and fades.
  const arrived = useEffectEvent((on: number) => {
    if (on !== latestMove.current) return;
    const click = pending.current;
    pending.current = null;
    if (click === null) return;
    onAnswered(click);
    ring.set(0);
    ring.set(withTiming(1, { duration: pointer.ring, easing: easeOut }));
    ringShown.set(1);
    ringShown.set(
      withDelay(
        pointer.ringHold,
        withTiming(0, { duration: pointer.ring - pointer.ringHold, easing: Easing.linear }),
      ),
    );
  });
  // What turns the frame callback off, once it exists: it is told it rested from the UI thread.
  const stopFrames = useRef<() => void>(() => {});
  const rested = useEffectEvent((on: number) => {
    if (on === latest.current) stopFrames.current();
  });
  const frames = useFrameCallback((info) => {
    "worklet";
    const now = motion.get();
    if (now === null || restedOn.get() === version.get()) return;
    const seconds = Math.min(LONGEST_FRAME, (info.timeSincePreviousFrame ?? 16) / 1000);
    const step = stepPointer(now, seconds, { lean: !instant.get(), reduced: instant.get() });
    motion.set(step.motion);
    if (step.arrived) scheduleOnRN(arrived, move.get());
    if (step.resting) {
      restedOn.set(version.get());
      scheduleOnRN(rested, version.get());
    }
  }, false);
  useEffect(() => {
    stopFrames.current = () => frames.setActive(false);
  }, [frames]);
  // Reduced while it moves: the callback's next step puts it where it was going, at rest.
  useEffect(() => {
    instant.set(reduced);
  }, [instant, reduced]);

  /** Puts the frame callback to work again, on what the motion is now. */
  const wake = () => {
    latest.current += 1;
    version.set(latest.current);
    frames.setActive(true);
  };
  /** Moves on from `next`: on the UI thread, or at once under reduced motion. */
  const go = (next: PointerMotion) => {
    latestMove.current += 1;
    move.set(latestMove.current);
    if (reduced) {
      const step = stepPointer(next, Number.POSITIVE_INFINITY, { lean: false, reduced: true });
      motion.set(step.motion);
      if (step.arrived) arrived(latestMove.current);
      return;
    }
    motion.set(next);
    wake();
  };

  // Each point: from where it is on its path, mid-move too, or in from behind its arrow where it first points.
  const pointed = useEffectEvent((to: BrowserCursor) => {
    const at = { x: to.x, y: to.y };
    const bounds = pointerBounds(page);
    const now = motion.get();
    pending.current = to.action === "click" && to.sequence !== answered ? to.sequence : null;
    if (now === null) {
      go(reduced ? startMove(restingAt(at), at, 0, bounds) : arrivingAt(at, bounds));
      return;
    }
    const share =
      Math.hypot(at.x - now.x, at.y - now.y) / Math.max(1, Math.hypot(page.width, page.height));
    go(startMove(now, at, moveResponse(share), bounds));
  });
  useEffect(() => pointed(cursor), [cursor]);

  // The person takes the tab: it moves aside and fades until it is given back, when it fades back
  // where it waited and goes on from there.
  const wasHeld = useRef(held);
  const holding = useEffectEvent((now: boolean) => {
    if (now === wasHeld.current) return;
    wasHeld.current = now;
    const current = motion.get();
    if (!now || current === null) return;
    const target = current.moving
      ? { x: current.path.x1, y: current.path.y1 }
      : { x: current.x, y: current.y };
    const aside = pointerAside({ x: target.x / page.width, y: target.y / page.height });
    pending.current = null;
    go(
      startMove(
        current,
        { x: target.x + aside.x, y: target.y + aside.y },
        pointer.asideResponse,
        pointerBounds(page),
      ),
    );
  });
  useEffect(() => holding(held), [held]);

  // In the page's px, mapped to where the picture is drawn, so zooming and panning move it at once.
  const placedStyle = useAnimatedStyle(() => {
    const now = motion.get();
    const x = now === null ? 0 : now.tipX / page.width;
    const y = now === null ? 0 : now.tipY / page.height;
    return {
      left: drawn.left + x * drawn.width,
      top: drawn.top + y * drawn.height,
      opacity: withTiming(held ? pointer.heldOpacity : 1, { duration: durations.state }),
    };
  });
  // The arrow turns on its tip, which stays on the point; the ring never turns.
  const arrowStyle = useAnimatedStyle(() => ({
    transformOrigin: [0, 0, 0],
    transform: [{ rotate: `${motion.get()?.lean ?? 0}deg` }],
  }));
  const ringing = useAnimatedStyle(() => ({
    opacity: ringShown.get(),
    transform: [
      {
        scale: reduced ? 1 : interpolate(ring.get(), [0, 1], [pointer.ringFrom, pointer.ringTo]),
      },
    ],
  }));

  const half = pointer.ringSize / 2;
  return (
    <Animated.View
      entering={FadeIn.duration(durations.state)}
      style={[{ position: "absolute", zIndex: layer }, placedStyle]}
    >
      <Animated.View
        style={[
          {
            position: "absolute",
            left: -half,
            top: -half,
            width: pointer.ringSize,
            height: pointer.ringSize,
            borderRadius: half,
            borderWidth: 2,
            borderColor: ink,
            boxShadow: pointer.ringEdge,
          },
          ringing,
        ]}
      />
      <Animated.View style={arrowStyle}>
        <View
          style={{
            position: "absolute",
            left: -pointer.tip.x,
            top: -pointer.tip.y,
            filter: pointer.arrowShadow,
          }}
        >
          <Svg
            width={pointer.box}
            height={pointer.box}
            viewBox={`0 0 ${pointer.box} ${pointer.box}`}
          >
            <Path
              d={pointer.arrow}
              fill={ink}
              stroke={pointer.light}
              strokeWidth={pointer.outline}
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      </Animated.View>
    </Animated.View>
  );
}
