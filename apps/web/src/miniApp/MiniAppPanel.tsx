// SPDX-License-Identifier: AGPL-3.0-or-later
import { stateLine } from "@j3-bots/client-runtime/wording";
import type { BotAppId, MiniAppPanel as Panel, RoutineId } from "@j3-bots/contracts";
import { GlobeIcon, SquareIcon } from "lucide-react";
import type { ReactNode } from "react";
import { usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { AppTile } from "../components/apps/parts";
import { LiveBotAvatar } from "../components/avatar/mood";
import { RoutineRow } from "../components/RoutineRow";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { deferred } from "../lib/deferred";
import type { MiniAppCardIntents } from "./WaitingCard";
import { Icon } from "../components/ui/icon";

// Not part of the page's first load: the panel shows a card only while the bot waits on one.
const WaitingCard = deferred(() => import("./pages").then((m) => m.WaitingCard)).Component;

/** What the person can do from the panel, each of its bot. */
export interface MiniAppPanelIntents {
  readonly stop: () => void;
  readonly setRoutine: (routineId: RoutineId, enabled: boolean) => void;
  readonly setBrowser: (on: boolean) => void;
  readonly openApp: (appId: BotAppId) => void;
}

/**
 * A bot's panel in Telegram (decision 0136): what it is doing, with Stop
 * while it works, the cards it waits on in its own conversation, its
 * routines to turn on and off, whether it may use its browser, and the apps
 * it made. `stale` while the panel waits for a socket, showing what it last
 * had.
 */
export function MiniAppPanel({
  panel,
  stale,
  intents,
  cards,
}: {
  readonly panel: Panel;
  readonly stale: boolean;
  readonly intents: MiniAppPanelIntents;
  readonly cards: MiniAppCardIntents;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const { bot, waiting, routines, apps } = panel;
  const { name, title } = bot.profile;
  // The panel does not know which AI the bot thinks with: the line names none.
  const doing = stateLine(bot.state, () => null, ctx);
  return (
    <main className="flex min-h-dvh flex-col bg-background pb-6">
      {stale && (
        <p role="status" className="bg-muted px-4 py-2 text-center text-xs text-muted-foreground">
          {t("miniApp.reconnecting")}
        </p>
      )}
      <section className="flex flex-col items-center px-5 pt-6 pb-4 text-center [--avatar-cutout:var(--background)]">
        <LiveBotAvatar bot={bot} size={72} />
        <h1 className="display-type mt-3 max-w-full text-center text-2xl text-balance wrap-break-word">
          {name}
        </h1>
        {title !== "" && <p className="text-sm text-muted-foreground">{title}</p>}
        {doing !== null && (
          <p
            className={cn(
              "mt-1 text-sm",
              doing.tone === "blocked"
                ? "text-blocked"
                : doing.tone === "waiting"
                  ? "text-waiting"
                  : "text-muted-foreground",
            )}
          >
            {doing.text}
          </p>
        )}
        {bot.stoppable && (
          <Button
            className="mt-4"
            aria-disabled={bot.stopping}
            onClick={() => {
              if (!bot.stopping) intents.stop();
            }}
          >
            <Icon icon={SquareIcon} className="fill-current" />
            {bot.stopping ? t("details.stopping") : t("details.stop")}
          </Button>
        )}
      </section>

      {/* The line under the name and each card already say they wait: no heading repeats it. */}
      {waiting.length > 0 && (
        <section aria-label={t("miniApp.waiting")} className="px-5 pt-5">
          <ul className="flex flex-col gap-3">
            {waiting.map((card) => (
              <li key={card.id}>
                <WaitingCard card={card} cards={cards} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <Section title={t("details.routines")}>
        {routines.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("details.noRoutines", { name })}</p>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {routines.map((routine) => (
              <li key={routine.id}>
                <RoutineRow
                  routine={routine}
                  onToggle={(enabled) => intents.setRoutine(routine.id, enabled)}
                />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t("details.browser")}>
        <div className="flex items-start gap-3">
          <Icon icon={GlobeIcon} className="mt-0.5 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <label htmlFor="mini-app-browser" className="block text-sm">
              {t("details.browser.use")}
            </label>
            <p className="text-xs text-muted-foreground">{t("details.browser.hint", { name })}</p>
            {bot.browser && bot.stoppable && (
              <p className="text-xs text-muted-foreground">
                {t("details.browser.offStops", { name })}
              </p>
            )}
          </div>
          <Switch
            id="mini-app-browser"
            checked={bot.browser}
            disabled={stale}
            onCheckedChange={intents.setBrowser}
          />
        </div>
      </Section>

      {apps.length > 0 && (
        <Section title={t("details.apps")}>
          <ul className="-mx-2 flex flex-col">
            {apps.map((app) => (
              <li key={app.id}>
                <button
                  type="button"
                  onClick={() => intents.openApp(app.id)}
                  className="pressable pressable-row flex w-full min-w-0 items-center gap-3 rounded-md px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                >
                  <AppTile app={app} size={32} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{app.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </main>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="px-5 pt-5">
      <h2 className="mb-2 text-xs font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

/** The page when there is no panel to show: one sentence, centered. */
export function MiniAppNotice({ text }: { readonly text: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-6 text-center">
      <p role="status" className="text-sm text-muted-foreground">
        {text}
      </p>
    </main>
  );
}
