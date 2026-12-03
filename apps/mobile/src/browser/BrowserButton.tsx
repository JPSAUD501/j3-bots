// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { Globe } from "lucide-react-native";
import { View } from "react-native";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import { useReducedMotion, useStep } from "../motion.ts";
import type { Navigation } from "../navigation.tsx";
import { useBots } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { globeOpens } from "./globe.ts";
import { useViewerTabs } from "./tabs.ts";

/**
 * In the roster's header: a globe that opens the live view on the tab a bot
 * is on, the selected bot's when it browses, else the one that most needs
 * the person. On a server that shares its tabs it is always there, so the
 * person can open the server's browser and start a tab of their own: with no
 * bot on a tab, it opens the live view from the selected bot, or the first
 * bot, on its front tab. From a server before shared tabs it shows only
 * while a bot is on a tab. Its dot says a bot is on a tab, breathes while
 * the bot acts there, and turns amber while it waits for this phone's use of
 * its tab. The way to the tabs with the browsing bar turned off.
 */
export function BrowserButton({ selected }: { readonly selected: BotId | null }) {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const bots = useBots();
  const order = [...bots.keys()];
  const { tabs, shared } = useViewerTabs(selected ?? order[0] ?? null);
  const opens = globeOpens({ bots: order, selected, tabs, shared });
  if (opens === null) return null;
  const bot = opens._tag === "tab" ? bots.get(opens.botId) : undefined;
  if (opens._tag === "front" || bot === undefined) {
    return (
      <PressScale
        depth="round"
        accessibilityRole="button"
        accessibilityLabel={t("browser.open")}
        onPress={() => navigation.push("browser", { botId: opens.botId })}
        className="size-11 items-center justify-center rounded-pill active:bg-muted"
      >
        <Icon icon={Globe} size="lg" color="accent-foreground" />
      </PressScale>
    );
  }
  const { tab } = opens;
  const name = bot.profile.name;
  const waits = tab.holder._tag === "you";
  const acting = !waits && tab.acting === bot.id;
  return (
    <PressScale
      depth="round"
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
      className="size-11 items-center justify-center rounded-pill active:bg-muted"
    >
      <Icon icon={Globe} size="lg" color="accent-foreground" />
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
