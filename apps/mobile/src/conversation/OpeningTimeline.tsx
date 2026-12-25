// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type OpeningBubble,
  openingShape,
  type OpeningVoices,
  type TimelineItem,
} from "@j3-bots/client-runtime/presentation";
import { SHAPE_HOLD, useTimelineOpening } from "@j3-bots/client-runtime/react";
import { layout, motion, reanimatedSpring, springs } from "@j3-bots/design-tokens";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import {
  LinearTransition,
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

/** The shape makes room for a message sent under it. */
const rising = LinearTransition.springify()
  .mass(soft.mass)
  .stiffness(soft.stiffness)
  .damping(soft.damping);

/** Messages sent before the conversation is read, and what draws one. */
interface SentMeanwhile {
  readonly rows: ReadonlyArray<TimelineItem>;
  readonly draw: (row: { readonly item: TimelineItem; readonly index: number }) => ReactNode;
}

/**
 * How a conversation opens (`useTimelineOpening`): what it holds, `children`,
 * fades up a few px into place as it is drawn, and one that takes a moment to
 * read shows the shape of its bubbles until then, at the end where its rows
 * will be. A message `sent` meanwhile stands under the shape, and goes with it
 * once the same message shows in its place among the rows. What holds the rows
 * stays mounted all along, and what stands under them, as the composer does,
 * is no part of it. Mount one per conversation.
 */
export function OpeningTimeline({
  read,
  voices,
  bottom,
  sent,
  children,
}: {
  readonly read: boolean;
  readonly voices: OpeningVoices;
  /** What stands over its end, such as the composer, which the last bubble keeps clear of. */
  readonly bottom: number;
  /** The conversation's rows, which are what was sent until it is read. Left out where nothing is. */
  readonly sent?: SentMeanwhile;
  readonly children: ReactNode;
}) {
  const opening = useTimelineOpening(read);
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
  // What was sent, as it stood when the conversation was read.
  const [meanwhile, setMeanwhile] = useState(sent?.rows);
  if (!read && meanwhile !== sent?.rows) setMeanwhile(sent?.rows);
  return (
    <>
      <AnimatedView style={style} className="flex-1">
        {children}
      </AnimatedView>
      {opening !== "open" && (
        <Unread leaving={opening === "giving-way"} bottom={bottom}>
          {opening !== "blank" && <Shape voices={voices} spoken={opening === "shape"} />}
          {meanwhile?.map((item, index) => (
            <Fragment key={item.key}>{sent?.draw({ item, index })}</Fragment>
          ))}
        </Unread>
      )}
    </>
  );
}

/**
 * What shows until the conversation is read, over the end where its rows will
 * be. It rides on the keyboard, as that end does.
 */
function Unread({
  leaving,
  bottom,
  children,
}: {
  readonly leaving: boolean;
  readonly bottom: number;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const shown = useSharedValue(1);
  useEffect(() => {
    if (leaving) shown.set(withDelay(SHAPE_HOLD, withTiming(0, { duration: motion.state })));
  }, [leaving, shown]);
  const fading = useAnimatedStyle(() => ({ opacity: shown.get() }));
  return (
    <AnimatedView
      pointerEvents={leaving ? "none" : "box-none"}
      importantForAccessibility={leaving ? "no-hide-descendants" : "auto"}
      style={fading}
      // Its own bounds, so what the keyboard moves up goes under the header, not over it.
      className="absolute inset-0 overflow-hidden"
    >
      <KeyboardStickyView
        offset={{ closed: 0, opened: insets.bottom }}
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: 0,
          start: 0,
          end: 0,
          bottom,
          justifyContent: "flex-end",
        }}
      >
        {children}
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
    <AnimatedView
      layout={rising}
      accessible={spoken}
      accessibilityLabel={t("details.loading")}
      pointerEvents="none"
      style={fading}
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
