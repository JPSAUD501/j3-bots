// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "@effect/vitest";
import {
  ApprovalEntry,
  BotAppEntry,
  BrowserExtensionAskEntry,
  ConnectorAppEntry,
  type Entry,
  MessageEntry,
  type MiniAppPlace,
  NoticeEntry,
  QuestionEntry,
} from "@j3-bots/contracts";
import { createI18n } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";
import {
  type Choice,
  decodeChoice,
  encodeChoice,
  type MiniAppPages,
  type Part,
  partsOf,
} from "./render.ts";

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

const extensionAsk = (status: BrowserExtensionAskEntry["status"]) =>
  Schema.decodeSync(Schema.toCodecJson(BrowserExtensionAskEntry))({
    _tag: "browser-extension",
    ...base,
    author: { _tag: "bot", botId: "lia" },
    ask: "add",
    extension: {
      id: "abcdefghijklmnopabcdefghijklmnop",
      version: "2.4.1",
      icon: null,
      texts: [
        { language: "en", name: "Reading Ruler", description: "A bar that follows your line." },
      ],
      permissions: ["storage"],
      hosts: [],
      missing: [],
      onServer: [],
    },
    status,
  });

const only = (
  entry: Entry,
  pages: MiniAppPages = null,
): Extract<Part, { readonly _tag: "text" }> => {
  const parts = partsOf(entry, names, pages, i18n);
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

  it("sends a bot's ask to add an extension to the apps, then shows how it was answered", () => {
    const pending = only(extensionAsk("pending"));
    expect(pending.text.text.startsWith("Add Reading Ruler?")).toBe(true);
    expect(pending.text.text).toContain("🦊 Lia asks to add it to your browsers");
    expect(pending.text.text).toContain("Answer this in the J3 Bots app.");
    expect(buttons(pending)).toEqual([]);
    expect(buttons(only(extensionAsk("done")))).toEqual([
      [{ text: "You said yes to adding Reading Ruler.", data: null }],
    ]);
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
      partsOf(message, names, null, i18n).map((part) =>
        part._tag === "file"
          ? `${part.as}:${part.attachment.name}`
          : part._tag === "text"
            ? part.text.text
            : `widget:${part.widget._tag}`,
      ),
    ).toEqual([
      "Here.",
      "photo:map.png",
      "document:scan.png",
      "video.mp4 is too big to send here. It’s in J3 Bots.",
    ]);
  });
});

describe("an app the bot made", () => {
  const app = Schema.decodeSync(Schema.toCodecJson(BotAppEntry))({
    _tag: "bot-app",
    ...base,
    author: { _tag: "bot", botId: "lia" },
    app: {
      appId: "bapp_0123456789abcdef",
      name: "Groceries",
      icon: "list-checks",
      version: 1,
      note: "Tap an item once it is in the cart.",
    },
  });

  it("opens in Telegram as a Mini App, at the page the server gives", () => {
    const opened: Array<MiniAppPlace> = [];
    const part = only(app, (place) => {
      opened.push(place);
      return "https://bots.example.com/telegram/mini-app?bot=lia&app=bapp_0123456789abcdef";
    });
    expect(part.text.text).toBe("Groceries\nTap an item once it is in the cart.");
    expect(part.text.entities).toEqual([{ type: "bold", offset: 0, length: 9 }]);
    expect(opened).toEqual([{ _tag: "app", botId: "lia", appId: "bapp_0123456789abcdef" }]);
    expect(part.keyboard?.inline_keyboard).toEqual([
      [
        {
          text: "Open",
          web_app: {
            url: "https://bots.example.com/telegram/mini-app?bot=lia&app=bapp_0123456789abcdef",
          },
        },
      ],
    ]);
  });

  it("says to open it in the apps when the server has no address Telegram can open", () => {
    const part = only(app);
    expect(part.text.text).toBe(
      "Groceries\nTap an item once it is in the cart.\n\nOpen it in the J3 Bots app.",
    );
    expect(part.keyboard).toBeNull();
  });
});

/** Pages at a fixed address, which record each place they were asked for. */
const recordedPages = () => {
  const opened: Array<MiniAppPlace> = [];
  const pages: MiniAppPages = (place) => {
    opened.push(place);
    return "https://bots.example.com/telegram/mini-app?bot=lia";
  };
  return { opened, pages };
};

const openButton = (text: string) => [
  [{ text, web_app: { url: "https://bots.example.com/telegram/mini-app?bot=lia" } }],
];

describe("what opens in Telegram as a Mini App", () => {
  it("shows a bot's picture by its title, with See it", () => {
    const message = Schema.decodeSync(Schema.toCodecJson(MessageEntry))({
      _tag: "message",
      ...base,
      author: { _tag: "bot", botId: "lia" },
      text: "Here is the week.",
      attachments: [],
      visual: { title: "Week plan", html: "<p>Monday</p>", height: null },
      mentions: { _tag: "bots", ids: [] },
      delivery: { _tag: "delivered" },
      commandId: null,
    });
    const { opened, pages } = recordedPages();
    const [words, picture, ...more] = partsOf(message, names, pages, i18n);
    expect(more).toEqual([]);
    expect(words?._tag === "text" ? words.text.text : null).toBe("Here is the week.");
    if (picture?._tag !== "text") throw new Error("Expected the picture's part");
    expect(picture.text).toEqual({
      text: "Week plan",
      entities: [{ type: "bold", offset: 0, length: 9 }],
    });
    expect(picture.keyboard?.inline_keyboard).toEqual(openButton("See it"));
    expect(opened).toEqual([{ _tag: "entry", botId: "lia", entryId: "entry-1" }]);

    const withoutPages = partsOf(message, names, null, i18n);
    expect(withoutPages.map((part) => (part._tag === "text" ? part.text.text : null))).toEqual([
      "Here is the week.",
      "This message has a picture, which J3 Bots shows.",
    ]);
  });

  it("shows a connector's app by its tool and connector, with Open", () => {
    const app = Schema.decodeSync(Schema.toCodecJson(ConnectorAppEntry))({
      _tag: "connector-app",
      ...base,
      author: { _tag: "bot", botId: "lia" },
      app: {
        viewId: "app_0123456789abcdef",
        connectorId: "conn_0123456789abcdef",
        connector: "Wheelhouse",
        tool: "stock",
      },
    });
    const { opened, pages } = recordedPages();
    const part = only(app, pages);
    expect(part.text).toEqual({
      text: "stock\nWheelhouse",
      entities: [{ type: "bold", offset: 0, length: 5 }],
    });
    expect(part.keyboard?.inline_keyboard).toEqual(openButton("Open"));
    expect(opened).toEqual([{ _tag: "entry", botId: "lia", entryId: "entry-1" }]);

    const withoutPages = only(app);
    expect(withoutPages.text.text).toBe("stock\nWheelhouse\n\nOpen it in the J3 Bots app.");
    expect(withoutPages.keyboard).toBeNull();
  });

  it("answers what the bot waits on in its own conversation from its panel", () => {
    const notice = Schema.decodeSync(Schema.toCodecJson(NoticeEntry))({
      _tag: "notice",
      ...base,
      author: { _tag: "system" },
      notice: { _tag: "waiting-in-conversation", botId: "lia" },
      retryable: false,
    });
    const { opened, pages } = recordedPages();
    const part = only(notice, pages);
    expect(part.text.text).toBe("🦊 Lia needs you. Answer here, or in the J3 Bots app.");
    expect(part.keyboard?.inline_keyboard).toEqual(openButton("Answer"));
    expect(opened).toEqual([{ _tag: "panel", botId: "lia" }]);

    const withoutPages = only(notice);
    expect(withoutPages.text.text).toBe("🦊 Lia needs you in the J3 Bots app.");
    expect(withoutPages.keyboard).toBeNull();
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
