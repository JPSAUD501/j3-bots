// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  browsingBots,
  browsingTabs,
  siteOf,
  type ViewerTab,
} from "@j3-bots/client-runtime/presentation";
import { browsingLabel, type BrowsingPart, browsingWords } from "@j3-bots/client-runtime/wording";
import type { Bot, BotId } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { AppWindow, X } from "lucide-react-native";
import { View } from "react-native";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import { useSideBySide } from "../layout.ts";
import type { Navigation } from "../navigation.tsx";
import { setBrowsingBarShown, usePreferences } from "../preferences.ts";
import { useBots } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";
import { SiteIcon } from "./SiteIcon.tsx";
import { useViewerTabs } from "./tabs.ts";

/** How many of the tabs' icons the bar shows. */
const ICONS = 3;
/** A tab's icon in the bar, in points. */
const ICON_SIZE = 16;

/** Nothing on this phone shows a tab while its conversation does: the live view covers it. */
const nothingInView = () => false;

/**
 * Over the composer while a bot of the conversation is on a tab and its
 * turn is under way: which bot, the site, its tabs' icons, which open the
 * tabs, and See, which opens the tab. Closing it turns it off for every
 * conversation on this phone, with no question; Settings turns it on again.
 * Without it, the globe in the conversation's header still opens the tab.
 * `bots` are the conversation's, in its order.
 */
export function BrowsingBar({ bots }: { readonly bots: ReadonlyArray<Bot> }) {
  const { browsingBar } = usePreferences();
  if (!browsingBar || bots.length === 0) return null;
  return <Bar bots={bots} />;
}

function Bar({ bots }: { readonly bots: ReadonlyArray<Bot> }) {
  const i18n = useI18n();
  const { t, plural } = i18n;
  const navigation = useNavigation<Navigation>();
  const named = useBots();
  const short = !useSideBySide();
  const { tabs } = useViewerTabs(bots[0]?.id ?? null);
  const browsing = tabs === null ? [] : browsingBots(bots, tabs, nothingInView);
  const [first] = browsing;
  if (first === undefined) return null;
  const nameOf = (botId: BotId) => named.get(botId)?.profile.name ?? t("bot.unknown");
  const parts = browsingWords(
    browsing.map(({ botId }) => botId),
    nameOf,
    short,
    i18n,
  );
  const all = browsingTabs(browsing);
  const site = siteOf(first.tab.url) || t("browser.panel.newTab");
  const open = (more: { readonly tabs?: true }) =>
    navigation.push("browser", { botId: first.botId, ref: first.tab.ref, ...more });
  return (
    <View
      accessibilityRole="toolbar"
      accessibilityLabel={browsingLabel(parts)}
      className="mx-4 mb-2 min-h-12 flex-row items-center gap-2 rounded-lg border border-border bg-surface ps-3"
    >
      <Line parts={parts} />
      <PressScale
        depth="control"
        accessibilityRole="button"
        accessibilityLabel={t("browser.bar.allTabs")}
        onPress={() => open({ tabs: true })}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-1.5"
      >
        <TabIcons tabs={all} />
        <Text numberOfLines={1} className="min-w-0 shrink text-sm text-muted-foreground">
          {all.length > 1 ? `${site} · ${plural("browser.bar.tabs", all.length)}` : site}
        </Text>
      </PressScale>
      <Button
        label={t("browser.bar.see")}
        accessibilityLabel={t("browser.bar.seeTab", { name: nameOf(first.botId), site })}
        variant="secondary"
        onPress={() => open({})}
      />
      <PressScale
        depth="control"
        accessibilityRole="button"
        accessibilityLabel={t("browser.bar.dismiss")}
        onPress={() => setBrowsingBarShown(false)}
        className="size-11 items-center justify-center"
      >
        <Icon icon={X} size={16} color="accent-muted-foreground" />
      </PressScale>
    </View>
  );
}

/** The bar's sentence, the names strong, a name two bots share after its face. */
function Line({ parts }: { readonly parts: ReadonlyArray<BrowsingPart> }) {
  return (
    <View className="min-w-0 shrink flex-row items-center">
      {parts.map((part) =>
        part._tag === "text" ? (
          <Text key={part.at} numberOfLines={1} className="text-sm font-medium text-foreground">
            {part.text}
          </Text>
        ) : (
          <Name key={part.at} part={part} />
        ),
      )}
    </View>
  );
}

function Name({ part }: { readonly part: Extract<BrowsingPart, { readonly _tag: "bot" }> }) {
  const bot = useBots().get(part.botId);
  return (
    <View className="shrink flex-row items-center gap-1">
      {part.face && bot !== undefined && (
        <BotAvatar avatar={bot.profile.avatar} seed={bot.id} state="idle" size={14} still />
      )}
      <Text numberOfLines={1} className="shrink text-sm font-medium text-foreground">
        {part.name}
      </Text>
    </View>
  );
}

/** The first tabs' icons, overlapping, the tab the bot is on in front. */
function TabIcons({ tabs }: { readonly tabs: ReadonlyArray<ViewerTab> }) {
  return (
    <View
      className="flex-row items-center"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {tabs
        .slice(0, ICONS)
        .toReversed()
        .map((tab, index) => (
          <View key={tab.ref} style={{ marginStart: index === 0 ? 0 : -ICON_SIZE / 4 }}>
            <SiteIcon
              icon={tab.icon}
              size={ICON_SIZE}
              fallback={<Icon icon={AppWindow} size={ICON_SIZE} color="accent-muted-foreground" />}
            />
          </View>
        ))}
    </View>
  );
}
