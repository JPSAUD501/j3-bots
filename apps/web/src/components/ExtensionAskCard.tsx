// SPDX-License-Identifier: AGPL-3.0-or-later
import { extensionCardText } from "@j3-bots/client-runtime/wording";
import type { BrowserExtensionAskEntry } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { PuzzleIcon } from "lucide-react";
import { useId } from "react";
import { useBots, useI18n } from "../app/context";
import { ExtensionAbout, ExtensionIcon } from "../browser/desktop/extensions/ExtensionFacts";
import { cn } from "../lib/cn";
import { useFocusAfterActions } from "../lib/useFocusAfterActions";
import { CardFrame, useClosedHere } from "./CardFrame";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

type Ask = BrowserExtensionAskEntry["ask"];
type Closed = Exclude<BrowserExtensionAskEntry["status"], "pending">;

/** The card's words, by what the bot asks. */
const WORDS: Record<
  Ask,
  {
    readonly title: KeyWith<"name">;
    readonly asks: KeyWith<"bot">;
    readonly no: KeyWith;
    readonly yes: KeyWith;
    readonly closed: Record<Closed, KeyWith<"name">>;
  }
> = {
  add: {
    title: "extensionAsk.add.title",
    asks: "extensionAsk.add.asks",
    no: "extensionAsk.add.no",
    yes: "extensionAsk.add.yes",
    closed: {
      done: "extensionAsk.add.done",
      declined: "extensionAsk.add.declined",
      withdrawn: "extensionAsk.add.withdrawn",
    },
  },
  remove: {
    title: "extensionAsk.remove.title",
    asks: "extensionAsk.remove.asks",
    no: "extensionAsk.remove.no",
    yes: "extensionAsk.remove.yes",
    closed: {
      done: "extensionAsk.remove.done",
      declined: "extensionAsk.remove.declined",
      withdrawn: "extensionAsk.remove.withdrawn",
    },
  },
};

/**
 * A bot asks before an extension from the Chrome Web Store is added to the
 * person's browsers, or removed from them (decision 0129). It shows what the
 * review before the person adds one shows: what the extension is, where it
 * comes from and what it could reach. Nothing changes until they say yes;
 * once answered, the card says how it ended, quietly.
 */
export function ExtensionAskCard({
  entry,
  onAnswer,
  submitting = false,
}: {
  entry: BrowserExtensionAskEntry;
  onAnswer: (yes: boolean) => void;
  /** An answer is on its way: the card takes no second one. */
  submitting?: boolean;
}) {
  const { t, locale } = useI18n();
  const outcomeId = useId();
  const bot = useBots().get(entry.author.botId)?.profile.name ?? t("bot.unknown");
  const pending = entry.status === "pending";
  const { target, actions } = useFocusAfterActions<HTMLElement>(pending);
  const { closedHere } = useClosedHere(pending);
  const { extension } = entry;
  const { name, description } = extensionCardText(extension, locale);
  const words = WORDS[entry.ask];
  return (
    <CardFrame
      ref={target}
      icon={<Icon icon={PuzzleIcon} />}
      title={t(words.title, { name })}
      attention={pending}
      entryId={entry.id}
      describedBy={pending ? undefined : outcomeId}
    >
      <div className="flex items-center gap-3">
        <ExtensionIcon icon={extension.icon} className="size-8" />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{name}</span>
          <span className="text-xs text-muted-foreground">
            {t("desktopBrowser.extensions.review.from", { version: extension.version })}
          </span>
        </div>
      </div>
      {pending ? (
        <>
          <p className="text-sm">{t(words.asks, { bot })}</p>
          <div className="flex flex-col gap-2 text-sm">
            <ExtensionAbout description={description} reach={extension} />
          </div>
          <div className="flex justify-end gap-2" {...actions}>
            <Button
              size="sm"
              aria-disabled={submitting}
              onClick={() => {
                if (!submitting) onAnswer(false);
              }}
            >
              {t(words.no)}
            </Button>
            <Button
              size="sm"
              variant={entry.ask === "add" ? "primary" : "destructive"}
              aria-disabled={submitting}
              onClick={() => {
                if (!submitting) onAnswer(true);
              }}
            >
              {t(words.yes)}
            </Button>
          </div>
        </>
      ) : (
        <p id={outcomeId} className={cn("text-xs text-muted-foreground", closedHere && "arrive")}>
          {t(words.closed[entry.status], { name })}
        </p>
      )}
    </CardFrame>
  );
}
