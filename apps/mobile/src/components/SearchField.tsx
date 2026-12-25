// SPDX-License-Identifier: AGPL-3.0-or-later
import { Search, X } from "lucide-react-native";
import { View } from "react-native";
import { useI18n } from "../i18n.ts";
import { PressScale } from "../press.tsx";
import { TextInput } from "../text.tsx";
import { useColor } from "../theme.ts";
import { Icon } from "./Icon.tsx";

/** The field over a list that looks for something in it, with a way to clear it once something is typed. */
export function SearchField({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const placeholder = useColor("accent-muted-foreground");
  return (
    <View className="mx-2 min-h-11 flex-row items-center gap-2 rounded-md bg-muted px-3">
      <Icon icon={Search} color="accent-muted-foreground" />
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        placeholder={label}
        placeholderTextColor={placeholder}
        autoCorrect={false}
        returnKeyType="search"
        className="min-h-11 flex-1 text-base text-foreground"
      />
      {value.trim() !== "" && (
        <PressScale
          depth="round"
          accessibilityRole="button"
          accessibilityLabel={t("roster.search.clear")}
          onPress={() => onChange("")}
          hitSlop={8}
          className="size-7 items-center justify-center rounded-pill"
        >
          <Icon icon={X} color="accent-muted-foreground" />
        </PressScale>
      )}
    </View>
  );
}
