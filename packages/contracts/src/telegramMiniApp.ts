// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { BotId, CommandId, PositiveInt, RoutineId, Sequence } from "./base.ts";
import { BotState, Profile } from "./bot.ts";
import {
  AppDataFrame,
  AppWriteOps,
  AppWriteOutcome,
  BotAppId,
  BotAppSummary,
  BotAppView,
} from "./botApp.ts";
import { CONNECTOR_APP_WIDEST_POLICY } from "./connectorApp.ts";
import { CommandError, NotFound } from "./errors.ts";
import { Routine } from "./routine.ts";

// ---------------------------------------------------------------------------
// A Mini App: a page of J3 Bots that Telegram opens in a bot's Telegram
// conversation (decision 0136). It acts for that one bot, in a session of its
// own: it proves itself with what Telegram gave it (`MiniAppOpen`), then
// opens its own socket, which serves `MiniAppRpcs` and nothing else. None of
// them names a bot, since each acts on the session's.
// ---------------------------------------------------------------------------

/** The most of an `initData` the server reads: Telegram's are a few hundred bytes. */
export const MAX_MINI_APP_INIT_DATA = 4096;

/**
 * What a Mini App's page posts to `HTTP_PATHS.telegramMiniApp`: the bot it
 * was opened for, as its address says, and Telegram's `initData`, as
 * Telegram gave it. The server answers a `SocketTicketGrant` for
 * `HTTP_PATHS.telegramMiniAppSocket`, or 401 with `NotAuthenticated` when
 * `initData` is not Telegram's for that bot and the linked account, or is
 * over an hour old, or the bot is not on Telegram.
 */
export const MiniAppOpen = Schema.Struct({
  botId: BotId,
  initData: Schema.String.check(Schema.isMaxLength(MAX_MINI_APP_INIT_DATA)),
});
export type MiniAppOpen = typeof MiniAppOpen.Type;

/**
 * A Mini App's page: its bot's panel, or one of the apps the bot made. The
 * server puts it in the query of the page's address (`MINI_APP_PAGE`), and
 * Telegram adds `initData` after `#`.
 */
export const MiniAppPlace = Schema.Union([
  Schema.TaggedStruct("panel", { botId: BotId }),
  Schema.TaggedStruct("app", { botId: BotId, appId: BotAppId }),
]);
export type MiniAppPlace = typeof MiniAppPlace.Type;

/** The path of a Mini App's page on the server. */
export const MINI_APP_PAGE = "/telegram/mini-app";

/** Telegram Web, which shows a Mini App in a frame of its own (**Read**, Mini Apps). */
export const TELEGRAM_WEB_ORIGIN = "https://web.telegram.org";

/**
 * The policy a Mini App's page is served with: only Telegram Web may frame
 * it, and it frames only its own pages. Elsewhere Telegram opens it as a
 * page of its own, which no policy of framing reaches.
 */
export const MINI_APP_PAGE_POLICY = `frame-ancestors ${TELEGRAM_WEB_ORIGIN}; frame-src 'self'`;

/**
 * Where a Mini App's page draws an app the bot made: the page a connector's
 * app is drawn in (`CONNECTOR_APP_FRAME_PATH`), served under the policy of
 * `MINI_APP_FRAME_POLICY`.
 */
export const MINI_APP_FRAME_PATH = "/telegram/app-frame.html";

/**
 * `CONNECTOR_APP_FRAME_POLICY`, but for its ancestors: a frame's are every
 * page above it, so in Telegram Web the Mini App's page and Telegram Web.
 */
export const MINI_APP_FRAME_POLICY = `${CONNECTOR_APP_WIDEST_POLICY}; sandbox allow-scripts allow-forms; frame-ancestors 'self' ${TELEGRAM_WEB_ORIGIN}`;

/** The query of `place`'s page. */
export const miniAppQuery = (place: MiniAppPlace): string => {
  const query = new URLSearchParams({ bot: place.botId });
  if (place._tag === "app") query.set("app", place.appId);
  return query.toString();
};

const decodeBotId = Schema.decodeUnknownOption(BotId);
const decodeAppId = Schema.decodeUnknownOption(BotAppId);

/** The place a page's query names, or null when it names none. */
export const miniAppPlaceOf = (query: URLSearchParams): MiniAppPlace | null => {
  const botId = decodeBotId(query.get("bot"));
  if (botId._tag === "None") return null;
  const app = query.get("app");
  if (app === null) return { _tag: "panel", botId: botId.value };
  const appId = decodeAppId(app);
  return appId._tag === "None" ? null : { _tag: "app", botId: botId.value, appId: appId.value };
};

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
  stoppable: Schema.Boolean,
  browser: Schema.Boolean,
});
export type MiniAppBot = typeof MiniAppBot.Type;

/**
 * The bot's panel: the bot, its routines, and the apps it made that are not
 * archived, most recently published first.
 */
export const MiniAppPanel = Schema.Struct({
  bot: MiniAppBot,
  routines: Schema.Array(Routine),
  apps: Schema.Array(BotAppSummary),
});
export type MiniAppPanel = typeof MiniAppPanel.Type;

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
);
export type MiniAppRpcs = RpcGroup.Rpcs<typeof MiniAppRpcs>;
