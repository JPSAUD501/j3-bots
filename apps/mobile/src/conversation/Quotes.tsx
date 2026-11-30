// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Revealed } from "@j3-bots/client-runtime";
import {
  passageOf,
  type QuotableMessage,
  replyTo,
  takesPassage,
  withComment,
} from "@j3-bots/client-runtime/presentation";
import { useDraft, useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import {
  type AppTarget,
  type EntryId,
  MAX_QUOTE_COMMENT_LENGTH,
  type MessageQuote,
} from "@j3-bots/contracts";
import { motion } from "@j3-bots/design-tokens";
import { Reply, TextQuote } from "lucide-react-native";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { View } from "react-native";
import {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { Sheet } from "../components/Sheet.tsx";
import { useReducedMotion } from "../motion.ts";
import { usePresentation } from "../presentation.tsx";
import { Text, TextInput } from "../text.tsx";
import { useSay } from "../toast.tsx";
import { Button } from "../ui.tsx";
import { type MessageActions, MessageActionsContext } from "./messageActions.ts";

/**
 * Which message is drawn highlighted, as the source of a quote the operator
 * tapped: each flash counts up, so the same message flashes again when asked
 * again.
 */
interface Highlights {
  readonly subscribe: (listener: () => void) => () => void;
  /** This flash's count while `entryId` is the one highlighted; 0 otherwise. */
  readonly flashOf: (entryId: EntryId | null) => number;
  readonly flash: (entryId: EntryId) => void;
}

export const createHighlights = (): Highlights => {
  const listeners = new Set<() => void>();
  let current: { readonly entryId: EntryId; readonly count: number } | null = null;
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    flashOf: (entryId) => (current !== null && current.entryId === entryId ? current.count : 0),
    flash: (entryId) => {
      current = { entryId, count: (current?.count ?? 0) + 1 };
      for (const listener of listeners) listener();
    },
  };
};

/** Where the messages a conversation's quotes came from are shown. */
interface Quoting {
  /**
   * Shows the message `quote` came from: reads the conversation back to it,
   * scrolls to it and highlights it once it is `shown`. One brought over
   * from the bot's Telegram conversation is shown there.
   */
  readonly goTo: (quote: MessageQuote) => Promise<Revealed>;
  readonly highlights: Highlights;
}

const QuotingContext = createContext<Quoting | null>(null);

/** Where this conversation shows the message a quote came from. */
export const useQuoting = (): Quoting => {
  const quoting = use(QuotingContext);
  if (quoting === null) throw new Error("useQuoting needs QuoteSources above it.");
  return quoting;
};

/**
 * Where a conversation's quote cards lead: back to the message each came
 * from, which the conversation highlights through `highlights`.
 */
export function QuoteSources({
  goTo,
  highlights,
  children,
}: Quoting & { readonly children: ReactNode }) {
  const value = useMemo<Quoting>(() => ({ goTo, highlights }), [goTo, highlights]);
  return <QuotingContext value={value}>{children}</QuotingContext>;
}

/** How long a message the operator was taken to stays highlighted before it fades. */
const HIGHLIGHT_HOLD = 900;

/**
 * The style of a message's highlight, as the source of a quote tapped: it
 * comes up quickly and fades after a moment. Reduced motion shows it and
 * takes it away, without a fade.
 */
export function useHighlight(entryId: EntryId | null) {
  const { highlights } = useQuoting();
  const flash = useSyncExternalStore(highlights.subscribe, () => highlights.flashOf(entryId));
  const reduced = useReducedMotion();
  const shown = useSharedValue(0);
  useEffect(() => {
    if (flash === 0) return;
    if (reduced) {
      shown.set(1);
      const timer = setTimeout(() => shown.set(0), HIGHLIGHT_HOLD + motion.slow);
      return () => {
        clearTimeout(timer);
        shown.set(0);
      };
    }
    shown.set(
      withSequence(
        withTiming(1, { duration: motion.fast }),
        withDelay(HIGHLIGHT_HOLD, withTiming(0, { duration: motion.slow })),
      ),
    );
    return undefined;
  }, [flash, reduced, shown]);
  return useAnimatedStyle(() => ({ opacity: shown.get() }));
}

/**
 * Quoting the messages of one conversation (decision 0094): Reply puts a
 * message in the draft whole, Quote part opens one sheet to pick a passage
 * of it, and a quote's card leads to the message it came from, which the
 * conversation highlights through `highlights`. `quoteIn` puts a quote in
 * the draft: a passage where the composer's caret was, as a chip in the
 * text (decision 0118). What the draft cannot take says so in a toast.
 */
export function Quotes({
  target,
  offered,
  quoteIn,
  goTo,
  highlights,
  children,
}: {
  readonly target: AppTarget;
  /** Whether Reply and Quote part are offered here: the server takes quotes and the conversation takes messages. */
  readonly offered: boolean;
  /** Puts `quote` in the draft, taking the operator to the composer, and says whether it did. */
  readonly quoteIn: (quote: MessageQuote) => "added" | "full" | "not-now";
  readonly goTo: (quote: MessageQuote) => Promise<Revealed>;
  readonly highlights: Highlights;
  readonly children: ReactNode;
}) {
  const say = useSay();
  const { t } = usePresentation().i18n;
  const [picking, setPicking] = useState<QuotableMessage | null>(null);
  const quote = useCallback(
    (added: MessageQuote) => {
      if (quoteIn(added) === "full") say(t("quote.full"));
    },
    [quoteIn, say, t],
  );
  // One value while nothing it holds changes, so the conversation's rows are not all drawn again.
  const actions = useMemo<MessageActions>(
    () =>
      offered
        ? {
            menu: (message) => [
              { label: t("quote.reply"), icon: Reply, onPress: () => quote(replyTo(message)) },
              // A message of files alone has no words to quote part of.
              ...(message.text.trim() === ""
                ? []
                : [
                    {
                      label: t("quote.quotePart"),
                      icon: TextQuote,
                      onPress: () => setPicking(message),
                    },
                  ]),
            ],
            swipe: (message) => quote(replyTo(message)),
          }
        : { menu: () => [], swipe: null },
    [offered, quote, t],
  );
  return (
    <QuoteSources goTo={goTo} highlights={highlights}>
      <MessageActionsContext value={actions}>{children}</MessageActionsContext>
      <Sheet
        open={picking !== null}
        title={t("quote.sheet.title")}
        onClose={() => setPicking(null)}
      >
        {picking !== null && (
          <PassagePicker
            target={target}
            message={picking}
            onQuote={(passage) => {
              setPicking(null);
              quote(passage);
            }}
          />
        )}
      </Sheet>
    </QuoteSources>
  );
}

/**
 * A message's words in a field that takes no change, to select a passage of
 * them, an optional comment on it where the server takes one (decision
 * 0106), and Quote, which quotes what is selected. Quote waits for a
 * selection, and says why it cannot quote one too long, or one more than the
 * draft takes.
 *
 * Android selects only in a field that is enabled, so the field is one that
 * opens no keyboard and hides its caret, and holds the message's words as
 * its value, which React Native puts back if a paste or a cut changes them.
 * Its menu stays: without it, Android lets the selection go.
 */
function PassagePicker({
  target,
  message,
  onQuote,
}: {
  readonly target: AppTarget;
  readonly message: QuotableMessage;
  readonly onQuote: (passage: MessageQuote) => void;
}) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const comments = useReadable(client.quoteComments);
  const draft = useDraft(target);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [comment, setComment] = useState("");
  const passage = useMemo(
    () => passageOf(message, selection.start, selection.end),
    [message, selection],
  );
  const full = !takesPassage(draft.quotes);
  const problem = full ? t("quote.full") : passage === "too-long" ? t("quote.tooLong") : null;
  const ready = !full && passage !== null && passage !== "too-long" ? passage : null;
  return (
    <View className="gap-3">
      <Text className="text-sm text-muted-foreground">{t("quote.sheet.hint")}</Text>
      <TextInput
        value={message.text}
        multiline
        scrollEnabled={false}
        showSoftInputOnFocus={false}
        caretHidden
        accessibilityLabel={t("quote.sheet.title")}
        onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
        className="rounded-lg border border-border bg-background px-3 py-2.5 text-base text-foreground"
      />
      {problem !== null && (
        <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
          {problem}
        </Text>
      )}
      {comments && (
        <TextInput
          multiline
          value={comment}
          maxLength={MAX_QUOTE_COMMENT_LENGTH}
          placeholder={t("quote.comment.placeholder")}
          accessibilityLabel={t("quote.comment.label")}
          onChangeText={setComment}
          className="max-h-32 min-h-11 rounded-lg border border-border bg-background px-3 py-2.5 text-base text-foreground"
        />
      )}
      <Button
        label={t("quote.quote")}
        variant="primary"
        disabled={ready === null}
        onPress={() => {
          if (ready !== null) onQuote(withComment(ready, comment));
        }}
      />
    </View>
  );
}
