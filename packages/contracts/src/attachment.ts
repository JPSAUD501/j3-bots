// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { AttachmentId, EntryId, NonNegativeInt, PositiveInt } from "./base.ts";

/**
 * J3 Bots' limit on a file's name, in characters, after trimming. The engine
 * takes up to 255; J3 Bots keeps names to the length of its other labels.
 */
export const MAX_ATTACHMENT_NAME_LENGTH = 200;

/**
 * A media type as `POST /attachments` stores it: lowercase `type/subtype`,
 * without parameters, at most 100 characters, as the engine takes it.
 */
export const AttachmentMediaType = Schema.String.check(
  Schema.isMaxLength(100),
  Schema.isPattern(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/),
);
export type AttachmentMediaType = typeof AttachmentMediaType.Type;

/** The most of a voice message's transcript the server keeps: a message's length. */
export const MAX_TRANSCRIPT_LENGTH = 100_000;

/**
 * A voice message's words, as the server wrote them down for its bot with
 * the dictation service Settings → Voice chose (new in 0.19.0): `text`, or
 * `none` when that service is not set up on the server (`not-set-up`) or
 * gave no words (`failed`). Only a voice message from Telegram has one.
 */
export const AttachmentTranscript = Schema.Union([
  Schema.TaggedStruct("text", {
    text: Schema.String.check(Schema.isMaxLength(MAX_TRANSCRIPT_LENGTH)),
  }),
  Schema.TaggedStruct("none", { reason: Schema.Literals(["not-set-up", "failed"]) }),
]);
export type AttachmentTranscript = typeof AttachmentTranscript.Type;

/**
 * A file the operator sent or a bot produced. Its bytes are served to paired
 * devices at `GET /attachments/<id>` (see `http.ts`).
 */
export const Attachment = Schema.Struct({
  id: AttachmentId,
  /** Trimmed. */
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ATTACHMENT_NAME_LENGTH)),
  mediaType: AttachmentMediaType,
  /** Bytes. */
  size: NonNegativeInt,
  /** A voice message's words (`AttachmentTranscript`); left out for any other file. */
  transcript: Schema.optionalKey(AttachmentTranscript),
});
export type Attachment = typeof Attachment.Type;

/** At most this many files in one message. */
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

/** The files of one message, by id: at most `MAX_ATTACHMENTS_PER_MESSAGE`. */
export const MessageAttachments = Schema.Array(AttachmentId).check(
  Schema.isMaxLength(MAX_ATTACHMENTS_PER_MESSAGE),
);

/**
 * Where each of a message's files stands in its text, as the operator placed
 * it: one offset per file, in the order of the files, in UTF-16 code units (0
 * before the first character, the text's length after the last). Offsets
 * never decrease, so the files are listed in reading order, which is the
 * order a bot's harness receives them in; two files at the same offset stand
 * side by side in their order. An offset is never inside a surrogate pair.
 * See {@link attachmentOffsetsFit}.
 */
export const AttachmentOffsets = Schema.Array(NonNegativeInt).check(
  Schema.isMaxLength(MAX_ATTACHMENTS_PER_MESSAGE),
);
export type AttachmentOffsets = typeof AttachmentOffsets.Type;

const isLowSurrogate = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;
const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;

/**
 * Whether `offsets` place `count` files in `text` as {@link AttachmentOffsets}
 * describes: one per file, never decreasing, within the text, and none
 * between the two halves of a character.
 */
export const attachmentOffsetsFit = (
  text: string,
  count: number,
  offsets: ReadonlyArray<number>,
): boolean =>
  offsets.length === count &&
  offsets.every(
    (offset, index) =>
      Number.isInteger(offset) &&
      offset >= (offsets[index - 1] ?? 0) &&
      offset <= text.length &&
      !(
        offset > 0 &&
        offset < text.length &&
        isHighSurrogate(text.charCodeAt(offset - 1)) &&
        isLowSurrogate(text.charCodeAt(offset))
      ),
  );

/**
 * The largest file `POST /attachments` accepts, in bytes. It refuses an empty
 * file. A message can carry less than this per file: see `message.send`.
 */
export const MAX_ATTACHMENT_SIZE = 25 * 1024 * 1024;

/**
 * The media types a message passes to the bot's model inline, as images. The
 * engine limits them on top of `MAX_ATTACHMENT_SIZE`: see `message.send`.
 */
export const INLINE_IMAGE_MEDIA_TYPES: ReadonlyArray<string> = [
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
];

/**
 * The largest inline image one message may carry, in bytes: the largest a
 * model looks at in one piece. Also the largest image a step of a bot's work
 * looked at that the server shows (`HTTP_PATHS.workImages`).
 */
export const MAX_INLINE_IMAGE_SIZE = 10 * 1024 * 1024;

/** The most bytes of inline images one message may carry together. */
export const MAX_INLINE_IMAGES_SIZE = 80 * 1024 * 1024;

/**
 * The media type of a screen recording: the zip the desktop app makes
 * (decision 0098). A recording upload always stores this one.
 */
export const RECORDING_MEDIA_TYPE = "application/zip";

/**
 * The largest screen recording `HTTP_PATHS.recordingUploads` takes, in
 * bytes: 8 GiB, hours of HD video at the low frame rate the desktop app
 * records. The server's free disk bounds it further (see there).
 */
export const MAX_RECORDING_SIZE = 8 * 1024 * 1024 * 1024;

/** The most bytes one piece of a recording upload may carry. */
export const RECORDING_CHUNK_SIZE = 8 * 1024 * 1024;

/** A recording upload, as the server names it: `rec_` and 20 lowercase letters or digits. */
export const RecordingUploadId = Schema.String.check(Schema.isPattern(/^rec_[0-9a-z]{20}$/)).pipe(
  Schema.brand("RecordingUploadId"),
);
export type RecordingUploadId = typeof RecordingUploadId.Type;

/** What a client sends to begin a recording upload. The server checks the name as an upload's. */
export const RecordingUploadStart = Schema.Struct({
  name: Schema.String,
  /** Bytes. */
  size: PositiveInt,
});
export type RecordingUploadStart = typeof RecordingUploadStart.Type;

/** Where a recording upload stands. */
export const RecordingUpload = Schema.Struct({
  id: RecordingUploadId,
  /** Bytes, as the upload began with. */
  size: PositiveInt,
  /** The bytes the server holds, from the start: where the next piece begins. */
  received: NonNegativeInt,
  /** The file, once every byte arrived and was stored: what a message carries. */
  attachment: Schema.optionalKey(Attachment),
});
export type RecordingUpload = typeof RecordingUpload.Type;

/**
 * A piece of a recording upload did not begin where the upload stands, at
 * `received`: the client sends again from there.
 */
export class RecordingOffset extends Schema.TaggedError<RecordingOffset>()("RecordingOffset", {
  received: NonNegativeInt,
}) {
  override get message(): string {
    return "The piece does not begin where the upload stands.";
  }
}

/** A file a bot delivered, as the bot's details screen lists it. */
export const BotFile = Schema.Struct({
  attachment: Attachment,
  /** The message it came with. */
  entryId: EntryId,
  createdAt: Schema.DateTimeUtc,
});
export type BotFile = typeof BotFile.Type;
