// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { BotId, CommandId, EntryId, PositiveInt, RoutineId, Sequence } from "./base.ts";
import { Bot, BotState, Profile } from "./bot.ts";
import {
  AppDataFrame,
  AppWriteOps,
  AppWriteOutcome,
  BotAppId,
  BotAppSummary,
  BotAppView,
} from "./botApp.ts";
import {
  ConnectorAppAnswer,
  ConnectorAppContext,
  ConnectorAppContextOutcome,
  ConnectorAppRef,
  ConnectorAppResourceUri,
  ConnectorAppToolName,
  ConnectorAppView,
  ConnectorAppViewId,
} from "./connectorApp.ts";
import {
  BrowserHelpEntry,
  MAX_SECRET_ASK_VALUES,
  SecretAskEntry,
  SecretRequestAnswer,
  SecretRequestEntry,
  SecretRequestFieldId,
} from "./entry.ts";
import { CommandError, NotFound } from "./errors.ts";
import { SocketTicketGrant } from "./http.ts";
import { Routine } from "./routine.ts";
import { SecretDraft, SecretId, SecretValue } from "./secrets.ts";
import { Visual } from "./visual.ts";

// What a Mini App's socket serves (decision 0136), apart from
// telegramMiniApp.ts, so a window that only links to a Mini App loads none
// of it.

/**
 * The bot as its panel shows it, and no more of it: who it is, what it is
 * doing, whether Stop ends something now (a turn under way, work its
 * settings wait for, or work its AI ignores), and whether its browser is on.
 * Nothing of its conversation, its job, its model or its settings
 * (decision 0136).
 */
export const MiniAppBot = Schema.Struct({
  id: BotId,
  profile: Schema.Struct({
    name: Profile.fields.name,
    title: Profile.fields.title,
    avatar: Profile.fields.avatar,
  }),
  state: BotState,
  /** As on `Bot`: how its face carries itself. Null from a server that predates it. */
  temperament: Bot.fields.temperament,
  moment: Bot.fields.moment,
  stoppable: Schema.Boolean,
  /** As on `Bot`: a Stop was taken, and what it ends has not all ended. */
  stopping: Bot.fields.stopping,
  browser: Schema.Boolean,
});
export type MiniAppBot = typeof MiniAppBot.Type;

/**
 * A card the bot waits on in its own conversation that only the person can
 * answer there, which a turn in Telegram leaves there, as nothing typed in
 * Telegram should carry a secret (decision 0133): a secret it needs, a
 * secret it asks to have saved, or a step in its browser.
 */
export const MiniAppCard = Schema.Union([SecretRequestEntry, SecretAskEntry, BrowserHelpEntry]);
export type MiniAppCard = typeof MiniAppCard.Type;

/**
 * The bot's panel: the bot, the cards it waits on (`MiniAppCard`, pending,
 * oldest first), its routines, and the apps it made that are not archived,
 * most recently published first.
 */
export const MiniAppPanel = Schema.Struct({
  bot: MiniAppBot,
  waiting: Schema.Array(MiniAppCard),
  routines: Schema.Array(Routine),
  apps: Schema.Array(BotAppSummary),
});
export type MiniAppPanel = typeof MiniAppPanel.Type;

/**
 * What an entry of the bot's Telegram conversation shows that a chat can't:
 * the visual of one of its messages, or a connector's app its reply opened.
 */
export const MiniAppShown = Schema.Union([
  Schema.TaggedStruct("visual", { visual: Visual }),
  Schema.TaggedStruct("connector-app", { app: ConnectorAppRef }),
]);
export type MiniAppShown = typeof MiniAppShown.Type;

const command = { commandId: CommandId };

/** What a Mini App session can ask, each of the session's bot. */
export const MiniAppRpcs = RpcGroup.make(
  /** The panel, then the panel again after each change. */
  Rpc.make("miniApp.subscribe", { success: MiniAppPanel, error: NotFound, stream: true }),
  /** Stops what the bot is doing, as Stop in the apps does. */
  Rpc.make("miniApp.stop", { payload: command, error: CommandError }),
  /** Turns one of the bot's routines on or off. */
  Rpc.make("miniApp.setRoutine", {
    payload: { ...command, routineId: RoutineId, enabled: Schema.Boolean },
    success: Routine,
    error: CommandError,
  }),
  /** Lets the bot use its browser, or stops it. */
  Rpc.make("miniApp.setBrowser", {
    payload: { ...command, on: Schema.Boolean },
    error: CommandError,
  }),
  /** An app the bot made, at its newest version, as `app.open` gives it. */
  Rpc.make("miniApp.app.open", {
    payload: { appId: BotAppId },
    success: BotAppView,
    error: NotFound,
  }),
  /** An app's records, then each change, as `app.data.subscribe` sends them. */
  Rpc.make("miniApp.app.data.subscribe", {
    payload: { appId: BotAppId, after: Schema.NullOr(Sequence) },
    success: AppDataFrame,
    error: NotFound,
    stream: true,
  }),
  /** A write of the person's to an app the bot made, as `app.data.write` takes it. */
  Rpc.make("miniApp.app.data.write", {
    payload: { ...command, appId: BotAppId, version: PositiveInt, ops: AppWriteOps },
    success: AppWriteOutcome,
    error: CommandError,
  }),
  /**
   * Answers a secret the bot waits on (`secret-request`), as `secret.provide`
   * does: the values go to the engine alone. `NotFound("entry")` for a card
   * that is not one of the panel's.
   */
  Rpc.make("miniApp.secret.provide", {
    payload: { entryId: EntryId, answer: SecretRequestAnswer },
    error: CommandError,
  }),
  /**
   * Saves the secret the bot asked for (`secret-ask` for one secret) under the
   * card's name and kind, for that bot alone, as `secrets.add` with the card
   * as its request does. The person widens who may use it in the apps.
   * `NotFound("entry")` for a card that is not one of the panel's.
   */
  Rpc.make("miniApp.secretAsk.save", {
    payload: { entryId: EntryId, id: SecretId, draft: SecretDraft },
    error: CommandError,
  }),
  /**
   * Saves the values the bot asked for together (`secret-ask` with `values`),
   * each under the name the card gives it, for that bot alone, as
   * `secrets.addFromAsk` does.
   */
  Rpc.make("miniApp.secretAsk.saveValues", {
    payload: {
      entryId: EntryId,
      values: Schema.Array(
        Schema.Struct({ field: SecretRequestFieldId, id: SecretId, value: SecretValue }),
      ).check(Schema.isMaxLength(MAX_SECRET_ASK_VALUES)),
    },
    error: CommandError,
  }),
  /** Declines a secret the bot asked to have saved, as its card's Decline does. */
  Rpc.make("miniApp.secretAsk.decline", {
    payload: { ...command, entryId: EntryId },
    error: CommandError,
  }),
  /** Answers a step the bot asked for in its browser, as its card's Done and I can't do. */
  Rpc.make("miniApp.browserHelp.answer", {
    payload: { ...command, entryId: EntryId, outcome: Schema.Literals(["done", "declined"]) },
    error: CommandError,
  }),
  /**
   * A ticket for `HTTP_PATHS.telegramMiniAppBrowser`, to see and take the
   * tab of a step the bot waits on in its browser: that tab alone, once,
   * within a minute. `NotFound("entry")` once the card closed.
   */
  Rpc.make("miniApp.browserHelp.view", {
    payload: { entryId: EntryId },
    success: SocketTicketGrant,
    error: NotFound,
  }),
  /**
   * What an entry of the bot's Telegram conversation shows that a chat can't,
   * as `MiniAppShown`. `NotFound("entry")` for any other entry.
   */
  Rpc.make("miniApp.shown", {
    payload: { entryId: EntryId },
    success: MiniAppShown,
    error: NotFound,
  }),
  /**
   * A connector's app the bot's reply opened in its Telegram conversation,
   * as `connectorApp.open` gives it. Each of the requests below acts only on
   * such an app: `NotFound("connector-app")` for any other.
   */
  Rpc.make("miniApp.connectorApp.open", {
    payload: { viewId: ConnectorAppViewId },
    success: ConnectorAppView,
    error: NotFound,
  }),
  /** A `tools/call` the app asked for, as `connectorApp.callTool` takes it. */
  Rpc.make("miniApp.connectorApp.callTool", {
    payload: {
      viewId: ConnectorAppViewId,
      name: ConnectorAppToolName,
      arguments: Schema.JsonObject,
      allowed: Schema.Boolean,
    },
    success: ConnectorAppAnswer,
    error: NotFound,
  }),
  /** A `resources/read` the app asked for, as `connectorApp.readResource` takes it. */
  Rpc.make("miniApp.connectorApp.readResource", {
    payload: { viewId: ConnectorAppViewId, uri: ConnectorAppResourceUri },
    success: ConnectorAppAnswer,
    error: NotFound,
  }),
  /** What the app sets as context for its bot, as `connectorApp.setContext` takes it. */
  Rpc.make("miniApp.connectorApp.setContext", {
    payload: { viewId: ConnectorAppViewId, context: ConnectorAppContext },
    success: ConnectorAppContextOutcome,
    error: NotFound,
  }),
);
export type MiniAppRpcs = RpcGroup.Rpcs<typeof MiniAppRpcs>;
