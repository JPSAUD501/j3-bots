// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import {
  COMPUTER_CLOSE_CODES,
  COMPUTER_LINK_PROTOCOL_VERSION,
  COMPUTER_PING_SECONDS,
  type ComputerCallId,
  ComputerClientFrame,
  type ComputerOutcome,
  type ComputerRequest,
  ComputerServerFrame,
  type ComputerSetup,
  HTTP_PATHS,
} from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { failureOf, type FileRefused, listFolder, readFile, writeFile } from "./files.ts";
import { makePieces } from "./output.ts";
import { runCommand, type Shell } from "./run.ts";

// This computer's link to the person's server (decision 0143): the app dials
// it with the device's token while bots may use the computer, says what the
// computer is, and does what the server's calls ask. A link that drops is
// dialed again, waiting longer each time it fails at once. Only turning bots
// off here says `bye`, so the server forgets the computer and its bots;
// anything else that ends a link leaves them for the next one.

const FIRST_WAIT = Duration.seconds(1);
const LONGEST_WAIT = Duration.seconds(30);
/** A link that lasted this long was a good one: the next failure waits the first wait again. */
const GOOD_LINK = Duration.seconds(30);
const OPEN_TIMEOUT = Duration.seconds(10);
/** How often a running command's newest output goes to the server, for the person to see. */
const OUTPUT_EVERY = Duration.seconds(1);
/** How long a `bye` waits for the server to close the link it said it on. */
const BYE_WAIT = Duration.seconds(10);

const encodeFrame = Schema.encodeSync(Schema.fromJsonString(ComputerClientFrame));
const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(ComputerServerFrame));

/** The computer link socket of the server at `origin`. */
const linkUrl = (origin: string): string => {
  const url = new URL(HTTP_PATHS.computerLink, origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
};

const nextWait = (lasted: Duration.Duration, previous: Duration.Duration | null) =>
  previous === null || Duration.isGreaterThanOrEqualTo(lasted, GOOD_LINK)
    ? FIRST_WAIT
    : Duration.min(Duration.times(previous, 2), LONGEST_WAIT);

/** How a link ended: the server no longer takes this device, speaks another version, or it dropped. */
type LinkEnd = "revoked" | "version" | "dropped";

const endOf = (error: Socket.SocketError): LinkEnd => {
  const reason = error.reason;
  if (reason._tag !== "SocketCloseError") return "dropped";
  if (reason.code === COMPUTER_CLOSE_CODES.revoked) return "revoked";
  if (reason.code === COMPUTER_CLOSE_CODES.version) return "version";
  return "dropped";
};

/** What the link needs of the app: the server, the device's token, the computer and its shell. */
export interface LinkOptions {
  readonly origin: string;
  readonly token: Redacted.Redacted<string>;
  /** The computer as it is now, and each time the person changes its folders. */
  readonly setups: Stream.Stream<ComputerSetup>;
  readonly setup: Effect.Effect<ComputerSetup>;
  readonly shell: Shell;
  /** Told when a link is up, once its `hello` is said, and when it is down again. */
  readonly connected?: ((up: boolean) => Effect.Effect<void>) | undefined;
}

const dial = (options: LinkOptions) =>
  Socket.makeWebSocket(linkUrl(options.origin), {
    headers: { authorization: `Bearer ${Redacted.value(options.token)}` },
    openTimeout: OPEN_TIMEOUT,
  });

/** What a call asked, done here, as the computer answers it. */
const doRequest = (
  request: ComputerRequest,
  setup: ComputerSetup,
  shell: Shell,
  output: (text: string) => void,
): Effect.Effect<ComputerOutcome> => {
  const done = (value: Schema.Json) => ({ _tag: "done" as const, value });
  const refused = (refusal: FileRefused) => ({ _tag: "failed" as const, ...failureOf(refusal) });
  switch (request.action) {
    case "run":
      return runCommand({
        shell,
        command: request.command,
        cwd: request.cwd ?? setup.home,
        seconds: request.seconds,
        output,
      }).pipe(
        Effect.map(done),
        Effect.catch((failed) =>
          Effect.succeed({
            _tag: "failed" as const,
            reason: "failed" as const,
            detail: failed.detail.slice(0, 500),
          }),
        ),
      );
    case "read":
      return readFile(setup.folders, request.path).pipe(
        Effect.map(done),
        Effect.catch((refusal) => Effect.succeed(refused(refusal))),
      );
    case "write":
      return writeFile(setup.folders, request.path, request.content).pipe(
        Effect.map(done),
        Effect.catch((refusal) => Effect.succeed(refused(refusal))),
      );
    case "list":
      return listFolder(setup.folders, request.path).pipe(
        Effect.map(done),
        Effect.catch((refusal) => Effect.succeed(refused(refusal))),
      );
  }
};

/**
 * One link, from its dial to its end: `hello` first, then `setup` as the
 * folders change, `ping` every `COMPUTER_PING_SECONDS`, and each `call` done
 * as it comes, in a fiber of its own that a `cancel`, or the link's end,
 * interrupts, which ends every process a command started.
 */
const oneLink = (
  options: LinkOptions,
): Effect.Effect<LinkEnd, never, Socket.WebSocketConstructor> =>
  Effect.gen(function* () {
    const socket = yield* dial(options);
    const writer = yield* socket.writer;
    const say = (frame: ComputerClientFrame) =>
      writer.write(encodeFrame(frame)).pipe(Effect.ignore);
    const reader = yield* socket.reader;
    yield* say({
      type: "hello",
      protocol: COMPUTER_LINK_PROTOCOL_VERSION,
      setup: yield* options.setup,
    });
    const connected = options.connected;
    if (connected !== undefined) {
      yield* Effect.acquireRelease(connected(true), () => connected(false));
    }
    yield* options.setups.pipe(
      Stream.drop(1),
      Stream.runForEach((setup) => say({ type: "setup", setup })),
      Effect.forkScoped,
    );
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.andThen(
          Effect.sleep(Duration.seconds(COMPUTER_PING_SECONDS)),
          say({ type: "ping" }),
        ),
      ),
    );
    const calls = yield* FiberMap.make<ComputerCallId, void>();
    const answer = Effect.fnUntraced(function* (id: ComputerCallId, request: ComputerRequest) {
      const pieces = makePieces();
      const sendPieces = Effect.suspend(() => {
        const text = pieces.take();
        return text === null ? Effect.void : say({ type: "output", id, text });
      });
      const pump = yield* Effect.forkScoped(
        Effect.forever(Effect.andThen(Effect.sleep(OUTPUT_EVERY), sendPieces)),
      );
      const outcome = yield* doRequest(request, yield* options.setup, options.shell, pieces.add);
      yield* Fiber.interrupt(pump);
      yield* sendPieces;
      yield* say({ type: "answer", id, outcome });
    }, Effect.scoped);
    const read = Effect.gen(function* () {
      while (true) {
        const chunks = yield* reader.pull;
        for (const chunk of chunks) {
          if (typeof chunk !== "string") continue;
          const frame = decodeFrame(chunk);
          if (Option.isNone(frame)) continue;
          const said = frame.value;
          switch (said.type) {
            case "pong":
              break;
            case "call":
              yield* FiberMap.run(calls, said.id, answer(said.id, said.request), {
                onlyIfMissing: true,
              });
              break;
            case "cancel":
              yield* FiberMap.remove(calls, said.id);
              break;
          }
        }
      }
    });
    return yield* read.pipe(Effect.catch((error) => Effect.succeed(endOf(error))));
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed((): LinkEnd => "dropped"),
  );

/**
 * Keeps this computer linked to the server at `options.origin` until
 * interrupted, dialing again after a link drops, waiting longer each time
 * one fails at once. Once the server no longer takes the device's token,
 * `onRefused` runs and the link stops: dialing again would be refused too.
 */
export const linkComputer = (
  options: LinkOptions & {
    readonly refused: Effect.Effect<boolean>;
    readonly onRefused: Effect.Effect<void>;
  },
): Effect.Effect<void> =>
  Effect.gen(function* () {
    let wait: Duration.Duration | null = null;
    while (true) {
      const began = yield* Clock.currentTimeMillis;
      const end = yield* oneLink(options);
      if (end === "revoked" || (yield* options.refused)) return yield* options.onRefused;
      if (end === "version") {
        yield* Effect.logWarning("The server speaks another version of the computer link");
      }
      const lasted = Duration.millis((yield* Clock.currentTimeMillis) - began);
      wait = end === "version" ? LONGEST_WAIT : nextWait(lasted, wait);
      yield* Effect.sleep(wait);
    }
  }).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor));

/**
 * Says `bye` to the server at `options.origin`, as the person turns bots off
 * on this computer or the app leaves that server: on a link of its own, as
 * its first frame, so the server forgets this computer and the bots chosen
 * for it. Whether the server heard it: it closes the link once it has.
 */
export const sayBye = (options: LinkOptions): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const socket = yield* dial(options);
    const writer = yield* socket.writer;
    const reader = yield* socket.reader;
    // Said in place of a `hello`: a server that had forgotten the computer does not let its
    // primary bot use it first.
    yield* writer.write(encodeFrame({ type: "bye" }));
    // The server closes the link once it has forgotten the computer.
    return yield* Effect.forever(reader.pull).pipe(
      Effect.as(false),
      Effect.catch((error) =>
        Effect.succeed(error.reason._tag === "SocketCloseError" && error.reason.code === 1000),
      ),
      Effect.timeoutOrElse({ duration: BYE_WAIT, orElse: () => Effect.succeed(false) }),
    );
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => false),
    Effect.provide(NodeSocket.layerWebSocketConstructor),
  );
