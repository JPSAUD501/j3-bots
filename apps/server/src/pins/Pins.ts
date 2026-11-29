// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  type CommandId,
  Conflict,
  Invalid,
  type PinKey,
  Pins as PinsSchema,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { BotApps } from "../apps/BotApps.ts";
import { BotStore } from "../bots/BotStore.ts";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { Entries } from "../entries/Entries.ts";
import { Rooms } from "../rooms/Rooms.ts";
import { callTarget } from "../turns/callTarget.ts";
import type { CallPlace } from "../turns/ConnectorSteps.ts";
import { type PinChange, PinStore } from "./PinStore.ts";

/** Who arranges the strip: the operator, or a bot from a call of its turn. */
export type Arranger =
  | { readonly _tag: "operator" }
  | { readonly _tag: "bot"; readonly botId: BotId; readonly place: CallPlace };

const PinChangeResult = Schema.Struct({
  pinned: PinsSchema,
  unpinned: PinsSchema,
  moved: Schema.Boolean,
});

/**
 * The Pinned strip (decision 0130), as the operator and their bots arrange
 * it: whatever is in it exists, and no archived app is. A bot's change is a
 * `pins-changed` notice where its turn speaks, so the operator sees who
 * moved what.
 */
export class Pins extends Context.Service<
  Pins,
  {
    readonly list: Effect.Effect<ReadonlyArray<PinKey>>;
    readonly arrange: (input: {
      readonly commandId: CommandId;
      readonly pins: ReadonlyArray<PinKey>;
      readonly by: Arranger;
    }) => Effect.Effect<PinChange, Invalid | Conflict>;
  }
>()("@j3-bots/server/pins/Pins") {}

export const layer = Layer.effect(
  Pins,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* PinStore;
    const receipts = yield* CommandReceipts;
    const bots = yield* BotStore;
    const rooms = yield* Rooms;
    const apps = yield* BotApps;
    const entries = yield* Entries;
    const targetOfCall = callTarget(sql);

    /** Why `key` cannot be in the strip, or null when it can. */
    const refusal = Effect.fn("Pins.refusal")(function* (key: PinKey) {
      switch (key._tag) {
        case "bot":
          return Option.isSome(yield* bots.find(key.botId))
            ? null
            : new Invalid({ reason: "pins" });
        case "room":
          return Option.isSome(yield* rooms.find(key.roomId))
            ? null
            : new Invalid({ reason: "pins" });
        case "app": {
          const app = yield* apps.find(key.appId);
          if (Option.isNone(app)) return new Invalid({ reason: "pins" });
          return app.value.archived ? new Conflict({ reason: "app-archived" }) : null;
        }
      }
    });

    const arrange = Effect.fn("Pins.arrange")(function* (input: {
      readonly commandId: CommandId;
      readonly pins: ReadonlyArray<PinKey>;
      readonly by: Arranger;
    }) {
      return yield* receipts.once({
        commandId: input.commandId,
        method: "pins.arrange",
        payload: {
          pins: input.pins,
          by: input.by._tag === "bot" ? input.by.botId : "operator",
        },
        result: PinChangeResult,
        apply: Effect.gen(function* () {
          for (const key of input.pins) {
            const refused = yield* refusal(key);
            if (refused !== null) return yield* refused;
          }
          const change = yield* store.replace(input.pins);
          const { by } = input;
          const changed = change.pinned.length > 0 || change.unpinned.length > 0 || change.moved;
          if (by._tag === "bot" && changed) {
            const target = yield* targetOfCall(by.botId, by.place);
            if (target !== null) {
              yield* entries.append({
                target,
                entry: {
                  _tag: "notice",
                  author: { _tag: "system" },
                  notice: { _tag: "pins-changed", botId: by.botId, ...change },
                  retryable: false,
                },
              });
            }
          }
          return change;
        }),
      });
    });

    return Pins.of({ list: store.list, arrange });
  }),
);
