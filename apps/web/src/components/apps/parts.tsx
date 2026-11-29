// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSummary, BotId } from "@j3-bots/contracts";
import { useBots, useI18n } from "../../app/context";
import { tintOf } from "../../lib/botTint";
import { cn } from "../../lib/cn";
import { deferred } from "../../lib/deferred";
import { FaceOf } from "../avatar/TeamAvatars";

// The icons are fetched the first time an app is drawn: a roster with no app
// pinned loads none of them.
const AppGlyph = deferred(() => import("./glyphs").then((module) => module.AppGlyph)).Component;

/**
 * The name of the bot that made an app, as a sentence names it: a deleted
 * bot is "a deleted bot", as in a room's lines.
 */
export function useMakerName(madeBy: BotId): string {
  const { t } = useI18n();
  return useBots().get(madeBy)?.profile.name ?? t("eventLine.deletedBot");
}

/**
 * An app's mark: its icon on a rounded square in the color of the bot that
 * made it, neutral once that bot is deleted. With `badge`, the maker's face
 * sits on its corner, as on a Pinned tile, where it says whose app it is.
 */
export function AppTile({
  app,
  size,
  badge = false,
  className,
}: {
  app: Pick<BotAppSummary, "icon" | "madeBy">;
  size: number;
  badge?: boolean;
  className?: string;
}) {
  const maker = useBots().get(app.madeBy);
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-[28%] bg-[color-mix(in_oklab,var(--tint)_16%,var(--background))] text-(--tint)",
        tintOf(maker?.profile.avatar ?? null),
        className,
      )}
      style={{ width: size, height: size }}
    >
      <AppGlyph icon={app.icon} size={size * 0.48} />
      {badge && (
        <span className="absolute -end-1 -bottom-1 inline-flex">
          <FaceOf botId={app.madeBy} size={Math.round(size * 0.38)} cutout />
        </span>
      )}
    </span>
  );
}
