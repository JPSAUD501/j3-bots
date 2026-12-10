// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  groupFaces,
  type LitFace,
  siteLetter,
  siteOf,
  type TabGridCard,
  tabFaces,
  tabGridOf,
  type ViewerTab,
} from "@j3-bots/client-runtime/presentation";
import { tabGroupName } from "@j3-bots/client-runtime/wording";
import type { BotId, BrowserTabGroup, BrowserTabRef } from "@j3-bots/contracts";
import { botPalette } from "@j3-bots/design-tokens";
import { ChevronLeft, Plus, X } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Image, View } from "react-native";
import { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useUniwind } from "uniwind";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { Icon } from "../components/Icon.tsx";
import { Sheet } from "../components/Sheet.tsx";
import { AnimatedView } from "../conversation/animated.ts";
import { useI18n } from "../i18n.ts";
import { InkPress } from "../press.tsx";
import { useBots } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { Faces, stateOf } from "./Faces.tsx";
import { SiteIcon } from "./SiteIcon.tsx";
import { useStill } from "./still.ts";
import { TabPlaceholder } from "./TabPlaceholder.tsx";
import { useSideSwipe } from "./swipe.ts";

/** The tiles a group's card shows; past them, the last says how many more. */
const GROUP_TILES = 4;

/**
 * Every tab, two to a row: each with the last picture of its page, or its
 * title and site until there is one, its name and the faces of the bots on
 * it. A group of tabs on a desktop's strip is one card, as in Chrome: its
 * first tabs' icons, then its mark and name as its chip shows them, and how
 * many tabs it has; a press opens its tabs in the same sheet, and ‹ goes
 * back to them all (decision 0183). A still of each tab not shown here is
 * taken as the list opens, one after another. A press shows it; a swipe
 * sideways or its × closes it, with Undo under the list rather than a
 * question. New opens a tab at an address. A server from before shared tabs
 * opens and closes none.
 */
export function TabGrid({
  open,
  tabs,
  shown,
  canChange,
  waitsForPerson,
  undo,
  onClose,
  onShow,
  onCloseTab,
  onNew,
}: {
  readonly open: boolean;
  readonly tabs: ReadonlyArray<ViewerTab>;
  readonly shown: BrowserTabRef | null;
  /** The person may open and close tabs. */
  readonly canChange: boolean;
  readonly waitsForPerson: ReadonlySet<BotId>;
  /** What Undo says and does, while it can. */
  readonly undo: ReactNode;
  readonly onClose: () => void;
  readonly onShow: (ref: BrowserTabRef) => void;
  readonly onCloseTab: (tab: ViewerTab) => void;
  readonly onNew: () => void;
}) {
  const i18n = useI18n();
  const { t, plural } = i18n;
  const cards = tabGridOf(tabs);
  // The group whose tabs the sheet shows: gone with its last tab.
  const [opened, setOpened] = useState<string | null>(null);
  const group = cards.find(
    (card): card is Extract<TabGridCard, { readonly kind: "group" }> =>
      card.kind === "group" && card.group.id === opened,
  );
  const card = (tab: ViewerTab) => (
    <TabCard
      key={tab.ref}
      tab={tab}
      open={open}
      current={tab.ref === shown}
      canClose={canChange}
      waitsForPerson={waitsForPerson}
      onShow={() => onShow(tab.ref)}
      onClose={() => onCloseTab(tab)}
    />
  );
  return (
    <Sheet
      open={open}
      title={
        group === undefined
          ? plural("browser.live.tabs", tabs.length)
          : tabGroupName(group.group, i18n)
      }
      lead={
        group !== undefined && (
          <InkPress
            round
            accessibilityRole="button"
            accessibilityLabel={t("browser.grid.allTabs")}
            onPress={() => setOpened(null)}
            className="-ms-2 size-11 items-center justify-center"
          >
            <Icon icon={ChevronLeft} color="accent-foreground" />
          </InkPress>
        )
      }
      onClose={() => {
        setOpened(null);
        onClose();
      }}
      footer={undo}
    >
      {canChange && group === undefined && (
        <View className="mb-3 flex-row justify-end">
          <InkPress
            accessibilityRole="button"
            onPress={onNew}
            className="min-h-11 flex-row items-center gap-1.5 rounded-pill border border-input px-4"
          >
            <Icon icon={Plus} color="accent-foreground" />
            <Text className="text-sm font-medium text-foreground">{t("browser.grid.new")}</Text>
          </InkPress>
        </View>
      )}
      <View className="flex-row flex-wrap justify-between gap-y-3">
        {group !== undefined
          ? group.tabs.map(card)
          : cards.map((each) =>
              each.kind === "tab" ? (
                card(each.tab)
              ) : (
                <GroupCard
                  key={each.group.id}
                  group={each.group}
                  tabs={each.tabs}
                  current={each.tabs.some((tab) => tab.ref === shown)}
                  waitsForPerson={waitsForPerson}
                  onOpen={() => setOpened(each.group.id)}
                />
              ),
            )}
      </View>
    </Sheet>
  );
}

/** A group of tabs as one card: its first tabs' icons, each with the badge of a bot on it, over its chip. */
function GroupCard({
  group,
  tabs,
  current,
  waitsForPerson,
  onOpen,
}: {
  readonly group: BrowserTabGroup;
  readonly tabs: ReadonlyArray<ViewerTab>;
  /** The tab shown is one of its tabs. */
  readonly current: boolean;
  readonly waitsForPerson: ReadonlySet<BotId>;
  readonly onOpen: () => void;
}) {
  const i18n = useI18n();
  const theme = useUniwind().theme === "dark" ? "dark" : "light";
  const name = tabGroupName(group, i18n);
  const faces = groupFaces(tabs.map((tab) => tabFaces(tab, waitsForPerson)));
  const more = tabs.length > GROUP_TILES ? tabs.length - (GROUP_TILES - 1) : 0;
  const tiles = tabs.slice(0, more === 0 ? GROUP_TILES : GROUP_TILES - 1);
  return (
    <View style={{ width: "48.5%" }}>
      <InkPress
        accessibilityRole="button"
        accessibilityState={{ selected: current }}
        accessibilityLabel={`${name} · ${i18n.plural("desktopBrowser.tabGroups.count", tabs.length)}`}
        onPress={onOpen}
        className={`overflow-hidden rounded-lg border bg-background ${current ? "border-foreground" : "border-border"}`}
      >
        <View className="aspect-[4/5] w-full flex-row flex-wrap content-stretch justify-between gap-y-1.5 p-1.5">
          {tiles.map((tab) => (
            <GroupTile key={tab.ref} tab={tab} face={tabFaces(tab, waitsForPerson)[0]} />
          ))}
          {more > 0 && (
            <View className="h-[48.5%] w-[48.5%] items-center justify-center rounded-md bg-muted">
              <Text className="text-sm font-medium text-muted-foreground">+{more}</Text>
            </View>
          )}
        </View>
        <View className="min-h-11 flex-row items-center gap-1.5 px-2 py-1.5">
          {faces.length === 0 ? (
            <View
              className="size-2.5 rounded-pill"
              style={{ backgroundColor: botPalette[group.color][theme] }}
            />
          ) : (
            <Faces faces={faces} size={15} />
          )}
          <Text numberOfLines={1} className="min-w-0 flex-1 text-sm font-medium text-foreground">
            {name}
          </Text>
          <Text className="text-sm text-muted-foreground">{tabs.length}</Text>
        </View>
      </InkPress>
    </View>
  );
}

/** One of a group card's tiles: its tab's site icon, or letter, with the badge of the bot on it. */
function GroupTile({ tab, face }: { readonly tab: ViewerTab; readonly face: LitFace | undefined }) {
  const bots = useBots();
  const bot = face === undefined ? undefined : bots.get(face.botId);
  return (
    <View className="h-[48.5%] w-[48.5%] items-center justify-center rounded-md bg-muted">
      <View>
        <SiteIcon
          icon={tab.icon}
          size={20}
          fallback={
            <View className="size-5 items-center justify-center">
              <Text className="text-xs font-semibold text-muted-foreground">
                {siteLetter(tab.url, tab.title)}
              </Text>
            </View>
          }
        />
        {face !== undefined && bot !== undefined && (
          <View
            className="absolute -end-1.5 -bottom-1.5"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <BotAvatar
              avatar={bot.profile.avatar}
              seed={bot.id}
              state={stateOf[face.light]}
              size={14}
              still
              cutout
              ground="muted"
            />
          </View>
        )}
      </View>
    </View>
  );
}

function TabCard({
  tab,
  open,
  current,
  canClose,
  waitsForPerson,
  onShow,
  onClose,
}: {
  readonly tab: ViewerTab;
  /** The list is open: only then are stills taken. */
  readonly open: boolean;
  readonly current: boolean;
  readonly canClose: boolean;
  readonly waitsForPerson: ReadonlySet<BotId>;
  readonly onShow: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const [width, setWidth] = useState(0);
  const picture = useStill(
    {
      ref: tab.ref,
      url: tab.url,
      loading: tab.loading,
      viewedHere: current || tab.holder._tag === "you" || tab.holder._tag === "taken",
    },
    width,
    open,
  );
  const name = tab.title === "" ? siteOf(tab.url) || t("browser.panel.newTab") : tab.title;
  const offset = useSharedValue(0);
  const swipe = useSideSwipe({
    onMove: (dx) => {
      if (canClose) offset.set(dx);
    },
    onSwipe: (direction) => {
      if (canClose && direction !== null) onClose();
      else offset.set(withTiming(0));
    },
  });
  const moved = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.get() }],
    opacity: 1 - Math.min(Math.abs(offset.get()) / 240, 0.6),
  }));
  return (
    <AnimatedView style={[{ width: "48.5%" }, moved]} {...swipe}>
      <InkPress
        accessibilityRole="button"
        accessibilityState={{ selected: current }}
        accessibilityLabel={name}
        accessibilityActions={
          canClose ? [{ name: "close", label: t("browser.grid.close", { title: name }) }] : []
        }
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "close") onClose();
        }}
        onPress={onShow}
        className={`overflow-hidden rounded-lg border bg-background ${current ? "border-foreground" : "border-border"}`}
      >
        <View
          className="aspect-[4/5] w-full bg-muted"
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          {picture === null ? (
            <TabPlaceholder title={tab.title} url={tab.url} />
          ) : (
            <Image source={{ uri: picture.uri }} resizeMode="cover" className="size-full" />
          )}
        </View>
        <View className="min-h-11 flex-row items-center gap-1.5 px-2 py-1.5">
          <SiteIcon icon={tab.icon} size={16} />
          <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground">
            {name}
          </Text>
          <Faces faces={tabFaces(tab, waitsForPerson)} size={18} />
        </View>
      </InkPress>
      {canClose && (
        <InkPress
          round
          accessibilityRole="button"
          accessibilityLabel={t("browser.grid.close", { title: name })}
          onPress={onClose}
          className="absolute end-1 top-1 size-11 items-center justify-center"
        >
          <View className="size-6 items-center justify-center rounded-pill bg-surface/90">
            <Icon icon={X} size="sm" color="accent-foreground" />
          </View>
        </InkPress>
      )}
    </AnimatedView>
  );
}
