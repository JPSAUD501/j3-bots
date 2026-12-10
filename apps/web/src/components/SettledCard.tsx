// SPDX-License-Identifier: AGPL-3.0-or-later
import { Collapsible } from "@base-ui/react/collapsible";
import type { CardEntry } from "@j3-bots/client-runtime/presentation";
import { type ResolvedLine, resolvedLine } from "@j3-bots/client-runtime/wording";
import { CheckIcon, MinusIcon } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { touchTarget } from "../lib/touchTarget";
import { useFoldedHeight } from "../lib/useFoldedHeight";
import { Icon } from "./ui/icon";

/**
 * A card in the conversation, and once it is settled, the one quiet line it
 * folds into (`resolvedLine`): "✓ Signed in to the account · ponto.example.com".
 * The card itself, as it closed, opens in place under its line, so what was
 * asked and answered stays a press away. A card that settles on screen closes
 * up into its line on `slide`. A card still asking, and one that is never
 * asked of the operator, shows whole.
 */
export function SettledCard({
  entry,
  className,
  children,
}: {
  readonly entry: CardEntry;
  readonly className?: string;
  /** The card, as it is drawn whole. */
  readonly children: ReactNode;
}) {
  const { i18n } = usePresentation();
  const line = resolvedLine(entry, i18n);
  const root = useRef<HTMLDivElement>(null);
  useFoldedHeight(root, line === null ? "whole" : "settled");
  return (
    <div ref={root} data-seen-id={entry.id} className={className}>
      {line === null ? children : <SettledLine line={line}>{children}</SettledLine>}
    </div>
  );
}

/**
 * The line a settled card folds into: a check when what it asked for
 * happened, a dash when it did not, never a failure's color, since the bot
 * goes on either way; then what came of it, and the site or the answer,
 * smaller. A press opens the card under it.
 */
function SettledLine({
  line,
  children,
}: {
  readonly line: ResolvedLine;
  readonly children: ReactNode;
}) {
  return (
    <Collapsible.Root className="flex max-w-(--layout-card-width) flex-col items-start">
      <Collapsible.Trigger
        className={cn(
          "pressable -ms-1 flex min-h-7 max-w-full items-center gap-1.5 rounded-md px-1 text-start text-xs text-muted-foreground hover:bg-muted hover:text-foreground data-panel-open:text-foreground",
          touchTarget,
        )}
      >
        <Icon icon={line.mark === "done" ? CheckIcon : MinusIcon} size="sm" className="shrink-0" />
        <span className="shrink-0">{line.text}</span>
        {line.detail !== null && (
          <span className="min-w-0 truncate text-2xs text-muted-foreground/70">{`· ${line.detail}`}</span>
        )}
      </Collapsible.Trigger>
      <Collapsible.Panel className="h-(--collapsible-panel-height) self-stretch overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0">
        <div className="pt-1.5">{children}</div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
