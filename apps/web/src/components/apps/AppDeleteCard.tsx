// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppDeleteEntry } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { Trash2Icon } from "lucide-react";
import { useId } from "react";
import { useApps, useBots, useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { useFocusAfterActions } from "../../lib/useFocusAfterActions";
import { CardFrame, useClosedHere } from "../CardFrame";
import { Button } from "../ui/button";
import { AppTile } from "./parts";
import { Icon } from "../ui/icon";

/** What a closed card says, by how it closed. */
const CLOSED: Record<Exclude<BotAppDeleteEntry["status"], "pending">, KeyWith<"name">> = {
  deleted: "appDelete.deleted",
  declined: "appDelete.declined",
  withdrawn: "appDelete.withdrawn",
};

/**
 * A bot asks before it deletes an app (decision 0131), in the words the Apps
 * page asks in: Delete deletes it, its records and every version; Keep
 * leaves it. Once answered, or once the app is deleted another way, the card
 * says how it ended, quietly.
 */

export function AppDeleteCard({
  entry,
  onDelete,
  onKeep,
  submitting = false,
}: {
  entry: BotAppDeleteEntry;
  onDelete: () => void;
  onKeep: () => void;
  /** An answer is on its way: the card takes no second one. */
  submitting?: boolean;
}) {
  const { t } = useI18n();
  const outcomeId = useId();
  const bot = useBots().get(entry.author.botId)?.profile.name ?? t("bot.unknown");
  const pending = entry.status === "pending";
  const { target, actions } = useFocusAfterActions<HTMLElement>(pending);
  const { closedHere } = useClosedHere(pending);
  const { name } = entry.app;
  // Drawn in its maker's color while the library has it; a bot asks only of the apps it made.
  const madeBy = useApps()?.get(entry.app.appId)?.madeBy ?? entry.author.botId;
  return (
    <CardFrame
      ref={target}
      icon={<Icon icon={Trash2Icon} />}
      title={t("appDelete.title", { name })}
      attention={pending}
      entryId={entry.id}
      describedBy={pending ? undefined : outcomeId}
    >
      <div className="flex items-center gap-3">
        <AppTile app={{ icon: entry.app.icon, madeBy }} size={32} />
        <span className="min-w-0 truncate text-sm font-medium">{name}</span>
      </div>
      {pending ? (
        <>
          <p className="text-sm">{t("appDelete.asks", { bot })}</p>
          <div className="flex justify-end gap-2" {...actions}>
            <Button
              size="sm"
              aria-disabled={submitting}
              onClick={() => {
                if (!submitting) onKeep();
              }}
            >
              {t("appDelete.keep")}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              aria-disabled={submitting}
              onClick={() => {
                if (!submitting) onDelete();
              }}
            >
              {t("appDelete.delete")}
            </Button>
          </div>
        </>
      ) : (
        <p id={outcomeId} className={cn("text-xs text-muted-foreground", closedHere && "arrive")}>
          {t(CLOSED[entry.status], { name })}
        </p>
      )}
    </CardFrame>
  );
}
