// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSummary, BotAppVersion } from "@j3-bots/contracts";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ellipsis, SearchX } from "lucide-react-native";
import { EmptyState } from "../components/States.tsx";
import { type ComponentRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { Quiet, SkeletonRows } from "../components/form.tsx";
import { Icon } from "../components/Icon.tsx";
import { Menu, type MenuAnchor } from "../components/Menu.tsx";
import { Sheet } from "../components/Sheet.tsx";
import { useConfirm } from "../confirm.tsx";
import { OwnBotApp } from "../conversation/BotAppCard.tsx";
import { useI18n } from "../i18n.ts";
import type { Screens } from "../navigation.tsx";
import { useApps, useBots } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";
import { useBotAppIntents } from "./intents.ts";
import { useAppMenu } from "./menu.ts";

type Props = NativeStackScreenProps<Screens, "app">;

/**
 * One app on its own screen, filling it, with its menu in the header: pin or
 * unpin, its versions, archive or unarchive, delete. Its versions open over
 * it in a sheet, as a line in a conversation asks.
 */
export function AppScreen({ navigation, route }: Props) {
  const { t } = useI18n();
  const library = useApps();
  const menu = useAppMenu();
  const { appId, versions = false } = route.params;
  const app = library?.get(appId) ?? null;
  const [menuAt, setMenuAt] = useState<MenuAnchor | null>(null);
  const title = app?.name ?? t("apps.title");
  useLayoutEffect(() => {
    navigation.setOptions({
      title,
      headerRight:
        app === null
          ? () => null
          : () => <MoreButton label={t("apps.menu", { name: app.name })} onOpen={setMenuAt} />,
    });
  }, [navigation, title, app, t]);
  if (app === null) {
    return (
      <View className="flex-1 bg-background">
        {library === null ? (
          <View className="items-center px-5 pt-10">
            <Quiet>{t("apps.loading")}</Quiet>
          </View>
        ) : (
          <EmptyState icon={SearchX} title={t("apps.notFound")} />
        )}
      </View>
    );
  }
  return (
    <View className="flex-1 bg-background">
      <OwnBotApp key={app.id} app={app} />
      <Menu
        anchor={menuAt}
        onClose={() => setMenuAt(null)}
        label={t("apps.menu", { name: app.name })}
        entries={menu(app, {
          open: false,
          onVersions: () => navigation.setParams({ versions: true }),
          onDeleted: () => navigation.goBack(),
        })}
      />
      <VersionsSheet
        app={app}
        open={versions}
        onClose={() => navigation.setParams({ versions: undefined })}
      />
    </View>
  );
}

/** The header's ⋯, which opens the app's menu under it. */
function MoreButton({
  label,
  onOpen,
}: {
  readonly label: string;
  readonly onOpen: (anchor: MenuAnchor) => void;
}) {
  const button = useRef<ComponentRef<typeof View>>(null);
  return (
    <PressScale
      ref={button}
      depth="round"
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() =>
        button.current?.measureInWindow((x, y, width, height) => onOpen({ x, y, width, height }))
      }
      className="size-11 items-center justify-center rounded-pill active:bg-muted"
    >
      <Icon icon={Ellipsis} size="lg" color="accent-foreground" />
    </PressScale>
  );
}

type Versions =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly versions: ReadonlyArray<BotAppVersion> }
  | { readonly _tag: "failed" };

/**
 * The versions the server keeps of an app, newest first, each with what its
 * bot wrote about it. Restoring one asks first, and says when the data goes
 * back with it, losing what changed since.
 */
function VersionsSheet({
  app,
  open,
  onClose,
}: {
  readonly app: BotAppSummary;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Sheet open={open} title={t("apps.versions.title", { name: app.name })} onClose={onClose}>
      <Text className="pb-2 text-sm text-muted-foreground">{t("apps.versions.lead")}</Text>
      {/* Read again each time it opens, and when the app's version changes under it. */}
      {open && <VersionList key={app.version} app={app} />}
    </Sheet>
  );
}

function VersionList({ app }: { readonly app: BotAppSummary }) {
  const { t } = useI18n();
  const intents = useBotAppIntents();
  const confirm = useConfirm();
  const bots = useBots();
  const [versions, setVersions] = useState<Versions>({ _tag: "loading" });
  useEffect(() => {
    let current = true;
    void intents.versions(app.id).then((read) => {
      if (current)
        setVersions(read === null ? { _tag: "failed" } : { _tag: "ready", versions: read });
    });
    return () => {
      current = false;
    };
  }, [intents, app.id]);
  const restore = (version: BotAppVersion) => {
    const withData = version.restoresData === true;
    confirm({
      title: t("apps.versions.restoreTitle", { version: version.version }),
      body: withData ? t("apps.versions.restoreDataBody") : t("apps.versions.restoreBody"),
      cancel: t("apps.delete.cancel"),
      confirm: t("apps.versions.restore"),
      tone: withData ? "destructive" : "primary",
      onConfirm: () => void intents.restore(app.id, version.version),
    });
  };
  // Who published each version, any bot, or the operator for one they restored.
  const titleOf = (version: BotAppVersion) =>
    version.publishedBy === null
      ? t("apps.versions.versionByYou", { version: version.version })
      : t("apps.versions.versionBy", {
          version: version.version,
          bot: bots.get(version.publishedBy)?.profile.name ?? t("eventLine.deletedBot"),
        });
  if (versions._tag === "loading") return <SkeletonRows count={3} />;
  if (versions._tag === "failed") return <Quiet>{t("apps.versions.failed")}</Quiet>;
  return (
    <View>
      {versions.versions.map((version) => {
        const inUse = version.version === app.version;
        const publisher = version.publishedBy === null ? undefined : bots.get(version.publishedBy);
        return (
          <View key={version.version} className="min-h-14 flex-row items-start gap-3 py-2">
            <View className="size-5 pt-0.5">
              {publisher !== undefined && (
                <BotAvatar
                  avatar={publisher.profile.avatar}
                  seed={publisher.id}
                  state="idle"
                  size={20}
                  still
                />
              )}
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row flex-wrap items-center gap-2">
                <Text className="text-base font-medium text-foreground">{titleOf(version)}</Text>
                {inUse && (
                  <Text className="rounded-pill bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                    {t("apps.versions.inUse")}
                  </Text>
                )}
              </View>
              {version.note !== null && (
                <Text className="text-sm text-muted-foreground">{version.note}</Text>
              )}
              {version.migrated && (
                <Text className="text-xs text-muted-foreground">{t("apps.versions.migrated")}</Text>
              )}
              {version.restoresData === false && (
                <Text className="text-xs text-muted-foreground">{t("apps.versions.dataGone")}</Text>
              )}
            </View>
            {!inUse && version.restoresData !== false && (
              <Button
                variant="outline"
                label={t("apps.versions.restore")}
                accessibilityLabel={`${t("apps.versions.restore")}, ${t("apps.versions.version", { version: version.version })}`}
                onPress={() => restore(version)}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}
