// SPDX-License-Identifier: AGPL-3.0-or-later
import { type DeliveryTicks as Ticks, deliveryTicksLabel } from "@j3-bots/client-runtime/wording";
import {
  deliveryTicksArt as art,
  easeOutCurve,
  motion,
  tickMutedOpacity,
} from "@j3-bots/design-tokens";
import { useEffect, useEffectEvent, useRef } from "react";
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { useReducedMotion } from "../motion.ts";
import { usePresentation } from "../presentation.tsx";
import { useColor } from "../theme.ts";

const AnimatedPath = Animated.createAnimatedComponent(Path);

const ease = Easing.bezier(...easeOutCurve);

/**
 * How far the operator's message got, as a messaging app's ticks (decision
 * 0182), in `color`, an `accent-` utility: a clock, one tick, two, and two at
 * full strength once read. A change as it happens draws the tick it adds and
 * brightens them as they are read; one the message mounts with plays
 * nothing, and under reduced motion neither does a change. In a room they
 * stand for every member the message woke (`room`), which their name says.
 */
export function DeliveryTicks({
  ticks,
  room,
  color,
}: {
  readonly ticks: Ticks;
  readonly room: boolean;
  readonly color: string;
}) {
  const { i18n } = usePresentation();
  const ink = useColor(color);
  const reduced = useReducedMotion();
  const two = ticks === "received" || ticks === "read";
  // How much of each tick is drawn, and how strong they are: still at what they show.
  const first = useSharedValue(ticks === "sending" ? 0 : 1);
  const second = useSharedValue(two ? 1 : 0);
  const strength = useSharedValue(ticks === "read" ? 1 : tickMutedOpacity);
  const shown = useRef(ticks);
  const follow = useEffectEvent((next: Ticks) => {
    const before = shown.current;
    shown.current = next;
    if (before === next) return;
    const to = (value: number, duration: number) =>
      reduced ? value : withTiming(value, { duration, easing: ease });
    first.set(to(next === "sending" ? 0 : 1, motion.slow));
    second.set(to(next === "received" || next === "read" ? 1 : 0, motion.slow));
    strength.set(to(next === "read" ? 1 : tickMutedOpacity, motion.state));
  });
  useEffect(() => follow(ticks), [ticks]);
  // Each tick is one dash of its own length, with a gap a little longer, so a tick drawn in from
  // nothing shows no round end before it starts.
  const firstProps = useAnimatedProps(() => ({
    strokeDashoffset: (art.first.length + 1) * (1 - first.get()),
  }));
  const secondProps = useAnimatedProps(() => ({
    strokeDashoffset: (art.second.length + 1) * (1 - second.get()),
  }));
  const style = useAnimatedStyle(() => ({ opacity: strength.get() }));
  const stroke = {
    stroke: ink,
    strokeWidth: art.stroke,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    fill: "none",
  } as const;
  return (
    <Animated.View
      accessible
      accessibilityRole="image"
      accessibilityLabel={deliveryTicksLabel(ticks, room, i18n)}
      style={style}
    >
      <Svg width={art.width} height={art.height} viewBox={`0 0 ${art.width} ${art.height}`}>
        {ticks === "sending" ? (
          <>
            <Circle cx={art.clock.cx} cy={art.clock.cy} r={art.clock.r} {...stroke} />
            <Path d={art.clock.hands} {...stroke} />
          </>
        ) : (
          <>
            <AnimatedPath
              d={art.first.d}
              strokeDasharray={[art.first.length, art.first.length + 2]}
              animatedProps={firstProps}
              {...stroke}
            />
            {two && (
              <AnimatedPath
                d={art.second.d}
                strokeDasharray={[art.second.length, art.second.length + 2]}
                animatedProps={secondProps}
                {...stroke}
              />
            )}
          </>
        )}
      </Svg>
    </Animated.View>
  );
}
