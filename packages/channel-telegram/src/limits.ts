// SPDX-License-Identifier: AGPL-3.0-or-later

// What the Bot API allows, at Bot API 10.5 (22 November 2026), each **Read**
// in the reference (https://core.telegram.org/bots/api) or the bots FAQ
// (https://core.telegram.org/bots/faq).

/** The most characters of a message's text after its entities are applied (`sendMessage`). */
export const MAX_TEXT_LENGTH = 4096;

/** The most characters of a file's caption (`sendPhoto`, `sendDocument`). */
export const MAX_CAPTION_LENGTH = 1024;

/** The most bytes of a button's `callback_data`. */
export const MAX_CALLBACK_DATA_BYTES = 64;

/** The most bytes a bot downloads of a file (`getFile`). */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

/** The most bytes of a photo a bot sends (`sendPhoto`). */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** The most bytes of any other file a bot sends (`sendDocument`, `sendVoice`). */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** The most characters of a bot's name (`setMyName`). */
export const MAX_BOT_NAME_LENGTH = 64;

/** The most characters of a bot's short description (`setMyShortDescription`). */
export const MAX_SHORT_DESCRIPTION_LENGTH = 120;

/**
 * The side, in px, of the largest size Telegram keeps of a chat's photo
 * (`ChatPhoto.big_file_id`, 640 × 640): a bot's profile photo larger than it
 * is only scaled down. `setMyProfilePhoto` takes a static photo as a JPEG
 * uploaded with the call, at most `MAX_PHOTO_BYTES`.
 */
export const PROFILE_PHOTO_SIZE = 640;

/** The most characters of a deep link's `start` parameter: `A-Za-z0-9_-`. */
export const MAX_START_PARAMETER_LENGTH = 64;

/**
 * The most bytes of a widget's HTML (`sendWidget`, 10.4), and the most it
 * may take compressed by zlib at level 9, as the server counts it (Widgets,
 * "Counting the size"). Node's zlib can count a few dozen bytes apart from
 * the server's, so J3 Bots keeps its templates well under the second.
 */
export const MAX_WIDGET_HTML_BYTES = 32_768;
export const MAX_WIDGET_COMPRESSED_BYTES = 4_096;

/** The most bytes of a widget's `chat_data` or `public_data`, and of an answer to its query. */
export const MAX_WIDGET_DATA_BYTES = 1_024;

/** The most bytes of what a widget asks the bot (`TelegramWidget.request`, `WidgetQuery.data`). */
export const MAX_WIDGET_QUERY_BYTES = 64;

/** How long a widget's query waits for `answerWidgetQuery`, and how long its id holds. */
export const WIDGET_ANSWER_SECONDS = 15;

/** How often, at most, a widget on screen asks again without a tap (Widgets, "Requests to the bot"). */
export const WIDGET_BACKGROUND_SECONDS = 5;

/** How long Telegram keeps updates nobody fetched (Getting updates). */
export const UPDATE_RETENTION_HOURS = 24;

/** How long a draft shows before it fades, unless the bot sends another (`sendMessageDraft`). */
export const DRAFT_LIFETIME_SECONDS = 30;

/** How long a chat action shows (`sendChatAction`). */
export const CHAT_ACTION_SECONDS = 5;

/**
 * The emoji a bot may react with (`ReactionTypeEmoji`), as the reference
 * lists them, without emoji presentation selectors.
 */
export const REACTION_EMOJI: ReadonlySet<string> = new Set([
  "❤",
  "👍",
  "👎",
  "🔥",
  "🥰",
  "👏",
  "😁",
  "🤔",
  "🤯",
  "😱",
  "🤬",
  "😢",
  "🎉",
  "🤩",
  "🤮",
  "💩",
  "🙏",
  "👌",
  "🕊",
  "🤡",
  "🥱",
  "🥴",
  "😍",
  "🐳",
  "❤‍🔥",
  "🌚",
  "🌭",
  "💯",
  "🤣",
  "⚡",
  "🍌",
  "🏆",
  "💔",
  "🤨",
  "😐",
  "🍓",
  "🍾",
  "💋",
  "🖕",
  "😈",
  "😴",
  "😭",
  "🤓",
  "👻",
  "👨‍💻",
  "👀",
  "🎃",
  "🙈",
  "😇",
  "😨",
  "🤝",
  "✍",
  "🤗",
  "🫡",
  "🎅",
  "🎄",
  "☃",
  "💅",
  "🤪",
  "🗿",
  "🆒",
  "💘",
  "🙉",
  "🦄",
  "😘",
  "💊",
  "🙊",
  "😎",
  "👾",
  "🤷‍♂",
  "🤷",
  "🤷‍♀",
  "😡",
]);

/** `emoji` as Telegram names a reaction, or null when a bot cannot react with it there. */
export const reactionEmoji = (emoji: string): string | null => {
  const bare = emoji.replaceAll("️", "");
  return REACTION_EMOJI.has(bare) ? bare : null;
};
