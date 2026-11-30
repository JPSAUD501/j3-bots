// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { useI18n } from "../app/context";
import type { Download } from "../live/appSetup";
import { Button } from "./ui/button";

/**
 * The two steps on a phone: install the APK of the server's release, then
 * open the app at the pairing link. Settings → Devices shows them on a
 * phone, and so does the page a phone opens from the QR code
 * (`AndroidSetupPage`), which loads nothing else of Settings.
 */
export function AndroidSteps({
  downloads,
  opening,
  onOpen,
  problem,
}: {
  readonly downloads: ReadonlyArray<Download>;
  readonly opening: boolean;
  /** Absent where there is no code to open the app with. */
  readonly onOpen: (() => void) | null;
  readonly problem: ReactNode;
}) {
  const { t } = useI18n();
  const apk = downloads[0];
  return (
    <ol className="flex flex-col gap-4 text-start">
      <li className="flex flex-col items-start gap-1.5">
        <span className="text-sm font-medium">1. {t("settings.apps.android.install")}</span>
        {apk !== undefined && (
          <Button size="sm" render={<a href={apk.url} download />}>
            {t("settings.apps.download.apk")}
          </Button>
        )}
        <span className="text-2xs text-pretty text-muted-foreground">
          {t("settings.apps.android.installHow")}
        </span>
      </li>
      <li className="flex flex-col items-start gap-1.5">
        <span className="text-sm font-medium">2. {t("settings.apps.android.connect")}</span>
        {onOpen !== null && (
          <Button size="sm" variant="outline" aria-disabled={opening} onClick={onOpen}>
            {opening ? t("settings.apps.opening") : t("settings.apps.open")}
          </Button>
        )}
        {problem}
      </li>
    </ol>
  );
}
