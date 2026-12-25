// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type OpeningBubble,
  openingShape,
  type OpeningVoices,
} from "@j3-bots/client-runtime/presentation";
import { useTimelineOpening } from "@j3-bots/client-runtime/react";
import { layout, motion, reanimatedSpring, springs } from "@j3-bots/design-tokens";
import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useI18n } from "../i18n.ts";
import { useBreathing } from "../motion.ts";
import { Text } from "../text.tsx";
import { AnimatedView } from "./animated.ts";
import { speakerGutter } from "./Speaker.tsx";

const FACE = layout.speakerFace.touch;
const soft = reanimatedSpring(springs.soft);

/**
 * How a conversation opens (`useTimelineOpening`): what it holds, `children`,
 * fades up a few px into place as its rows are drawn, and one that takes a
 * moment to read shows the shape of its bubbles until then, at the end where
 * its rows will be. What holds the rows stays mounted all along, and what
 * stands under them, as the composer does, is no part of it. Mount one per
 * conversation.
 */
export function OpeningTimeline({
  read,
  rows,
  voices,
  bottom,
  children,
}: {
  readonly read: boolean;
  readonly rows: number;
  readonly voices: OpeningVoices;
  /** What stands over its end, such as the composer, which the last bubble keeps clear of. */
  readonly bottom: number;
  readonly children: ReactNode;
}) {
  const opening = useTimelineOpening({ read, rows });
  const opened = opening === "giving-way" || opening === "open";
  // Reanimated settles both at once where the system asks for reduced motion.
  const settled = useSharedValue(0);
  useEffect(() => {
    if (opened) settled.set(withSpring(1, soft));
  }, [opened, settled]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, settled.get()),
    transform: [{ translateY: 6 * (1 - settled.get()) }],
  }));
  return (
    <>
      <AnimatedView style={style} className="flex-1">
        {children}
      </AnimatedView>
      {(opening === "shape" || opening === "giving-way") && (
        <Shape voices={voices} bottom={bottom} leaving={opening === "giving-way"} />
      )}
    </>
  );
}

/** The shape of a conversation's last bubbles, over the end where they will be. */
function Shape({
  voices,
  bottom,
  leaving,
}: {
  readonly voices: OpeningVoices;
  readonly bottom: number;
  readonly leaving: boolean;
}) {
  const { t } = useI18n();
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.set(withTiming(leaving ? 0 : 1, { duration: motion.state }));
  }, [leaving, shown]);
  const fading = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const breathing = useBreathing();
  return (
    // The fades and the breathing each own a view, so neither overrides the other's opacity.
    <AnimatedView
      accessible={!leaving}
      accessibilityLabel={t("details.loading")}
      importantForAccessibility={leaving ? "no-hide-descendants" : "yes"}
      pointerEvents="none"
      style={[
        { position: "absolute", top: 0, start: 0, end: 0, bottom, justifyContent: "flex-end" },
        fading,
      ]}
      className="overflow-hidden"
    >
      <AnimatedView
        style={[{ maxWidth: layout.textColumn }, breathing]}
        className="w-full self-center px-4"
      >
        {openingShape(voices).map((bubble, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- the shape never changes
          <ShapeBubble key={index} bubble={bubble} faces={voices !== "bot"} />
        ))}
      </AnimatedView>
    </AnimatedView>
  );
}

function ShapeBubble({
  bubble: { own, lines, width, last },
  faces,
}: {
  readonly bubble: OpeningBubble;
  /** Several bots speak, so each one's face is beside the last bubble of its run. */
  readonly faces: boolean;
}) {
  const { bubbleMax, bubbleShare } = layout.entryWidth;
  const beside = faces && !own;
  return (
    <View
      className={`mt-2 ${own ? "items-end" : "items-start"}`}
      style={beside ? { paddingStart: speakerGutter } : undefined}
    >
      {beside && last && (
        <View
          className="absolute start-0 bottom-0 rounded-pill bg-muted"
          style={{ width: FACE, height: FACE }}
        />
      )}
      <View
        className={`rounded-bubble bg-muted px-3 py-2 ${own ? "rounded-br-sm" : "rounded-bl-sm"}`}
        style={{ width: `${width * bubbleShare}%`, maxWidth: (bubbleMax * width) / 100 }}
      >
        {/* As tall as its lines of text are at the size the phone shows text. */}
        <Text className="text-lg opacity-0">
          {Array.from({ length: lines }, () => " ").join("\n")}
        </Text>
      </View>
    </View>
  );
}
