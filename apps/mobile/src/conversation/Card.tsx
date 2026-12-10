// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CardEntry as TimelineCard } from "@j3-bots/client-runtime/presentation";
import { type ResolvedLine, resolvedLine } from "@j3-bots/client-runtime/wording";
import type { BrowserHelpEntry, NoticeEntry } from "@j3-bots/contracts";
import { springs } from "@j3-bots/design-tokens";
import { Check, Minus } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { FadeIn, FadeOut } from "react-native-reanimated";
import { Icon } from "../components/Icon.tsx";
import { enteringWhen, settleIn } from "../motion.ts";
import { usePresentation } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { AnimatedView } from "./animated.ts";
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

/**
 * One card of the conversation, and once it is settled, the one quiet line it
 * folds into (`resolvedLine`): "✓ Signed in to the account · ponto.example.com".
 * The card itself, as it closed, opens under its line, so what was asked and
 * answered stays a press away. A card that settles on screen settles into its
 * line. Each answers through the runtime itself.
 */
export function Card({
  entry,
  onOpenBrowser,
}: {
  readonly entry: CardEntry;
  /** Opens the bot's browser for a browser help card. */
  readonly onOpenBrowser: (card: BrowserHelpEntry) => void;
}) {
  const { i18n } = usePresentation();
  const line = resolvedLine(entry, i18n);
  // A card seen asking settles into its line as it is answered; one settled before is just there.
  const [asked, setAsked] = useState(line === null);
  if (line === null && !asked) setAsked(true);
  const card = <WholeCard entry={entry} onOpenBrowser={onOpenBrowser} />;
  return line === null ? (
    card
  ) : (
    <AnimatedView {...enteringWhen(asked, settleIn(springs.pop))}>
      <SettledLine line={line}>{card}</SettledLine>
    </AnimatedView>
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
  const [open, setOpen] = useState(false);
  const detail = line.detail === null ? null : `·\u00a0${line.detail}`;
  return (
    <View className="mt-1">
      <View className="px-4">
        <PressScale
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={line.detail === null ? line.text : `${line.text}, ${line.detail}`}
          onPress={() => setOpen((was) => !was)}
          frame={{ alignSelf: "flex-start", maxWidth: "100%", marginStart: -4 }}
          className="min-h-11 flex-row items-center gap-1.5 rounded-md px-1"
        >
          <Icon
            icon={line.mark === "done" ? Check : Minus}
            size="sm"
            color={open ? "accent-foreground" : "accent-muted-foreground"}
          />
          <Text
            className={`shrink-0 text-xs ${open ? "text-foreground" : "text-muted-foreground"}`}
          >
            {line.text}
          </Text>
          {detail !== null && (
            <Text numberOfLines={1} className="min-w-0 shrink text-2xs text-muted-foreground/70">
              {detail}
            </Text>
          )}
        </PressScale>
      </View>
      {open && (
        <AnimatedView entering={FadeIn.duration(180)} exiting={FadeOut.duration(140)}>
          {children}
        </AnimatedView>
      )}
    </View>
  );
}

/** A card drawn whole, as it asks, or as it closed. */
function WholeCard({
  entry,
  onOpenBrowser,
}: {
  readonly entry: CardEntry;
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
