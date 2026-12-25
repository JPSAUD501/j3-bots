// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppTarget,
  ATTACHMENT_PREVIEW_VERSION,
  PHOTO_EDGE_HEADER,
  Attachment,
  AttachmentId,
  BotId,
  Conflict,
  DESKTOP_APP_ORIGINS,
  DIAGNOSTICS_API_VERSION,
  DIAGNOSTICS_HTTP_PATH,
  DIAGNOSTICS_MEDIA_TYPE,
  DiagnosticsRequest,
  diagnosticsFileName,
  HTTP_PATHS,
  Invalid,
  J3Rpcs,
  MAX_ATTACHMENT_SIZE,
  NotAuthenticated,
  PairRequest,
  PairResult,
  PROTOCOL_VERSION,
  RateLimited,
  RECORDING_CHUNK_SIZE,
  RecordingOffset,
  RecordingUpload,
  RecordingUploadId,
  RecordingUploadStart,
  RoomId,
  ServerInfo,
  type ServerOrigin,
  SocketTicketGrant,
  ThemeId,
  UPDATE_API_VERSION,
  WorkImageId,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import packageJson from "../package.json" with { type: "json" };
import { PUBLIC_NAME, REFUSED_NAME } from "./logs/annotations.ts";
import { Attachments } from "./attachments/Attachments.ts";
import { PieceCutOff, RecordingUploads } from "./attachments/RecordingUploads.ts";
import { WorkImages } from "./attachments/WorkImages.ts";
import { PhoneFaces } from "./phone/PhoneFaces.ts";
import { Themes } from "./themes/Themes.ts";
import { DeviceAuth } from "./auth/DeviceAuth.ts";
import { Diagnostics } from "./diagnostics/Diagnostics.ts";
import { isJson, readBody, readText } from "./body.ts";
import { ServerConfig } from "./config.ts";
import { Devices } from "./devices/Devices.ts";
import { durableAnswers } from "./durableAnswers.ts";
import * as HostSocket from "./browser/HostSocket.ts";
import * as SignInLinkSocket from "./browser/SignInLinkSocket.ts";
import * as MediaSocket from "./browser/MediaSocket.ts";
import * as VoiceSocket from "./voice/VoiceSocket.ts";
import * as LinkSocket from "./phone/LinkSocket.ts";
import * as ComputerLinkSocket from "./computer/LinkSocket.ts";
import * as ScreenLinkSocket from "./screen/LinkSocket.ts";
import * as MiniAppSocket from "./channels/telegram/MiniAppSocket.ts";
import * as OAuthCallback from "./connectors/oauth/callback.ts";
import * as OAuthClientMetadata from "./connectors/oauth/clientMetadata.ts";
import * as EventWebhook from "./routines/eventWebhook.ts";
import * as Webhook from "./routines/webhook.ts";
import * as Rpc from "./rpc/handlers.ts";
import * as RpcSocket from "./RpcSocket.ts";
import * as UpdateRoutes from "./update/routes.ts";
import { isServedHost } from "./system/Network.ts";
import { Tailscale } from "./tailscale/Tailscale.ts";
import * as Ports from "./system/Ports.ts";
import { RefusedNames } from "./web/RefusedNames.ts";
import * as WebClient from "./web/WebClient.ts";

/** 200 once the server is serving, which is after the database is migrated. */
const health = HttpRouter.add("GET", "/health", HttpServerResponse.jsonUnsafe({ status: "ok" }));

const serverInfo = Layer.unwrap(
  Effect.gen(function* () {
    const info: ServerInfo = {
      protocolVersion: PROTOCOL_VERSION,
      version: packageJson.version,
      startedAt: yield* DateTime.now,
      updateApi: UPDATE_API_VERSION,
      diagnostics: DIAGNOSTICS_API_VERSION,
      attachmentPreviews: ATTACHMENT_PREVIEW_VERSION,
      rosterResume: true,
    };
    const response = yield* HttpServerResponse.schemaJson(ServerInfo)(info).pipe(Effect.orDie);
    return HttpRouter.add("GET", HTTP_PATHS.server, Effect.succeed(response));
  }),
);

const bearerToken = (request: HttpServerRequest.HttpServerRequest) => {
  const authorization = request.headers["authorization"];
  return authorization?.startsWith("Bearer ")
    ? Option.some(authorization.slice("Bearer ".length))
    : Option.none();
};

const unauthorized = HttpServerResponse.jsonUnsafe(new NotAuthenticated(), { status: 401 });

const socketTicket = HttpRouter.add(
  "POST",
  HTTP_PATHS.socketTicket,
  Effect.gen(function* () {
    const auth = yield* DeviceAuth;
    const token = bearerToken(yield* HttpServerRequest.HttpServerRequest);
    if (Option.isNone(token)) return unauthorized;
    const device = yield* auth
      .authenticate({ _tag: "bearer", token: token.value })
      .pipe(Effect.option);
    if (Option.isNone(device)) return unauthorized;
    const grant = yield* auth.issueTicket(device.value);
    return yield* HttpServerResponse.schemaJson(SocketTicketGrant)(grant).pipe(Effect.orDie);
  }),
);

/** The paired device a request's bearer belongs to. */
const requestDevice = Effect.gen(function* () {
  const token = bearerToken(yield* HttpServerRequest.HttpServerRequest);
  if (Option.isNone(token)) return Option.none();
  const auth = yield* DeviceAuth;
  return yield* auth.authenticate({ _tag: "bearer", token: token.value }).pipe(Effect.option);
});

const tooLarge = HttpServerResponse.empty({ status: 413 });
const badRequest = HttpServerResponse.empty({ status: 400 });
const unsupportedMediaType = HttpServerResponse.empty({ status: 415 });

/**
 * A pairing request is a code and a device name of at most 200 characters,
 * JSON-escaped: well under this. Anyone on the network may send one.
 */
const PAIR_BODY_LIMIT = 4 * 1024;

const decodePairRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(PairRequest));

const pair = HttpRouter.add(
  "POST",
  HTTP_PATHS.pair,
  Effect.gen(function* () {
    const devices = yield* Devices;
    const request = yield* HttpServerRequest.HttpServerRequest;
    // A web page may POST `text/plain` to any address without a preflight,
    // and its wrong codes would lock pairing for everyone. JSON to another
    // origin needs a preflight the server never grants, so only JSON counts.
    if (!isJson(request.headers["content-type"])) return unsupportedMediaType;
    const invalid = respond(Invalid, new Invalid({ reason: "pairing-code" }), 400);
    // The size is settled before the rate limit counts the attempt.
    const body = yield* readText(request, PAIR_BODY_LIMIT).pipe(Effect.result);
    if (body._tag === "Failure") {
      return body.failure._tag === "BodyTooLarge" ? tooLarge : yield* invalid;
    }
    const pairing = yield* decodePairRequest(body.success).pipe(Effect.option);
    if (Option.isNone(pairing)) return yield* invalid;
    return yield* devices.pair(pairing.value).pipe(
      Effect.flatMap((result) => respond(PairResult, result, 200)),
      Effect.catchTags({
        Invalid: (error) => respond(Invalid, error, 400),
        RateLimited: (error) => respond(RateLimited, error, 429),
      }),
    );
  }),
);

/** `body` as JSON with `schema`, answered with `status`. */
const respond = <A>(schema: Schema.Codec<A, unknown>, body: A, status: number) =>
  HttpServerResponse.schemaJson(schema)(body, { status }).pipe(Effect.orDie);

const upload = HttpRouter.add(
  "POST",
  HTTP_PATHS.attachments,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const invalid = respond(Invalid, new Invalid({ reason: "attachment" }), 400);
    const name = new URL(request.url, "http://localhost").searchParams.get("name");
    const mediaType = request.headers["content-type"];
    if (name === null || mediaType === undefined) return yield* invalid;
    const bytes = yield* readBody(request, MAX_ATTACHMENT_SIZE).pipe(Effect.result);
    if (bytes._tag === "Failure") {
      return bytes.failure._tag === "BodyTooLarge" ? tooLarge : yield* invalid;
    }
    const attachments = yield* Attachments;
    return yield* attachments.store({ name, mediaType, bytes: bytes.success }).pipe(
      Effect.flatMap((attachment) => respond(Attachment, attachment, 200)),
      Effect.catchTags({
        Invalid: () => invalid,
        Conflict: (error) => respond(Conflict, error, 409),
      }),
    );
  }),
);

const download = HttpRouter.add(
  "GET",
  `${HTTP_PATHS.attachments}/:id`,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const params = yield* HttpRouter.schemaPathParams(Schema.Struct({ id: AttachmentId })).pipe(
      Effect.option,
    );
    const attachments = yield* Attachments;
    const stored = Option.isSome(params) ? yield* attachments.open(params.value.id) : Option.none();
    if (Option.isNone(stored)) return HttpServerResponse.empty({ status: 404 });
    const { attachment, path } = stored.value;
    return yield* HttpServerResponse.file(path, {
      contentType: attachment.mediaType,
      headers: {
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
        // An id names one blob, which is named by its digest, for as long as
        // it exists: a device keeps what it downloaded for good.
        "cache-control": "private, max-age=31536000, immutable",
      },
    }).pipe(Effect.orDie);
  }),
);

/**
 * A photo's preview for a bubble (decision 0156), at the version this server
 * makes: lasting as the bytes it comes from, unless the photo shows as it is
 * only while its preview could not be made.
 */
const preview = HttpRouter.add(
  "GET",
  `${HTTP_PATHS.attachments}/:id/preview/:version`,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const params = yield* HttpRouter.schemaPathParams(
      Schema.Struct({ id: AttachmentId, version: Schema.String }),
    ).pipe(Effect.option);
    const attachments = yield* Attachments;
    const found =
      Option.isSome(params) && params.value.version === String(ATTACHMENT_PREVIEW_VERSION)
        ? yield* attachments.preview(params.value.id)
        : Option.none();
    if (Option.isNone(found)) return HttpServerResponse.empty({ status: 404 });
    return yield* HttpServerResponse.file(found.value.path, {
      contentType: found.value.mediaType,
      headers: {
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": found.value.lasting
          ? "private, max-age=31536000, immutable"
          : "private, no-store",
        ...(found.value.photoEdge === null
          ? {}
          : { [PHOTO_EDGE_HEADER]: String(found.value.photoEdge) }),
      },
    }).pipe(Effect.orDie);
  }),
);

/** A recording upload's id, as its routes' paths name it. */
const RecordingParams = Schema.Struct({ id: RecordingUploadId });

/** What begins a recording upload is a name and a size: well under this. */
const RECORDING_START_LIMIT = 4 * 1024;

const decodeRecordingStart = Schema.decodeUnknownEffect(
  Schema.fromJsonString(RecordingUploadStart),
);
const decodeOffset = Schema.decodeUnknownOption(
  Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
);

/** `Conflict("no-space")` is the server's disk, 507; any other conflict, 409. */
const conflictResponse = (error: Conflict) =>
  respond(Conflict, error, error.reason === "no-space" ? 507 : 409);

const notFound = HttpServerResponse.empty({ status: 404 });

const beginRecording = HttpRouter.add(
  "POST",
  HTTP_PATHS.recordingUploads,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const invalid = respond(Invalid, new Invalid({ reason: "attachment" }), 400);
    const start = yield* readText(request, RECORDING_START_LIMIT).pipe(
      Effect.flatMap(decodeRecordingStart),
      Effect.option,
    );
    if (Option.isNone(start)) return yield* invalid;
    const uploads = yield* RecordingUploads;
    return yield* uploads.begin(start.value).pipe(
      Effect.flatMap((upload) => respond(RecordingUpload, upload, 200)),
      Effect.catchTags({
        Invalid: () => invalid,
        TooLarge: () => Effect.succeed(tooLarge),
        Conflict: conflictResponse,
      }),
    );
  }),
);

const recordingStatus = HttpRouter.add(
  "GET",
  `${HTTP_PATHS.recordingUploads}/:id`,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const params = yield* HttpRouter.schemaPathParams(RecordingParams).pipe(Effect.option);
    if (Option.isNone(params)) return notFound;
    const uploads = yield* RecordingUploads;
    return yield* uploads.status(params.value.id).pipe(
      Effect.flatMap((upload) => respond(RecordingUpload, upload, 200)),
      Effect.catchTag("NotFound", () => Effect.succeed(notFound)),
    );
  }),
);

const recordingPiece = HttpRouter.add(
  "PUT",
  `${HTTP_PATHS.recordingUploads}/:id`,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const invalid = respond(Invalid, new Invalid({ reason: "attachment" }), 400);
    const params = yield* HttpRouter.schemaPathParams(RecordingParams).pipe(Effect.option);
    if (Option.isNone(params)) return notFound;
    const offset = decodeOffset(
      new URL(request.url, "http://localhost").searchParams.get("offset"),
    );
    if (Option.isNone(offset)) return yield* invalid;
    // A piece that says it is over the limit is refused before it is read.
    const declared = request.headers["content-length"];
    if (
      declared !== undefined &&
      /^\d+$/.test(declared) &&
      Number(declared) > RECORDING_CHUNK_SIZE
    ) {
      return tooLarge;
    }
    const uploads = yield* RecordingUploads;
    return yield* uploads
      .append({
        id: params.value.id,
        offset: offset.value,
        bytes: request.stream.pipe(Stream.mapError(() => new PieceCutOff())),
      })
      .pipe(
        Effect.flatMap((upload) => respond(RecordingUpload, upload, 200)),
        Effect.catchTags({
          NotFound: () => Effect.succeed(notFound),
          RecordingOffset: (error) => respond(RecordingOffset, error, 409),
          TooLarge: () => Effect.succeed(tooLarge),
          Invalid: () => invalid,
          Conflict: conflictResponse,
          // The piece stopped arriving: what arrived of it is kept.
          PieceCutOff: () => invalid,
        }),
      );
  }),
);

const cancelRecording = HttpRouter.add(
  "DELETE",
  `${HTTP_PATHS.recordingUploads}/:id`,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const params = yield* HttpRouter.schemaPathParams(RecordingParams).pipe(Effect.option);
    if (Option.isNone(params)) return notFound;
    const uploads = yield* RecordingUploads;
    return yield* uploads.cancel(params.value.id).pipe(
      Effect.as(HttpServerResponse.empty({ status: 204 })),
      Effect.catchTag("NotFound", () => Effect.succeed(notFound)),
    );
  }),
);

/** A diagnostics request is the client's surface, release and system: well under this. */
const DIAGNOSTICS_BODY_LIMIT = 4 * 1024;

const decodeDiagnosticsRequest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(DiagnosticsRequest),
);

/**
 * The server's diagnostics zip (`DIAGNOSTICS_HTTP_PATH`), for any paired
 * device: each is the operator's. JSON only, so a page elsewhere cannot ask
 * for one without a preflight the server never grants.
 */
const diagnostics = HttpRouter.add(
  "POST",
  DIAGNOSTICS_HTTP_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!isJson(request.headers["content-type"])) return unsupportedMediaType;
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const body = yield* readText(request, DIAGNOSTICS_BODY_LIMIT).pipe(Effect.result);
    if (body._tag === "Failure") {
      return body.failure._tag === "BodyTooLarge" ? tooLarge : badRequest;
    }
    const asked = yield* decodeDiagnosticsRequest(body.success).pipe(Effect.option);
    if (Option.isNone(asked)) return badRequest;
    const zip = yield* (yield* Diagnostics).zip(asked.value.client);
    return HttpServerResponse.stream(zip, {
      contentType: DIAGNOSTICS_MEDIA_TYPE,
      headers: {
        "content-disposition": `attachment; filename="${diagnosticsFileName(yield* DateTime.now)}"`,
        "cache-control": "no-store",
      },
    });
  }),
);

/**
 * An image a step of a bot's work looked at, read from the bot's workspace as
 * it is now, typed by what its bytes hold. A page that opens its address on
 * its own is told it holds nothing to run.
 */
const workImage = HttpRouter.add(
  "GET",
  `${HTTP_PATHS.workImages}/:id`,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const params = yield* HttpRouter.schemaPathParams(Schema.Struct({ id: WorkImageId })).pipe(
      Effect.option,
    );
    const images = yield* WorkImages;
    const image = Option.isSome(params) ? yield* images.open(params.value.id) : Option.none();
    if (Option.isNone(image)) return HttpServerResponse.empty({ status: 404 });
    return HttpServerResponse.uint8Array(image.value.bytes, {
      contentType: image.value.mediaType,
      headers: {
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, no-store",
      },
    });
  }),
);

/**
 * A saved theme's background image, at the revision the library names. A
 * new image has a new revision, so a device keeps the one it has for good;
 * a revision the theme no longer has is gone.
 */
const themeBackground = HttpRouter.add(
  "GET",
  `${HTTP_PATHS.themeBackgrounds}/:themeId`,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const params = yield* HttpRouter.schemaPathParams(Schema.Struct({ themeId: ThemeId })).pipe(
      Effect.option,
    );
    const revision = new URL(request.url, "http://localhost").searchParams.get("revision");
    const image =
      Option.isSome(params) && revision !== null
        ? yield* (yield* Themes).background(params.value.themeId, revision)
        : Option.none();
    if (Option.isNone(image)) return HttpServerResponse.empty({ status: 404 });
    return HttpServerResponse.uint8Array(image.value.bytes, {
      contentType: image.value.mediaType,
      headers: {
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, max-age=31536000, immutable",
      },
    });
  }),
);

/**
 * Whether an `If-None-Match` header names `key`: one of its entity tags,
 * weak or strong, as RFC 9110 compares them for a GET, or `*`.
 */
const etagMatches = (header: string | undefined, key: string) =>
  header !== undefined &&
  header
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .some((tag) => tag === "*" || tag === `"${key}"`);

/** A face's path: a bot's or a room's, by its id. */
const FaceParams = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("bot"), id: BotId }),
  Schema.Struct({ kind: Schema.Literal("room"), id: RoomId }),
]);

const phoneFace = HttpRouter.add(
  "GET",
  `${HTTP_PATHS.phoneFaces}/:kind/:id`,
  Effect.gen(function* () {
    if (Option.isNone(yield* requestDevice)) return unauthorized;
    const params = yield* HttpRouter.schemaPathParams(FaceParams).pipe(Effect.option);
    if (Option.isNone(params)) return HttpServerResponse.empty({ status: 404 });
    const target: AppTarget =
      params.value.kind === "bot"
        ? { _tag: "conversation", botId: params.value.id }
        : { _tag: "room", roomId: params.value.id };
    const faces = yield* PhoneFaces;
    const key =
      target._tag === "conversation"
        ? yield* faces.botKey(target.botId)
        : yield* faces.roomKey(target.roomId);
    if (Option.isNone(key)) return HttpServerResponse.empty({ status: 404 });
    const headers = {
      etag: `"${key.value}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      // The phone keeps each face under its key, which a `notify` names.
      "cache-control": "private, no-cache",
    };
    // The face the phone already has: nothing to draw or send.
    if (
      etagMatches((yield* HttpServerRequest.HttpServerRequest).headers["if-none-match"], key.value)
    ) {
      return HttpServerResponse.empty({ status: 304, headers });
    }
    const face = yield* faces.draw(target);
    if (Option.isNone(face)) return HttpServerResponse.empty({ status: 404 });
    return HttpServerResponse.uint8Array(face.value.png, {
      contentType: "image/png",
      headers: { ...headers, etag: `"${face.value.key}"` },
    });
  }),
);

const desktopOrigins: ReadonlySet<string> = new Set(Object.values(DESKTOP_APP_ORIGINS));
const isDesktopOrigin = (origin: string | undefined) =>
  origin !== undefined && desktopOrigins.has(origin);

const cors = HttpMiddleware.cors({
  allowedOrigins: isDesktopOrigin,
  allowedMethods: ["GET", "POST", "PUT", "DELETE"],
  // Effect's HTTP client, which clients use, adds the trace context headers.
  allowedHeaders: ["authorization", "content-type", "traceparent", "b3"],
  exposedHeaders: [PHOTO_EDGE_HEADER],
  maxAge: 600,
});

/**
 * The answer to a plain-HTTP request for a name the server does not answer
 * (`isServedHost`), in words a person who typed that name reads in the
 * browser. A page on the refused name can read it too, so it names no address
 * of the server's own; the log does (`logRefusedName`).
 */
const hostRefused = HttpServerResponse.text(
  "This server answers plain HTTP only at localhost, at an IP address, or at the name in its publicOrigin setting. Open it at one of those addresses. The server's log names the address that was refused.\n",
  { status: 403, headers: { "x-content-type-options": "nosniff" } },
);

/** The longest DNS name. Anything longer in a `Host` names nothing. */
const MAX_HOST_NAME = 253;

/** The name a `Host` header asks for, as the log shows it. */
const requestedName = (host: string | undefined) => {
  if (host === undefined) return "(no Host header)";
  const name = URL.parse(`http://${host}`)?.hostname;
  return name === undefined || name.length > MAX_HOST_NAME ? "(not a host name)" : name;
};

/**
 * Keeps each refused name (`RefusedNames`) and logs the first refusal of
 * each one kept, with what would make the server answer it: a proxy or
 * tunnel that serves it under that name needs `publicOrigin`, and anyone else
 * opens it at an address.
 */
const refusedNameLogger = (
  publicOrigin: Option.Option<ServerOrigin>,
  refused: RefusedNames["Service"],
) => {
  const publicName = Option.map(publicOrigin, (origin) => URL.parse(origin)?.hostname ?? origin);
  const answered = Option.match(publicName, {
    onNone: () => "localhost and IP addresses; publicOrigin is not set",
    onSome: () => `localhost, IP addresses and the name in ${PUBLIC_NAME}`,
  });
  // The names are the operator's network's: in annotations, which a diagnostics zip leaves out.
  const annotations = (name: string) => ({
    [REFUSED_NAME]: name,
    ...Option.match(publicName, {
      onNone: () => ({}),
      onSome: (each) => ({ [PUBLIC_NAME]: each }),
    }),
  });
  return (host: string | undefined) =>
    Effect.gen(function* () {
      const name = requestedName(host);
      if (!(yield* refused.record(name))) return;
      // A tailnet name is answered once Tailscale serves the bots under it, not through publicOrigin.
      const fix = name.endsWith(".ts.net")
        ? "If Tailscale serves it, `j3-bots tailscale status` says whether the route is this server's"
        : "If a proxy or tunnel serves it at that name, set publicOrigin to that address";
      yield* Effect.logWarning(
        `Refused a plain-HTTP request for the name in ${REFUSED_NAME} (403). Over plain HTTP this server answers ${answered}. ${fix}; otherwise open it at localhost or at the address \`j3-bots pair\` prints. Further refusals of this name are not logged.`,
      ).pipe(Effect.annotateLogs(annotations(name)));
    });
};

/**
 * What every request on the client listener passes before it is routed, the
 * RPC socket's upgrade included.
 *
 * Over plain HTTP, its `Host` must be one no web page can rebind to this
 * machine (`isServedHost`), or the machine's tailnet name on a request that
 * came from loopback, as Tailscale passes it on (`Tailscale.answers`), or it
 * is answered 403, with a line that says why
 * (`hostRefused`), and the name is logged (`refusedNameLogger`). Over HTTPS the browser
 * already refuses a name the certificate does not cover, and a proxy in front
 * may put any name there, so `Host` is not checked.
 *
 * Then CORS for the desktop app, whose pages call the server from their own
 * origin (`DESKTOP_APP_ORIGINS`), and only for requests from those origins:
 * any other request, a preflight included, is answered as if there were no
 * CORS, so a web page elsewhere still cannot read an answer. The credential is
 * a bearer header, never a cookie, so credentialed CORS is never allowed.
 *
 * Both are one middleware, so the `Host` check always comes first.
 */
const clientGate = HttpRouter.middleware(
  Effect.gen(function* () {
    const { tls, publicOrigin } = yield* ServerConfig;
    const checksHost = Option.isNone(tls);
    const logRefusedName = refusedNameLogger(publicOrigin, yield* RefusedNames);
    const tailscale = yield* Tailscale;
    return (httpApp) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const host = request.headers["host"];
        if (
          checksHost &&
          !isServedHost(host, publicOrigin) &&
          !(yield* tailscale.answers(host, request.peerAddress))
        ) {
          yield* logRefusedName(host);
          return hostRefused;
        }
        return yield* isDesktopOrigin(request.headers["origin"]) ? cors(httpApp) : httpApp;
      });
  }),
  { global: true },
);

/** The routes outside the RPC socket. */
export const routes = Layer.mergeAll(
  clientGate,
  durableAnswers([HTTP_PATHS.socketTicket, HTTP_PATHS.telegramMiniApp, DIAGNOSTICS_HTTP_PATH]),
  health,
  serverInfo,
  socketTicket,
  pair,
  upload,
  download,
  preview,
  beginRecording,
  recordingStatus,
  recordingPiece,
  cancelRecording,
  workImage,
  themeBackground,
  phoneFace,
  diagnostics,
  Webhook.route,
  EventWebhook.route,
  UpdateRoutes.routes,
  OAuthCallback.route,
  OAuthClientMetadata.route,
);

/**
 * Every route, the RPC, media, voice, phone, computer, screen and Mini App sockets and the web
 * client: what clients are served.
 */
export const app = Layer.mergeAll(
  routes,
  RpcSocket.layer(J3Rpcs, Rpc.handlers),
  MiniAppSocket.routes,
  MediaSocket.route,
  HostSocket.route,
  SignInLinkSocket.route,
  VoiceSocket.route,
  LinkSocket.route,
  ComputerLinkSocket.route,
  ScreenLinkSocket.route,
  WebClient.layer,
);

/**
 * The paths that hold a credential, as the request log shows them: a
 * webhook's secret and a sign-in's code and `state` are left out.
 */
const redactPath = (path: string) =>
  Option.orElse(Webhook.redactPath(path), () => OAuthCallback.redactPath(path));

/**
 * `app` on `server`, with every credential a path holds left out of the
 * request log and of any trace (`Ports.serve`).
 */
export const serve = <S, SE, SR>(
  server: Layer.Layer<S, SE, SR>,
  options: { readonly logAddress: boolean },
) => Ports.serve(app, server, { ...options, redactPath });
