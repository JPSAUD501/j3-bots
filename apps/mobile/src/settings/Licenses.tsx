// SPDX-License-Identifier: AGPL-3.0-or-later
import { type LicenseSection, readLicenses, SOURCE_CODE } from "@j3-bots/client-runtime/licenses";
import { layout } from "@j3-bots/design-tokens";
import { useNavigation } from "@react-navigation/native";
import { File, Paths } from "expo-file-system";
import { ChevronRight, ExternalLink, Scale } from "lucide-react-native";
import { useEffect, useState } from "react";
import { FlatList, Linking, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FoldedText } from "../components/FoldedText.tsx";
import { Quiet, SkeletonRows } from "../components/form.tsx";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";

/** The way to the licenses, at the end of Settings' About. */
export function LicensesRow() {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      onPress={() => navigation.push("licenses")}
      className="min-h-12 flex-row items-center gap-3 rounded-lg px-3 active:bg-muted"
    >
      <Icon icon={Scale} size="lg" color="accent-muted-foreground" />
      <Text numberOfLines={1} className="min-w-0 flex-1 text-base text-foreground">
        {t("settings.sub.licenses")}
      </Text>
      <Icon icon={ChevronRight} color="accent-muted-foreground" />
    </PressScale>
  );
}

/**
 * The licenses the APK carries among its assets, which the release build
 * writes (plugins/licenses.js). Null when it carries none, as a development
 * build.
 */
const carriedLicenses = (): Promise<ReadonlyArray<LicenseSection> | null> =>
  new File(Paths.bundle, "licenses.json").text().then(readLicenses, () => null);

/** J3 Bots' own license and those of the software in this app, each closed until tapped. */
export function LicensesScreen() {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  /** Undefined while they are read, null when this app has none to show. */
  const [licenses, setLicenses] = useState<ReadonlyArray<LicenseSection> | null>();
  useEffect(() => void carriedLicenses().then(setLicenses), []);
  return (
    <FlatList
      className="flex-1 bg-background"
      contentContainerStyle={{
        width: "100%",
        maxWidth: layout.textColumn,
        alignSelf: "center",
        paddingHorizontal: 20,
        paddingTop: 16,
        paddingBottom: insets.bottom + 24,
      }}
      data={licenses ?? []}
      keyExtractor={({ title }) => title}
      renderItem={({ item }) => <FoldedText title={item.title} text={item.text} />}
      ListHeaderComponent={
        <View className="gap-1 pb-2">
          <Text className="text-sm text-muted-foreground">
            {t("settings.sub.licenses.description")}
          </Text>
          <PressScale
            accessibilityRole="link"
            onPress={() => void Linking.openURL(SOURCE_CODE).catch(() => undefined)}
            className="min-h-11 flex-row items-center gap-1"
          >
            <Text className="text-sm text-muted-foreground underline">{t("licenses.source")}</Text>
            <Icon icon={ExternalLink} size="xs" color="accent-muted-foreground" />
          </PressScale>
        </View>
      }
      ListEmptyComponent={
        licenses === undefined ? <SkeletonRows count={3} /> : <Quiet>{t("licenses.none")}</Quiet>
      }
    />
  );
}
