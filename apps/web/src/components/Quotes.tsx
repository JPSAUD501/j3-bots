// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type { Revealed } from "@j3-bots/client-runtime";
import { type IndexedQuote, quoteKey, quoteText } from "@j3-bots/client-runtime/presentation";
import {
  type ElsewhereReply,
  type EntryId,
  MAX_QUOTE_COMMENT_LENGTH,
  type MessageQuote,
} from "@j3-bots/contracts";
import { PencilIcon, QuoteIcon, ReplyIcon, XIcon } from "lucide-react";
import { createContext, type ReactNode, use, useState } from "react";
import { useBots, useI18n } from "../app/context";
import { cn } from "../lib/cn";
import { touchTarget } from "../lib/touchTarget";
import { FaceOf } from "./avatar/TeamAvatars";
import { Button } from "./ui/button";
import { textField } from "./ui/field";

/** Reads back to a quoted message, which then shows: whether it could. */
export type GoToQuote = (entryId: EntryId) => Promise<Revealed>;

/**
 * Goes to the message a quote's block names (`Timeline` provides it). Where
 * it is null, as in the gallery's still frames, a block goes nowhere.
 */
export const OpenQuote = createContext<GoToQuote | null>(null);

/**
 * Who wrote a quoted message, as the operator reads it: "You", or the bot's
 * name now; and as a quote names them (`from`), with where it was said when
 * it was brought over from the bot's Telegram conversation (decision 0135).
 */
function useAuthor(quote: MessageQuote) {
  const { t } = useI18n();
  const bots = useBots();
  const { author } = quote;
  const name =
    author._tag === "operator"
      ? t("quote.you")
      : (bots.get(author.botId)?.profile.name ?? t("bot.unknown"));
  const from = quote.channel === "telegram" ? t("telegram.quoteFrom", { name }) : name;
  return { name, from, botId: author._tag === "bot" ? author.botId : null };
}

/** What a quote reads: its passage or the start of its message, or that it has files only. */
function useWords(quote: MessageQuote) {
  const { t } = useI18n();
  return quoteText(quote) || t("quote.files");
}

// A quote sits in its bubble as a quiet block of the bubble's own ink, so it reads in the
// operator's dark bubble and in a bot's tinted one alike, in either theme.
const quoteBlock =
  "flex w-full min-w-0 flex-col gap-0.5 rounded-lg bg-[color-mix(in_oklab,currentColor_9%,transparent)] px-2.5 py-1.5 text-start text-sm";

/**
 * What a sent message quotes, at the top of its bubble, before its text:
 * each a quiet block with its author's face and name and the passage, or the
 * start of the message, on at most two lines, and under a passage the
 * operator's comment on it. A block goes to its message, reading back to it
 * when it is not held yet; one no longer there says so in place.
 */
export function SentQuotes({ quotes }: { readonly quotes: ReadonlyArray<MessageQuote> }) {
  return (
    <div className="flex flex-col gap-1.5">
      {quotes.map((quote) => (
        <div key={quoteKey(quote)} className="flex flex-col gap-1">
          <SentQuote quote={quote} />
          {quote.comment !== undefined && (
            <p className="break-words whitespace-pre-wrap">{quote.comment}</p>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * The message of another Telegram chat a message replies to (decision 0133):
 * who wrote it, and what of it the person quoted, or that it is a message
 * there. It goes nowhere, as no conversation here holds it.
 */
export function ElsewhereQuote({ reply }: { readonly reply: ElsewhereReply }) {
  const { t } = useI18n();
  return (
    <div className={quoteBlock}>
      {reply.origin.name !== "" && (
        <span className="truncate text-xs font-medium">{reply.origin.name}</span>
      )}
      <span
        className={cn(
          "line-clamp-2 break-words opacity-75",
          reply.passage === undefined && "italic",
        )}
      >
        {reply.passage ?? t("quote.elsewhere")}
      </span>
    </div>
  );
}

/**
 * Going to a quote's message: what its card or chip says it goes to, what it
 * shows (its words, or that the message is gone or out of reach), and the
 * way there, which reads back to it when it is not held yet. `null` where
 * nothing goes anywhere, as in the gallery's still frames.
 */
function useGoToQuote(quote: MessageQuote) {
  const { t } = useI18n();
  const goTo = use(OpenQuote);
  const author = useAuthor(quote);
  const words = useWords(quote);
  const label =
    quote.author._tag === "operator"
      ? t("quote.goToYours")
      : t("quote.goTo", { name: author.name });
  // How the last try to go to its message ended, or that one is under way.
  const [going, setGoing] = useState<Revealed | "looking" | null>(null);
  const lost = going === "missing" || going === "unreachable";
  const shown =
    going === "missing"
      ? t("quote.missing")
      : going === "unreachable"
        ? t("quote.unreachable")
        : words;
  const settled = going === "looking" || going === "missing";
  // A message brought over from Telegram is in the bot's Telegram conversation, not this one.
  const go =
    goTo === null || quote.channel === "telegram"
      ? null
      : () => {
          if (settled) return;
          setGoing("looking");
          void goTo(quote.entryId).then(setGoing);
        };
  return { author, words, label, shown, lost, settled, go };
}

function SentQuote({ quote }: { readonly quote: MessageQuote }) {
  const { author, label, shown, lost, settled, go } = useGoToQuote(quote);
  const content: ReactNode = (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
        {author.botId !== null && <FaceOf botId={author.botId} size={16} />}
        <span className="truncate">{author.from}</span>
      </span>
      <span className={cn("line-clamp-2 break-words opacity-75", lost && "italic")}>{shown}</span>
    </>
  );
  if (go === null) return <div className={quoteBlock}>{content}</div>;
  return (
    <button
      type="button"
      aria-label={label}
      aria-description={shown}
      aria-disabled={settled}
      onClick={go}
      className={cn(
        quoteBlock,
        "cursor-pointer transition-colors duration-(--duration-fast) ease-out hover:bg-[color-mix(in_oklab,currentColor_14%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent aria-disabled:cursor-default aria-disabled:hover:bg-[color-mix(in_oklab,currentColor_9%,transparent)]",
      )}
    >
      {content}
    </button>
  );
}

// A passage in a message's text (decision 0118), or a page it asks about (decision 0123): a small
// token of the bubble's own ink, so it reads in the operator's bubble and a bot's alike, its words
// cut short with an ellipsis.
export const inlineSentChip =
  "mx-0.5 inline-flex h-[1.5em] max-w-[min(16em,100%)] min-w-0 items-center gap-1 rounded-md bg-[color-mix(in_oklab,currentColor_11%,transparent)] px-1.5 align-[-0.3em] text-[0.875em] leading-none select-none";

/** An inline chip in a sent message that does something when pressed. */
export const inlineSentChipPress =
  "cursor-pointer transition-colors duration-(--duration-fast) ease-out hover:bg-[color-mix(in_oklab,currentColor_17%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent";

/** The passage's words in an inline chip: its quote mark, then the words, on one line. */
function InlineQuoteFace({
  words,
  lost = false,
}: {
  readonly words: string;
  readonly lost?: boolean;
}) {
  return (
    <>
      <QuoteIcon aria-hidden className="size-[1.05em] shrink-0 opacity-70" />
      <span className={cn("min-w-0 truncate", lost && "italic")}>{words}</span>
    </>
  );
}

/**
 * A passage a sent message quotes, where the operator put it in the text
 * (decision 0118): an inline chip with its words, cut short, that goes to
 * the message they were said in, as a quote's block does.
 */
export function InlineSentQuote({ quote }: { readonly quote: MessageQuote }) {
  const { t } = useI18n();
  const { author, label, shown, lost, settled, go } = useGoToQuote(quote);
  const title = quote.comment === undefined ? shown : `${shown}\n\n${quote.comment}`;
  if (go === null) {
    return (
      <span title={title} className={inlineSentChip}>
        <span className="sr-only">{t("quote.quoting", { name: author.from })}:</span>
        <InlineQuoteFace words={shown} lost={lost} />
      </span>
    );
  }
  return (
    <button
      type="button"
      title={title}
      aria-label={label}
      aria-description={shown}
      aria-disabled={settled}
      onClick={go}
      className={cn(
        inlineSentChip,
        inlineSentChipPress,
        "aria-disabled:cursor-default aria-disabled:hover:bg-[color-mix(in_oklab,currentColor_11%,transparent)]",
      )}
    >
      <InlineQuoteFace words={shown} lost={lost} />
    </button>
  );
}

/**
 * The operator's comments on the passages placed in a sent message's text,
 * after the text: each its passage's chip, then the comment, in the bubble's
 * own text. None for a message whose passages carry none.
 */
export function SentQuoteComments({ quotes }: { readonly quotes: ReadonlyArray<MessageQuote> }) {
  const commented = quotes.filter((quote) => quote.comment !== undefined);
  if (commented.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {commented.map((quote) => (
        <p key={quoteKey(quote)} className="break-words whitespace-pre-wrap">
          <InlineSentQuote quote={quote} /> {quote.comment}
        </p>
      ))}
    </div>
  );
}

const chipButton = cn(
  "pressable pressable-round inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent aria-disabled:cursor-default aria-disabled:opacity-50 data-popup-open:bg-muted-strong data-popup-open:text-foreground",
  touchTarget,
);

/**
 * What the draft quotes that its text does not place, inside the composer
 * above its text: its reply, and a passage quoted where nothing placed it
 * (decision 0118). Each is a compact chip, a reply's arrow or a passage's
 * quote mark, its author's face (or "You"), and the start of what it quotes
 * on one line, with a way out. A passage's pencil writes the operator's
 * comment on it, where the server takes one (`onComment`).
 */
export function DraftQuoteChips({
  quotes,
  onRemove,
  onComment,
  unavailable,
}: {
  /** The quotes shown above the text, each with its index among the draft's. */
  readonly quotes: ReadonlyArray<IndexedQuote>;
  /** Takes the quote at `index` out of the draft. */
  readonly onRemove: (index: number) => void;
  /** Sets the operator's comment on the passage at `index`; empty takes it off. */
  readonly onComment: ((index: number, comment: string) => void) | undefined;
  /** The draft takes no change: no quote can be taken out or commented meanwhile. */
  readonly unavailable: boolean;
}) {
  const { t } = useI18n();
  if (quotes.length === 0) return null;
  return (
    <ul aria-label={t("quote.drafted")} className="flex min-w-0 flex-wrap gap-1 px-1 pt-1">
      {quotes.map(({ quote, index }) => (
        <QuoteChip
          key={quoteKey(quote)}
          quote={quote}
          unavailable={unavailable}
          onRemove={() => {
            if (!unavailable) onRemove(index);
          }}
          onComment={
            onComment === undefined || quote.quoted._tag !== "passage"
              ? undefined
              : (comment) => onComment(index, comment)
          }
        />
      ))}
    </ul>
  );
}

function QuoteChip({
  quote,
  onRemove,
  onComment,
  unavailable,
}: {
  readonly quote: MessageQuote;
  readonly onRemove: () => void;
  readonly onComment: ((comment: string) => void) | undefined;
  readonly unavailable: boolean;
}) {
  const { t } = useI18n();
  const author = useAuthor(quote);
  const words = useWords(quote);
  const reply = quote.quoted._tag === "message";
  const what = reply
    ? quote.author._tag === "operator"
      ? t("quote.replyingToYou")
      : t("quote.replyingTo", { name: author.from })
    : t("quote.quoting", { name: author.from });
  const Glyph = reply ? ReplyIcon : QuoteIcon;
  return (
    <li
      title={quote.comment === undefined ? words : `${words}\n\n${quote.comment}`}
      className="appear flex h-7 max-w-full min-w-0 items-center gap-1 rounded-md bg-muted ps-1.5 pe-0.5 text-xs text-foreground"
    >
      <Glyph aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {author.botId !== null && <FaceOf botId={author.botId} size={16} />}
      {/* A bot's face names it; "You", and a quote brought over from Telegram, are words too. */}
      {(author.botId === null || quote.channel === "telegram") && (
        <span aria-hidden className="shrink-0 font-medium">
          {author.from}
        </span>
      )}
      <span className="sr-only">{what}:</span>
      <span className="max-w-[16em] min-w-0 truncate">{words}</span>
      {onComment !== undefined && (
        <CommentButton
          comment={quote.comment}
          words={words}
          unavailable={unavailable}
          onComment={onComment}
        />
      )}
      <button
        type="button"
        aria-label={reply ? t("quote.cancelReply") : t("quote.remove")}
        aria-disabled={unavailable}
        onClick={onRemove}
        className={chipButton}
      >
        <XIcon aria-hidden className="size-3.5" />
      </button>
    </li>
  );
}

/** A chip in the composer's text: a passage the draft places, or a page it asks about. */
export const inlineDraftChip =
  "arrive mx-0.5 inline-flex h-6 max-w-56 items-center gap-0.5 rounded-md border border-border bg-muted ps-1.5 align-middle text-xs leading-none text-foreground select-none";

/** An inline chip's way out in the composer: it leaves the field its focus and caret. */
export function InlineChipRemove({
  label,
  unavailable,
  onRemove,
}: {
  readonly label: string;
  readonly unavailable: boolean;
  readonly onRemove: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      aria-disabled={unavailable}
      // The field keeps the focus and its caret.
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => {
        if (!unavailable) onRemove();
      }}
      className="flex h-full shrink-0 cursor-pointer items-center px-1 text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50"
    >
      <XIcon aria-hidden className="size-3.5" />
    </button>
  );
}

/**
 * A passage the draft places in its text (decision 0118), where its mark
 * stands: an inline chip with its quote mark and its words, cut short, a
 * pencil for the operator's comment where the server takes one, and a way
 * out. The field deletes it whole, as one character; its buttons leave the
 * field its focus and caret.
 */
export function InlineDraftQuote({
  quote,
  onRemove,
  onComment,
  unavailable,
}: {
  readonly quote: MessageQuote;
  readonly onRemove: () => void;
  readonly onComment: ((comment: string) => void) | undefined;
  readonly unavailable: boolean;
}) {
  const { t } = useI18n();
  const author = useAuthor(quote);
  const words = useWords(quote);
  return (
    <span
      title={quote.comment === undefined ? words : `${words}\n\n${quote.comment}`}
      className={inlineDraftChip}
    >
      <span className="sr-only">{t("quote.quoting", { name: author.from })}:</span>
      <QuoteIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="ms-0.5 min-w-0 truncate">{words}</span>
      {onComment !== undefined && (
        <CommentButton
          comment={quote.comment}
          words={words}
          unavailable={unavailable}
          onComment={onComment}
          inline
        />
      )}
      <InlineChipRemove label={t("quote.remove")} unavailable={unavailable} onRemove={onRemove} />
    </span>
  );
}

/** A passage chip's pencil: the operator's comment on it, written in a small card over the chip. */
function CommentButton({
  comment,
  words,
  unavailable,
  onComment,
  inline = false,
}: {
  readonly comment: string | undefined;
  readonly words: string;
  readonly unavailable: boolean;
  readonly onComment: (comment: string) => void;
  /** In the field's text: drawn small, and reached by Tab from the field. */
  readonly inline?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next || !unavailable) setOpen(next);
      }}
    >
      <Popover.Trigger
        aria-label={comment === undefined ? t("quote.comment.add") : t("quote.comment.edit")}
        aria-disabled={unavailable}
        className={
          inline
            ? cn(
                "flex h-full shrink-0 cursor-pointer items-center ps-1 text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 data-popup-open:text-foreground",
                comment !== undefined && "text-foreground",
              )
            : cn(chipButton, comment !== undefined && "text-foreground")
        }
      >
        <PencilIcon aria-hidden className={inline ? "size-3" : "size-3.5"} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={6} className="z-50">
          <Popover.Popup
            aria-label={t("quote.comment.label")}
            className="origin-(--transform-origin) rounded-lg border border-border bg-surface text-foreground shadow-overlay outline-none transition-[opacity,scale] duration-(--duration-pop) ease-pop data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-(--duration-fast) data-ending-style:ease-out"
          >
            <QuoteCommentEditor
              passage={words}
              initial={comment ?? ""}
              saveLabel={t("quote.comment.save")}
              onCancel={() => setOpen(false)}
              onSave={(text) => {
                onComment(text);
                setOpen(false);
              }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The operator's comment on a passage they quote, as T3 Code's citations
 * take one: an optional few words, Enter saves them and Shift+Enter starts a
 * new line, Escape leaves as it was. `passage`, when given, says above it
 * what the comment is on.
 */
export function QuoteCommentEditor({
  initial,
  saveLabel,
  onSave,
  onCancel,
  passage,
}: {
  readonly initial: string;
  readonly saveLabel: string;
  /** The words as written; empty takes a comment off. */
  readonly onSave: (comment: string) => void;
  readonly onCancel: () => void;
  readonly passage?: string;
}) {
  const { t } = useI18n();
  const [text, setText] = useState(initial);
  return (
    // Not a form: it shows over the composer's, which a submit here would reach and send.
    <div className="flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 p-2">
      {passage !== undefined && (
        <p className="line-clamp-2 px-1 text-xs text-muted-foreground">“{passage}”</p>
      )}
      <textarea
        // It shows because the operator asked to comment: it takes the focus.
        autoFocus
        rows={3}
        value={text}
        maxLength={MAX_QUOTE_COMMENT_LENGTH}
        placeholder={t("quote.comment.placeholder")}
        aria-label={t("quote.comment.label")}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          // Kept here: the composer and the timeline behind it take these keys too.
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            onSave(text);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        className={cn(textField, "max-h-40 resize-none py-2")}
      />
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t("quote.comment.cancel")}
        </Button>
        <Button variant="primary" size="sm" onClick={() => onSave(text)}>
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * Reply, beside React on a message: it shows while the pointer is over the
 * message or it has focus. Where the draft quotes all a message can, it says
 * so instead.
 */
export function ReplyButton({
  onReply,
  full,
}: {
  readonly onReply: () => void;
  readonly full: boolean;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-label={t("quote.reply")}
      aria-disabled={full}
      {...(full ? { "aria-description": t("quote.full"), title: t("quote.full") } : {})}
      onClick={() => {
        if (!full) onReply();
      }}
      className={cn(
        "pressable pressable-round inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-0 transition-[opacity,color,background-color] duration-(--duration-fast) ease-out group-hover/message:opacity-100 group-focus-within/message:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent aria-disabled:cursor-default aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground",
        touchTarget,
      )}
    >
      <ReplyIcon aria-hidden className="size-4" />
    </button>
  );
}

/**
 * Lights the message `row` holds (its `data-quote-target`) as the one a reply
 * or a quote the operator went to: a soft tint behind its row that settles in
 * and fades, without moving (`data-quote-source` in `index.css`). Lit again,
 * it starts over.
 */
export function lightSource(row: Element) {
  const source = row.querySelector<HTMLElement>("[data-quote-target]");
  if (source === null) return;
  source.removeAttribute("data-quote-source");
  // Read once, so a light still on starts over.
  void source.offsetWidth;
  source.setAttribute("data-quote-source", "lit");
  const off = (event: AnimationEvent) => {
    if (event.target !== source || event.animationName !== "quote-source-out") return;
    source.removeAttribute("data-quote-source");
    source.removeEventListener("animationend", off);
  };
  source.addEventListener("animationend", off);
}
