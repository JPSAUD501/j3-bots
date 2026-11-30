// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { splitText, toTelegram } from "@j3-bots/channel-telegram";
import { MessageEntry } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { passageOf } from "./relay.ts";

// A quote in Telegram points into the text Telegram shows, which is not the
// entry's: a bot's reply is cut into parts and loses its backticks, and the
// person's own message gained them, and a link's address, when it came in.

const message = (author: "operator" | "bot", text: string) =>
  Schema.decodeSync(Schema.toCodecJson(MessageEntry))({
    _tag: "message",
    id: "entry-1",
    order: 1,
    createdAt: "2026-11-20T12:00:00.000Z",
    author: author === "bot" ? { _tag: "bot", botId: "lia" } : { _tag: "operator" },
    text,
    attachments: [],
    mentions: { _tag: "bots", ids: [] },
    delivery: { _tag: "delivered" },
    commandId: null,
  });

/** What Telegram shows of a bot's entry: its `part`, as delivery sends it. */
const shownOf = (text: string, part = 0) => toTelegram(splitText(text)[part] ?? "");

/** Telegram's quote of `quoted` in `shown`, at its first place unless `position` says otherwise. */
const quoting = (shown: { readonly text: string }, quoted: string, position?: number) => ({
  text: quoted,
  position: position ?? shown.text.indexOf(quoted.trim()),
});

describe("passageOf", () => {
  it("finds a quote after inline code in the bot's words, though Telegram shows no backticks", () => {
    const entry = message("bot", "Run `pnpm test` first, then deploy the build.");
    const shown = shownOf(entry.text);
    assert.deepStrictEqual(
      passageOf({ entry, part: 0, shown, quote: quoting(shown, "then deploy") }),
      { passage: "then deploy", start: entry.text.indexOf("then deploy") },
    );
  });

  it("keeps code whole when a quote starts or ends inside it", () => {
    const entry = message("bot", "Run `pnpm test` first, then deploy.");
    const shown = shownOf(entry.text);
    assert.deepStrictEqual(
      passageOf({ entry, part: 0, shown, quote: quoting(shown, "test first") }),
      { passage: "`pnpm test` first", start: 4 },
    );
  });

  it("finds a quote in the second part of a reply cut in two", () => {
    const first = "word ".repeat(900).trim();
    const entry = message("bot", `${first}\n\nThe table is booked for eight.`);
    assert.strictEqual(splitText(entry.text).length, 2);
    const shown = shownOf(entry.text, 1);
    assert.deepStrictEqual(
      passageOf({ entry, part: 1, shown, quote: quoting(shown, "booked for eight") }),
      { passage: "booked for eight", start: entry.text.indexOf("booked for eight") },
    );
  });

  it("finds a quote of the person's own message, which gained backticks and a link's address", () => {
    const shown = {
      text: "use npm ci and read the docs today",
      entities: [
        { type: "code", offset: 4, length: 6 },
        { type: "text_link", offset: 24, length: 4, url: "https://example.com/docs" },
      ],
    };
    const entry = message(
      "operator",
      "use `npm ci` and read the docs (https://example.com/docs) today",
    );
    assert.deepStrictEqual(
      passageOf({ entry, part: 0, shown, quote: quoting(shown, "the docs today") }),
      {
        passage: "the docs (https://example.com/docs) today",
        start: entry.text.indexOf("the docs"),
      },
    );
  });

  it("trims the space a quote takes with it, and takes the place nearest where Telegram says", () => {
    const entry = message("bot", "Yes. I checked twice. Yes.");
    const shown = shownOf(entry.text);
    assert.deepStrictEqual(
      passageOf({ entry, part: 0, shown, quote: { text: " Yes. ", position: 20 } }),
      { passage: "Yes.", start: 22 },
    );
  });

  it("finds no passage where the quote is not in the message, which then is replied to whole", () => {
    const entry = message("bot", "Booked for eight.");
    const shown = shownOf(entry.text);
    assert.isNull(passageOf({ entry, part: 0, shown, quote: { text: "for nine", position: 7 } }));
  });
});
