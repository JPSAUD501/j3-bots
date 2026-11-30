// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSummary } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { AppWindow, PinOff } from "lucide-react-native";
import { useBotAppIntents } from "../apps/intents.ts";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { Menu, type MenuAnchor } from "./Menu.tsx";
import { moveEntries, type PinMoves } from "./pinMoves.ts";
import { PinnedTileView } from "./PinnedStrip.tsx";

/** An app the person long-pressed in the Pinned strip, and where its tile is on screen. */
export interface PressedApp {
  readonly app: BotAppSummary;
  readonly anchor: MenuAnchor;
  readonly moves?: PinMoves;
}

/**
 * What the person can do to an app from its tile in the Pinned strip:
 * open it, unpin it, and move it left or right. The rest of what an app
 * offers is on its own screen.
 */
export function PinnedAppMenu({
  pressed,
  onClose,
}: {
  readonly pressed: PressedApp | null;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const intents = useBotAppIntents();
  if (pressed === null) return <Menu anchor={null} onClose={onClose} label="" entries={[]} />;
  const { app } = pressed;
  return (
    <Menu
      anchor={pressed.anchor}
      onClose={onClose}
      label={t("roster.menu", { name: app.name })}
      entries={[
        {
          label: t("apps.open"),
          icon: AppWindow,
          onPress: () => navigation.push("app", { appId: app.id }),
        },
        {
          label: t("roster.unpin"),
          icon: PinOff,
          onPress: () => void intents.update(app.id, { pinned: false }),
        },
        ...moveEntries(pressed.moves, t),
      ]}
      edge="start"
      preview={
        <PinnedTileView tile={{ _tag: "app", app }} height={pressed.anchor.height} selected />
      }
    />
  );
}
