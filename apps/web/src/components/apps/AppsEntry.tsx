// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSummary } from "@j3-bots/contracts";
import { LayoutGridIcon } from "lucide-react";
import type { ReactElement } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Hint } from "../ui/tooltip";
import { rosterEntry } from "../rosterEntry";
import { Icon } from "../ui/icon";

/**
 * The way into the Apps page, in the roster's footer with Settings: a row
 * with how many apps are in use in the whole roster, the grid alone on the
 * rail. Only from a server that keeps bot apps, once they load.
 */
export function AppsEntry({
  apps,
  selected,
  compact,
  render,
}: {
  readonly apps: ReadonlyArray<BotAppSummary>;
  /** The Apps screen shows. */
  readonly selected: boolean;
  readonly compact: boolean;
  /** The link it renders as. */
  readonly render: ReactElement;
}) {
  const { t } = useI18n();
  const inUse = apps.filter((app) => !app.archived).length;
  const button = (
    <Button
      variant="ghost-muted"
      size={compact ? "icon" : "default"}
      render={render}
      aria-label={compact ? t("apps.entryCount", { count: inUse }) : undefined}
      aria-current={selected ? "page" : undefined}
      data-selected={selected ? "" : undefined}
      className={
        compact
          ? "data-selected:bg-muted data-selected:text-foreground"
          : cn(rosterEntry, "data-selected:bg-muted data-selected:text-foreground")
      }
    >
      <Icon icon={LayoutGridIcon} />
      {!compact && (
        <>
          <span className="flex-1 text-start">{t("apps.entry")}</span>
          {inUse > 0 && (
            <span aria-hidden className="text-xs text-muted-foreground tabular-nums">
              {inUse}
            </span>
          )}
        </>
      )}
    </Button>
  );
  return compact ? <Hint label={t("apps.entry")}>{button}</Hint> : button;
}
