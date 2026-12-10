// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Avatar, Bot } from "@j3-bots/contracts";
import { layout, lift, motion, roomAvatarShare, shadows, teamMotion } from "@j3-bots/design-tokens";
import { type RefObject, useEffect, useEffectEvent } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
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

/** Where the ghost goes as it is let go: back to its place, or into the row it was put on. */
export interface GhostLeaving {
  readonly _tag: "back" | "in";
  /** In the ghost's own coordinates, as `left` and `top` are. */
  readonly to: Rect;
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

/**
 * The bot the operator holds: its row or tile lifted off the roster, a little
 * larger, with the lift shadow, under the finger (`TeamDrag` moves it). Its
 * face is frightened while held (`teamMotion`); over a bot or a room it would
 * join, that face shows behind its own, as their room's faces will. Let go,
 * it goes back to its place, or shrinks into the row it was put on as its
 * relief plays, then is gone. Under reduced motion it does not lean or
 * travel: it fades.
 */
export function DragGhost({
  bot,
  shape,
  width,
  place,
  over,
  leaving,
  heldFace,
  onGone,
}: {
  readonly bot: Bot;
  readonly shape: DropShape;
  readonly width: number;
  readonly place: GhostPlace;
  readonly over: GhostOver | null;
  readonly leaving: GhostLeaving | null;
  readonly heldFace: RefObject<AvatarHandle | null>;
  readonly onGone: () => void;
}) {
  const reduced = useReducedMotion();
  const theme = useUniwind().theme === "dark" ? "dark" : "light";
  const size = AVATAR[shape];
  const partner = over !== null && over._tag !== "full" ? over.partner : null;
  const raised = useSharedValue(reduced ? 1 : 0);
  const shrink = useSharedValue(1);
  const shown = useSharedValue(1);
  const held = useSharedValue(1);

  // Picked up, it is frightened, and rises off the list.
  useEffect(() => {
    heldFace.current?.change(posed(teamMotion.held));
    if (!reduced) raised.set(withTiming(1, { duration: motion.fast }));
  }, [heldFace, raised, reduced]);

  // Over a bot or a room, it makes way for the face behind it.
  useEffect(() => {
    held.set(withTiming(partner === null ? 1 : roomAvatarShare, { duration: motion.fast }));
  }, [held, partner]);

  const gone = useEffectEvent(onGone);
  useEffect(() => {
    if (leaving === null) return;
    if (reduced) {
      shown.set(
        withTiming(0, { duration: motion.fast }, (done) => {
          "worklet";
          if (done === true) scheduleOnRN(gone);
        }),
      );
      return;
    }
    const goingIn = leaving._tag === "in";
    const x = goingIn ? leaving.to.x + 12 : leaving.to.x;
    const y = goingIn ? leaving.to.y + leaving.to.height / 2 - size / 2 : leaving.to.y;
    const duration = goingIn ? motion.state + 60 : motion.state;
    // The relief plays as it goes in.
    const delay = goingIn ? 120 : 0;
    const easing = goingIn ? Easing.bezier(0.5, 0, 0.75, 0) : Easing.bezier(0.2, 0.8, 0.2, 1);
    place.tilt.set(withTiming(0, { duration }));
    place.x.set(withDelay(delay, withTiming(x, { duration, easing })));
    place.y.set(withDelay(delay, withTiming(y, { duration, easing })));
    raised.set(withDelay(delay, withTiming(0, { duration, easing })));
    if (goingIn) shrink.set(withDelay(delay, withTiming(0.55, { duration, easing })));
    shown.set(
      withDelay(
        delay,
        withTiming(goingIn ? 0 : 1, { duration, easing }, (done) => {
          "worklet";
          if (done === true) scheduleOnRN(gone);
        }),
      ),
    );
  }, [leaving, reduced, place, raised, shrink, shown, size]);

  const moved = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [
      { translateX: place.x.get() },
      { translateY: place.y.get() },
      { rotate: `${place.tilt.get()}deg` },
      { scale: (1 + (lift.scale + 0.02 - 1) * raised.get()) * shrink.get() },
    ],
  }));
  const shadow = useAnimatedStyle(() => ({ opacity: raised.get() }));
  const heldScale = useAnimatedStyle(() => ({ transform: [{ scale: held.get() }] }));

  const face = (
    <View style={{ width: size, height: size }}>
      {partner !== null && (
        <View key={partner.id} className="absolute start-0 top-0">
          <BotAvatar
            avatar={partner.avatar}
            seed={partner.id}
            state="idle"
            size={Math.round(size * roomAvatarShare)}
            still
          />
        </View>
      )}
      <Animated.View
        className="absolute inset-0"
        style={[{ transformOrigin: "bottom right" }, heldScale]}
      >
        <LiveBotAvatar bot={bot} size={size} ref={heldFace} />
      </Animated.View>
    </View>
  );

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute start-0 top-0"
      style={[shape === "row" ? { width } : null, moved]}
    >
      <Animated.View
        pointerEvents="none"
        className="absolute inset-0 rounded-lg"
        style={[{ boxShadow: shadows.lift[theme] }, shadow]}
      />
      {shape === "row" ? (
        <View className="flex-row items-center gap-3 rounded-lg bg-background px-3 py-2">
          {face}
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
        <View className="items-center gap-1.5 rounded-lg bg-background p-2">
          {face}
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
  );
}
