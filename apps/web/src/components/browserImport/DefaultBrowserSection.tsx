// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import type { DefaultBrowserHandle } from "../../browser/desktop/defaultBrowser";
import { Section, SwitchRow } from "../SettingsSection";
import { Button } from "../ui/button";
import { SkeletonRows } from "../ui/skeleton";

/**
 * In the desktop app, the app as the system's web browser, and whether links
 * in conversations open in its browser. Read again as the page opens: the
 * person may have changed the default in the system's settings since.
 */
export function DefaultBrowserSection({ handle }: { readonly handle: DefaultBrowserHandle }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState<"idle" | "pending" | "asked">("idle");
  const { refresh, state } = handle;
  useEffect(refresh, []);
  if (state === null)
    return (
      <Section title={t("desktopBrowser.import.default.title")}>
        <SkeletonRows count={1} />
      </Section>
    );
  const windows = state.how === "system-settings";
  return (
    <Section title={t("desktopBrowser.import.default.title")}>
      {state.isDefault === "yes" ? (
        <p className="text-sm">{t("desktopBrowser.import.default.is")}</p>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm">{t("desktopBrowser.import.default.isNot")}</p>
          {windows && (
            <p className="text-2xs text-muted-foreground">
              {t("desktopBrowser.import.default.windows")}
            </p>
          )}
          <Button
            size="sm"
            aria-disabled={asking === "pending"}
            onClick={() => {
              if (asking === "pending") return;
              setAsking("pending");
              void handle.make().then(() => setAsking("asked"));
            }}
          >
            {t(
              windows
                ? "desktopBrowser.import.default.openSettings"
                : "desktopBrowser.import.default.make",
            )}
          </Button>
          {asking === "asked" && !windows && (
            <p role="status" className="text-2xs text-muted-foreground">
              {t("desktopBrowser.import.default.notYet")}
            </p>
          )}
        </div>
      )}
      <SwitchRow
        label={t("desktopBrowser.import.links")}
        hint={t("desktopBrowser.import.links.hint")}
        checked={state.openLinks}
        readOnly={false}
        onChange={(on) => void handle.setOpenLinks(on)}
      />
    </Section>
  );
}
