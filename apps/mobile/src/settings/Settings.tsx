// SPDX-License-Identifier: AGPL-3.0-or-later
import { isRunning } from "@j3-bots/client-runtime";
import {
  connectorNeedsYou,
  hubNeedsYou,
  providersNeedYou,
} from "@j3-bots/client-runtime/presentation";
import {
  useConnectors,
  useEngineStatus,
  useJ3Client,
  useReadable,
  useServerUpdate,
  useSettings,
} from "@j3-bots/client-runtime/react";
import {
  offeredPages,
  offeredSettings,
  type SettingsPage,
  settingsPageWords,
} from "@j3-bots/client-runtime/settings";
import {
  androidSettings,
  type AndroidSettingId,
  type AndroidSettingsContext,
} from "@j3-bots/client-runtime/settings/android";
import {
  searchSettings,
  settingsEntries,
  type SettingsEntry,
} from "@j3-bots/client-runtime/settings/search";
import { settingsTerms } from "@j3-bots/client-runtime/settings/terms";
import { layout } from "@j3-bots/design-tokens";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import {
  Bell,
  ChevronRight,
  Cpu,
  Gauge,
  Globe,
  Info,
  KeyRound,
  Laptop,
  type LucideIcon,
  Mic,
  MonitorSmartphone,
  Palette,
  Plug,
  MessagesSquare,
  Server,
  Smartphone,
  UserRound,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Quiet } from "../components/form.tsx";
import { Icon } from "../components/Icon.tsx";
import { SearchField } from "../components/SearchField.tsx";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { usePhoneRecognizer } from "../platform/dictation.ts";
import { phoneLinkAvailable } from "../platform/phoneLink.ts";
import { PressScale } from "../press.tsx";
import { useTelegram } from "../telegram/telegram.ts";
import { Text } from "../text.tsx";
import { lastStatus, useAppUpdateState } from "../update/UpdatePanels.tsx";
import { useWhatsNew } from "../update/whatsNew.ts";

const pageIcons: Record<SettingsPage, LucideIcon> = {
  general: UserRound,
  appearance: Palette,
  notifications: Bell,
  voice: Mic,
  computer: Laptop,
  phone: Smartphone,
  accounts: Cpu,
  usage: Gauge,
  connectors: Plug,
  secrets: KeyRound,
  browser: Globe,
  devices: MonitorSmartphone,
  telegram: MessagesSquare,
  where: Server,
  about: Info,
};

/**
 * Everything that is not about one bot, as a list of its pages, each opening
 * on its own screen. Coming to it reads the settings and the devices again,
 * for what another device changed. A page that waits on the operator carries
 * a dot: the engine or no provider able to run a bot, a connector that needs
 * them, a Telegram hub to give a token again, or a server update on offer.
 * A page is listed while it has a setting to offer here (`androidSettings`).
 * What is typed in the field over the list puts what it finds in the list's
 * place, and Back from a setting found returns to it. On a wide screen the
 * list keeps to the conversation's text column.
 */
export function SettingsScreen() {
  const client = useJ3Client();
  const i18n = useI18n();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const status = useEngineStatus();
  const connectors = useConnectors();
  const update = useServerUpdate();
  const settings = useSettings();
  const voice = settings._tag === "ready" ? settings.value.voice : null;
  const phone = usePhoneRecognizer(voice?.language ?? "auto");
  const telegram = useTelegram();
  const server = useReadable(client.server);
  const whatsNew = useWhatsNew();
  const updateStatus = lastStatus(update);
  const channel = updateStatus?.channel;
  const appUpdate = useAppUpdateState();
  const context: AndroidSettingsContext = {
    settings: settings._tag === "ready" ? settings.value : null,
    engine: status._tag === "ready" ? status.value : null,
    telegram: telegram !== null,
    // A server older than dictation through it keeps no settings of it: this phone may dictate by itself.
    voice: voice !== null || phone?.state === "ready",
    serverUpdate: { able: updateStatus?.canUpdate._tag === "able" },
    diagnostics: server?.diagnostics !== undefined,
    whatsNew: whatsNew.view.versions.length > 0,
    phoneLink: phoneLinkAvailable,
    appAutomaticUpdates: appUpdate !== null && appUpdate._tag !== "play",
    updateChannel: channel !== undefined && channel !== "unknown",
  };
  const offered = offeredSettings(androidSettings, context);
  const terms = settingsTerms[i18n.locale];
  const results =
    query.trim() === ""
      ? null
      : searchSettings(settingsEntries(androidSettings, offered, terms, i18n), query, terms);
  useFocusEffect(
    useCallback(() => {
      client.refreshSettings();
      client.refreshDevices();
    }, [client]),
  );
  const needsYou = (page: SettingsPage): boolean => {
    switch (page) {
      case "accounts":
        return status._tag === "ready" && !status.stale && providersNeedYou(status.value);
      case "connectors":
        return connectors._tag === "ready" && connectors.value.some(connectorNeedsYou);
      case "about":
        return (
          update._tag === "status" &&
          update.status.available !== null &&
          update.status.canUpdate._tag === "able" &&
          !isRunning(update.status.state)
        );
      case "telegram":
        return telegram?._tag === "ready" && hubNeedsYou(telegram.value.hub);
      default:
        return false;
    }
  };
  return (
    <View className="flex-1 bg-background">
      <View className="w-full self-center pt-3" style={{ maxWidth: layout.textColumn }}>
        <SearchField label={i18n.t("settings.search")} value={query} onChange={setQuery} />
      </View>
      <ScrollView
        // What was found starts at its top, whatever the pages were scrolled to.
        key={results === null ? "pages" : "results"}
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          width: "100%",
          maxWidth: layout.textColumn,
          alignSelf: "center",
          gap: 24,
          paddingHorizontal: 8,
          paddingTop: 12,
          paddingBottom: insets.bottom + 16,
        }}
      >
        {results === null ? (
          offeredPages(offered).map((group) => (
            <View key={group[0]} className="gap-0.5">
              {group.map((page) => (
                <PageRow key={page} page={page} needsYou={needsYou(page)} />
              ))}
            </View>
          ))
        ) : (
          <Results query={query} results={results} />
        )}
      </ScrollView>
    </View>
  );
}

type Result = SettingsEntry<AndroidSettingId>;

/** What the search found, as rows of the list it stands in for, each with where it is. */
function Results({
  query,
  results,
}: {
  readonly query: string;
  readonly results: ReadonlyArray<Result>;
}) {
  const { t, plural } = useI18n();
  const count = results.length;
  const said =
    count === 0
      ? t("settings.search.none", { query: query.trim() })
      : plural("settings.search.count", count);
  useEffect(() => AccessibilityInfo.announceForAccessibility(said), [said]);
  return count === 0 ? (
    <View className="px-3 py-2">
      <Quiet>{said}</Quiet>
    </View>
  ) : (
    <View className="gap-0.5">
      {results.map((result) => (
        <ResultRow
          key={`${result.place.page}/${result.place.sub?._tag ?? ""}/${result.setting ?? ""}`}
          result={result}
        />
      ))}
    </View>
  );
}

function ResultRow({ result }: { readonly result: Result }) {
  const navigation = useNavigation<Navigation>();
  const { place, setting, title, within } = result;
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={within === null ? title : `${title}, ${within}`}
      onPress={() =>
        navigation.push("settingsPage", setting === null ? place : { ...place, setting })
      }
      className="min-h-12 flex-row items-center gap-3 rounded-lg px-3 py-1.5 active:bg-muted"
    >
      <Icon icon={pageIcons[place.page]} size="lg" color="accent-muted-foreground" />
      <View className="min-w-0 flex-1">
        <Text className="text-base text-foreground">{title}</Text>
        {within !== null && (
          <Text numberOfLines={1} className="text-xs text-muted-foreground">
            {within}
          </Text>
        )}
      </View>
      <Icon icon={ChevronRight} color="accent-muted-foreground" />
    </PressScale>
  );
}

/** A page's row: its icon and name, a dot while it waits on the operator, and the way in. */
function PageRow({ page, needsYou }: { readonly page: SettingsPage; readonly needsYou: boolean }) {
  const i18n = useI18n();
  const navigation = useNavigation<Navigation>();
  const { title } = settingsPageWords(page, i18n);
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={needsYou ? `${title}, ${i18n.t("settings.needsYou")}` : title}
      onPress={() => navigation.push("settingsPage", { page, sub: null })}
      className="min-h-12 flex-row items-center gap-3 rounded-lg px-3 active:bg-muted"
    >
      <Icon icon={pageIcons[page]} size="lg" color="accent-muted-foreground" />
      <Text numberOfLines={1} className="min-w-0 flex-1 text-base text-foreground">
        {title}
      </Text>
      {needsYou && <View className="size-2 rounded-pill bg-accent" />}
      <Icon icon={ChevronRight} color="accent-muted-foreground" />
    </PressScale>
  );
}
