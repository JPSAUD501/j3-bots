// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSummary, BotId } from "@j3-bots/contracts";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { ChevronDown, ChevronRight, Ellipsis } from "lucide-react-native";
import { type ComponentRef, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { Quiet, SkeletonRows } from "../components/form.tsx";
import { Icon } from "../components/Icon.tsx";
import { Menu, type MenuAnchor } from "../components/Menu.tsx";
import { useI18n } from "../i18n.ts";
import type { Screens } from "../navigation.tsx";
import { feelLongPress } from "../platform/haptics.ts";
import { useApps, useBots } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { useAppMenu } from "./menu.ts";
import { AppTile } from "./parts.tsx";

// Every bot app the person has, by the bot that made each (decision 0129).
// An app is the person's: they open it, pin it, go back to an earlier
// version, archive it or delete it.

type Props = NativeStackScreenProps<Screens, "apps">;

/** A maker's apps, or the archived ones, under one heading. */
interface AppGroup {
  readonly key: string;
  /** The maker, for its face and name; null for the archived group. */
  readonly botId: BotId | null;
  readonly apps: ReadonlyArray<BotAppSummary>;
}

/**
 * The apps in use by the bot that made each, in the library's order (most
 * recently published first), so the maker of the latest comes first; the
 * archived ones after, together.
 */
const groupsOf = (apps: ReadonlyArray<BotAppSummary>): ReadonlyArray<AppGroup> => {
  const makers = new Map<BotId, Array<BotAppSummary>>();
  for (const app of apps) {
    if (app.archived) continue;
    const list = makers.get(app.madeBy) ?? [];
    list.push(app);
    makers.set(app.madeBy, list);
  }
  const groups: Array<AppGroup> = [...makers].map(([botId, list]) => ({
    key: botId,
    botId,
    apps: list,
  }));
  const archived = apps.filter((app) => app.archived);
  return archived.length === 0
    ? groups
    : [...groups, { key: "archived", botId: null, apps: archived }];
};

/** An app whose row's menu is open, and where that row is on screen. */
interface Pressed {
  readonly app: BotAppSummary;
  readonly anchor: MenuAnchor;
}

/**
 * The Apps screen: every app, by maker, the archived ones folded under
 * Archived. A row opens the app on its own screen; its ⋯, or a long press,
 * opens what else the person can do with it.
 */
export function AppsScreen({ navigation }: Props) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const library = useApps();
  const menu = useAppMenu();
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const apps = library === null ? null : [...library.values()];
  const rows = (list: ReadonlyArray<BotAppSummary>) =>
    list.map((app) => (
      <AppRow
        key={app.id}
        app={app}
        onOpen={() => navigation.push("app", { appId: app.id })}
        onMenu={(anchor) => setPressed({ app, anchor })}
      />
    ));
  // The menu follows the library: a pin or an archive shows as soon as it is taken.
  const pressedApp = pressed === null ? null : (library?.get(pressed.app.id) ?? null);
  return (
    <>
      <ScrollView
        className="flex-1 bg-background"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <View className="gap-1 px-5 pt-4">
          <Quiet>{t("apps.lead")}</Quiet>
        </View>
        {apps === null ? (
          <View className="px-5 pt-4">
            <SkeletonRows count={2} />
          </View>
        ) : apps.length === 0 ? (
          <View className="px-5 pt-6">
            <Quiet>{t("apps.empty")}</Quiet>
          </View>
        ) : (
          groupsOf(apps).map((group) =>
            group.botId === null ? (
              <View key={group.key} className="px-3 pt-6">
                <PressScale
                  depth="row"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: archivedOpen }}
                  accessibilityLabel={`${t("apps.archivedGroup")}, ${group.apps.length}`}
                  onPress={() => setArchivedOpen(!archivedOpen)}
                  className="min-h-11 flex-row items-center gap-1.5 self-start rounded-md px-2 active:bg-muted"
                >
                  <Icon
                    icon={archivedOpen ? ChevronDown : ChevronRight}
                    size={14}
                    color="accent-muted-foreground"
                  />
                  <Text className="text-xs font-medium text-muted-foreground">
                    {`${t("apps.archivedGroup")} · ${group.apps.length}`}
                  </Text>
                </PressScale>
                {archivedOpen && rows(group.apps)}
              </View>
            ) : (
              <View key={group.key} className="px-3 pt-6">
                <MakerHeading botId={group.botId} />
                {rows(group.apps)}
              </View>
            ),
          )
        )}
      </ScrollView>
      <Menu
        anchor={pressedApp === null ? null : (pressed?.anchor ?? null)}
        onClose={() => setPressed(null)}
        label={pressedApp === null ? "" : t("apps.menu", { name: pressedApp.name })}
        entries={
          pressedApp === null
            ? []
            : menu(pressedApp, {
                open: true,
                onVersions: () => navigation.push("app", { appId: pressedApp.id, versions: true }),
              })
        }
      />
    </>
  );
}

/** One maker's apps start under its face and name; a deleted bot's under the words for one. */
function MakerHeading({ botId }: { readonly botId: BotId }) {
  const { t } = useI18n();
  const bot = useBots().get(botId);
  return (
    <View accessibilityRole="header" className="flex-row items-center gap-2 px-2 pb-1">
      {bot !== undefined && (
        <BotAvatar avatar={bot.profile.avatar} seed={bot.id} state="idle" size={18} still />
      )}
      <Text className="text-xs font-medium text-muted-foreground">
        {bot?.profile.name ?? t("bot.unknown")}
      </Text>
    </View>
  );
}

/** An app: its mark, name and version, whether it is pinned, and its menu. The row opens it. */
function AppRow({
  app,
  onOpen,
  onMenu,
}: {
  readonly app: BotAppSummary;
  readonly onOpen: () => void;
  readonly onMenu: (anchor: MenuAnchor) => void;
}) {
  const { t } = useI18n();
  const row = useRef<ComponentRef<typeof View>>(null);
  const more = useRef<ComponentRef<typeof View>>(null);
  const detail = app.pinned
    ? `${t("apps.version", { version: app.version })} · ${t("apps.pinned")}`
    : t("apps.version", { version: app.version });
  const measured = (target: ComponentRef<typeof View> | null) =>
    target?.measureInWindow((x, y, width, height) => onMenu({ x, y, width, height }));
  return (
    <View ref={row} className="flex-row items-center">
      <PressScale
        depth="row"
        accessibilityRole="button"
        accessibilityLabel={`${app.name}, ${detail}`}
        onPress={onOpen}
        onLongPress={() => {
          feelLongPress();
          measured(row.current);
        }}
        className="min-h-14 flex-1 flex-row items-center gap-3 rounded-lg px-2 py-2 active:bg-muted"
      >
        <AppTile app={app} size={36} />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-base font-medium text-foreground">
            {app.name}
          </Text>
          <Text numberOfLines={1} className="text-sm text-muted-foreground">
            {detail}
          </Text>
        </View>
      </PressScale>
      <PressScale
        ref={more}
        depth="round"
        accessibilityRole="button"
        accessibilityLabel={t("apps.menu", { name: app.name })}
        onPress={() => measured(more.current)}
        className="size-11 items-center justify-center rounded-pill active:bg-muted"
      >
        <Icon icon={Ellipsis} size={18} color="accent-muted-foreground" />
      </PressScale>
    </View>
  );
}
