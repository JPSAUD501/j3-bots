// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_TEXT_LENGTH } from "./limits.ts";
import type { MessageEntity } from "./schema.ts";

// Message text between J3 Bots and Telegram. J3 Bots writes plain text where
// only three things read as more than text: a fenced block (three backticks
// and a language on their own line), inline code in backticks, and a web
// link, which is how its clients show a message
// (`@j3-bots/client-runtime/presentation`, `parseMessageText`). Telegram
// takes plain text and formatting entities in UTF-16 code units (Bot API,
// "MessageEntity", **Read** at 10.5). So a fence becomes a `pre` entity with
// its language, inline code a `code` entity, and a link stays text, which
// Telegram recognizes itself. Nothing else is formatted on either side.

const FENCE = /^```([\w+-]*)\n([\s\S]*?)\n?```$/gm;
const CODE = /`([^`\n]+)`/g;

/** Text and its entities, as `sendMessage` takes them. */
export interface FormattedText {
  readonly text: string;
  readonly entities: ReadonlyArray<MessageEntity>;
}

/**
 * Text made from another, with where each of its UTF-16 code units came
 * from there (`from`, one per code unit): -1 for one added, as a backtick
 * around code or a fence closed at a cut. A quote in Telegram, which points
 * into the text Telegram shows, finds through it the words it quotes in J3
 * Bots' text.
 */
export interface Traced {
  readonly text: string;
  readonly from: ReadonlyArray<number>;
}

/** Writes a `Traced` text, copied from a source a span at a time or added. */
class Tracing {
  text = "";
  readonly from: Array<number> = [];

  /** `source`'s code units from `start` to `end`, each from `at + its index`. */
  copy(source: string, start: number, end: number, at = 0): void {
    this.text += source.slice(start, end);
    for (let index = start; index < end; index++) this.from.push(at + index);
  }

  /** A traced text's code units, from where it says. */
  copyTraced(traced: Traced, start = 0, end = traced.text.length): void {
    this.text += traced.text.slice(start, end);
    this.from.push(...traced.from.slice(start, end));
  }

  add(text: string): void {
    this.text += text;
    for (let index = 0; index < text.length; index++) this.from.push(-1);
  }

  get traced(): Traced {
    return { text: this.text, from: this.from };
  }
}

/** Inline code in `text[start, end)`, removed of its backticks, written to `out` with its entities. */
const inlineCode = (
  text: string,
  start: number,
  end: number,
  out: Tracing,
  entities: Array<MessageEntity>,
) => {
  const span = text.slice(start, end);
  let from = 0;
  for (const match of span.matchAll(CODE)) {
    const [whole, code] = match;
    if (code === undefined) continue;
    out.copy(text, start + from, start + match.index);
    entities.push({ type: "code", offset: out.text.length, length: code.length });
    out.copy(text, start + match.index + 1, start + match.index + 1 + code.length);
    from = match.index + whole.length;
  }
  out.copy(text, start + from, end);
};

/**
 * J3 Bots' message text as Telegram's text and entities, with where each
 * code unit of Telegram's text is in `text`.
 */
export const toTelegramTraced = (
  text: string,
): { readonly formatted: FormattedText; readonly from: ReadonlyArray<number> } => {
  const entities: Array<MessageEntity> = [];
  const out = new Tracing();
  let from = 0;
  for (const match of text.matchAll(FENCE)) {
    const [whole, language, body] = match;
    inlineCode(text, from, match.index, out, entities);
    const code = body ?? "";
    if (code.length > 0) {
      entities.push({
        type: "pre",
        offset: out.text.length,
        length: code.length,
        ...(language !== undefined && language !== "" ? { language } : {}),
      });
    }
    // The body follows the fence's first line, its backticks and language.
    const bodyAt = match.index + 3 + (language ?? "").length + 1;
    out.copy(text, bodyAt, bodyAt + code.length);
    from = match.index + whole.length;
  }
  inlineCode(text, from, text.length, out, entities);
  return { formatted: { text: out.text, entities }, from: out.from };
};

/** J3 Bots' message text as Telegram's text and entities. */
export const toTelegram = (text: string): FormattedText => toTelegramTraced(text).formatted;

/**
 * Telegram's text and entities as J3 Bots' message text, with where each of
 * its code units is in Telegram's `text`: code and blocks in backticks, a
 * link whose words are not its address as the words with the address after
 * them, and the rest as written.
 */
export const fromTelegramTraced = (
  text: string,
  entities: ReadonlyArray<MessageEntity> = [],
): Traced => {
  const kept = entities
    .filter(
      (entity) => entity.type === "code" || entity.type === "pre" || entity.type === "text_link",
    )
    .toSorted((a, b) => a.offset - b.offset);
  const out = new Tracing();
  let from = 0;
  for (const entity of kept) {
    // Overlapping spans (a link inside a block) keep the outer one only.
    if (entity.offset < from) continue;
    const end = entity.offset + entity.length;
    const words = text.slice(entity.offset, end);
    out.copy(text, from, entity.offset);
    switch (entity.type) {
      case "code": {
        const fenced = !words.includes("`");
        if (fenced) out.add("`");
        out.copy(text, entity.offset, end);
        if (fenced) out.add("`");
        break;
      }
      case "pre": {
        const opensLine = out.text === "" || out.text.endsWith("\n");
        out.add(`${opensLine ? "" : "\n"}\`\`\`${entity.language ?? ""}\n`);
        out.copy(text, entity.offset, end);
        out.add("\n```");
        if (end < text.length && text.charAt(end) !== "\n") out.add("\n");
        break;
      }
      case "text_link":
        out.copy(text, entity.offset, end);
        if (entity.url !== undefined && entity.url !== words) out.add(` (${entity.url})`);
        break;
    }
    from = end;
  }
  out.copy(text, from, text.length);
  return out.traced;
};

/**
 * Telegram's text and entities as J3 Bots' message text: code and blocks in
 * backticks, a link whose words are not its address as the words with the
 * address after them, and the rest as written.
 */
export const fromTelegram = (text: string, entities: ReadonlyArray<MessageEntity> = []): string =>
  fromTelegramTraced(text, entities).text;

/** `traced` without the white space at its start (`start`) or end (`end`), as `trim*` takes it. */
const trimTraced = (traced: Traced, side: "start" | "end"): Traced => {
  const kept = side === "start" ? traced.text.trimStart() : traced.text.trimEnd();
  const at = side === "start" ? traced.text.length - kept.length : 0;
  return { text: kept, from: traced.from.slice(at, at + kept.length) };
};

/**
 * `text` cut into pieces Telegram takes in one message each, at most `max`
 * code units, with where each piece's code units are in `text`: at the last
 * paragraph break that fits, else the last line break, else the last space,
 * else where it must. A fence split across two pieces is closed in the first
 * and opened in the second, so each reads as code, and the line the second
 * starts with keeps its indentation.
 */
export const splitTextTraced = (text: string, max = MAX_TEXT_LENGTH): ReadonlyArray<Traced> => {
  const pieces: Array<Traced> = [];
  let rest: Traced = { text, from: Array.from({ length: text.length }, (_, index) => index) };
  // Room for a fence closed at the end of a piece.
  const room = max - 4;
  while (rest.text.length > max) {
    const window = rest.text.slice(0, room);
    const at = [window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(" ")].find(
      (index) => index > room / 2,
    );
    let cut = at ?? room;
    // Never half of a pair of UTF-16 code units.
    const last = rest.text.charCodeAt(cut - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
    const head: Traced = { text: rest.text.slice(0, cut), from: rest.from.slice(0, cut) };
    const tail: Traced = { text: rest.text.slice(cut), from: rest.from.slice(cut) };
    const piece = trimTraced(head, "end");
    const opened = (piece.text.match(/^```/gm) ?? []).length % 2 === 1;
    if (opened) {
      const language = [...piece.text.matchAll(/^```([\w+-]*)$/gm)].at(-1)?.[1] ?? "";
      const closed = new Tracing();
      closed.copyTraced(piece);
      closed.add("\n```");
      pieces.push(closed.traced);
      // Inside the code only what the cut stood on goes, the line breaks or a
      // space: the line the next piece starts with keeps its indentation.
      const lineBreaks = tail.text.length - tail.text.replace(/^[\r\n]+/, "").length;
      const breaks = lineBreaks > 0 ? lineBreaks : tail.text.startsWith(" ") ? 1 : 0;
      const opening = new Tracing();
      opening.add(`\`\`\`${language}\n`);
      opening.copyTraced(tail, breaks);
      rest = opening.traced;
    } else {
      pieces.push(piece);
      rest = trimTraced(tail, "start");
    }
  }
  if (rest.text.trim() !== "") pieces.push(rest);
  return pieces;
};

/**
 * `text` cut into pieces Telegram takes in one message each, at most
 * `MAX_TEXT_LENGTH` code units (`splitTextTraced`).
 */
export const splitText = (text: string, max = MAX_TEXT_LENGTH): ReadonlyArray<string> =>
  splitTextTraced(text, max).map((piece) => piece.text);
