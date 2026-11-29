// SPDX-License-Identifier: AGPL-3.0-or-later
import { botBrowsing } from "@j3-bots/client-runtime/presentation";
import type { Bot } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { Globe } from "lucide-react-native";
import { View } from "react-native";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import { useReducedMotion, useStep } from "../motion.ts";
import type { Navigation } from "../navigation.tsx";
import { PressScale } from "../press.tsx";
import { useViewerTabs } from "./tabs.ts";

/**
 * In a bot's conversation's header while the bot is on a tab: a globe that
 * opens the live view on that tab, with a dot that says the bot is on one.
 * The dot breathes while the bot acts there, and turns amber while it waits
 * for this phone's use of its tab. The way to the tab with the browsing bar
 * turned off.
 */
export function BrowserButton({ bot }: { readonly bot: Bot }) {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const { tabs } = useViewerTabs(bot.id);
  const browsing = tabs === null ? null : botBrowsing(tabs, bot.id);
  if (browsing === null) return null;
  const { tab } = browsing;
  const name = bot.profile.name;
  const waits = tab.holder._tag === "you";
  const acting = !waits && tab.acting === bot.id;
  return (
    <PressScale
      depth="control"
      accessibilityRole="button"
      accessibilityLabel={t("browser.header.open", { name })}
      accessibilityHint={
        waits
          ? t("browser.line.waitsForYou.one", { names: name })
          : acting
            ? t("browser.line.acting", { name })
            : t("browser.header.onTab", { name })
      }
      onPress={() => navigation.push("browser", { botId: bot.id, ref: tab.ref })}
      className="size-11 items-center justify-center"
    >
      <Icon icon={Globe} size={20} color="accent-muted-foreground" />
      <Dot waits={waits} breathes={acting} />
    </PressScale>
  );
}

function Dot({ waits, breathes }: { readonly waits: boolean; readonly breathes: boolean }) {
  const reduced = useReducedMotion();
  const step = useStep(1400, 8, breathes && !reduced);
  // 0 at rest, 1 at the breath's deepest, halfway through.
  const depth = breathes ? 1 - Math.abs(step - 4) / 4 : 0;
  return (
    <View
      style={{ opacity: 1 - 0.5 * depth, transform: [{ scale: 1 - 0.25 * depth }] }}
      className={`absolute end-2 top-2 size-2.5 rounded-pill border-2 border-background ${
        waits ? "bg-waiting" : "bg-success"
      }`}
    />
  );
}
