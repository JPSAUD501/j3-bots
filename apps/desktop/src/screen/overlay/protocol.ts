// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  ScreenBar,
  ScreenBarSaid,
  ScreenEarsCue,
  ScreenMarks,
  ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

// What the app asks of the process that shows a run's windows on Wayland
// (`main.ts` here), over the messages Node gives a parent and its child: the
// calls of `ScreenWindows`, and `open`, which lasts as long as the windows.

/**
 * How the app's pages look on this device, as the main window's page keeps it
 * in its own storage, which a process with a profile of its own does not
 * share: what each key holds, null where it holds nothing.
 */
export const PagesLook = Schema.Record(Schema.String, Schema.NullOr(Schema.String));
export type PagesLook = typeof PagesLook.Type;

const Area = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});

export class OverlayRpcs extends RpcGroup.make(
  /** Makes the next run's bar ahead of it, in `look`. */
  Rpc.make("prepare", { payload: { look: PagesLook } }),
  /** Shows the windows until it is interrupted: first `open`, then what comes from them. */
  Rpc.make("open", {
    payload: { look: PagesLook },
    success: Schema.Union([
      Schema.TaggedStruct("open", {}),
      Schema.TaggedStruct("said", { said: ScreenBarSaid }),
      Schema.TaggedStruct("gone", {}),
    ]),
    stream: true,
  }),
  Rpc.make("screen", { success: Area }),
  Rpc.make("standOn", { payload: { share: ScreenSpot } }),
  Rpc.make("bar", {
    payload: { bar: ScreenBar.mapFields(Struct.omit(["source", "beside", "stand"])) },
  }),
  Rpc.make("marks", { payload: { drawn: ScreenMarks.mapFields(Struct.omit(["bar"])) } }),
  Rpc.make("makeRoom", {
    payload: { spots: Schema.Array(ScreenSpot) },
    success: Schema.Boolean,
  }),
  Rpc.make("focus"),
  Rpc.make("cue", { payload: { cue: ScreenEarsCue } }),
  Rpc.make("leave"),
  Rpc.make("giveKeysBack"),
  Rpc.make("barNow", {
    success: Schema.Struct({
      area: Schema.NullOr(Area),
      draws: Schema.NullOr(Area),
      keys: Schema.Boolean,
    }),
  }),
) {}
