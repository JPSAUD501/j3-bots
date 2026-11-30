// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSummary, BotId } from "@j3-bots/contracts";
import { useBotFaces, useI18n } from "../../app/context";
import { tintOf } from "../../lib/botTint";
import { cn } from "../../lib/cn";
import { deferred } from "../../lib/deferred";

// The icons are fetched the first time an app is drawn: a roster with no app
// pinned loads none of them.
const AppGlyph = deferred(() => import("./glyphs").then((module) => module.AppGlyph)).Component;

/**
 * The name of the bot that made an app, as a sentence names it: a deleted
 * bot is "a deleted bot", as in a room's lines.
 */
export function useMakerName(madeBy: BotId): string {
  const { t } = useI18n();
  return useBotFaces().get(madeBy)?.profile.name ?? t("eventLine.deletedBot");
}

/**
 * An app's mark: its icon on a rounded square in the color of the bot that
 * made it, neutral once that bot is deleted.
 */
export function AppTile({
  app,
  size,
  className,
}: {
  app: Pick<BotAppSummary, "icon" | "madeBy">;
  size: number;
  className?: string;
}) {
  const maker = useBotFaces().get(app.madeBy);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[28%] bg-[color-mix(in_oklab,var(--tint)_16%,var(--background))] text-(--tint)",
        tintOf(maker?.profile.avatar ?? null),
        className,
      )}
      style={{ width: size, height: size }}
    >
      <AppGlyph icon={app.icon} size={size * 0.48} />
    </span>
  );
}
