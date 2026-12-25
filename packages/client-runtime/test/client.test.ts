// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AskedPage,
  BotId,
  BrowserTabRef,
  CommandId,
  DeviceId,
  DIAGNOSTICS_API_VERSION,
  DeviceToken,
  type Entry,
  EntryId,
  type QuestionEntry,
  type AppTarget,
  type EntryTarget,
  HTTP_PATHS,
  type RosterItem,
  J3Rpcs,
  MemoryPath,
  ModelId,
  MAX_ATTACHMENT_NAME_LENGTH,
  MAX_ATTACHMENT_SIZE,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_INLINE_IMAGE_SIZE,
  MAX_INLINE_IMAGES_SIZE,
  MAX_MESSAGE_LENGTH,
  RECORDING_CHUNK_SIZE,
  Conflict,
  Invalid,
  NotFound,
  type Pins,
  PROTOCOL_VERSION,
  ProviderId,
  ReactionEmoji,
  RoomId,
  ServerInfo,
  ThemeId,
  MAX_USAGE_TURNS,
  USAGE_PERIOD,
  type VoiceSettingsChange,
} from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ClientRuntime from "../src/client.ts";
import {
  Connection,
  type ConnectionState,
  type ReconnectSettings,
} from "../src/connection/Connection.ts";
import { AttachmentUnavailable, Files } from "../src/files/Files.ts";
import { Actions, cardAction, refusedWith } from "../src/intents/Actions.ts";
import {
  type ClientStorage,
  CredentialStore,
  type DeviceCredential,
  type LocalTable,
} from "../src/ports.ts";
import { FILE_MARK } from "../src/files/placed.ts";
import {
  passageOf,
  type QuotableMessage,
  replyTo,
  withComment,
} from "../src/presentation/quotes.ts";
import { waitFor } from "../src/Store.ts";
import {
  type CardAnswer,
  type ConversationItem,
  type ConversationState,
  Conversations,
  messageStatus,
  RECENT_CONVERSATIONS,
} from "../src/stores/Conversations.ts";
import { targetKey } from "../src/presentation/targetKey.ts";
import { Details, memorySaveKey } from "../src/stores/Details.ts";
import { Devices } from "../src/stores/Devices.ts";
import { type DraftFile, Drafts, type WindowContext } from "../src/stores/Drafts.ts";
import { Presence } from "../src/stores/Presence.ts";
import { Roster } from "../src/stores/Roster.ts";
import {
  CACHE_SIZE,
  CACHED_CONVERSATIONS,
  LocalCache,
  overflow,
} from "../src/stores/LocalCache.ts";
import type { Synced } from "../src/stores/synced.ts";
import { type Look, Themes } from "../src/stores/Themes.ts";
import { BotApps } from "../src/stores/BotApps.ts";
import { Settings } from "../src/stores/Settings.ts";
import { UsageData } from "../src/stores/UsageData.ts";
import { USAGE_PAGE, Usage } from "../src/stores/Usage.ts";
import { SignOut } from "../src/intents/SignOut.ts";
import * as TestPlatform from "./platform.ts";

// The real server's routes, socket and handlers, over the in-memory engine and
// a temporary database. The taps below wrap a few of its handlers, so a test
// can watch a call, hold it or refuse it at an exact point; the server's own
// handler still answers every call a tap lets through.

/** A view a socket reported, with the device the socket belongs to. */
interface ReportedView {
  readonly device: DeviceId;
  readonly target: EntryTarget | null;
}

/** What the taps record, and a gate that holds calls until the test opens it. */
class Taps extends Context.Service<
  Taps,
  {
    readonly gate: Latch.Latch;
    /** Every `message.send` the server received, by command id, as it arrives. */
    readonly sends: Queue.Queue<CommandId>;
    /** Every `card.answer` the server received. */
    readonly answers: Queue.Queue<CommandId>;
    /** The entry each `message.send` command made, on any socket. */
    readonly applied: Map<CommandId, EntryId>;
    /** Texts `message.send` refuses, as the server refuses a message to a bot it no longer has. */
    readonly refusing: Set<string>;
    /** Every view a socket reported, with the device the socket belongs to. */
    readonly views: Queue.Queue<ReportedView>;
    /** The moment the server read the turns at, in its last answer to `usage.turns`. */
    readonly turnsRead: { at: DateTime.Utc | null };
    /** How many of the next `usage.turns` reads fail, as the server fails one that breaks. */
    readonly failingReads: { count: number };
    /** How many of the next `usage.turns` reads never answer. */
    readonly silentReads: { count: number };
    /** How many of the next `bot.freshStart` calls fail, as the server fails one that breaks. */
    readonly failingFreshStarts: { count: number };
    /** Every `message.react` the server received, its emoji, as it arrives. */
    readonly reacts: Queue.Queue<ReactionEmoji | null>;
    /** How many of the next `message.react` calls never answer. */
    readonly silentReacts: { count: number };
    /**
     * Whether the roster answers as a server from before conversation
     * mentions, quotes, their comments, screen recordings and themes does,
     * its snapshot without `conversationMentions`, `quotes`, `quoteComments`,
     * `screenRecordings` and `themes`.
     */
    readonly olderRoster: { value: boolean };
    /**
     * How each roster subscription started, in order: with a snapshot, or
     * resumed, and the items the first frame carried.
     */
    readonly rosterStarts: Array<{
      readonly tag: "snapshot" | "resumed";
      readonly items: ReadonlyArray<RosterItem>;
    }>;
    /** How many times a client subscribed to the themes. */
    readonly themeSubscribes: { count: number };
    /**
     * While true, no library the server publishes reaches a client, as when
     * each is read after a later change has committed.
     */
    readonly heldLibraries: { value: boolean };
    /** How many times a client subscribed to the bot apps' library. */
    readonly appSubscribes: { count: number };
    /**
     * A strip another device makes the Pinned strip just before the next
     * `pins.arrange` is applied, so that one was made from a version gone by.
     */
    readonly pinsFirst: { order: Pins | null };
    /** Whether `bot.delete` is refused, as while the engine does not answer. */
    readonly refusingDeletes: { value: boolean };
  }
>()("@j3-bots/client-runtime/test/client.test/Taps") {}

const taps = Layer.effect(
  Taps,
  Effect.gen(function* () {
    return Taps.of({
      gate: yield* Latch.make(true),
      sends: yield* Queue.unbounded<CommandId>(),
      answers: yield* Queue.unbounded<CommandId>(),
      applied: new Map(),
      refusing: new Set(),
      views: yield* Queue.unbounded<ReportedView>(),
      turnsRead: { at: null },
      failingReads: { count: 0 },
      silentReads: { count: 0 },
      failingFreshStarts: { count: 0 },
      reacts: yield* Queue.unbounded<ReactionEmoji | null>(),
      silentReacts: { count: 0 },
      olderRoster: { value: false },
      rosterStarts: [],
      themeSubscribes: { count: 0 },
      heldLibraries: { value: false },
      appSubscribes: { count: 0 },
      pinsFirst: { order: null },
      refusingDeletes: { value: false },
    });
  }),
);

/** Whether a handler gave its reply for later, as a handler may. */
const isLater = <A, E>(answer: A | Deferred.Deferred<A, E>): answer is Deferred.Deferred<A, E> =>
  Deferred.isDeferred(answer);

/** What a handler answered: its reply, now or once it gives it. */
const replied = <A, E>(answer: A | Deferred.Deferred<A, E>): Effect.Effect<A, E> =>
  isLater(answer) ? Deferred.await(answer) : Effect.succeed(answer);

const tapped = Layer.mergeAll(
  J3Rpcs.toLayerHandler(
    "message.send",
    Effect.gen(function* () {
      const { gate, sends, applied, refusing } = yield* Taps;
      const send = yield* J3Rpcs.accessHandler("message.send");
      return (input, options) =>
        Effect.gen(function* () {
          yield* Queue.offer(sends, input.commandId);
          yield* gate.await;
          if (refusing.has(input.text)) return yield* new NotFound({ resource: "bot" });
          const entryId = yield* send(input, options).pipe(Effect.flatMap(replied));
          applied.set(input.commandId, entryId);
          return entryId;
        });
    }),
  ),
  J3Rpcs.toLayerHandler(
    "card.answer",
    Effect.gen(function* () {
      const { gate, answers } = yield* Taps;
      const answer = yield* J3Rpcs.accessHandler("card.answer");
      return (input, options) =>
        Queue.offer(answers, input.commandId).pipe(
          Effect.andThen(gate.await),
          Effect.andThen(answer(input, options)),
        );
    }),
  ),
  J3Rpcs.toLayerHandler(
    "client.view",
    Effect.gen(function* () {
      const { views } = yield* Taps;
      const device = yield* Server.CurrentDevice;
      const view = yield* J3Rpcs.accessHandler("client.view");
      return (input, options) =>
        Queue.offer(views, { device: device.id, target: input.target }).pipe(
          Effect.andThen(view(input, options)),
        );
    }),
  ),
  J3Rpcs.toLayerHandler(
    "usage.turns",
    Effect.gen(function* () {
      const { turnsRead, failingReads, silentReads } = yield* Taps;
      const read = yield* J3Rpcs.accessHandler("usage.turns");
      return (input, options) =>
        Effect.suspend(() => {
          if (failingReads.count > 0) {
            failingReads.count -= 1;
            return Effect.die("The turns could not be read");
          }
          if (silentReads.count > 0) {
            silentReads.count -= 1;
            return Effect.never;
          }
          return Effect.gen(function* () {
            const turns = yield* read(input, options).pipe(Effect.flatMap(replied));
            turnsRead.at = turns.readAt;
            return turns;
          });
        });
    }),
  ),
  J3Rpcs.toLayerHandler(
    "message.react",
    Effect.gen(function* () {
      const { reacts, silentReacts } = yield* Taps;
      const react = yield* J3Rpcs.accessHandler("message.react");
      return (input, options) =>
        Queue.offer(reacts, input.emoji).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              if (silentReacts.count === 0) return react(input, options);
              silentReacts.count -= 1;
              return Effect.never;
            }),
          ),
        );
    }),
  ),
  J3Rpcs.toLayerHandler(
    "themes.subscribe",
    Effect.gen(function* () {
      const { themeSubscribes, heldLibraries } = yield* Taps;
      const subscribe = yield* J3Rpcs.accessHandler("themes.subscribe");
      return (input, options) => {
        themeSubscribes.count += 1;
        const libraries = subscribe(input, options);
        return (
          Stream.isStream(libraries)
            ? libraries
            : Stream.unwrap(Effect.map(libraries, Stream.fromQueue))
        ).pipe(Stream.filter(() => !heldLibraries.value));
      };
    }),
  ),
  J3Rpcs.toLayerHandler(
    "apps.subscribe",
    Effect.gen(function* () {
      const { appSubscribes } = yield* Taps;
      const subscribe = yield* J3Rpcs.accessHandler("apps.subscribe");
      return (input, options) => {
        appSubscribes.count += 1;
        return subscribe(input, options);
      };
    }),
  ),
  J3Rpcs.toLayerHandler(
    "roster.subscribe",
    Effect.gen(function* () {
      const { olderRoster, rosterStarts } = yield* Taps;
      const subscribe = yield* J3Rpcs.accessHandler("roster.subscribe");
      return (input, options) => {
        // An older server takes no payload, and sends no version.
        const older = olderRoster.value;
        const frames = subscribe(older ? null : input, options);
        let first = true;
        return (
          Stream.isStream(frames) ? frames : Stream.unwrap(Effect.map(frames, Stream.fromQueue))
        ).pipe(
          Stream.map((frame) => {
            if (first && frame._tag !== "changed") {
              rosterStarts.push({
                tag: frame._tag,
                items: frame._tag === "snapshot" ? frame.items : frame.upsert,
              });
            }
            first = false;
            if (!older || frame._tag === "resumed") return frame;
            if (frame._tag === "changed") {
              const { version: _version, ...unversioned } = frame;
              return unversioned;
            }
            const {
              conversationMentions: _,
              quotes: _quotes,
              quoteComments: _comments,
              screenRecordings: _recordings,
              themes: _themes,
              version: _version,
              ...olderSnapshot
            } = frame;
            return olderSnapshot;
          }),
        );
      };
    }),
  ),
  J3Rpcs.toLayerHandler(
    "pins.arrange",
    Effect.gen(function* () {
      const { pinsFirst } = yield* Taps;
      const arrange = yield* J3Rpcs.accessHandler("pins.arrange");
      return (input, options) =>
        Effect.gen(function* () {
          const { order } = pinsFirst;
          if (order !== null) {
            pinsFirst.order = null;
            const first = { ...input, commandId: CommandId.make("elsewhere-pins"), pins: order };
            yield* arrange(first, options).pipe(Effect.flatMap(replied));
          }
          return yield* arrange(input, options).pipe(Effect.flatMap(replied));
        });
    }),
  ),
  J3Rpcs.toLayerHandler(
    "bot.delete",
    Effect.gen(function* () {
      const { refusingDeletes } = yield* Taps;
      const remove = yield* J3Rpcs.accessHandler("bot.delete");
      return (input, options) =>
        Effect.suspend(() =>
          refusingDeletes.value
            ? Effect.fail(new Conflict({ reason: "engine-unavailable" }))
            : remove(input, options).pipe(Effect.flatMap(replied)),
        );
    }),
  ),
  J3Rpcs.toLayerHandler(
    "bot.freshStart",
    Effect.gen(function* () {
      const { failingFreshStarts } = yield* Taps;
      const freshStart = yield* J3Rpcs.accessHandler("bot.freshStart");
      return (input, options) =>
        Effect.suspend(() => {
          if (failingFreshStarts.count === 0) return freshStart(input, options);
          failingFreshStarts.count -= 1;
          return Effect.die("The fresh start broke");
        });
    }),
  ),
);

const server = Server.layer(tapped).pipe(Layer.provideMerge(taps));

/**
 * A fresh client of the test server, with `stored` as its saved credential.
 * Two clients on one `device` are one device before and after a reload, or
 * two tabs of one browser. Each builds every service of its own, as a tab does.
 */
const client = (
  stored: Option.Option<DeviceCredential> = Option.none(),
  device = TestPlatform.makeDevice(),
  http?: Layer.Layer<HttpClient.HttpClient>,
  reconnect?: Partial<ReconnectSettings>,
) =>
  Layer.unwrap(
    Effect.map(Server.origin, (origin) =>
      Layer.fresh(
        ClientRuntime.layer.pipe(
          Layer.provideMerge(TestPlatform.layer(origin, stored, device, http, reconnect)),
        ),
      ),
    ),
  );

/** A reaction, as the server takes one. */
const emoji = Schema.decodeSync(ReactionEmoji);

/** For a test of a request that never answers: it gives up soon. */
const SHORT_TIMEOUT: Partial<ReconnectSettings> = { requestTimeout: Duration.seconds(1) };

/**
 * A reverse proxy in front of the server whose own login has expired: it
 * answers the ticket route with its sign-in page, as a 401.
 */
const proxyLoginExpired = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const server = yield* HttpClient.HttpClient;
    return HttpClient.make((request, url) =>
      url.pathname === HTTP_PATHS.socketTicket
        ? Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response("<html>Sign in to continue</html>", {
                status: 401,
                headers: { "content-type": "text/html" },
              }),
            ),
          )
        : server.execute(request),
    );
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

const encodeServerInfo = Schema.encodeSync(Schema.toCodecJson(ServerInfo));

/** The release a server of another protocol says it runs. */
const OTHER_RELEASE = "9.8.7";

/**
 * The server as a release of protocol `version` would answer the server
 * check, as one built before or after this client: all else is this server's.
 */

const speakingProtocol = (version: number) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const server = yield* HttpClient.HttpClient;
      return HttpClient.make((request, url) =>
        url.pathname === HTTP_PATHS.server
          ? server.execute(request).pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(ServerInfo)),
              Effect.orDie,
              Effect.map((info) =>
                HttpClientResponse.fromWeb(
                  request,
                  Response.json(
                    encodeServerInfo({ ...info, protocolVersion: version, version: OTHER_RELEASE }),
                  ),
                ),
              ),
            )
          : server.execute(request),
      );
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * Something between the client and the server that takes the first `times`
 * requests to `path` and never answers them, and passes the rest on.
 */
const neverAnswers = (path: string, times = Number.POSITIVE_INFINITY) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const server = yield* HttpClient.HttpClient;
      let held = 0;
      return HttpClient.make((request, url) => {
        if (url.pathname !== path || held >= times) return server.execute(request);
        held += 1;
        return Effect.never;
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** Something between the client and the server that holds each request to `path` while `open` is closed. */
const heldAt = (path: string, open: Latch.Latch) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const server = yield* HttpClient.HttpClient;
      return HttpClient.make((request, url) =>
        url.pathname === path
          ? open.await.pipe(Effect.andThen(server.execute(request)))
          : server.execute(request),
      );
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * A reverse proxy in front of uploads whose own login has expired: it answers
 * the first with its sign-in page, as a 401, sends the second to that page,
 * which answers it from another address, and passes the rest on.
 */
const uploadsBehindProxyLogin = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const server = yield* HttpClient.HttpClient;
    let seen = 0;
    return HttpClient.make((request, url) => {
      if (url.pathname !== HTTP_PATHS.attachments) return server.execute(request);
      seen += 1;
      if (seen === 1) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response("<html>Sign in to continue</html>", {
              status: 401,
              headers: { "content-type": "text/html" },
            }),
          ),
        );
      }
      if (seen === 2) {
        return server.execute(HttpClientRequest.get(new URL(HTTP_PATHS.server, url).toString()));
      }
      return server.execute(request);
    });
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * A server whose attachments folder was linked out of its private data: it
 * answers every upload with `Conflict("private-location")`. Counts the
 * uploads it refused.
 */
const uploadsInPrivateLocation = (refused: { count: number }) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const server = yield* HttpClient.HttpClient;
      return HttpClient.make((request, url) => {
        if (url.pathname !== HTTP_PATHS.attachments) return server.execute(request);
        refused.count += 1;
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ _tag: "Conflict", reason: "private-location" }, { status: 409 }),
          ),
        );
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * Something between the client and the server that answers the first upload
 * with a failure the next attempt may not meet, once `open` opens, and passes
 * the rest on. Records the bearer of every upload.
 */
const uploadsFailingOnce = (open: Latch.Latch, bearers: Array<string>) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const server = yield* HttpClient.HttpClient;
      return HttpClient.make((request, url) => {
        if (url.pathname !== HTTP_PATHS.attachments) return server.execute(request);
        bearers.push(request.headers["authorization"] ?? "");
        if (bearers.length > 1) return server.execute(request);
        return open.await.pipe(
          Effect.as(HttpClientResponse.fromWeb(request, new Response(null, { status: 503 }))),
        );
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** Whether `request` sends a piece of a recording upload. */
const isRecordingPiece = (request: HttpClientRequest.HttpClientRequest, url: URL) =>
  request.method === "PUT" && url.pathname.startsWith(`${HTTP_PATHS.recordingUploads}/`);

/**
 * Something between the client and the server that passes the first piece of
 * a recording on to the server and loses its answer, as a dropped connection
 * would, then passes the rest on. Records the offset of every piece sent.
 */
const recordingAnswerLostOnce = (offsets: Array<string>) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const server = yield* HttpClient.HttpClient;
      return HttpClient.make((request, url) => {
        if (!isRecordingPiece(request, url)) return server.execute(request);
        offsets.push(url.searchParams.get("offset") ?? "");
        if (offsets.length > 1) return server.execute(request);
        return server.execute(request).pipe(
          Effect.flatMap((response) => response.text),
          Effect.as(HttpClientResponse.fromWeb(request, new Response(null, { status: 503 }))),
        );
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * A server that forgot the first recording upload begun through it, as it
 * forgets one left alone for a day: it answers that upload's first piece
 * with 404. Counts the uploads begun.
 */
const recordingForgottenOnce = (begun: { count: number }) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const server = yield* HttpClient.HttpClient;
      let forgotten = false;
      return HttpClient.make((request, url) => {
        if (request.method === "POST" && url.pathname === HTTP_PATHS.recordingUploads) {
          begun.count += 1;
        }
        if (!isRecordingPiece(request, url) || forgotten) return server.execute(request);
        forgotten = true;
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, new Response(null, { status: 404 })),
        );
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** Something between the client and the server that holds every piece of a recording while `open` is closed. */
const recordingPiecesHeld = (open: Latch.Latch) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const server = yield* HttpClient.HttpClient;
      return HttpClient.make((request, url) =>
        isRecordingPiece(request, url)
          ? open.await.pipe(Effect.andThen(server.execute(request)))
          : server.execute(request),
      );
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** A server that refuses every recording as larger than it takes. */
const recordingsTooLarge = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const server = yield* HttpClient.HttpClient;
    return HttpClient.make((request, url) =>
      request.method === "POST" && url.pathname === HTTP_PATHS.recordingUploads
        ? Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 413 })))
        : server.execute(request),
    );
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * A recording of `size` bytes, as the platform hands one over: bytes that end
 * as a zip does, read a piece at a time, counting each time it is let go.
 */
const recordingOf = (size: number, released: { count: number }) => {
  const bytes = new Uint8Array(size);
  for (let at = 0; at < size - 22; at++) bytes[at] = (at * 7) % 251;
  bytes.set([0x50, 0x4b, 0x05, 0x06], size - 22);
  return {
    bytes,
    recording: {
      name: "screen.zip",
      size,
      // As the desktop app reads it: an empty range is no range.
      read: (start: number, end: number) =>
        Promise.resolve(start < end ? bytes.slice(start, end) : null),
      release: () => {
        released.count += 1;
      },
    },
  };
};

/** The one file of the draft for `target`, once it has stopped uploading. */
const settledFile = (target: EntryTarget) =>
  Effect.gen(function* () {
    const drafts = yield* Drafts;
    const state = yield* waitFor(drafts.state, (state) =>
      (state.get(targetKey(target))?.files ?? []).some((file) => file._tag !== "uploading"),
    );
    const [file] = state.get(targetKey(target))?.files ?? [];
    assert.isDefined(file);
    return file;
  });

const problemOf = (file: DraftFile) => (file._tag === "failed" ? file.problem : file._tag);

/** The credential the client saved, for the same device's next launch. */
const savedCredential = Effect.gen(function* () {
  return yield* (yield* CredentialStore).load;
});

/** Polls the device's storage until `table`'s record for `key` passes `check`. */
const whenStored = (
  storage: ClientStorage["Service"],
  table: LocalTable,
  key: string,
  check: (record: string | undefined) => boolean,
) =>
  storage.readAll(table).pipe(
    Effect.orDie,
    Effect.repeat({
      until: (records) => check(records.get(key)),
      schedule: Schedule.spaced("5 millis"),
    }),
  );

const present = (record: string | undefined) => record !== undefined;

const decodeOutboxRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ _tag: Schema.String })),
);
/** Whether an outbox record holds a message still to send, rather than what became of one. */
const pending = (record: string | undefined) =>
  record !== undefined &&
  Option.exists(decodeOutboxRecord(record), ({ _tag }) => _tag === "message");
const sent = (record: string | undefined) => !pending(record);
/** The command ids of the messages the device keeps to send. */
const unsent = (storage: ClientStorage["Service"]) =>
  storage.readAll("outbox").pipe(
    Effect.orDie,
    Effect.map((records) =>
      [...records].flatMap(([commandId, record]) => (pending(record) ? [commandId] : [])),
    ),
  );
const holds = (text: string) => (record: string | undefined) => record?.includes(text) === true;

const decodeDraftRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ text: Schema.String, files: Schema.Array(Schema.Unknown) }),
  ),
);
/** Whether a draft record holds no draft: there is none, or it was emptied or sent. */
const noDraft = (record: string | undefined) =>
  record === undefined ||
  Option.exists(
    decodeDraftRecord(record),
    (draft) => draft.text === "" && draft.files.length === 0,
  );

const isConnected = (state: ConnectionState) => state._tag === "connected";

/** Pairs the client with a code from the server, typed the way a person might. */
const pairAndConnect = Effect.gen(function* () {
  const { code } = yield* (yield* Server.Devices).startPairing;
  const connection = yield* Connection;
  yield* connection.pair({
    code: `${code.slice(0, 5).toLowerCase()}-${code.slice(5)}`,
    deviceName: "Test client",
  });
  yield* waitFor(connection.state, isConnected);
});

/** A bot, created through the client's typed RPC client. */
const createBot = (name: string) =>
  Effect.gen(function* () {
    const connection = yield* Connection;
    const commandId = yield* (yield* Actions).commandId;
    const bot = yield* connection.call((rpc) => rpc["bot.create"]({ commandId, name }));
    return bot.id;
  });

/**
 * How the server would tell the device of `entry` in `target` now: on the
 * socket it has open (`live`), with a push, since it has none (`push`), or not
 * at all.
 */
const reachedBy = (deviceId: DeviceId, target: AppTarget, entry: Entry) =>
  Effect.gen(function* () {
    const recipients = yield* (yield* Server.Presence).recipients(target, entry);
    if (recipients?.live.includes(deviceId)) return "live";
    if (recipients?.phones.includes(deviceId)) return "phone";
    return "none";
  });

/**
 * How many turns the server holds of the day, once each of `bots` ran its
 * first: the one the engine runs for a new bot.
 */
const firstTurnsRan = (bots: ReadonlyArray<BotId>) =>
  Effect.gen(function* () {
    yield* Effect.forEach(bots, Server.turnRecorded, { discard: true });
    const { turns } = yield* (yield* Server.Usage).turns({ period: USAGE_PERIOD, limit: 10_000 });
    return turns.length;
  });

/**
 * Turns of a new bot, as the server records them: `count`, one a minute back
 * from now, and with `dayBefore` one more from the day before. Returns how
 * many turns of the day the server then holds: those, and the first turn of
 * the new bot and of each of `others`.
 */
const setTurns = (count: number, dayBefore = false, others: ReadonlyArray<BotId> = []) =>
  Effect.gen(function* () {
    const botId = yield* createBot("Ana");
    const ran = yield* firstTurnsRan([botId, ...others]);
    const now = yield* DateTime.now;
    const minutesAgo = (minutes: number) => DateTime.subtract(now, { minutes });
    yield* Server.pastTurns(
      botId,
      ProviderId.make("claude"),
      Arr.appendAll(
        Arr.makeBy(count, (index) => minutesAgo(index + 1)),
        dayBefore ? [minutesAgo(25 * 60)] : [],
      ),
    );
    return ran + count;
  });

/** A room of `members`, created through the client's typed RPC client. */
const createRoom = (name: string, members: ReadonlyArray<BotId>) =>
  Effect.gen(function* () {
    const connection = yield* Connection;
    const commandId = yield* (yield* Actions).commandId;
    const room = yield* connection.call((rpc) => rpc["room.create"]({ commandId, name, members }));
    return { _tag: "room", roomId: room.id } satisfies EntryTarget;
  });

/**
 * Runs `effect` against a server of its own, whose turns are only those its
 * test records and runs: no bot of an earlier test holds one of the turns
 * that may run at once, or counts among the day's.
 */
const onItsOwnServer = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(Layer.fresh(server)));

const botSays = (botId: BotId, text: string) =>
  Effect.gen(function* () {
    const entries = yield* Server.Entries;
    return yield* entries.append({
      target: { _tag: "conversation", botId },
      entry: {
        _tag: "message",
        author: { _tag: "bot", botId },
        text,
        attachments: [],
        mentions: { _tag: "bots", ids: [] },
        delivery: { _tag: "delivered" },
        commandId: null,
      },
    });
  });

const entryIds = (state: ConversationState) =>
  state.items.flatMap((item) => (item._tag === "outgoing" ? [] : [item.id]));

const outgoingIn = (state: ConversationState) =>
  state.items.flatMap((item) => (item._tag === "outgoing" ? [item] : []));

/** The platform reports the network gone, and the client follows. */
const goOffline = Effect.gen(function* () {
  yield* (yield* TestPlatform.TestNetwork).set("offline");
  yield* waitFor((yield* Connection).state, (state) => state._tag === "offline");
});

/** A paired device with one bot, from a client that has closed since. */
const pairedDevice = (botName: string, options?: Parameters<typeof TestPlatform.makeDevice>[0]) =>
  Effect.gen(function* () {
    const device = TestPlatform.makeDevice(options);
    const first = yield* Effect.gen(function* () {
      yield* pairAndConnect;
      return { botId: yield* createBot(botName), credential: yield* savedCredential };
    }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
    const target: EntryTarget = { _tag: "conversation", botId: first.botId };
    return { device, target, botId: first.botId, credential: first.credential };
  });

/** Runs `effect` with a wall clock that stands still, and timers that run as usual. */
const atOneInstant = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const live = yield* Clock.Clock;
    const at = live.currentTimeMillisUnsafe();
    const stopped: Clock.Clock = {
      currentTimeMillisUnsafe: () => at,
      currentTimeMillis: Effect.succeed(at),
      currentTimeNanosUnsafe: () => BigInt(at) * 1_000_000n,
      currentTimeNanos: Effect.succeed(BigInt(at) * 1_000_000n),
      monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: live.monotonicTimeNanos,
      sleep: (duration) => live.sleep(duration),
    };
    return yield* effect.pipe(Effect.provideService(Clock.Clock, stopped));
  });

/** A question card the bot raises in the turn it runs, to pick "A" or "B". */
const botAsks = (botId: BotId) => Server.botAsks(botId, "Which one?", ["A", "B"]);

/** The answer that picks the option labelled `label` on a card of `botAsks`. */
const picking = (card: QuestionEntry, label: string) =>
  Effect.gen(function* () {
    const [question] = card.questions;
    const option = question?.options.find((candidate) => candidate.label === label);
    if (question === undefined || option === undefined) {
      return yield* Effect.die(`The card has no option ${label}`);
    }
    return {
      _tag: "question",
      answers: { [question.id]: { optionIds: [option.id], text: null } },
    } satisfies CardAnswer;
  });

/** What a test drives of one device's open client. */
const deviceClient = Effect.gen(function* () {
  const connection = yield* Connection;
  yield* waitFor(connection.state, isConnected);
  return {
    connection,
    deviceId: yield* connection.deviceId,
    conversations: yield* Conversations,
    drafts: yield* Drafts,
    devices: yield* Devices,
    themes: yield* Themes,
    network: yield* TestPlatform.TestNetwork,
  };
});

interface OnDevice extends Effect.Success<typeof deviceClient> {
  readonly storage: TestPlatform.TestDevice["storage"];
}

/**
 * Runs `use` with two devices, A and B, each paired on its own and each with
 * a client open and connected, and a bot both talk to. B's client closes
 * first, while A's is still open. Once both have closed, what the taps
 * received from them is not left for the next test.
 */
const acrossDevices = <A, E, R>(
  use: (a: OnDevice, b: OnDevice, botId: BotId) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const first = yield* pairedDevice("Shared");
    const second = TestPlatform.makeDevice();
    const secondCredential = yield* Effect.gen(function* () {
      yield* pairAndConnect;
      return yield* savedCredential;
    }).pipe(Effect.scoped, Effect.provide(client(Option.none(), second)));

    return yield* Effect.gen(function* () {
      const a: OnDevice = { ...(yield* deviceClient), storage: first.device.storage };
      return yield* Effect.gen(function* () {
        const b: OnDevice = { ...(yield* deviceClient), storage: second.storage };
        return yield* use(a, b, first.botId);
      }).pipe(Effect.scoped, Effect.provide(client(secondCredential, second)));
    }).pipe(
      Effect.scoped,
      Effect.provide(client(first.credential, first.device)),
      Effect.ensuring(
        Effect.gen(function* () {
          const { sends, answers } = yield* Taps;
          yield* Queue.clear(sends);
          yield* Queue.clear(answers);
        }),
      ),
    );
  });

it.layer(server, { excludeTestServices: true })("client runtime", (it) => {
  it.effect("pairs with a code typed in any case, then connects", () =>
    Effect.gen(function* () {
      const connection = yield* Connection;
      assert.deepStrictEqual(
        (yield* waitFor(connection.state, (state) => state._tag === "unpaired"))._tag,
        "unpaired",
      );

      yield* pairAndConnect;

      const stored = yield* (yield* CredentialStore).load;
      assert.isTrue(Option.isSome(stored));
      const devices = yield* waitFor((yield* Devices).state, (state) => state._tag === "ready");
      const current =
        devices._tag === "ready" ? devices.value.find((device) => device.current) : null;
      assert.strictEqual(current?.name, "Test client");
    }).pipe(Effect.provide(client())),
  );

  it.effect("downloads the server's diagnostics zip while the server says it makes one", () =>
    Effect.gen(function* () {
      const connection = yield* Connection;
      assert.strictEqual(connection.server.get(), null);
      yield* pairAndConnect;
      assert.strictEqual(connection.server.get()?.diagnostics, DIAGNOSTICS_API_VERSION);

      const zip = yield* (yield* Files).diagnostics({ surface: "web", version: null, os: "linux" });
      assert.strictEqual(zip.mediaType, "application/zip");
      // A zip starts with its first file's local header.
      assert.deepStrictEqual(Array.from(zip.bytes.subarray(0, 4)), [0x50, 0x4b, 0x03, 0x04]);

      // Signed out, the device is offered nothing of the server.
      assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });
      assert.strictEqual(yield* waitFor(connection.server, (info) => info === null), null);
    }).pipe(Effect.provide(client())),
  );

  it.effect(
    "reads the day's turns while held, a page more on demand, up to what one read takes",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        // More than one read takes within the day, and one turn from the day before.
        yield* setTurns(1_100, true);

        const view = yield* (yield* Usage).open;
        let state = yield* waitFor(view.state, (next) => next.read._tag === "ready");
        // The moment the server read them, not the client's.
        const { turnsRead } = yield* Taps;
        assert.isTrue(
          state.read._tag === "ready" &&
            turnsRead.at !== null &&
            DateTime.Equivalence(state.read.value.readAt, turnsRead.at),
        );
        const steps: Array<[number, boolean]> = [];
        while (state.read._tag === "ready") {
          steps.push([state.read.value.turns.length, state.read.value.canLoadMore]);
          if (!state.read.value.canLoadMore) break;
          yield* view.loadMore;
          state = yield* waitFor(view.state, (next) => !next.loadingMore);
        }
        assert.deepStrictEqual(steps, [
          [USAGE_PAGE, true],
          [2 * USAGE_PAGE, true],
          [3 * USAGE_PAGE, true],
          [4 * USAGE_PAGE, true],
          [MAX_USAGE_TURNS, false],
        ]);
        assert.isTrue(state.read._tag === "ready" && state.read.value.hasMore);
      }).pipe(Effect.scoped, Effect.provide(client()), onItsOwnServer),
  );

  it.effect("shows a read that gets no answer in time as failed, keeping the turns read", () =>
    Effect.gen(function* () {
      const { device, credential, botId } = yield* pairedDevice("Ana");
      yield* Effect.gen(function* () {
        yield* waitFor((yield* Connection).state, isConnected);
        const day = yield* setTurns(USAGE_PAGE + 50, false, [botId]);
        const view = yield* (yield* Usage).open;
        yield* waitFor(view.state, (state) => state.read._tag === "ready");

        (yield* Taps).silentReads.count = 1;
        yield* view.loadMore;
        const failed = yield* waitFor(view.state, (state) => state.failed);
        assert.deepStrictEqual(
          failed.read._tag === "ready" && [failed.read.value.turns.length, failed.loadingMore],
          [USAGE_PAGE, false],
        );

        yield* view.retry;
        const read = yield* waitFor(view.state, (state) => !state.loadingMore && !state.failed);
        assert.strictEqual(read.read._tag === "ready" && read.read.value.turns.length, day);
      }).pipe(Effect.scoped, Effect.provide(client(credential, device, undefined, SHORT_TIMEOUT)));
    }).pipe(onItsOwnServer),
  );

  it.effect(
    "shows a read whose answer the client cannot decode on an open socket as failed, keeping the turns read",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const network = yield* TestPlatform.TestNetwork;
        const day = yield* setTurns(USAGE_PAGE + 50);
        const view = yield* (yield* Usage).open;
        yield* waitFor(view.state, (state) => state.read._tag === "ready");

        yield* network.corruptReplies(true);
        yield* view.loadMore;
        const failed = yield* waitFor(view.state, (state) => state.failed);
        assert.deepStrictEqual(
          failed.read._tag === "ready" && [failed.read.value.turns.length, failed.loadingMore],
          [USAGE_PAGE, false],
        );

        yield* network.corruptReplies(false);
        yield* view.retry;
        const read = yield* waitFor(view.state, (state) => !state.loadingMore && !state.failed);
        assert.strictEqual(read.read._tag === "ready" && read.read.value.turns.length, day);
      }).pipe(Effect.scoped, Effect.provide(client()), onItsOwnServer),
  );

  it.effect("says the first read of the turns failed, and reads them on retry", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const day = yield* setTurns(3);
      (yield* Taps).failingReads.count = 1;

      const view = yield* (yield* Usage).open;
      const failed = yield* waitFor(view.state, (state) => state.failed);
      assert.strictEqual(failed.read._tag, "loading");

      yield* view.retry;
      const read = yield* waitFor(view.state, (state) => state.read._tag === "ready");
      assert.deepStrictEqual(
        read.read._tag === "ready" && [read.read.value.turns.length, read.failed],
        [day, false],
      );
    }).pipe(Effect.scoped, Effect.provide(client()), onItsOwnServer),
  );

  it.effect(
    "keeps the turns read when reading more fails, marks them stale offline, and reads more on the next socket",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const network = yield* TestPlatform.TestNetwork;
        // Fewer than a page more within the day, and one turn from the day before.
        const day = yield* setTurns(USAGE_PAGE + 50, true);
        const view = yield* (yield* Usage).open;
        yield* waitFor(view.state, (state) => state.read._tag === "ready");

        (yield* Taps).failingReads.count = 1;
        yield* view.loadMore;
        const failed = yield* waitFor(view.state, (state) => state.failed);
        assert.deepStrictEqual(
          failed.read._tag === "ready" && [failed.read.value.turns.length, failed.loadingMore],
          [USAGE_PAGE, false],
        );

        yield* network.set("offline");
        yield* network.dropSockets;
        const offline = yield* waitFor(
          view.state,
          (state) => state.read._tag === "ready" && state.read.stale,
        );
        assert.strictEqual(
          offline.read._tag === "ready" && offline.read.value.turns.length,
          USAGE_PAGE,
        );

        yield* network.set("online");
        const reread = yield* waitFor(
          view.state,
          (state) => state.read._tag === "ready" && !state.read.stale,
        );
        // The day's turns, all of them, and not the one before it.
        assert.deepStrictEqual(
          reread.read._tag === "ready" && [
            reread.read.value.turns.length,
            reread.read.value.hasMore,
            reread.read.value.canLoadMore,
            reread.failed,
          ],
          [day, false, false, false],
        );
      }).pipe(Effect.scoped, Effect.provide(client()), onItsOwnServer),
  );

  it.effect("keeps a credential it was given without a code, connects, and keeps it", () =>
    Effect.gen(function* () {
      // A credential the server issued to this device by another way than a code.
      const given = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return yield* savedCredential;
      }).pipe(Effect.scoped, Effect.provide(client()));
      if (Option.isNone(given)) return assert.fail("The pairing was not saved");

      yield* Effect.gen(function* () {
        const connection = yield* Connection;
        yield* waitFor(connection.state, (state) => state._tag === "unpaired");
        yield* connection.adopt(given.value);
        yield* waitFor(connection.state, isConnected);
        assert.strictEqual(yield* connection.deviceId, given.value.deviceId);
        const stored = yield* savedCredential;
        assert.isTrue(Option.isSome(stored) && stored.value.deviceId === given.value.deviceId);
      }).pipe(Effect.scoped, Effect.provide(client()));
    }),
  );

  it.effect("asks to pair again when the ticket route refuses the saved credential", () =>
    Effect.gen(function* () {
      const connection = yield* Connection;
      const refused = yield* waitFor(connection.state, (state) => state._tag === "unpaired");
      assert.deepStrictEqual(refused, { _tag: "unpaired", reason: "signed-out" });
      assert.isTrue(Option.isNone(yield* (yield* CredentialStore).load));

      yield* pairAndConnect;
    }).pipe(
      Effect.provide(
        client(
          Option.some({
            deviceId: DeviceId.make("never-paired"),
            token: Redacted.make(DeviceToken.make("a-token-this-server-never-issued-to-anyone")),
          }),
        ),
      ),
    ),
  );

  it.effect("stops and asks to pair again when the device is revoked", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const connection = yield* Connection;
      const stored = yield* (yield* CredentialStore).load;
      if (Option.isNone(stored)) return assert.fail("The pairing was not saved");

      yield* (yield* Server.DeviceAuth).revoke(stored.value.deviceId);

      const revoked = yield* waitFor(connection.state, (state) => state._tag === "unpaired");
      assert.deepStrictEqual(revoked, { _tag: "unpaired", reason: "signed-out" });
      assert.isTrue(Option.isNone(yield* (yield* CredentialStore).load));
      const refused = yield* connection.call((rpc) => rpc["settings.get"]()).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "NotPaired");
    }).pipe(Effect.provide(client())),
  );

  it.effect("keeps the device when a proxy before the server refuses it with its own login", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Guarded") };
        yield* (yield* Drafts).setText(target, "keep me");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));

      yield* Effect.gen(function* () {
        const connection = yield* Connection;
        const refused = yield* waitFor(
          connection.state,
          (state) => state._tag === "waiting" || state._tag === "unpaired",
        );
        assert.deepStrictEqual(refused._tag === "waiting" && refused.reason, "unreachable");
        assert.isTrue(Option.isSome(yield* (yield* CredentialStore).load));
        const draft = (yield* Drafts).state.get().get(targetKey(first.target));
        assert.strictEqual(draft?.text, "keep me");
        yield* whenStored(device.storage, "drafts", targetKey(first.target), present);
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device, proxyLoginExpired)));
    }),
  );

  it.effect("signs out: the server revokes the device and nothing of it stays here", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const device = TestPlatform.makeDevice();
      yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const connection = yield* Connection;
        const deviceId = yield* connection.deviceId;
        const botId = yield* createBot("Left behind");
        const target: EntryTarget = { _tag: "conversation", botId };
        const drafts = yield* Drafts;
        yield* drafts.setText(target, "half a thought");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        yield* gate.close;
        yield* (yield* Conversations).enqueue({ target, text: "on its way" });
        yield* Queue.take(sends);

        assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });

        const unpaired = yield* waitFor(connection.state, (state) => state._tag === "unpaired");
        assert.deepStrictEqual(unpaired, { _tag: "unpaired", reason: "signed-out" });
        assert.isTrue(Option.isNone(yield* (yield* CredentialStore).load));
        assert.strictEqual((yield* device.storage.readAll("drafts").pipe(Effect.orDie)).size, 0);
        assert.strictEqual((yield* device.storage.readAll("outbox").pipe(Effect.orDie)).size, 0);
        assert.strictEqual(drafts.state.get().size, 0);
        const listed = yield* (yield* Server.Devices).list(deviceId);
        assert.isFalse(listed.some((device) => device.id === deviceId));
      }).pipe(Effect.ensuring(gate.open), Effect.provide(client(Option.none(), device)));
    }),
  );

  it.effect("revokes the device and deletes its credential when its drafts cannot be deleted", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const deviceId = yield* (yield* Connection).deviceId;
      yield* (yield* Drafts).setText(
        { _tag: "conversation", botId: yield* createBot("Stubborn") },
        "stuck here",
      );

      assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });

      assert.isTrue(Option.isNone(yield* (yield* CredentialStore).load));
      const listed = yield* (yield* Server.Devices).list(deviceId);
      assert.isFalse(listed.some((device) => device.id === deviceId));
    }).pipe(Effect.provide(client(Option.none(), TestPlatform.makeDevice({ refuseClears: true })))),
  );

  it.effect("signs out without the server, which still lists the device", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const connection = yield* Connection;
      const deviceId = yield* connection.deviceId;
      const network = yield* TestPlatform.TestNetwork;
      yield* network.set("offline");
      yield* waitFor(connection.state, (state) => state._tag === "offline");
      // Long enough for the client to settle into waiting for the network.
      yield* Effect.sleep("50 millis");

      assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "still-listed" });

      const unpaired = yield* waitFor(connection.state, (state) => state._tag === "unpaired");
      assert.deepStrictEqual(unpaired, { _tag: "unpaired", reason: "still-listed" });
      assert.isTrue(Option.isNone(yield* (yield* CredentialStore).load));
      const listed = yield* (yield* Server.Devices).list(deviceId);
      assert.isTrue(listed.some((device) => device.id === deviceId));
    }).pipe(Effect.provide(client())),
  );

  it.effect("says the server ended access when another tab heard it first", () =>
    Effect.gen(function* () {
      const { device, credential } = yield* pairedDevice("Heard elsewhere");
      if (Option.isNone(credential)) return assert.fail("The pairing was not saved");
      const tickets = yield* Latch.make(true);

      yield* Effect.gen(function* () {
        const other = yield* Connection;
        yield* waitFor(other.state, isConnected);

        yield* Effect.gen(function* () {
          const leaving = yield* Connection;
          yield* waitFor(leaving.state, isConnected);
          // The revocation reaches the server; its answer never comes back,
          // and this tab asks for no new socket until the other tab followed.
          yield* (yield* TestPlatform.TestNetwork).loseReplies(true);
          yield* tickets.close;
          const signingOut = yield* (yield* SignOut).run.pipe(
            Effect.forkChild({ startImmediately: true }),
          );

          // The other tab hears the server refuse the device, and deletes its credential.
          yield* waitFor(other.state, (state) => state._tag === "unpaired");
          yield* waitFor(leaving.state, (state) => state._tag === "unpaired");
          yield* tickets.open;

          assert.deepStrictEqual(yield* Fiber.join(signingOut), { _tag: "signed-out" });
        }).pipe(
          Effect.scoped,
          Effect.provide(client(credential, device, heldAt(HTTP_PATHS.socketTicket, tickets))),
        );

        const listed = yield* (yield* Server.Devices).list(credential.value.deviceId);
        assert.isFalse(
          listed.some((listedDevice) => listedDevice.id === credential.value.deviceId),
        );
      }).pipe(
        Effect.scoped,
        Effect.ensuring(tickets.open),
        Effect.provide(client(credential, device)),
      );
    }),
  );

  it.effect("counts a socket ticket that never comes as the server out of reach", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const credential = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return yield* savedCredential;
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));

      yield* Effect.gen(function* () {
        const waiting = yield* waitFor(
          (yield* Connection).state,
          (state) => state._tag === "waiting",
        );
        assert.strictEqual(waiting._tag === "waiting" && waiting.reason, "unreachable");
      }).pipe(
        Effect.scoped,
        Effect.provide(
          client(credential, device, neverAnswers(HTTP_PATHS.socketTicket), SHORT_TIMEOUT),
        ),
      );
    }),
  );

  it.effect(
    "refuses a server of the protocol before or after its own, paired or not, keeping the pairing",
    () =>
      Effect.gen(function* () {
        for (const version of [PROTOCOL_VERSION - 1, PROTOCOL_VERSION + 1]) {
          const refusal = yield* Effect.gen(function* () {
            const { code } = yield* (yield* Server.Devices).startPairing;
            return yield* (yield* Connection)
              .pair({ code, deviceName: "Test client" })
              .pipe(Effect.flip);
          }).pipe(
            Effect.scoped,
            Effect.provide(client(Option.none(), undefined, speakingProtocol(version))),
          );
          assert.deepStrictEqual(refusal.reason, {
            _tag: "incompatible-server",
            serverProtocol: version,
            serverVersion: OTHER_RELEASE,
          });

          const device = TestPlatform.makeDevice();
          const credential = yield* Effect.gen(function* () {
            yield* pairAndConnect;
            return yield* savedCredential;
          }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
          yield* Effect.gen(function* () {
            const refused = yield* waitFor(
              (yield* Connection).state,
              (state) => state._tag === "incompatible",
            );
            assert.deepStrictEqual(refused, {
              _tag: "incompatible",
              serverProtocol: version,
              serverVersion: OTHER_RELEASE,
            });
            assert.isTrue(Option.isSome(yield* (yield* CredentialStore).load));
          }).pipe(
            Effect.scoped,
            Effect.provide(client(credential, device, speakingProtocol(version))),
          );
        }
      }),
  );

  it.effect("uploads a file again when the first attempt never answers", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const drafts = yield* Drafts;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Persistent") };
      yield* drafts.attach(target, [
        { name: "slow.txt", body: new Blob(["eventually"], { type: "text/plain" }) },
      ]);

      yield* waitFor(drafts.state, (state) =>
        (state.get(targetKey(target))?.files ?? []).some((file) => file._tag === "ready"),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        client(
          Option.none(),
          TestPlatform.makeDevice(),
          neverAnswers(HTTP_PATHS.attachments, 1),
          SHORT_TIMEOUT,
        ),
      ),
    ),
  );

  it.effect("keeps uploading a file through a proxy's login page, and keeps the device", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const drafts = yield* Drafts;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Proxied") };
      yield* drafts.attach(target, [
        { name: "notes.txt", body: new Blob(["notes"], { type: "text/plain" }) },
      ]);

      const settled = yield* waitFor(drafts.state, (state) =>
        (state.get(targetKey(target))?.files ?? []).some((file) => file._tag !== "uploading"),
      );
      assert.deepStrictEqual(
        settled.get(targetKey(target))?.files.map((file) => file._tag),
        ["ready"],
      );
      assert.isTrue(Option.isSome(yield* (yield* CredentialStore).load));
    }).pipe(
      Effect.scoped,
      Effect.provide(client(Option.none(), TestPlatform.makeDevice(), uploadsBehindProxyLogin)),
    ),
  );

  it.effect(
    "uploads a recording in pieces, goes on from where the server stands after a lost answer, and lets it go",
    () => {
      const offsets: Array<string> = [];
      const released = { count: 0 };
      return Effect.gen(function* () {
        yield* pairAndConnect;
        const drafts = yield* Drafts;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Learner") };
        const { bytes, recording } = recordingOf(RECORDING_CHUNK_SIZE + 1000, released);

        yield* drafts.attachRecording(target, recording);
        const file = yield* settledFile(target);

        assert.strictEqual(file._tag, "ready");
        if (file._tag !== "ready") return;
        // The first piece again after its answer was lost; the server says it
        // holds it, and the next piece goes from there.
        assert.deepStrictEqual(offsets, ["0", "0", String(RECORDING_CHUNK_SIZE)]);
        assert.strictEqual(released.count, 1);
        const stored = yield* (yield* Files).download(file.attachment);
        assert.strictEqual(stored.mediaType, "application/zip");
        assert.isTrue(Buffer.from(stored.bytes).equals(Buffer.from(bytes)));
        // One past every other file's limit is not pulled into memory.
        const held = yield* (yield* Files)
          .download({ ...file.attachment, size: MAX_ATTACHMENT_SIZE + 1 })
          .pipe(Effect.flip);
        assert.deepStrictEqual(held, new AttachmentUnavailable({ reason: "too-large" }));
      }).pipe(
        Effect.provide(
          client(
            Option.none(),
            TestPlatform.makeDevice(),
            recordingAnswerLostOnce(offsets),
            SHORT_TIMEOUT,
          ),
        ),
        // Let go once, not again as the client closes.
        Effect.andThen(Effect.sync(() => assert.strictEqual(released.count, 1))),
      );
    },
  );

  it.effect(
    "takes a recording as the server holds it after the answer to its last piece was lost",
    () => {
      const offsets: Array<string> = [];
      const released = { count: 0 };
      return Effect.gen(function* () {
        yield* pairAndConnect;
        const drafts = yield* Drafts;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Learner") };
        const { recording } = recordingOf(1000, released);

        yield* drafts.attachRecording(target, recording);
        const file = yield* settledFile(target);

        assert.strictEqual(file._tag, "ready");
        // The only piece, again; the server holds every byte, so an empty piece
        // at the end asks for the file, with nothing read past it.
        assert.deepStrictEqual(offsets, ["0", "0", "1000"]);
        assert.strictEqual(released.count, 1);
      }).pipe(
        Effect.provide(
          client(
            Option.none(),
            TestPlatform.makeDevice(),
            recordingAnswerLostOnce(offsets),
            SHORT_TIMEOUT,
          ),
        ),
      );
    },
  );

  it.effect(
    "writes a recording's voice down before it uploads, saying how far, then uploads the zip as it is",
    () => {
      const released = { count: 0 };
      return Effect.gen(function* () {
        yield* pairAndConnect;
        const drafts = yield* Drafts;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Narrator") };
        const { bytes, recording } = recordingOf(3000, released);
        const shown: Array<DraftFile | undefined> = [];

        yield* drafts.attachRecording(target, {
          ...recording,
          // Its transcript makes the zip larger.
          size: 2000,
          transcribe: (progress) =>
            Effect.sync(() => {
              progress(0.4);
              shown.push(drafts.state.get().get(targetKey(target))?.files[0]);
              return 3000;
            }),
        });
        const file = yield* settledFile(target);

        assert.deepInclude(shown[0], { _tag: "uploading", sent: 0, size: 2000, transcribing: 0.4 });
        assert.strictEqual(file._tag, "ready");
        if (file._tag !== "ready") return;
        assert.strictEqual(file.attachment.size, 3000);
        const stored = yield* (yield* Files).download(file.attachment);
        assert.isTrue(Buffer.from(stored.bytes).equals(Buffer.from(bytes)));
        assert.strictEqual(released.count, 1);
      }).pipe(Effect.provide(client()));
    },
  );

  it.effect("begins a recording again once the server no longer knows it", () => {
    const begun = { count: 0 };
    return Effect.gen(function* () {
      yield* pairAndConnect;
      const drafts = yield* Drafts;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Forgotten") };

      yield* drafts.attachRecording(target, recordingOf(2000, { count: 0 }).recording);

      assert.strictEqual((yield* settledFile(target))._tag, "ready");
      assert.strictEqual(begun.count, 2);
    }).pipe(
      Effect.provide(
        client(Option.none(), TestPlatform.makeDevice(), recordingForgottenOnce(begun)),
      ),
    );
  });

  it.effect(
    "says the server has no room for a recording, and lets it go only once it leaves the draft",
    () => {
      const released = { count: 0 };
      return Effect.gen(function* () {
        const disk = yield* Server.TestDiskSpace;
        yield* disk.set(Option.some(0));
        yield* pairAndConnect;
        const drafts = yield* Drafts;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Full") };

        yield* drafts.attachRecording(target, recordingOf(2000, released).recording);
        const file = yield* settledFile(target);

        assert.strictEqual(problemOf(file), "no-space");
        assert.strictEqual(released.count, 0);
        yield* drafts.detach(target, file.key);
        assert.strictEqual(released.count, 1);
      }).pipe(
        Effect.ensuring(
          Effect.gen(function* () {
            yield* (yield* Server.TestDiskSpace).set(Option.some(1024 ** 4));
          }),
        ),
        Effect.provide(client()),
      );
    },
  );

  it.effect("says a recording is larger than the server takes", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const drafts = yield* Drafts;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Huge") };

      yield* drafts.attachRecording(target, recordingOf(2000, { count: 0 }).recording);

      assert.strictEqual(problemOf(yield* settledFile(target)), "recording-too-large");
    }).pipe(Effect.provide(client(Option.none(), TestPlatform.makeDevice(), recordingsTooLarge))),
  );

  it.effect("lets a recording go once when it is taken out of the draft as it uploads", () => {
    const released = { count: 0 };
    return Effect.gen(function* () {
      yield* pairAndConnect;
      const drafts = yield* Drafts;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Changed") };

      yield* drafts.attachRecording(target, recordingOf(2000, released).recording);
      const [file] = drafts.state.get().get(targetKey(target))?.files ?? [];
      assert.strictEqual(file?._tag, "uploading");
      yield* drafts.detach(target, file?.key ?? "");

      assert.strictEqual(released.count, 1);
      assert.deepStrictEqual(drafts.state.get().get(targetKey(target))?.files ?? [], []);
    }).pipe(
      Effect.provide(
        Layer.unwrap(
          Effect.map(Latch.make(false), (open) =>
            client(Option.none(), TestPlatform.makeDevice(), recordingPiecesHeld(open)),
          ),
        ),
      ),
      Effect.andThen(Effect.sync(() => assert.strictEqual(released.count, 1))),
    );
  });

  it.effect(
    "keeps a recording still uploading as the client closes, for the device to offer again",
    () => {
      const released = { count: 0 };
      return Effect.gen(function* () {
        yield* pairAndConnect;
        const drafts = yield* Drafts;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Closing") };

        assert.isTrue(yield* drafts.attachRecording(target, recordingOf(2000, released).recording));
        const [file] = drafts.state.get().get(targetKey(target))?.files ?? [];
        assert.strictEqual(file?._tag, "uploading");
      }).pipe(
        Effect.provide(
          Layer.unwrap(
            Effect.map(Latch.make(false), (open) =>
              client(Option.none(), TestPlatform.makeDevice(), recordingPiecesHeld(open)),
            ),
          ),
        ),
        Effect.andThen(Effect.sync(() => assert.strictEqual(released.count, 0))),
      );
    },
  );

  it.effect("tells its server a message went with a screen recording, and no other message", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const { sends } = yield* Taps;
      const drafts = yield* Drafts;
      const me = yield* (yield* UsageData).client;
      const used = Server.recordedTelemetry.pipe(
        Effect.map((all) =>
          all.flatMap(({ event, client }) =>
            client?.device === me.device && event.event === "feature.used"
              ? [event.properties.feature]
              : [],
          ),
        ),
      );
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Learner") };

      yield* drafts.setText(target, "Every morning I file the invoices.");
      assert.strictEqual(yield* drafts.send(target), "sent");
      yield* Queue.take(sends);
      yield* drafts.attachRecording(target, recordingOf(1000, { count: 0 }).recording);
      assert.strictEqual((yield* settledFile(target))._tag, "ready");
      assert.strictEqual(yield* drafts.send(target), "sent");
      yield* Queue.take(sends);

      const seen = yield* used.pipe(
        Effect.repeat({
          until: (all) => all.includes("screen-recording"),
          schedule: Schedule.spaced("10 millis"),
        }),
        Effect.timeout("5 seconds"),
      );
      assert.deepStrictEqual(seen, ["screen-recording"]);
    }).pipe(Effect.provide(client())),
  );

  it.effect("updates the roster live", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const roster = (yield* Roster).state;
      yield* waitFor(roster, (state) => state._tag === "ready");

      const botId = yield* createBot("Scout");

      const updated = yield* waitFor(
        roster,
        (state) =>
          state._tag === "ready" &&
          state.value.some((item) => item._tag === "bot" && item.bot.id === botId),
      );
      assert.isFalse(updated._tag === "ready" && updated.stale);
    }).pipe(Effect.provide(client())),
  );

  it.effect("arranges the Pinned strip again from the strip another device changed first", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const roster = yield* Roster;
      yield* waitFor(roster.pins, (pins) => pins !== null);
      const scout = yield* createBot("Scout");
      const pip = yield* createBot("Pip");

      // Another device pins Scout as this one pins Pip, from the empty strip.
      (yield* Taps).pinsFirst.order = [{ _tag: "bot", botId: scout }];
      const result = yield* roster.arrangePins((pins) => [
        ...pins.filter((pin) => pin._tag !== "bot" || pin.botId !== pip),
        { _tag: "bot", botId: pip },
      ]);
      assert.strictEqual(result._tag, "done");
      const strip = yield* waitFor(roster.pins, (pins) => pins !== null && pins.length === 2);
      assert.deepStrictEqual(strip, [
        { _tag: "bot", botId: scout },
        { _tag: "bot", botId: pip },
      ]);
    }).pipe(Effect.provide(client())),
  );

  it.effect(
    "shows the changes made offline at once, keeps none on the device, and sends them once it is back",
    () =>
      Effect.gen(function* () {
        const { device, botId, credential } = yield* pairedDevice("Pinned");
        const gone = yield* Effect.provide(createBot("Gone"), client(credential, device));
        const botIds = (items: ReadonlyArray<RosterItem>) =>
          items.flatMap((item) => (item._tag === "bot" ? [item.bot.id] : []));
        const listed = (state: Synced<ReadonlyArray<RosterItem>>) =>
          state._tag === "loading" ? [] : botIds(state.value);
        const isPinned = (pins: Pins | null | undefined) =>
          pins?.some((pin) => pin._tag === "bot" && pin.botId === botId) === true;

        yield* Effect.gen(function* () {
          const roster = yield* Roster;
          yield* waitFor(roster.state, (state) => state._tag === "ready" && !state.stale);
          yield* waitFor(roster.state, (state) => listed(state).includes(gone));
          yield* goOffline;
          const pinning = yield* Effect.forkChild(roster.placeBot(botId, { pinned: true }), {
            startImmediately: true,
          });
          const deleting = yield* Effect.forkChild(roster.deleteBot(gone, false), {
            startImmediately: true,
          });
          assert.isTrue(isPinned(roster.pins.get()));
          assert.notInclude(listed(roster.state.get()), gone);

          // What the device keeps is what the server said, for the next launch to resume from.
          yield* (yield* TestPlatform.TestLifecycle).set("background");
          yield* Effect.gen(function* () {
            const kept = yield* (yield* LocalCache).roster.pipe(
              Effect.repeat({
                until: (record) => record !== null && botIds(record.items).includes(gone),
                schedule: Schedule.spaced("10 millis"),
              }),
            );
            assert.isFalse(isPinned(kept?.pins));
          }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
          yield* (yield* TestPlatform.TestLifecycle).set("foreground");

          yield* (yield* TestPlatform.TestNetwork).set("online");
          assert.strictEqual((yield* Fiber.join(pinning))._tag, "done");
          assert.strictEqual((yield* Fiber.join(deleting))._tag, "done");
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));

        // Another launch, from the server.
        yield* Effect.gen(function* () {
          const roster = yield* Roster;
          const state = yield* waitFor(roster.state, (now) => now._tag === "ready" && !now.stale);
          assert.notInclude(listed(state), gone);
          assert.isTrue(isPinned(roster.pins.get()));
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }),
  );

  it.effect("brings back a bot the server refuses to delete", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const roster = yield* Roster;
      const botId = yield* createBot("Stays");
      const has = (state: Synced<ReadonlyArray<RosterItem>>) =>
        state._tag === "ready" &&
        state.value.some((item) => item._tag === "bot" && item.bot.id === botId);
      yield* waitFor(roster.state, has);

      (yield* Taps).refusingDeletes.value = true;
      const deleting = yield* Effect.forkChild(roster.deleteBot(botId, false), {
        startImmediately: true,
      });
      assert.isFalse(has(roster.state.get()));
      assert.isTrue(refusedWith(yield* Fiber.join(deleting), "engine-unavailable"));
      assert.isTrue(has(roster.state.get()));
    }).pipe(
      Effect.provide(client()),
      Effect.ensuring(
        Effect.gen(function* () {
          (yield* Taps).refusingDeletes.value = false;
        }),
      ),
    ),
  );

  it.effect(
    "offers `@` in a bot's conversation, Reply and Quote, a comment on a quote, recording the screen and themes, only once the server says it takes them",
    () =>
      Effect.gen(function* () {
        const { olderRoster } = yield* Taps;
        olderRoster.value = true;
        yield* pairAndConnect;
        const roster = yield* Roster;
        yield* waitFor(roster.state, (state) => state._tag === "ready");
        assert.isFalse(roster.conversationMentions.get());
        assert.isFalse(roster.quotes.get());
        assert.isFalse(roster.quoteComments.get());
        assert.isFalse(roster.screenRecordings.get());

        assert.isFalse(roster.themes.get());
        // Nothing is asked of a server that keeps no themes, and a built-in
        // picked there is the device's own.
        assert.strictEqual((yield* Themes).state.get()._tag, "loading");
        const picked = yield* (yield* Themes).pickTheme(ThemeId.make("grafite"));
        assert.strictEqual(picked._tag, "done");
        assert.strictEqual((yield* Themes).look.get(), null);

        // The server is updated: the snapshot of the next connection says it takes them.
        olderRoster.value = false;
        yield* (yield* TestPlatform.TestNetwork).dropSockets;
        yield* waitFor(roster.conversationMentions, (takes) => takes);
        yield* waitFor(roster.quotes, (takes) => takes);
        yield* waitFor(roster.quoteComments, (takes) => takes);
        yield* waitFor(roster.screenRecordings, (takes) => takes);
        const library = yield* waitFor((yield* Themes).state, (state) => state._tag === "ready");
        assert.deepStrictEqual(library._tag === "ready" ? library.value.themes : null, []);

        // The server goes back to an older release: the next connection asks it for no
        // themes, though the last one's snapshot said the server kept them.
        const { themeSubscribes } = yield* Taps;
        const before = themeSubscribes.count;
        olderRoster.value = true;
        yield* (yield* TestPlatform.TestNetwork).dropSockets;
        yield* waitFor(roster.quotes, (takes) => !takes);
        yield* waitFor(roster.state, (state) => state._tag === "ready" && !state.stale);
        assert.strictEqual(themeSubscribes.count, before);
      }).pipe(
        Effect.provide(client()),
        // The server is the current release again for the tests after this one.
        Effect.ensuring(
          Effect.gen(function* () {
            const { olderRoster } = yield* Taps;
            olderRoster.value = false;
          }),
        ),
      ),
  );

  it.effect(
    "shows the look picked on one device on every other, and on its own at once, offline too",
    () =>
      acrossDevices((a, b) =>
        Effect.gen(function* () {
          // The person has picked no look yet: each device keeps its own.
          const before = yield* waitFor(b.themes.look, (look) => look !== null);
          yield* waitFor(a.themes.look, (look) => look !== null);
          assert.deepStrictEqual(before, { kept: true, theme: null, appearance: null });

          // A picks dark while offline: A shows it at once, B what the server has.
          yield* a.network.set("offline");
          yield* waitFor(a.connection.state, (state) => state._tag === "offline");
          const picking = yield* Effect.forkChild(a.themes.pickAppearance("dark"), {
            startImmediately: true,
          });
          assert.strictEqual(a.themes.look.get()?.appearance, "dark");
          assert.strictEqual(b.themes.look.get()?.appearance, null);

          // Once A is back, the server keeps it and B follows.
          yield* a.network.set("online");
          assert.strictEqual((yield* Fiber.join(picking))._tag, "done");
          yield* waitFor(b.themes.look, (look) => look?.appearance === "dark");

          // B picks a theme; it shows on B as the server answers, whichever
          // of the answer and the library comes first; A follows, and keeps dark.
          const ocean = ThemeId.make("oceano");
          const look: Look = { kept: true, theme: ocean, appearance: "dark" };
          assert.strictEqual((yield* b.themes.pickTheme(ocean))._tag, "done");
          assert.deepStrictEqual(b.themes.look.get(), look);
          yield* waitFor(a.themes.look, (shown) => shown?.theme === ocean);
          assert.deepStrictEqual(a.themes.look.get(), look);

          // A pick the server refuses shows the server's look again.
          const refused = yield* a.themes.pickTheme(ThemeId.make("never-saved"));
          assert.strictEqual(refused._tag, "failed");
          assert.deepStrictEqual(a.themes.look.get(), look);
        }),
      ),
  );

  it.effect(
    "settles a pick on the server's latest look when it crosses another device's, though no library showed it",
    () =>
      acrossDevices((a, b) =>
        Effect.gen(function* () {
          const { heldLibraries } = yield* Taps;
          yield* waitFor(a.themes.look, (look) => look !== null);
          yield* waitFor(b.themes.look, (look) => look !== null);

          // A's pick commits, then B's, and every library that goes out is read after B's.
          heldLibraries.value = true;
          const graphite = ThemeId.make("grafite");
          const black = ThemeId.make("preto");
          assert.strictEqual((yield* a.themes.pickTheme(graphite))._tag, "done");
          assert.strictEqual((yield* b.themes.pickTheme(black))._tag, "done");
          assert.strictEqual(a.themes.look.get()?.theme, graphite);
          heldLibraries.value = false;

          // The next library is later than both answers: both devices show B's pick, the server's.
          const appearance = a.themes.look.get()?.appearance ?? "system";
          assert.strictEqual((yield* b.themes.pickAppearance(appearance))._tag, "done");
          yield* waitFor(a.themes.look, (look) => look?.theme === black);
          assert.strictEqual(b.themes.look.get()?.theme, black);
        }),
      ),
  );

  it.effect(
    "keeps a pick made offline through a restart, sends the last one once a socket is back, and a pick made before the library too",
    () =>
      Effect.gen(function* () {
        const first = yield* pairedDevice("Look");
        const launch = client(first.credential, first.device);

        // Offline, the person picks twice, and the app quits before a socket is back.
        yield* Effect.gen(function* () {
          const device = yield* deviceClient;
          yield* waitFor(device.themes.look, (look) => look !== null);
          yield* device.network.set("offline");
          yield* waitFor(device.connection.state, (state) => state._tag === "offline");
          yield* Effect.forkChild(device.themes.pickAppearance("system"), {
            startImmediately: true,
          });
          yield* Effect.forkChild(device.themes.pickAppearance("light"), {
            startImmediately: true,
          });
          yield* Effect.forkChild(device.themes.pickTheme(ThemeId.make("grafite")), {
            startImmediately: true,
          });
          assert.strictEqual(device.themes.look.get()?.appearance, "light");
          yield* whenStored(
            first.device.storage,
            "look",
            "appearance",
            (record) => record?.includes('"light"') === true,
          );
          yield* whenStored(first.device.storage, "look", "theme", present);
        }).pipe(Effect.scoped, Effect.provide(launch));

        // The next launch sends what is left, and a pick made before the library arrives goes too.
        yield* Effect.gen(function* () {
          const themes = yield* Themes;
          assert.strictEqual(themes.look.get(), null);
          const ocean = ThemeId.make("oceano");
          assert.strictEqual((yield* themes.pickTheme(ocean))._tag, "done");
          const kept = yield* waitFor(
            themes.state,
            (state) =>
              state._tag === "ready" &&
              state.value.appearance === "light" &&
              state.value.theme === ocean,
          );
          assert.strictEqual(kept._tag, "ready");
          yield* waitFor(
            themes.look,
            (look) => look?.appearance === "light" && look.theme === ocean,
          );
        }).pipe(Effect.scoped, Effect.provide(launch));
      }),
  );

  it.effect("asks for the bot apps' library only once a window reads it", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const roster = yield* Roster;
      yield* waitFor(roster.apps, (kept) => kept);
      // The server answers a call after every request the socket sent before it.
      yield* (yield* Connection).call((rpc) => rpc["settings.get"]());
      const { appSubscribes } = yield* Taps;
      assert.strictEqual(appSubscribes.count, 0);

      const apps = yield* BotApps;
      assert.strictEqual(apps.library.get()._tag, "loading");
      const library = yield* waitFor(apps.library, (state) => state._tag === "ready");
      assert.deepStrictEqual(library._tag === "ready" ? library.value.apps : [null], []);
      assert.strictEqual(appSubscribes.count, 1);

      // It stays live on the next socket, read again or not.
      yield* (yield* TestPlatform.TestNetwork).dropSockets;
      yield* waitFor(apps.library, (state) => state._tag === "ready" && state.stale);
      yield* waitFor(apps.library, (state) => state._tag === "ready" && !state.stale);
      assert.strictEqual(appSubscribes.count, 2);
    }).pipe(Effect.provide(client())),
  );

  it.effect("sends what was changed of an app offline in the order it was made", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const appId = yield* Server.botPublishes(yield* createBot("Ana"));
      const apps = yield* BotApps;
      yield* waitFor(
        apps.library,
        (state) => state._tag === "ready" && state.value.apps.some((app) => app.id === appId),
      );
      assert.strictEqual((yield* apps.update(appId, { archived: true }))._tag, "done");

      const network = yield* TestPlatform.TestNetwork;
      const make = <A>(change: Effect.Effect<A>) =>
        Effect.forkChild(change, { startImmediately: true });
      yield* goOffline;
      const changes = [
        yield* make(apps.update(appId, { archived: false })),
        // Refused while the app is archived.
        yield* make(apps.update(appId, { pinned: true })),
        yield* make(apps.update(appId, { archived: true })),
      ];
      yield* network.set("online");
      const results = yield* Effect.forEach(changes, Fiber.join);
      assert.deepStrictEqual(
        results.map((result) => result._tag),
        ["done", "done", "done"],
      );
      const server = yield* Server.BotApps;
      assert.isTrue(Option.getOrThrow(yield* server.find(appId)).archived);

      // Deleted from another device before this one's deletion goes: that is what was asked.
      yield* goOffline;
      const removing = yield* make(apps.remove(appId));
      yield* server.remove({ commandId: CommandId.make("elsewhere"), appId });
      yield* network.set("online");
      assert.strictEqual((yield* Fiber.join(removing))._tag, "done");
    }).pipe(Effect.provide(client()), onItsOwnServer),
  );

  it.effect("reads back until a quoted message is held, and says when it is not there", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const botId = yield* createBot("Archivist");
      const first = yield* botSays(botId, "the first word");
      // More than a snapshot and a page of history come after it.
      for (let index = 0; index < 160; index++) yield* botSays(botId, `later ${index}`);
      const conversation = yield* (yield* Conversations).open({ _tag: "conversation", botId });
      yield* waitFor(conversation.state, (state) => state.phase === "ready");
      const held = () =>
        conversation.state
          .get()
          .items.some((item) => item._tag !== "outgoing" && item.id === first.id);
      assert.isFalse(held());

      assert.strictEqual(yield* conversation.reveal(first.id), "shown");
      assert.isTrue(held());
      assert.strictEqual(yield* conversation.reveal(EntryId.make("never-written")), "missing");
    }).pipe(Effect.provide(client())),
  );

  it.effect(
    "sends a draft's reply and passages with it, a passage's comment too, and the next draft quotes nothing",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const { sends } = yield* Taps;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Wren") };
        const conversation = yield* (yield* Conversations).open(target);
        const drafts = yield* Drafts;
        const said = "Two options: alpha, or beta.";
        yield* drafts.setText(target, said);
        assert.strictEqual(yield* drafts.send(target), "sent");
        yield* Queue.take(sends);
        const first = yield* waitFor(conversation.state, (state) =>
          state.items.some((item) => item._tag === "message" && item.text === said),
        );
        const source = first.items.find(
          (item): item is QuotableMessage => item._tag === "message" && item.text === said,
        );
        if (source === undefined) return assert.fail("The message to quote did not arrive");

        const start = said.indexOf("beta");
        const passage = passageOf(source, start - 1, start + "beta".length);
        if (passage === null || passage === "too-long") return assert.fail("No passage");
        assert.strictEqual(yield* drafts.quote(target, passage), "added");
        assert.strictEqual(yield* drafts.quote(target, replyTo(source)), "added");
        yield* drafts.setText(target, "The second.");
        // The reply goes first, whatever the order they were added in.
        assert.deepStrictEqual(
          drafts.state
            .get()
            .get(targetKey(target))
            ?.quotes.map((quote) => quote.quoted._tag),
          ["message", "passage"],
        );
        assert.strictEqual(yield* drafts.send(target), "sent");
        yield* Queue.take(sends);

        const sent = yield* waitFor(conversation.state, (state) =>
          state.items.some((item) => item._tag === "message" && item.text === "The second."),
        );
        const reply = sent.items.find(
          (item) => item._tag === "message" && item.text === "The second.",
        );
        assert.deepStrictEqual(
          reply?._tag === "message"
            ? reply.quotes?.map((quote) => [quote.entryId, quote.quoted])
            : undefined,
          [
            [source.id, { _tag: "message", opening: said, more: false }],
            [
              source.id,
              {
                _tag: "passage",
                text: "beta",
                start,
                before: "Two options: alpha, or ",
                after: ".",
              },
            ],
          ],
        );
        assert.isUndefined(drafts.state.get().get(targetKey(target)));

        // A passage put in the text goes where it stands, however the text around it was trimmed.
        yield* drafts.setText(target, "  Go with, please.");
        assert.strictEqual(yield* drafts.quote(target, passage, "  Go with".length), "added");
        assert.strictEqual(yield* drafts.send(target), "sent");
        yield* Queue.take(sends);
        const placed = yield* waitFor(conversation.state, (state) =>
          state.items.some((item) => item._tag === "message" && item.text === "Go with, please."),
        );
        const withPlace = placed.items.find(
          (item) => item._tag === "message" && item.text === "Go with, please.",
        );
        assert.deepStrictEqual(
          withPlace?._tag === "message" ? withPlace.quotes?.map((quote) => quote.at) : undefined,
          ["Go with".length],
        );

        // The operator's comment on a passage goes with it, and stays with the message.
        assert.strictEqual(yield* drafts.quote(target, withComment(passage, "Why this?")), "added");
        yield* drafts.setText(target, "Tell me more.");
        assert.strictEqual(yield* drafts.send(target), "sent");
        yield* Queue.take(sends);
        yield* waitFor(conversation.state, (state) =>
          state.items.some(
            (item) =>
              item._tag === "message" &&
              item.text === "Tell me more." &&
              item.quotes?.[0]?.comment === "Why this?",
          ),
        );
      }).pipe(Effect.provide(client())),
  );

  it.effect(
    "sends the pages a draft asks about where their chips stood, and the next draft asks about none",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const { sends } = yield* Taps;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Wren") };
        const conversation = yield* (yield* Conversations).open(target);
        const drafts = yield* Drafts;
        const page: AskedPage = {
          tab: BrowserTabRef.make("tab-search"),
          url: "https://example.com/search?q=hello",
          title: "Search",
          asked: { _tag: "selection", text: "What are you thinking?" },
        };
        yield* drafts.setText(target, "  What is this?");
        assert.strictEqual(yield* drafts.askAbout(target, page, "  What is this".length), "added");
        // Asked about again, it stays where it is.
        assert.strictEqual(yield* drafts.askAbout(target, page, 0), "added");
        assert.strictEqual(yield* drafts.send(target), "sent");
        yield* Queue.take(sends);
        const sent = yield* waitFor(conversation.state, (state) =>
          state.items.some((item) => item._tag === "message" && item.text === "What is this?"),
        );
        const message = sent.items.find(
          (item) => item._tag === "message" && item.text === "What is this?",
        );
        assert.deepStrictEqual(message?._tag === "message" ? message.pages : undefined, [
          { ...page, at: "What is this".length },
        ]);
        assert.isUndefined(drafts.state.get().get(targetKey(target)));
      }).pipe(Effect.provide(client())),
  );

  it.effect("goes offline when the platform loses the network, though the socket still works", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const network = yield* TestPlatform.TestNetwork;
      const connection = yield* Connection;
      yield* network.set("offline");
      yield* waitFor(connection.state, (state) => state._tag === "offline");
      yield* network.set("online");
      yield* waitFor(connection.state, (state) => state._tag === "connected");
    }).pipe(Effect.provide(client())),
  );

  it.effect(
    "has no socket open on the server in the background, and opens one when the app returns",
    () =>
      Effect.gen(function* () {
        const { views } = yield* Taps;
        const connection = yield* Connection;
        const lifecycle = yield* TestPlatform.TestLifecycle;
        yield* pairAndConnect;
        const deviceId = yield* connection.deviceId;
        const courier = yield* createBot("Courier");
        const target: EntryTarget = { _tag: "conversation", botId: courier };
        const said = yield* botSays(courier, "Back soon");
        assert.strictEqual(yield* reachedBy(deviceId, target, said), "live");
        // Each socket reports the view as it opens.
        yield* Queue.take(views);

        // Nothing reaches it while it is away: it keeps no socket, and no link.
        yield* lifecycle.set("background");
        yield* reachedBy(deviceId, target, said).pipe(
          Effect.repeat({ until: (way) => way === "none", schedule: Schedule.spaced("5 millis") }),
        );
        assert.deepStrictEqual(connection.state.get(), { _tag: "background" });

        yield* lifecycle.set("foreground");
        yield* waitFor(connection.state, isConnected);
        yield* Queue.take(views);
        assert.strictEqual(yield* reachedBy(deviceId, target, said), "live");
      }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect(
    "goes to the background from offline, and back to offline while the network is out",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const connection = yield* Connection;
        const network = yield* TestPlatform.TestNetwork;
        const lifecycle = yield* TestPlatform.TestLifecycle;
        yield* network.set("offline");
        yield* waitFor(connection.state, (state) => state._tag === "offline");

        yield* lifecycle.set("background");
        yield* waitFor(connection.state, (state) => state._tag === "background");
        yield* lifecycle.set("foreground");
        yield* waitFor(connection.state, (state) => state._tag === "offline");
        yield* network.set("online");
        yield* waitFor(connection.state, isConnected);
      }).pipe(Effect.provide(client())),
  );

  it.effect(
    "goes to the background while it waits to reconnect, and connects when the app returns",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const connection = yield* Connection;
        const network = yield* TestPlatform.TestNetwork;
        const lifecycle = yield* TestPlatform.TestLifecycle;
        yield* network.dropSockets;
        yield* waitFor(connection.state, (state) => state._tag === "waiting");

        yield* lifecycle.set("background");
        yield* waitFor(connection.state, (state) => state._tag === "background");
        yield* lifecycle.set("foreground");
        // Long before the wait it was in would have ended.
        yield* waitFor(connection.state, isConnected);
      }).pipe(
        Effect.provide(
          client(Option.none(), TestPlatform.makeDevice(), undefined, {
            initialDelay: Duration.minutes(10),
            maxDelay: Duration.minutes(10),
          }),
        ),
      ),
  );

  it.effect("signs out in the background without waiting for the app to return", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const connection = yield* Connection;
      const deviceId = yield* connection.deviceId;
      const lifecycle = yield* TestPlatform.TestLifecycle;
      yield* lifecycle.set("background");
      yield* waitFor(connection.state, (state) => state._tag === "background");

      // With no socket, the server is not asked.
      assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "still-listed" });

      const unpaired = yield* waitFor(connection.state, (state) => state._tag === "unpaired");
      assert.deepStrictEqual(unpaired, { _tag: "unpaired", reason: "still-listed" });
      assert.isTrue(Option.isNone(yield* (yield* CredentialStore).load));
      const listed = yield* (yield* Server.Devices).list(deviceId);
      assert.isTrue(listed.some((device) => device.id === deviceId));
    }).pipe(Effect.provide(client())),
  );

  it.effect(
    "tells its server what it is, and what only it sees while usage data is on, and nothing once it is off",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const usageData = yield* UsageData;
        const settings = yield* Settings;
        const me = yield* usageData.client;
        assert.deepStrictEqual(me, {
          surface: "web",
          os: "linux",
          version: null,
          device: me.device,
        });
        /** What the server recorded that this client's socket caused, by name. */
        const fromMe = Server.recordedTelemetry.pipe(
          Effect.map((all) =>
            all.flatMap(({ event, client }) =>
              client?.device === me.device
                ? [event.event === "feature.used" ? event.properties.feature : event.event]
                : [],
            ),
          ),
        );
        const until = (check: (seen: ReadonlyArray<string>) => boolean) =>
          fromMe.pipe(
            Effect.repeat({ until: check, schedule: Schedule.spaced("10 millis") }),
            Effect.timeout("5 seconds"),
          );

        yield* until((seen) => seen.includes("client.connected"));
        yield* usageData.record({ event: "feature.used", properties: { feature: "whats-new" } });
        yield* until((seen) => seen.includes("whats-new"));

        const off = yield* settings.update({ section: "usage-data", changes: { enabled: false } });
        assert.strictEqual(off._tag, "done");
        yield* waitFor(
          settings.state,
          (state) => state._tag === "ready" && state.value.telemetry?.enabled === false,
        );
        yield* usageData.record({ event: "feature.used", properties: { feature: "voice-input" } });
        yield* settings.update({ section: "usage-data", changes: { enabled: true } });
        yield* waitFor(
          settings.state,
          (state) => state._tag === "ready" && state.value.telemetry?.enabled === true,
        );
        yield* usageData.record({ event: "feature.used", properties: { feature: "whats-new" } });
        const seen = yield* until((all) => all.filter((each) => each === "whats-new").length === 2);
        assert.notInclude(seen, "voice-input");
      }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("says what it is on a new socket before it tells what it held meanwhile", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const usageData = yield* UsageData;
      const settings = (yield* Settings).state;
      const me = yield* usageData.client;
      const current = (state: ReturnType<typeof settings.get>) =>
        state._tag === "ready" && !state.stale;
      yield* waitFor(settings, current);
      const run = Effect.runForkWith(yield* Effect.context<never>());
      let held = true;
      const stop = settings.subscribe(() => {
        if (!held || !current(settings.get())) return;
        held = false;
        run(usageData.record({ event: "feature.used", properties: { feature: "voice-input" } }));
      });

      yield* (yield* TestPlatform.TestNetwork).dropSockets;
      const told = yield* Server.recordedTelemetry.pipe(
        Effect.map((all) =>
          all.find(
            ({ event }) =>
              event.event === "feature.used" && event.properties.feature === "voice-input",
          ),
        ),
        Effect.repeat({
          until: (each) => each !== undefined,
          schedule: Schedule.spaced("10 millis"),
        }),
        Effect.timeout("5 seconds"),
      );
      stop();
      assert.deepStrictEqual(told?.client, me);
    }).pipe(Effect.provide(client())),
  );

  it.effect("shows each section's change at once and saves it once connected again", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const settings = yield* Settings;
      const network = yield* TestPlatform.TestNetwork;
      const connection = yield* Connection;
      const loaded = yield* waitFor(settings.state, (state) => state._tag === "ready");
      if (loaded._tag !== "ready") return assert.fail("No settings");
      const previews = !loaded.value.notifications.previews;

      yield* network.set("offline");
      yield* waitFor(connection.state, (state) => state._tag === "offline");
      const profile = yield* settings
        .update({ section: "profile", changes: { operatorName: "Ana" } })
        .pipe(Effect.forkChild({ startImmediately: true }));
      // A switch saved meanwhile leaves the profile's save alone.
      const notifications = yield* settings
        .update({ section: "notifications", changes: { previews } })
        .pipe(Effect.forkChild({ startImmediately: true }));
      assert.deepStrictEqual(settings.saves.profile.get(), {
        _tag: "saving",
        changes: { operatorName: "Ana" },
      });
      assert.deepStrictEqual(settings.saves.notifications.get(), {
        _tag: "saving",
        changes: { previews },
      });
      const drawn = settings.state.get();
      assert.strictEqual(drawn._tag === "ready" && drawn.value.operatorName, "Ana");
      assert.strictEqual(drawn._tag === "ready" && drawn.value.notifications.previews, previews);
      assert.isTrue(settings.saving.get());

      yield* network.set("online");
      assert.strictEqual((yield* Fiber.join(profile))._tag, "done");
      assert.strictEqual((yield* Fiber.join(notifications))._tag, "done");
      assert.deepStrictEqual(settings.saves.profile.get(), {
        _tag: "saved",
        changes: { operatorName: "Ana" },
      });
      assert.deepStrictEqual(settings.saves.notifications.get(), {
        _tag: "saved",
        changes: { previews },
      });
      const saved = settings.state.get();
      assert.strictEqual(saved._tag === "ready" && saved.value.operatorName, "Ana");
      assert.strictEqual(saved._tag === "ready" && saved.value.notifications.previews, previews);
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("says a refused change was not saved until a later one of the same settings is", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const settings = yield* Settings;
      const change = (changes: VoiceSettingsChange) =>
        settings
          .update({ section: "voice", changes })
          .pipe(Effect.forkChild({ startImmediately: true }));
      const refused: VoiceSettingsChange = { place: "server" };

      const first = yield* change(refused);
      const fillers = yield* change({ removeFillers: true });
      assert.strictEqual((yield* Fiber.join(first))._tag, "failed");
      assert.strictEqual((yield* Fiber.join(fillers))._tag, "done");
      assert.deepStrictEqual(settings.saves.voice.get(), { _tag: "failed", changes: refused });

      const again = yield* change(refused);
      const place = yield* change({ place: "automatic" });
      assert.strictEqual((yield* Fiber.join(again))._tag, "failed");
      assert.strictEqual((yield* Fiber.join(place))._tag, "done");
      assert.deepStrictEqual(settings.saves.voice.get(), {
        _tag: "saved",
        changes: { place: "automatic" },
      });
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("reads a conversation again after another device marked it unread", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const botId = yield* createBot("Echo");
      const target: EntryTarget = { _tag: "conversation", botId };
      const said = yield* botSays(botId, "Here is the report.");
      const roster = yield* Roster;
      const unread = (wanted: boolean) =>
        waitFor(
          roster.state,
          (state) =>
            state._tag === "ready" &&
            state.value.some(
              (item) => item._tag === "bot" && item.bot.id === botId && item.unread === wanted,
            ),
        );
      yield* unread(true);
      yield* roster.markSeen(target, said.order);
      yield* unread(false);

      yield* (yield* Server.Entries).markUnread({ commandId: CommandId.make("elsewhere"), target });
      yield* unread(true);
      // The operator comes back to it: the same entry seen again is a read the server needs.
      yield* roster.markSeen(target, said.order);

      yield* unread(false);
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("keeps a conversation marked unread while it is still on screen", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const botId = yield* createBot("Echo");
      const target: EntryTarget = { _tag: "conversation", botId };
      const said = yield* botSays(botId, "Here is the report.");
      const roster = yield* Roster;
      const unread = () => {
        const state = roster.state.get();
        return (
          state._tag === "ready" &&
          state.value.some((item) => item._tag === "bot" && item.bot.id === botId && item.unread)
        );
      };
      yield* waitFor(roster.state, unread);
      yield* roster.markSeen(target, said.order);
      assert.isFalse(unread());

      // The roster said it was unread after this window read it, as when the app loads on it.
      yield* (yield* Server.Entries).markUnread({
        commandId: CommandId.make("elsewhere-again"),
        target,
      });
      yield* waitFor(roster.state, unread);
      yield* roster.markUnread(target);
      // The screen it is still on tells what it shows again, as it leaves.
      yield* roster.markSeen(target, said.order);
      assert.isTrue(unread());

      yield* roster.opened(target);
      yield* roster.markSeen(target, said.order);
      assert.isFalse(unread());
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect(
    "shows a conversation left a moment ago at once when it opens again, then what changed",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const conversations = yield* Conversations;
        const botId = yield* createBot("Memo");
        const target: EntryTarget = { _tag: "conversation", botId };
        const one = yield* botSays(botId, "one");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const left = yield* conversations.open(target);
            yield* waitFor(left.state, (state) => entryIds(state).includes(one.id));
          }),
        );
        const two = yield* botSays(botId, "two");

        const again = yield* conversations.open(target);
        const shown = again.state.get();
        assert.strictEqual(shown.phase, "ready");
        assert.include(entryIds(shown), one.id);
        // What was said since is not known until the server answers this opening too.
        assert.isFalse(shown.answered);
        const resumed = yield* waitFor(again.state, (state) => state.answered);
        assert.deepStrictEqual(entryIds(resumed), [one.id, two.id]);
      }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("keeps only the conversations left most recently", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const conversations = yield* Conversations;
      const targets: Array<EntryTarget> = [];
      for (let index = 0; index <= RECENT_CONVERSATIONS; index += 1) {
        const botId = yield* createBot(`Bot ${index}`);
        const said = yield* botSays(botId, "hello");
        const target: EntryTarget = { _tag: "conversation", botId };
        targets.push(target);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const left = yield* conversations.open(target);
            yield* waitFor(left.state, (state) => entryIds(state).includes(said.id));
          }),
        );
      }
      const [oldest, ...recent] = targets;
      if (oldest === undefined) return assert.fail("No conversation was opened");
      for (const target of recent.toReversed()) {
        assert.strictEqual((yield* conversations.open(target)).state.get().phase, "ready");
      }
      assert.strictEqual((yield* conversations.open(oldest)).state.get().phase, "loading");
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect(
    "starts with the roster and a conversation the device kept, before the server answers, then resumes from them",
    () =>
      Effect.gen(function* () {
        const { device, target, botId, credential } = yield* pairedDevice("Keeper");
        const kept = yield* botSays(botId, "kept");
        const inRoster = (items: ReadonlyArray<RosterItem>) =>
          items.some((item) => item._tag === "bot" && item.bot.id === botId);

        // A first launch shows both, and writes them as the app goes to the background.
        yield* Effect.gen(function* () {
          const conversation = yield* (yield* Conversations).open(target);
          yield* waitFor(conversation.state, (state) => entryIds(state).includes(kept.id));
          yield* waitFor(
            (yield* Roster).state,
            (state) => state._tag === "ready" && inRoster(state.value),
          );
          yield* (yield* TestPlatform.TestLifecycle).set("background");
          yield* device.cache.list.pipe(
            Effect.repeat({
              until: (records) => records.length === 2,
              schedule: Schedule.spaced("10 millis"),
            }),
          );
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
        const since = yield* botSays(botId, "since");

        // The next launch shows them before any socket opens, stale.
        yield* Effect.gen(function* () {
          const roster = yield* waitFor((yield* Roster).state, (state) => state._tag === "ready");
          assert.isTrue(roster._tag === "ready" && roster.stale && inRoster(roster.value));
          const conversation = yield* (yield* Conversations).open(target);
          const shown = yield* waitFor(conversation.state, (state) => state.phase === "ready");
          assert.isTrue(shown.stale);
          assert.deepStrictEqual(entryIds(shown), [kept.id]);
        }).pipe(
          Effect.scoped,
          Effect.provide(client(credential, device, neverAnswers(HTTP_PATHS.socketTicket))),
        );

        // Once the server answers, it brings what changed since.
        yield* Effect.gen(function* () {
          const conversation = yield* (yield* Conversations).open(target);
          const current = yield* waitFor(
            conversation.state,
            (state) => !state.stale && entryIds(state).includes(since.id),
          );
          assert.deepStrictEqual(entryIds(current), [kept.id, since.id]);
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }),
  );

  it.effect(
    "resumes the roster from the device's copy and after a reconnect, sent only what changed",
    () =>
      Effect.gen(function* () {
        const { rosterStarts } = yield* Taps;
        const { device, botId, credential } = yield* pairedDevice("Resumer");
        const itemOf = (items: ReadonlyArray<RosterItem>, id: BotId) =>
          items.find((item) => item._tag === "bot" && item.bot.id === id);
        const previewOf = (items: ReadonlyArray<RosterItem>, id: BotId) =>
          itemOf(items, id)?.lastEntry?.text ?? null;

        // A first launch writes the roster as the app goes to the background.
        yield* Effect.gen(function* () {
          yield* waitFor(
            (yield* Roster).state,
            (state) => state._tag === "ready" && itemOf(state.value, botId) !== undefined,
          );
          yield* (yield* TestPlatform.TestLifecycle).set("background");
          yield* device.cache.list.pipe(
            Effect.repeat({
              until: (records) => records.length === 1,
              schedule: Schedule.spaced("10 millis"),
            }),
          );
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
        yield* botSays(botId, "while closed");

        // The next launch resumes from the copy: the bot that spoke comes, the rest stays.
        yield* Effect.gen(function* () {
          const roster = (yield* Roster).state;
          const fromCopy = rosterStarts.length;
          const resumed = yield* waitFor(
            roster,
            (state) =>
              state._tag === "ready" &&
              !state.stale &&
              previewOf(state.value, botId) === "while closed",
          );
          assert.deepStrictEqual(
            rosterStarts.slice(fromCopy).map((start) => start.tag),
            ["resumed"],
          );
          const sent = rosterStarts[fromCopy]?.items ?? [];
          assert.isDefined(itemOf(sent, botId));
          assert.isBelow(sent.length, resumed._tag === "ready" ? resumed.value.length : 0);

          // A dropped socket resumes too, with what changed while it was down.
          const network = yield* TestPlatform.TestNetwork;
          const connection = yield* Connection;
          yield* network.set("offline");
          yield* network.dropSockets;
          yield* waitFor(connection.state, (state) => state._tag === "offline");
          yield* botSays(botId, "while offline");
          const reconnecting = rosterStarts.length;
          yield* network.set("online");
          yield* waitFor(
            roster,
            (state) =>
              state._tag === "ready" &&
              !state.stale &&
              previewOf(state.value, botId) === "while offline",
          );
          assert.deepStrictEqual(
            rosterStarts.slice(reconnecting).map((start) => start.tag),
            ["resumed"],
          );
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }),
  );

  it.effect("forgets what the device kept when it signs out", () =>
    Effect.gen(function* () {
      const { device, target, botId, credential } = yield* pairedDevice("Keeper");
      const said = yield* botSays(botId, "kept");
      yield* Effect.gen(function* () {
        const conversation = yield* (yield* Conversations).open(target);
        yield* waitFor(conversation.state, (state) => entryIds(state).includes(said.id));
        yield* waitFor((yield* Roster).state, (state) => state._tag === "ready");
        yield* (yield* TestPlatform.TestLifecycle).set("background");
        yield* device.cache.list.pipe(
          Effect.repeat({
            until: (records) => records.length === 2,
            schedule: Schedule.spaced("10 millis"),
          }),
        );
        yield* (yield* TestPlatform.TestLifecycle).set("foreground");
        yield* waitFor((yield* Connection).state, isConnected);
        assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });
        yield* device.cache.list.pipe(
          Effect.repeat({
            until: (records) => records.length === 0,
            schedule: Schedule.spaced("10 millis"),
          }),
        );
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it("keeps the roster and the conversations written last within the cache's bounds, of one pairing", () => {
    const record = (key: string, owner: string, size: number, savedAt: number) => ({
      key,
      owner,
      size,
      savedAt,
    });
    const conversations = Array.from({ length: CACHED_CONVERSATIONS + 2 }, (_, index) =>
      record(`conversation:${index}`, "mine", 10, index),
    );
    const gone = overflow(
      [
        record("roster", "mine", 10, 0),
        ...conversations,
        record("conversation:x", "theirs", 1, 99),
      ],
      "mine",
    );
    assert.sameMembers([...gone], ["conversation:x", "conversation:0", "conversation:1"]);
    const large = overflow(
      [
        record("roster", "mine", 10, 0),
        record("conversation:new", "mine", CACHE_SIZE - 10, 2),
        record("conversation:old", "mine", 10, 1),
      ],
      "mine",
    );
    assert.deepStrictEqual([...large], ["conversation:old"]);
    assert.sameMembers([...overflow([record("roster", "mine", 10, 0)], null)], ["roster"]);
  });

  it.effect("resyncs a conversation after a reconnect, never blank and never doubled", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const network = yield* TestPlatform.TestNetwork;
      const connection = yield* Connection;
      const botId = yield* createBot("Echo");
      const target: EntryTarget = { _tag: "conversation", botId };
      const first = yield* botSays(botId, "one");
      if (first._tag !== "message") return assert.fail("A bot message was not stored as one");
      yield* botSays(botId, "two");

      const conversation = yield* (yield* Conversations).open(target);
      const before = yield* waitFor(
        conversation.state,
        (state) => state.phase === "ready" && entryIds(state).length >= 2,
      );
      const seen: Array<ConversationState> = [];
      const unsubscribe = conversation.state.subscribe(() => seen.push(conversation.state.get()));

      yield* network.set("offline");
      yield* network.dropSockets;
      yield* waitFor(connection.state, (state) => state._tag === "offline");
      yield* waitFor(conversation.state, (state) => state.stale);
      // Changed while the client was away: one entry edited, one added.
      const entries = yield* Server.Entries;
      yield* entries.update({ ...first, text: "one, edited" });
      const third = yield* botSays(botId, "three");
      yield* network.set("online");

      const after = yield* waitFor(
        conversation.state,
        (state) => !state.stale && entryIds(state).includes(third.id),
      );
      unsubscribe();
      const ids = entryIds(after);
      assert.deepStrictEqual(ids, [...new Set(ids)]);
      assert.deepStrictEqual(ids, [...entryIds(before), third.id]);
      const edited = after.items.find((item) => item._tag === "message" && item.id === first.id);
      assert.strictEqual(edited?._tag === "message" && edited.text, "one, edited");
      for (const state of seen) assert.isAtLeast(entryIds(state).length, entryIds(before).length);
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("shows a sent message at once and keeps one copy through a dropped socket", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const { gate, sends } = yield* Taps;
      const network = yield* TestPlatform.TestNetwork;
      const conversations = yield* Conversations;
      const botId = yield* createBot("Courier");
      const target: EntryTarget = { _tag: "conversation", botId };
      const conversation = yield* conversations.open(target);
      yield* waitFor(conversation.state, (state) => state.phase === "ready");

      yield* gate.close;
      const sending = yield* Effect.forkChild(conversations.send({ target, text: "hello" }));
      const optimistic = yield* waitFor(conversation.state, (state) =>
        state.items.some((item) => item._tag === "outgoing"),
      );
      const outgoing = optimistic.items.find((item) => item._tag === "outgoing");
      if (outgoing?._tag !== "outgoing") return assert.fail("No outgoing message");
      assert.deepStrictEqual(messageStatus(outgoing), { _tag: "sending" });

      // The socket drops while the server holds the command; the client sends
      // it again, with the same id, once it is back.
      assert.strictEqual(yield* Queue.take(sends), outgoing.commandId);
      yield* network.dropSockets;
      assert.strictEqual(yield* Queue.take(sends), outgoing.commandId);
      yield* gate.open;
      const result = yield* Fiber.join(sending);

      assert.strictEqual(result._tag, "done");
      const confirmed = yield* waitFor(
        conversation.state,
        (state) => !state.items.some((item) => item._tag === "outgoing"),
      );
      const copies = confirmed.items.filter(
        (item) => item._tag === "message" && item.commandId === outgoing.commandId,
      );
      assert.strictEqual(copies.length, 1);
      const [copy] = copies;
      assert.deepStrictEqual(copy?._tag === "message" && messageStatus(copy), { _tag: "queued" });
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect(
    "shows the operator's reactions at once, and sends them in the order picked, through a dropped socket",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const { reacts, silentReacts } = yield* Taps;
        const network = yield* TestPlatform.TestNetwork;
        const conversations = yield* Conversations;
        const botId = yield* createBot("Courier");
        const sent = yield* conversations.send({
          target: { _tag: "conversation", botId },
          text: "Shall we ship it?",
        });
        if (sent._tag !== "done") return assert.fail("The message was not sent");

        const conversation = yield* conversations.open({ _tag: "conversation", botId });
        const shown = (state: ConversationState) =>
          state.items.flatMap((item) =>
            item._tag === "message" && item.id === sent.value
              ? (item.reactions ?? []).map((reaction) => reaction.emoji)
              : [],
          );
        yield* waitFor(
          conversation.state,
          (state) => !state.stale && entryIds(state).includes(sent.value),
        );

        // 👍 gets no answer before the socket drops, and 👎 is picked meanwhile:
        // each shows at once, 👍 is sent again on the next socket, and 👎 only after it.
        silentReacts.count = 1;
        const first = yield* Effect.forkChild(conversations.react(sent.value, emoji("👍")), {
          startImmediately: true,
        });
        assert.deepStrictEqual(shown(conversation.state.get()), [emoji("👍")]);
        assert.strictEqual(yield* Queue.take(reacts), "👍");
        const second = yield* Effect.forkChild(conversations.react(sent.value, emoji("👎")), {
          startImmediately: true,
        });
        assert.deepStrictEqual(shown(conversation.state.get()), [emoji("👎")]);
        // Time enough for a request to reach the server: 👎 waits for 👍's answer.
        yield* Effect.sleep(Duration.millis(300));
        assert.strictEqual(yield* Queue.size(reacts), 0);
        yield* network.dropSockets;
        assert.strictEqual((yield* Fiber.join(first))._tag, "done");
        assert.strictEqual((yield* Fiber.join(second))._tag, "done");
        assert.deepStrictEqual(Arr.fromIterable(yield* Queue.takeAll(reacts)), [
          emoji("👍"),
          emoji("👎"),
        ]);
        assert.deepStrictEqual(shown(conversation.state.get()), [emoji("👎")]);
      }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("answers a card once when it is submitted twice", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const { gate, answers } = yield* Taps;
      const conversations = yield* Conversations;
      const actions = yield* Actions;
      const botId = yield* createBot("Asker");
      const card = yield* botAsks(botId);
      const conversation = yield* conversations.open({ _tag: "conversation", botId });
      yield* waitFor(conversation.state, (state) => entryIds(state).includes(card.id));

      yield* gate.close;
      const a = yield* picking(card, "A");
      const pick = (answer: CardAnswer) => conversations.answerCard(card.id, answer);
      const first = yield* Effect.forkChild(pick(a));
      yield* waitFor(
        actions.state,
        (state) => state.get(cardAction(card.id))?._tag === "submitting",
      );
      const second = yield* Effect.forkChild(pick(yield* picking(card, "B")));
      yield* gate.open;

      assert.deepStrictEqual(yield* Fiber.join(first), { _tag: "done", value: undefined });
      assert.deepStrictEqual(yield* Fiber.join(second), { _tag: "done", value: undefined });
      yield* Queue.take(answers);
      assert.strictEqual(yield* Queue.size(answers), 0);
      const answered = yield* waitFor(conversation.state, (state) =>
        state.items.some(
          (item) =>
            item._tag === "question" && item.id === card.id && item.status._tag === "answered",
        ),
      );
      const resolved = answered.items.find(
        (item) => item._tag === "question" && item.id === card.id,
      );
      assert.deepStrictEqual(resolved?._tag === "question" && resolved.status, {
        _tag: "answered",
        answers: a.answers,
      });
      // Once the resolved card has arrived, nothing is held for it any more.
      yield* waitFor(actions.state, (state) => !state.has(cardAction(card.id)));
    }).pipe(Effect.scoped, Effect.provide(client()), onItsOwnServer),
  );

  // One conversation across devices: two devices, each paired on its own.

  it.effect("shows a message sent on one device on the other", () =>
    acrossDevices((a, b, botId) =>
      Effect.gen(function* () {
        const target: EntryTarget = { _tag: "conversation", botId };
        const onB = yield* b.conversations.open(target);
        yield* waitFor(onB.state, (state) => state.phase === "ready");

        const sent = yield* a.conversations.send({ target, text: "sent from the laptop" });
        if (sent._tag !== "done") return assert.fail(`The message was not sent: ${sent._tag}`);

        const shown = yield* waitFor(onB.state, (state) => entryIds(state).includes(sent.value));
        const message = shown.items.find(
          (item) => item._tag !== "outgoing" && item.id === sent.value,
        );
        assert.strictEqual(message?._tag === "message" && message.text, "sent from the laptop");
      }),
    ),
  );

  it.effect(
    "resolves on one device a question answered on the other, and refuses a late answer",
    () =>
      acrossDevices((a, b, botId) =>
        Effect.gen(function* () {
          const target: EntryTarget = { _tag: "conversation", botId };
          const card = yield* botAsks(botId);
          const onA = yield* a.conversations.open(target);
          const onB = yield* b.conversations.open(target);
          yield* waitFor(onA.state, (state) => entryIds(state).includes(card.id));
          yield* waitFor(onB.state, (state) => entryIds(state).includes(card.id));

          const pickedOnB = yield* picking(card, "B");
          assert.deepStrictEqual(yield* b.conversations.answerCard(card.id, pickedOnB), {
            _tag: "done",
            value: undefined,
          });
          const statusOn = (state: ConversationState) => {
            const item = state.items.find(
              (candidate) => candidate._tag !== "outgoing" && candidate.id === card.id,
            );
            return item?._tag === "question" ? item.status : null;
          };
          const resolved = yield* waitFor(
            onA.state,
            (state) => statusOn(state)?._tag !== "pending",
          );
          const answeredOnB: ReturnType<typeof statusOn> = {
            _tag: "answered",
            answers: pickedOnB.answers,
          };
          assert.deepStrictEqual(statusOn(resolved), answeredOnB);

          const late = yield* a.conversations.answerCard(card.id, yield* picking(card, "A"));
          if (late._tag !== "failed" || late.failure._tag !== "refused") {
            return assert.fail(`A resolved question took another answer: ${late._tag}`);
          }
          const refusal = late.failure.error;
          assert.strictEqual(refusal._tag === "Conflict" && refusal.reason, "card-closed");
          assert.deepStrictEqual(statusOn(onA.state.get()), answeredOnB);
        }),
      ).pipe(onItsOwnServer),
  );

  it.effect(
    "sends a message written offline once it reconnects, once, as another device watches",
    () =>
      acrossDevices((a, b, botId) =>
        Effect.gen(function* () {
          const target: EntryTarget = { _tag: "conversation", botId };
          const onA = yield* a.conversations.open(target);
          const onB = yield* b.conversations.open(target);
          yield* waitFor(onA.state, (state) => state.phase === "ready");
          yield* waitFor(onB.state, (state) => state.phase === "ready");

          const text = "written on the train";
          yield* a.network.set("offline");
          yield* waitFor(a.connection.state, (state) => state._tag === "offline");
          yield* a.drafts.setText(target, text);
          assert.strictEqual(yield* a.drafts.send(target), "sent");
          const [outgoing] = outgoingIn(onA.state.get());
          if (outgoing === undefined) return assert.fail("The message is not shown as on its way");
          // Any copy counts, whatever command made it.
          const isIt = (item: ConversationItem) => item._tag === "message" && item.text === text;

          yield* a.network.set("online");
          yield* whenStored(a.storage, "outbox", outgoing.commandId, sent);
          const kept = yield* (yield* Server.Entries).latest(target, 100);
          assert.strictEqual(
            kept.filter((entry) => entry._tag === "message" && entry.text === text).length,
            1,
          );
          const { sends } = yield* Taps;
          const sentCommands = yield* Queue.clear(sends);
          assert.deepStrictEqual(
            sentCommands.filter((commandId) => commandId === outgoing.commandId),
            [outgoing.commandId],
          );

          const onBNow = yield* waitFor(onB.state, (state) => state.items.some(isIt));
          assert.strictEqual(onBNow.items.filter(isIt).length, 1);
          const onANow = yield* waitFor(
            onA.state,
            (state) => outgoingIn(state).length === 0 && state.items.some(isIt),
          );
          assert.strictEqual(onANow.items.filter(isIt).length, 1);
        }),
      ),
  );

  it.effect("keeps one device's drafts when another device is revoked", () =>
    acrossDevices((a, b, botId) =>
      Effect.gen(function* () {
        const target: EntryTarget = { _tag: "conversation", botId };
        const key = targetKey(target);
        yield* a.drafts.setText(target, "half a reply on A");
        yield* b.drafts.setText(target, "a note on B");
        yield* whenStored(a.storage, "drafts", key, holds("half a reply on A"));
        yield* whenStored(b.storage, "drafts", key, holds("a note on B"));

        assert.deepStrictEqual(yield* a.devices.revoke(b.deviceId), {
          _tag: "done",
          value: undefined,
        });
        // B's pairing ended, and its drafts went with it, there and on the device.
        yield* waitFor(b.connection.state, (state) => state._tag === "unpaired");
        yield* waitFor(b.drafts.state, (drafts) => drafts.size === 0);
        yield* whenStored(b.storage, "drafts", key, (record) => !present(record));

        assert.strictEqual(a.drafts.state.get().get(key)?.text, "half a reply on A");
        assert.isTrue(
          holds("half a reply on A")(
            (yield* a.storage.readAll("drafts").pipe(Effect.orDie)).get(key),
          ),
        );
        assert.isTrue(isConnected(a.connection.state.get()));
      }),
    ),
  );

  it.effect("sends a message an earlier launch left unsent, once", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const device = TestPlatform.makeDevice();

      // The first launch sends while the server holds the command, then ends.
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const botId = yield* createBot("Patient");
        yield* gate.close;
        yield* (yield* Conversations).enqueue({
          target: { _tag: "conversation", botId },
          text: "still there?",
        });
        const commandId = yield* Queue.take(sends);
        return { botId, commandId, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      yield* whenStored(device.storage, "outbox", first.commandId, pending);

      // The next launch on the same device sends it with the same command id.
      yield* Effect.gen(function* () {
        const conversations = yield* Conversations;
        const conversation = yield* conversations.open({
          _tag: "conversation",
          botId: first.botId,
        });
        assert.strictEqual(yield* Queue.take(sends), first.commandId);
        yield* gate.open;
        const delivered = yield* waitFor(
          conversation.state,
          (state) =>
            state.phase === "ready" &&
            !state.items.some((item) => item._tag === "outgoing") &&
            state.items.some(
              (item) => item._tag === "message" && item.commandId === first.commandId,
            ),
        );
        const copies = delivered.items.filter(
          (item) => item._tag === "message" && item.commandId === first.commandId,
        );
        assert.strictEqual(copies.length, 1);
        yield* whenStored(device.storage, "outbox", first.commandId, sent);
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect("sends two messages queued offline in the order they were written", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const { gate, sends } = yield* Taps;
      const network = yield* TestPlatform.TestNetwork;
      const connection = yield* Connection;
      const drafts = yield* Drafts;
      const botId = yield* createBot("Orderly");
      const target: EntryTarget = { _tag: "conversation", botId };
      const conversation = yield* (yield* Conversations).open(target);
      yield* waitFor(conversation.state, (state) => state.phase === "ready");

      yield* network.set("offline");
      yield* waitFor(connection.state, (state) => state._tag === "offline");
      for (const text of ["first", "second"]) {
        yield* drafts.setText(target, text);
        assert.strictEqual(yield* drafts.send(target), "sent");
      }
      const queued = conversation.state
        .get()
        .items.flatMap((item) => (item._tag === "outgoing" ? [item.commandId] : []));
      assert.strictEqual(queued.length, 2);

      yield* gate.close;
      yield* network.set("online");
      assert.strictEqual(yield* Queue.take(sends), queued[0]);
      // The second waits until the server has answered the first.
      const early = yield* Queue.take(sends).pipe(Effect.timeoutOption("100 millis"));
      assert.isTrue(Option.isNone(early));
      yield* gate.open;
      assert.strictEqual(yield* Queue.take(sends), queued[1]);

      const delivered = yield* waitFor(
        conversation.state,
        (state) => !state.items.some((item) => item._tag === "outgoing"),
      );
      assert.deepStrictEqual(
        delivered.items.flatMap((item) => (item._tag === "message" ? [item.commandId] : [])),
        queued,
      );
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect(
    "sends the window quick access shows with the draft, its picture after the draft's files",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const drafts = yield* Drafts;
        const botId = yield* createBot("Watchful");
        const target: EntryTarget = { _tag: "conversation", botId };
        const conversation = yield* (yield* Conversations).open(target);
        yield* waitFor(conversation.state, (state) => state.phase === "ready");
        const picture = {
          name: "Firefox.png",
          body: new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
        };
        const lookingAt = { app: "Firefox", title: "Pull request #346" };

        // The window alone is no message.
        assert.strictEqual(
          yield* drafts.send(target, undefined, Effect.succeed({ lookingAt })),
          "empty",
        );

        yield* drafts.setText(target, "what changed here?");
        yield* drafts.attach(target, [
          { name: "notes.txt", body: new Blob(["notes"], { type: "text/plain" }) },
        ]);
        yield* waitFor(drafts.state, (state) =>
          (state.get(targetKey(target))?.files ?? []).every((file) => file._tag === "ready"),
        );
        // Typed while the picture is still on its way: the message is what Send was pressed on.
        const taken = yield* Deferred.make<{
          lookingAt: typeof lookingAt;
          picture: typeof picture;
        }>();
        const sending = yield* drafts
          .send(target, undefined, Deferred.await(taken))
          .pipe(Effect.forkScoped);
        yield* waitFor(drafts.state, (state) => state.get(targetKey(target))?.sending === true);
        yield* drafts.setText(target, "what changed here? and why");
        yield* Deferred.succeed(taken, { lookingAt, picture });
        assert.strictEqual(yield* Fiber.join(sending), "sent");
        const delivered = yield* waitFor(conversation.state, (state) =>
          state.items.some((item) => item._tag === "message"),
        );
        const [message] = delivered.items.flatMap((item) =>
          item._tag === "message" ? [item] : [],
        );
        assert.deepStrictEqual(message?.lookingAt, lookingAt);
        assert.strictEqual(message?.text, "what changed here?");
        assert.deepStrictEqual(
          message?.attachments.map((file) => file.name),
          ["notes.txt", "Firefox.png"],
        );

        // A picture the message cannot take is refused before it uploads, and nothing goes.
        yield* drafts.setText(target, "and these?");
        yield* drafts.attach(
          target,
          Array.from({ length: 10 }, (_, index) => ({
            name: `page-${index}.txt`,
            body: new Blob(["page"], { type: "text/plain" }),
          })),
        );
        yield* waitFor(drafts.state, (state) =>
          (state.get(targetKey(target))?.files ?? []).every((file) => file._tag === "ready"),
        );
        assert.strictEqual(
          yield* drafts.send(target, undefined, Effect.succeed({ lookingAt, picture })),
          "picture-failed",
        );
        const kept = drafts.state.get().get(targetKey(target));
        assert.isFalse(kept?.sending);
        assert.strictEqual(kept?.files.length, 10);
        assert.strictEqual(
          conversation.state.get().items.filter((item) => item._tag !== "message").length,
          0,
        );
      }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("is saving a draft until the device keeps the file it shows uploaded", () =>
    Effect.gen(function* () {
      const commitGate = yield* Latch.make(true);
      const device = TestPlatform.makeDevice({ commitGate });
      yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const drafts = yield* Drafts;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Careful") };
        const key = targetKey(target);
        yield* commitGate.close;
        yield* drafts.attach(target, [
          { name: "notes.txt", body: new Blob(["notes"], { type: "text/plain" }) },
        ]);

        // Uploaded, but the device does not keep it in the draft yet.
        yield* waitFor(drafts.state, (state) =>
          (state.get(key)?.files ?? []).some((file) => file._tag === "ready"),
        );
        assert.isTrue(drafts.saving.get());
        const before = yield* device.storage.readAll("drafts").pipe(Effect.orDie);
        assert.isFalse(before.has(key));

        yield* commitGate.open;
        yield* waitFor(drafts.saving, (saving) => !saving);
        const after = yield* device.storage.readAll("drafts").pipe(Effect.orDie);
        assert.isTrue(holds("notes.txt")(after.get(key)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(commitGate.open),
        Effect.provide(client(Option.none(), device)),
      );
    }),
  );

  it.effect(
    "shows the message and clears the draft at Send, takes no edits and sends nothing until it is kept",
    () =>
      Effect.gen(function* () {
        const commitGate = yield* Latch.make(true);
        const committing = yield* Queue.unbounded<void>();
        const device = TestPlatform.makeDevice({ commitGate, committing });
        yield* Effect.gen(function* () {
          yield* pairAndConnect;
          const { sends } = yield* Taps;
          const drafts = yield* Drafts;
          const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Steady") };
          const key = targetKey(target);
          const conversation = yield* (yield* Conversations).open(target);
          yield* waitFor(conversation.state, (state) => state.phase === "ready");
          yield* drafts.setText(target, "as written");
          yield* whenStored(device.storage, "drafts", key, present);
          yield* commitGate.close;
          yield* Queue.clear(committing);
          yield* Queue.clear(sends);

          const sending = yield* Effect.forkChild(drafts.send(target));
          // The transaction that keeps it has started, and is held.
          yield* Queue.take(committing);
          const shown = conversation.state
            .get()
            .items.filter((item) => item._tag === "outgoing" && item.text === "as written");
          assert.deepStrictEqual(
            shown.map((item) => item._tag === "outgoing" && item.status._tag),
            ["sending"],
          );
          yield* drafts.setText(target, "typed after Send");
          yield* drafts.attach(target, [
            { name: "late.txt", body: new Blob(["late"], { type: "text/plain" }) },
          ]);
          assert.deepStrictEqual(drafts.state.get().get(key), {
            text: "",
            mentions: [],
            quotes: [],
            pages: [],
            files: [],
            sending: true,
          });
          yield* Effect.sleep("50 millis");
          assert.strictEqual(yield* Queue.size(sends), 0);

          yield* commitGate.open;
          assert.strictEqual(yield* Fiber.join(sending), "sent");
          assert.isUndefined(drafts.state.get().get(key));
          const [stored] = yield* unsent(device.storage);
          assert.strictEqual(yield* Queue.take(sends), stored);
          yield* waitFor(conversation.state, (state) =>
            state.items.some((item) => item._tag === "message" && item.commandId === stored),
          );
          assert.strictEqual(yield* Queue.size(sends), 0);
        }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      }),
  );

  it.effect("takes the message out and gives the draft back when the device cannot keep it", () =>
    Effect.gen(function* () {
      let refusing = false;
      const device = TestPlatform.makeDevice({ refuseCommits: () => refusing });
      yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const { sends } = yield* Taps;
        const drafts = yield* Drafts;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Full") };
        const key = targetKey(target);
        const conversation = yield* (yield* Conversations).open(target);
        yield* waitFor(conversation.state, (state) => state.phase === "ready");
        yield* drafts.setText(target, "not lost");
        yield* whenStored(device.storage, "drafts", key, present);
        refusing = true;
        yield* Queue.clear(sends);

        assert.strictEqual(yield* drafts.send(target), "not-kept");
        assert.strictEqual(drafts.state.get().get(key)?.text, "not lost");
        assert.strictEqual(drafts.state.get().get(key)?.sending, false);
        assert.isFalse(conversation.state.get().items.some((item) => item._tag === "outgoing"));
        yield* Effect.sleep("50 millis");
        assert.strictEqual(yield* Queue.size(sends), 0);
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
    }),
  );

  it.effect("sends a draft two tabs hold once, and the other tab shows what is left", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Twins") };
        yield* (yield* Drafts).setText(target, "only once");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* gate.close;
      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          // Both tabs read the same draft; each sends it from what it read.
          const results = yield* Effect.all([one.send(first.target), two.send(first.target)], {
            concurrency: "unbounded",
          });

          assert.deepStrictEqual(results.toSorted(), ["changed-elsewhere", "sent"]);
          assert.strictEqual((yield* unsent(device.storage)).length, 1);
          assert.isUndefined(one.state.get().get(key));
          assert.isUndefined(two.state.get().get(key));
          yield* Queue.take(sends);
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(gate.open),
        Effect.provide(client(first.credential, device)),
      );
    }),
  );

  it.effect(
    "shows a draft another tab sent instead of writing it back, and restores on request",
    () =>
      Effect.gen(function* () {
        const { gate, sends } = yield* Taps;
        const device = TestPlatform.makeDevice();
        const first = yield* Effect.gen(function* () {
          yield* pairAndConnect;
          const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Echoes") };
          yield* (yield* Drafts).setText(target, "as read");
          yield* whenStored(device.storage, "drafts", targetKey(target), present);
          return { target, credential: yield* savedCredential };
        }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
        const key = targetKey(first.target);
        const outbox = unsent(device.storage);

        yield* gate.close;
        yield* Effect.gen(function* () {
          const one = yield* Drafts;
          yield* Effect.gen(function* () {
            const two = yield* Drafts;
            const noticed = yield* Stream.runHead(two.changedElsewhere).pipe(
              Effect.forkChild({ startImmediately: true }),
            );
            assert.strictEqual(yield* one.send(first.target), "sent");
            yield* Queue.take(sends);

            // The second tab still shows the draft as it read it, and goes on writing.
            yield* two.setText(first.target, "as read, and more");

            assert.deepStrictEqual(
              yield* Fiber.join(noticed),
              Option.some({ target: first.target, whileSending: false, displaced: true }),
            );
            assert.isUndefined(two.state.get().get(key));
            yield* whenStored(device.storage, "drafts", key, noDraft);
            assert.strictEqual((yield* outbox).length, 1);

            yield* two.restore(first.target);
            assert.strictEqual(two.state.get().get(key)?.text, "as read, and more");
            yield* whenStored(
              device.storage,
              "drafts",
              key,
              (record) => record?.includes("as read, and more") === true,
            );
            assert.strictEqual((yield* outbox).length, 1);
          }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
        }).pipe(
          Effect.scoped,
          Effect.ensuring(gate.open),
          // A tab the other hears nothing of: what it sent is found only as the other writes.
          Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
        );
      }),
  );

  it.effect("shows in every tab the draft one of them keeps, as it is kept", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return { botId: yield* createBot("Mirrored"), credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const target: EntryTarget = { _tag: "conversation", botId: first.botId };
      const key = targetKey(target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          const noticed = yield* Stream.runHead(two.changedElsewhere).pipe(
            Effect.forkChild({ startImmediately: true }),
          );

          // What one tab keeps, the other shows, having done nothing itself.
          yield* one.setText(target, "typed in one");
          yield* waitFor(two.state, (state) => state.get(key)?.text === "typed in one");
          assert.deepStrictEqual(
            yield* Fiber.join(noticed),
            Option.some({ target, whileSending: false, displaced: false }),
          );

          // The other goes on from there: nothing is displaced, and the first shows it.
          yield* two.setText(target, "typed in one, then in two");
          yield* waitFor(
            one.state,
            (state) => state.get(key)?.text === "typed in one, then in two",
          );
          assert.isFalse(two.offers.get().has(key));
          assert.isFalse(one.offers.get().has(key));

          // Emptied in one, it is empty in the other.
          yield* one.setText(target, "");
          yield* waitFor(two.state, (state) => !state.has(key));
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect("sends from one tab after another tab wrote and sent the same draft", () =>
    Effect.gen(function* () {
      const { sends } = yield* Taps;
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return { botId: yield* createBot("Relayed"), credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const target: EntryTarget = { _tag: "conversation", botId: first.botId };
      const key = targetKey(target);

      yield* Effect.gen(function* () {
        // This tab is open all along, and types only at the end.
        const two = yield* Drafts;
        yield* Effect.gen(function* () {
          const one = yield* Drafts;
          yield* one.setText(target, "from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          // The tab that only watches has it, before it is sent from the other.
          yield* waitFor(two.state, (state) => state.get(key)?.text === "from one");
          assert.strictEqual(yield* one.send(target), "sent");
          yield* Queue.take(sends);
          yield* whenStored(device.storage, "drafts", key, noDraft);
          yield* waitFor(two.state, (state) => !state.has(key));
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));

        // Typed and sent at once, before this tab has kept it: it goes, and nothing is put aside.
        yield* two.setText(target, "from two");
        assert.strictEqual(yield* two.send(target), "sent");
        yield* Queue.take(sends);
        assert.isFalse(two.offers.get().has(key));
        yield* whenStored(device.storage, "drafts", key, noDraft);
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect("loses neither tab's text when two tabs change the same draft", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Shared") };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* one.setText(first.target, "shared, from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          const noticed = yield* Stream.runHead(two.changedElsewhere).pipe(
            Effect.forkChild({ startImmediately: true }),
          );

          yield* two.setText(first.target, "shared, from two");

          assert.deepStrictEqual(
            yield* Fiber.join(noticed),
            Option.some({ target: first.target, whileSending: false, displaced: true }),
          );
          assert.strictEqual(two.state.get().get(key)?.text, "shared, from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          yield* two.restore(first.target);
          yield* whenStored(device.storage, "drafts", key, holds("from two"));
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect(
    "keeps another tab's change made while Send waited on the window that goes with it",
    () =>
      Effect.gen(function* () {
        const device = TestPlatform.makeDevice();
        const first = yield* Effect.gen(function* () {
          yield* pairAndConnect;
          const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Rivals") };
          return { target, credential: yield* savedCredential };
        }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
        const key = targetKey(first.target);

        yield* Effect.gen(function* () {
          const one = yield* Drafts;
          yield* Effect.gen(function* () {
            const two = yield* Drafts;
            yield* two.setText(first.target, "written in two");
            yield* whenStored(device.storage, "drafts", key, holds("written in two"));
            // One has two's text in front of it before it writes over it: typed over a
            // draft it had not heard of yet, its text would be offered back instead.
            yield* waitFor(one.state, (state) => state.get(key)?.text === "written in two");
            const window = yield* Deferred.make<WindowContext>();
            const sending = yield* two
              .send(first.target, undefined, Deferred.await(window))
              .pipe(Effect.forkChild({ startImmediately: true }));
            yield* waitFor(two.state, (state) => state.get(key)?.sending === true);

            yield* one.setText(first.target, "written in one meanwhile");
            yield* waitFor(
              two.state,
              (state) => state.get(key)?.text === "written in one meanwhile",
            );
            // A picture the message cannot take: nothing goes, and what one wrote stays.
            yield* Deferred.succeed(window, {
              lookingAt: { app: "Example Browser" },
              picture: {
                name: `${"x".repeat(MAX_ATTACHMENT_NAME_LENGTH)}.jpg`,
                body: new Blob([new Uint8Array([0xff, 0xd8])], { type: "image/jpeg" }),
              },
            });
            assert.strictEqual(yield* Fiber.join(sending), "changed-elsewhere");
            assert.strictEqual(two.state.get().get(key)?.text, "written in one meanwhile");
            yield* whenStored(device.storage, "drafts", key, holds("written in one meanwhile"));
          }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }),
  );

  it.effect("sends nothing when another tab's change replaces the draft while Send waits", () =>
    Effect.gen(function* () {
      const commitGate = yield* Latch.make(true);
      const committing = yield* Queue.unbounded<void>();
      const device = TestPlatform.makeDevice({ commitGate, committing });
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Rivals") };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* one.setText(first.target, "shared, from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          const noticed = yield* Stream.runHead(two.changedElsewhere).pipe(
            Effect.forkChild({ startImmediately: true }),
          );

          // The second tab's autosave holds the draft, waiting on the device, as Send is pressed.
          yield* commitGate.close;
          yield* Queue.clear(committing);
          yield* two.setText(first.target, "shared, from two");
          yield* Queue.take(committing);
          const sending = yield* two
            .send(first.target)
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* commitGate.open;

          assert.strictEqual(yield* Fiber.join(sending), "changed-elsewhere");
          assert.deepStrictEqual(
            yield* Fiber.join(noticed),
            Option.some({ target: first.target, whileSending: true, displaced: true }),
          );
          assert.strictEqual(two.state.get().get(key)?.text, "shared, from one");
          assert.strictEqual((yield* unsent(device.storage)).length, 0);
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect("never writes back a draft Send moved while its autosave waited", () =>
    Effect.gen(function* () {
      const commitGate = yield* Latch.make(true);
      const device = TestPlatform.makeDevice({ commitGate });
      yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const drafts = yield* Drafts;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Hasty") };
        const later: EntryTarget = { _tag: "conversation", botId: yield* createBot("Later") };

        yield* commitGate.close;
        yield* drafts.setText(target, "typed and sent at once");
        const sending = yield* drafts
          .send(target)
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* commitGate.open;
        assert.strictEqual(yield* Fiber.join(sending), "sent");
        yield* Queue.take((yield* Taps).sends);

        // Drafts are kept one after another: once a later one is, the sent one had its turn.
        yield* drafts.setText(later, "afterwards");
        yield* whenStored(device.storage, "drafts", targetKey(later), present);
        const stored = yield* device.storage.readAll("drafts").pipe(Effect.orDie);
        assert.isTrue(noDraft(stored.get(targetKey(target))));
        assert.isUndefined(drafts.state.get().get(targetKey(target)));
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
    }),
  );

  it.effect("keeps a file still uploading when another tab changes the draft", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Uploader") };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* one.setText(first.target, "shared, from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          const noticed = yield* Stream.runHead(two.changedElsewhere).pipe(
            Effect.forkChild({ startImmediately: true }),
          );

          yield* two.attach(first.target, [
            { name: "slow.txt", body: new Blob(["slow"], { type: "text/plain" }) },
          ]);
          yield* two.setText(first.target, "shared, from two");

          const notice = yield* Fiber.join(noticed);
          const shown = two.state.get().get(key);
          // Its file follows the text the other tab kept.
          assert.strictEqual(shown?.text, `shared, from one${FILE_MARK}`);
          assert.deepStrictEqual(
            shown?.files.map((file) => [file._tag, file._tag === "ready" ? null : file.name]),
            [["uploading", "slow.txt"]],
          );
          assert.deepStrictEqual(
            notice,
            Option.some({ target: first.target, whileSending: false, displaced: true }),
          );
        }).pipe(
          Effect.scoped,
          Effect.provide(client(first.credential, device, neverAnswers(HTTP_PATHS.attachments))),
        );
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect("keeps a file this tab uploaded when another tab changed the draft first", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Keeper") };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* one.setText(first.target, "shared, from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          const noticed = yield* Stream.runHead(two.changedElsewhere).pipe(
            Effect.forkChild({ startImmediately: true }),
          );

          // Its upload ends, and its write finds the draft changed.
          yield* two.attach(first.target, [
            { name: "notes.txt", body: new Blob(["notes"], { type: "text/plain" }) },
          ]);
          yield* Fiber.join(noticed);

          const shown = two.state.get().get(key);
          // Its file follows the text the other tab kept.
          assert.strictEqual(shown?.text, `shared, from one${FILE_MARK}`);
          assert.deepStrictEqual(
            shown?.files.map((file) => (file._tag === "ready" ? file.attachment.name : file._tag)),
            ["notes.txt"],
          );
          yield* whenStored(
            device.storage,
            "drafts",
            key,
            (record) => holds("from one")(record) && holds("notes.txt")(record),
          );
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect("offers no restore when this tab held only what the device kept", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Settled") };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* one.setText(first.target, "shared, from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          const noticed = yield* Stream.runHead(two.changedElsewhere).pipe(
            Effect.forkChild({ startImmediately: true }),
          );

          assert.strictEqual(yield* two.send(first.target), "changed-elsewhere");
          const notice = yield* Fiber.join(noticed);

          // Restoring would put back what the other tab replaced.
          yield* two.restore(first.target);
          assert.strictEqual(two.state.get().get(key)?.text, "shared, from one");
          assert.deepStrictEqual(
            notice,
            Option.some({ target: first.target, whileSending: true, displaced: false }),
          );
          assert.strictEqual((yield* unsent(device.storage)).length, 0);
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect("offers back mentions another tab displaced with the same text", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const botId = yield* createBot("Wren");
        const target: EntryTarget = { _tag: "conversation", botId };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, botId, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);
      const text = "@Wren, have a look";
      const picked = { _tag: "bot", botId: first.botId, label: "Wren", position: 0 } as const;

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          // One tab types the name; the other picks it, in the same text.
          yield* one.setText(first.target, text);
          yield* whenStored(device.storage, "drafts", key, holds("have a look"));
          yield* two.setText(first.target, text, [picked]);
          yield* waitFor(
            two.state,
            (state) => state.get(key)?.text === text && state.get(key)?.mentions.length === 0,
          );

          // The pick is not lost without a word: it is on offer, and comes back.
          assert.isTrue(two.offers.get().has(key));
          yield* two.restore(first.target);
          assert.deepStrictEqual(two.state.get().get(key)?.mentions, [picked]);
          yield* whenStored(device.storage, "drafts", key, holds('"label":"Wren"'));
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect("keeps offering text another tab displaced through a later change", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Offered") };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* one.setText(first.target, "shared, from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          const notices = yield* two.changedElsewhere.pipe(
            Stream.take(2),
            Stream.runCollect,
            Effect.forkChild({ startImmediately: true }),
          );
          yield* two.setText(first.target, "shared, from two");
          yield* waitFor(two.state, (state) => state.get(key)?.text === "shared, from one");

          // Before this tab restores its text, the other tab clears the draft,
          // and a file this tab uploads finds it changed again.
          yield* one.setText(first.target, "");
          yield* whenStored(device.storage, "drafts", key, noDraft);
          yield* two.attach(first.target, [
            { name: "later.txt", body: new Blob(["later"], { type: "text/plain" }) },
          ]);

          // The second change displaced nothing new: the first offer stays.
          assert.deepStrictEqual(
            [...(yield* Fiber.join(notices))],
            [
              { target: first.target, whileSending: false, displaced: true },
              { target: first.target, whileSending: false, displaced: false },
            ],
          );
          yield* two.restore(first.target);
          yield* whenStored(
            device.storage,
            "drafts",
            key,
            (record) => holds("from two")(record) && holds("later.txt")(record),
          );
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect("offers the newer of two texts another tab displaced", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Twice") };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* one.setText(first.target, "from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          yield* two.setText(first.target, "older, from two");
          yield* waitFor(two.state, (state) => state.get(key)?.text === "from one");
          const older = two.offers.get().get(key);

          yield* one.setText(first.target, "from one again");
          yield* whenStored(device.storage, "drafts", key, holds("from one again"));
          yield* two.setText(first.target, "newer, from two");
          yield* waitFor(two.state, (state) => state.get(key)?.text === "from one again");
          // A new offer, though one was already in view, so it is announced again.
          const newer = two.offers.get().get(key);
          assert.isTrue(older !== undefined && newer !== undefined && newer > older);

          yield* two.restore(first.target);
          yield* whenStored(device.storage, "drafts", key, holds("newer, from two"));
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: each change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect("offers displaced text until it is restored or dismissed, not only when told", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Held") };
        yield* (yield* Drafts).setText(target, "shared");
        yield* whenStored(device.storage, "drafts", targetKey(target), present);
        return { target, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const key = targetKey(first.target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* one.setText(first.target, "from one");
          yield* whenStored(device.storage, "drafts", key, holds("from one"));
          yield* two.setText(first.target, "from two");
          yield* waitFor(two.state, (state) => state.get(key)?.text === "from one");
          assert.isTrue(two.offers.get().has(key));

          // Long after the notice, and after this tab writes something else, it is still on offer.
          yield* two.setText(first.target, "from one, and two goes on");
          yield* whenStored(device.storage, "drafts", key, holds("two goes on"));
          assert.isTrue(two.offers.get().has(key));

          yield* two.dismiss(first.target);
          assert.isFalse(two.offers.get().has(key));
          yield* two.restore(first.target);
          assert.strictEqual(two.state.get().get(key)?.text, "from one, and two goes on");
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its change is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect(
    "keeps a draft longer than a message can hold through a reload, and does not send it",
    () =>
      Effect.gen(function* () {
        const device = TestPlatform.makeDevice();
        const long = "x".repeat(MAX_MESSAGE_LENGTH + 1);
        const first = yield* Effect.gen(function* () {
          yield* pairAndConnect;
          const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Verbose") };
          yield* (yield* Drafts).setText(target, long);
          yield* whenStored(device.storage, "drafts", targetKey(target), present);
          return { target, credential: yield* savedCredential };
        }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));

        yield* Effect.gen(function* () {
          const drafts = yield* Drafts;
          assert.strictEqual(drafts.state.get().get(targetKey(first.target))?.text, long);
          assert.strictEqual(yield* drafts.send(first.target), "too-long");
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }),
  );

  it.effect("sends one conversation's messages from two tabs one at a time, in order", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return { botId: yield* createBot("Relay"), credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const target: EntryTarget = { _tag: "conversation", botId: first.botId };

      yield* gate.close;
      yield* Effect.gen(function* () {
        const one = yield* Conversations;
        const conversation = yield* one.open(target);
        yield* one.enqueue({ target, text: "first" });
        const firstId = yield* Queue.take(sends);

        yield* Effect.gen(function* () {
          yield* (yield* Conversations).enqueue({ target, text: "second" });
          // The first tab holds the conversation until the server answers its message.
          const early = yield* Queue.take(sends).pipe(Effect.timeoutOption("100 millis"));
          assert.isTrue(Option.isNone(early));
          yield* gate.open;
          const secondId = yield* Queue.take(sends);
          assert.notStrictEqual(secondId, firstId);

          const delivered = yield* waitFor(
            conversation.state,
            (state) =>
              state.items.filter((item) => item._tag === "message").length === 2 &&
              !state.items.some((item) => item._tag === "outgoing"),
          );
          assert.deepStrictEqual(
            delivered.items.flatMap((item) => (item._tag === "message" ? [item.commandId] : [])),
            [firstId, secondId],
          );
          // Each went once: the second tab finds nothing left to send.
          const again = yield* Queue.take(sends).pipe(Effect.timeoutOption("100 millis"));
          assert.isTrue(Option.isNone(again));
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(gate.open),
        Effect.provide(client(first.credential, device)),
      );
    }),
  );

  it.effect("sends a message another tab kept offline once that tab has closed", () =>
    Effect.gen(function* () {
      const { sends } = yield* Taps;
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return { botId: yield* createBot("Handover"), credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const target: EntryTarget = { _tag: "conversation", botId: first.botId };
      const goOffline = Effect.gen(function* () {
        yield* (yield* TestPlatform.TestNetwork).set("offline");
        yield* waitFor((yield* Connection).state, (state) => state._tag === "offline");
      });

      yield* Effect.gen(function* () {
        yield* goOffline;
        // Another tab, offline too, keeps a message and closes before it can send it.
        const commandId = yield* Effect.gen(function* () {
          yield* goOffline;
          const drafts = yield* Drafts;
          yield* drafts.setText(target, "left behind");
          assert.strictEqual(yield* drafts.send(target), "sent");
          const [kept] = yield* unsent(device.storage);
          return kept;
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
        if (commandId === undefined) return assert.fail("No message kept");

        yield* (yield* TestPlatform.TestNetwork).set("online");
        assert.strictEqual(yield* Queue.take(sends), commandId);
        yield* whenStored(device.storage, "outbox", commandId, sent);
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect("refuses a file still uploading that no longer fits the draft another tab kept", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return { botId: yield* createBot("Crowded"), credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const target: EntryTarget = { _tag: "conversation", botId: first.botId };
      const key = targetKey(target);

      yield* Effect.gen(function* () {
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* two.attach(target, [
            { name: "late.txt", body: new Blob(["late"], { type: "text/plain" }) },
          ]);

          // The first tab keeps a draft of as many files as a message can carry.
          yield* one.attach(
            target,
            Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE }, (_, index) => ({
              name: `file-${index}.txt`,
              body: new Blob([`file ${index}`], { type: "text/plain" }),
            })),
          );
          const uploaded = yield* waitFor(
            one.state,
            (state) =>
              (state.get(key)?.files ?? []).filter((file) => file._tag === "ready").length ===
              MAX_ATTACHMENTS_PER_MESSAGE,
          );
          const ids = (uploaded.get(key)?.files ?? []).flatMap((file) =>
            file._tag === "ready" ? [file.attachment.id] : [],
          );
          yield* whenStored(device.storage, "drafts", key, (record) =>
            ids.every((id) => record?.includes(id) === true),
          );
          const noticed = yield* Stream.runHead(two.changedElsewhere).pipe(
            Effect.forkChild({ startImmediately: true }),
          );

          yield* two.setText(target, "from two");
          yield* Fiber.join(noticed);

          assert.deepStrictEqual(
            two.state
              .get()
              .get(key)
              ?.files.map((file) => [file._tag, file._tag === "failed" ? file.problem : null]),
            [...ids.map(() => ["ready", null]), ["failed", "too-many"]],
          );
          assert.strictEqual(yield* two.send(target), "not-ready");
          assert.strictEqual((yield* unsent(device.storage)).length, 0);
        }).pipe(
          Effect.scoped,
          Effect.provide(client(first.credential, device, neverAnswers(HTTP_PATHS.attachments))),
        );
      }).pipe(
        Effect.scoped,
        // A tab the other hears nothing of: its draft is found only as the other writes.
        Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
      );
    }),
  );

  it.effect("keeps, and does not send, a draft with more files than a message can carry", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return { botId: yield* createBot("Overloaded"), credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const target: EntryTarget = { _tag: "conversation", botId: first.botId };
      const key = targetKey(target);
      // As an earlier version, which allowed more files, kept it.
      const files = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, (_, index) => ({
        id: `kept-${index}`,
        name: `file-${index}.txt`,
        mediaType: "text/plain",
        size: 1,
      }));
      yield* device.storage
        .write(
          "drafts",
          key,
          JSON.stringify({
            revision: "earlier",
            pairing: Option.getOrThrow(first.credential).deviceId,
            text: "all of them",
            mentions: [],
            files,
          }),
        )
        .pipe(Effect.orDie);

      yield* Effect.gen(function* () {
        const drafts = yield* Drafts;
        const kept = drafts.state.get().get(key);
        assert.strictEqual(kept?.files.length, MAX_ATTACHMENTS_PER_MESSAGE + 1);
        assert.strictEqual(yield* drafts.send(target), "too-many-files");
        assert.deepStrictEqual(drafts.state.get().get(key), kept);
        assert.strictEqual((yield* unsent(device.storage)).length, 0);
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect("finds the draft changed when another tab sent one this tab never saw", () =>
    Effect.gen(function* () {
      const { sends } = yield* Taps;
      const device = TestPlatform.makeDevice();
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        return { botId: yield* createBot("Blank"), credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      const target: EntryTarget = { _tag: "conversation", botId: first.botId };
      const key = targetKey(target);

      yield* Effect.gen(function* () {
        // This tab reads no draft.
        const one = yield* Drafts;
        yield* Effect.gen(function* () {
          const two = yield* Drafts;
          yield* two.setText(target, "from two");
          yield* whenStored(device.storage, "drafts", key, holds("from two"));
          assert.strictEqual(yield* two.send(target), "sent");
          yield* whenStored(device.storage, "outbox", yield* Queue.take(sends), sent);
        }).pipe(
          Effect.scoped,
          // It closed before it told the other tab of anything.
          Effect.provide(client(first.credential, { ...device, window: device.unannounced })),
        );
        const noticed = yield* Stream.runHead(one.changedElsewhere).pipe(
          Effect.forkChild({ startImmediately: true }),
        );

        yield* one.setText(target, "from one");

        assert.deepStrictEqual(
          yield* Fiber.join(noticed),
          Option.some({ target, whileSending: false, displaced: true }),
        );
        assert.isUndefined(one.state.get().get(key));
        assert.isTrue(
          noDraft((yield* device.storage.readAll("drafts").pipe(Effect.orDie)).get(key)),
        );
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect("keeps the draft when the device cannot keep the message", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const { sends } = yield* Taps;
      const drafts = yield* Drafts;
      const botId = yield* createBot("Careful");
      const target: EntryTarget = { _tag: "conversation", botId };
      const conversation = yield* (yield* Conversations).open(target);
      yield* waitFor(conversation.state, (state) => state.phase === "ready");

      yield* drafts.setText(target, "do not lose me");
      assert.strictEqual(yield* drafts.send(target), "not-kept");

      assert.deepStrictEqual(drafts.state.get().get(targetKey(target)), {
        text: "do not lose me",
        mentions: [],
        quotes: [],
        pages: [],
        files: [],
        sending: false,
      });
      assert.isFalse(conversation.state.get().items.some((item) => item._tag === "outgoing"));
      assert.strictEqual(yield* Queue.size(sends), 0);
    }).pipe(
      Effect.scoped,
      Effect.provide(client(Option.none(), TestPlatform.makeDevice({ refuseCommits: () => true }))),
    ),
  );

  it.effect("drops a message sent again once accepted, and shows its entry in the history", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const device = TestPlatform.makeDevice();

      // The server accepts the message, and the device loses its answer: the
      // record is still on the device, as after a crash.
      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const botId = yield* createBot("Chatty");
        yield* gate.close;
        yield* (yield* Conversations).enqueue({
          target: { _tag: "conversation", botId },
          text: "long ago",
        });
        const commandId = yield* Queue.take(sends);
        const records = yield* device.storage.readAll("outbox").pipe(Effect.orDie);
        const record = records.get(commandId);
        if (record === undefined) return assert.fail("The message was not kept");
        yield* gate.open;
        yield* whenStored(device.storage, "outbox", commandId, sent);
        return { botId, commandId, record, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
      yield* device.storage.write("outbox", first.commandId, first.record).pipe(Effect.orDie);
      // More than one snapshot's worth of entries comes after it.
      for (let index = 0; index < 101; index++) yield* botSays(first.botId, `reply ${index}`);

      yield* Effect.gen(function* () {
        const conversation = yield* (yield* Conversations).open({
          _tag: "conversation",
          botId: first.botId,
        });
        assert.strictEqual(yield* Queue.take(sends), first.commandId);
        yield* whenStored(device.storage, "outbox", first.commandId, sent);
        const settled = yield* waitFor(
          conversation.state,
          (state) =>
            state.phase === "ready" && !state.items.some((item) => item._tag === "outgoing"),
        );
        const isIt = (item: ConversationState["items"][number]) =>
          item._tag === "message" && item.commandId === first.commandId;
        assert.isFalse(settled.items.some(isIt));

        // Reading back finds it where it belongs: before every reply.
        const read = yield* conversation.loadOlder.pipe(
          Effect.andThen(Effect.sync(() => conversation.state.get())),
          Effect.repeat({ until: (state) => state.items.some(isIt) || !state.hasOlder }),
        );
        const at = read.items.findIndex(isIt);
        assert.isAtLeast(at, 0);
        assert.isBelow(
          at,
          read.items.findIndex((item) => item._tag === "message" && item.author._tag === "bot"),
        );
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect("keeps a draft and its uploaded file through a reload, and sends it once", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const device = TestPlatform.makeDevice();

      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const botId = yield* createBot("Reader");
        const target: EntryTarget = { _tag: "conversation", botId };
        const drafts = yield* Drafts;
        yield* drafts.setText(target, "notes attached");
        yield* drafts.attach(target, [
          { name: "notes.txt", body: new Blob(["first line"], { type: "text/plain" }) },
        ]);
        const ready = yield* waitFor(drafts.state, (state) =>
          (state.get(targetKey(target))?.files ?? []).some((file) => file._tag === "ready"),
        );
        const [file] = ready.get(targetKey(target))?.files ?? [];
        if (file?._tag !== "ready") return assert.fail("No uploaded file");
        assert.strictEqual(file.attachment.name, "notes.txt");
        assert.strictEqual(file.attachment.size, "first line".length);
        // Kept once the writer has the uploaded file too, not only the text.
        yield* whenStored(
          device.storage,
          "drafts",
          targetKey(target),
          (record) => record?.includes(file.attachment.id) === true,
        );
        return { target, attachmentId: file.attachment.id, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));

      yield* Effect.gen(function* () {
        const drafts = yield* Drafts;
        const restored = drafts.state.get().get(targetKey(first.target));
        // Attached with no place given, the file follows the text.
        assert.strictEqual(restored?.text, `notes attached${FILE_MARK}`);
        assert.deepStrictEqual(
          restored?.files.map((file) => file._tag === "ready" && file.attachment.id),
          [first.attachmentId],
        );

        // Sending twice, as a double tap would, sends once.
        yield* gate.close;
        const results = yield* Effect.all([drafts.send(first.target), drafts.send(first.target)], {
          concurrency: "unbounded",
        });
        assert.deepStrictEqual(results.toSorted(), ["empty", "sent"]);
        assert.isUndefined(drafts.state.get().get(targetKey(first.target)));
        const commandId = yield* Queue.take(sends);
        yield* gate.open;

        const conversation = yield* (yield* Conversations).open(first.target);
        const delivered = yield* waitFor(conversation.state, (state) =>
          state.items.some((item) => item._tag === "message" && item.commandId === commandId),
        );
        const message = delivered.items.find(
          (item) => item._tag === "message" && item.commandId === commandId,
        );
        assert.deepStrictEqual(
          message?._tag === "message" && message.attachments.map((attachment) => attachment.id),
          [first.attachmentId],
        );
        assert.strictEqual(yield* Queue.size(sends), 0);
        yield* whenStored(device.storage, "drafts", targetKey(first.target), noDraft);
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect(
    "keeps each file of a draft where it was placed through a reload, and sends its place",
    () =>
      Effect.gen(function* () {
        const { sends } = yield* Taps;
        const device = TestPlatform.makeDevice();
        const upload = (name: string) => ({ name, body: new Blob([name], { type: "text/plain" }) });

        const first = yield* Effect.gen(function* () {
          yield* pairAndConnect;
          const botId = yield* createBot("Reader");
          const target: EntryTarget = { _tag: "conversation", botId };
          const key = targetKey(target);
          const drafts = yield* Drafts;
          yield* drafts.setText(target, "compare  with");
          yield* drafts.attach(target, [upload("a.txt")], 8);
          yield* drafts.attach(target, [upload("b.txt")]);
          // The first goes where the caret was; one given no place, after the text.
          yield* drafts.attach(target, [upload("c.txt")], 0);
          const ready = yield* waitFor(drafts.state, (state) => {
            const files = state.get(key)?.files ?? [];
            return files.length === 3 && files.every((file) => file._tag === "ready");
          });
          const ids = (ready.get(key)?.files ?? []).flatMap((file) =>
            file._tag === "ready" ? [file.attachment.id] : [],
          );
          yield* whenStored(device.storage, "drafts", key, (record) =>
            ids.every((id) => record?.includes(id) === true),
          );
          return { target, ids, credential: yield* savedCredential };
        }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));

        yield* Effect.gen(function* () {
          const drafts = yield* Drafts;
          const restored = drafts.state.get().get(targetKey(first.target));
          assert.strictEqual(restored?.text, `${FILE_MARK}compare ${FILE_MARK} with${FILE_MARK}`);
          assert.deepStrictEqual(
            restored?.files.map((file) => file._tag === "ready" && file.attachment.name),
            ["c.txt", "a.txt", "b.txt"],
          );

          assert.strictEqual(yield* drafts.send(first.target), "sent");
          const commandId = yield* Queue.take(sends);
          const conversation = yield* (yield* Conversations).open(first.target);
          const delivered = yield* waitFor(conversation.state, (state) =>
            state.items.some((item) => item._tag === "message" && item.commandId === commandId),
          );
          const message = delivered.items.find(
            (item) => item._tag === "message" && item.commandId === commandId,
          );
          if (message?._tag !== "message") return assert.fail("No message");
          assert.strictEqual(message.text, "compare  with");
          assert.deepStrictEqual(message.attachmentOffsets, [0, 8, 13]);
          assert.deepStrictEqual(
            message.attachments.map((attachment) => attachment.id),
            first.ids,
          );
        }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
      }),
  );

  it.effect("keeps the mentions picked in a draft through a reload", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const target: EntryTarget = { _tag: "room", roomId: RoomId.make("launch") };
      const key = targetKey(target);

      const first = yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const botId = yield* createBot("Ana Lima");
        const mentions = [
          { _tag: "bot", botId, label: "Ana Lima", position: 4 },
          { _tag: "everyone", position: 19 },
        ] as const;
        yield* (yield* Drafts).setText(target, "ask @Ana Lima, then @everyone", mentions);
        yield* whenStored(device.storage, "drafts", key, holds("Ana Lima"));
        return { mentions, credential: yield* savedCredential };
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));

      yield* Effect.gen(function* () {
        const drafts = yield* Drafts;
        assert.deepStrictEqual(drafts.state.get().get(key)?.mentions, first.mentions);
      }).pipe(Effect.scoped, Effect.provide(client(first.credential, device)));
    }),
  );

  it.effect("marks a file refused, once, when the server cannot store it privately", () => {
    const refused = { count: 0 };
    return Effect.gen(function* () {
      yield* pairAndConnect;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Careful") };
      const drafts = yield* Drafts;
      yield* drafts.attach(target, [
        { name: "notes.txt", body: new Blob(["notes"], { type: "text/plain" }) },
      ]);
      const settled = yield* waitFor(drafts.state, (state) =>
        (state.get(targetKey(target))?.files ?? []).some((file) => file._tag !== "uploading"),
      );
      assert.deepStrictEqual(
        settled
          .get(targetKey(target))
          ?.files.map((file) => [file._tag, file._tag === "failed" ? file.problem : null]),
        [["failed", "server-setup"]],
      );
      assert.strictEqual(refused.count, 1);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        client(Option.none(), TestPlatform.makeDevice(), uploadsInPrivateLocation(refused)),
      ),
    );
  });

  it.effect("refuses a file over the limits without uploading it, and holds the draft", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const botId = yield* createBot("Picky");
      const target: EntryTarget = { _tag: "conversation", botId };
      const drafts = yield* Drafts;
      yield* drafts.attach(target, [
        { name: "empty.txt", body: new Blob([], { type: "text/plain" }) },
        { name: "fine.txt", body: new Blob(["ok"], { type: "text/plain" }) },
      ]);
      const draft = drafts.state.get().get(targetKey(target));
      assert.deepStrictEqual(
        draft?.files.map((file) => [file._tag, file._tag === "failed" ? file.problem : null]),
        [
          ["failed", "empty"],
          ["uploading", null],
        ],
      );
      yield* waitFor(drafts.state, (state) =>
        (state.get(targetKey(target))?.files ?? []).some((file) => file._tag === "ready"),
      );
      assert.strictEqual(yield* drafts.send(target), "not-ready");

      const [refused] = drafts.state.get().get(targetKey(target))?.files ?? [];
      if (refused === undefined) return assert.fail("No refused file");
      yield* drafts.detach(target, refused.key);
      yield* drafts.setText(target, "just the one");
      assert.strictEqual(yield* drafts.send(target), "sent");
      yield* Queue.take((yield* Taps).sends);
    }).pipe(Effect.scoped, Effect.provide(client())),
  );
  it.effect("shows a message another tab could not deliver as not sent", () =>
    Effect.gen(function* () {
      const { sends, refusing } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Gone");
      refusing.add("for a bot that is gone");

      yield* Effect.gen(function* () {
        yield* goOffline;
        const one = yield* Conversations;
        const conversation = yield* one.open(target);
        yield* one.enqueue({ target, text: "for a bot that is gone" });
        const [kept] = outgoingIn(conversation.state.get());
        if (kept === undefined) return assert.fail("No outgoing message");

        // A connected tab delivers it, and the server refuses it.
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* Queue.take(sends), kept.commandId);
          const refused = yield* waitFor(conversation.state, (state) =>
            outgoingIn(state).some((message) => message.status._tag === "not-sent"),
          );
          assert.deepStrictEqual(
            outgoingIn(refused).map((message) => messageStatus(message)),
            [
              {
                _tag: "not-sent",
                failure: { _tag: "refused", error: new NotFound({ resource: "bot" }) },
              },
            ],
          );
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("sends again a refused message with the mentions it is given in place of its own", () =>
    Effect.gen(function* () {
      const { sends, refusing } = yield* Taps;
      const { device, botId, credential } = yield* pairedDevice("Stays");
      const text = "@Stays and @Left, have a look";
      refusing.add(text);

      yield* Effect.gen(function* () {
        const conversations = yield* Conversations;
        const left = yield* createBot("Left");
        const target = yield* createRoom("Review", [botId, left]);
        const conversation = yield* conversations.open(target);
        yield* conversations.enqueue({
          target,
          text,
          mentions: { _tag: "bots", ids: [botId, left] },
        });
        const commandId = yield* Queue.take(sends);
        yield* waitFor(conversation.state, (state) =>
          outgoingIn(state).some((message) => message.status._tag === "not-sent"),
        );

        refusing.delete(text);
        const result = yield* conversations.resend(commandId, {
          mentions: { _tag: "bots", ids: [botId] },
        });
        assert.strictEqual(result._tag, "done");
        assert.strictEqual(yield* Queue.take(sends), commandId);
        const sent = yield* waitFor(conversation.state, (state) =>
          state.items.some((item) => item._tag === "message" && item.commandId === commandId),
        );
        const message = sent.items.find(
          (item) => item._tag === "message" && item.commandId === commandId,
        );
        assert.deepStrictEqual(message?._tag === "message" && message.mentions, {
          _tag: "bots",
          ids: [botId],
        });
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect(
    "keeps the name each mention was picked by with a message not sent, through a reload",
    () =>
      Effect.gen(function* () {
        const { sends, refusing } = yield* Taps;
        const { device, target, botId, credential } = yield* pairedDevice("Wren");
        const text = "@Wren, have a look";
        refusing.add(text);
        const notSent = (state: ConversationState) =>
          outgoingIn(state).find((message) => message.status._tag === "not-sent");

        yield* Effect.gen(function* () {
          const conversation = yield* (yield* Conversations).open(target);
          const drafts = yield* Drafts;
          yield* drafts.setText(target, text, [{ _tag: "bot", botId, label: "Wren", position: 0 }]);
          const addressing = {
            mentions: { _tag: "bots", ids: [botId] },
            labels: [{ botId, label: "Wren" }],
          } as const;
          assert.strictEqual(yield* drafts.send(target, addressing), "sent");
          yield* Queue.take(sends);
          yield* waitFor(conversation.state, (state) => notSent(state) !== undefined);
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));

        yield* Effect.gen(function* () {
          const conversation = yield* (yield* Conversations).open(target);
          const state = yield* waitFor(conversation.state, (shown) => notSent(shown) !== undefined);
          assert.deepStrictEqual(notSent(state)?.labels, [{ botId, label: "Wren" }]);
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }),
  );

  it.effect("does nothing when Retry finds the message discarded in another tab", () =>
    Effect.gen(function* () {
      const { sends, refusing } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Refuser");
      refusing.add("refused, then discarded");
      const notSent = (state: ConversationState) =>
        outgoingIn(state).some((message) => message.status._tag === "not-sent");

      yield* Effect.gen(function* () {
        const one = yield* Conversations;
        const conversation = yield* one.open(target);
        yield* one.enqueue({ target, text: "refused, then discarded" });
        const commandId = yield* Queue.take(sends);
        yield* waitFor(conversation.state, notSent);

        yield* Effect.gen(function* () {
          const two = yield* Conversations;
          yield* waitFor((yield* two.open(target)).state, notSent);
          yield* two.discard(commandId);
          // The first tab's Retry comes before it reads the outbox again.
          assert.deepStrictEqual(yield* one.resend(commandId), {
            _tag: "failed",
            failure: { _tag: "unexpected" },
          });
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));

        const again = yield* Queue.take(sends).pipe(Effect.timeoutOption("200 millis"));
        assert.isTrue(Option.isNone(again));
        assert.deepStrictEqual(yield* unsent(device.storage), []);
        yield* waitFor(conversation.state, (state) => outgoingIn(state).length === 0);
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("sends from a connected tab what a tab was sending when it went offline", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Handoff");

      yield* gate.close;
      yield* Effect.gen(function* () {
        yield* (yield* Conversations).enqueue({ target, text: "half way" });
        const commandId = yield* Queue.take(sends);
        // The server holds the message as the network goes.
        yield* goOffline;

        yield* Effect.gen(function* () {
          yield* waitFor((yield* Connection).state, isConnected);
          const resent = yield* Queue.take(sends).pipe(Effect.timeoutOption("2 seconds"));
          assert.deepStrictEqual(resent, Option.some(commandId));
          yield* gate.open;
          yield* whenStored(device.storage, "outbox", commandId, sent);
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(gate.open),
        Effect.provide(client(credential, device)),
      );
    }),
  );

  it.effect("settles a send another tab delivered, and does not send it again", () =>
    Effect.gen(function* () {
      const { sends, applied } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Proxy");

      yield* Effect.gen(function* () {
        yield* goOffline;
        const one = yield* Conversations;
        const sending = yield* Effect.forkChild(one.send({ target, text: "through a peer" }), {
          startImmediately: true,
        });

        // A connected tab delivers it while this one is offline.
        const commandId = yield* Effect.gen(function* () {
          const delivered = yield* Queue.take(sends);
          yield* whenStored(device.storage, "outbox", delivered, sent);
          return delivered;
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
        const entryId = applied.get(commandId);
        if (entryId === undefined) return assert.fail("The server did not apply it");
        assert.deepStrictEqual(yield* Fiber.join(sending), { _tag: "done", value: entryId });

        yield* (yield* TestPlatform.TestNetwork).set("online");
        yield* waitFor((yield* Connection).state, isConnected);
        const again = yield* Queue.take(sends).pipe(Effect.timeoutOption("300 millis"));
        assert.isTrue(Option.isNone(again));
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("sends a message whose tab closed before telling the others", () =>
    Effect.gen(function* () {
      const { sends } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Quiet");

      yield* Effect.gen(function* () {
        yield* waitFor((yield* Connection).state, isConnected);
        // Another tab, offline, keeps a message and closes without a word.
        const commandId = yield* Effect.gen(function* () {
          yield* goOffline;
          const conversations = yield* Conversations;
          const conversation = yield* conversations.open(target);
          yield* conversations.enqueue({ target, text: "said nothing" });
          return outgoingIn(conversation.state.get())[0]?.commandId;
        }).pipe(
          Effect.scoped,
          Effect.provide(client(credential, { ...device, window: device.unannounced })),
        );
        if (commandId === undefined) return assert.fail("No message kept");

        assert.strictEqual(yield* Queue.take(sends), commandId);
        yield* whenStored(device.storage, "outbox", commandId, sent);
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("sends messages kept in the same millisecond in the order they were kept", () =>
    Effect.gen(function* () {
      const { sends } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Hasty");
      const texts = ["one", "two", "three", "four", "five", "six"];

      yield* Effect.gen(function* () {
        const conversations = yield* Conversations;
        const conversation = yield* conversations.open(target);
        yield* goOffline;
        for (const text of texts) yield* conversations.enqueue({ target, text });

        yield* (yield* TestPlatform.TestNetwork).set("online");
        const delivered = yield* waitFor(
          conversation.state,
          (state) =>
            state.phase === "ready" &&
            outgoingIn(state).length === 0 &&
            state.items.filter((item) => item._tag === "message").length === texts.length,
        );
        const order = delivered.items.flatMap((item) =>
          item._tag === "message" ? [{ text: item.text, commandId: item.commandId }] : [],
        );
        assert.deepStrictEqual(
          order.map((item) => item.text),
          texts,
        );
        // Each went once, in that order.
        const received = yield* Effect.forEach(texts, () => Queue.take(sends));
        assert.deepStrictEqual(
          received,
          order.map((item) => item.commandId),
        );
      }).pipe(atOneInstant, Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("does nothing when Discard finds a later attempt refused the same way", () =>
    Effect.gen(function* () {
      const { sends, refusing } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Stubborn");
      refusing.add("refused twice");
      const notSent = (state: ConversationState) =>
        outgoingIn(state).some((message) => message.status._tag === "not-sent");

      yield* Effect.gen(function* () {
        const one = yield* Conversations;
        const conversation = yield* one.open(target);
        yield* one.enqueue({ target, text: "refused twice" });
        const commandId = yield* Queue.take(sends);
        yield* waitFor(conversation.state, notSent);
        // This tab reads the outbox no more: it is offline, and nobody tells it anything.
        yield* goOffline;

        // Another tab sends it again, and the server refuses it the same way.
        yield* Effect.gen(function* () {
          const two = yield* Conversations;
          yield* waitFor((yield* two.open(target)).state, notSent);
          assert.strictEqual((yield* two.resend(commandId))._tag, "failed");
        }).pipe(
          Effect.scoped,
          Effect.provide(client(credential, { ...device, window: device.unannounced })),
        );
        assert.strictEqual(yield* Queue.take(sends), commandId);

        // This tab's Discard is for the attempt it saw, which is over.
        yield* one.discard(commandId);
        assert.deepStrictEqual(yield* unsent(device.storage), [commandId]);
        assert.isTrue(notSent(conversation.state.get()));
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("answers a Retry from the outbox after it, not from a read made before", () =>
    Effect.gen(function* () {
      const { sends, refusing } = yield* Taps;
      const readGate = yield* Latch.make(true);
      const reading = yield* Queue.unbounded<void>();
      const { device, target, credential } = yield* pairedDevice("Second chance", {
        readGate,
        reading,
      });
      refusing.add("refused, then taken");

      yield* Effect.gen(function* () {
        const conversations = yield* Conversations;
        const conversation = yield* conversations.open(target);
        yield* conversations.enqueue({ target, text: "refused, then taken" });
        const commandId = yield* Queue.take(sends);
        yield* waitFor(conversation.state, (state) =>
          outgoingIn(state).some((message) => message.status._tag === "not-sent"),
        );
        refusing.delete("refused, then taken");

        // A read of the outbox has found it refused, and is held before this tab follows it.
        yield* readGate.close;
        yield* Queue.take(reading);
        const retrying = yield* conversations
          .resend(commandId)
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* readGate.open;

        assert.strictEqual((yield* Fiber.join(retrying))._tag, "done");
        assert.strictEqual(yield* Queue.take(sends), commandId);
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("records an answer the device could not record, and never sends it again", () => {
    let full = false;
    return Effect.gen(function* () {
      const { gate, sends, refusing } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Full disk", {
        refuseCommits: () => full,
      });
      refusing.add("refused while the disk was full");

      yield* Effect.gen(function* () {
        const conversations = yield* Conversations;
        const conversation = yield* conversations.open(target);
        yield* gate.close;
        yield* conversations.enqueue({ target, text: "refused while the disk was full" });
        const commandId = yield* Queue.take(sends);
        // The device fills up while the server holds the message.
        full = true;
        yield* gate.open;

        const shown = yield* waitFor(conversation.state, (state) =>
          outgoingIn(state).some((message) => message.status._tag === "unrecorded"),
        );
        assert.deepStrictEqual(
          outgoingIn(shown).map((message) => messageStatus(message)),
          [{ _tag: "unrecorded" }],
        );
        // Sweeps go by, and none sends it again.
        const again = yield* Queue.take(sends).pipe(Effect.timeoutOption("400 millis"));
        assert.isTrue(Option.isNone(again));

        full = false;
        const recorded = yield* waitFor(conversation.state, (state) =>
          outgoingIn(state).some((message) => message.status._tag === "not-sent"),
        );
        assert.deepStrictEqual(
          outgoingIn(recorded).map((message) => messageStatus(message)),
          [
            {
              _tag: "not-sent",
              failure: { _tag: "refused", error: new NotFound({ resource: "bot" }) },
            },
          ],
        );
        assert.deepStrictEqual(yield* unsent(device.storage), [commandId]);
        assert.strictEqual(yield* Queue.size(sends), 0);
      }).pipe(
        Effect.scoped,
        Effect.ensuring(gate.open),
        Effect.provide(client(credential, device)),
      );
    });
  });

  it.effect("shows a refusal recorded offline once the outbox can be read again", () => {
    let full = false;
    // The read after the answer is recorded fails once.
    let failNextRead = false;
    let armed = false;
    return Effect.gen(function* () {
      const { gate, sends, refusing } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Flaky disk", {
        refuseCommits: () => {
          if (full) return true;
          if (armed) {
            armed = false;
            failNextRead = true;
          }
          return false;
        },
        refuseReads: () => {
          if (!failNextRead) return false;
          failNextRead = false;
          return true;
        },
      });
      refusing.add("refused, recorded offline");

      yield* Effect.gen(function* () {
        const conversations = yield* Conversations;
        const conversation = yield* conversations.open(target);
        yield* gate.close;
        yield* conversations.enqueue({ target, text: "refused, recorded offline" });
        yield* Queue.take(sends);
        full = true;
        yield* gate.open;
        yield* waitFor(conversation.state, (state) =>
          outgoingIn(state).some((message) => message.status._tag === "unrecorded"),
        );

        // Offline, nothing reads the outbox again but this window's own retries.
        yield* goOffline;
        armed = true;
        full = false;
        const recorded = yield* waitFor(conversation.state, (state) =>
          outgoingIn(state).some((message) => message.status._tag === "not-sent"),
        );
        assert.deepStrictEqual(
          outgoingIn(recorded).map((message) => messageStatus(message)._tag),
          ["not-sent"],
        );
      }).pipe(
        Effect.scoped,
        Effect.ensuring(gate.open),
        Effect.provide(client(credential, device)),
      );
    });
  });

  it.effect("drops a message another tab delivered once the history loaded starts after it", () =>
    Effect.gen(function* () {
      const { sends } = yield* Taps;
      const { device, target, botId, credential } = yield* pairedDevice("Busy");

      yield* Effect.gen(function* () {
        yield* goOffline;
        const one = yield* Conversations;
        const conversation = yield* one.open(target);
        yield* one.enqueue({ target, text: "delivered next door" });

        // A connected tab delivers it, and this one learns that the server has it.
        const commandId = yield* Effect.gen(function* () {
          const delivered = yield* Queue.take(sends);
          yield* whenStored(device.storage, "outbox", delivered, sent);
          return delivered;
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
        yield* waitFor(conversation.state, (state) =>
          outgoingIn(state).some((message) => message.status._tag === "accepted"),
        );
        // More than a snapshot's worth of entries comes after it.
        for (let index = 0; index < 101; index++) yield* botSays(botId, `reply ${index}`);

        yield* (yield* TestPlatform.TestNetwork).set("online");
        const settled = yield* waitFor(
          conversation.state,
          (state) => state.phase === "ready" && outgoingIn(state).length === 0,
        );
        assert.isTrue(settled.hasOlder);
        assert.isFalse(
          settled.items.some((item) => item._tag === "message" && item.commandId === commandId),
        );
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("drops it too when this tab learns of the delivery only once it reconnects", () =>
    Effect.gen(function* () {
      const { sends } = yield* Taps;
      const { device, target, botId, credential } = yield* pairedDevice("Busier");

      yield* Effect.gen(function* () {
        yield* goOffline;
        const one = yield* Conversations;
        const conversation = yield* one.open(target);
        yield* one.enqueue({ target, text: "delivered without a word" });

        // A connected tab that tells nobody delivers it.
        yield* Effect.gen(function* () {
          const delivered = yield* Queue.take(sends);
          yield* whenStored(device.storage, "outbox", delivered, sent);
        }).pipe(
          Effect.scoped,
          Effect.provide(client(credential, { ...device, window: device.unannounced })),
        );
        assert.deepStrictEqual(
          outgoingIn(conversation.state.get()).map((message) => message.status._tag),
          ["sending"],
        );
        for (let index = 0; index < 101; index++) yield* botSays(botId, `later ${index}`);

        yield* (yield* TestPlatform.TestNetwork).set("online");
        const settled = yield* waitFor(
          conversation.state,
          (state) => state.phase === "ready" && outgoingIn(state).length === 0,
        );
        assert.isTrue(settled.hasOlder);
        assert.strictEqual(yield* Queue.size(sends), 0);
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("keeps, and does not send, a draft whose images together are over the limit", () =>
    Effect.gen(function* () {
      const { sends } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Gallery");
      const key = targetKey(target);
      // As many of the largest images as a message's images may add up to, and one more,
      // kept as a draft can be when another tab changed it.
      const images = Array.from(
        { length: Math.floor(MAX_INLINE_IMAGES_SIZE / MAX_INLINE_IMAGE_SIZE) + 1 },
        (_, index) => ({
          id: `image-${index}`,
          name: `image-${index}.png`,
          mediaType: "image/png",
          size: MAX_INLINE_IMAGE_SIZE,
        }),
      );
      assert.isAtMost(images.length, MAX_ATTACHMENTS_PER_MESSAGE);
      yield* device.storage
        .write(
          "drafts",
          key,
          JSON.stringify({
            revision: "earlier",
            pairing: Option.getOrThrow(credential).deviceId,
            text: "",
            mentions: [],
            files: images,
          }),
        )
        .pipe(Effect.orDie);

      yield* Effect.gen(function* () {
        const drafts = yield* Drafts;
        const kept = drafts.state.get().get(key);
        assert.strictEqual(yield* drafts.send(target), "images-too-large");
        assert.deepStrictEqual(drafts.state.get().get(key), kept);

        const ready = (kept?.files ?? []).flatMap((file) =>
          file._tag === "ready" ? [file.attachment] : [],
        );
        const refused = yield* (yield* Conversations)
          .send({ target, text: "", attachments: ready })
          .pipe(Effect.flip);
        assert.strictEqual(refused.problem, "images-too-large");

        assert.deepStrictEqual(yield* unsent(device.storage), []);
        assert.strictEqual(yield* Queue.size(sends), 0);
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("keeps a newer pairing when a tab learns late that the old one ended", () =>
    Effect.gen(function* () {
      const { device, target, credential } = yield* pairedDevice("Paired twice");
      const key = targetKey(target);
      const tickets = yield* Latch.make(true);
      const heard = yield* Latch.make(false);

      // A slow tab: it runs other tabs' broadcasts late, and its next socket ticket waits.
      yield* Effect.gen(function* () {
        const slow = yield* Connection;
        const slowDrafts = yield* Drafts;
        yield* waitFor(slow.state, isConnected);
        yield* tickets.close;

        yield* Effect.gen(function* () {
          const connection = yield* Connection;
          yield* waitFor(connection.state, isConnected);
          // This tab signs out, which closes the slow tab's socket, pairs again, and writes.
          assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });
          yield* pairAndConnect;
          const paired = Option.map(yield* savedCredential, (stored) => stored.deviceId);
          yield* (yield* Drafts).setText(target, "written after pairing again");
          yield* whenStored(device.storage, "drafts", key, holds("written after pairing again"));

          // Only now is the slow tab refused, for the pairing that ended.
          yield* tickets.open;
          const settled = yield* waitFor(
            slow.state,
            (state) => isConnected(state) || state._tag === "unpaired",
          );
          assert.strictEqual(settled._tag, "connected");
          yield* waitFor(
            slowDrafts.state,
            (drafts) => drafts.get(key)?.text === "written after pairing again",
          );
          assert.deepStrictEqual(
            Option.map(yield* savedCredential, (stored) => stored.deviceId),
            paired,
          );
          assert.isTrue(isConnected(connection.state.get()));
          yield* whenStored(device.storage, "drafts", key, holds("written after pairing again"));
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.andThen(tickets.open, heard.open)),
        Effect.provide(
          client(
            credential,
            { ...device, credentials: () => device.credentials(heard) },
            heldAt(HTTP_PATHS.socketTicket, tickets),
          ),
        ),
      );
    }),
  );

  it.effect("keeps a pairing made while a tab signs out, with what it wrote", () =>
    Effect.gen(function* () {
      const { device, target, credential } = yield* pairedDevice("Signed out under");
      const key = targetKey(target);
      const tickets = yield* Latch.make(true);
      const heard = yield* Latch.make(false);

      // The tab that signs out: it hears other tabs late, its next socket
      // ticket waits, and the server's answer to its revocation is lost.
      yield* Effect.gen(function* () {
        const leaving = yield* Connection;
        const leavingDrafts = yield* Drafts;
        const network = yield* TestPlatform.TestNetwork;
        const signOut = yield* SignOut;
        yield* waitFor(leaving.state, isConnected);

        yield* Effect.gen(function* () {
          const connection = yield* Connection;
          yield* waitFor(connection.state, isConnected);
          yield* tickets.close;
          yield* network.loseReplies(true);
          const signingOut = yield* signOut.run.pipe(Effect.forkChild({ startImmediately: true }));

          // The revocation reaches this tab first, which pairs again and writes.
          yield* waitFor(connection.state, (state) => state._tag === "unpaired");
          yield* pairAndConnect;
          const paired = yield* savedCredential;
          if (Option.isNone(paired)) return assert.fail("The new pairing was not saved");
          yield* (yield* Drafts).setText(target, "written after pairing again");
          yield* whenStored(device.storage, "drafts", key, holds("written after pairing again"));

          // The tab signing out follows the new pairing before its revocation is answered.
          yield* heard.open;
          yield* waitFor(leaving.pairing, (pairing) => pairing === paired.value.deviceId);
          yield* network.loseReplies(false);
          yield* tickets.open;

          assert.strictEqual((yield* Fiber.join(signingOut))._tag, "paired-anew");
          assert.deepStrictEqual(
            Option.map(yield* savedCredential, (stored) => stored.deviceId),
            Option.some(paired.value.deviceId),
          );
          yield* whenStored(device.storage, "drafts", key, holds("written after pairing again"));
          yield* waitFor(
            leavingDrafts.state,
            (drafts) => drafts.get(key)?.text === "written after pairing again",
          );
          assert.isTrue(isConnected(connection.state.get()));
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.andThen(tickets.open, heard.open)),
        Effect.provide(
          client(
            credential,
            { ...device, credentials: () => device.credentials(heard) },
            heldAt(HTTP_PATHS.socketTicket, tickets),
          ),
        ),
      );
    }),
  );

  it.effect("erases at launch the drafts and messages a pairing that ended left behind", () =>
    Effect.gen(function* () {
      const { device, target, credential } = yield* pairedDevice("Left over");
      const key = targetKey(target);
      yield* Effect.gen(function* () {
        yield* goOffline;
        yield* (yield* Drafts).setText(target, "from a pairing that ended");
        yield* whenStored(device.storage, "drafts", key, present);
        yield* (yield* Conversations).enqueue({ target, text: "never to be sent" });
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      // The pairing ends, and the browser closes before its text is erased.
      if (Option.isNone(credential)) return assert.fail("The pairing was not saved");
      yield* device.credentials().clear(credential.value, "refused").pipe(Effect.orDie);

      yield* Effect.gen(function* () {
        assert.strictEqual((yield* Drafts).state.get().size, 0);
        assert.strictEqual((yield* device.storage.readAll("drafts").pipe(Effect.orDie)).size, 0);
        assert.strictEqual((yield* device.storage.readAll("outbox").pipe(Effect.orDie)).size, 0);
      }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
    }),
  );

  it.effect("takes no change to a draft while the drafts of a new pairing load", () =>
    Effect.gen(function* () {
      const readGate = yield* Latch.make(true);
      const { device, target, credential } = yield* pairedDevice("Switched", { readGate });
      const key = targetKey(target);
      const heard = yield* Latch.make(false);
      const tickets = yield* Latch.make(true);

      // A tab that hears of the new pairing only once it is made, and follows
      // it directly: its next socket ticket waits, so the server cannot
      // refuse the old pairing first.
      yield* Effect.gen(function* () {
        const drafts = yield* Drafts;
        yield* waitFor((yield* Connection).state, isConnected);
        yield* drafts.setText(target, "the old pairing's");
        yield* whenStored(device.storage, "drafts", key, holds("the old pairing's"));

        yield* Effect.gen(function* () {
          yield* waitFor((yield* Connection).state, isConnected);
          yield* tickets.close;
          assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });
          yield* pairAndConnect;
          yield* (yield* Drafts).setText(target, "the new pairing's");
          yield* whenStored(device.storage, "drafts", key, holds("the new pairing's"));

          yield* readGate.close;
          yield* heard.open;
          yield* waitFor(drafts.switching, (switching) => switching);
          yield* drafts.setText(target, "typed while it loads");
          assert.notStrictEqual(drafts.state.get().get(key)?.text, "typed while it loads");
          yield* readGate.open;

          yield* waitFor(drafts.switching, (switching) => !switching);
          assert.strictEqual(drafts.state.get().get(key)?.text, "the new pairing's");
          yield* whenStored(device.storage, "drafts", key, holds("the new pairing's"));
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.all([readGate.open, heard.open, tickets.open])),
        Effect.provide(
          client(
            credential,
            { ...device, credentials: () => device.credentials(heard) },
            heldAt(HTTP_PATHS.socketTicket, tickets),
          ),
        ),
      );
    }),
  );

  it.effect("keeps no message for a pairing this tab no longer follows", () => {
    const device = TestPlatform.makeDevice();
    return Effect.gen(function* () {
      yield* pairAndConnect;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Moved on") };
      const failed = yield* (yield* Conversations)
        .enqueue(
          { target, text: "for the pairing before" },
          { pairing: DeviceId.make("a-pairing-that-ended"), alongside: [], expected: [] },
        )
        .pipe(Effect.flip);
      assert.strictEqual(failed._tag, "NotPaired");
      assert.deepStrictEqual(yield* unsent(device.storage), []);
    }).pipe(Effect.provide(client(Option.none(), device)));
  });

  it.effect("writes and sends nothing of a pairing a tab learns late has ended", () =>
    Effect.gen(function* () {
      const { device, target, credential } = yield* pairedDevice("Late to hear");
      const key = targetKey(target);
      const tickets = yield* Latch.make(true);
      const heard = yield* Latch.make(false);

      // A tab that runs other tabs' broadcasts late, and whose next socket ticket waits.
      yield* Effect.gen(function* () {
        const lateDrafts = yield* Drafts;
        const lateConversations = yield* Conversations;
        yield* waitFor((yield* Connection).state, isConnected);
        yield* tickets.close;

        yield* Effect.gen(function* () {
          const drafts = yield* Drafts;
          yield* waitFor((yield* Connection).state, isConnected);
          assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });
          yield* pairAndConnect;
          yield* drafts.setText(target, "the new pairing's");
          yield* whenStored(device.storage, "drafts", key, holds("the new pairing's"));

          // The late tab still follows the pairing that ended, and writes and sends under it.
          yield* lateDrafts.setText(target, "typed under the old pairing");
          assert.strictEqual(yield* lateDrafts.send(target), "not-kept");
          assert.deepStrictEqual(
            yield* lateConversations.send({ target, text: "sent under the old pairing" }),
            { _tag: "failed", failure: { _tag: "not-paired" } },
          );

          assert.deepStrictEqual(yield* unsent(device.storage), []);
          yield* whenStored(device.storage, "drafts", key, holds("the new pairing's"));
          assert.strictEqual(drafts.state.get().get(key)?.text, "the new pairing's");
          assert.strictEqual(drafts.offers.get().size, 0);

          // Once it hears, it follows the new pairing and shows its draft.
          yield* heard.open;
          yield* tickets.open;
          yield* waitFor(lateDrafts.state, (state) => state.get(key)?.text === "the new pairing's");
          assert.strictEqual(lateDrafts.offers.get().size, 0);
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.andThen(tickets.open, heard.open)),
        Effect.provide(
          client(
            credential,
            { ...device, credentials: () => device.credentials(heard) },
            heldAt(HTTP_PATHS.socketTicket, tickets),
          ),
        ),
      );
    }),
  );

  it.effect("shows and sends nothing of an ended pairing whose text could not be erased", () => {
    let full = false;
    const device = TestPlatform.makeDevice({ refuseCommits: () => full });
    return Effect.gen(function* () {
      const network = yield* TestPlatform.TestNetwork;
      const drafts = yield* Drafts;
      const conversations = yield* Conversations;
      yield* pairAndConnect;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Not erased") };
      const key = targetKey(target);
      yield* goOffline;
      yield* drafts.setText(target, "the old pairing's draft");
      yield* whenStored(device.storage, "drafts", key, holds("the old pairing's draft"));
      yield* conversations.enqueue({ target, text: "the old pairing's message" });

      // The device refuses every write while this device signs out, so its text stays.
      full = true;
      assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "still-listed" });
      assert.strictEqual((yield* unsent(device.storage)).length, 1);
      full = false;

      yield* network.set("online");
      yield* pairAndConnect;
      yield* waitFor(drafts.switching, (switching) => !switching);
      assert.isUndefined(drafts.state.get().get(key));

      // Its own draft takes the place of the old one, with nothing offered back.
      yield* drafts.setText(target, "the new pairing's draft");
      yield* whenStored(device.storage, "drafts", key, holds("the new pairing's draft"));
      assert.strictEqual(drafts.offers.get().size, 0);

      // Its own message is the first and only one the server gets.
      const { sends } = yield* Taps;
      const conversation = yield* conversations.open(target);
      yield* conversations.enqueue({ target, text: "the new pairing's message" });
      const delivered = yield* Queue.take(sends);
      const shown = yield* waitFor(conversation.state, (state) =>
        state.items.some((item) => item._tag === "message" && item.commandId === delivered),
      );
      assert.deepStrictEqual(
        shown.items.flatMap((item) =>
          item._tag === "message" || item._tag === "outgoing" ? [item.text] : [],
        ),
        ["the new pairing's message"],
      );
      assert.strictEqual(yield* Queue.size(sends), 0);
    }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));
  });

  it.effect("signs out only its own pairing when another is made while an answer is recorded", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const commitGate = yield* Latch.make(true);
      const committing = yield* Queue.unbounded<void>();
      const { device, target, credential } = yield* pairedDevice("Recorded late", {
        commitGate,
        committing,
      });

      yield* Effect.gen(function* () {
        const leaving = yield* Connection;
        yield* waitFor(leaving.state, isConnected);
        yield* gate.close;
        yield* (yield* Conversations).enqueue({ target, text: "answered while signing out" });
        yield* Queue.take(sends);

        // The device holds the transaction that records the server's answer.
        yield* commitGate.close;
        yield* Queue.clear(committing);
        yield* gate.open;
        yield* Queue.take(committing);
        const signingOut = yield* (yield* SignOut).run.pipe(
          Effect.forkChild({ startImmediately: true }),
        );

        // Meanwhile another tab pairs anew, and this one follows it.
        yield* Effect.gen(function* () {
          const connection = yield* Connection;
          yield* waitFor(connection.state, isConnected);
          yield* pairAndConnect;
          const paired = yield* savedCredential;
          if (Option.isNone(paired)) return assert.fail("The new pairing was not saved");
          yield* waitFor(leaving.pairing, (pairing) => pairing === paired.value.deviceId);
          yield* commitGate.open;

          assert.strictEqual((yield* Fiber.join(signingOut))._tag, "paired-anew");
          assert.deepStrictEqual(
            Option.map(yield* savedCredential, (stored) => stored.deviceId),
            Option.some(paired.value.deviceId),
          );
          // The new pairing still works.
          const drafts = yield* Drafts;
          yield* drafts.setText(target, "after the other tab signed out");
          yield* whenStored(
            device.storage,
            "drafts",
            targetKey(target),
            holds("after the other tab signed out"),
          );
          assert.isTrue(isConnected(connection.state.get()));
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.andThen(gate.open, commitGate.open)),
        Effect.provide(client(credential, device)),
      );
    }),
  );

  it.effect("shows nothing of the pairing it leaves while that pairing still saves", () =>
    Effect.gen(function* () {
      const { gate, sends } = yield* Taps;
      const commitGate = yield* Latch.make(true);
      const committing = yield* Queue.unbounded<void>();
      const { device, target, credential } = yield* pairedDevice("Left at once", {
        commitGate,
        committing,
      });
      const key = targetKey(target);

      yield* Effect.gen(function* () {
        const leaving = yield* Connection;
        const conversations = yield* Conversations;
        const drafts = yield* Drafts;
        yield* waitFor(leaving.state, isConnected);
        const conversation = yield* conversations.open(target);
        yield* gate.close;
        yield* conversations.enqueue({ target, text: "delivered under the old pairing" });
        yield* Queue.take(sends);
        yield* conversations.enqueue({ target, text: "waiting under the old pairing" });

        // The device holds the transaction that records the first message's
        // answer, then the one that saves the draft, which holds the drafts' lock.
        yield* commitGate.close;
        yield* Queue.clear(committing);
        yield* gate.open;
        yield* Queue.take(committing);
        yield* drafts.setText(target, "written under the old pairing");
        yield* Queue.take(committing);
        assert.isTrue(
          outgoingIn(conversation.state.get()).some(
            (message) => message.text === "waiting under the old pairing",
          ),
        );

        // Another tab pairs anew, and this one follows it.
        yield* Effect.gen(function* () {
          yield* waitFor((yield* Connection).state, isConnected);
          yield* pairAndConnect;
          const paired = yield* savedCredential;
          if (Option.isNone(paired)) return assert.fail("The new pairing was not saved");
          yield* waitFor(leaving.pairing, (pairing) => pairing === paired.value.deviceId);

          // The old pairing's text is still being saved, and none of it shows.
          assert.isTrue(drafts.switching.get());
          assert.deepStrictEqual(outgoingIn(conversation.state.get()), []);
          assert.strictEqual(drafts.state.get().get(key), undefined);
          yield* commitGate.open;
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.andThen(gate.open, commitGate.open)),
        Effect.provide(client(credential, device)),
      );
    }),
  );

  it.effect("finds a pairing another tab made while this one signed out, before word of it", () =>
    Effect.gen(function* () {
      const commitGate = yield* Latch.make(true);
      const { device, target, credential } = yield* pairedDevice("Paired before word", {
        commitGate,
      });
      const heard = yield* Latch.make(false);

      // The tab that signs out hears other tabs late.
      yield* Effect.gen(function* () {
        const leaving = yield* Connection;
        const signOut = yield* SignOut;
        yield* waitFor(leaving.state, isConnected);
        // A draft of the pairing that ends: signing out waits while it is erased.
        yield* (yield* Drafts).setText(target, "erased on sign-out");
        yield* whenStored(device.storage, "drafts", targetKey(target), holds("erased on sign-out"));

        yield* Effect.gen(function* () {
          const other = yield* Connection;
          yield* waitFor(other.state, isConnected);
          yield* commitGate.close;
          const signingOut = yield* signOut.run.pipe(Effect.forkChild({ startImmediately: true }));

          // The server ends the pairing, and both tabs let go of it.
          yield* waitFor(leaving.state, (state) => state._tag === "unpaired");
          yield* waitFor(other.state, (state) => state._tag === "unpaired");
          // The other tab pairs anew before the tab signing out hears of it.
          yield* pairAndConnect;
          const paired = yield* savedCredential;
          if (Option.isNone(paired)) return assert.fail("The new pairing was not saved");
          yield* commitGate.open;

          assert.deepStrictEqual(yield* Fiber.join(signingOut), {
            _tag: "paired-anew",
            revoked: true,
          });
          assert.strictEqual(leaving.pairing.get(), paired.value.deviceId);
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.andThen(commitGate.open, heard.open)),
        Effect.provide(
          client(credential, { ...device, credentials: () => device.credentials(heard) }),
        ),
      );
    }),
  );

  it.effect("takes no change to drafts it could not read, and shows them once read again", () =>
    Effect.gen(function* () {
      let refusing = false;
      const { device, target, credential } = yield* pairedDevice("Unread", {
        refuseReads: () => refusing,
      });
      const key = targetKey(target);
      yield* Effect.gen(function* () {
        yield* (yield* Drafts).setText(target, "kept before the failure");
        yield* whenStored(device.storage, "drafts", key, holds("kept before the failure"));
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));

      refusing = true;
      yield* Effect.gen(function* () {
        const drafts = yield* Drafts;
        assert.isTrue(drafts.readFailed.get());
        yield* drafts.setText(target, "typed over what could not be read");
        assert.strictEqual(drafts.state.get().get(key), undefined);

        assert.isFalse(yield* drafts.retryRead);
        refusing = false;
        assert.isTrue(yield* drafts.retryRead);
        assert.isFalse(drafts.readFailed.get());
        assert.strictEqual(drafts.state.get().get(key)?.text, "kept before the failure");
        yield* whenStored(device.storage, "drafts", key, holds("kept before the failure"));
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect(
    "takes a recording that stopped while the drafts were unread once Retry reads them",
    () =>
      Effect.gen(function* () {
        let refusing = false;
        const { device, target, credential } = yield* pairedDevice("Unread recording", {
          refuseReads: () => refusing,
        });
        const key = targetKey(target);
        yield* Effect.gen(function* () {
          yield* (yield* Drafts).setText(target, "kept before the failure");
          yield* whenStored(device.storage, "drafts", key, holds("kept before the failure"));
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));

        refusing = true;
        yield* Effect.gen(function* () {
          const drafts = yield* Drafts;
          assert.isTrue(drafts.readFailed.get());
          const released = { count: 0 };
          const attaching = yield* drafts
            .attachRecording(target, recordingOf(2000, released).recording)
            .pipe(Effect.forkChild({ startImmediately: true }));
          assert.strictEqual(drafts.state.get().get(key), undefined);

          refusing = false;
          assert.isTrue(yield* drafts.retryRead);
          assert.isTrue(yield* Fiber.join(attaching));
          const draft = drafts.state.get().get(key);
          assert.strictEqual(draft?.text, `kept before the failure${FILE_MARK}`);
          assert.strictEqual(draft?.files.length, 1);
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }),
  );

  it.effect(
    "saves a draft again until the device keeps it, and says meanwhile it is not saved",
    () =>
      Effect.gen(function* () {
        let refusing = false;
        const { device, target, credential } = yield* pairedDevice("Unsaved", {
          refuseCommits: () => refusing,
        });
        const key = targetKey(target);
        yield* Effect.gen(function* () {
          const drafts = yield* Drafts;
          refusing = true;
          yield* drafts.setText(target, "held until the device keeps it");
          yield* waitFor(drafts.notSaved, (keys) => keys.has(key));

          refusing = false;
          yield* whenStored(device.storage, "drafts", key, holds("held until the device keeps it"));
          yield* waitFor(drafts.notSaved, (keys) => !keys.has(key));
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));

        yield* Effect.gen(function* () {
          const shown = (yield* Drafts).state.get().get(key);
          assert.strictEqual(shown?.text, "held until the device keeps it");
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
      }),
  );

  it.effect("holds its text when another tab's change cannot be read, and sends nothing", () =>
    Effect.gen(function* () {
      let refusing = false;
      const { device, target, credential } = yield* pairedDevice("Unreadable change", {
        refuseReads: (table) => refusing && table === "drafts",
      });
      const key = targetKey(target);
      yield* Effect.gen(function* () {
        const drafts = yield* Drafts;
        yield* drafts.setText(target, "written in this tab");
        yield* whenStored(device.storage, "drafts", key, holds("written in this tab"));
        yield* Effect.gen(function* () {
          yield* (yield* Drafts).setText(target, "written in another tab");
          yield* whenStored(device.storage, "drafts", key, holds("written in another tab"));
        }).pipe(
          Effect.scoped,
          // A tab this one hears nothing of: its change is found only as this one writes.
          Effect.provide(client(credential, { ...device, window: device.unannounced })),
        );

        refusing = true;
        yield* drafts.setText(target, "written here since");
        yield* waitFor(drafts.notSaved, (keys) => keys.has(key));
        assert.strictEqual(yield* drafts.send(target), "not-kept");
        assert.strictEqual(drafts.state.get().get(key)?.text, "written here since");
        assert.deepStrictEqual(yield* unsent(device.storage), []);

        // Read again, it shows the other tab's text and offers this one's back.
        refusing = false;
        yield* waitFor(drafts.state, (state) => state.get(key)?.text === "written in another tab");
        assert.isTrue(drafts.offers.get().has(key));
        assert.isFalse(drafts.notSaved.get().has(key));
        yield* drafts.restore(target);
        yield* whenStored(device.storage, "drafts", key, holds("written here since"));
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("uploads a file only for the pairing that took it", () =>
    Effect.gen(function* () {
      const commitGate = yield* Latch.make(true);
      const committing = yield* Queue.unbounded<void>();
      const { device, target, credential } = yield* pairedDevice("Uploads", {
        commitGate,
        committing,
      });
      const uploadGate = yield* Latch.make(false);
      const bearers: Array<string> = [];

      yield* Effect.gen(function* () {
        const connection = yield* Connection;
        const drafts = yield* Drafts;
        yield* waitFor(connection.state, isConnected);
        yield* drafts.attach(target, [
          {
            name: "old.txt",
            body: new Blob(["from the pairing that ends"], { type: "text/plain" }),
          },
        ]);
        // A save of another draft holds this tab's drafts, so they wait to drop the file.
        yield* commitGate.close;
        yield* drafts.setText({ _tag: "conversation", botId: yield* createBot("Busy") }, "saving");
        yield* Queue.take(committing);

        // Another tab signs out and pairs again; this tab follows.
        const paired = yield* Effect.gen(function* () {
          yield* waitFor((yield* Connection).state, isConnected);
          assert.strictEqual((yield* (yield* SignOut).run)._tag, "signed-out");
          yield* pairAndConnect;
          return yield* savedCredential;
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
        if (Option.isNone(paired)) return assert.fail("The new pairing was not saved");
        yield* waitFor(connection.pairing, (pairing) => pairing === paired.value.deviceId);
        yield* waitFor(connection.state, isConnected);

        // The first attempt fails now; nothing goes again, under any pairing.
        yield* uploadGate.open;
        yield* Effect.sleep("200 millis");
        assert.notInclude(bearers, `Bearer ${Redacted.value(paired.value.token)}`);
      }).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.andThen(commitGate.open, uploadGate.open)),
        Effect.provide(client(credential, device, uploadsFailingOnce(uploadGate, bearers))),
      );
    }),
  );

  it.effect("does not claim the server ended access when another tab only signed out here", () =>
    Effect.gen(function* () {
      const { device, credential } = yield* pairedDevice("Signed out twice");
      if (Option.isNone(credential)) return assert.fail("The pairing was not saved");

      yield* Effect.gen(function* () {
        const leaving = yield* Connection;
        const lossy = yield* TestPlatform.TestNetwork;
        yield* waitFor(leaving.state, isConnected);
        // The revocation never reaches the server.
        yield* lossy.loseRequests(true);
        const signingOut = yield* (yield* SignOut).run.pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        yield* lossy.requestLost;

        // Another tab, offline, signs out here only.
        yield* Effect.gen(function* () {
          yield* goOffline;
          assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "still-listed" });
        }).pipe(Effect.scoped, Effect.provide(client(credential, device)));

        assert.deepStrictEqual(yield* Fiber.join(signingOut), { _tag: "still-listed" });
        const listed = yield* (yield* Server.Devices).list(credential.value.deviceId);
        assert.isTrue(listed.some((listedDevice) => listedDevice.id === credential.value.deviceId));
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect("finds the refusal another tab recorded while this one was not connected", () =>
    Effect.gen(function* () {
      const { device, credential } = yield* pairedDevice("Refused elsewhere");
      if (Option.isNone(credential)) return assert.fail("The pairing was not saved");
      const heard = yield* Latch.make(false);

      // The tab that signs out hears other tabs late, and is not connected.
      yield* Effect.gen(function* () {
        const leaving = yield* Connection;
        yield* waitFor(leaving.state, isConnected);
        yield* goOffline;
        // Another tab hears the server refuse the pairing, and records it.
        yield* device.credentials().clear(credential.value, "refused").pipe(Effect.orDie);
        assert.strictEqual(leaving.pairing.get(), credential.value.deviceId);

        assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });
      }).pipe(
        Effect.scoped,
        Effect.ensuring(heard.open),
        Effect.provide(
          client(credential, { ...device, credentials: () => device.credentials(heard) }),
        ),
      );
    }),
  );

  it.effect("tells what became of a fresh start the server fails", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const botId = yield* createBot("Not fresh");
      (yield* Taps).failingFreshStarts.count = 1;
      assert.deepStrictEqual(yield* (yield* Details).freshStart(botId), {
        _tag: "failed",
        failure: { _tag: "unexpected" },
      });
    }).pipe(Effect.provide(client())),
  );

  it.effect("shows the drafts already saved when a tab on the pairing screen is paired", () =>
    Effect.gen(function* () {
      const device = TestPlatform.makeDevice();
      const heard = yield* Latch.make(false);
      yield* Effect.gen(function* () {
        const waiting = yield* Connection;
        const waitingDrafts = yield* Drafts;
        yield* waitFor(waiting.state, (state) => state._tag === "unpaired");

        // Another tab pairs and writes a draft before this one hears.
        const target = yield* Effect.gen(function* () {
          yield* pairAndConnect;
          const botId = yield* createBot("Saved first");
          const written: EntryTarget = { _tag: "conversation", botId };
          yield* (yield* Drafts).setText(written, "saved before this tab was paired");
          yield* whenStored(
            device.storage,
            "drafts",
            targetKey(written),
            holds("saved before this tab was paired"),
          );
          return written;
        }).pipe(Effect.scoped, Effect.provide(client(Option.none(), device)));

        // Only now does this tab hear of the pairing.
        yield* heard.open;
        yield* waitFor(
          waitingDrafts.state,
          (state) => state.get(targetKey(target))?.text === "saved before this tab was paired",
        );
      }).pipe(
        Effect.scoped,
        Effect.ensuring(heard.open),
        Effect.provide(
          client(Option.none(), { ...device, credentials: () => device.credentials(heard) }),
        ),
      );
    }),
  );

  it.effect("answers Send again with what became of its own attempt, not of a later one", () =>
    Effect.gen(function* () {
      const { sends, refusing } = yield* Taps;
      const { device, target, credential } = yield* pairedDevice("Superseded");
      refusing.add("refused, then sent again");
      const notSent = (state: ConversationState) =>
        outgoingIn(state).some((message) => message.status._tag === "not-sent");

      yield* Effect.gen(function* () {
        const one = yield* Conversations;
        const conversation = yield* one.open(target);
        yield* one.enqueue({ target, text: "refused, then sent again" });
        const commandId = yield* Queue.take(sends);
        yield* waitFor(conversation.state, notSent);

        // This tab sends it again offline, and hears nothing more for a while.
        yield* goOffline;
        const retrying = yield* one
          .resend(commandId)
          .pipe(Effect.forkChild({ startImmediately: true }));

        // A tab that tells nobody delivers that attempt, which the server refuses,
        // then sends it again, and that attempt goes.
        yield* Effect.gen(function* () {
          const two = yield* Conversations;
          assert.strictEqual(yield* Queue.take(sends), commandId);
          yield* waitFor((yield* two.open(target)).state, notSent);
          refusing.delete("refused, then sent again");
          assert.strictEqual((yield* two.resend(commandId))._tag, "done");
        }).pipe(
          Effect.scoped,
          Effect.provide(client(credential, { ...device, window: device.unannounced })),
        );
        assert.strictEqual(yield* Queue.take(sends), commandId);

        yield* (yield* TestPlatform.TestNetwork).set("online");
        assert.deepStrictEqual(yield* Fiber.join(retrying), {
          _tag: "failed",
          failure: { _tag: "refused", error: new NotFound({ resource: "bot" }) },
        });
      }).pipe(Effect.scoped, Effect.provide(client(credential, device)));
    }),
  );

  it.effect(
    "shows a refusal it could not record as the socket closed, and records it offline",
    () => {
      let full = false;
      return Effect.gen(function* () {
        const { gate, sends, refusing } = yield* Taps;
        const commitGate = yield* Latch.make(true);
        const committing = yield* Queue.unbounded<void>();
        const { device, target, credential } = yield* pairedDevice("Cut off", {
          refuseCommits: () => full,
          commitGate,
          committing,
        });
        refusing.add("refused as the socket closed");
        const statusOf = (state: ConversationState) =>
          outgoingIn(state).map((message) => messageStatus(message));

        yield* Effect.gen(function* () {
          const conversations = yield* Conversations;
          const conversation = yield* conversations.open(target);
          yield* gate.close;
          yield* conversations.enqueue({ target, text: "refused as the socket closed" });
          const commandId = yield* Queue.take(sends);

          // The refusal reaches a full device, and the network goes while it tries to record it.
          yield* commitGate.close;
          yield* Queue.clear(committing);
          full = true;
          yield* gate.open;
          yield* Queue.take(committing);
          yield* goOffline;
          yield* commitGate.open;

          const shown = yield* waitFor(conversation.state, (state) =>
            statusOf(state).some((status) => status._tag === "unrecorded"),
          ).pipe(Effect.timeout("2 seconds"));
          assert.deepStrictEqual(statusOf(shown), [{ _tag: "unrecorded" }]);

          // Still offline, it is recorded once the device has room.
          full = false;
          const recorded = yield* waitFor(conversation.state, (state) =>
            statusOf(state).some((status) => status._tag === "not-sent"),
          ).pipe(Effect.timeout("2 seconds"));
          assert.deepStrictEqual(statusOf(recorded), [
            {
              _tag: "not-sent",
              failure: { _tag: "refused", error: new NotFound({ resource: "bot" }) },
            },
          ]);
          assert.strictEqual((yield* Connection).state.get()._tag, "offline");
          assert.deepStrictEqual(yield* unsent(device.storage), [commandId]);
          assert.strictEqual(yield* Queue.size(sends), 0);
        }).pipe(
          Effect.scoped,
          Effect.ensuring(Effect.andThen(gate.open, commitGate.open)),
          Effect.provide(client(credential, device)),
        );
      });
    },
  );

  it.effect("shows the settings the server holds after a save whose answer was lost", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const settings = yield* Settings;
      const network = yield* TestPlatform.TestNetwork;
      const loaded = yield* waitFor(settings.state, (state) => state._tag === "ready");
      if (loaded._tag !== "ready") return assert.fail("No settings");
      const before = loaded.value.notifications.previews;

      yield* network.loseReplies(true);
      const saving = yield* Effect.forkChild(
        settings.update({ section: "notifications", changes: { previews: !before } }),
        { startImmediately: true },
      );

      // Another device sees the save arrive, then changes it back.
      yield* Effect.gen(function* () {
        yield* pairAndConnect;
        yield* (yield* Connection)
          .call((rpc) => rpc["settings.get"]())
          .pipe(
            Effect.repeat({
              until: (current) => current.notifications.previews !== before,
              schedule: Schedule.spaced("5 millis"),
            }),
          );
        const other = yield* Settings;
        const back = yield* other.update({
          section: "notifications",
          changes: { previews: before },
        });
        assert.strictEqual(back._tag, "done");
      }).pipe(Effect.scoped, Effect.provide(client()));

      // The first save is answered again, on the next socket, from its receipt.
      yield* network.loseReplies(false);
      yield* network.dropSockets;
      assert.strictEqual((yield* Fiber.join(saving))._tag, "done");
      assert.deepStrictEqual(settings.saves.notifications.get(), {
        _tag: "saved",
        changes: { previews: !before },
      });
      yield* waitFor(
        settings.state,
        (state) => state._tag === "ready" && state.value.notifications.previews === before,
      );
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("shows a change another device made once the settings are read again", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const settings = yield* Settings;
      const loaded = yield* waitFor(settings.state, (state) => state._tag === "ready");
      if (loaded._tag !== "ready") return assert.fail("No settings");
      const before = loaded.value.notifications.previews;

      yield* Effect.gen(function* () {
        yield* pairAndConnect;
        const other = yield* Settings;
        const changed = yield* other.update({
          section: "notifications",
          changes: { previews: !before },
        });
        assert.strictEqual(changed._tag, "done");
      }).pipe(Effect.scoped, Effect.provide(client()));

      yield* settings.refresh;
      const shown = settings.state.get();
      assert.strictEqual(shown._tag === "ready" && shown.value.notifications.previews, !before);
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("gives the operator the first device's time zone, which a later device keeps", () =>
    Effect.gen(function* () {
      /** The zone a device in `timeZone` shows once it connected. */
      const shownOn = (timeZone: string) =>
        Effect.gen(function* () {
          yield* pairAndConnect;
          const shown = yield* waitFor((yield* Settings).state, (state) => state._tag === "ready");
          return shown._tag === "ready" ? shown.value.timeZone : null;
        }).pipe(
          Effect.scoped,
          Effect.provide(client(Option.none(), TestPlatform.makeDevice({ timeZone }))),
        );

      assert.strictEqual(yield* shownOn("America/Sao_Paulo"), "America/Sao_Paulo");
      assert.strictEqual(yield* shownOn("Europe/Lisbon"), "America/Sao_Paulo");
    }),
  );

  it.effect(
    "turns a routine off at once, reads its runs again as one starts, and finds it gone once deleted",
    () =>
      Effect.gen(function* () {
        yield* pairAndConnect;
        const botId = yield* createBot("Scout");
        const connection = yield* Connection;
        const actions = yield* Actions;
        const details = yield* Details;
        // Its bot's routines are open beside its runs, as on every client.
        const routines = yield* details.routines(botId);
        const create = yield* actions.commandId;
        const routine = yield* connection.call((rpc) =>
          rpc["routine.create"]({
            commandId: create,
            botId,
            name: "Prices",
            instruction: "Check the prices.",
            trigger: { _tag: "schedule", cron: "47 8 * * *", timeZone: "UTC" },
          }),
        );
        const enabled = () => {
          const list = routines.get();
          return list._tag === "ready" ? list.value.map((each) => each.enabled) : null;
        };
        yield* waitFor(routines, (list) => list._tag === "ready" && list.value.length === 1);
        const off = yield* Effect.forkChild(details.setRoutineEnabled(routine.id, false), {
          startImmediately: true,
        });
        assert.deepStrictEqual(enabled(), [false]);
        assert.strictEqual((yield* Fiber.join(off))._tag, "done");
        assert.deepStrictEqual(enabled(), [false]);

        const runs = yield* details.routineRuns(routine.id);
        yield* waitFor(runs, (state) => state._tag === "ready" && state.value.runs.length === 0);

        // The server records the run as it starts; this server has no runner to carry it on.
        const run = yield* actions.commandId;
        yield* connection.call((rpc) =>
          rpc["routine.run"]({ commandId: run, routineId: routine.id }),
        );
        yield* waitFor(
          runs,
          (state) => state._tag === "ready" && state.value.runs[0]?.status === "running",
        );

        const remove = yield* actions.commandId;
        yield* connection.call((rpc) =>
          rpc["routine.delete"]({ commandId: remove, routineId: routine.id }),
        );
        yield* waitFor(runs, (state) => state._tag === "not-found");
      }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("changes a bot, and keeps the changes of an update the server refused", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const botId = yield* createBot("Scout");
      const details = yield* Details;
      const roster = yield* Roster;

      const saved = yield* details.updateBot(botId, { profile: { title: "Research" } });
      assert.strictEqual(saved._tag, "done");
      assert.isFalse(details.botSaves.get().has(botId));
      yield* waitFor(
        roster.state,
        (state) =>
          state._tag === "ready" &&
          state.value.some((item) => item._tag === "bot" && item.bot.profile.title === "Research"),
      );

      const changes = {
        profile: { name: "Scout 2" },
        model: { providerId: ProviderId.make("nowhere"), modelId: ModelId.make("none") },
      };
      const refused = yield* details.updateBot(botId, changes);
      assert.deepStrictEqual(refused, {
        _tag: "failed",
        failure: { _tag: "refused", error: new Invalid({ reason: "model" }) },
      });
      assert.deepStrictEqual(details.botSaves.get().get(botId), {
        _tag: "failed",
        changes,
        failure: { _tag: "refused", error: new Invalid({ reason: "model" }) },
      });
    }).pipe(Effect.provide(client())),
  );

  it.effect("refuses a memory write over a revision since replaced, and keeps its text", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const botId = yield* createBot("Scout");
      const details = yield* Details;
      const scope = { _tag: "bot", botId } as const;
      const path = MemoryPath.make("notes.md");
      const list = yield* details.memory(scope);
      yield* waitFor(list, (state) => state._tag === "ready");

      const created = yield* details.writeMemory(scope, path, { text: "one", revision: null });
      if (created._tag !== "done") return assert.fail("The file was not created");
      // The list open beside it reads the new file.
      yield* waitFor(
        list,
        (state) => state._tag === "ready" && state.value.some((file) => file.path === path),
      );
      const read = created.value.revision;
      // Another device writes the file after this one read it.
      const replaced = yield* details.writeMemory(scope, path, { text: "two", revision: read });
      assert.strictEqual(replaced._tag, "done");

      const edit = { text: "three", revision: read };
      const stale = yield* details.writeMemory(scope, path, edit);
      const conflict = {
        _tag: "refused",
        error: new Conflict({ reason: "stale-revision" }),
      } as const;
      assert.deepStrictEqual(stale, { _tag: "failed", failure: conflict });
      assert.deepStrictEqual(details.memorySaves.get().get(memorySaveKey(scope, path)), {
        _tag: "failed",
        changes: edit,
        failure: conflict,
      });
      const kept = yield* details.readMemory(scope, path);
      assert.strictEqual(kept._tag === "done" && kept.value.text, "two");
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("shows no save of a pairing that ended, nor how it ended, under the next one", () =>
    Effect.gen(function* () {
      yield* pairAndConnect;
      const botId = yield* createBot("Scout");
      const details = yield* Details;
      const scope = { _tag: "bot", botId } as const;
      const path = MemoryPath.make("notes.md");
      const refused = yield* details.updateBot(botId, {
        model: { providerId: ProviderId.make("nowhere"), modelId: ModelId.make("none") },
      });
      assert.strictEqual(refused._tag, "failed");
      assert.isTrue(details.botSaves.get().has(botId));

      // A write that waits for the network when the pairing ends.
      const network = yield* TestPlatform.TestNetwork;
      yield* goOffline;
      const writing = yield* details
        .writeMemory(scope, path, { text: "never sent", revision: null })
        .pipe(Effect.forkChild({ startImmediately: true }));
      assert.strictEqual(details.memorySaves.get().get(memorySaveKey(scope, path))?._tag, "saving");
      assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "still-listed" });

      assert.deepStrictEqual(yield* Fiber.join(writing), { _tag: "pairing-changed" });
      assert.strictEqual(details.botSaves.get().size, 0);
      assert.strictEqual(details.memorySaves.get().size, 0);
      yield* network.set("online");
      yield* pairAndConnect;
      assert.strictEqual(details.botSaves.get().size, 0);
      assert.strictEqual(details.memorySaves.get().size, 0);
    }).pipe(Effect.scoped, Effect.provide(client())),
  );

  it.effect("reports the view on every socket, and never one set under another pairing", () =>
    Effect.gen(function* () {
      const { views } = yield* Taps;
      const connection = yield* Connection;
      const presence = yield* Presence;
      const network = yield* TestPlatform.TestNetwork;
      /** The next view a socket of `device` reported. */
      const nextView = (device: DeviceId) =>
        Queue.take(views).pipe(
          Effect.repeat({ until: (view) => view.device === device }),
          Effect.map((view) => view.target),
        );

      yield* pairAndConnect;
      const first = yield* connection.deviceId;
      const target: EntryTarget = { _tag: "conversation", botId: yield* createBot("Scout") };
      assert.isNull(yield* nextView(first));
      yield* presence.setView(target);
      assert.deepStrictEqual(yield* nextView(first), target);
      // The server forgets a socket's view with it: the next socket says it again.
      yield* network.dropSockets;
      assert.deepStrictEqual(yield* nextView(first), target);

      // Paired anew, the window shows nothing of the pairing that ended until it says so.
      assert.deepStrictEqual(yield* (yield* SignOut).run, { _tag: "signed-out" });
      yield* pairAndConnect;
      const second = yield* connection.deviceId;
      assert.isNull(yield* nextView(second));
      yield* presence.setView(target);
      assert.deepStrictEqual(yield* nextView(second), target);
    }).pipe(Effect.scoped, Effect.provide(client())),
  );
});
