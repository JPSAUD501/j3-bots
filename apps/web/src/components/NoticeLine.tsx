// SPDX-License-Identifier: AGPL-3.0-or-later
import type { NoticeEntry } from "@j3-bots/contracts";
import {
  CircleAlertIcon,
  CircleArrowUpIcon,
  CirclePauseIcon,
  CornerDownRightIcon,
  OctagonPauseIcon,
  Settings2Icon,
  ShieldAlertIcon,
  UserRoundCheckIcon,
} from "lucide-react";
import { useId, useState } from "react";
import { usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { noticeText } from "@j3-bots/client-runtime/wording";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

/**
 * A quiet line where something stopped, or where a bot changed something the
 * operator should know about, with a way to retry when the server still
 * accepts one, and a way to the settings it names (`noticeSettingsBot`). The engine's technical words, of a failed turn or of why the
 * bot asks before acting, stay behind Details. It is
 * part of the timeline, not an announcement: the header's live region is
 * what tells a screen reader the state changed.
 */
export function NoticeLine({
  entry,
  onRetry,
  onOpenConversation,
  onOpenSettings,
}: {
  entry: NoticeEntry;
  onRetry: () => void;
  onOpenConversation: () => void;
  /** Opens the details of the bot whose setting the notice names, at its settings; null for none. */
  onOpenSettings: (() => void) | null;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const { notice } = entry;
  const details =
    notice._tag === "turn-failed" || notice._tag === "asks-before-acting"
      ? notice.details
      : undefined;
  const [showDetails, setShowDetails] = useState(false);
  const detailsId = useId();
  const failed =
    notice._tag === "turn-failed" ||
    notice._tag === "handoff-failed" ||
    notice._tag === "undelivered";
  const glyph =
    notice._tag === "chain-stopped"
      ? OctagonPauseIcon
      : notice._tag === "waiting-in-conversation"
        ? CirclePauseIcon
        : notice._tag === "operator-named"
          ? UserRoundCheckIcon
          : notice._tag === "asks-before-acting"
            ? ShieldAlertIcon
            : CircleAlertIcon;
  return (
    <div className="my-2 flex flex-col items-center gap-1">
      <div
        className={cn(
          "flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs",
          failed
            ? "text-blocked"
            : notice._tag === "waiting-in-conversation"
              ? "text-waiting"
              : "text-muted-foreground",
        )}
      >
        <Icon icon={glyph} size="sm" />
        <span>{noticeText(notice, ctx)}</span>
        {entry.retryable && (
          <Button variant="ghost" size="sm" onClick={onRetry}>
            {t("notice.retry")}
          </Button>
        )}
        {notice._tag === "waiting-in-conversation" && (
          <Button variant="ghost" size="sm" onClick={onOpenConversation}>
            <Icon icon={CornerDownRightIcon} size="sm" />
            {t("notice.openConversation")}
          </Button>
        )}
        {onOpenSettings !== null && (
          <Button variant="ghost" size="sm" onClick={onOpenSettings}>
            <Icon icon={Settings2Icon} size="sm" />
            {t("notice.openSettings")}
          </Button>
        )}
        {details !== undefined && (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showDetails}
            aria-controls={detailsId}
            onClick={() => setShowDetails((shown) => !shown)}
            className="text-muted-foreground"
          >
            {t("failure.details")}
          </Button>
        )}
      </div>
      {details !== undefined && showDetails && (
        <pre
          id={detailsId}
          className="max-w-full rounded-md bg-muted px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground select-text"
        >
          {details}
        </pre>
      )}
    </div>
  );
}

/** In place of an entry, or a notice, of a kind added after this version of the app. */
export function NeedsUpdateLine() {
  const { t } = usePresentation().i18n;
  return (
    <div className="my-2 flex items-center justify-center gap-x-2 text-center text-xs text-muted-foreground">
      <Icon icon={CircleArrowUpIcon} size="sm" />
      <span>{t("entry.needsUpdate")}</span>
    </div>
  );
}
