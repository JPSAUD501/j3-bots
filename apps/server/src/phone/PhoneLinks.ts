// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type DeviceId,
  type Language,
  PHONE_CLOSE_CODES,
  PHONE_LINK_PROTOCOL_VERSION,
  PHONE_SILENCE_SECONDS,
  type PhoneClientFrame,
  type PhoneNotificationId,
  type PhoneServerFrame,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { timeText } from "../persistence/columns.ts";
import { Signals } from "../turns/Signals.ts";

/** How long a link may stay open before its `hello`. */
const HELLO_WAIT = Duration.seconds(30);

/** The link went away while something was being sent on it. */
export class LinkClosed extends Schema.TaggedError<LinkClosed>()("LinkClosed", {}) {}

/** The phone's end of one open link. */
export interface PhoneConnection {
  readonly send: (frame: PhoneServerFrame) => Effect.Effect<void, LinkClosed>;
  /** Closes the link with one of `PHONE_CLOSE_CODES`, or 1000 when the phone said goodbye. */
  readonly close: (code: number) => Effect.Effect<void>;
  /** What the phone says, in order, until it hangs up. */
  readonly incoming: Stream.Stream<PhoneClientFrame>;
}

/** A phone's link open now, as the delivery worker sends on it. */
interface OpenLink {
  readonly deviceId: DeviceId;
  readonly send: (frame: PhoneServerFrame) => Effect.Effect<void, LinkClosed>;
  /**
   * The deliveries sent on this link, received or not, while they are
   * pending (`PhoneWorker` lets go of the others). A link sends each once;
   * one that opens after it sends what is still pending again.
   */
  readonly sent: Set<PhoneNotificationId>;
}

interface Held extends OpenLink {
  readonly close: (code: number) => Effect.Effect<void>;
  readonly since: DateTime.Utc;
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
 * revocation (`DeviceAuth.revoke`).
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
  }
>()("@j3-bots/server/phone/PhoneLinks") {}

export const layer = Layer.effect(
  PhoneLinks,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const signals = yield* Signals;
    const links = new Map<DeviceId, Held>();
    /** Each device's link that has not said `hello` yet: one at a time, the newest. */
    const greeting = new Map<DeviceId, Held>();

    const greet = Effect.fn("PhoneLinks.greet")(function* (deviceId: DeviceId, language: Language) {
      const at = timeText(yield* DateTime.now);
      yield* sql`
        INSERT INTO phone_links (device_id, language, linked_at, heard_at)
        SELECT ${deviceId}, ${language}, ${at}, ${at}
        WHERE EXISTS (SELECT 1 FROM devices WHERE id = ${deviceId} AND revoked_at IS NULL)
        ON CONFLICT (device_id) DO UPDATE SET
          language = excluded.language, heard_at = excluded.heard_at
      `;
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
        send: connection.send,
        close: connection.close,
        sent: new Set(),
        since: yield* DateTime.now,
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
          greeted = true;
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
            // Said again in the language the person chose since.
            return yield* greet(deviceId, frame.language);
          case "ping":
            yield* heard(deviceId);
            return yield* connection.send({ type: "pong" }).pipe(Effect.ignore);
          case "received":
            // It stays marked as sent: a pass that read it before this does not send it again.
            yield* heard(deviceId);
            return yield* sql`
                DELETE FROM phone_deliveries WHERE id = ${frame.id} AND device_id = ${deviceId}
              `.pipe(Effect.asVoid, Effect.orDie);
          case "bye":
            // Its deliveries go with it.
            yield* sql`DELETE FROM phone_links WHERE device_id = ${deviceId}`.pipe(Effect.orDie);
            return yield* new Ended({ code: SAID_GOODBYE });
        }
      });

      const frames = connection.incoming.pipe(
        Stream.timeoutOrElse({
          duration: Duration.seconds(PHONE_SILENCE_SECONDS),
          orElse: () => Stream.fail(new Ended({ code: PHONE_CLOSE_CODES.silent })),
        }),
        Stream.runForEach(handle),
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
          Effect.sync(() => {
            if (links.get(deviceId) === link) links.delete(deviceId);
            if (greeting.get(deviceId) === link) greeting.delete(deviceId);
          }),
        ),
      );
    });

    const open = Effect.sync((): ReadonlyArray<OpenLink> => [...links.values()]);

    const openSince = (deviceId: DeviceId) => Effect.sync(() => links.get(deviceId)?.since ?? null);

    return PhoneLinks.of({ serve, open, openSince });
  }),
);
