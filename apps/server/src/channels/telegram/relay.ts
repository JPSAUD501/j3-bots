// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Message,
  type MessageOrigin as TelegramOrigin,
  type MessageEntity,
  fromTelegramTraced,
  splitTextTraced,
  toTelegramTraced,
} from "@j3-bots/channel-telegram";
import {
  type ElsewhereReply,
  MAX_ORIGIN_NAME_LENGTH,
  MAX_QUOTE_PASSAGE_LENGTH,
  type MessageEntry,
  type MessageOrigin,
} from "@j3-bots/contracts";
import { quoteOf } from "../../entries/quotes.ts";

// What a message the person sends on Telegram carries of other messages
// (decision 0133): the part of one of the conversation it quotes, found in
// the entry's own text, and who wrote one it forwards or replies to from
// another chat. Pure, so each is tested apart from the Bot API.

/** `text` trimmed, at most `max` code units of it, never half of a pair. */
const clip = (text: string, max: number): string => {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  let end = max;
  const last = trimmed.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return trimmed.slice(0, end).trimEnd();
};

/** A name as a `MessageOrigin` keeps it. */
const nameOf = (name: string): string => clip(name, MAX_ORIGIN_NAME_LENGTH);

/** A person's or a private chat's name, as Telegram shows it: the first name, then the last. */
const fullName = (named: { readonly first_name?: string; readonly last_name?: string }) =>
  [named.first_name, named.last_name].filter((part) => part !== undefined).join(" ");

/**
 * Who first wrote a message, from Telegram's `MessageOrigin`: a person by
 * their name, a chat or a channel by its title. One who hides their
 * account, or of a kind this release does not know, is `hidden`, by the
 * name Telegram gives, if any.
 */
const originOf = (origin: TelegramOrigin): MessageOrigin => {
  if (origin.type === "user" && origin.sender_user !== undefined) {
    return { kind: "person", name: nameOf(fullName(origin.sender_user)) };
  }
  if (origin.type === "chat" && origin.sender_chat !== undefined) {
    const chat = origin.sender_chat;
    return { kind: "chat", name: nameOf(chat.title ?? fullName(chat)) };
  }
  if (origin.type === "channel" && origin.chat !== undefined) {
    const chat = origin.chat;
    return { kind: "channel", name: nameOf(chat.title ?? fullName(chat)) };
  }
  return { kind: "hidden", name: nameOf(origin.sender_user_name ?? "") };
};

/**
 * What a message relays that is not the person's own: who wrote the message
 * it forwards, and the message of another chat it replies to, with the part
 * of it it quotes, which Telegram gives in `quote` as for a reply in the
 * chat. Neither when it relays nothing.
 */
export const relayedIn = (
  message: Message,
): { readonly forwardedFrom?: MessageOrigin; readonly repliesElsewhere?: ElsewhereReply } => {
  const passage = clip(message.quote?.text ?? "", MAX_QUOTE_PASSAGE_LENGTH);
  const elsewhere = message.reply_to_message === undefined ? message.external_reply : undefined;
  return {
    ...(message.forward_origin === undefined
      ? {}
      : { forwardedFrom: originOf(message.forward_origin) }),
    ...(elsewhere === undefined
      ? {}
      : {
          repliesElsewhere: {
            origin: originOf(elsewhere.origin),
            ...(passage === "" ? {} : { passage }),
          },
        }),
  };
};

/** The start of the `quoted` in `text` nearest `position`, which Telegram gives as approximate; -1 for none. */
const nearest = (text: string, quoted: string, position: number): number => {
  let best = -1;
  for (let at = text.indexOf(quoted); at !== -1; at = text.indexOf(quoted, at + 1)) {
    if (best === -1 || Math.abs(at - position) < Math.abs(best - position)) best = at;
  }
  return best;
};

/**
 * Where each code unit of the Telegram message `shown` is in the entry's
 * text, or -1 where it is in none: for the person's own message, which J3
 * Bots wrote from Telegram's text and entities, and for a bot's, its `part`
 * cut and formatted from the entry as delivery cuts and formats it. `null`
 * when the entry no longer reads as that message, which then is searched
 * for the quote instead.
 */
const placesIn = (
  entry: MessageEntry,
  part: number,
  shown: { readonly text: string; readonly entities: ReadonlyArray<MessageEntity> },
): ReadonlyArray<number> | null => {
  const places = Array.from({ length: shown.text.length }, () => -1);
  if (entry.author._tag === "operator") {
    const read = fromTelegramTraced(shown.text, shown.entities);
    // The entry keeps at most a message's length of it.
    if (read.text.slice(0, entry.text.length) !== entry.text) return null;
    read.from.forEach((at, index) => {
      if (at !== -1 && index < entry.text.length) places[at] = index;
    });
    return places;
  }
  const piece = splitTextTraced(entry.text)[part];
  if (piece === undefined) return null;
  const sent = toTelegramTraced(piece.text);
  if (sent.formatted.text !== shown.text) return null;
  sent.from.forEach((at, index) => {
    places[index] = at === -1 ? -1 : (piece.from[at] ?? -1);
  });
  return places;
};

/** Inline code as J3 Bots writes it, as `toTelegram` reads it. */
const CODE = /`[^`\n]+`/g;

/**
 * The span `[start, end)` of `text`, widened to the backticks of a span of
 * inline code it starts or ends inside: a quote of part of the code, or
 * from inside it on, keeps the code whole.
 */
const withWholeCode = (text: string, start: number, end: number) => {
  let from = start;
  let to = end;
  for (const match of text.matchAll(CODE)) {
    const codeEnd = match.index + match[0].length;
    if (from > match.index && from < codeEnd) from = match.index;
    if (to > match.index && to < codeEnd) to = codeEnd;
  }
  return { from, to };
};

/**
 * The passage of `entry` a reply on Telegram quotes, and where it starts in
 * the entry's text: Telegram's quote, `quote.text` near `quote.position` in
 * the message it replies to (`shown`, its `part` of the entry), traced back
 * to the entry's words, a span of inline code or a block taking the
 * backticks with it. `null` when no passage of the entry fits, which makes
 * the reply one to the whole message.
 */
export const passageOf = (input: {
  readonly entry: MessageEntry;
  readonly part: number;
  readonly shown: { readonly text: string; readonly entities: ReadonlyArray<MessageEntity> };
  readonly quote: { readonly text: string; readonly position: number };
}): { readonly passage: string; readonly start: number } | null => {
  const { entry, part, shown, quote } = input;
  const quoted = quote.text.trim();
  if (quoted === "") return null;
  const fits = (passage: string, start: number) =>
    passage !== "" &&
    passage.length <= MAX_QUOTE_PASSAGE_LENGTH &&
    quoteOf(entry, passage, null, start) !== null
      ? { passage, start }
      : null;
  const at = nearest(shown.text, quoted, quote.position);
  const places = at === -1 ? null : placesIn(entry, part, shown);
  if (places === null) {
    const found = entry.text.indexOf(quoted);
    return found === -1 ? null : fits(quoted, found);
  }
  const mapped = places.slice(at, at + quoted.length).filter((place) => place !== -1);
  const first = mapped[0];
  const last = mapped.at(-1);
  if (first === undefined || last === undefined) return null;
  const { from, to } = withWholeCode(entry.text, first, last + 1);
  const span = entry.text.slice(from, to);
  return fits(span.trim(), from + (span.length - span.trimStart().length));
};
