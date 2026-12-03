// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type TelegramButton as ButtonState,
  telegramButton,
} from "@j3-bots/client-runtime/presentation";
import type { TelegramSummary } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { MessagesSquareIcon } from "lucide-react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Hint } from "../ui/tooltip";
import { Icon } from "../ui/icon";

const labels: Record<ButtonState, KeyWith<"name">> = {
  quiet: "telegram.button.open",
  unread: "telegram.button.unread",
  waiting: "telegram.button.waiting",
  live: "telegram.button.live",
  stopped: "telegram.button.stopped",
};

// What the dot says: something new there, a card waiting, the bot answering there, or stopped.
const dots: Record<ButtonState, string | null> = {
  quiet: null,
  unread: "bg-foreground",
  waiting: "bg-waiting",
  live: "bg-success",
  stopped: "bg-blocked",
};

/**
 * The way into a bot's Telegram conversation, in its conversation's header,
 * while the bot is on Telegram: the speech bubbles, with the word where there
 * is room, and a dot for what is there now (`telegramButton`). Waiting on the
 * person, it takes the waiting color. It opens and closes the history.
 */
export function TelegramButton({
  name,
  summary,
  open,
  onToggle,
}: {
  readonly name: string;
  readonly summary: TelegramSummary;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const { t } = useI18n();
  const state = telegramButton(summary);
  const label = t(labels[state], { name });
  const dot = dots[state];
  return (
    <Hint label={label} side="bottom">
      <Button
        variant="ghost-muted"
        size="sm"
        aria-label={label}
        aria-pressed={open}
        onClick={onToggle}
        className={cn(
          "relative @max-tablet:size-9 @max-tablet:px-0 aria-pressed:bg-muted aria-pressed:text-foreground",
          state === "waiting" && "text-waiting hover:text-waiting",
        )}
      >
        <Icon icon={MessagesSquareIcon} size="sm" />
        <span className="hidden @tablet:inline">{t("telegram.name")}</span>
        {dot !== null && (
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-pill @max-tablet:absolute @max-tablet:end-1.5 @max-tablet:top-1.5",
              dot,
            )}
          />
        )}
      </Button>
    </Hint>
  );
}
