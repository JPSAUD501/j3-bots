// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotId, CommandId, DeviceId, EntryId, EntryOrder, Language, PositiveInt } from "./base.ts";
import { AppTarget, MAX_MESSAGE_LENGTH, MessageText } from "./entry.ts";
import { type PhoneAbility, type PhoneAction } from "./phoneAbility.ts";
import { NotificationKind } from "./rpc.ts";

/**
 * The phone link's own version (decision 0128), apart from `PROTOCOL_VERSION`:
 * a phone and a server that speak different ones close the link, and the
 * server's notifications wait for an app that speaks its version. What a
 * side adds within a version, the other learns from its features
 * (`PHONE_LINK_FEATURES`).
 */
export const PHONE_LINK_PROTOCOL_VERSION = 1;

/**
 * What a side of the link can do beyond version 1 as it first was, each
 * named in its `hello` (the phone's) or `welcome` (the server's). Each side
 * uses one only when the other named it too. `messaging` (decision 0147): a
 * notification about a message carries its sender and its place in the
 * conversation (`PhoneSender`, `PhoneMessage`), the phone replies and marks
 * a conversation read over the link (`reply`, `read`), the server takes back
 * what was read anywhere (`dismiss`), and draws the faces a phone shows
 * (`HTTP_PATHS.phoneFaces`).
 *
 * A side passes over a feature it does not know, so new ones are added here
 * without a new version.
 */
export const PHONE_LINK_FEATURES = ["messaging"] as const;
export type PhoneLinkFeature = (typeof PHONE_LINK_FEATURES)[number];

/** A feature as a side of the link names it: one it knows, or one it passes over. */
const PhoneFeatureName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const PhoneFeatures = Schema.Array(PhoneFeatureName).check(Schema.isMaxLength(32));

/**
 * How often a phone's link says it is there while the phone is awake. Mobile
 * networks drop a connection left silent for a few minutes; Android may wake
 * the phone less often while it dozes, at most every nine minutes.
 */
export const PHONE_PING_SECONDS = 180;

/**
 * How long the server waits without a frame from a phone's link before it
 * takes the link for gone and closes it: past the longest a dozing phone may
 * go between pings.
 */
export const PHONE_SILENCE_SECONDS = 20 * 60;

/**
 * One notification, or one `dismiss`, sent over a phone's link, which the
 * phone's `received` names.
 */
export const PhoneNotificationId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
).pipe(Schema.brand("PhoneNotificationId"));
export type PhoneNotificationId = typeof PhoneNotificationId.Type;

/** One call to a phone, which its answer names. */
export const PhoneCallId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)).pipe(
  Schema.brand("PhoneCallId"),
);
export type PhoneCallId = typeof PhoneCallId.Type;

/** A moment as a phone reads and writes it: ISO 8601 to the minute or finer, with its offset. */
export const PhoneDateTime = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/),
);
export type PhoneDateTime = typeof PhoneDateTime.Type;

/** A day, as an all-day event's start and end are: ISO 8601, `YYYY-MM-DD`. */
export const PhoneDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

/** An item's id on the phone (an event's, a contact's, a photo's), as the phone gave it. */
export const PhoneItemId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));

const text = (maximum: number) => Schema.String.check(Schema.isMaxLength(maximum));
const someText = (maximum: number) =>
  Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1), Schema.isMaxLength(maximum));

/**
 * When an event is: from `start` to `end`, moments with their offset, or for
 * an all-day event the first day and the day after the last.
 */
const EventTime = {
  allDay: Schema.Boolean,
  start: Schema.String,
  end: Schema.String,
};

const isDateTime = Schema.is(PhoneDateTime);
const isDate = Schema.is(PhoneDate);

/** Whether `start` and `end` are what `allDay` says they are: days, or moments. */
const timesFit = (event: {
  readonly allDay: boolean;
  readonly start: string;
  readonly end: string;
}) =>
  event.allDay
    ? (isDate(event.start) && isDate(event.end)) ||
      "An all-day event's `start` and `end` are days, YYYY-MM-DD, `end` the day after its last."
    : (isDateTime(event.start) && isDateTime(event.end)) ||
      "An event's `start` and `end` are moments with their offset, as 2026-03-14T09:30:00-03:00.";

/**
 * One event of the phone's calendars. Each occurrence of an event that
 * repeats is one, with its own id, start and end; `repeats` says it is one of
 * a series, which a change or a deletion names its `scope` for.
 */
export const PhoneEvent = Schema.Struct({
  id: PhoneItemId,
  /** The calendar it is in, by the name the phone shows. */
  calendar: Schema.String,
  title: Schema.String,
  ...EventTime,
  location: Schema.NullOr(Schema.String),
  notes: Schema.NullOr(Schema.String),
  repeats: Schema.Boolean,
});
export type PhoneEvent = typeof PhoneEvent.Type;

/**
 * What a change or a deletion of an occurrence of a repeating event reaches:
 * `this` occurrence alone, or the whole `series`. Required for one that repeats.
 */
export const PhoneEventScope = Schema.Literals(["this", "series"]);
export type PhoneEventScope = typeof PhoneEventScope.Type;

/** A new event, or what changes of one. */
export const PhoneEventDraft = Schema.Struct({
  /** The calendar, by the name the phone shows; the phone's own when left out. */
  calendar: Schema.optionalKey(someText(200)),
  title: someText(500),
  ...EventTime,
  location: Schema.optionalKey(text(500)),
  notes: Schema.optionalKey(text(4_000)),
}).check(Schema.makeFilter(timesFit));
export type PhoneEventDraft = typeof PhoneEventDraft.Type;

const LabeledValue = <F extends Schema.Struct.Fields>(fields: F) =>
  Schema.Struct({ ...fields, label: Schema.NullOr(Schema.String) });

/** One contact on the phone: its name, numbers, addresses and what else it says. */
export const PhoneContact = Schema.Struct({
  id: PhoneItemId,
  name: Schema.String,
  phones: Schema.Array(LabeledValue({ number: Schema.String })),
  emails: Schema.Array(LabeledValue({ address: Schema.String })),
  organization: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
});
export type PhoneContact = typeof PhoneContact.Type;

const Numbers = Schema.Array(someText(64)).check(Schema.isMaxLength(20));
const Addresses = Schema.Array(someText(320)).check(Schema.isMaxLength(20));

/** A new contact. */
export const PhoneContactDraft = Schema.Struct({
  name: someText(200),
  phones: Schema.optionalKey(Numbers),
  emails: Schema.optionalKey(Addresses),
  organization: Schema.optionalKey(text(200)),
  note: Schema.optionalKey(text(4_000)),
});
export type PhoneContactDraft = typeof PhoneContactDraft.Type;

/** What changes of a contact: a list given takes the place of the one it has. */
export const PhoneContactChanges = Schema.Struct({
  name: Schema.optionalKey(someText(200)),
  phones: Schema.optionalKey(Numbers),
  emails: Schema.optionalKey(Addresses),
  organization: Schema.optionalKey(text(200)),
  note: Schema.optionalKey(text(4_000)),
});
export type PhoneContactChanges = typeof PhoneContactChanges.Type;

/** One photo in the phone's gallery. */
export const PhonePhoto = Schema.Struct({
  id: PhoneItemId,
  name: Schema.String,
  /** When it was taken, or added when the phone does not know. */
  takenAt: PhoneDateTime,
  width: Schema.Int,
  height: Schema.Int,
  album: Schema.NullOr(Schema.String),
});
export type PhonePhoto = typeof PhonePhoto.Type;

/** The most a phone sends of one photo: its longer side, in pixels, as a JPEG. */
export const PHONE_PHOTO_EDGE = 1_024;

/**
 * The largest image a bot saves to a phone's gallery, in bytes. In base64,
 * with the rest of its call, it stays under the 2 MiB a photo's answer may
 * be (`PHONE_ANSWER_LENGTH`).
 */
export const PHONE_SAVE_LIMIT_BYTES = 1_500_000;

/**
 * The longest frame a phone's link says, in characters, but an answer to a
 * call and a reply: each is a few dozen. A longer one ends the link.
 */
export const PHONE_FRAME_LENGTH = 1_024;

/**
 * The longest `reply` a phone's link says, in characters: a message's
 * longest text (`MAX_MESSAGE_LENGTH`), each character of which JSON may
 * write as six, and the frame around it. A longer one ends the link.
 */
export const PHONE_REPLY_LENGTH = MAX_MESSAGE_LENGTH * 6 + PHONE_FRAME_LENGTH;

/**
 * The most characters of a message a phone's notification carries
 * (`PhoneMessage.text`): what a notification has room for, unfolded, and
 * more than a lock screen shows.
 */
export const PHONE_MESSAGE_LENGTH = 1_000;

/**
 * The longest answer a phone gives to a call that waits for it, in
 * characters: `image` to `photos.get`, whose photo in base64 takes a few
 * hundred kilobytes, and `text` to any other. The phone keeps an answer
 * within it, and answers `failed` when it cannot; a longer one ends the link.
 */
export const PHONE_ANSWER_LENGTH = { text: 256 * 1024, image: 2 * 1024 * 1024 } as const;

/** The images a phone's gallery takes from a bot. */
export const PhoneImageType = Schema.Literals(["image/jpeg", "image/png", "image/webp"]);
export type PhoneImageType = typeof PhoneImageType.Type;

/** At most this many items in one answer: events, contacts or photos. */
export const PHONE_LIST_LIMIT = { events: 100, contacts: 25, photos: 50 } as const;

const limit = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 1, maximum }));

/**
 * What a `call` asks of a phone, one action of one ability. Changes name the
 * item by the id the phone gave it.
 */
export const PhoneRequest = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("calendar.events"),
    from: PhoneDateTime,
    to: PhoneDateTime,
    search: Schema.optionalKey(someText(200)),
    limit: limit(PHONE_LIST_LIMIT.events),
  }),
  Schema.Struct({ action: Schema.Literal("calendar.create"), event: PhoneEventDraft }),
  Schema.Struct({
    action: Schema.Literal("calendar.update"),
    id: PhoneItemId,
    scope: Schema.optionalKey(PhoneEventScope),
    event: PhoneEventDraft,
  }),
  Schema.Struct({
    action: Schema.Literal("calendar.delete"),
    id: PhoneItemId,
    scope: Schema.optionalKey(PhoneEventScope),
  }),
  Schema.Struct({
    action: Schema.Literal("contacts.search"),
    query: someText(200),
    limit: limit(PHONE_LIST_LIMIT.contacts),
  }),
  Schema.Struct({ action: Schema.Literal("contacts.create"), contact: PhoneContactDraft }),
  Schema.Struct({
    action: Schema.Literal("contacts.update"),
    id: PhoneItemId,
    changes: PhoneContactChanges,
  }),
  Schema.Struct({
    action: Schema.Literal("photos.search"),
    from: Schema.optionalKey(PhoneDateTime),
    to: Schema.optionalKey(PhoneDateTime),
    album: Schema.optionalKey(someText(200)),
    limit: limit(PHONE_LIST_LIMIT.photos),
  }),
  Schema.Struct({ action: Schema.Literal("photos.get"), id: PhoneItemId }),
  /** A bot's image, saved to the gallery in the album J3 Bots under `name`. */
  Schema.Struct({
    action: Schema.Literal("photos.save"),
    name: someText(200),
    mimeType: PhoneImageType,
    /** The image's bytes, in base64. */
    data: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(Math.ceil(PHONE_SAVE_LIMIT_BYTES / 3) * 4),
    ),
  }),
  Schema.Struct({ action: Schema.Literal("location.current") }),
  Schema.Struct({ action: Schema.Literal("clipboard.set"), text: someText(8_000) }),
]);
export type PhoneRequest = typeof PhoneRequest.Type;

/** What each action's answer holds when it is done. */
export const PHONE_RESULTS = {
  "calendar.events": Schema.Struct({ events: Schema.Array(PhoneEvent) }),
  "calendar.create": Schema.Struct({ event: PhoneEvent }),
  /** The occurrence as the phone now has it: of the series, or on its own for `this`. */
  "calendar.update": Schema.Struct({ event: PhoneEvent }),
  /** The occurrence as it was before it, or its series, was deleted. */
  "calendar.delete": Schema.Struct({ event: PhoneEvent }),
  "contacts.search": Schema.Struct({ contacts: Schema.Array(PhoneContact) }),
  "contacts.create": Schema.Struct({ contact: PhoneContact }),
  "contacts.update": Schema.Struct({ contact: PhoneContact }),
  "photos.search": Schema.Struct({ photos: Schema.Array(PhonePhoto) }),
  "photos.get": Schema.Struct({
    photo: PhonePhoto,
    /** The photo as a JPEG at most `PHONE_PHOTO_EDGE` on its longer side, in base64. */
    jpeg: Schema.String,
  }),
  /** The photo as the gallery now has it. */
  "photos.save": Schema.Struct({ photo: PhonePhoto }),
  "location.current": Schema.Struct({
    latitude: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
    longitude: Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
    /** How far off it may be, in meters, when the phone knows. */
    accuracyMeters: Schema.NullOr(Schema.Number),
    /** When the phone knew it: now, or its last fix when it could get no new one. */
    at: PhoneDateTime,
  }),
  "clipboard.set": Schema.Struct({}),
} satisfies { readonly [A in PhoneAction]: Schema.Top };
export type PhoneResult<A extends PhoneAction> = (typeof PHONE_RESULTS)[A]["Type"];

/** The ability each action uses, which the person turned on for the bot that asks. */
export const PHONE_ACTION_ABILITY: { readonly [A in PhoneAction]: PhoneAbility } = {
  "calendar.events": "calendar",
  "calendar.create": "calendar",
  "calendar.update": "calendar",
  "calendar.delete": "calendar",
  "contacts.search": "contacts",
  "contacts.create": "contacts",
  "contacts.update": "contacts",
  "photos.search": "photos",
  "photos.get": "photos",
  "photos.save": "photos",
  "location.current": "location",
  "clipboard.set": "clipboard",
};

/**
 * Why a phone did not do what a call asked. `off`: the ability is off on the
 * phone. `permission`: Android does not let the app use it now. `not-found`:
 * no such event, contact, photo or calendar. `unavailable`: the phone cannot
 * now, as with its location turned off. `failed`: anything else.
 */
export const PhoneFailure = Schema.Literals([
  "off",
  "permission",
  "not-found",
  "unavailable",
  "failed",
]);
export type PhoneFailure = typeof PhoneFailure.Type;

/**
 * How a call ended on the phone: done, with what its action answers
 * (`PHONE_RESULTS`), which the server decodes, or not, and why, with a short
 * detail in English for the bot.
 */
export const PhoneOutcome = Schema.Union([
  Schema.TaggedStruct("done", { value: Schema.Json }),
  Schema.TaggedStruct("failed", {
    reason: PhoneFailure,
    detail: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  }),
]);
export type PhoneOutcome = typeof PhoneOutcome.Type;

/**
 * What a phone's link says, as JSON text (`HTTP_PATHS.phoneLink`). `hello`
 * comes first, once: the link's version, the language the app shows, which
 * the server words notifications in, and the features the app has
 * (`PHONE_LINK_FEATURES`; none from an app before them). `ping` every
 * `PHONE_PING_SECONDS` while the phone is awake. `received` once the phone
 * has taken a notification or a `dismiss`, shown or, with notifications
 * blocked on the phone, passed over: it is not sent again. `bye` when the
 * person turns the link off: the server stops keeping notifications for the
 * phone. `answer` once the phone has done what a `call` asked, or could not.
 *
 * With `messaging` on both sides: `reply` is a message the person wrote in a
 * notification, sent as one written in the app would be, under its own
 * command id, so one the phone sends again is sent once. With `readThrough`,
 * the last message the notification showed, it also marks the conversation
 * read up to that one, never past it: a message written meanwhile that the
 * phone has not shown yet stays unread. The server answers it with `replied`
 * or `unsent`. `read` marks the conversation or room read up to `through`, as
 * Mark as read in a notification does.
 *
 * The server passes over a frame it does not know, and an answer to no call
 * it waits on.
 */
export const PhoneClientFrame = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("hello"),
    protocol: PositiveInt,
    language: Language,
    features: Schema.optionalKey(PhoneFeatures),
  }),
  Schema.Struct({ type: Schema.Literal("ping") }),
  Schema.Struct({ type: Schema.Literal("received"), id: PhoneNotificationId }),
  Schema.Struct({ type: Schema.Literal("bye") }),
  Schema.Struct({ type: Schema.Literal("answer"), id: PhoneCallId, outcome: PhoneOutcome }),
  Schema.Struct({
    type: Schema.Literal("reply"),
    id: CommandId,
    target: AppTarget,
    text: MessageText.check(Schema.isPattern(/\S/)),
    readThrough: Schema.optionalKey(EntryOrder),
  }),
  Schema.Struct({ type: Schema.Literal("read"), target: AppTarget, through: EntryOrder }),
]);
export type PhoneClientFrame = typeof PhoneClientFrame.Type;

/**
 * A face the server draws for a phone (`HTTP_PATHS.phoneFaces`), by its key:
 * the same key is the same picture, so the phone keeps each it fetched under
 * its key, and a bot that changes its look has a new one.
 */
export const PhoneFaceKey = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)).pipe(
  Schema.brand("PhoneFaceKey"),
);
export type PhoneFaceKey = typeof PhoneFaceKey.Type;

/**
 * A phone's face's side, in px (`HTTP_PATHS.phoneFaces`): Android's largest
 * launcher icon, 108 dp at four pixels per dp, which a conversation's
 * shortcut takes as is and a notification draws smaller.
 */
export const PHONE_FACE_SIZE = 432;

/** The bot an entry is from, as a phone shows it: its name and its face. */
export const PhoneSender = Schema.Struct({
  botId: BotId,
  name: Schema.String,
  face: PhoneFaceKey,
});
export type PhoneSender = typeof PhoneSender.Type;

/**
 * A message as a phone shows it in its conversation's notification, with the
 * conversation's others still unread there: its place, which a `dismiss`
 * compares with, when the bot wrote it, and its words, at most
 * `PHONE_MESSAGE_LENGTH` characters, or null when the person turned previews
 * off, so they never leave the server. In a room, the room's name and face,
 * under which each message shows its sender.
 */
export const PhoneMessage = Schema.Struct({
  order: EntryOrder,
  at: Schema.DateTimeUtc,
  text: Schema.NullOr(Schema.String.check(Schema.isMaxLength(PHONE_MESSAGE_LENGTH))),
  room: Schema.NullOr(Schema.Struct({ name: Schema.String, face: PhoneFaceKey })),
});
export type PhoneMessage = typeof PhoneMessage.Type;

/**
 * Why a `reply` was not sent: `gone` when its bot or room is no longer
 * there, `refused` for anything else the server would refuse from the app.
 */
export const PhoneUnsentReason = Schema.Literals(["gone", "refused"]);
export type PhoneUnsentReason = typeof PhoneUnsentReason.Type;

/**
 * What a notification carries for the app beside its title and body: the
 * device it was sent to, which a device that paired again since no longer is,
 * and the entry it is about, in its conversation or room. A tap on it opens
 * that, in a pairing that is still the device's.
 */
export const PhoneNotificationData = Schema.Struct({
  deviceId: DeviceId,
  target: AppTarget,
  entryId: EntryId,
});
export type PhoneNotificationData = typeof PhoneNotificationData.Type;

/**
 * What the server says on a phone's link, as JSON text. `welcome` answers the
 * first `hello` with the server's features (`PHONE_LINK_FEATURES`); a server
 * before them says none, and a phone that hears none takes it for one with
 * none. `pong` answers each `ping`. `notify` is one notification to show,
 * worded in the language the phone said: its title and body, the kind that
 * names its Android channel, and what a tap opens. The phone shows it under
 * its entry, so a later one about the same entry, or the same one sent again
 * on a new link, takes the place of the one still shown. `call` asks the
 * phone to do one thing a bot asked for, with an ability the person turned on
 * there; the phone answers it with an `answer` of the same id.
 *
 * With `messaging` on both sides: a `notify` names the bot it is from
 * (`from`), and one about a message carries it (`message`), so the phone
 * shows a conversation's messages together. `dismiss` says the conversation
 * or room was read up to `through`, on any device: the phone takes back what
 * it shows of it up to there, and says `received`. `replied` and `unsent`
 * answer a `reply`.
 *
 * A phone passes over a frame it does not know, and a field.
 */
export const PhoneServerFrame = Schema.Union([
  Schema.Struct({ type: Schema.Literal("welcome"), features: PhoneFeatures }),
  Schema.Struct({ type: Schema.Literal("pong") }),
  Schema.Struct({
    type: Schema.Literal("notify"),
    id: PhoneNotificationId,
    kind: NotificationKind,
    title: Schema.String,
    body: Schema.String,
    data: PhoneNotificationData,
    from: Schema.optionalKey(PhoneSender),
    message: Schema.optionalKey(PhoneMessage),
  }),
  Schema.Struct({ type: Schema.Literal("call"), id: PhoneCallId, request: PhoneRequest }),
  Schema.Struct({
    type: Schema.Literal("dismiss"),
    id: PhoneNotificationId,
    target: AppTarget,
    through: EntryOrder,
  }),
  Schema.Struct({ type: Schema.Literal("replied"), id: CommandId }),
  Schema.Struct({ type: Schema.Literal("unsent"), id: CommandId, reason: PhoneUnsentReason }),
]);
export type PhoneServerFrame = typeof PhoneServerFrame.Type;

/**
 * Why the server closes a phone's link. `revoked`: the device was revoked,
 * so the phone stops dialing. `version`: the link speaks another
 * `PHONE_LINK_PROTOCOL_VERSION`; the phone dials again only once the app
 * changes. `replaced`: the same phone dialed again, and the newer link holds.
 * `silent`: nothing came for `PHONE_SILENCE_SECONDS`. `invalid`: the first
 * frame was not a `hello`.
 */
export const PHONE_CLOSE_CODES = {
  revoked: 4401,
  version: 4426,
  replaced: 4409,
  silent: 4408,
  invalid: 1008,
} as const;
