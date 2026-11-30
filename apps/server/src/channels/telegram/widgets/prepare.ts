// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  AppCollectionName,
  type BotId,
  BotAppId,
  RoutineId,
  type TelegramWidget,
} from "@j3-bots/contracts";
import { MAX_WIDGET_DATA_BYTES } from "@j3-bots/channel-telegram";
import { createI18n } from "@j3-bots/i18n";
import type { ToolInput } from "@j3-bots/prompts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { BotApps } from "../../../apps/BotApps.ts";
import { BotStore } from "../../../bots/BotStore.ts";
import { Routines } from "../../../routines/Routines.ts";
import { TurnToolRefused } from "../../../tools/TurnTools.ts";
import { makeStore } from "../store.ts";
import { botColors, envelopeOf, staticFields, stateText, utf8Bytes } from "./state.ts";

// A bot's `say` with a widget (decision 0137): what it names is checked when
// the message is written, so a widget never reaches Telegram for what is not
// the bot's own, and one whose data would not fit is refused in words the bot
// can act on. Telegram's taps are checked again as they come (`Widgets`).

export type WidgetInput = NonNullable<ToolInput<"say">["widget"]>;

const refuse = (reason: string) => new TurnToolRefused({ reason: `Nothing was sent: ${reason}` });

const decodeRoutineId = Schema.decodeUnknownOption(RoutineId);
const decodeAppId = Schema.decodeUnknownOption(BotAppId);
const decodeCollection = Schema.decodeUnknownOption(AppCollectionName);

/**
 * Checks a widget a bot gives `say`: a live one names a routine of its own,
 * or a collection of an app it made that the person may write, by a text and
 * a boolean field; one that holds its data fits Telegram's 1,024 bytes with
 * its labels. Answers the widget as its message keeps it.
 */
export const widgetPreparer = Effect.gen(function* () {
  const routines = yield* Routines;
  const botApps = yield* BotApps;
  const bots = yield* BotStore;
  const store = makeStore(yield* SqlClient.SqlClient);

  return Effect.fn("TelegramWidgets.prepare")(function* (
    botId: BotId,
    input: WidgetInput,
  ): Effect.fn.Return<TelegramWidget, TurnToolRefused> {
    switch (input.template) {
      case "routine": {
        const routineId = decodeRoutineId(input.routine);
        const routine = Option.isNone(routineId)
          ? undefined
          : (yield* routines.list(botId)).find((each) => each.id === routineId.value);
        if (routine === undefined) {
          return yield* refuse(
            `you have no routine ${input.routine}. \`list_routines\` lists yours.`,
          );
        }
        return { _tag: "routine", routineId: routine.id, name: routine.name };
      }
      case "app": {
        const appId = decodeAppId(input.app);
        const app = Option.isNone(appId) ? Option.none() : yield* botApps.find(appId.value);
        const state = Option.isNone(appId) ? Option.none() : yield* botApps.state(appId.value);
        if (
          Option.isNone(app) ||
          Option.isNone(state) ||
          app.value.madeBy !== botId ||
          app.value.archived
        ) {
          return yield* refuse(`you made no app ${input.app} that is in use.`);
        }
        const collection = decodeCollection(input.collection);
        const spec = Option.isNone(collection)
          ? undefined
          : state.value.manifest.collections[collection.value];
        if (Option.isNone(collection) || spec === undefined) {
          return yield* refuse(`${app.value.name} has no collection ${input.collection}.`);
        }
        const label = spec.fields[input.label_field];
        if (label?.type !== "text" && label?.type !== "choice") {
          return yield* refuse(
            `${input.collection} has no text field ${input.label_field} to show each record by.`,
          );
        }
        if (spec.fields[input.check_field]?.type !== "boolean") {
          return yield* refuse(`${input.collection} has no boolean field ${input.check_field}.`);
        }
        if (spec.writers === "bots") {
          return yield* refuse(
            `only bots write ${input.collection}, so a tap of your user's could not check a record.`,
          );
        }
        return {
          _tag: "app",
          appId: app.value.id,
          name: app.value.name,
          collection: collection.value,
          label: input.label_field,
          check: input.check_field,
        };
      }
      default: {
        const widget = holding(input);
        // What Telegram is given: the data with the labels, in the person's language.
        const account = yield* store.account;
        const bot = yield* bots.find(botId);
        const i18n = createI18n(
          Option.match(account, { onNone: () => "en", onSome: (a) => a.language }),
        );
        const colors = botColors(
          Option.match(bot, { onNone: () => "", onSome: (b) => b.bot.profile.avatar.color }),
        );
        const bytes = utf8Bytes(
          stateText({ ...envelopeOf(widget, colors, i18n), ...staticFields(widget) }),
        );
        if (bytes > MAX_WIDGET_DATA_BYTES) {
          return yield* refuse(
            `the widget's data is ${bytes} bytes with its labels, and Telegram takes ${MAX_WIDGET_DATA_BYTES}. Shorten its words or give fewer items.`,
          );
        }
        return widget;
      }
    }
  });
});

/** A widget that holds its data, as its message keeps it. */
const holding = (
  input: Exclude<WidgetInput, { readonly template: "routine" | "app" }>,
): Exclude<TelegramWidget, { readonly _tag: "routine" | "app" }> => {
  switch (input.template) {
    case "chart":
      return {
        _tag: "chart",
        title: input.title,
        ...(input.unit === undefined ? {} : { unit: input.unit }),
        bars: input.bars,
      };
    case "scoreboard":
      return { _tag: "scoreboard", title: input.title, rows: input.rows };
    case "search":
      return { _tag: "search", query: input.query, results: input.results };
    case "route":
      return {
        _tag: "route",
        title: input.title,
        points: input.points,
        ...(input.from === undefined ? {} : { from: input.from }),
        ...(input.to === undefined ? {} : { to: input.to }),
        ...(input.note === undefined ? {} : { note: input.note }),
      };
  }
};
