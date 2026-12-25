// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecretsHandle } from "@j3-bots/client-runtime";
import { browserStripRow } from "@j3-bots/desktop-bridge";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import { useEffect, useLayoutEffect, useMemo } from "react";
import { RosterProvider } from "../../app/context";
import { server, StartedClientProvider } from "../../live/client";
import type { Desktop } from "../../live/desktop";
import { desktopExtensions } from "../../live/desktopExtensions";
import { themesIntents, useThemesView } from "../../live/themes";
import { giveStockDark } from "../../preferences/preferences";
import { ThemeRuntime } from "../../themes/ThemeRuntime";
import { useReportWindowControls } from "../../live/windowControls";
import { BrowserProvider, useBrowser } from "../context";
import { onWindows } from "./controls";
import { DesktopBrowser } from "./DesktopBrowser";
import { useBrowserForms } from "./forms";
import { useBrowserLogins } from "./logins";
import { useBarPresence } from "./presence/bar";
import { usePageNamer } from "./internal/InternalPage";
import { frontOf, tabName, useDesktopBrowser, windowHere } from "./state";

/** The browser's own window, in the theme the main window shows, with who is on each tab. */
export function BrowserWindowLive({ app }: { readonly app: Desktop }) {
  if (server === null) return null;
  return (
    <StartedClientProvider origin={server} starting={null}>
      <Themed app={app} />
    </StartedClientProvider>
  );
}

function Themed({ app }: { readonly app: Desktop }) {
  const j3 = useJ3Client();
  const themes = useThemesView(j3);
  const intents = useMemo(() => themesIntents(j3), [j3]);
  const named = usePageNamer();
  const state = useDesktopBrowser(app.browser);
  // Its tab strip is its top row, which its controls share, with the band a restored window
  // resizes from on Windows above it.
  const fills = state !== null && windowHere(state)?.fills === true;
  useReportWindowControls(app, browserStripRow({ windows: onWindows, fills }));
  // The window goes by the name the person gave it, else by its tab in front, as Chrome's does.
  const front = state === null ? null : frontOf(state);
  const name = state === null ? "" : (windowHere(state)?.name ?? "");
  const title = name !== "" ? name : front === null ? "J3 Browser" : tabName(front, named);
  useEffect(() => {
    document.title = title;
  }, [title]);
  // A private window is drawn dark in the stock theme, whatever theme the
  // person picked, so it never passes for one of their windows (decision 0169).
  const privately = state !== null && windowHere(state)?.kind === "private";
  useLayoutEffect(() => {
    giveStockDark(privately);
  }, [privately]);
  const roster = useReadable(j3.roster);
  return (
    <ThemeRuntime themes={themes} intents={intents}>
      <RosterProvider roster={roster._tag === "ready" ? roster.value : []} engine={null}>
        <BrowserProvider source={j3}>
          <div className="h-dvh w-dvw">
            <WindowBrowser app={app} secrets={j3.secrets} />
          </div>
        </BrowserProvider>
      </RosterProvider>
    </ThemeRuntime>
  );
}

function WindowBrowser({
  app,
  secrets,
}: {
  readonly app: Desktop;
  readonly secrets: SecretsHandle;
}) {
  const presence = useBarPresence();
  const { source } = useBrowser();
  const view = useReadable(secrets.view);
  const logins = useBrowserLogins({ view, intents: secrets });
  const forms = useBrowserForms({ view, intents: secrets });
  // Here whenever `app` is: both are the app's bridge, decoded.
  if (desktopExtensions === null) return null;
  return (
    <DesktopBrowser
      bridge={app.browser}
      extensions={desktopExtensions}
      bookmarks={source.bookmarks}
      readingList={source.readingList}
      tabGroups={source.tabGroups}
      presence={presence}
      logins={logins}
      forms={forms}
      // The person's sign-ins are kept in the main window's settings.
      onSignIns={() => app.browser.command({ _tag: "settings", at: "sites" })}
    />
  );
}
