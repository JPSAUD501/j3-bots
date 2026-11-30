// SPDX-License-Identifier: AGPL-3.0-or-later
import { useNavigation } from "@react-navigation/native";
import { LayoutGrid } from "lucide-react-native";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { useApps } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { Icon } from "./Icon.tsx";

/**
 * The way into the bot apps (decision 0131), in the roster's header beside
 * Settings, heard with how many are in use. Only from a server that keeps
 * them, once they load.
 */
export function AppsEntry() {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const apps = useApps();
  if (apps === null) return null;
  const inUse = [...apps.values()].filter((app) => !app.archived).length;
  return (
    <PressScale
      depth="round"
      accessibilityRole="button"
      accessibilityLabel={t("apps.entryCount", { count: inUse })}
      onPress={() => navigation.navigate("apps")}
      className="size-11 items-center justify-center rounded-pill active:bg-muted"
    >
      <Icon icon={LayoutGrid} size={20} color="accent-foreground" />
    </PressScale>
  );
}
