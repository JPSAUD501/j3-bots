// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotBrowsing, botBrowsing } from "@j3-bots/client-runtime/presentation";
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
import { useViewerTabs } from "./tabs.ts";

/**
 * In the roster's header while a bot is on a tab: a globe that opens the
 * live view on that tab, the selected bot's when it browses, else the one
 * that most needs the person. Its dot says a bot is on a tab, breathes
 * while the bot acts there, and turns amber while it waits for this phone's
 * use of its tab. The way to the tabs with the browsing bar turned off.
 */
export function BrowserButton({ selected }: { readonly selected: BotId | null }) {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const bots = useBots();
  const { tabs } = useViewerTabs(selected ?? bots.keys().next().value ?? null);
  const on = tabs === null ? [] : [...bots.keys()].flatMap((id) => botBrowsing(tabs, id) ?? []);
  const first = on.find(({ botId }) => botId === selected) ?? on.toSorted(byNeed)[0];
  const bot = first === undefined ? undefined : bots.get(first.botId);
  if (first === undefined || bot === undefined) return null;
  const { tab } = first;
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
      <Icon icon={Globe} size={20} color="accent-foreground" />
      <Dot waits={waits} breathes={acting} />
    </PressScale>
  );
}

/** How much a bot on a tab needs the person: one that waits, then one that acts. */
const needOf = ({ botId, tab }: BotBrowsing) =>
  tab.holder._tag === "you" ? 0 : tab.acting === botId ? 1 : 2;
const byNeed = (a: BotBrowsing, b: BotBrowsing) => needOf(a) - needOf(b);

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
