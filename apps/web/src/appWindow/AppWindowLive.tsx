// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  J3ClientProvider,
  useJ3Client,
  useReadable,
  useSettings,
} from "@j3-bots/client-runtime/react";
import type { BotAppId } from "@j3-bots/contracts";
import { CONTROLS_ROW } from "@j3-bots/desktop-bridge";
import { use, useMemo } from "react";
import { OperatorTimeZone } from "../app/clock";
import { RosterProvider } from "../app/context";
import type { BotAppServer } from "../components/apps/access";
import { useBotAppServer } from "../live/botApps";
import { client, server } from "../live/client";
import type { Desktop } from "../live/desktop";
import { useNotice } from "../live/notices";
import { themesIntents, useThemesView } from "../live/themes";
import { useReportWindowControls } from "../live/windowControls";
import { ThemeRuntime } from "../themes/ThemeRuntime";
import { AppWindow } from "./AppWindow";

/**
 * A bot app in a window of its own, beside the main one, as the desktop app
 * opens it: the app filling the window under its header, in the theme the
 * main window shows. It keeps its own connection, as the browser's window
 * does, and follows the app as the main window does: its data, a new
 * version, archived or read-only, and deleted, which it says quietly.
 */
export function AppWindowLive({ app, appId }: { readonly app: Desktop; readonly appId: BotAppId }) {
  // No server, as once the bots moved away: the app closes this window before it gets here.
  if (server === null || app.moved !== null) return null;
  return (
    <J3ClientProvider client={use(client(server))}>
      <Connected app={app} appId={appId} />
    </J3ClientProvider>
  );
}

function Connected({ app, appId }: { readonly app: Desktop; readonly appId: BotAppId }) {
  const j3 = useJ3Client();
  const themes = useThemesView(j3);
  const themeIntents = useMemo(() => themesIntents(j3), [j3]);
  const settings = useSettings();
  const listed = useReadable(j3.roster);
  const kept = useReadable(j3.apps.supported);
  const library = useReadable(j3.apps.library);
  const apps = kept && library._tag === "ready" ? library.value.apps : null;
  const { say, toast } = useNotice();
  const botApps = useBotAppServer(j3, say);
  // Already in its own window: it opens no other.
  const access = useMemo<BotAppServer>(() => ({ ...botApps, openWindow: null }), [botApps]);
  // Its header is the window's top row, which the window's controls share.
  useReportWindowControls(app, CONTROLS_ROW.appWindow);

  return (
    <ThemeRuntime themes={themes} intents={themeIntents}>
      <OperatorTimeZone timeZone={settings._tag === "ready" ? settings.value.timeZone : null}>
        <RosterProvider
          roster={listed._tag === "ready" ? listed.value : []}
          engine={null}
          apps={apps}
        >
          <AppWindow appId={appId} apps={apps} access={access} />
          {toast}
        </RosterProvider>
      </OperatorTimeZone>
    </ThemeRuntime>
  );
}
