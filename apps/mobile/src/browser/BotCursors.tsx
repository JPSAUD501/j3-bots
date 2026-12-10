// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCursor } from "@j3-bots/client-runtime";
import {
  aimFrame,
  arrivingAt,
  type DrawnRect,
  type PageSize,
  pointerAside,
  pointerBounds,
  type PointerMotion,
  restingAt,
  startMove,
  stepPointer,
  tagOffset,
  tagSide,
} from "@j3-bots/client-runtime/presentation";
import { pointerVerbs, type PointerVerbs } from "@j3-bots/client-runtime/wording";
import type { Bot, BotId, BrowserPointerAim, BrowserTabRef } from "@j3-bots/contracts";
import {
  easeOutCurve,
  motion as durations,
  moveResponse,
  pointer,
  reanimatedSpring,
  springs,
} from "@j3-bots/design-tokens";
import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { View, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  interpolate,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Path } from "react-native-svg";
import { useI18n } from "../i18n.ts";
import { useBots } from "../presentation.tsx";
import { useBotInk } from "../conversation/tint.ts";
import { useReducedMotion } from "../motion.ts";
import { Text } from "../text.tsx";

const easeOut = Easing.bezier(...easeOutCurve);
const markSpring = reanimatedSpring(springs.slide);

/**
 * What a pointer is about to do on an element, from the point that said so,
 * at `at`, until a beat after it arrives, when it fades (`leaving`).
 */
interface Gesture {
  readonly aim: BrowserPointerAim;
  readonly at: { readonly x: number; readonly y: number };
  readonly sequence: number;
  readonly leaving: boolean;
}

/** The gesture a point starts, or, at a point with no element, the one under way, leaving. */
function nextGesture(now: Gesture | null, to: BrowserCursor): Gesture | null {
  if (to.aim !== null) {
    return { aim: to.aim, at: { x: to.x, y: to.y }, sequence: to.sequence, leaving: false };
  }
  return now === null || now.leaving ? now : { ...now, leaving: true };
}

/** Each corner of the marks: where it sits, and the two sides of it that are drawn. */
const CORNERS: Readonly<Record<"topLeft" | "topRight" | "bottomLeft" | "bottomRight", ViewStyle>> =
  {
    topLeft: {
      left: 0,
      top: 0,
      borderRightWidth: 0,
      borderBottomWidth: 0,
      borderTopLeftRadius: pointer.markRadius,
    },
    topRight: {
      right: 0,
      top: 0,
      borderLeftWidth: 0,
      borderBottomWidth: 0,
      borderTopRightRadius: pointer.markRadius,
    },
    bottomLeft: {
      left: 0,
      bottom: 0,
      borderRightWidth: 0,
      borderTopWidth: 0,
      borderBottomLeftRadius: pointer.markRadius,
    },
    bottomRight: {
      right: 0,
      bottom: 0,
      borderLeftWidth: 0,
      borderTopWidth: 0,
      borderBottomRightRadius: pointer.markRadius,
    },
  };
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
 * it next points. Where a pointer goes to an element to act on it, the
 * element gets a mark at each corner and the pointer a label of what it is
 * to do there, as on the web (`BotCursor.tsx`); with no mouse to rest on it,
 * the label never says why.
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
  const i18n = useI18n();
  const verbs = useMemo(() => pointerVerbs(i18n), [i18n]);
  // Where the pointers are drawn, which a label keeps clear of the edges of.
  const [area, setArea] = useState<PageSize | null>(null);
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
      onLayout={({ nativeEvent }) =>
        setArea({ width: nativeEvent.layout.width, height: nativeEvent.layout.height })
      }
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
            verbs={verbs}
            area={area}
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
  verbs,
  area,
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
  readonly verbs: PointerVerbs;
  /** The size of what the pointers are drawn in, once known. */
  readonly area: PageSize | null;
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

  // What the pointer is about to do, and what ends it: its hold once it arrives, its fade.
  const [gesture, setGesture] = useState<Gesture | null>(() => nextGesture(null, cursor));
  const [gestureOf, setGestureOf] = useState(cursor);
  if (gestureOf !== cursor) {
    setGestureOf(cursor);
    setGesture(nextGesture(gesture, cursor));
  }
  /** The point of the gesture under way, which no hold or fade has ended yet. */
  const aiming = useRef<number | null>(null);
  const gestureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const marksShown = useSharedValue(0);
  const marksScale = useSharedValue(1);
  const stopGestureTimer = () => {
    if (gestureTimer.current !== null) clearTimeout(gestureTimer.current);
    gestureTimer.current = null;
  };
  useEffect(
    () => () => {
      if (gestureTimer.current !== null) clearTimeout(gestureTimer.current);
    },
    [],
  );
  const endGesture = useEffectEvent(() => {
    if (aiming.current === null) return;
    aiming.current = null;
    stopGestureTimer();
    marksShown.set(withTiming(0, { duration: durations.state, easing: easeOut }));
    setGesture((now) => (now === null || now.leaving ? now : { ...now, leaving: true }));
    gestureTimer.current = setTimeout(() => {
      gestureTimer.current = null;
      setGesture((now) => (now?.leaving === true ? null : now));
    }, durations.state);
  });
  const startGesture = useEffectEvent((to: BrowserCursor) => {
    stopGestureTimer();
    aiming.current = to.sequence;
    marksShown.set(0);
    marksShown.set(withTiming(1, { duration: durations.state, easing: easeOut }));
    marksScale.set(reduced ? 1 : pointer.markFrom);
    if (!reduced) marksScale.set(withSpring(1, markSpring));
  });

  // The pointer lands: a click to answer plays there, a small ring that spreads and fades.
  const arrived = useEffectEvent((on: number) => {
    if (on !== latestMove.current) return;
    // The marks and the label stay through the action, and a beat after.
    if (aiming.current !== null && gestureTimer.current === null) {
      gestureTimer.current = setTimeout(() => {
        gestureTimer.current = null;
        endGesture();
      }, pointer.gestureHold);
    }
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
    if (to.aim === null) endGesture();
    else startGesture(to);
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
    if (now) endGesture();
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

  const marksStyle = useAnimatedStyle(() => ({
    opacity: marksShown.get(),
    transform: [{ scale: marksScale.get() }],
  }));

  // The label: what the pointer is to do, by the element's name, clear of the edges where it goes.
  const [labelSize, setLabelSize] = useState<PageSize | null>(null);
  const name = gesture?.aim.name;
  const label =
    gesture === null || name === undefined ? null : { verb: verbs[gesture.aim.verb], name };
  const labelShown = useSharedValue(0);
  const labeled = label !== null && gesture !== null && !gesture.leaving;
  useEffect(() => {
    labelShown.set(
      reduced ? (labeled ? 1 : 0) : withTiming(labeled ? 1 : 0, { duration: durations.state }),
    );
  }, [labelShown, labeled, reduced]);
  const labelStyle = useAnimatedStyle(() => ({ opacity: labelShown.get() }));
  const side =
    gesture === null || labelSize === null || area === null
      ? { x: 1 as const, y: 1 as const }
      : tagSide(
          {
            x: drawn.left + (gesture.at.x / page.width) * drawn.width,
            y: drawn.top + (gesture.at.y / page.height) * drawn.height,
          },
          labelSize,
          area,
        );
  const offset = labelSize === null ? pointer.tagAt : tagOffset(side, labelSize);

  const framed = gesture === null ? null : aimFrame(gesture.aim.box, page);
  const pad = pointer.markPad;
  const marks: ReactNode =
    framed === null || gesture === null ? null : (
      <Animated.View
        key={gesture.sequence}
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: drawn.left + framed.left * drawn.width - pad,
            top: drawn.top + framed.top * drawn.height - pad,
            width: framed.width * drawn.width + pad * 2,
            height: framed.height * drawn.height + pad * 2,
            zIndex: layer,
            filter: pointer.markShadow,
          },
          marksStyle,
        ]}
      >
        {Object.entries(CORNERS).map(([key, corner]) => (
          <View
            key={key}
            style={[
              {
                position: "absolute",
                width: pointer.mark,
                height: pointer.mark,
                borderColor: ink,
                borderWidth: pointer.markWidth,
              },
              corner,
            ]}
          />
        ))}
      </Animated.View>
    );

  const half = pointer.ringSize / 2;
  return (
    <>
      {marks}
      <Animated.View
        entering={FadeIn.duration(durations.state)}
        style={[{ position: "absolute", zIndex: labeled ? layer + 1000 : layer }, placedStyle]}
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
        {label !== null && (
          <Animated.View
            onLayout={({ nativeEvent }) => {
              const { width, height } = nativeEvent.layout;
              if (labelSize?.width !== width || labelSize.height !== height) {
                setLabelSize({ width, height });
              }
            }}
            style={[
              {
                position: "absolute",
                left: offset.x,
                top: offset.y,
                maxWidth: pointer.tagWidest,
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: 4,
                backgroundColor: pointer.light,
                borderWidth: pointer.tagEdge,
                borderColor: ink,
                boxShadow: pointer.tagShadow,
              },
              labelStyle,
            ]}
          >
            <Text
              numberOfLines={pointer.labelLines}
              className="text-xs font-semibold"
              style={{ color: pointer.ink }}
            >
              {label.verb}
              <Text className="font-normal" style={{ color: pointer.inkSoft }}>
                {" · "}
                {label.name}
              </Text>
            </Text>
          </Animated.View>
        )}
      </Animated.View>
    </>
  );
}
