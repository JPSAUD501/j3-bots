// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppId, BotAppSummary } from "@j3-bots/contracts";
import { useEffect, useState } from "react";
import { useI18n } from "../app/context";
import type { BotAppServer } from "../components/apps/access";
import { botAppBlock } from "../components/apps/deferred";
import { OwnWindowStage } from "../components/AppStage";

// The app's frame and its host are not part of the window's first load: they
// are fetched as the page starts, beside its connection, which takes longer,
// so they are here by the time the app is known.
const BotAppBlock = botAppBlock.Component;
botAppBlock.preload().catch(() => undefined);

/**
 * One app filling a window of its own, under its header, named after it.
 * `apps` is the library, null until it loads. An app deleted while its
 * window is open keeps its header and says so; one already gone as the
 * window opens says only that.
 */
export function AppWindow({
  appId,
  apps,
  access,
}: {
  readonly appId: BotAppId;
  readonly apps: ReadonlyArray<BotAppSummary> | null;
  readonly access: BotAppServer;
}) {
  const { t } = useI18n();
  const found = apps?.find((each) => each.id === appId) ?? null;
  // The app as last seen, which its header keeps showing once it is gone.
  const [seen, setSeen] = useState<BotAppSummary | null>(found);
  if (found !== null && found !== seen) setSeen(found);
  const title = seen?.name ?? null;
  useEffect(() => {
    if (title !== null) document.title = title;
  }, [title]);
  return (
    <OwnWindowStage>
      <main className="flex h-dvh w-dvw flex-col bg-surface">
        {seen === null ? (
          <>
            {/* The window's top row all the same, which moves it and its controls share. */}
            <div className="window-row h-11 shrink-0 border-b border-border" />
            <p role="status" className="px-4 py-10 text-center text-sm text-muted-foreground">
              {apps === null ? t("apps.loading") : t("botApp.deleted")}
            </p>
          </>
        ) : (
          <BotAppBlock
            app={{ appId, name: seen.name, icon: seen.icon }}
            madeBy={seen.madeBy}
            access={access}
            place="window"
          />
        )}
      </main>
    </OwnWindowStage>
  );
}
