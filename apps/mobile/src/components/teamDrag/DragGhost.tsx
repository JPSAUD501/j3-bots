// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Avatar, Bot } from "@j3-bots/contracts";
import {
  type Flight,
  flightLanded,
  flightStart,
  flightStep,
  layout,
  motion,
  roomPicture,
  shadows,
  teamMotion,
} from "@j3-bots/design-tokens";
import { type RefObject, useEffect, useEffectEvent } from "react";
import { type LayoutChangeEvent, View } from "react-native";
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useUniwind } from "uniwind";
import { useReducedMotion } from "../../motion.ts";
import { PIN_AVATAR } from "../../screens/rosterEntries.ts";
import { Text } from "../../text.tsx";
import { type AvatarHandle, BotAvatar } from "../avatar/BotAvatar.tsx";
import { LiveBotAvatar } from "../avatar/mood.tsx";
import type { DropShape, Rect } from "./marks.ts";
import { posed } from "./moves.ts";

/** A face shown behind the held bot's: the bot it would form a room with, or a room's first. */
interface GhostPartner {
  readonly id: string;
  readonly avatar: Avatar;
}

/**
 * What the held bot is over: a bot it would form a room with, whose face it
 * shows behind its own; a room it would join, with the room's first face; or
 * a full room, which turns it down.
 */
export type GhostOver =
  | { readonly _tag: "form"; readonly partner: GhostPartner; readonly text: string }
  | { readonly _tag: "join"; readonly partner: GhostPartner | null; readonly text: string }
  | { readonly _tag: "full"; readonly text: string };

/** A square in the ghost's own coordinates, as its place is. */
export interface Square {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

/**
 * Where the ghost goes as it is let go: back to its place, card and face
 * together; or into a room, its face flying where `GhostAim` says as its card
 * fades. Into a room it forms, the face behind its own flies with it, the two
 * as their room's picture (`together`); into a room it joins, the room's face
 * it showed goes, and its own flies to its place there.
 */
export type GhostLeaving =
  | { readonly _tag: "back"; readonly to: Rect }
  | { readonly _tag: "in"; readonly together: boolean };

/**
 * Where a face let go into a room flies now, on the UI thread: the square it
 * lands in, there for good once `final`, the room holding it; or nowhere, the
 * put having failed (`gone`).
 */
export interface GhostAim extends Square {
  readonly final: boolean;
  readonly gone: boolean;
}

/** Where the ghost is, on the UI thread: its top left corner, and its lean. */
export interface GhostPlace {
  readonly x: SharedValue<number>;
  readonly y: SharedValue<number>;
  readonly tilt: SharedValue<number>;
}

const AVATAR: Record<DropShape, number> = {
  row: layout.rosterAvatar.touch,
  tile: PIN_AVATAR,
};

/** The two places of a room of the held bot and the one it is over. */
const [PAIR_BACK, PAIR_FRONT] = roomPicture(2).faces;

/** How long a face waits, in ms from its drop, for a room that does not show, before it fades where it is. */
const WAIT = 2500;
/** How fast the face's lean straightens as it flies, a second. */
const UNLEAN = 9;

/**
 * Where a face put on the row or tile at `rect` lands: on a bot, over its
 * face, as the two faces of their room's picture; on a room of `members`, in
 * the place its picture gives one more (`roomPicture`). A row's face is
 * inside its inset and padding, in the middle of its height; a tile's is at
 * its top, in the middle of its width.
 */
export function landing(rect: Rect, shape: DropShape, join: boolean, members: number): Square {
  const side = AVATAR[shape];
  const face =
    shape === "row"
      ? { x: rect.x + 8 + 12, y: rect.y + (rect.height - side) / 2 }
      : { x: rect.x + (rect.width - side) / 2, y: rect.y };
  if (!join) return { ...face, size: side };
  const picture = roomPicture(members + 1);
  const slot = picture.more?.slot ?? picture.faces[members] ?? { x: 0, y: 0, size: 1 };
  return { x: face.x + slot.x * side, y: face.y + slot.y * side, size: slot.size * side };
}

/** The middle of the face, for the card at `x`, `y`, leaning `tilt` degrees and lifted `lift`, about its own middle. */
function faceMiddle(
  x: number,
  y: number,
  tilt: number,
  lift: number,
  card: { readonly width: number; readonly height: number },
  spot: { readonly x: number; readonly y: number },
  size: number,
) {
  "worklet";
  const angle = (tilt * Math.PI) / 180;
  const dx = (spot.x + size / 2 - card.width / 2) * lift;
  const dy = (spot.y + size / 2 - card.height / 2) * lift;
  return {
    x: x + card.width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: y + card.height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
}

/**
 * The bot the operator holds: its row or tile lifted off the roster as a
 * card, a little larger, over the lift shadow, under the finger (`TeamDrag`
 * moves it). Its face is frightened while held (`teamMotion`); over a bot or
 * a room it would join, that face shows behind its own, as their room's
 * faces will. Let go on a place, its face is thrown on the flight's spring,
 * along a curve, into its place in the room's picture as `aim` has it at each
 * frame, as the card fades; landed there, it hands over to the picture and
 * fades (`onLanded`). Anywhere else, card and face go back together. Under
 * reduced motion it does not lift, lean or fly: it fades.
 */
export function DragGhost({
  bot,
  shape,
  width,
  place,
  aim,
  over,
  leaving,
  heldFace,
  onLanded,
  onGone,
}: {
  readonly bot: Bot;
  readonly shape: DropShape;
  readonly width: number;
  readonly place: GhostPlace;
  /** Where its face flies once let go into a room, as `TeamDrag` measures it. */
  readonly aim: SharedValue<GhostAim>;
  readonly over: GhostOver | null;
  readonly leaving: GhostLeaving | null;
  readonly heldFace: RefObject<AvatarHandle | null>;
  readonly onLanded: () => void;
  readonly onGone: () => void;
}) {
  const reduced = useReducedMotion();
  const theme = useUniwind().theme === "dark" ? "dark" : "light";
  const size = AVATAR[shape];
  const partner = over !== null && over._tag !== "full" ? over.partner : null;
  const raised = useSharedValue(reduced ? 1 : 0);
  const shown = useSharedValue(1);
  const held = useSharedValue(1);
  const partnerShown = useSharedValue(1);
  // The card's size and the face's place on it, as laid out.
  const card = useSharedValue({ width: 0, height: 0 });
  const spot = useSharedValue({ x: 0, y: 0 });
  // The face's flight, once let go into a room: where it is on the spring, its lean as it
  // was let go, and how long it has flown, in ms.
  const flight = useSharedValue<Flight | null>(null);
  const leant = useSharedValue(0);
  const flown = useSharedValue(0);
  const flies = useSharedValue(false);
  const faceShown = useSharedValue(1);

  // Picked up, it is frightened, and rises off the list.
  useEffect(() => {
    heldFace.current?.change(posed(teamMotion.held));
    if (!reduced) raised.set(withTiming(1, { duration: motion.fast }));
  }, [heldFace, raised, reduced]);

  // Over a bot or a room, it makes way for the face behind it.
  useEffect(() => {
    held.set(
      withTiming(partner === null || PAIR_FRONT === undefined ? 1 : PAIR_FRONT.size, {
        duration: motion.fast,
      }),
    );
  }, [held, partner]);

  const gone = useEffectEvent(onGone);
  const arrived = useEffectEvent(onLanded);
  // Its face flies frame by frame toward where the room's place is then, and hands over once there.
  const flying = useFrameCallback((frame) => {
    "worklet";
    const now = flight.get();
    if (!flies.get() || now === null) return;
    const seconds = Math.min(0.05, (frame.timeSincePreviousFrame ?? 0) / 1000);
    flown.set(flown.get() + seconds * 1000);
    const at = aim.get();
    const end = (landed: boolean) => {
      flies.set(false);
      if (landed) scheduleOnRN(arrived);
      faceShown.set(
        withTiming(0, { duration: motion.fast }, (finished) => {
          if (finished === true) scheduleOnRN(gone);
        }),
      );
    };
    if (at.gone || flown.get() > WAIT) {
      // Turned down, or no room to go to: it fades where it is.
      end(false);
      return;
    }
    const to = { x: at.x + at.size / 2, y: at.y + at.size / 2, scale: at.size / size };
    const next = flightStep(now, to, seconds);
    flight.set(next);
    if (at.final && flightLanded(next, to)) {
      // Landed: the room's picture shows its faces under it, and it fades into them.
      flight.set({ x: { x: to.x, v: 0 }, y: { x: to.y, v: 0 }, scale: { x: to.scale, v: 0 } });
      end(true);
    }
  }, false);
  useEffect(() => {
    if (leaving === null) return;
    const done = (finished: boolean | undefined) => {
      "worklet";
      if (finished === true) scheduleOnRN(gone);
    };
    if (reduced) {
      // It does not fly: the room shows its faces as it holds them.
      shown.set(withTiming(0, { duration: motion.fast }, done));
      return;
    }
    if (leaving._tag === "back") {
      const duration = motion.state;
      const easing = Easing.bezier(0.2, 0.8, 0.2, 1);
      place.tilt.set(withTiming(0, { duration }));
      place.x.set(withTiming(leaving.to.x, { duration, easing }));
      place.y.set(withTiming(leaving.to.y, { duration, easing }));
      raised.set(withTiming(0, { duration, easing }, done));
      return;
    }
    // The face is thrown into its place: on the flight's spring, which overshoots, along a curve.
    const lift = 1 + (teamMotion.lift.scale - 1) * raised.get();
    const from = faceMiddle(
      place.x.get(),
      place.y.get(),
      place.tilt.get(),
      lift,
      card.get(),
      spot.get(),
      size,
    );
    const first = aim.get();
    flight.set(
      flightStart(
        { ...from, scale: lift },
        { x: first.x + first.size / 2, y: first.y + first.size / 2, scale: first.size / size },
      ),
    );
    leant.set(place.tilt.get());
    flown.set(0);
    flies.set(true);
    flying.setActive(true);
    if (!leaving.together) {
      // Alone into its place: the room's face it showed behind its own goes.
      partnerShown.set(withTiming(0, { duration: motion.fast }));
      held.set(withTiming(1, { duration: motion.fast }));
    }
    shown.set(withTiming(0, { duration: motion.state, easing: Easing.bezier(0.2, 0.8, 0.2, 1) }));
    return () => flying.setActive(false);
  }, [
    leaving,
    reduced,
    place,
    aim,
    raised,
    shown,
    flight,
    leant,
    flown,
    flies,
    flying,
    partnerShown,
    held,
    card,
    spot,
    size,
  ]);

  const moved = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [
      { translateX: place.x.get() },
      { translateY: place.y.get() },
      { rotate: `${place.tilt.get()}deg` },
      { scale: 1 + (teamMotion.lift.scale - 1) * raised.get() },
    ],
  }));
  // The face rides on the card as it leans and lifts, until it flies on its own.
  const faceMoved = useAnimatedStyle(() => {
    const thrown = flight.get();
    if (thrown !== null) {
      return {
        opacity: faceShown.get(),
        transform: [
          { translateX: thrown.x.x - size / 2 },
          { translateY: thrown.y.x - size / 2 },
          { rotate: `${leant.get() * Math.exp((-UNLEAN * flown.get()) / 1000)}deg` },
          { scale: thrown.scale.x },
        ],
      };
    }
    const lift = 1 + (teamMotion.lift.scale - 1) * raised.get();
    const middle = faceMiddle(
      place.x.get(),
      place.y.get(),
      place.tilt.get(),
      lift,
      card.get(),
      spot.get(),
      size,
    );
    return {
      opacity: shown.get(),
      transform: [
        { translateX: middle.x - size / 2 },
        { translateY: middle.y - size / 2 },
        { rotate: `${place.tilt.get()}deg` },
        { scale: lift },
      ],
    };
  });
  const shadow = useAnimatedStyle(() => ({ opacity: raised.get() }));
  const heldScale = useAnimatedStyle(() => ({ transform: [{ scale: held.get() }] }));
  const partnerFade = useAnimatedStyle(() => ({ opacity: partnerShown.get() }));

  const onCard = ({ nativeEvent }: LayoutChangeEvent) =>
    card.set({ width: nativeEvent.layout.width, height: nativeEvent.layout.height });
  const onSpot = ({ nativeEvent }: LayoutChangeEvent) =>
    spot.set({ x: nativeEvent.layout.x, y: nativeEvent.layout.y });

  // The face's place on the card: the face itself is drawn apart, so it can fly on its own.
  const placeholder = <View onLayout={onSpot} style={{ width: size, height: size }} />;

  return (
    <>
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="absolute start-0 top-0"
        style={[shape === "row" ? { width } : null, moved]}
        onLayout={onCard}
      >
        <Animated.View
          pointerEvents="none"
          className="absolute inset-0 rounded-xl"
          style={[{ boxShadow: shadows.lift[theme] }, shadow]}
        />
        {shape === "row" ? (
          <View className="flex-row items-center gap-3 rounded-xl bg-background px-3 py-2">
            {placeholder}
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1} className="text-base font-medium text-foreground">
                {bot.profile.name}
              </Text>
              <Text
                numberOfLines={1}
                className={`text-sm ${over?._tag === "full" ? "text-blocked" : "text-muted-foreground"}`}
              >
                {over?.text ?? bot.profile.title}
              </Text>
            </View>
          </View>
        ) : (
          <View className="items-center gap-1.5 rounded-xl bg-background p-2">
            {placeholder}
            {over !== null && (
              <Text
                numberOfLines={1}
                className={`max-w-48 rounded-pill px-2 py-0.5 text-2xs text-background ${over._tag === "full" ? "bg-blocked" : "bg-foreground"}`}
              >
                {over.text}
              </Text>
            )}
          </View>
        )}
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="absolute start-0 top-0"
        style={[{ width: size, height: size }, faceMoved]}
      >
        {partner !== null && PAIR_BACK !== undefined && (
          <Animated.View key={partner.id} className="absolute start-0 top-0" style={partnerFade}>
            <BotAvatar
              avatar={partner.avatar}
              seed={partner.id}
              state="idle"
              size={Math.round(size * PAIR_BACK.size)}
              still
            />
          </Animated.View>
        )}
        <Animated.View
          className="absolute inset-0"
          style={[{ transformOrigin: "bottom right" }, heldScale]}
        >
          <LiveBotAvatar bot={bot} size={size} ref={heldFace} />
        </Animated.View>
      </Animated.View>
    </>
  );
}
