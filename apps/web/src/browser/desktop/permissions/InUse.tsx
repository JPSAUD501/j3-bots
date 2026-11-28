// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCapture } from "@j3-bots/desktop-bridge";
import { useI18n } from "../../../app/context";
import { cn } from "../../../lib/cn";
import { usePermissionWords } from "./words";

/** What a tab's page captures, in words for its name: `null` while it captures nothing. */
export function useInUse(using: ReadonlyArray<BrowserCapture>): string | null {
  const { t } = useI18n();
  const { words } = usePermissionWords();
  return using.length === 0 ? null : t("desktopBrowser.permissions.using", { what: words(using) });
}

/**
 * A red dot on a tab whose page captures the camera, the microphone or the
 * screen, from when the person let it until the page goes. The tab's name
 * says it in words, for its tooltip and a screen reader.
 */
export function InUse({
  using,
  className,
}: {
  readonly using: ReadonlyArray<BrowserCapture>;
  readonly className?: string;
}) {
  if (using.length === 0) return null;
  return (
    <span
      aria-hidden
      className={cn("pointer-events-none size-2 shrink-0 rounded-full bg-blocked", className)}
    />
  );
}
