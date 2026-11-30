// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  COMPUTER_LINK_PROTOCOL_VERSION,
  ComputerClientFrame,
  type ComputerServerFrame,
  type ComputerSetup,
  type DeviceId,
} from "@j3-bots/contracts";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { type ComputerConnection, ComputerLinks, LinkClosed } from "../computer/ComputerLinks.ts";

const encodeClientFrame = Schema.encodeSync(Schema.fromJsonString(ComputerClientFrame));

/** A computer as a desktop app on Linux says it is, with one folder for the file tools. */
const LINUX_SETUP: ComputerSetup = {
  system: "linux",
  shell: "/bin/bash",
  home: "/home/ana",
  folders: ["/home/ana/projects"],
};

/** A computer's link, without the socket: what the server sent on it, and what the computer says. */
interface TestComputerLink {
  readonly say: (frame: ComputerClientFrame) => Effect.Effect<void>;
  /** The next `call` the server sent, passing over any other frame. */
  readonly nextCall: Effect.Effect<Extract<ComputerServerFrame, { readonly type: "call" }>>;
  /** The next frame the server sent that is not a `pong`. */
  readonly next: Effect.Effect<ComputerServerFrame>;
  /** The computer hangs up, as when it sleeps or the app quits. */
  readonly hangUp: Effect.Effect<void>;
  /** Waits until the server is done with the link. */
  readonly ended: Effect.Effect<void>;
  /** Waits until the server read everything said so far: a ping, and its pong. */
  readonly settled: Effect.Effect<void>;
  /** Waits until the server closed the link, and answers the code it closed it with. */
  readonly closedWith: Effect.Effect<number>;
}

/** Opens a link for the device, as its desktop app does, before it says anything. */
export const openComputerLink = (deviceId: DeviceId) =>
  Effect.gen(function* () {
    const links = yield* ComputerLinks;
    const sent = yield* Queue.unbounded<ComputerServerFrame>();
    const incoming = yield* Queue.unbounded<string, Cause.Done>();
    const closed = yield* Deferred.make<number>();
    const connection: ComputerConnection = {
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
    const say = (frame: ComputerClientFrame) =>
      Queue.offer(incoming, encodeClientFrame(frame)).pipe(Effect.asVoid);
    const next = Effect.gen(function* () {
      while (true) {
        const frame = yield* Queue.take(sent);
        if (frame.type !== "pong") return frame;
      }
    });
    const link = {
      say,
      nextCall: Effect.gen(function* () {
        while (true) {
          const frame = yield* next;
          if (frame.type === "call") return frame;
        }
      }),
      next,
      closedWith: Deferred.await(closed),
      hangUp: Queue.end(incoming).pipe(Effect.asVoid),
      ended: Fiber.join(served),
      // Frames are read in order: the pong comes once all before the ping were.
      settled: Effect.gen(function* () {
        yield* say({ type: "ping" });
        const before: Array<ComputerServerFrame> = [];
        while (true) {
          const frame = yield* Queue.take(sent);
          if (frame.type === "pong") break;
          before.push(frame);
        }
        yield* Queue.offerAll(sent, before);
      }),
    } satisfies TestComputerLink;
    return link;
  });

/** Turns the device's computer link on, as its desktop app does: a link opened, with its `hello` read. */
export const linkComputer = (deviceId: DeviceId, setup: ComputerSetup = LINUX_SETUP) =>
  Effect.gen(function* () {
    const link = yield* openComputerLink(deviceId);
    yield* link.say({ type: "hello", protocol: COMPUTER_LINK_PROTOCOL_VERSION, setup });
    yield* link.settled;
    return link;
  });
