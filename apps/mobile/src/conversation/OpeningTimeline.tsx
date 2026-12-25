// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type OpeningBubble,
  openingShape,
  type OpeningVoices,
} from "@j3-bots/client-runtime/presentation";
import { SHAPE_HOLD, useTimelineOpening } from "@j3-bots/client-runtime/react";
import { layout, motion, reanimatedSpring, springs } from "@j3-bots/design-tokens";
import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "../i18n.ts";
import { useBreathing } from "../motion.ts";
import { Text } from "../text.tsx";
import { AnimatedView } from "./animated.ts";
import { speakerGutter } from "./Speaker.tsx";

const FACE = layout.speakerFace.touch;
const soft = reanimatedSpring(springs.soft);

/**
 * How a conversation opens (`useTimelineOpening`): what it holds, `children`,
 * fades up a few px into place as it is drawn, and one that takes a moment to
 * read shows the shape of its bubbles until then, at the end where its rows
 * will be. A message sent meanwhile is one of those rows already, so it shows
 * at once, with the shape over it. What is read then takes its place around it
 * as the shape fades out, without the motion, which would move that message
 * too. What holds the rows stays mounted all along, and what stands under
 * them, as the composer does, is no part of it. Mount one per conversation.
 */
export function OpeningTimeline({
  read,
  voices,
  bottom,
  sent = 0,
  children,
}: {
  readonly read: boolean;
  readonly voices: OpeningVoices;
  /** What stands over its end, such as the composer, which the last bubble keeps clear of. */
  readonly bottom: number;
  /** How tall what was sent before it is read is, which `children` show; 0 for nothing. */
  readonly sent?: number;
  readonly children: ReactNode;
}) {
  const opening = useTimelineOpening(read);
  const opened = opening === "giving-way" || opening === "open";
  // Reanimated settles both at once where the system asks for reduced motion.
  const settled = useSharedValue(0);
  const holdsSent = sent > 0;
  useEffect(() => {
    if (opened) settled.set(withSpring(1, soft));
    else settled.set(holdsSent ? 1 : 0);
  }, [opened, holdsSent, settled]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, settled.get()),
    transform: [{ translateY: 6 * (1 - settled.get()) }],
  }));
  return (
    <>
      <AnimatedView style={style} className="flex-1">
        {children}
      </AnimatedView>
      {opening !== "open" && (
        <Unread leaving={opening === "giving-way"} bottom={bottom} sent={sent}>
          {opening !== "blank" && <Shape voices={voices} spoken={opening === "shape"} />}
        </Unread>
      )}
    </>
  );
}

/**
 * What shows until the conversation is read, over the end where its rows will
 * be, and over those sent meanwhile. It rides on the keyboard, as that end
 * does. Nothing in it takes a touch, so the rows sent scroll and answer under it.
 */
function Unread({
  leaving,
  bottom,
  sent,
  children,
}: {
  readonly leaving: boolean;
  readonly bottom: number;
  readonly sent: number;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const shown = useSharedValue(1);
  useEffect(() => {
    if (leaving) shown.set(withDelay(SHAPE_HOLD, withTiming(0, { duration: motion.state })));
  }, [leaving, shown]);
  const fading = useAnimatedStyle(() => ({ opacity: shown.get() }));
  // It rises to make room for each message sent, and stays there as it leaves.
  const lift = useSharedValue(sent);
  useEffect(() => {
    if (!leaving) lift.set(withSpring(sent, soft));
  }, [leaving, sent, lift]);
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.get() }] }));
  return (
    <AnimatedView
      pointerEvents="none"
      importantForAccessibility={leaving ? "no-hide-descendants" : "auto"}
      style={fading}
      // Its own bounds, so what the keyboard moves up goes under the header, not over it.
      className="absolute inset-0 overflow-hidden"
    >
      <KeyboardStickyView
        offset={{ closed: 0, opened: insets.bottom }}
        style={{
          position: "absolute",
          top: 0,
          start: 0,
          end: 0,
          bottom,
          justifyContent: "flex-end",
        }}
      >
        <AnimatedView style={lifted}>{children}</AnimatedView>
      </KeyboardStickyView>
    </AnimatedView>
  );
}

/** The shape of a conversation's last bubbles. */
function Shape({
  voices,
  spoken,
}: {
  readonly voices: OpeningVoices;
  /** A screen reader is told that it is loading. */
  readonly spoken: boolean;
}) {
  const { t } = useI18n();
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.set(withTiming(1, { duration: motion.state }));
  }, [shown]);
  const fading = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const breathing = useBreathing();
  return (
    // The fade and the breathing each own a view, so neither overrides the other's opacity.
    <AnimatedView accessible={spoken} accessibilityLabel={t("details.loading")} style={fading}>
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
