// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// What J3 Bots reads of the Bot API's objects, as the reference describes
// them at Bot API 10.5 (22 November 2026, https://core.telegram.org/bots/api,
// **Read**). Only the fields J3 Bots uses are here: decoding keeps those and
// passes over the rest, so a field Telegram adds, or one J3 Bots never reads,
// changes nothing. Identifiers have at most 52 significant bits, which a
// JavaScript number holds exactly.

const Id = Schema.Int;

/** `User`: a person or a bot. */
export const User = Schema.Struct({
  id: Id,
  is_bot: Schema.Boolean,
  first_name: Schema.String,
  last_name: Schema.optionalKey(Schema.String),
  username: Schema.optionalKey(Schema.String),
  language_code: Schema.optionalKey(Schema.String),
});
export type User = typeof User.Type;

/** `BotFullInfo`, which `getMe` answers since 10.5: the bot and what it may do. */
export const BotFullInfo = Schema.Struct({
  id: Id,
  is_bot: Schema.Boolean,
  first_name: Schema.String,
  username: Schema.optionalKey(Schema.String),
  /** True when bots can be created to be controlled by this one (managed bots, 9.6). */
  can_manage_bots: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  can_join_groups: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
});
export type BotFullInfo = typeof BotFullInfo.Type;

/**
 * `Chat`, of which J3 Bots talks only in `private` ones. A group's or a
 * channel's has a title, a private one its person's name.
 */
export const Chat = Schema.Struct({
  id: Id,
  type: Schema.String,
  title: Schema.optionalKey(Schema.String),
  first_name: Schema.optionalKey(Schema.String),
  last_name: Schema.optionalKey(Schema.String),
});
export type Chat = typeof Chat.Type;

/** `MessageEntity`: a span of formatting or a recognized link in a text, in UTF-16 code units. */
export const MessageEntity = Schema.Struct({
  type: Schema.String,
  offset: Schema.Int,
  length: Schema.Int,
  url: Schema.optionalKey(Schema.String),
  language: Schema.optionalKey(Schema.String),
});
export type MessageEntity = typeof MessageEntity.Type;

const fileFields = {
  file_id: Schema.String,
  file_unique_id: Schema.String,
  file_size: Schema.optionalKey(Schema.Number),
};

export const PhotoSize = Schema.Struct({
  ...fileFields,
  width: Schema.Int,
  height: Schema.Int,
});
export type PhotoSize = typeof PhotoSize.Type;

/** `Document`, `Audio`, `Video` and `Voice` alike: a file, with what its sender said of it. */
export const FileOf = Schema.Struct({
  ...fileFields,
  file_name: Schema.optionalKey(Schema.String),
  mime_type: Schema.optionalKey(Schema.String),
  duration: Schema.optionalKey(Schema.Number),
});
export type FileOf = typeof FileOf.Type;

/** `TextQuote`: the part of a replied message its reply quotes. */
export const TextQuote = Schema.Struct({
  text: Schema.String,
  position: Schema.Int,
  is_manual: Schema.optionalKey(Schema.Boolean),
});
export type TextQuote = typeof TextQuote.Type;

/** A message as a reply carries the one it replies to: which, and its words, where it has some. */
const RepliedMessage = Schema.Struct({
  message_id: Id,
  text: Schema.optionalKey(Schema.String),
  entities: Schema.optionalKey(Schema.Array(MessageEntity)),
  caption: Schema.optionalKey(Schema.String),
  caption_entities: Schema.optionalKey(Schema.Array(MessageEntity)),
});

/**
 * `MessageOrigin`: who first wrote a forwarded message, or one replied to
 * from another chat. `type` is `user` (`sender_user`), `hidden_user`
 * (`sender_user_name`), `chat` (`sender_chat`) or `channel` (`chat`); its
 * fields are all optional here, so a type Telegram adds later decodes, and
 * reads as a hidden author.
 */
export const MessageOrigin = Schema.Struct({
  type: Schema.String,
  sender_user: Schema.optionalKey(User),
  sender_user_name: Schema.optionalKey(Schema.String),
  sender_chat: Schema.optionalKey(Chat),
  chat: Schema.optionalKey(Chat),
});
export type MessageOrigin = typeof MessageOrigin.Type;

/** `ExternalReplyInfo`: a message of another chat a message replies to, as far as J3 Bots reads one. */
export const ExternalReplyInfo = Schema.Struct({ origin: MessageOrigin });
export type ExternalReplyInfo = typeof ExternalReplyInfo.Type;

/** `Message`, as far as J3 Bots reads one. */
export const Message = Schema.Struct({
  message_id: Id,
  from: Schema.optionalKey(User),
  chat: Chat,
  date: Schema.Int,
  text: Schema.optionalKey(Schema.String),
  entities: Schema.optionalKey(Schema.Array(MessageEntity)),
  caption: Schema.optionalKey(Schema.String),
  caption_entities: Schema.optionalKey(Schema.Array(MessageEntity)),
  photo: Schema.optionalKey(Schema.Array(PhotoSize)),
  document: Schema.optionalKey(FileOf),
  audio: Schema.optionalKey(FileOf),
  video: Schema.optionalKey(FileOf),
  voice: Schema.optionalKey(FileOf),
  forward_origin: Schema.optionalKey(MessageOrigin),
  reply_to_message: Schema.optionalKey(RepliedMessage),
  external_reply: Schema.optionalKey(ExternalReplyInfo),
  quote: Schema.optionalKey(TextQuote),
  managed_bot_created: Schema.optionalKey(Schema.Struct({ bot: User })),
});
export type Message = typeof Message.Type;

/**
 * `CallbackQuery`: a tap on an inline button. The message is the one the
 * button is under; an inaccessible one carries its chat and id all the same.
 */
export const CallbackQuery = Schema.Struct({
  id: Schema.String,
  from: User,
  message: Schema.optionalKey(Schema.Struct({ message_id: Id, chat: Chat })),
  data: Schema.optionalKey(Schema.String),
});
export type CallbackQuery = typeof CallbackQuery.Type;

/**
 * `WidgetQuery` (10.4): what a widget in a message the bot sent asks it, on a
 * tap or, in the private chat, while it is on screen. `from` is the person
 * who tapped, authenticated by Telegram. The chat and the message are there
 * for a widget in a chat's message; `type` is `data` for what J3 Bots sends.
 */
export const WidgetQuery = Schema.Struct({
  id: Schema.String,
  from: User,
  chat: Schema.optionalKey(Chat),
  message_id: Schema.optionalKey(Id),
  type: Schema.Struct({ type: Schema.String }),
  data: Schema.String,
});
export type WidgetQuery = typeof WidgetQuery.Type;

/** `ManagedBotUpdated`: a bot this one manages was created, or its token or owner changed (9.6). */
export const ManagedBotUpdated = Schema.Struct({ user: User, bot: User });
export type ManagedBotUpdated = typeof ManagedBotUpdated.Type;

/** `MessageGenerationStopped`: the person tapped Stop on a draft (10.3). */
export const MessageGenerationStopped = Schema.Struct({ chat: Chat, draft_id: Schema.Int });
export type MessageGenerationStopped = typeof MessageGenerationStopped.Type;

/** `ReactionType`, of which J3 Bots reads emoji ones. */
export const ReactionType = Schema.Struct({
  type: Schema.String,
  emoji: Schema.optionalKey(Schema.String),
});

/** `MessageReactionUpdated`: a person changed their reaction on a message. */
export const MessageReactionUpdated = Schema.Struct({
  chat: Chat,
  message_id: Id,
  user: Schema.optionalKey(User),
  date: Schema.Int,
  new_reaction: Schema.Array(ReactionType),
});
export type MessageReactionUpdated = typeof MessageReactionUpdated.Type;

/** `Update`, of which at most one of the kinds is present. */
/**
 * `ChatMemberUpdated`, as J3 Bots reads one: in a private chat, it comes only
 * when the person blocks the bot (`kicked`) or unblocks it.
 */
export const ChatMemberUpdated = Schema.Struct({
  chat: Chat,
  from: User,
  new_chat_member: Schema.Struct({ status: Schema.String }),
});
export type ChatMemberUpdated = typeof ChatMemberUpdated.Type;

export const Update = Schema.Struct({
  update_id: Schema.Int,
  message: Schema.optionalKey(Message),
  callback_query: Schema.optionalKey(CallbackQuery),
  managed_bot: Schema.optionalKey(ManagedBotUpdated),
  stopped_message_generation: Schema.optionalKey(MessageGenerationStopped),
  message_reaction: Schema.optionalKey(MessageReactionUpdated),
  my_chat_member: Schema.optionalKey(ChatMemberUpdated),
  widget_query: Schema.optionalKey(WidgetQuery),
});
export type Update = typeof Update.Type;

/** `File`: a file ready to download, for at least an hour, at its `file_path`. */
export const File = Schema.Struct({
  ...fileFields,
  file_path: Schema.optionalKey(Schema.String),
});
export type File = typeof File.Type;

/**
 * An update as it came, with only its id read: one J3 Bots cannot decode
 * still moves the offset past it.
 */
export const UpdateId = Schema.Struct({ update_id: Schema.Int });

/**
 * The kinds of update J3 Bots asks for (`allowed_updates`). A reaction comes
 * only when asked for by name. An edit of a message the person sent is not
 * asked for: what they said stands as it reached the bot.
 */
export const ALLOWED_UPDATES = [
  "message",
  "callback_query",
  "managed_bot",
  "stopped_message_generation",
  "message_reaction",
  "my_chat_member",
  "widget_query",
] as const;
