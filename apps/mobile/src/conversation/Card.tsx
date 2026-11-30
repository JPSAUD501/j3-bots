// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CardEntry as TimelineCard } from "@j3-bots/client-runtime/presentation";
import type { BrowserHelpEntry, NoticeEntry } from "@j3-bots/contracts";
import { AppDeleteCard } from "./AppDeleteCard.tsx";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { BrowserHelpCard } from "./BrowserHelpCard.tsx";
import { ConnectorAskCard } from "./ConnectorAskCard.tsx";
import { ConnectorAuthCard, ConnectorInputCard } from "./ConnectorCards.tsx";
import { ExtensionAskCard } from "./ExtensionAskCard.tsx";
import { QuestionCard } from "./QuestionCard.tsx";
import { RoutineChangeCard, RoutineRunCard } from "./RoutineTrack.tsx";
import { SecretAskCard } from "./SecretAskCard.tsx";
import { SecretRequestCard } from "./SecretRequestCard.tsx";

/**
 * The entries that are cards: what the bot asks of the operator, a bot's
 * ask to delete an app or to add or remove an extension, and a routine's track. Notices have a line of their own.
 */
export type CardEntry = Exclude<TimelineCard, NoticeEntry>;

/** One card of the conversation. Each answers through the runtime itself. */
export function Card({
  entry,
  onOpenBrowser,
}: {
  readonly entry: CardEntry;
  /** Opens the bot's browser for a browser help card. */
  readonly onOpenBrowser: (card: BrowserHelpEntry) => void;
}) {
  switch (entry._tag) {
    case "question":
      return <QuestionCard entry={entry} />;
    case "approval":
      return <ApprovalCard entry={entry} />;
    case "secret-request":
      return <SecretRequestCard entry={entry} />;
    case "browser-help":
      return <BrowserHelpCard entry={entry} onOpen={() => onOpenBrowser(entry)} />;
    case "secret-ask":
      return <SecretAskCard entry={entry} />;
    case "connector-auth":
      return <ConnectorAuthCard entry={entry} />;
    case "connector-input":
      return <ConnectorInputCard entry={entry} />;
    case "connector-ask":
      return <ConnectorAskCard entry={entry} />;
    case "bot-app-delete":
      return <AppDeleteCard entry={entry} />;
    case "browser-extension":
      return <ExtensionAskCard entry={entry} />;
    case "routine-change":
    case "event-routine-change":
    case "watch-routine-change":
      return <RoutineChangeCard entry={entry} />;
    case "routine-run":
    case "event-routine-run":
    case "watch-routine-run":
      return <RoutineRunCard entry={entry} />;
  }
}
