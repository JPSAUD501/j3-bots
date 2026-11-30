// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotFullInfo, File, Message, type MessageEntity } from "./schema.ts";

// The Bot API methods J3 Bots calls, each with the parameters it sends and the
// answer it reads, as the reference gives them at Bot API 10.5 (22 November
// 2026, https://core.telegram.org/bots/api, **Read**). A parameter J3 Bots
// never sends is left out.

/** A button under a message (`InlineKeyboardButton`): exactly one of the actions. */
export type InlineButton = {
  readonly text: string;
  /** 9.4: `primary` blue, `success` green, `danger` red. */
  readonly style?: "primary" | "success" | "danger";
} & (
  | { readonly callback_data: string }
  | { readonly url: string }
  | { readonly web_app: { readonly url: string } }
  | { readonly copy_text: { readonly text: string } }
  /** 10.3: a button that does nothing (`DisabledButton` holds nothing), which shows how a card was answered. */
  | { readonly disabled: Record<string, never> }
);

export interface InlineKeyboard {
  readonly inline_keyboard: ReadonlyArray<ReadonlyArray<InlineButton>>;
}

/** `ForceReply`: the person's field opens as a reply to the message. */
export interface ForceReply {
  readonly force_reply: true;
  readonly input_field_placeholder?: string;
}

export interface ReplyParameters {
  readonly message_id: number;
  readonly quote?: string;
  readonly allow_sending_without_reply?: boolean;
}

export interface Entities {
  readonly entities?: ReadonlyArray<MessageEntity>;
}

interface ChatMessage {
  readonly chat_id: number;
  readonly message_id: number;
}

export interface BotCommand {
  readonly command: string;
  readonly description: string;
}

const True = Schema.Literal(true);
/** What an edit answers: the message, or `true` for one sent in inline mode. */
const Edited = Schema.Union([Message, True]);

/** Every method J3 Bots calls: what it sends, and the schema of what it reads back. */
export interface Methods {
  getMe: { params: Record<string, never>; result: BotFullInfo };
  getUpdates: {
    params: {
      readonly offset?: number;
      readonly limit?: number;
      readonly timeout?: number;
      readonly allowed_updates?: ReadonlyArray<string>;
    };
    /** Read one by one by the caller: an update it cannot decode must not hide the others. */
    result: ReadonlyArray<unknown>;
  };
  deleteWebhook: { params: { readonly drop_pending_updates?: boolean }; result: true };
  getWebhookInfo: { params: Record<string, never>; result: { readonly url: string } };
  sendMessage: {
    params: Entities & {
      readonly chat_id: number;
      readonly text: string;
      readonly reply_parameters?: ReplyParameters;
      readonly reply_markup?: InlineKeyboard | ForceReply;
      readonly disable_notification?: boolean;
      readonly link_preview_options?: { readonly is_disabled: boolean };
    };
    result: Message;
  };
  editMessageText: {
    params: ChatMessage &
      Entities & {
        readonly text: string;
        readonly reply_markup?: InlineKeyboard;
        readonly link_preview_options?: { readonly is_disabled: boolean };
      };
    result: typeof Edited.Type;
  };
  editMessageReplyMarkup: {
    params: ChatMessage & { readonly reply_markup?: InlineKeyboard };
    result: typeof Edited.Type;
  };
  deleteMessage: { params: ChatMessage; result: true };
  sendMessageDraft: {
    params: Entities & {
      readonly chat_id: number;
      readonly draft_id: number;
      /** Empty shows the app's own "Thinking…" (10.0). */
      readonly text?: string;
      /** 10.3: a Stop button, which sends `stopped_message_generation`. */
      readonly can_stop?: boolean;
      readonly keep_on_stop?: boolean;
    };
    result: true;
  };
  sendChatAction: {
    params: {
      readonly chat_id: number;
      readonly action: "typing" | "upload_photo" | "upload_document" | "upload_voice";
    };
    result: true;
  };
  answerCallbackQuery: {
    params: {
      readonly callback_query_id: string;
      readonly text?: string;
      readonly show_alert?: boolean;
    };
    result: true;
  };
  /** 10.4: a message that is an HTML widget, whose code never changes once sent. */
  sendWidget: {
    params: {
      readonly chat_id: number;
      readonly html: string;
      readonly chat_data?: string;
      readonly allow_queries?: boolean;
      readonly disable_notification?: boolean;
    };
    result: Message;
  };
  /** The answer to a widget's query, which only that widget receives, as its result. */
  answerWidgetQuery: {
    params: { readonly widget_query_id: string; readonly data?: string };
    result: true;
  };
  /** A widget's state for this message, which it redraws from; its code stays. */
  editMessageWidgetData: {
    params: ChatMessage & { readonly chat_data?: string };
    result: true;
  };
  setMessageReaction: {
    params: ChatMessage & {
      readonly reaction: ReadonlyArray<{ readonly type: "emoji"; readonly emoji: string }>;
    };
    result: true;
  };
  getFile: { params: { readonly file_id: string }; result: File };
  getManagedBotToken: { params: { readonly user_id: number }; result: string };
  replaceManagedBotToken: { params: { readonly user_id: number }; result: string };
  setManagedBotAccessSettings: {
    params: {
      readonly user_id: number;
      readonly is_access_restricted: boolean;
      readonly added_user_ids?: ReadonlyArray<number>;
    };
    result: true;
  };
  setMyName: { params: { readonly name: string }; result: true };
  setMyShortDescription: { params: { readonly short_description: string }; result: true };
  setMyDescription: { params: { readonly description: string }; result: true };
  setMyCommands: { params: { readonly commands: ReadonlyArray<BotCommand> }; result: true };
  setMySettings: {
    params: {
      readonly can_join_groups?: boolean;
      readonly can_read_all_group_messages?: boolean;
      readonly supports_inline_queries?: boolean;
      /** 10.5: lets the bot create bots it manages, what BotFather calls Bot Management Mode. */
      readonly can_manage_bots?: boolean;
    };
    result: true;
  };
  setChatMenuButton: {
    params: {
      readonly chat_id?: number;
      readonly menu_button:
        | { readonly type: "commands" }
        | { readonly type: "default" }
        | {
            readonly type: "web_app";
            readonly text: string;
            readonly web_app: { readonly url: string };
          };
    };
    result: true;
  };
}

export type MethodName = keyof Methods;
export type ParamsOf<M extends MethodName> = Methods[M]["params"];
export type ResultOf<M extends MethodName> = Methods[M]["result"];

/** The schema each method's answer is read with. */
export const RESULTS: { readonly [M in MethodName]: Schema.Codec<ResultOf<M>, unknown> } = {
  getMe: BotFullInfo,
  getUpdates: Schema.Array(Schema.Unknown),
  deleteWebhook: True,
  getWebhookInfo: Schema.Struct({ url: Schema.String }),
  sendMessage: Message,
  editMessageText: Edited,
  editMessageReplyMarkup: Edited,
  deleteMessage: True,
  sendMessageDraft: True,
  sendChatAction: True,
  answerCallbackQuery: True,
  sendWidget: Message,
  answerWidgetQuery: True,
  editMessageWidgetData: True,
  setMessageReaction: True,
  getFile: File,
  getManagedBotToken: Schema.String,
  replaceManagedBotToken: Schema.String,
  setManagedBotAccessSettings: True,
  setMyName: True,
  setMyShortDescription: True,
  setMyDescription: True,
  setMyCommands: True,
  setMySettings: True,
  setChatMenuButton: True,
};

/** The methods that send a file, each with the parameter the file goes in. */
export interface Uploads {
  sendPhoto: {
    field: "photo";
    params: Entities & {
      readonly chat_id: number;
      readonly caption?: string;
      readonly caption_entities?: ReadonlyArray<MessageEntity>;
      readonly reply_parameters?: ReplyParameters;
      readonly disable_notification?: boolean;
    };
  };
  sendDocument: {
    field: "document";
    params: {
      readonly chat_id: number;
      readonly caption?: string;
      readonly caption_entities?: ReadonlyArray<MessageEntity>;
      readonly reply_parameters?: ReplyParameters;
      readonly disable_notification?: boolean;
    };
  };
  sendVoice: {
    field: "voice";
    params: {
      readonly chat_id: number;
      readonly caption?: string;
      readonly reply_parameters?: ReplyParameters;
      readonly disable_notification?: boolean;
    };
  };
}

export type UploadName = keyof Uploads;
