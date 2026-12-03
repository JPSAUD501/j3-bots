// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type FormattedText,
  type InlineButton,
  type InlineKeyboard,
  MAX_PHOTO_BYTES,
  MAX_TEXT_LENGTH,
  MAX_UPLOAD_BYTES,
  type MessageEntity,
  splitText,
  toTelegram,
} from "@j3-bots/channel-telegram";
import {
  type ApprovalDecision,
  type ApprovalEntry,
  type Attachment,
  type BotAppEntry,
  type BrowserExtensionAskEntry,
  type ConnectorAppEntry,
  type Entry,
  type MiniAppPlace,
  type QuestionAnswers,
  type QuestionEntry,
  type TelegramWidget,
  cardQuestions,
} from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";

// What a bot's Telegram conversation shows of each entry, in Telegram's
// terms: the parts of one entry, each a Telegram message, and the buttons a
// card carries. Pure, so what the person reads in Telegram is tested apart
// from the Bot API.

/** One Telegram message of an entry. */
export type Part =
  | {
      readonly _tag: "text";
      readonly text: FormattedText;
      /** The card's buttons; none for a message, and for a card that takes none. */
      readonly keyboard: InlineKeyboard | null;
    }
  | {
      readonly _tag: "file";
      readonly attachment: Attachment;
      /** A picture Telegram shows as one, or any other file. */
      readonly as: "photo" | "document";
    }
  /** A widget Telegram draws in a message of its own (decision 0137). */
  | { readonly _tag: "widget"; readonly widget: TelegramWidget };

/** What a button under a card answers, as its `callback_data` carries it. */
export type Choice =
  | { readonly _tag: "option"; readonly index: number }
  | { readonly _tag: "dismiss" }
  | { readonly _tag: "approval"; readonly decision: ApprovalDecision };

/** The names J3 Bots shows, read where the entry is rendered. */
export interface Names {
  readonly botName: string;
}

/**
 * The address of a Mini App's page (decision 0136), or null when the server
 * has none Telegram can open: no public address and no Tailscale route.
 */
export type MiniAppPages = ((place: MiniAppPlace) => string) | null;

/**
 * Whether what Telegram shows of `entry` opens a Mini App when the server has
 * an address for one, so `partsOf` needs `MiniAppPages`: an app the bot made,
 * a bot's visual, a connector's app, or the notice that the bot waits in its
 * own conversation.
 */
export const opensMiniApp = (entry: Entry): boolean => {
  switch (entry._tag) {
    case "bot-app":
    case "connector-app":
      return true;
    case "message":
      return entry.author._tag === "bot" && entry.visual !== undefined;
    case "notice":
      return entry.notice._tag === "waiting-in-conversation";
    default:
      return false;
  }
};

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/** `text` as a part, with `keyboard`. */
const textPart = (text: FormattedText, keyboard: InlineKeyboard | null = null): Part => ({
  _tag: "text",
  text,
  keyboard,
});

const plain = (text: string): FormattedText => ({ text, entities: [] });

/**
 * Pieces of text and how each is formatted, joined into one text whose
 * entities count in UTF-16 code units, as Telegram's do.
 */
interface Piece {
  readonly text: string;
  readonly entity?: Omit<MessageEntity, "offset" | "length">;
}

const compose = (pieces: ReadonlyArray<Piece>): FormattedText => {
  let text = "";
  const entities: Array<MessageEntity> = [];
  for (const piece of pieces) {
    if (piece.entity !== undefined && piece.text.length > 0) {
      entities.push({ ...piece.entity, offset: text.length, length: piece.text.length });
    }
    text += piece.text;
  }
  return { text, entities };
};

/** At most `max` code units of `text`, never half of a pair, marked as cut when it was. */
const cut = (text: string, max: number): string => {
  if (text.length <= max) return text;
  let end = max - 1;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
};

/** Room in a card's text for what goes around its longest piece. */
const CARD_MARGIN = 600;

const disabledRow = (label: string): ReadonlyArray<InlineButton> => [{ text: label, disabled: {} }];

/** The option labels of an answer, in the card's order, or its typed text. */
const answerWords = (card: QuestionEntry, answers: QuestionAnswers): string => {
  const words: Array<string> = [];
  for (const question of cardQuestions(card)) {
    const answer = answers[question.id];
    if (answer === undefined) continue;
    for (const option of question.options) {
      if (answer.optionIds.includes(option.id)) words.push(option.label);
    }
    if (answer.text !== null && answer.text.trim() !== "") words.push(answer.text.trim());
  }
  return words.join(", ");
};

/**
 * Whether the card takes its answer from buttons here: one question, chosen
 * one option at a time. Any other card is answered in the apps.
 */
export const answerableHere = (card: QuestionEntry): boolean => {
  const questions = cardQuestions(card);
  return questions.length === 1 && !questions[0].multiple;
};

/**
 * Whether a reply to the card can answer it in words: one question that takes
 * them, as every `ask` does (`Cards`' `fits`).
 */
export const takesTypedAnswer = (card: QuestionEntry): boolean => {
  const questions = cardQuestions(card);
  return questions.length === 1 && (card.origin === "ask" || questions[0].acceptsText);
};

const questionPart = (card: QuestionEntry, i18n: I18n): Part => {
  const { t } = i18n;
  const questions = cardQuestions(card);
  const room = MAX_TEXT_LENGTH - CARD_MARGIN;
  const prompt = questions
    .map((question) =>
      question.header === undefined ? question.prompt : `${question.header}\n${question.prompt}`,
    )
    .join("\n\n");
  const pieces: Array<{ readonly text: string; readonly entity?: { readonly type: string } }> = [
    { text: cut(prompt, room) },
  ];
  const pending = card.status._tag === "pending";
  const rows: Array<ReadonlyArray<InlineButton>> = [];
  if (pending) {
    if (answerableHere(card)) {
      const [question] = questions;
      question.options.forEach((option, index) => {
        rows.push([
          {
            text: cut(option.label, 60),
            callback_data: encodeChoice({ _tag: "option", index }),
            ...(option.style === "recommended"
              ? { style: "primary" as const }
              : option.style === "destructive"
                ? { style: "danger" as const }
                : {}),
          },
        ]);
      });
      if (takesTypedAnswer(card))
        pieces.push({
          text: `\n\n${t("telegram.card.replyToAnswer")}`,
          entity: { type: "italic" },
        });
    } else {
      pieces.push({ text: `\n\n${t("telegram.card.answerInApp")}`, entity: { type: "italic" } });
    }
    if (card.origin === "ask") {
      rows.push([
        { text: t("question.dismiss"), callback_data: encodeChoice({ _tag: "dismiss" }) },
      ]);
    }
  } else {
    switch (card.status._tag) {
      case "answered": {
        const words = answerWords(card, card.status.answers);
        rows.push(
          disabledRow(
            words === ""
              ? t("question.answered")
              : cut(t("telegram.card.answered", { answer: words }), 60),
          ),
        );
        break;
      }
      case "dismissed":
        rows.push(disabledRow(t("question.dismissed")));
        break;
      case "expired":
        rows.push(disabledRow(t("question.expired")));
        break;
      case "refused":
        rows.push(disabledRow(t("question.refused")));
        break;
    }
  }
  return textPart(compose(pieces), { inline_keyboard: rows });
};

const APPROVAL_KIND = {
  command: "approval.kind.command",
  "file-change": "approval.kind.fileChange",
  "file-read": "approval.kind.fileRead",
  tool: "approval.kind.tool",
  other: "approval.kind.other",
} as const;

const SUMMARY_ONLY = {
  command: "approval.summaryOnly.command",
  "file-change": "approval.summaryOnly.fileChange",
  "file-read": "approval.summaryOnly.fileRead",
  tool: "approval.summaryOnly.tool",
  other: "approval.summaryOnly.other",
} as const;

const approvalPart = (card: ApprovalEntry, names: Names, i18n: I18n): Part => {
  const { t } = i18n;
  const room = MAX_TEXT_LENGTH - CARD_MARGIN;
  const pieces: Array<{ readonly text: string; readonly entity?: { readonly type: string } }> = [
    { text: `${names.botName}: ${t(APPROVAL_KIND[card.kind])}`, entity: { type: "bold" } },
    { text: "\n\n" },
    // Exactly what will run or change reads as code; a provider's summary as prose.
    card.exact
      ? { text: cut(card.action, room), entity: { type: "pre" } }
      : { text: cut(card.action, room) },
  ];
  if (card.reason !== null) pieces.push({ text: `\n\n${cut(card.reason, 300)}` });
  if (!card.exact)
    pieces.push({ text: `\n\n${t(SUMMARY_ONLY[card.kind])}`, entity: { type: "italic" } });
  const rows: Array<ReadonlyArray<InlineButton>> = [];
  switch (card.status._tag) {
    case "pending":
      rows.push([
        {
          text: t("approval.allowOnce"),
          style: "success",
          callback_data: encodeChoice({ _tag: "approval", decision: "allow-once" }),
        },
        {
          text: t("approval.deny"),
          style: "danger",
          callback_data: encodeChoice({ _tag: "approval", decision: "deny" }),
        },
      ]);
      // Only what was seen exactly can be allowed again unseen.
      if (card.exact && card.sessionGrant !== null) {
        rows.push([
          {
            text: t("approval.allowSession"),
            callback_data: encodeChoice({ _tag: "approval", decision: "allow-session" }),
          },
        ]);
      }
      break;
    case "decided":
      rows.push(
        disabledRow(
          t(
            card.status.decision === "allow-once"
              ? "approval.allowedOnce"
              : card.status.decision === "allow-session"
                ? "approval.allowedSession"
                : "approval.denied",
          ),
        ),
      );
      break;
    case "expired":
      rows.push(disabledRow(cut(t("approval.expired"), 60)));
      break;
    case "refused":
      rows.push(disabledRow(cut(t("approval.refused"), 60)));
      break;
  }
  return textPart(compose(pieces), { inline_keyboard: rows });
};

const EXTENSION_ASK = {
  add: {
    title: "extensionAsk.add.title",
    asks: "extensionAsk.add.asks",
    done: "extensionAsk.add.done",
    declined: "extensionAsk.add.declined",
    withdrawn: "extensionAsk.add.withdrawn",
  },
  remove: {
    title: "extensionAsk.remove.title",
    asks: "extensionAsk.remove.asks",
    done: "extensionAsk.remove.done",
    declined: "extensionAsk.remove.declined",
    withdrawn: "extensionAsk.remove.withdrawn",
  },
} as const;

/**
 * A bot's ask to add or remove an extension, which only the apps answer:
 * the card there shows what the person agrees to, and here it says so.
 */
const extensionPart = (card: BrowserExtensionAskEntry, names: Names, i18n: I18n): Part => {
  const { t } = i18n;
  const { texts } = card.extension;
  const name = (
    texts.find((each) => each.language === i18n.locale) ??
    texts.find((each) => each.language.split("-")[0] === i18n.locale.split("-")[0]) ??
    texts[0]
  ).name;
  const words = EXTENSION_ASK[card.ask];
  const pieces: Array<{ readonly text: string; readonly entity?: { readonly type: string } }> = [
    { text: cut(t(words.title, { name }), 300), entity: { type: "bold" } },
    { text: `\n\n${t(words.asks, { bot: names.botName })}` },
  ];
  if (card.status === "pending") {
    pieces.push({ text: `\n\n${t("telegram.card.answerInApp")}`, entity: { type: "italic" } });
    return textPart(compose(pieces), { inline_keyboard: [] });
  }
  return textPart(compose(pieces), {
    inline_keyboard: [disabledRow(cut(t(words[card.status], { name }), 60))],
  });
};

/** How Telegram takes a file: a picture it shows when it is one it can, else a file. */
const filePart = (attachment: Attachment): Part | null => {
  if (PHOTO_TYPES.has(attachment.mediaType) && attachment.size <= MAX_PHOTO_BYTES) {
    return { _tag: "file", attachment, as: "photo" };
  }
  return attachment.size <= MAX_UPLOAD_BYTES ? { _tag: "file", attachment, as: "document" } : null;
};

/**
 * What a bot's Telegram conversation shows of `entry`, which was written
 * there: a bot's message (its text in pieces Telegram takes, then each file),
 * a card with its buttons, or a notice in Telegram's words. Nothing for the
 * person's own messages, which they wrote in Telegram, and for what only the
 * apps show, as a turn's work.
 */
export const partsOf = (
  entry: Entry,
  names: Names,
  pages: MiniAppPages,
  i18n: I18n,
): ReadonlyArray<Part> => {
  const { t } = i18n;
  switch (entry._tag) {
    case "message": {
      if (entry.author._tag === "operator") return [];
      const parts: Array<Part> = splitText(entry.text).map((piece) => textPart(toTelegram(piece)));
      if (entry.visual !== undefined) {
        parts.push(
          pages === null || entry.author._tag !== "bot"
            ? textPart(plain(t("telegram.visual")))
            : textPart(
                compose([{ text: cut(entry.visual.title, 200), entity: { type: "bold" } }]),
                {
                  inline_keyboard: [
                    [
                      {
                        text: t("telegram.visual.see"),
                        web_app: {
                          url: pages({
                            _tag: "entry",
                            botId: entry.author.botId,
                            entryId: entry.id,
                          }),
                        },
                      },
                    ],
                  ],
                },
              ),
        );
      }
      for (const attachment of entry.attachments) {
        parts.push(
          filePart(attachment) ??
            textPart(plain(t("telegram.sendTooBig", { name: attachment.name }))),
        );
      }
      // Always the last part: a widget's query is checked against the
      // entry's last message (`TelegramWidgets`), whatever comes before it.
      if (entry.widget !== undefined) parts.push({ _tag: "widget", widget: entry.widget });
      return parts;
    }
    case "question":
      return [questionPart(entry, i18n)];
    case "approval":
      return [approvalPart(entry, names, i18n)];
    case "bot-app":
      return [appPart(entry, pages, i18n)];
    case "browser-extension":
      return [extensionPart(entry, names, i18n)];
    case "connector-app":
      return [connectorAppPart(entry, pages, i18n)];
    case "notice": {
      // A card the bot waits on in the app is answered from its panel, where Telegram can open it.
      if (entry.notice._tag === "waiting-in-conversation" && pages !== null) {
        const url = pages({ _tag: "panel", botId: entry.notice.botId });
        return [
          textPart(
            compose([
              {
                text: t("telegram.notice.waitingHere", { name: names.botName }),
                entity: { type: "italic" },
              },
            ]),
            { inline_keyboard: [[{ text: t("telegram.notice.answer"), web_app: { url } }]] },
          ),
        ];
      }
      const text = noticeWords(entry.notice, names, i18n);
      return text === null ? [] : [textPart(compose([{ text, entity: { type: "italic" } }]))];
    }
    default:
      return [];
  }
};

/**
 * An app the bot made: its name and note, and Open, which opens it in
 * Telegram as a Mini App. Without an address Telegram can open, a line says
 * to open it in the apps.
 */
const appPart = (entry: BotAppEntry, pages: MiniAppPages, i18n: I18n): Part => {
  const { t } = i18n;
  const { app } = entry;
  const pieces: Array<Piece> = [{ text: cut(app.name, 200), entity: { type: "bold" } }];
  if (app.note !== null) pieces.push({ text: `\n${cut(app.note, 1000)}` });
  if (pages === null) {
    pieces.push({ text: `\n\n${t("telegram.app.inApp")}`, entity: { type: "italic" } });
    return textPart(compose(pieces));
  }
  const url = pages({ _tag: "app", botId: entry.author.botId, appId: app.appId });
  return textPart(compose(pieces), {
    inline_keyboard: [[{ text: t("telegram.app.open"), web_app: { url } }]],
  });
};

/**
 * A connector's app the bot's reply opened: its tool and connector, and
 * Open, which opens it in Telegram as a Mini App. Without an address
 * Telegram can open, a line says to open it in the apps.
 */
const connectorAppPart = (entry: ConnectorAppEntry, pages: MiniAppPages, i18n: I18n): Part => {
  const { t } = i18n;
  const { app } = entry;
  const pieces: Array<Piece> = [
    { text: cut(app.tool, 200), entity: { type: "bold" } },
    { text: `\n${cut(app.connector, 200)}` },
  ];
  if (pages === null) {
    pieces.push({ text: `\n\n${t("telegram.app.inApp")}`, entity: { type: "italic" } });
    return textPart(compose(pieces));
  }
  const url = pages({ _tag: "entry", botId: entry.author.botId, entryId: entry.id });
  return textPart(compose(pieces), {
    inline_keyboard: [[{ text: t("telegram.app.open"), web_app: { url } }]],
  });
};

/**
 * A notice in Telegram's words, for those a turn there can leave: the rest
 * belong to rooms and routines, which Telegram never shows.
 */
const noticeWords = (
  notice: Extract<Entry, { readonly _tag: "notice" }>["notice"],
  names: Names,
  i18n: I18n,
): string | null => {
  const { t } = i18n;
  switch (notice._tag) {
    case "turn-failed":
      return t("telegram.notice.failed");
    case "undelivered":
      return t("notice.undelivered");
    case "waiting-in-conversation":
      return t("telegram.notice.waiting", { name: names.botName });
    case "session-lost":
      return t("notice.sessionLost");
    case "session-not-ready":
      return t("notice.sessionNotReady");
    case "settings-held":
      return t("notice.settingsHeld");
    case "observation-failed":
      return t("notice.observationFailed");
    case "too-long":
      return t("notice.tooLong");
    case "telegram-gap":
      return t("telegram.away");
    case "extension-site":
      return t(notice.on ? "notice.extensionSiteOn" : "notice.extensionSiteOff", {
        bot: names.botName,
        extension: notice.extension,
        site: notice.site,
      });
    case "extension-not-added":
      return t(
        notice.reason === "asks-more"
          ? "notice.extensionNotAddedAsksMore"
          : "notice.extensionNotAddedUnreachable",
        { extension: notice.extension },
      );
    default:
      return null;
  }
};

/** A choice as `callback_data`: a few ASCII characters, well within its 64 bytes. */
export const encodeChoice = (choice: Choice): string => {
  switch (choice._tag) {
    case "option":
      return `o:${choice.index}`;
    case "dismiss":
      return "d";
    case "approval":
      return choice.decision === "allow-once"
        ? "a:1"
        : choice.decision === "allow-session"
          ? "a:s"
          : "a:n";
  }
};

/** The choice a button's `callback_data` carries, or null for one J3 Bots never made. */
export const decodeChoice = (data: string): Choice | null => {
  if (data === "d") return { _tag: "dismiss" };
  if (data === "a:1") return { _tag: "approval", decision: "allow-once" };
  if (data === "a:s") return { _tag: "approval", decision: "allow-session" };
  if (data === "a:n") return { _tag: "approval", decision: "deny" };
  const option = /^o:(\d{1,2})$/.exec(data);
  return option?.[1] === undefined ? null : { _tag: "option", index: Number(option[1]) };
};
