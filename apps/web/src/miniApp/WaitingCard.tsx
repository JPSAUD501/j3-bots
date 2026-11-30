// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecretRequestValues } from "@j3-bots/client-runtime/presentation";
import type { BrowserHelpEntry, EntryId, MiniAppCard } from "@j3-bots/contracts";
import { BrowserHelpCard } from "../components/BrowserHelpCard";
import { SecretAskCard } from "../components/SecretAskCard";
import { SecretRequestCard } from "../components/SecretRequestCard";
import type { SecretAskAccess } from "../components/secrets/parts";

/** How the person answers the cards the bot waits on in its own conversation. */
export interface MiniAppCardIntents {
  readonly provideSecret: (entryId: EntryId, answer: SecretRequestValues) => void;
  readonly declineSecret: (entryId: EntryId) => void;
  /** Where an ask's secret is saved: for the asking bot alone. */
  readonly secrets: SecretAskAccess;
  readonly declineSecretAsk: (entryId: EntryId) => void;
  /** Shows the tab of the step, with the card's answers. */
  readonly openBrowserHelp: (entry: BrowserHelpEntry) => void;
  readonly answerBrowserHelp: (entryId: EntryId, outcome: "done" | "declined") => void;
  /** An answer to the card is on its way. */
  readonly submitting: (entryId: EntryId) => boolean;
}

/** A card the bot waits on, answered as in its conversation. */
export function WaitingCard({
  card,
  cards,
}: {
  readonly card: MiniAppCard;
  readonly cards: MiniAppCardIntents;
}) {
  const submitting = cards.submitting(card.id);
  switch (card._tag) {
    case "secret-request":
      return (
        <SecretRequestCard
          entry={card}
          onProvide={(answer) => cards.provideSecret(card.id, answer)}
          onDecline={() => cards.declineSecret(card.id)}
          submitting={submitting}
        />
      );
    case "secret-ask":
      return (
        <SecretAskCard
          entry={card}
          secrets={cards.secrets}
          onDecline={() => cards.declineSecretAsk(card.id)}
          submitting={submitting}
        />
      );
    case "browser-help":
      return (
        <BrowserHelpCard
          entry={card}
          onOpen={() => cards.openBrowserHelp(card)}
          onDone={() => cards.answerBrowserHelp(card.id, "done")}
          onDecline={() => cards.answerBrowserHelp(card.id, "declined")}
          submitting={submitting}
        />
      );
  }
}
