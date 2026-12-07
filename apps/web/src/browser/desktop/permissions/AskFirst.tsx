// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { AppScheme, DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import { useI18n } from "../../../app/context";

/**
 * Takes back the person's "always" for a site's links of another app: it
 * asks again before it opens the next (decision 0166). `tab` names the
 * private tab the decision is for; `null` is for the shared tabs.
 */
export function AskFirst({
  origin,
  scheme,
  tab,
  command,
}: {
  readonly origin: string;
  readonly scheme: AppScheme;
  readonly tab: BrowserTabRef | null;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="pressable h-7 shrink-0 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
      aria-label={t("desktopBrowser.apps.askFirst.label", { scheme: `${scheme}:` })}
      onClick={() => command({ _tag: "askSiteApp", origin, scheme, tab })}
    >
      {t("desktopBrowser.apps.askFirst")}
    </button>
  );
}
