// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FormationPhase } from "@j3-bots/client-runtime/presentation";
import type { Avatar } from "@j3-bots/contracts";
import {
  avatarBodyColor,
  avatarEye,
  motion,
  playAvatar,
  reanimatedSpring,
  resolveAvatar,
  roomPicture,
  teamMotion,
} from "@j3-bots/design-tokens";
import { type Ref, useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { useUniwind } from "uniwind";
import { useReducedMotion } from "../../motion.ts";
import {
  type AvatarEntrance,
  type AvatarGround,
  type AvatarHandle,
  RoomAvatar,
} from "../avatar/BotAvatar.tsx";

interface Member {
  readonly id: string;
  readonly avatar: Avatar;
}

/** How long after the faces are in they melt into the blob, in ms. */
const MELT_AFTER = 350;

/** How long the blob's eyes stay open between blinks, and how long a blink takes, in ms. */
const OPEN = 3200;
const BLINK = 160;

/**
 * Where a formed room's picture is: its faces, as any room's (`faces`);
 * melted into one blob while its team builds (`blob`); or split back out of
 * it once ready, with a ring and a greeting (`split`).
 */
type Showing = "faces" | "blob" | "split";

const popping = reanimatedSpring(teamMotion.picture.spring);

/**
 * A formed room's picture while its team builds and as it becomes ready
 * (decision 0188, `teamMotion.building`), as on the web: its faces melt into
 * one soft blob of their colors, which swirls slowly with a pair of eyes for
 * as long as the server says the team is building (`formationPhase`). Ready,
 * the blob splits back into the faces with a pop, a thin ring of their colors
 * grows out from it and fades, and the faces greet each other: a blink, a
 * look at the others, a bounce (`teamMotion.greet`). Then they rest. A picture
 * first shown ready is the room's own. Under reduced motion the blob stands
 * still and every change is a fade.
 */
export function FormationPicture({
  members,
  phase,
  size,
  ground = "background",
  entrance = false,
  hidden,
}: {
  readonly members: ReadonlyArray<Member>;
  readonly phase: FormationPhase;
  readonly size: number;
  readonly ground?: AvatarGround;
  readonly entrance?: false | AvatarEntrance;
  /** Members whose faces are still flying in from a drag: they melt once every one has landed. */
  readonly hidden?: ReadonlySet<string>;
}) {
  const reduced = useReducedMotion();
  const [showing, setShowing] = useState<Showing>("faces");
  // With an entrance, they melt once they have landed; one that does not play never lands.
  const [melting, setMelting] = useState(
    () => phase === "building" && (entrance === false || reduced),
  );
  const [awake, setAwake] = useState(false);
  const faces = useRef(new Map<string, AvatarHandle>());

  const landed = entrance === false ? undefined : entrance.landed;
  const melt = useEffectEvent(() => setMelting(true));
  useAnimatedReaction(
    () => landed?.get() === true,
    (now, before) => {
      if (now && before !== true) scheduleOnRN(melt);
    },
  );

  // Building, the faces melt into the blob once they are in; ready, a blob splits.
  if (phase === "building" && showing === "split") setShowing("faces");
  if (phase === "ready" && showing === "blob") setShowing("split");
  const arrived = hidden === undefined || members.every((member) => !hidden.has(member.id));
  useEffect(() => {
    if (phase !== "building" || !melting || !arrived) return;
    const later = setTimeout(() => setShowing("blob"), MELT_AFTER);
    return () => clearTimeout(later);
  }, [phase, melting, arrived]);

  // Split, they greet each other once they are out, and then rest.
  useEffect(() => {
    if (showing !== "split" || reduced) return;
    const wake = setTimeout(() => setAwake(true), teamMotion.picture.spring.duration * 0.6);
    return () => clearTimeout(wake);
  }, [showing, reduced]);
  const greet = useEffectEvent(() => {
    const picture = roomPicture(members.length);
    members.forEach((member, index) => {
      const slot = picture.faces[index];
      if (slot === undefined) return;
      // Each looks toward the others: across the picture's middle.
      const side = slot.x + slot.size / 2 < 0.5 ? 1 : -1;
      faces.current.get(member.id)?.change((sim) => {
        "worklet";
        return playAvatar(sim, teamMotion.greet, side);
      });
    });
  });
  useEffect(() => {
    if (!awake) return;
    // Their handles come with the faces that wake: the next frame has them.
    const now = requestAnimationFrame(greet);
    const last = teamMotion.greet.at(-1)?.until ?? 0;
    const rest = setTimeout(() => setAwake(false), last * 1000 + 300);
    return () => {
      cancelAnimationFrame(now);
      clearTimeout(rest);
    };
  }, [awake]);

  const faceRef =
    (id: string): Ref<AvatarHandle> =>
    (handle) => {
      if (handle === null) faces.current.delete(id);
      else faces.current.set(id, handle);
    };

  // The faces give way to the blob, and come back as it splits.
  const facesShown = useSharedValue(1);
  useEffect(() => {
    const duration = teamMotion.building.melt * 1000;
    facesShown.set(
      withTiming(showing === "blob" ? 0 : 1, { duration: showing === "blob" ? duration : 0 }),
    );
  }, [showing, facesShown]);
  const facesStyle = useAnimatedStyle(() => ({
    opacity: facesShown.get(),
    transform: [{ scale: reduced ? 1 : 0.5 + 0.5 * facesShown.get() }],
  }));

  return (
    <View style={{ width: size, height: size }}>
      {showing === "split" && !reduced && <Ring members={members} size={size} />}
      <Animated.View className="absolute inset-0" style={facesStyle}>
        <RoomAvatar
          key={showing === "split" ? "split" : "faces"}
          members={members}
          size={size}
          ground={ground}
          split={showing === "split"}
          awake={awake}
          faceRef={faceRef}
          entrance={entrance === false || showing !== "faces" ? false : entrance}
          {...(hidden === undefined ? {} : { hidden })}
        />
      </Animated.View>
      {(showing === "blob" || showing === "split") && (
        <Blob members={members} size={size} gone={showing === "split"} />
      )}
    </View>
  );
}

/** The members' body colors, in the room's order. */
function useColors(members: ReadonlyArray<Member>): ReadonlyArray<string> {
  const theme = useUniwind().theme === "dark" ? "dark" : "light";
  return members.map((member) => avatarBodyColor(resolveAvatar(member.avatar).color, theme, false));
}

/** The wedge of a circle of radius `r` about (`r`, `r`) from `from` to `to`, in degrees clockwise from the top. */
function wedge(r: number, from: number, to: number): string {
  const point = (angle: number) => {
    const turn = ((angle - 90) * Math.PI) / 180;
    return `${(r + r * Math.cos(turn)).toFixed(2)} ${(r + r * Math.sin(turn)).toFixed(2)}`;
  };
  return `M ${r} ${r} L ${point(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${point(to)} Z`;
}

/**
 * The building team: one blob of its members' colors, a part for each, so
 * two of close colors still read as two, slowly swirling under a light that
 * stays put, with a pair of eyes that blink now and then. It grows in as the
 * faces melt into it and, once `gone`, swells a little as it fades.
 */
function Blob({
  members,
  size,
  gone,
}: {
  readonly members: ReadonlyArray<Member>;
  readonly size: number;
  readonly gone: boolean;
}) {
  const reduced = useReducedMotion();
  const colors = useColors(members);
  const turn = useSharedValue(0);
  const there = useSharedValue(0);
  const lid = useSharedValue(1);
  useEffect(() => {
    if (gone) {
      there.set(withTiming(2, { duration: motion.state }));
      return;
    }
    there.set(reduced ? withTiming(1, { duration: motion.fast }) : withSpring(1, popping));
  }, [gone, reduced, there]);
  useEffect(() => {
    if (reduced) return;
    turn.set(
      withRepeat(
        withTiming(360, { duration: teamMotion.building.swirl * 1000, easing: Easing.linear }),
        -1,
      ),
    );
    lid.set(
      withRepeat(
        withSequence(
          withDelay(OPEN, withTiming(0.1, { duration: BLINK / 2 })),
          withTiming(1, { duration: BLINK / 2 }),
        ),
        -1,
      ),
    );
    return () => {
      cancelAnimation(turn);
      cancelAnimation(lid);
    };
  }, [reduced, turn, lid]);
  // In, it grows from the middle; gone, it swells and fades.
  const shown = useAnimatedStyle(() => {
    const at = there.get();
    const coming = Math.min(1, at);
    return {
      opacity: at <= 1 ? coming : 2 - at,
      transform: [{ scale: reduced ? 1 : at <= 1 ? 0.6 + 0.4 * coming : 1 + 0.12 * (at - 1) }],
    };
  });
  const swirl = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));
  const blink = useAnimatedStyle(() => ({ transform: [{ scaleY: lid.get() }] }));

  const side = size * 0.92;
  const half = side / 2;
  const eye = side * 0.22;
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute items-center justify-center"
      style={[
        { left: (size - side) / 2, top: (size - side) / 2, width: side, height: side },
        shown,
      ]}
    >
      <Animated.View className="absolute inset-0" style={swirl}>
        <Svg width={side} height={side}>
          <Circle cx={half} cy={half} r={half} fill={colors[0] ?? "transparent"} />
          {colors.length > 1 &&
            colors.map((color, index) => {
              const part = 360 / colors.length;
              return (
                <Path
                  key={`${color}-${members[index]?.id ?? index}`}
                  d={wedge(half, index * part, (index + 1) * part)}
                  fill={color}
                />
              );
            })}
        </Svg>
      </Animated.View>
      {/* The light stays where it is as the colors turn under it, so the turning reads. */}
      <Svg width={side} height={side} style={{ position: "absolute" }}>
        <Defs>
          <RadialGradient id="blob-light" cx="0.32" cy="0.26" r="0.42">
            <Stop offset="0" stopColor="#fff" stopOpacity={0.35} />
            <Stop offset="1" stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="blob-shade" cx="0.7" cy="0.85" r="0.55">
            <Stop offset="0" stopColor="#000" stopOpacity={0.14} />
            <Stop offset="1" stopColor="#000" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={half} cy={half} r={half} fill="url(#blob-shade)" />
        <Circle cx={half} cy={half} r={half} fill="url(#blob-light)" />
      </Svg>
      <View className="flex-row" style={{ gap: eye * 0.5, marginTop: -side * 0.08 }}>
        {[0, 1].map((index) => (
          <Animated.View
            key={index}
            className="items-center justify-center rounded-pill"
            style={[{ width: eye, height: eye, backgroundColor: avatarEye.lens }, blink]}
          >
            <View
              className="rounded-pill"
              style={{ width: eye * 0.52, height: eye * 0.52, backgroundColor: avatarEye.pupil }}
            />
          </Animated.View>
        ))}
      </View>
    </Animated.View>
  );
}

/** The pop as the blob splits: a thin ring of the members' colors that grows outward and fades. */
function Ring({
  members,
  size,
}: {
  readonly members: ReadonlyArray<Member>;
  readonly size: number;
}) {
  const colors = useColors(members);
  const { from, to, seconds } = teamMotion.building.ring;
  const grown = useSharedValue(0);
  useEffect(() => {
    grown.set(withTiming(1, { duration: seconds * 1000, easing: Easing.out(Easing.cubic) }));
  }, [grown, seconds]);
  const style = useAnimatedStyle(() => ({
    opacity: 1 - grown.get(),
    transform: [{ scale: from + (to - from) * grown.get() }],
  }));
  const half = size / 2;
  return (
    <Animated.View pointerEvents="none" className="absolute inset-0" style={style}>
      <Svg width={size} height={size}>
        <Defs>
          <LinearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
            {colors.map((color, index) => (
              <Stop
                key={`${color}-${members[index]?.id ?? index}`}
                offset={colors.length < 2 ? 0 : index / (colors.length - 1)}
                stopColor={color}
              />
            ))}
          </LinearGradient>
        </Defs>
        <Circle
          cx={half}
          cy={half}
          r={half - 1}
          fill="none"
          stroke="url(#ring)"
          strokeWidth={1.5}
        />
      </Svg>
    </Animated.View>
  );
}
