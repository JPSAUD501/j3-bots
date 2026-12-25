// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DeviceId, Label, PositiveInt } from "./base.ts";
import { DeviceToken, PairingCode, SocketTicket } from "./device.ts";

// What a client does over plain HTTP: everything it needs before it holds a
// device token, the exchange for a socket ticket, and file bytes. Bodies are
// JSON unless noted; a failure answers with the error's encoded form and the
// status given below.

/**
 * Bumped when a change to the contract would break a client built against the
 * previous version. Clients compare it with `GET /api/server` before anything
 * else. A client passes over a kind of entry or notice, or a failure class, it
 * does not know, so adding one needs no bump.
 * docs/architecture/clients.md, "Protocol compatibility", says what does.
 */
export const PROTOCOL_VERSION = 11;

export const HTTP_PATHS = {
  /** `GET`, no credential. Answers `ServerInfo`. */
  server: "/api/server",
  /**
   * `POST` a `PairRequest` as `Content-Type: application/json`, no credential.
   * Answers `PairResult`; 400 with `Invalid("pairing-code")` for a wrong or
   * expired code, 429 with `RateLimited` while pairing is locked out. Any other
   * content type is answered 415 before the body is read, and does not count
   * as an attempt: a web page can send `text/plain` anywhere without asking,
   * but not JSON to another origin.
   */
  pair: "/api/pair",
  /**
   * `POST` with the device token as `Authorization: Bearer`. Answers
   * `SocketTicketGrant`; 401 with `NotAuthenticated` when the device is not
   * paired or was revoked, which means pair again.
   */
  socketTicket: "/api/socket-ticket",
  /**
   * `POST` the raw bytes with the file's media type as `Content-Type` and its name
   * in the `name` query parameter, with the device token as a bearer. Answers the
   * new `Attachment`, whose name is trimmed and whose media type is lowercased
   * without parameters; 413 above `MAX_ATTACHMENT_SIZE`, 400 with
   * `Invalid("attachment")` for an empty body, a name that is blank or over
   * `MAX_ATTACHMENT_NAME_LENGTH` characters, or a media type that is not
   * `type/subtype` within 100 characters, and 409 with `Conflict("private-location")`,
   * storing nothing, when the server's attachments folder has been linked out
   * of its private data. Uploading the same bytes again gives
   * a new attachment with its own name; the bytes are stored once.
   * `GET <path>/<id>` answers the bytes, with the same credential.
   *
   * `GET <path>/<id>/preview/<version>`, with the same credential and the
   * `ATTACHMENT_PREVIEW_VERSION` the server names in
   * `ServerInfo.attachmentPreviews`, answers an image's preview for a bubble:
   * at most 480 pixels on its longest edge, upright, as WebP with no metadata;
   * or the image's own bytes, as its own type, when it is better shown as it
   * is (a GIF, an animated WebP, one too large to decode or one that does not
   * decode). 404 for a file that is not an image that shows inline (a GIF,
   * JPEG, PNG or WebP of at most `MAX_INLINE_IMAGE_SIZE` bytes) and for
   * another version. Both answers never change, as the bytes they come from
   * never do. `PHOTO_EDGE_HEADER` tells the photo's own size.
   */
  attachments: "/attachments",
  /**
   * A screen recording (decision 0098), uploaded in pieces that resume, with
   * the device token as a bearer on every request. Only a server whose roster
   * snapshot carries `screenRecordings` has it.
   *
   * - `POST` a `RecordingUploadStart` as JSON. Answers a new `RecordingUpload`
   *   with nothing received; 400 with `Invalid("attachment")` for a name that
   *   is blank or over `MAX_ATTACHMENT_NAME_LENGTH` characters, 413 above
   *   `MAX_RECORDING_SIZE`, 507 with `Conflict("no-space")` when the server's
   *   disk lacks room for it and the copy a bot's workspace takes, and 409
   *   with `Conflict("private-location")`, as for an upload.
   * - `GET <path>/<id>` answers where it stands, a `RecordingUpload`; 404 when
   *   the server knows no such upload, or it lay untouched for a day and was
   *   removed.
   * - `PUT <path>/<id>?offset=<received>` the next raw bytes, at most
   *   `RECORDING_CHUNK_SIZE` of them. Answers the `RecordingUpload` as it
   *   stands after them; the piece that completes it (or an empty one once
   *   every byte is there) stores the file, which the answer carries as
   *   `attachment`, with `RECORDING_MEDIA_TYPE`. A piece cut off on the way
   *   keeps what arrived of it. 409 with `RecordingOffset` when `offset` is
   *   not where the upload stands, 413 for a piece over the limit, 400 with
   *   `Invalid("attachment")` for one past the size the upload began with or
   *   a whole file that is not a zip (which removes the upload), 507 with
   *   `Conflict("no-space")` when the disk no longer has room, 409 with
   *   `Conflict("private-location")`, and 404 as for `GET`.
   * - `DELETE <path>/<id>` removes it and what arrived of it: 204, or 404 as
   *   for `GET`.
   */
  recordingUploads: "/attachments/recordings",
  /**
   * `GET <path>/<id>` with the device token as a bearer answers an image a
   * step of a bot's work looked at (`WorkStep.image`), read again from the
   * bot's workspace: a GIF, JPEG, PNG or WebP of at most
   * `MAX_INLINE_IMAGE_SIZE` bytes, as its content shows it, never by its name.
   * 404 when the server knows no such image, or the file is gone, has left
   * the workspace, has grown past the limit or is not one of those images.
   */
  workImages: "/work-images",
  /**
   * `GET <path>/<themeId>?revision=<revision>` with the device token as a
   * bearer answers a saved theme's background image (`SavedTheme.background`),
   * with its media type; the response may be cached for good, since a new
   * image has a new revision. 404 when the theme has no image, or no longer
   * this revision of it. Only a server whose roster snapshot carries `themes`
   * has it.
   */
  themeBackgrounds: "/theme-backgrounds",
  /**
   * The RPC socket (`J3Rpcs`, JSON frames). The upgrade carries the device token
   * as `Authorization: Bearer`, or a ticket in the `ticket` query parameter. An
   * upgrade without a valid one is answered 401 and never becomes a socket.
   */
  rpc: "/ws",
  /**
   * The media socket for one tab of a bot's browser: pictures of the page as
   * binary JPEG messages, and `BrowserServerFrame` and `BrowserClientFrame`
   * as JSON text. The upgrade carries the device token as a bearer or a
   * ticket, as the RPC socket's does, and `BrowserViewQuery`. An upgrade
   * without a valid credential is answered 401; one for a tab that is gone
   * becomes a socket that sends `gone` and closes, since a browser cannot
   * read why an upgrade was refused. `BROWSER_CLOSE_CODES` lists the rest.
   */
  browser: "/api/browser/ws",
  /**
   * The page host socket (decision 0110): the desktop app's own browser
   * dials it and answers `BrowserHostRpcs` on it, with the server as the
   * caller, in Effect RPC's JSON frames (`serveHostOnSocket` and
   * `pageHostOnSocket` in `@j3-bots/browser`). The upgrade carries the
   * device token as a bearer; one without a valid token is answered 401 and
   * never becomes a socket. The server pings every 15 s, and a host that
   * hears nothing for 45 s dials again. A server without J3 Bots' own
   * browser answers 404, and the desktop dials again later, waiting twice
   * as long each time, up to 30 s.
   */
  browserHost: "/api/browser/host",
  /**
   * The sign-in link socket (decision 0141): the desktop app dials it once
   * for each browser the person linked on that computer, and answers
   * `BrowserLinkRpcs` on it for that browser's extension, with the server as
   * the caller, in Effect RPC's JSON frames, as on the page host socket. The
   * upgrade carries the device token as a bearer; one without a valid token
   * is answered 401 and never becomes a socket.
   */
  browserLink: "/api/browser/link",
  /**
   * The voice socket, for one dictation on the server (decision 0096):
   * `VoiceClientFrame` and `VoiceServerFrame` as JSON text, the audio as
   * binary frames. The upgrade carries the device token as a bearer or a
   * ticket, as the RPC socket's does; one without a valid credential is
   * answered 401 and never becomes a socket. A server whose settings carry
   * `voice` serves it; an older one answers 404.
   */
  voice: "/api/voice/ws",
  /**
   * A phone's link (decision 0128): the Android app's foreground service
   * dials it and keeps it open, `PhoneClientFrame` and `PhoneServerFrame` as
   * JSON text. The upgrade carries the device token as a bearer; one without
   * a valid token is answered 401 and never becomes a socket, which tells the
   * phone to stop dialing. `PHONE_CLOSE_CODES` lists why the server closes
   * one. A server before 0.19 answers 404.
   */
  phoneLink: "/api/phone/link",
  /**
   * `GET <path>/bot/<botId>` or `<path>/room/<roomId>` with the device token
   * as a bearer answers the face a phone shows for that bot or room in its
   * notifications and conversation shortcuts (decision 0147): a PNG
   * `PHONE_FACE_SIZE` px square, opaque, drawn as an Android adaptive icon,
   * with its key (`PhoneFaceKey`) as its `ETag`, which a `notify` names. 404
   * for a bot or room the server does not have; 401 without a valid token. A
   * server whose link's `welcome` names `messaging` has it; an older one
   * answers 404.
   */
  phoneFaces: "/api/phone/faces",
  /**
   * A computer's link (decision 0143): the desktop app dials it and keeps it
   * open while the person lets bots use their computer,
   * `ComputerClientFrame` and `ComputerServerFrame` as JSON text. The upgrade
   * carries the device token as a bearer; one without a valid token is
   * answered 401 and never becomes a socket. `COMPUTER_CLOSE_CODES` lists why
   * the server closes one. A server before 0.21 answers 404.
   */
  computerLink: "/api/computer/link",
  /**
   * A screen link (decision 0192): the desktop app dials it while a person
   * has a bot on their screen, `ScreenClientFrame` and `ScreenServerFrame` as
   * JSON text. The upgrade carries the device token as a bearer; one without
   * a valid token is answered 401 and never becomes a socket.
   * `SCREEN_CLOSE_CODES` lists why the server closes one. Only a server whose
   * roster snapshot carries `screenRuns` has it.
   */
  screenLink: "/api/screen/link",
  /**
   * `POST` a `MiniAppOpen` as JSON, no credential: a Mini App's page proves
   * itself with what Telegram gave it (decision 0136). Answers a
   * `SocketTicketGrant` for `telegramMiniAppSocket`, or 401 with
   * `NotAuthenticated` for a body that is not a `MiniAppOpen` or a proof
   * that does not hold. The ticket opens no other socket.
   */
  telegramMiniApp: "/api/telegram/mini-app",
  /**
   * A Mini App's socket (`MiniAppRpcs`, JSON frames), which acts for the bot
   * whose Mini App opened it and serves nothing else. The upgrade carries a
   * ticket from `telegramMiniApp` in the `ticket` query parameter; one
   * without a valid ticket is answered 401 and never becomes a socket. The
   * server closes it when the bot is taken off Telegram or the account is
   * unlinked, and the page proves itself again to reconnect.
   */
  telegramMiniAppSocket: "/api/telegram/mini-app/ws",
  /**
   * A Mini App's view of the tab of a step its bot waits on in its browser:
   * the media socket of `browser`, for that tab alone. The upgrade carries a
   * ticket from `miniApp.browserHelp.view` in the `ticket` query parameter,
   * and `BrowserViewQuery`, whose `ref` must be the card's tab; one without a
   * valid ticket is answered 401. It closes once the card does, or the Mini
   * App's session ends.
   */
  telegramMiniAppBrowser: "/api/telegram/mini-app/browser",
} as const;

/**
 * The origins the desktop app's pages have: its bundled web client is served
 * from a custom scheme and calls the server across origins, so the server
 * answers CORS for these and no others. No web page can send either `Origin`.
 * The names are development placeholders until the project's name and ids are
 * settled.
 */
export const DESKTOP_APP_ORIGINS = {
  production: "j3bots://app",
  development: "j3bots-dev://app",
} as const;

export const ServerInfo = Schema.Struct({
  protocolVersion: PositiveInt,
  /** The J3 Bots release. */
  version: Label,
  startedAt: Schema.DateTimeUtc,
  /**
   * The `UPDATE_API_VERSION` of the update routes the server serves
   * (`UPDATE_HTTP_PATHS`), outside the protocol. Every server of the
   * protocol sends it; it decodes as null when it is missing.
   */
  updateApi: Schema.NullOr(PositiveInt).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * The `DIAGNOSTICS_API_VERSION` of the diagnostics route the server serves
   * (`DIAGNOSTICS_HTTP_PATH`). Absent from a server before 0.14.0, which has
   * none: a client offers "Download diagnostics" only when it is here.
   */
  diagnostics: Schema.optionalKey(PositiveInt),
  /**
   * The `ATTACHMENT_PREVIEW_VERSION` of the photos' previews the server makes
   * (`HTTP_PATHS.attachments`). Absent from a server before 0.24.0, which
   * makes none: a client shows a photo's own bytes in a bubble.
   */
  attachmentPreviews: Schema.optionalKey(PositiveInt),
  /**
   * Always `true` from a server that resumes the roster (decision 0157):
   * `roster.subscribe` takes `after` and sends each frame's `version`. A
   * client passes `after` only then; absent from a server before 0.24.0,
   * which takes no payload there.
   */
  rosterResume: Schema.optionalKey(Schema.Literal(true)),
});
export type ServerInfo = typeof ServerInfo.Type;

/**
 * The previews a server makes of photos (`ServerInfo.attachmentPreviews`):
 * another way of making them is another version, at another address, so a
 * device never keeps one made the old way under the new one's name.
 */
export const ATTACHMENT_PREVIEW_VERSION = 1;

/** The longest edge of a preview, in pixels: a photo no larger is its own size there. */
export const ATTACHMENT_PREVIEW_EDGE = 480;

/**
 * On a preview's answer, the longest edge of the photo itself, in pixels, so
 * a client can draw the preview as large as the photo will be before it has
 * the photo. Absent when the photo's first bytes do not say, from an older
 * server, and from an answer a device kept from one.
 */
export const PHOTO_EDGE_HEADER = "x-j3-photo-edge";

export const PairRequest = Schema.Struct({
  code: PairingCode,
  /**
   * What the operator will see in the device list, such as "Pixel 9". A native
   * client offers its platform's name for the device; the operator can change it.
   */
  name: Label,
});
export type PairRequest = typeof PairRequest.Type;

export const PairResult = Schema.Struct({ deviceId: DeviceId, token: DeviceToken });
export type PairResult = typeof PairResult.Type;

/** Valid for one upgrade, within a minute. */
export const SocketTicketGrant = Schema.Struct({
  ticket: SocketTicket,
  expiresAt: Schema.DateTimeUtc,
});
export type SocketTicketGrant = typeof SocketTicketGrant.Type;
