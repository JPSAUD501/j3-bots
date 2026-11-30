// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  type CommandId,
  Conflict,
  Invalid,
  type PinKey,
  Pins as PinsSchema,
  type PinsVersion,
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
import { changeTarget } from "../turns/callTarget.ts";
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
 * The Pinned strip (decision 0132), as the operator and their bots arrange
 * it: whatever is in it exists, and nothing hidden or archived is. A bot's change is a
 * `pins-changed` notice where its turn speaks, or in its conversation for a
 * routine's turn, so the operator sees who moved what.
 */
export class Pins extends Context.Service<
  Pins,
  {
    readonly list: Effect.Effect<ReadonlyArray<PinKey>>;
    /** The strip with its version, which an arrangement names. */
    readonly strip: Effect.Effect<{
      readonly pins: ReadonlyArray<PinKey>;
      readonly version: PinsVersion;
    }>;
    /**
     * Makes the strip `pins`, as arranged from its `version`, leaving out
     * what is hidden or archived: `Conflict("pins-stale")` when it changed
     * since, and nothing changes.
     */
    readonly arrange: (input: {
      readonly commandId: CommandId;
      readonly pins: ReadonlyArray<PinKey>;
      readonly version: PinsVersion;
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
    const targetOfChange = changeTarget(sql);

    /**
     * Whether `key` goes in the strip: what is hidden or archived is left out
     * (decision 0132), and what no longer exists refuses the arrangement.
     */
    const placed = Effect.fn("Pins.placed")(function* (key: PinKey) {
      switch (key._tag) {
        case "bot": {
          const bot = yield* bots.find(key.botId);
          if (Option.isNone(bot)) return yield* new Invalid({ reason: "pins" });
          return !bot.value.bot.hidden;
        }
        case "room": {
          const room = yield* rooms.find(key.roomId);
          if (Option.isNone(room)) return yield* new Invalid({ reason: "pins" });
          return !room.value.hidden;
        }
        case "app": {
          const app = yield* apps.find(key.appId);
          if (Option.isNone(app)) return yield* new Invalid({ reason: "pins" });
          return !app.value.archived;
        }
      }
    });

    const arrange = Effect.fn("Pins.arrange")(function* (input: {
      readonly commandId: CommandId;
      readonly pins: ReadonlyArray<PinKey>;
      readonly version: PinsVersion;
      readonly by: Arranger;
    }) {
      return yield* receipts.once({
        commandId: input.commandId,
        method: "pins.arrange",
        payload: {
          pins: input.pins,
          version: input.version,
          by: input.by._tag === "bot" ? input.by.botId : "operator",
        },
        result: PinChangeResult,
        apply: Effect.gen(function* () {
          // Read in the transaction that writes, so no change falls between.
          const { version } = yield* store.strip;
          if (version !== input.version) return yield* new Conflict({ reason: "pins-stale" });
          const strip = yield* Effect.filter(input.pins, placed);
          const change = yield* store.replace(strip);
          const { by } = input;
          const changed = change.pinned.length > 0 || change.unpinned.length > 0 || change.moved;
          if (by._tag === "bot" && changed) {
            const target = yield* targetOfChange(by.botId, by.place);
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

    return Pins.of({ list: store.list, strip: store.strip, arrange });
  }),
);
