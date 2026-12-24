// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Command, Flag } from "effect/cli";
import * as ServerStop from "../ServerStop.ts";
import { startFailure } from "../startFailure.ts";
import * as Lingering from "../system/Lingering.ts";
import * as Stdin from "../system/Stdin.ts";
import { refuse } from "./errors.ts";
import { hungUp } from "./hangup.ts";

/**
 * How long a stop may take before the server says what keeps it running. A
 * stop takes well under a second, and what it waits on longest, a request in
 * progress, is cut off after 5 s; whoever stops it (the desktop app, the
 * service manager, the release's check, which gives it 30 s) is still waiting.
 */
const LINGERING_AFTER = Duration.seconds(15);

const adminFdFlag = Flag.Int("admin-fd").pipe(
  Flag.withDescription(
    'Also serve the admin channel on this inherited file descriptor: the server\'s end of a pipe from the process that started it, as Node\'s spawn makes one for a stdio entry of "pipe" or "overlapped". Start fails on a descriptor below 3, on a TCP socket, listening or connected, and, on Linux and macOS, on anything but a socket (a FIFO, a one-way pipe, a file or a terminal). For an app that runs its own server; it passes 3.',
  ),
  Flag.optional,
);

const exitWithStdinFlag = Flag.Boolean("exit-with-stdin").pipe(
  Flag.withDefault(false),
  Flag.withDescription(
    "Stop, as on SIGTERM, when stdin reaches its end: when the process that started the server closes it, or exits. For an app that runs its own server, so the server never outlives it.",
  ),
);

export const serveCommand = Command.make("serve", {
  adminFd: adminFdFlag,
  exitWithStdin: exitWithStdinFlag,
}).pipe(
  Command.withDescription(
    "Run the J3 Bots server in this terminal. The service runs this; stop it with Ctrl+C.",
  ),
  Command.withHandler(({ adminFd, exitWithStdin }) =>
    Effect.gen(function* () {
      // 0, 1 and 2 are stdin, stdout and stderr: never the admin channel.
      if (Option.isSome(adminFd) && adminFd.value < 3) {
        return yield* refuse(
          "--admin-fd takes a descriptor of 3 or more, a pipe the server inherited.",
        );
      }
      // Loaded on demand: the other commands start faster without the server.
      const Server = yield* Effect.promise(() => import("../server.ts"));
      const Pipe = yield* Effect.promise(() => import("../admin/pipe.ts"));
      // A stop still running after a while says what keeps it running.
      const stopping = yield* Lingering.watchStop(LINGERING_AFTER, (lingering) =>
        Effect.logWarning(
          `The server is still running ${Duration.format(LINGERING_AFTER)} after its stop began`,
          lingering,
        ).pipe(Effect.provide(Server.logs)),
      );
      yield* Effect.gen(function* () {
        const stop = yield* ServerStop.ServerStop;
        // First of all: a descriptor that cannot carry the admin channel
        // refuses the start before it takes the home or binds a port.
        const adminPipe = yield* Effect.transposeOption(Option.map(adminFd, Pipe.open)).pipe(
          Effect.mapError(startFailure),
        );
        // The terminal it runs in closed: Node's own answer is to exit there, with nothing released.
        yield* Effect.forkScoped(hungUp.pipe(Effect.andThen(stop.request)));
        if (exitWithStdin) {
          yield* Effect.forkScoped(Stdin.ended.pipe(Effect.andThen(stop.request)));
        }
        // Released with the scope, as SIGINT and SIGTERM release it. A stop asked
        // for while it starts ends the start there.
        yield* Effect.raceFirst(
          Layer.build(Server.layer({ adminPipe })).pipe(
            Effect.mapError(startFailure),
            Effect.andThen(Effect.never),
          ),
          stop.requested,
        ).pipe(Effect.ensuring(stopping.begun));
      }).pipe(Effect.scoped, Effect.provide(ServerStop.layer), Effect.ensuring(stopping.released));
    }),
  ),
);
