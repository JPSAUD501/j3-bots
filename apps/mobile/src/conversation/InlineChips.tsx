// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  pageOpens,
  pageTitle,
  pageWords,
  quoteKey,
  quoteText,
} from "@j3-bots/client-runtime/presentation";
import type { AskedPage, MessageQuote } from "@j3-bots/contracts";
import { Globe, Quote } from "lucide-react-native";
import { Image, Linking, Pressable, View } from "react-native";
import { Icon } from "../components/Icon.tsx";
import { useBots, usePresentation } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { useColor } from "../theme.ts";
import { useSay } from "../toast.tsx";
import { useChipLongPress } from "./FileCard.tsx";
import { INLINE_LINE_HEIGHT, inlineChip } from "./inlineChip.ts";
import { useQuoting } from "./Quotes.tsx";

/** The bubble's text color, as a theme `accent-` class, which a chip in its text takes. */
export type ChipInk = "accent-bubble-operator-foreground" | "accent-bubble-bot-foreground";

/** A chip's fill: the bubble's own ink, faint, as a file's chip in the text has. */
function ChipFill({ ink }: { readonly ink: string }) {
  return (
    <View style={{ backgroundColor: ink, opacity: 0.14 }} className="absolute inset-0 rounded-md" />
  );
}

/**
 * A passage a sent message quotes, where the operator put it in its text
 * (decision 0118): the quote mark and its words on one line. A tap reads the
 * conversation back to the message it is from and shows it; one no longer
 * there, or that could not be read, says so.
 */
export function InlineQuote({
  quote,
  color,
}: {
  readonly quote: MessageQuote;
  readonly color: ChipInk;
}) {
  const { t } = usePresentation().i18n;
  const quoting = useQuoting();
  const bots = useBots();
  const say = useSay();
  const ink = useColor(color);
  const longPress = useChipLongPress();
  const words = quoteText(quote) || t("quote.files");
  return (
    <Pressable
      {...longPress}
      accessibilityRole="button"
      accessibilityLabel={`“${words}”`}
      accessibilityHint={
        quote.author._tag === "operator"
          ? t("quote.goToYours")
          : t("quote.goTo", {
              name: bots.get(quote.author.botId)?.profile.name ?? t("bot.unknown"),
            })
      }
      onPress={() =>
        void quoting.goTo(quote.entryId).then((revealed) => {
          if (revealed === "missing") say(t("quote.missing"));
          else if (revealed === "unreachable") say(t("quote.unreachable"));
        })
      }
      style={inlineChip}
      className="mx-0.5 max-w-56 flex-row items-center gap-1 overflow-hidden rounded-md ps-1 pe-1.5"
    >
      <ChipFill ink={ink} />
      <Icon icon={Quote} size={13} color={color} />
      <Text numberOfLines={1} style={{ color: ink }} className="shrink text-sm">
        {words}
      </Text>
    </Pressable>
  );
}

/**
 * The operator's comments on the passages a sent message placed in its text,
 * after the text: each after its passage's chip, as the operator wrote it.
 */
export function QuoteComments({
  quotes,
  className,
  color,
  selectable,
}: {
  readonly quotes: ReadonlyArray<MessageQuote>;
  /** The bubble's text color class. */
  readonly className: string;
  readonly color: ChipInk;
  readonly selectable: boolean;
}) {
  const commented = quotes.filter((quote) => quote.comment !== undefined);
  if (commented.length === 0) return null;
  return (
    <View className="gap-1">
      {commented.map((quote) => (
        <Text
          key={quoteKey(quote)}
          selectable={selectable}
          style={{ lineHeight: INLINE_LINE_HEIGHT }}
          className={`text-lg ${className}`}
        >
          <InlineQuote quote={quote} color={color} /> {quote.comment}
        </Text>
      ))}
    </View>
  );
}

/** Whether a tap may open `url`: a web page, as a link in a message is. */
const opensOnTap = (url: string) => /^https?:\/\//iu.test(url);

/**
 * A page of the browser a sent message asks its bot about, where the
 * operator put it in its text (decision 0123): the site's icon, or a globe,
 * what on the page was asked about, and the page's title. A tap opens the
 * page, or the link it asks about, in the browser, as a link in a message
 * does.
 */
export function InlinePage({ page, color }: { readonly page: AskedPage; readonly color: ChipInk }) {
  const { t } = usePresentation().i18n;
  const ink = useColor(color);
  const longPress = useChipLongPress();
  const title = pageTitle(page);
  const asked = page.asked._tag === "image" ? t("page.image") : pageWords(page);
  const words = page.asked._tag === "selection" && asked !== null ? `“${asked}”` : asked;
  const href = pageOpens(page);
  const opens = opensOnTap(href);
  return (
    <Pressable
      {...longPress}
      accessibilityRole={opens ? "link" : "text"}
      accessibilityLabel={[t("page.asking"), words, title]
        .filter((part) => part !== null)
        .join(": ")}
      {...(opens ? { onPress: () => void Linking.openURL(href) } : {})}
      style={inlineChip}
      className="mx-0.5 max-w-64 flex-row items-center gap-1 overflow-hidden rounded-md ps-1 pe-1.5"
    >
      <ChipFill ink={ink} />
      {page.icon === undefined ? (
        <Icon icon={Globe} size={14} color={color} />
      ) : (
        <Image source={{ uri: page.icon }} className="size-3.5 rounded-sm" />
      )}
      {words !== null && (
        <Text numberOfLines={1} style={{ color: ink }} className="shrink text-sm">
          {words}
        </Text>
      )}
      <Text
        numberOfLines={1}
        style={{ color: ink, ...(words === null ? {} : { maxWidth: 96, opacity: 0.7 }) }}
        className="shrink text-sm"
      >
        {title}
      </Text>
    </Pressable>
  );
}
