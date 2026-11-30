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

/** Inline code in `text`, removed of its backticks, with entities from `offset` on. */
const inlineCode = (text: string, offset: number) => {
  const entities: Array<MessageEntity> = [];
  let out = "";
  let from = 0;
  for (const match of text.matchAll(CODE)) {
    const [whole, code] = match;
    if (code === undefined) continue;
    out += text.slice(from, match.index);
    entities.push({ type: "code", offset: offset + out.length, length: code.length });
    out += code;
    from = match.index + whole.length;
  }
  out += text.slice(from);
  return { text: out, entities };
};

/** J3 Bots' message text as Telegram's text and entities. */
export const toTelegram = (text: string): FormattedText => {
  const entities: Array<MessageEntity> = [];
  let out = "";
  let from = 0;
  for (const match of text.matchAll(FENCE)) {
    const [whole, language, body] = match;
    const before = inlineCode(text.slice(from, match.index), out.length);
    out += before.text;
    entities.push(...before.entities);
    const code = body ?? "";
    if (code.length > 0) {
      entities.push({
        type: "pre",
        offset: out.length,
        length: code.length,
        ...(language !== undefined && language !== "" ? { language } : {}),
      });
    }
    out += code;
    from = match.index + whole.length;
  }
  const rest = inlineCode(text.slice(from), out.length);
  return { text: out + rest.text, entities: [...entities, ...rest.entities] };
};

/**
 * Telegram's text and entities as J3 Bots' message text: code and blocks in
 * backticks, a link whose words are not its address as the words with the
 * address after them, and the rest as written.
 */
export const fromTelegram = (text: string, entities: ReadonlyArray<MessageEntity> = []): string => {
  const kept = entities
    .filter(
      (entity) => entity.type === "code" || entity.type === "pre" || entity.type === "text_link",
    )
    .toSorted((a, b) => a.offset - b.offset);
  let out = "";
  let from = 0;
  for (const entity of kept) {
    // Overlapping spans (a link inside a block) keep the outer one only.
    if (entity.offset < from) continue;
    const end = entity.offset + entity.length;
    const words = text.slice(entity.offset, end);
    out += text.slice(from, entity.offset);
    switch (entity.type) {
      case "code":
        out += words.includes("`") ? words : `\`${words}\``;
        break;
      case "pre": {
        const opensLine = out === "" || out.endsWith("\n");
        out += `${opensLine ? "" : "\n"}\`\`\`${entity.language ?? ""}\n${words}\n\`\`\``;
        if (end < text.length && text.charAt(end) !== "\n") out += "\n";
        break;
      }
      case "text_link":
        out +=
          entity.url !== undefined && entity.url !== words ? `${words} (${entity.url})` : words;
        break;
    }
    from = end;
  }
  return out + text.slice(from);
};

/**
 * `text` cut into pieces Telegram takes in one message each, at most
 * `MAX_TEXT_LENGTH` code units: at the last paragraph break that fits, else
 * the last line break, else the last space, else where it must. A fence
 * split across two pieces is closed in the first and opened in the second,
 * so each reads as code.
 */
export const splitText = (text: string, max = MAX_TEXT_LENGTH): ReadonlyArray<string> => {
  const pieces: Array<string> = [];
  let rest = text;
  // Room for a fence closed at the end of a piece.
  const room = max - 4;
  while (rest.length > max) {
    const window = rest.slice(0, room);
    const at = [window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(" ")].find(
      (index) => index > room / 2,
    );
    let cut = at ?? room;
    // Never half of a pair of UTF-16 code units.
    const last = rest.charCodeAt(cut - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
    let piece = rest.slice(0, cut).trimEnd();
    rest = rest.slice(cut).trimStart();
    const opened = (piece.match(/^```/gm) ?? []).length % 2 === 1;
    if (opened) {
      const language = [...piece.matchAll(/^```([\w+-]*)$/gm)].at(-1)?.[1] ?? "";
      piece = `${piece}\n\`\`\``;
      rest = `\`\`\`${language}\n${rest}`;
    }
    pieces.push(piece);
  }
  if (rest.trim() !== "") pieces.push(rest);
  return pieces;
};
