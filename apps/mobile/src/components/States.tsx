// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { appear, useReducedMotion } from "../motion.ts";
import { Text, displaySpacing } from "../text.tsx";
import { Icon, type IconGlyph } from "./Icon.tsx";

/** The quiet mark over an empty or stopped state: an icon on a `muted` disc that arrives in place. */
export function StateMark(props: { readonly icon: IconGlyph }) {
  return (
    <Animated.View
      entering={appear}
      className="size-14 items-center justify-center rounded-pill bg-muted"
    >
      <Icon icon={props.icon} size="xl" color="accent-muted-foreground" />
    </Animated.View>
  );
}

/** What stands over an empty state: a drawing in the quiet disc, or a picture of who it is about. */
type EmptyMark =
  | { readonly icon: IconGlyph; readonly picture?: never }
  | { readonly picture: ReactNode; readonly icon?: never };

/**
 * A screen with nothing in it yet, or nothing left, as on the web: its mark
 * (a drawing in the quiet disc, or the bots it is about), a short title that
 * says what is empty, at most one sentence on what fills it, and at most one
 * thing to do about it, centred in the room the screen leaves. A part of a
 * screen that has nothing to list says so in one `Quiet` sentence instead.
 */
export function EmptyState({
  title,
  body,
  action,
  ...mark
}: EmptyMark & {
  readonly title: string;
  readonly body?: string;
  /** The one thing to do about it. */
  readonly action?: ReactNode;
}) {
  return (
    <View className="flex-1 items-center justify-center gap-4 px-5 py-10">
      {mark.icon === undefined ? mark.picture : <StateMark icon={mark.icon} />}
      <View className="max-w-80 items-center gap-1">
        <Text
          accessibilityRole="header"
          face="display"
          className="text-center text-xl text-foreground"
          style={{ letterSpacing: displaySpacing(20) }}
        >
          {title}
        </Text>
        {body !== undefined && (
          <Text className="text-center text-sm text-muted-foreground">{body}</Text>
        )}
      </View>
      {action}
    </View>
  );
}

/**
 * Three dots that pulse in turn, as on the web: something is under way and
 * will take a moment. `small` sits beside a line of small text, as a bot's
 * work does.
 */
export function Working({ small = false }: { readonly small?: boolean }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={`flex-row items-center ${small ? "gap-0.75" : "gap-1.5"}`}
    >
      {[0, 1, 2].map((dot) => (
        <Dot key={dot} delay={dot * 160} small={small} />
      ))}
    </View>
  );
}

/** One of the dots: up to full in 480 ms, back down in 480, still for 240. Reduced motion keeps it full. */
function Dot(props: { readonly delay: number; readonly small: boolean }) {
  const reduced = useReducedMotion();
  const lit = useSharedValue(1);
  useEffect(() => {
    if (reduced) {
      lit.set(1);
      return;
    }
    lit.set(0);
    lit.set(
      withDelay(
        props.delay,
        withRepeat(
          withSequence(
            withTiming(1, { duration: 480 }),
            withTiming(0, { duration: 480 }),
            withTiming(0, { duration: 240 }),
          ),
          -1,
        ),
      ),
    );
    return () => cancelAnimation(lit);
  }, [reduced, lit, props.delay]);
  const pulse = useAnimatedStyle(() => ({
    opacity: 0.3 + 0.7 * lit.get(),
    transform: [{ scale: 0.8 + 0.2 * lit.get() }],
  }));
  return (
    <Animated.View
      className={`${props.small ? "size-1" : "size-1.5"} rounded-pill bg-muted-foreground`}
      style={pulse}
    />
  );
}
