// SPDX-License-Identifier: AGPL-3.0-or-later
import { reanimatedSpring, springs } from "@j3-bots/design-tokens";
import { ChevronRight } from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { AnimatedView } from "../conversation/animated.ts";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { Icon } from "./Icon.tsx";

/** The text fades in as its line opens and out as it closes; at once under reduced motion. */
const opening = FadeIn.duration(180);
const closing = FadeOut.duration(140);
const slide = reanimatedSpring(springs.slide);
/** The lines under it make room, and close up, on a spring. */
const making = LinearTransition.springify()
  .mass(slide.mass)
  .stiffness(slide.stiffness)
  .damping(slide.damping);
const pop = reanimatedSpring(springs.pop);

/** A line that opens to a text shown as it is, such as what was sent or a license. */
export function FoldedText({
  title,
  note = null,
  text,
}: {
  readonly title: string;
  /** What stands at the line's end, such as when it was. */
  readonly note?: string | null;
  readonly text: string;
}) {
  const [open, setOpen] = useState(false);
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.set(withSpring(open ? 1 : 0, pop));
  }, [open, turn]);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 90}deg` }] }));
  return (
    <AnimatedView layout={making}>
      <PressScale
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((was) => !was)}
        className="min-h-12 flex-row items-center gap-2"
      >
        <AnimatedView style={chevron}>
          <Icon icon={ChevronRight} size="sm" color="accent-muted-foreground" />
        </AnimatedView>
        <Text className="min-w-0 flex-1 text-sm text-foreground">{title}</Text>
        {note !== null && <Text className="text-xs text-muted-foreground">{note}</Text>}
      </PressScale>
      {open && (
        <AnimatedView entering={opening} exiting={closing}>
          <Text
            selectable
            className="mb-2 rounded-md bg-muted p-3 font-mono text-xs text-foreground"
          >
            {text}
          </Text>
        </AnimatedView>
      )}
    </AnimatedView>
  );
}
