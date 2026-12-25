// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AndroidSettingId } from "@j3-bots/client-runtime/settings/android";
import { layout, motion } from "@j3-bots/design-tokens";
import { useNavigation } from "@react-navigation/native";
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { AccessibilityInfo, type HostInstance, ScrollView, View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FocusTarget } from "../components/focusTarget.ts";
import { useReducedMotionSetting } from "../motion.ts";
import type { Navigation } from "../navigation.tsx";

/** The setting a page was opened for, which its row hands itself to. */
interface FoundSetting {
  readonly setting: AndroidSettingId;
  /** The row is laid out: `row` is what to bring into view, `target` what a screen reader lands on. */
  readonly show: (row: HostInstance, target: HostInstance) => void;
}

const Found = createContext<FoundSetting | null>(null);

/**
 * A page of Settings, which scrolls. Opened for one `setting`, it brings that
 * row to the middle and keeps it there while what is over it is still being
 * read, until the person touches the page; a screen reader lands on the row
 * once the page is in.
 */
export function SettingsScroll({
  setting,
  children,
}: {
  readonly setting: AndroidSettingId | undefined;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Navigation>();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const height = useRef(0);
  const row = useRef<HostInstance>(null);
  const target = useRef<HostInstance>(null);
  const touched = useRef(false);
  const open = useRef(false);

  const frame = useRef<number>(undefined);
  const bring = useCallback(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    // React Native scrolls before it mounts what was laid out with it, so asked
    // now it would stop at the old end of a page that just grew.
    frame.current = requestAnimationFrame(() => {
      if (touched.current || row.current === null || content.current === null) return;
      row.current.measureLayout(content.current, (_x, y, _width, tall) => {
        scroll.current?.scrollTo({
          // A row taller than the page starts at its top.
          y: y - Math.max(0, (height.current - tall) / 2),
          animated: false,
        });
      });
    });
  }, []);

  const land = useCallback(() => {
    if (!open.current || target.current === null) return;
    AccessibilityInfo.sendAccessibilityEvent(target.current, "focus");
    target.current = null;
  }, []);

  // While the screen is coming in, the system puts a screen reader's focus at its top.
  useEffect(
    () =>
      navigation.addListener("transitionEnd", () => {
        open.current = true;
        land();
      }),
    [navigation, land],
  );

  const found = useMemo<FoundSetting | null>(
    () =>
      setting === undefined
        ? null
        : {
            setting,
            show: (shown, lands) => {
              if (row.current === null) target.current = lands;
              row.current = shown;
              bring();
              land();
            },
          },
    [setting, bring, land],
  );

  return (
    <ScrollView
      ref={scroll}
      className="flex-1 bg-background"
      keyboardShouldPersistTaps="handled"
      onTouchStart={() => {
        touched.current = true;
      }}
      onLayout={(event) => {
        height.current = event.nativeEvent.layout.height;
        bring();
      }}
      onContentSizeChange={bring}
      contentContainerStyle={{
        width: "100%",
        maxWidth: layout.textColumn,
        alignSelf: "center",
        paddingBottom: insets.bottom + 24,
      }}
    >
      <View ref={content} collapsable={false}>
        <Found value={found}>{children}</Found>
      </View>
    </ScrollView>
  );
}

/** How long the fill stays before it goes: past the page's own way in. */
const FILL_HELD = 900;

/**
 * Where a setting is on its page, for the search to find it. A `section` has
 * the page's margins inside it; anything else is a row in one.
 */
export function SettingAnchor({
  setting,
  section = false,
  children,
}: {
  readonly setting: AndroidSettingId | ReadonlyArray<AndroidSettingId>;
  readonly section?: boolean;
  readonly children: ReactNode;
}) {
  const found = use(Found);
  const here =
    found !== null &&
    (typeof setting === "string" ? setting === found.setting : setting.includes(found.setting));
  return here ? (
    <FoundRow show={found.show} section={section}>
      {children}
    </FoundRow>
  ) : (
    children
  );
}

/** The setting found: a quiet fill behind it, there at once, that fades. Reduced motion takes it away without fading. */
function FoundRow({
  show,
  section,
  children,
}: {
  readonly show: FoundSetting["show"];
  readonly section: boolean;
  readonly children: ReactNode;
}) {
  const row = useRef<ComponentRef<typeof View>>(null);
  const named = useRef<HostInstance>(null);
  // Refs are given in the order things are on the page, and the first names the setting.
  const keepFirst = useCallback((node: HostInstance | null) => {
    if (node !== null) named.current ??= node;
  }, []);
  const reduced = useReducedMotionSetting();
  const filled = useSharedValue(1);
  useEffect(() => {
    if (reduced === null) return;
    filled.set(
      withDelay(
        FILL_HELD,
        withTiming(0, {
          duration: reduced ? 0 : 3 * motion.slow,
          reduceMotion: ReduceMotion.Never,
        }),
        ReduceMotion.Never,
      ),
    );
  }, [reduced, filled]);
  const fill = useAnimatedStyle(() => ({ opacity: filled.get() }));
  return (
    <View
      ref={row}
      collapsable={false}
      className={section ? "" : "gap-2"}
      onLayout={() => {
        if (row.current !== null) show(row.current, named.current ?? row.current);
      }}
    >
      <Animated.View
        pointerEvents="none"
        style={fill}
        className={`absolute rounded-lg bg-muted ${section ? "inset-x-2 top-3 -bottom-3" : "-inset-x-3 -inset-y-2"}`}
      />
      <FocusTarget value={keepFirst}>{children}</FocusTarget>
    </View>
  );
}
