// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Inline,
  type MentionName,
  parseMessageText,
} from "@j3-bots/client-runtime/presentation";
import type { Attachment, MessagePage, MessageQuote } from "@j3-bots/contracts";
import type { MouseEvent } from "react";
import { FileChip } from "./FileChip";
import { useLinkOpener } from "./linkOpener";
import { TextMention } from "./MentionChip";
import { InlineSentPage } from "./PageChips";
import { InlineSentQuote } from "./Quotes";

/** A message's files, each drawn where it was placed in its text. */
interface PlacedFiles {
  readonly files: ReadonlyArray<Attachment>;
  /** Where each stands in the text, in their order. */
  readonly offsets: ReadonlyArray<number>;
  readonly onOpen: (attachment: Attachment) => void;
}

/**
 * Message text with paragraphs, code and links, and each of its files and
 * the passages it quotes and the pages it asks about where they were placed
 * (`quoted` and `paged`, each with its `at`, in order). Plain text everywhere else; nothing is rendered as HTML.
 * Each part is marked with where it stands in `text`, so a selection maps
 * back to it (`quoteSelection.ts`).
 */
export function MessageText({
  text,
  mentionable,
  placed,
  quoted = [],
  paged = [],
  quoteId,
}: {
  text: string;
  mentionable?: ReadonlyArray<MentionName>;
  placed?: PlacedFiles;
  quoted?: ReadonlyArray<MessageQuote & { readonly at: number }>;
  paged?: ReadonlyArray<MessagePage>;
  /** The message's id, where a passage of it can be quoted. */
  quoteId?: string;
}) {
  const blocks = parseMessageText(
    text,
    mentionable,
    placed?.offsets,
    quoted.map((quote) => quote.at),
    paged.map((page) => page.at),
  );
  return (
    // The attribute is `QUOTE_TEXT` (quoteSelection.ts).
    <div className="flex flex-col gap-2" data-quote-text={quoteId}>
      {blocks.map((block, i) =>
        block.kind === "code" ? (
          <pre
            // Blocks have no identity besides their order, which never changes for a given text.
            // oxlint-disable-next-line react/no-array-index-key -- see above
            key={i}
            className="overflow-x-auto rounded-md bg-code-background px-2.5 py-2 font-mono text-xs leading-5"
          >
            <code data-at={block.at}>{block.text}</code>
          </pre>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- blocks are positional
          <p key={i} className="whitespace-pre-wrap break-words">
            {block.inlines.map((inline, j) => (
              // oxlint-disable-next-line react/no-array-index-key -- inlines are positional
              <InlinePart key={j} inline={inline} placed={placed} quoted={quoted} paged={paged} />
            ))}
          </p>
        ),
      )}
    </div>
  );
}

function InlinePart({
  inline,
  placed,
  quoted,
  paged,
}: {
  inline: Inline;
  placed: PlacedFiles | undefined;
  quoted: ReadonlyArray<MessageQuote>;
  paged: ReadonlyArray<MessagePage>;
}) {
  switch (inline.kind) {
    case "text":
      return <span data-at={inline.at}>{inline.text}</span>;
    case "code":
      return (
        <code
          data-at={inline.at}
          className="rounded-sm bg-code-background px-1 py-px font-mono text-[0.9em]"
        >
          {inline.text}
        </code>
      );
    case "link":
      return <MessageLink at={inline.at} href={inline.href} text={inline.text} />;
    case "mention":
      // `@` and the name, which a selection takes whole.
      return (
        <span data-atom-at={inline.at} data-atom-end={inline.at + 1 + inline.name.length}>
          <TextMention name={inline.name} of={inline.of} />
        </span>
      );
    case "file": {
      const attachment = placed?.files[inline.index];
      return attachment === undefined ? null : (
        <FileChip attachment={attachment} onOpen={() => placed?.onOpen(attachment)} />
      );
    }
    case "quote": {
      const quote = quoted[inline.index];
      return quote === undefined ? null : <InlineSentQuote quote={quote} />;
    }
    case "page": {
      const page = paged[inline.index];
      return page === undefined ? null : <InlineSentPage page={page} />;
    }
  }
}

/**
 * A link in a message, which opens in a new window of the system's browser,
 * or where the page's opener puts it (`LinkOpenerContext`). A click with a
 * key held, or another button, still opens it as any link does.
 */
function MessageLink({ at, href, text }: { at: number; href: string; text: string }) {
  const opener = useLinkOpener();
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    const plain =
      event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
    if (opener !== null && plain && opener(href)) event.preventDefault();
  };
  return (
    <a
      data-at={at}
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      onClick={open}
      className="wrap-anywhere underline decoration-current/40 underline-offset-2 hover:decoration-current"
    >
      {text}
    </a>
  );
}
