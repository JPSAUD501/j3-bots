// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type DeviceId,
  type Language,
  PHONE_ANSWER_LENGTH,
  PHONE_CLOSE_CODES,
  PHONE_FRAME_LENGTH,
  PHONE_LINK_FEATURES,
  PHONE_LINK_PROTOCOL_VERSION,
  PHONE_REPLY_LENGTH,
  PHONE_SILENCE_SECONDS,
  PhoneCallId,
  PhoneClientFrame,
  PhoneFailure,
  type PhoneNotificationId,
  type PhoneOutcome,
  type PhoneRequest,
  type PhoneServerFrame,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { Ids } from "../Ids.ts";
import { timeText } from "../persistence/columns.ts";
import { Signals } from "../turns/Signals.ts";
import { PhoneAccess } from "./PhoneAccess.ts";

/** How long a link may stay open before its `hello`. */
const HELLO_WAIT = Duration.seconds(30);

/**
 * How long a call waits for the phone's answer: within the bridge's own
 * wait for the tool's answer, so the bot always hears how it ended.
 */
const CALL_WAIT = Duration.seconds(20);

/**
 * How many replies and reads from phones wait to be handled at most; a link
 * that says more meanwhile waits to be read.
 */
const INBOUND_WAITING = 64;

/** The longest answer the phone may give to `request`. */
const answerLength = (request: PhoneRequest) =>
  request.action === "photos.get" ? PHONE_ANSWER_LENGTH.image : PHONE_ANSWER_LENGTH.text;

const decodeClientFrame = Schema.decodeUnknownOption(Schema.fromJsonString(PhoneClientFrame));

/** The link went away while something was being sent on it. */
export class LinkClosed extends Schema.TaggedError<LinkClosed>()("LinkClosed", {}) {}

/**
 * A call the phone did not do: as its answer says why (`PhoneFailure`), or
 * `out-of-reach` when no link of the phone is open, or `unanswered` when its
 * link dropped or it did not answer in time, so it may or may not have done it.
 */
export class PhoneCallFailed extends Schema.TaggedError<PhoneCallFailed>()("PhoneCallFailed", {
  reason: Schema.Union([PhoneFailure, Schema.Literals(["out-of-reach", "unanswered"])]),
  detail: Schema.optionalKey(Schema.String),
}) {}

/** The phone's end of one open link. */
export interface PhoneConnection {
  readonly send: (frame: PhoneServerFrame) => Effect.Effect<void, LinkClosed>;
  /** Closes the link with one of `PHONE_CLOSE_CODES`, or 1000 when the phone said goodbye. */
  readonly close: (code: number) => Effect.Effect<void>;
  /**
   * The text of each frame the phone says, in order, until it hangs up. The
   * socket ends the link past the longest answer (`PHONE_ANSWER_LENGTH`);
   * how long each frame may be is checked here, where the calls that wait
   * for an answer are known.
   */
  readonly incoming: Stream.Stream<string>;
}

/** A reply or a read a phone said on its link (decision 0147), for `PhoneMessages` to handle. */
export interface PhoneInbound {
  readonly deviceId: DeviceId;
  readonly frame: Extract<PhoneClientFrame, { readonly type: "reply" | "read" }>;
}

/** A phone's link open now, as the delivery worker sends on it. */
interface OpenLink {
  readonly deviceId: DeviceId;
  /** Whether the phone's app has `messaging` (`PHONE_LINK_FEATURES`), as its last `hello` said. */
  readonly messaging: boolean;
  readonly send: (frame: PhoneServerFrame) => Effect.Effect<void, LinkClosed>;
  /**
   * The deliveries sent on this link, received or not, while they are
   * pending (`PhoneWorker` lets go of the others). A link sends each once;
   * one that opens after it sends what is still pending again.
   */
  readonly sent: Set<PhoneNotificationId>;
}

interface Held extends OpenLink {
  messaging: boolean;
  readonly close: (code: number) => Effect.Effect<void>;
  readonly since: DateTime.Utc;
  /** The calls sent on this link that wait for the phone's answer, by id. */
  readonly calls: Map<PhoneCallId, WaitingCall>;
}

interface WaitingCall {
  readonly answer: Deferred.Deferred<PhoneOutcome, LinkClosed>;
  /** The longest its answer may be (`answerLength`). */
  readonly length: number;
}

/** Why a link ends from this side, with the code it closes with. */
class Ended extends Schema.TaggedError<Ended>()("Ended", { code: Schema.Int }) {}

const SAID_GOODBYE = 1000;

/**
 * The Android phones' links (decision 0128): each phone whose link is on
 * keeps one socket open to the server, which notifications reach it over
 * while its app is closed. One link per device: a newer one that says hello
 * replaces the older, which is closed. Open links live in memory; that the
 * link is on, the language its app shows and when it was last heard from are
 * kept in `phone_links`, from the first `hello` until a `bye` or the device's
 * revocation (`DeviceAuth.revoke`). A call asks the phone to do one thing
 * a bot asked for, and waits for its answer on the same link.
 */
export class PhoneLinks extends Context.Service<
  PhoneLinks,
  {
    /**
     * Serves one link of the device until it ends: the phone hangs up, says
     * goodbye, is replaced, says nothing for `PHONE_SILENCE_SECONDS`, or
     * says no `hello` of this version first.
     */
    readonly serve: (deviceId: DeviceId, connection: PhoneConnection) => Effect.Effect<void>;
    /** The links open now, each once its `hello` came. */
    readonly open: Effect.Effect<ReadonlyArray<OpenLink>>;
    /** Since when the device's link has been open, or null while none is. */
    readonly openSince: (deviceId: DeviceId) => Effect.Effect<DateTime.Utc | null>;
    /**
     * Asks the phone to do `request` on its open link, and answers what the
     * phone did, its value still to decode as its action's result
     * (`PHONE_RESULTS`). It never waits for a link to open.
     */
    readonly call: (
      deviceId: DeviceId,
      request: PhoneRequest,
    ) => Effect.Effect<Schema.Json, PhoneCallFailed>;
    /**
     * The replies and reads the phones say, in the order they come, each
     * once: whoever takes one handles it. A phone that hears no answer to a
     * reply says it again on its next link.
     */
    readonly inbound: Effect.Effect<PhoneInbound>;
    /** Says `frame` on the device's open link, if one is open; nothing otherwise. */
    readonly tell: (deviceId: DeviceId, frame: PhoneServerFrame) => Effect.Effect<void>;
  }
>()("@j3-bots/server/phone/PhoneLinks") {}

export const layer = Layer.effect(
  PhoneLinks,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const signals = yield* Signals;
    const ids = yield* Ids;
    const access = yield* PhoneAccess;
    const links = new Map<DeviceId, Held>();
    const inbound = yield* Queue.bounded<PhoneInbound>(INBOUND_WAITING);
    /** Each device's link that has not said `hello` yet: one at a time, the newest. */
    const greeting = new Map<DeviceId, Held>();

    /** Keeps the phone's link, and says when it is new: every bot may use the phone from then on. */
    const greet = Effect.fn("PhoneLinks.greet")(function* (deviceId: DeviceId, language: Language) {
      const at = timeText(yield* DateTime.now);
      const added = yield* sql.withTransaction(
        Effect.gen(function* () {
          const kept = yield* sql`SELECT 1 FROM phone_links WHERE device_id = ${deviceId}`;
          const written = yield* sql`
            INSERT INTO phone_links (device_id, language, linked_at, heard_at)
            SELECT ${deviceId}, ${language}, ${at}, ${at}
            WHERE EXISTS (SELECT 1 FROM devices WHERE id = ${deviceId} AND revoked_at IS NULL)
            ON CONFLICT (device_id) DO UPDATE SET
              language = excluded.language, heard_at = excluded.heard_at
            RETURNING device_id
          `;
          return kept.length === 0 && written.length > 0;
        }),
      );
      if (added) yield* access.announce;
    }, Effect.orDie);

    const heard = Effect.fn("PhoneLinks.heard")(function* (deviceId: DeviceId) {
      const at = timeText(yield* DateTime.now);
      yield* sql`UPDATE phone_links SET heard_at = ${at} WHERE device_id = ${deviceId}`;
    }, Effect.orDie);

    const serve = Effect.fn("PhoneLinks.serve")(function* (
      deviceId: DeviceId,
      connection: PhoneConnection,
    ) {
      const link: Held = {
        deviceId,
        messaging: false,
        send: connection.send,
        close: connection.close,
        sent: new Set(),
        since: yield* DateTime.now,
        calls: new Map(),
      };
      let greeted = false;
      // A device cannot hold links open without a `hello`, one after another, for `HELLO_WAIT` each.
      const waitingBefore = greeting.get(deviceId);
      greeting.set(deviceId, link);
      if (waitingBefore !== undefined) yield* waitingBefore.close(PHONE_CLOSE_CODES.replaced);

      const handle = Effect.fnUntraced(function* (frame: PhoneClientFrame) {
        if (!greeted) {
          if (frame.type !== "hello") return yield* new Ended({ code: PHONE_CLOSE_CODES.invalid });
          if (frame.protocol !== PHONE_LINK_PROTOCOL_VERSION) {
            return yield* new Ended({ code: PHONE_CLOSE_CODES.version });
          }
          yield* greet(deviceId, frame.language);
          link.messaging = frame.features?.includes("messaging") ?? false;
          greeted = true;
          yield* connection
            .send({ type: "welcome", features: [...PHONE_LINK_FEATURES] })
            .pipe(Effect.ignore);
          if (greeting.get(deviceId) === link) greeting.delete(deviceId);
          const older = links.get(deviceId);
          links.set(deviceId, link);
          if (older !== undefined) yield* older.close(PHONE_CLOSE_CODES.replaced);
          // Whatever waits for this phone goes out now.
          yield* signals.phone.fire;
          return;
        }
        switch (frame.type) {
          case "hello":
            // Said again in the language the person chose since, by an app that may have updated.
            link.messaging = frame.features?.includes("messaging") ?? false;
            return yield* greet(deviceId, frame.language);
          case "ping":
            yield* heard(deviceId);
            return yield* connection.send({ type: "pong" }).pipe(Effect.ignore);
          case "received":
            // It stays marked as sent: a pass that read it before this does not send it again.
            yield* heard(deviceId);
            yield* sql`
              DELETE FROM phone_deliveries WHERE id = ${frame.id} AND device_id = ${deviceId}
            `.pipe(Effect.orDie);
            return yield* sql`
              DELETE FROM phone_dismissals WHERE id = ${frame.id} AND device_id = ${deviceId}
            `.pipe(Effect.asVoid, Effect.orDie);
          case "answer": {
            yield* heard(deviceId);
            const waiting = link.calls.get(frame.id);
            link.calls.delete(frame.id);
            if (waiting !== undefined) yield* Deferred.succeed(waiting.answer, frame.outcome);
            return;
          }
          case "reply":
          case "read":
            yield* heard(deviceId);
            return yield* Queue.offer(inbound, { deviceId, frame });
          case "bye": {
            // Its deliveries go with it, and no bot uses it any longer.
            yield* sql`DELETE FROM phone_links WHERE device_id = ${deviceId}`.pipe(Effect.orDie);
            yield* access.announce;
            return yield* new Ended({ code: SAID_GOODBYE });
          }
        }
      });

      // A frame that does not decode is passed over. One longer than
      // `PHONE_FRAME_LENGTH` ends the link, but a reply, within
      // `PHONE_REPLY_LENGTH`, and the answer to a call that still waits for
      // it, within what that call's answer may be.
      const longest = (frame: Option.Option<PhoneClientFrame>): number => {
        if (Option.isNone(frame)) return PHONE_FRAME_LENGTH;
        switch (frame.value.type) {
          case "reply":
            return PHONE_REPLY_LENGTH;
          case "answer":
            return link.calls.get(frame.value.id)?.length ?? PHONE_FRAME_LENGTH;
          default:
            return PHONE_FRAME_LENGTH;
        }
      };
      const read = Effect.fnUntraced(function* (text: string) {
        const frame = decodeClientFrame(text);
        if (text.length > longest(frame)) {
          return yield* new Ended({ code: PHONE_CLOSE_CODES.invalid });
        }
        if (Option.isSome(frame)) yield* handle(frame.value);
      });

      const frames = connection.incoming.pipe(
        Stream.timeoutOrElse({
          duration: Duration.seconds(PHONE_SILENCE_SECONDS),
          orElse: () => Stream.fail(new Ended({ code: PHONE_CLOSE_CODES.silent })),
        }),
        Stream.runForEach(read),
      );
      const greetedInTime = Effect.sleep(HELLO_WAIT).pipe(
        Effect.andThen(
          Effect.suspend(() =>
            greeted ? Effect.never : Effect.fail(new Ended({ code: PHONE_CLOSE_CODES.invalid })),
          ),
        ),
      );
      yield* Effect.raceFirst(frames, greetedInTime).pipe(
        Effect.catchTag("Ended", ({ code }) => connection.close(code)),
        Effect.ensuring(
          Effect.gen(function* () {
            if (links.get(deviceId) === link) links.delete(deviceId);
            if (greeting.get(deviceId) === link) greeting.delete(deviceId);
            // No answer comes now: each call still waiting hears so at once.
            for (const waiting of link.calls.values())
              yield* Deferred.fail(waiting.answer, new LinkClosed());
            link.calls.clear();
          }),
        ),
      );
    });

    const open = Effect.sync((): ReadonlyArray<OpenLink> => [...links.values()]);

    const openSince = (deviceId: DeviceId) => Effect.sync(() => links.get(deviceId)?.since ?? null);

    const call = Effect.fn("PhoneLinks.call")(function* (
      deviceId: DeviceId,
      request: PhoneRequest,
    ) {
      const link = links.get(deviceId);
      if (link === undefined) return yield* new PhoneCallFailed({ reason: "out-of-reach" });
      const id = PhoneCallId.make(yield* ids.make("call"));
      const answer = yield* Deferred.make<PhoneOutcome, LinkClosed>();
      link.calls.set(id, { answer, length: answerLength(request) });
      const outcome = yield* link.send({ type: "call", id, request }).pipe(
        Effect.andThen(Deferred.await(answer)),
        Effect.timeoutOption(CALL_WAIT),
        Effect.ensuring(Effect.sync(() => link.calls.delete(id))),
        Effect.catchTag("LinkClosed", () => Effect.succeedNone),
      );
      if (Option.isNone(outcome)) return yield* new PhoneCallFailed({ reason: "unanswered" });
      if (outcome.value._tag === "done") return outcome.value.value;
      const { reason, detail } = outcome.value;
      return yield* new PhoneCallFailed(detail === undefined ? { reason } : { reason, detail });
    });

    const tell = (deviceId: DeviceId, frame: PhoneServerFrame) =>
      Effect.suspend(() => links.get(deviceId)?.send(frame) ?? Effect.void).pipe(Effect.ignore);

    return PhoneLinks.of({ serve, open, openSince, call, inbound: Queue.take(inbound), tell });
  }),
);
