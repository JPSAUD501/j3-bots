// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TailscaleState } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AdminClient } from "../admin/AdminClient.ts";
import type { AdminStatus } from "../admin/protocol.ts";
import { fixOf, summaryOf } from "../tailscale/words.ts";
import { type CheckStatus, check } from "./check.ts";

const NAME = "Tailscale";

/**
 * How the doctor weighs where Tailscale stands. Only what puts the machine
 * at risk counts against it: the bots served on the public internet, or a
 * Tailscale too old to be safe. A Tailscale that does not serve the bots is
 * a way of reaching them not taken, not a problem.
 */
const weight = (state: TailscaleState): CheckStatus => {
  switch (state._tag) {
    case "on":
      return state.public ? "problem" : "ok";
    case "outdated":
    case "failed":
      return "warning";
    default:
      return "skipped";
  }
};

/** Whether Tailscale serves the bots, as the server described by `status` reads it on its admin socket. */
export const tailscaleCheck = Effect.fn("doctor.tailscale")(function* (
  socket: string,
  status: Option.Option<AdminStatus>,
) {
  if (Option.isNone(status)) {
    return check(NAME, "skipped", "Start the server to see whether Tailscale serves your bots.");
  }
  const answer = yield* (yield* AdminClient).tailscale(socket).pipe(Effect.option);
  const read = Option.flatten(answer);
  if (Option.isNone(read)) {
    return check(NAME, "skipped", "The server did not say where Tailscale stands.");
  }
  const { state, system } = read.value;
  // A missing Tailscale is a way of reaching the bots, said without a fix.
  if (state._tag === "not-installed") {
    return check(
      NAME,
      "skipped",
      "Not installed. With it, your bots are reachable from your phone anywhere; `j3-bots tailscale status` says how.",
    );
  }
  return check(NAME, weight(state), summaryOf(state), fixOf(state, system));
});
