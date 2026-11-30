// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  COMPUTER_ANSWER_LENGTH,
  COMPUTER_CLOSE_CODES,
  COMPUTER_FRAME_LENGTH,
  COMPUTER_LINK_PROTOCOL_VERSION,
  COMPUTER_SILENCE_SECONDS,
  ComputerCallId,
  ComputerClientFrame,
  ComputerFailure,
  type ComputerOutcome,
  type ComputerRequest,
  type ComputerServerFrame,
  ComputerSetup,
  type DeviceId,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { Ids } from "../Ids.ts";
import { json, timeText } from "../persistence/columns.ts";
import { ComputerAccess } from "./ComputerAccess.ts";

/** How long a link may stay open before its `hello`. */
const HELLO_WAIT = Duration.seconds(30);

/**
 * How long a call waits for the computer's answer past the time it gives a
 * command: the computer stops the command at that time and answers at once,
 * so this covers only the trip and the stopping.
 */
const ANSWER_GRACE = Duration.seconds(15);

/** How long a read, a write or a listing may take. */
const FILE_WAIT = Duration.seconds(30);

/** How often a call that waits checks whether it is still wanted. */
const WANTED_CHECK = Duration.seconds(2);

const decodeClientFrame = Schema.decodeUnknownOption(Schema.fromJsonString(ComputerClientFrame));
const encodeSetup = Schema.encodeEffect(json(ComputerSetup));

/** The link went away while something was being sent on it. */
export class LinkClosed extends Schema.TaggedError<LinkClosed>()("LinkClosed", {}) {}

/**
 * A call the computer did not do: as its answer says why
 * (`ComputerFailure`); `out-of-reach` when no link of the computer is open;
 * `unanswered` when its link dropped or it did not answer in time, so it may
 * or may not have done it; `stopped` when it was no longer wanted, as when
 * its turn ended, and the computer was told to stop it.
 */
export class ComputerCallFailed extends Schema.TaggedError<ComputerCallFailed>()(
  "ComputerCallFailed",
  {
    reason: Schema.Union([
      ComputerFailure,
      Schema.Literals(["out-of-reach", "unanswered", "stopped"]),
    ]),
    detail: Schema.optionalKey(Schema.String),
  },
) {}

/** The computer's end of one open link. */
export interface ComputerConnection {
  readonly send: (frame: ComputerServerFrame) => Effect.Effect<void, LinkClosed>;
  /** Closes the link with one of `COMPUTER_CLOSE_CODES`, or 1000 when the computer said goodbye. */
  readonly close: (code: number) => Effect.Effect<void>;
  /**
   * The text of each frame the computer says, in order, until it hangs up.
   * The socket ends the link past the longest answer
   * (`COMPUTER_ANSWER_LENGTH`); how long each frame may be is checked here.
   */
  readonly incoming: Stream.Stream<string>;
}

/** What a call that waits hears: a piece of a command's output, and how it ends. */
interface WaitingCall {
  readonly answer: Deferred.Deferred<ComputerOutcome, LinkClosed>;
  readonly output: (text: string) => Effect.Effect<void>;
}

interface Held {
  readonly send: (frame: ComputerServerFrame) => Effect.Effect<void, LinkClosed>;
  readonly close: (code: number) => Effect.Effect<void>;
  readonly since: DateTime.Utc;
  readonly calls: Map<ComputerCallId, WaitingCall>;
}

/** Why a link ends from this side, with the code it closes with. */
class Ended extends Schema.TaggedError<Ended>()("Ended", { code: Schema.Int }) {}

const SAID_GOODBYE = 1000;

/** What a call needs besides its request: where a command's output goes, and whether it is still wanted. */
export interface CallOptions {
  /** Each piece of a running command's output, the newest of what it wrote. */
  readonly output: (text: string) => Effect.Effect<void>;
  /** Whether the call is still wanted; once not, the computer is told to stop it. */
  readonly wanted: Effect.Effect<boolean>;
}

/**
 * The computers' links (decision 0143): each desktop app that lets bots use
 * its computer keeps one socket open to the server, which a bot's calls reach
 * it over. One link per device: a newer one that says hello replaces the
 * older. Open links live in memory; that the link is on, what the computer
 * said of itself, and when it was last heard from are kept in
 * `computer_links`, from the first `hello` until a `bye` or the device's
 * revocation (`DeviceAuth.revoke`). A link that only drops keeps them: the
 * computer is out of reach until it dials again.
 */
export class ComputerLinks extends Context.Service<
  ComputerLinks,
  {
    /**
     * Serves one link of the device until it ends: the computer hangs up,
     * says goodbye, is replaced, says nothing for `COMPUTER_SILENCE_SECONDS`,
     * or says no `hello` of this version first.
     */
    readonly serve: (deviceId: DeviceId, connection: ComputerConnection) => Effect.Effect<void>;
    /** Since when the device's link has been open, or null while none is. */
    readonly openSince: (deviceId: DeviceId) => Effect.Effect<DateTime.Utc | null>;
    /**
     * Asks the computer to do `request` on its open link, and answers what
     * it did, its value still to decode as its action's result
     * (`COMPUTER_RESULTS`). It never waits for a link to open. Interrupted,
     * or no longer wanted, it tells the computer to stop.
     */
    readonly call: (
      deviceId: DeviceId,
      request: ComputerRequest,
      options: CallOptions,
    ) => Effect.Effect<Schema.Json, ComputerCallFailed>;
  }
>()("@j3-bots/server/computer/ComputerLinks") {}

export const layer = Layer.effect(
  ComputerLinks,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const ids = yield* Ids;
    const access = yield* ComputerAccess;
    const links = new Map<DeviceId, Held>();
    /** Each device's link that has not said `hello` yet: one at a time, the newest. */
    const greeting = new Map<DeviceId, Held>();

    /**
     * Keeps what the computer said of itself. A computer linked for the first
     * time lets the primary bot use it, as a phone's ability is turned on for
     * it first; the person picks the others.
     */
    const greet = Effect.fn("ComputerLinks.greet")(
      function* (deviceId: DeviceId, setup: ComputerSetup) {
        const at = timeText(yield* DateTime.now);
        const text = yield* encodeSetup(setup);
        const added = yield* sql`
          INSERT INTO computer_links (device_id, setup_json, linked_at, heard_at)
          SELECT ${deviceId}, ${text}, ${at}, ${at}
          WHERE EXISTS (SELECT 1 FROM devices WHERE id = ${deviceId} AND revoked_at IS NULL)
          ON CONFLICT (device_id) DO NOTHING
          RETURNING device_id
        `;
        if (added.length > 0) {
          yield* sql`
            INSERT INTO computer_bots (device_id, bot_id)
            SELECT ${deviceId}, id FROM bots WHERE is_primary = 1
          `;
        } else {
          yield* sql`
            UPDATE computer_links SET setup_json = ${text}, heard_at = ${at}
            WHERE device_id = ${deviceId}
          `;
        }
        return added.length > 0;
      },
      sql.withTransaction,
      Effect.orDie,
    );

    const heard = Effect.fn("ComputerLinks.heard")(function* (deviceId: DeviceId) {
      const at = timeText(yield* DateTime.now);
      yield* sql`UPDATE computer_links SET heard_at = ${at} WHERE device_id = ${deviceId}`;
    }, Effect.orDie);

    const serve = Effect.fn("ComputerLinks.serve")(function* (
      deviceId: DeviceId,
      connection: ComputerConnection,
    ) {
      const link: Held = {
        send: connection.send,
        close: connection.close,
        since: yield* DateTime.now,
        calls: new Map(),
      };
      let greeted = false;
      const waitingBefore = greeting.get(deviceId);
      greeting.set(deviceId, link);
      if (waitingBefore !== undefined) yield* waitingBefore.close(COMPUTER_CLOSE_CODES.replaced);

      // Its bots see the computer's tools come or go with what it says of itself.
      const announceBots = Effect.flatMap(access.botsOn(deviceId), access.announce);

      // The computer and the bots chosen for it are forgotten; an open link of the device goes too.
      const forget = Effect.gen(function* () {
        const bots = yield* access.botsOn(deviceId);
        yield* sql`DELETE FROM computer_links WHERE device_id = ${deviceId}`.pipe(Effect.orDie);
        yield* access.announce(bots);
        const open = links.get(deviceId);
        if (open !== undefined && open !== link) yield* open.close(COMPUTER_CLOSE_CODES.replaced);
        return yield* new Ended({ code: SAID_GOODBYE });
      });

      const handle = Effect.fnUntraced(function* (frame: ComputerClientFrame) {
        if (!greeted) {
          // A computer that only says goodbye says nothing of itself first: a `hello` would let
          // the primary bot use a computer the server had forgotten, only to forget it again.
          if (frame.type === "bye") return yield* forget;
          if (frame.type !== "hello") {
            return yield* new Ended({ code: COMPUTER_CLOSE_CODES.invalid });
          }
          if (frame.protocol !== COMPUTER_LINK_PROTOCOL_VERSION) {
            return yield* new Ended({ code: COMPUTER_CLOSE_CODES.version });
          }
          const added = yield* greet(deviceId, frame.setup);
          greeted = true;
          if (greeting.get(deviceId) === link) greeting.delete(deviceId);
          const older = links.get(deviceId);
          links.set(deviceId, link);
          if (older !== undefined) yield* older.close(COMPUTER_CLOSE_CODES.replaced);
          if (added) yield* announceBots;
          return;
        }
        switch (frame.type) {
          case "hello":
          case "setup":
            yield* greet(deviceId, frame.setup);
            return;
          case "ping":
            yield* heard(deviceId);
            return yield* connection.send({ type: "pong" }).pipe(Effect.ignore);
          case "output": {
            const waiting = link.calls.get(frame.id);
            if (waiting !== undefined) yield* waiting.output(frame.text);
            return;
          }
          case "answer": {
            yield* heard(deviceId);
            const waiting = link.calls.get(frame.id);
            link.calls.delete(frame.id);
            if (waiting !== undefined) yield* Deferred.succeed(waiting.answer, frame.outcome);
            return;
          }
          case "bye":
            return yield* forget;
        }
      });

      // A frame that does not decode is passed over. One longer than
      // `COMPUTER_FRAME_LENGTH` ends the link, but an answer to a call that
      // still waits for it.
      const read = Effect.fnUntraced(function* (text: string) {
        const frame = decodeClientFrame(text);
        if (text.length > COMPUTER_FRAME_LENGTH) {
          const waits =
            Option.isSome(frame) &&
            frame.value.type === "answer" &&
            link.calls.has(frame.value.id) &&
            text.length <= COMPUTER_ANSWER_LENGTH;
          if (!waits) return yield* new Ended({ code: COMPUTER_CLOSE_CODES.invalid });
        }
        if (Option.isSome(frame)) yield* handle(frame.value);
      });

      const frames = connection.incoming.pipe(
        Stream.timeoutOrElse({
          duration: Duration.seconds(COMPUTER_SILENCE_SECONDS),
          orElse: () => Stream.fail(new Ended({ code: COMPUTER_CLOSE_CODES.silent })),
        }),
        Stream.runForEach(read),
      );
      const greetedInTime = Effect.sleep(HELLO_WAIT).pipe(
        Effect.andThen(
          Effect.suspend(() =>
            greeted ? Effect.never : Effect.fail(new Ended({ code: COMPUTER_CLOSE_CODES.invalid })),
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
            for (const waiting of link.calls.values()) {
              yield* Deferred.fail(waiting.answer, new LinkClosed());
            }
            link.calls.clear();
          }),
        ),
      );
    });

    const openSince = (deviceId: DeviceId) => Effect.sync(() => links.get(deviceId)?.since ?? null);

    const call = Effect.fn("ComputerLinks.call")(function* (
      deviceId: DeviceId,
      request: ComputerRequest,
      options: CallOptions,
    ) {
      const link = links.get(deviceId);
      if (link === undefined) return yield* new ComputerCallFailed({ reason: "out-of-reach" });
      const id = ComputerCallId.make(yield* ids.make("call"));
      const answer = yield* Deferred.make<ComputerOutcome, LinkClosed>();
      link.calls.set(id, { answer, output: options.output });
      const cancel = link.send({ type: "cancel", id }).pipe(Effect.ignore);
      const wait =
        request.action === "run"
          ? Duration.sum(Duration.seconds(request.seconds), ANSWER_GRACE)
          : FILE_WAIT;
      // Polled while the call waits: once it is no longer wanted, the call ends.
      const unwanted = options.wanted.pipe(
        Effect.repeat({
          while: (wanted) => wanted,
          schedule: Schedule.spaced(WANTED_CHECK),
        }),
        Effect.as("stopped" as const),
      );
      const outcome = yield* link.send({ type: "call", id, request }).pipe(
        Effect.andThen(Deferred.await(answer)),
        Effect.map((value) => ({ _tag: "answered", value }) as const),
        Effect.timeoutOption(wait),
        Effect.map(Option.getOrElse(() => ({ _tag: "late" }) as const)),
        Effect.catchTag("LinkClosed", () => Effect.succeed({ _tag: "late" } as const)),
        (answered) => Effect.raceFirst(answered, unwanted),
        // Whatever ended the wait but its answer, the computer stops it.
        Effect.tap((ended) =>
          ended === "stopped" || ended._tag === "late" ? cancel : Effect.void,
        ),
        Effect.onInterrupt(() => cancel),
        Effect.ensuring(Effect.sync(() => link.calls.delete(id))),
      );
      if (outcome === "stopped") return yield* new ComputerCallFailed({ reason: "stopped" });
      if (outcome._tag === "late") return yield* new ComputerCallFailed({ reason: "unanswered" });
      if (outcome.value._tag === "done") return outcome.value.value;
      const { reason, detail } = outcome.value;
      return yield* new ComputerCallFailed(detail === undefined ? { reason } : { reason, detail });
    });

    return ComputerLinks.of({ serve, openSince, call });
  }),
);
