// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "@effect/vitest";
import { ApprovalEntry, type Entry, MessageEntry, QuestionEntry } from "@j3-bots/contracts";
import { createI18n } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";
import { type Choice, decodeChoice, encodeChoice, type Part, partsOf } from "./render.ts";

// What the person reads in a bot's Telegram conversation, and what its
// buttons carry back.

const i18n = createI18n("en");
const names = { botName: "🦊 Lia" };

const base = {
  id: "entry-1",
  order: 1,
  createdAt: "2026-11-20T12:00:00.000Z",
};

const approval = (fields: Partial<Record<keyof ApprovalEntry, unknown>>) =>
  Schema.decodeUnknownSync(Schema.toCodecJson(ApprovalEntry))({
    _tag: "approval",
    ...base,
    author: { _tag: "bot", botId: "lia" },
    kind: "command",
    action: "rm -rf build",
    detail: null,
    reason: null,
    exact: true,
    sessionGrant: null,
    status: { _tag: "pending" },
    ...fields,
  });

const question = (fields: Partial<Record<keyof QuestionEntry, unknown>>) =>
  Schema.decodeUnknownSync(Schema.toCodecJson(QuestionEntry))({
    _tag: "question",
    ...base,
    author: { _tag: "bot", botId: "lia" },
    origin: "ask",
    questions: [
      {
        id: "q1",
        prompt: "Which region?",
        acceptsText: false,
        multiple: false,
        options: [
          { id: "eu", label: "Europe", description: null, style: "recommended" },
          { id: "ap", label: "Asia", description: null, style: "default" },
        ],
      },
    ],
    status: { _tag: "pending" },
    ...fields,
  });

const only = (entry: Entry): Extract<Part, { readonly _tag: "text" }> => {
  const parts = partsOf(entry, names, i18n);
  expect(parts).toHaveLength(1);
  const [part] = parts;
  if (part?._tag !== "text") throw new Error("Expected one text part");
  return part;
};

const buttons = (part: Extract<Part, { readonly _tag: "text" }>) =>
  (part.keyboard?.inline_keyboard ?? []).map((row) =>
    row.map((button) => ({
      text: button.text,
      data: "callback_data" in button ? button.callback_data : null,
    })),
  );

describe("cards", () => {
  it("formats an approval in UTF-16 offsets, the exact action as code, with its three decisions", () => {
    const part = only(approval({ sessionGrant: { covers: "every-command" } }));
    const title = "🦊 Lia: ";
    expect(part.text.text.startsWith(title)).toBe(true);
    const code = part.text.entities.find((entity) => entity.type === "pre");
    expect(code).toBeDefined();
    expect(part.text.text.slice(code?.offset, (code?.offset ?? 0) + (code?.length ?? 0))).toBe(
      "rm -rf build",
    );
    expect(buttons(part)).toEqual([
      [
        { text: "Allow once", data: "a:1" },
        { text: "Deny", data: "a:n" },
      ],
      [{ text: "Don’t ask again", data: "a:s" }],
    ]);
  });

  it("shows a decided approval's decision, with nothing left to press", () => {
    const part = only(approval({ status: { _tag: "decided", decision: "allow-once" } }));
    expect(buttons(part)).toEqual([[{ text: "Allowed once", data: null }]]);
  });

  it("sends a card it cannot answer with buttons to the apps, still letting an ask be dismissed", () => {
    const two = question({
      questions: [
        {
          id: "q1",
          prompt: "Which region?",
          acceptsText: false,
          multiple: true,
          options: [{ id: "eu", label: "Europe", description: null, style: "default" }],
        },
      ],
    });
    const part = only(two);
    expect(part.text.text).toContain("Answer this in the J3 Bots app.");
    expect(buttons(part)).toEqual([[{ text: "Dismiss as a no", data: "d" }]]);
  });
});

describe("a bot's message", () => {
  it("sends a picture Telegram can show as one, a bigger file as a file, and words for one too big to send", () => {
    const message = Schema.decodeSync(Schema.toCodecJson(MessageEntry))({
      _tag: "message",
      ...base,
      author: { _tag: "bot", botId: "lia" },
      text: "Here.",
      attachments: [
        { id: "a1", name: "map.png", mediaType: "image/png", size: 2_000 },
        { id: "a2", name: "scan.png", mediaType: "image/png", size: 20 * 1024 * 1024 },
        { id: "a3", name: "video.mp4", mediaType: "video/mp4", size: 80 * 1024 * 1024 },
      ],
      mentions: { _tag: "bots", ids: [] },
      delivery: { _tag: "delivered" },
      commandId: null,
    });
    expect(
      partsOf(message, names, i18n).map((part) =>
        part._tag === "file" ? `${part.as}:${part.attachment.name}` : part.text.text,
      ),
    ).toEqual([
      "Here.",
      "photo:map.png",
      "document:scan.png",
      "video.mp4 is too big to send here. It’s in J3 Bots.",
    ]);
  });
});

describe("buttons' data", () => {
  it("reads back every choice it writes, and no data it never wrote", () => {
    const choices: ReadonlyArray<Choice> = [
      { _tag: "option", index: 0 },
      { _tag: "option", index: 5 },
      { _tag: "dismiss" },
      { _tag: "approval", decision: "allow-once" },
      { _tag: "approval", decision: "allow-session" },
      { _tag: "approval", decision: "deny" },
    ];
    for (const choice of choices) expect(decodeChoice(encodeChoice(choice))).toEqual(choice);
    for (const foreign of ["", "o:", "o:123", "o:-1", "a:x", "D", "o:1 "]) {
      expect(decodeChoice(foreign)).toBeNull();
    }
  });
});
