// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TailscaleState, TailscaleStatus } from "@j3-bots/contracts";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { type CliError, Command } from "effect/cli";
import { type AdminChannel, AdminClient } from "../admin/AdminClient.ts";
import * as ServerConfig from "../config.ts";
import { fixOf, REACH_NOTE, summaryOf } from "../tailscale/words.ts";
import { refuse, userFacing } from "./errors.ts";

const NOT_RUNNING =
  "The server is not running, and it is the server that reads and changes Tailscale. Start it with `systemctl --user start j3-bots` (or `j3-bots serve`), then run this again.";

/** How often, and how long, `on` and `off` wait for the command the operator runs. */
const POLL_EVERY = Duration.seconds(2);
const WAIT_AT_MOST = Duration.minutes(10);

/** `Tailscale` and its summary, then the fix under it, as `j3-bots doctor` prints them. */
const describe = ({ state, system }: TailscaleStatus) => {
  const fix = fixOf(state, system);
  return [
    `Tailscale  ${summaryOf(state)}`,
    ...(fix === undefined ? [] : [`           Fix: ${fix}`]),
  ].join("\n");
};

const reached = (origin: string) =>
  [
    `Reachable at ${origin}.`,
    REACH_NOTE,
    "",
    "Next: run `j3-bots pair` and scan the code with your phone. The phone needs Tailscale on, signed in to the same tailnet.",
  ].join("\n");

/** Asks the running server, and refuses as the command does when it is not running. */
const answered = <A>(asked: Effect.Effect<Option.Option<A>, { readonly message: string }>) =>
  Effect.flatMap(userFacing(asked), (answer) =>
    Effect.fromOption(answer).pipe(Effect.mapError(() => refuse(NOT_RUNNING))),
  );

/** Reads Tailscale every few seconds until `done` holds, for at most `WAIT_AT_MOST`. */
const waitFor = Effect.fn("tailscale.waitFor")(function* (
  socket: AdminChannel,
  done: (state: TailscaleState) => boolean,
) {
  const admin = yield* AdminClient;
  const poll: Effect.Effect<TailscaleStatus, CliError.UserError> = Effect.gen(function* () {
    yield* Effect.sleep(POLL_EVERY);
    const status = yield* answered(admin.tailscale(socket));
    return done(status.state) ? status : yield* poll;
  });
  return yield* poll.pipe(Effect.timeoutOption(WAIT_AT_MOST));
});

const statusCommand = Command.make("status").pipe(
  Command.withDescription("Say whether Tailscale serves your bots, and what is missing if not."),
  Command.withHandler(() =>
    Effect.gen(function* () {
      const socket = yield* userFacing(ServerConfig.resolveAdminSocket);
      const status = yield* answered((yield* AdminClient).tailscale(socket));
      yield* Console.log(describe(status));
    }),
  ),
);

const onCommand = Command.make("on").pipe(
  Command.withDescription(
    "Serve your bots on your tailnet through this machine's Tailscale, at https://<machine>.<tailnet>.ts.net. Never on the public internet. Where only an administrator may change Tailscale, it prints the one command to run and waits for it.",
  ),
  Command.withHandler(() =>
    Effect.gen(function* () {
      const socket = yield* userFacing(ServerConfig.resolveAdminSocket);
      const admin = yield* AdminClient;
      const before = yield* answered(admin.tailscale(socket));
      if (before.state._tag === "on" && !before.state.public) {
        return yield* Console.log(reached(before.state.origin));
      }
      if (before.state._tag !== "off" && before.state._tag !== "on") {
        return yield* refuse(describe(before));
      }
      if (before.state._tag === "off") {
        yield* Console.log(
          [
            `The name ${new URL(before.state.origin).hostname} goes into public certificate logs, as every HTTPS name does.`,
            "Rename this machine in Tailscale first if the name says more than you would like.",
            "",
          ].join("\n"),
        );
      }
      const turned = yield* answered(admin.turnTailscale(socket, true));
      switch (turned._tag) {
        case "failed":
          return yield* refuse(`Tailscale did not add the route: ${turned.detail}`);
        case "done":
          return yield* turned.status.state._tag === "on"
            ? Console.log(reached(turned.status.state.origin))
            : Effect.fail(refuse(describe(turned.status)));
        case "run-yourself": {
          yield* Console.log(
            [
              "One step needs an administrator. Run this in another terminal:",
              "",
              `  ${turned.command}`,
              "",
              "Waiting for it… (Ctrl+C stops waiting; run `j3-bots tailscale on` again any time.)",
            ].join("\n"),
          );
          const after = yield* waitFor(socket, (state) => state._tag === "on" && !state.public);
          return yield* Option.match(after, {
            onNone: () =>
              Effect.fail(
                refuse("Stopped waiting. Run `j3-bots tailscale on` again once the command ran."),
              ),
            onSome: ({ state }) =>
              state._tag === "on" ? Console.log(reached(state.origin)) : Effect.void,
          });
        }
      }
    }),
  ),
);

const offCommand = Command.make("off").pipe(
  Command.withDescription(
    "Stop serving your bots through Tailscale. Only the route J3 Bots added is removed; paired devices stay paired.",
  ),
  Command.withHandler(() =>
    Effect.gen(function* () {
      const socket = yield* userFacing(ServerConfig.resolveAdminSocket);
      const admin = yield* AdminClient;
      const turned = yield* answered(admin.turnTailscale(socket, false));
      const off = "Tailscale no longer serves your bots.";
      switch (turned._tag) {
        case "failed":
          return yield* refuse(`Tailscale did not remove the route: ${turned.detail}`);
        case "done":
          return yield* Console.log(
            turned.status.state._tag === "on" ? describe(turned.status) : off,
          );
        case "run-yourself": {
          yield* Console.log(
            [
              "One step needs an administrator. Run this in another terminal:",
              "",
              `  ${turned.command}`,
              "",
              "Waiting for it… (Ctrl+C stops waiting.)",
            ].join("\n"),
          );
          const after = yield* waitFor(socket, (state) => state._tag !== "on");
          return yield* Option.isSome(after)
            ? Console.log(off)
            : Effect.fail(
                refuse("Stopped waiting. Run `j3-bots tailscale status` to see where it stands."),
              );
        }
      }
    }),
  ),
);

export const tailscaleCommand = Command.make("tailscale").pipe(
  Command.withDescription(
    "Reach your bots from anywhere through your own Tailscale: `status`, `on` and `off`.",
  ),
  Command.withSubcommands([statusCommand, onCommand, offCommand]),
);
