// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSummary } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import {
  AppWindow,
  Archive,
  ArchiveRestore,
  History,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react-native";
import type { MenuEntry } from "../components/Menu.tsx";
import { useConfirm } from "../confirm.tsx";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { useBotAppIntents } from "./intents.ts";

/**
 * What the person can do with an app, in its menu on the Apps screen and
 * over its own screen: open it (from the list), pin or unpin it, its
 * versions, archive or unarchive it, and delete it, which asks first and
 * offers to archive it instead. `onDeleted` hears that the person deleted it, before
 * it goes, so a screen of its own never shows it gone.
 */
export function useAppMenu(): (
  app: BotAppSummary,
  options: {
    /** Offers Open: the app is not on its own screen. */
    readonly open: boolean;
    readonly onVersions: () => void;
    readonly onDeleted?: () => void;
  },
) => ReadonlyArray<MenuEntry> {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const intents = useBotAppIntents();
  const confirm = useConfirm();
  return (app, { open, onVersions, onDeleted }) => [
    ...(open
      ? [
          {
            label: t("apps.open"),
            icon: AppWindow,
            onPress: () => navigation.push("app", { appId: app.id }),
          },
        ]
      : []),
    ...(app.archived
      ? []
      : [
          {
            label: app.pinned ? t("apps.unpin") : t("apps.pin"),
            icon: app.pinned ? PinOff : Pin,
            onPress: () => void intents.update(app.id, { pinned: !app.pinned }),
          },
        ]),
    {
      label: t("apps.versions"),
      icon: History,
      onPress: onVersions,
    },
    {
      label: app.archived ? t("apps.unarchive") : t("apps.archive"),
      icon: app.archived ? ArchiveRestore : Archive,
      onPress: () => void intents.update(app.id, { archived: !app.archived }),
    },
    {
      label: t("apps.delete"),
      icon: Trash2,
      tone: "destructive",
      onPress: () =>
        confirm({
          title: t("apps.delete.title", { name: app.name }),
          body: t("apps.delete.body"),
          cancel: t("apps.delete.cancel"),
          confirm: t("apps.delete.confirm"),
          ...(app.archived
            ? {}
            : {
                alternative: {
                  label: t("apps.archive"),
                  onPress: () => void intents.update(app.id, { archived: true }),
                },
              }),
          onConfirm: () => {
            onDeleted?.();
            void intents.remove(app.id);
          },
        }),
    },
  ];
}
