// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MiniAppClient, MiniAppShownResult } from "@j3-bots/client-runtime";
import { type EntryId, MINI_APP_FRAME_PATH, MINI_APP_VISUAL_FRAME_PATH } from "@j3-bots/contracts";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../app/context";
import { AppFramePage } from "../components/appFramePage";
import { type ConnectorAppAccess, ConnectorAppBlock } from "../components/ConnectorAppCard";
import { VisualFill } from "../components/VisualCard";
import { VisualFramePage } from "../components/visualFramePage";
import { saveBytes } from "../live/openFile";
import { openLink } from "./bridge";
import { MiniAppNotice } from "./MiniAppPanel";

/**
 * What a message of the bot's Telegram conversation opens here, filling the
 * page: a visual the bot showed, or a connector's app its reply opened, each
 * in a frame under a policy that lets Telegram's web client frame the page.
 * One no longer there says so.
 */
export function MiniAppShown({
  client,
  entryId,
}: {
  readonly client: MiniAppClient;
  readonly entryId: EntryId;
}) {
  const { t } = useI18n();
  const [result, setResult] = useState<MiniAppShownResult | null>(null);

  useEffect(() => {
    let current = true;
    void client.shown(entryId).then((shown) => {
      if (current) setResult(shown);
    });
    return () => {
      current = false;
    };
  }, [client, entryId]);

  const access = useMemo<ConnectorAppAccess>(
    () => ({
      server: new URL(window.location.origin),
      platform: "web",
      open: client.connectorApps.open,
      callTool: client.connectorApps.callTool,
      readResource: client.connectorApps.readResource,
      setContext: client.connectorApps.setContext,
      // The person writes to the bot in Telegram itself.
      sendMessage: () => Promise.resolve(false),
      openLink,
      save: (files) => {
        for (const file of files) saveBytes(file.name, file.bytes);
      },
    }),
    [client],
  );

  if (result === null) return <main className="min-h-dvh bg-background" />;
  switch (result._tag) {
    case "gone":
      return <MiniAppNotice text={t("miniApp.shownGone")} />;
    case "failed":
      return <MiniAppNotice text={t("miniApp.failed")} />;
    case "shown": {
      const { shown } = result;
      return shown._tag === "visual" ? (
        <VisualFramePage value={MINI_APP_VISUAL_FRAME_PATH}>
          <main className="flex h-dvh flex-col bg-surface">
            <h1 className="display-type truncate border-b border-border px-4 py-3 text-lg">
              {shown.visual.title}
            </h1>
            <VisualFill visual={shown.visual} />
          </main>
        </VisualFramePage>
      ) : (
        <AppFramePage value={MINI_APP_FRAME_PATH}>
          <main className="flex min-h-dvh flex-col bg-background p-3 [--layout-card-width:100%]">
            <ConnectorAppBlock app={shown.app} access={access} />
          </main>
        </AppFramePage>
      );
    }
  }
}
