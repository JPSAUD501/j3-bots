// SPDX-License-Identifier: AGPL-3.0-or-later
import type { UndoOffer } from "@j3-bots/client-runtime/teamDrag";
import { motion, reanimatedSpring, springs } from "@j3-bots/design-tokens";
import { useEffect, useEffectEvent } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  FadeOutDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "../../i18n.ts";
import { useReducedMotion } from "../../motion.ts";
import { PressScale } from "../../press.tsx";
import { Text } from "../../text.tsx";
import { OVERLAY_ELEVATION } from "../../theme.ts";

const pop = reanimatedSpring(springs.pop);

/** What Undo takes back: a drop that did something. */
type Undoable = Exclude<UndoOffer, { readonly _tag: "failed" }>;

/** Under the bar, the time Undo has left, running out from the end to the start. */
function TimeLeft({ undoFor }: { readonly undoFor: number }) {
  const reduced = useReducedMotion();
  const left = useSharedValue(1);
  useEffect(() => {
    if (!reduced) left.set(withTiming(0, { duration: undoFor, easing: Easing.linear }));
  }, [left, reduced, undoFor]);
  const shown = useAnimatedStyle(() => ({ transform: [{ scaleX: left.get() }] }));
  return (
    <Animated.View
      className="absolute inset-x-0 bottom-0 h-0.5 bg-background/40"
      style={[{ transformOrigin: "left" }, shown]}
    />
  );
}

/**
 * A bar at the bottom of the roster that says what the drop did, with Undo
 * while there is time, its time running out as a line under it. It goes by
 * itself. `TeamDrag` announces it; the bar is not read again.
 */
export function TeamUndo({
  offer,
  undoFor,
  onUndo,
  onDone,
}: {
  readonly offer: UndoOffer | null;
  /** How long Undo is offered, in ms: less than the server waits before it wakes the bots. */
  readonly undoFor: number;
  readonly onUndo: (offer: Undoable) => void;
  readonly onDone: () => void;
}) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const done = useEffectEvent(onDone);
  useEffect(() => {
    if (offer === null) return;
    const timer = setTimeout(done, undoFor);
    return () => clearTimeout(timer);
  }, [offer, undoFor]);
  if (offer === null) return null;
  return (
    <Animated.View
      key={offer._tag === "failed" ? offer.text : offer.id}
      entering={FadeInDown.springify().mass(pop.mass).stiffness(pop.stiffness).damping(pop.damping)}
      exiting={FadeOutDown.duration(motion.state)}
      pointerEvents="box-none"
      className="absolute inset-x-4 items-center"
      style={{ bottom: insets.bottom + 16 }}
    >
      <View
        className="max-w-sm flex-row items-center gap-3 overflow-hidden rounded-lg bg-foreground py-1.5 ps-4 pe-1.5"
        style={{ elevation: OVERLAY_ELEVATION }}
        accessibilityElementsHidden={offer._tag === "failed"}
        importantForAccessibility={offer._tag === "failed" ? "no-hide-descendants" : "auto"}
      >
        <Text
          className="min-w-0 flex-1 py-1.5 text-sm text-background"
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {offer.text}
        </Text>
        {offer._tag !== "failed" && (
          <>
            <PressScale
              accessibilityRole="button"
              accessibilityLabel={`${t("teamDrag.undo")}: ${offer.text}`}
              onPress={() => onUndo(offer)}
              className="min-h-11 justify-center rounded-md px-3 active:bg-background/15"
            >
              <Text className="text-sm font-semibold text-background">{t("teamDrag.undo")}</Text>
            </PressScale>
            <TimeLeft undoFor={undoFor} />
          </>
        )}
      </View>
    </Animated.View>
  );
}
