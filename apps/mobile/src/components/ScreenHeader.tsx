// SPDX-License-Identifier: AGPL-3.0-or-later
import type { NativeStackHeaderProps } from "@react-navigation/native-stack";
import { ChevronLeft } from "lucide-react-native";
import type { ComponentRef, ReactNode, Ref } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "../i18n.ts";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { Icon, type IconGlyph } from "./Icon.tsx";

/**
 * The bar across the top of every screen, as the web's pane bar: 56 dp over
 * a hairline, under the status bar. Back, when there is somewhere to go back
 * to; the screen's name at the conversation name's size and weight, with a
 * picture before it (a bot's face, two bots' faces) and one quiet line under
 * it when it has them; and the screen's own actions at its end, round
 * buttons of the touch target's size (`HeaderButton`). `body` takes the
 * place of the name and its line where they do more than name the screen, as
 * a conversation's, which opens the details.
 */
export function ScreenHeader(props: {
  readonly title?: string;
  readonly subtitle?: string | null;
  readonly picture?: ReactNode;
  /** Null where there is nowhere to go back to, as a conversation beside the roster. */
  readonly onBack: (() => void) | null;
  /** What Back is called, where "Back" alone would not say where it goes. */
  readonly backLabel?: string;
  readonly actions?: ReactNode;
  readonly body?: ReactNode;
}) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top }} className="bg-background">
      <View className="min-h-14 flex-row items-center gap-1 border-b border-border px-2">
        {props.onBack !== null && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.backLabel ?? t("screen.back")}
            onPress={props.onBack}
            className="size-11 items-center justify-center rounded-pill active:bg-muted"
          >
            <Icon icon={ChevronLeft} size="lg" color="accent-foreground" />
          </Pressable>
        )}
        {props.body ?? (
          <View
            className={`min-w-0 flex-1 flex-row items-center gap-2 py-1 ${props.onBack === null ? "px-3" : "px-1.5"}`}
          >
            {props.picture}
            <View className="min-w-0 flex-1">
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                className="text-base font-medium text-foreground"
              >
                {props.title ?? ""}
              </Text>
              {props.subtitle != null && props.subtitle !== "" && (
                <Text numberOfLines={1} className="text-xs text-muted-foreground">
                  {props.subtitle}
                </Text>
              )}
            </View>
          </View>
        )}
        {props.actions !== undefined && (
          <View className="flex-row items-center">{props.actions}</View>
        )}
      </View>
    </View>
  );
}

/** One of a header's actions: an icon in a round button of the touch target's size. */
export function HeaderButton({
  icon,
  label,
  onPress,
  role = "button",
  ref,
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly onPress: () => void;
  readonly role?: "button" | "link";
  readonly ref?: Ref<ComponentRef<typeof View>>;
}) {
  return (
    <PressScale
      ref={ref}
      depth="round"
      accessibilityRole={role}
      accessibilityLabel={label}
      onPress={onPress}
      className="size-11 items-center justify-center rounded-pill active:bg-muted"
    >
      <Icon icon={icon} size="lg" color="accent-foreground" />
    </PressScale>
  );
}

/**
 * The header native-stack draws for a screen: `ScreenHeader` with the
 * screen's title and its `headerRight`, and Back while there is a screen
 * under it.
 */
export function StackHeader({ navigation, options, back }: NativeStackHeaderProps) {
  return (
    <ScreenHeader
      title={options.title ?? ""}
      onBack={back === undefined ? null : navigation.goBack}
      actions={options.headerRight?.({ canGoBack: back !== undefined })}
    />
  );
}
