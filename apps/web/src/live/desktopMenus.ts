// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DeviceId, Language, RosterItem } from "@j3-bots/contracts";
import {
  type BrowserConnections,
  type BrowserHome,
  type BrowserStartup,
  type LookingAtSettings,
  MAX_STARTUP_PAGES,
  type ShortcutStatus,
  StartupPage,
} from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../app/context";
import { usePreferences } from "../preferences/preferences";
import type {
  DesktopConnections,
  DesktopHome,
  DesktopLookingAt,
  DesktopShortcut,
  DesktopSpelling,
  DesktopStartup,
} from "../shell/data";
import { type Desktop, desktop } from "./desktop";
import { desktopScreen } from "./desktopScreen";
import { trayReport } from "./tray";

// What the desktop app's window, menus, tray and global shortcuts need from the page.

/** Tells the desktop app the language the page shows, which its menus follow. */
export function useReportLanguage(): void {
  const { locale } = useI18n();
  useEffect(() => {
    desktop?.reportLanguage(locale);
  }, [locale]);
}

/**
 * Tells the desktop app the appearance the operator chose and the theme's
 * window colors, as the page starts and as they change, so its windows fill
 * with the theme's canvas, now and from its next launch's first paint.
 */
export function useReportAppearance(): void {
  const { appearance, look } = usePreferences();
  const colors = look?.window ?? null;
  useEffect(() => {
    desktop?.reportAppearance(appearance, colors);
  }, [appearance, colors]);
}

/**
 * Tells the desktop app's tray what needs the operator in `roster`, under
 * `pairing`, as it changes, and that nothing does once this page stops
 * following that pairing.
 */
export function useReportTray(
  roster: ReadonlyArray<RosterItem> | null,
  pairing: DeviceId | null,
): void {
  const report = useMemo(() => trayReport(roster, pairing), [roster, pairing]);
  useEffect(() => {
    desktop?.reportTray(report);
  }, [report]);
  useEffect(() => () => desktop?.reportTray(trayReport(null, null)), []);
}

/**
 * Tells the desktop app which bot its shortcut puts on the screen: the
 * primary one of `roster`, under `pairing`, while the server serves it, and
 * none once this page stops following that pairing.
 */
export function useReportScreenHome(
  roster: ReadonlyArray<RosterItem> | null,
  pairing: DeviceId | null,
  served: boolean,
): void {
  const primary = roster?.find((row) => row._tag === "bot" && row.bot.primary);
  const bot = served && primary?._tag === "bot" ? primary.bot : null;
  const id = bot?.id;
  const name = bot?.profile.name;
  const avatar = bot?.profile.avatar;
  useEffect(() => {
    desktopScreen?.home(
      pairing === null || id === undefined || name === undefined || avatar === undefined
        ? null
        : { bot: { id, name, avatar }, pairing },
    );
  }, [pairing, id, name, avatar]);
  useEffect(() => () => desktopScreen?.home(null), []);
}

/** Where the desktop app keeps one of its global shortcuts. */
type ShortcutKept = Pick<Desktop, "shortcutStatus" | "setShortcut">;

/** The desktop app's shortcut for quick access; see `useShortcut`. */
export const useDesktopShortcut = () => useShortcut(desktop);

/** Its shortcut that puts the primary bot on the screen (decision 0192); see `useShortcut`. */
export const useDesktopScreenShortcut = () => useShortcut(desktopScreen);

/** A global shortcut, read once; absent in a browser, and until the app answers. */
function useShortcut(app: ShortcutKept | null): DesktopShortcut | undefined {
  const [status, setStatus] = useState<ShortcutStatus | null>(null);
  useEffect(() => {
    let current = true;
    void app?.shortcutStatus().then((read) => {
      if (current && read !== null) setStatus(read);
    });
    return () => {
      current = false;
    };
  }, [app]);
  if (app === null || status === null) return undefined;
  return {
    status,
    change: (accelerator) =>
      app.setShortcut(accelerator).then((change) => {
        if (change !== null) setStatus(change.status);
        return change;
      }),
  };
}

/** The languages the browser checks spelling in, read once; absent in a browser, and until the app answers. */
export function useDesktopSpelling(): DesktopSpelling | undefined {
  const [chosen, setChosen] = useState<ReadonlyArray<Language> | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void desktop?.browser.spelling().then((read) => {
      if (current && read !== null) setChosen(read.chosen);
    });
    return () => {
      current = false;
    };
  }, []);
  const app = desktop;
  if (app === null || chosen === undefined) return undefined;
  return {
    chosen,
    change: (asked) =>
      app.browser.setSpelling({ chosen: asked }).then((kept) => {
        if (kept !== null) setChosen(kept.chosen);
        return kept;
      }),
  };
}

/** How the desktop app connects to sites; absent in a browser, and until the app answers. */
export function useDesktopConnections(): DesktopConnections | undefined {
  const [chosen, setChosen] = useState<BrowserConnections | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void desktop?.browser.connections().then((read) => {
      if (current && read !== null) setChosen(read);
    });
    return () => {
      current = false;
    };
  }, []);
  const app = desktop;
  if (app === null || chosen === undefined) return undefined;
  return {
    chosen,
    change: (asked) =>
      app.browser.setConnections(asked).then((kept) => {
        if (kept !== null) setChosen(kept);
        return kept;
      }),
  };
}

/** The browser's home, read once; absent in a browser, and until the app answers. */
export function useDesktopHome(): DesktopHome | undefined {
  const [home, setHome] = useState<BrowserHome | null>(null);
  useEffect(() => {
    let current = true;
    void desktop?.browser.home().then((read) => {
      if (current && read !== null) setHome(read);
    });
    return () => {
      current = false;
    };
  }, []);
  const app = desktop;
  if (app === null || home === null) return undefined;
  return {
    home,
    change: (asked) =>
      app.browser.setHome(asked).then((kept) => {
        if (kept !== null) setHome(kept);
        return kept;
      }),
  };
}

const isStartupPage = Schema.is(StartupPage);

/** What the browser shows as the app starts, read once; absent in a browser, and until the app answers. */
export function useDesktopStartup(): DesktopStartup | undefined {
  const [chosen, setChosen] = useState<BrowserStartup | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void desktop?.browser.startup().then((read) => {
      if (current && read !== null) setChosen(read);
    });
    return () => {
      current = false;
    };
  }, []);
  const app = desktop;
  if (app === null || chosen === undefined) return undefined;
  return {
    chosen,
    change: (asked) =>
      app.browser.setStartup(asked).then((kept) => {
        if (kept !== null) setChosen(kept);
        return kept;
      }),
    // The pages of the shared tabs, as Chrome's "Use current pages": no private tab's.
    currentPages: () =>
      app.browser
        .state()
        .then((state) =>
          [...new Set((state?.tabs ?? []).filter((tab) => !tab.private).map((tab) => tab.url))]
            .filter(isStartupPage)
            .slice(0, MAX_STARTUP_PAGES),
        ),
  };
}

/** What quick access reads of the window in front, read once; absent in a browser, and until the app answers. */
export function useDesktopLookingAt(): DesktopLookingAt | undefined {
  const [settings, setSettings] = useState<LookingAtSettings | null>(null);
  useEffect(() => {
    let current = true;
    void desktop?.lookingAt().then((read) => {
      if (current && read !== null) setSettings(read);
    });
    return () => {
      current = false;
    };
  }, []);
  const app = desktop;
  if (app === null || settings === null) return undefined;
  const kept = (read: LookingAtSettings | null) => {
    if (read !== null) setSettings(read);
    return read;
  };
  return {
    settings,
    change: (change) => app.setLookingAt(change).then(kept),
    askScreenAccess: () => app.askScreenAccess().then(kept),
  };
}
