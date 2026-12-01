// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type DeviceId,
  type Language,
  PHONE_LINK_PROTOCOL_VERSION,
  type PhoneLinkFeature,
  PhoneClientFrame,
  type PhoneServerFrame,
} from "@j3-bots/contracts";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { LinkClosed, type PhoneConnection, PhoneLinks } from "../phone/PhoneLinks.ts";

const encodeClientFrame = Schema.encodeSync(Schema.fromJsonString(PhoneClientFrame));

/** A phone's link, without the socket: what the server sent on it, and what the phone says. */
interface TestLink {
  readonly say: (frame: PhoneClientFrame) => Effect.Effect<void>;
  /** The phone says a frame as it is written, whether or not it decodes. */
  readonly sayText: (text: string) => Effect.Effect<void>;
  /** The next frame the server sent, as it arrives. */
  readonly next: Effect.Effect<PhoneServerFrame>;
  /** The next `notify` the server sent, passing over any other frame. */
  readonly nextNotification: Effect.Effect<Extract<PhoneServerFrame, { readonly type: "notify" }>>;
  /** The next `call` the server sent, passing over any other frame. */
  readonly nextCall: Effect.Effect<Extract<PhoneServerFrame, { readonly type: "call" }>>;
  /** The next frame of `type` the server sent, passing over any other. */
  readonly nextOf: <T extends PhoneServerFrame["type"]>(
    type: T,
  ) => Effect.Effect<Extract<PhoneServerFrame, { readonly type: T }>>;
  /** Every frame sent so far and not taken yet. */
  readonly pending: Effect.Effect<ReadonlyArray<PhoneServerFrame>>;
  /** The phone hangs up. */
  readonly hangUp: Effect.Effect<void>;
  /** The code the server closed the link with, once it does. */
  readonly closed: Effect.Effect<number>;
  /** Waits until the server is done with the link. */
  readonly ended: Effect.Effect<void>;
  /** Waits until the server read everything said so far: a ping, and its pong. */
  readonly settled: Effect.Effect<void>;
}

/** Opens a link for the device, served for as long as the scope lives. Nothing is said yet. */
export const openLink = (deviceId: DeviceId) =>
  Effect.gen(function* () {
    const links = yield* PhoneLinks;
    const sent = yield* Queue.unbounded<PhoneServerFrame>();
    const incoming = yield* Queue.unbounded<string, Cause.Done>();
    const closed = yield* Deferred.make<number>();
    const connection: PhoneConnection = {
      send: (frame) =>
        Deferred.isDone(closed).pipe(
          Effect.flatMap((done) =>
            done ? Effect.fail(new LinkClosed()) : Queue.offer(sent, frame).pipe(Effect.asVoid),
          ),
        ),
      close: (code) => Deferred.succeed(closed, code).pipe(Effect.andThen(Queue.end(incoming))),
      incoming: Stream.fromQueue(incoming),
    };
    const served = yield* links
      .serve(deviceId, connection)
      .pipe(Effect.forkScoped({ startImmediately: true }));
    const sayText = (text: string) => Queue.offer(incoming, text).pipe(Effect.asVoid);
    const say = (frame: PhoneClientFrame) => sayText(encodeClientFrame(frame));
    const pending = Queue.clear(sent);
    const nextOf = <T extends PhoneServerFrame["type"]>(type: T) =>
      Effect.gen(function* () {
        while (true) {
          const frame = yield* Queue.take(sent);
          if (isOf(frame, type)) return frame;
        }
      });
    return {
      say,
      sayText,
      next: Queue.take(sent),
      nextNotification: Effect.gen(function* () {
        while (true) {
          const frame = yield* Queue.take(sent);
          if (frame.type === "notify") return frame;
        }
      }),
      nextCall: Effect.gen(function* () {
        while (true) {
          const frame = yield* Queue.take(sent);
          if (frame.type === "call") return frame;
        }
      }),
      nextOf,
      pending,
      hangUp: Queue.end(incoming).pipe(Effect.asVoid),
      closed: Deferred.await(closed),
      ended: Fiber.join(served),
      // Frames are read in order: the pong comes once all before the ping were.
      settled: Effect.gen(function* () {
        yield* say({ type: "ping" });
        const before: Array<PhoneServerFrame> = [];
        while (true) {
          const frame = yield* Queue.take(sent);
          if (frame.type === "pong") break;
          before.push(frame);
        }
        yield* Queue.offerAll(sent, before);
      }),
    } satisfies TestLink;
  });

const isOf = <T extends PhoneServerFrame["type"]>(
  frame: PhoneServerFrame,
  type: T,
): frame is Extract<PhoneServerFrame, { readonly type: T }> => frame.type === type;

/**
 * Turns the device's link on, as its app does: a link opened, with its
 * `hello` read and the server's `welcome` taken. `features` are what the app
 * says it has; an app before them says none.
 */
export const linkPhone = (
  deviceId: DeviceId,
  language: Language = "en",
  features?: ReadonlyArray<PhoneLinkFeature>,
) =>
  Effect.gen(function* () {
    const link = yield* openLink(deviceId);
    yield* link.say({
      type: "hello",
      protocol: PHONE_LINK_PROTOCOL_VERSION,
      language,
      ...(features === undefined ? {} : { features }),
    });
    yield* link.nextOf("welcome");
    yield* link.settled;
    return link;
  });
