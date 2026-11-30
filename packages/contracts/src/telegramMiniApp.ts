// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotId, EntryId } from "./base.ts";
import { BotAppId } from "./botApp.ts";
import { CONNECTOR_APP_WIDEST_POLICY } from "./connectorApp.ts";
import { VISUAL_CONTENT_SECURITY_POLICY } from "./visual.ts";

// ---------------------------------------------------------------------------
// A Mini App: a page of J3 Bots that Telegram opens in a bot's Telegram
// conversation (decision 0136). It acts for that one bot, in a session of its
// own: it proves itself with what Telegram gave it (`MiniAppOpen`), then
// opens its own socket, which serves `MiniAppRpcs` (telegramMiniAppRpcs.ts)
// and nothing else. None of them names a bot, since each acts on the
// session's. This module holds what every window may read: where a Mini App
// is, and the policies its pages are served under.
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
 * A Mini App's page: its bot's panel, one of the apps the bot made, or what
 * an entry of its Telegram conversation shows that a chat can't (`entry`):
 * a visual, or a connector's app. The server puts it in the query of the
 * page's address (`MINI_APP_PAGE`), and Telegram adds `initData` after `#`.
 */
export const MiniAppPlace = Schema.Union([
  Schema.TaggedStruct("panel", { botId: BotId }),
  Schema.TaggedStruct("app", { botId: BotId, appId: BotAppId }),
  Schema.TaggedStruct("entry", { botId: BotId, entryId: EntryId }),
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

/**
 * Where a Mini App's page draws a bot's visual: the visual's own page
 * (`VISUAL_FRAME_PATH`), served under the policy of
 * `MINI_APP_VISUAL_FRAME_POLICY`.
 */
export const MINI_APP_VISUAL_FRAME_PATH = "/telegram/visual-frame.html";

/**
 * `VISUAL_FRAME_POLICY`, but for its ancestors, which in Telegram Web are the
 * Mini App's page and Telegram Web.
 */
export const MINI_APP_VISUAL_FRAME_POLICY = `${VISUAL_CONTENT_SECURITY_POLICY}; sandbox allow-scripts; frame-ancestors 'self' ${TELEGRAM_WEB_ORIGIN}`;

/** The query of `place`'s page. */
export const miniAppQuery = (place: MiniAppPlace): string => {
  const query = new URLSearchParams({ bot: place.botId });
  if (place._tag === "app") query.set("app", place.appId);
  if (place._tag === "entry") query.set("entry", place.entryId);
  return query.toString();
};

const decodeBotId = Schema.decodeUnknownOption(BotId);
const decodeAppId = Schema.decodeUnknownOption(BotAppId);
const decodeEntryId = Schema.decodeUnknownOption(EntryId);

/** The place a page's query names, or null when it names none. */
export const miniAppPlaceOf = (query: URLSearchParams): MiniAppPlace | null => {
  const botId = decodeBotId(query.get("bot"));
  if (botId._tag === "None") return null;
  const app = query.get("app");
  const entry = query.get("entry");
  if (app !== null && entry !== null) return null;
  if (app !== null) {
    const appId = decodeAppId(app);
    return appId._tag === "None" ? null : { _tag: "app", botId: botId.value, appId: appId.value };
  }
  if (entry !== null) {
    const entryId = decodeEntryId(entry);
    return entryId._tag === "None"
      ? null
      : { _tag: "entry", botId: botId.value, entryId: entryId.value };
  }
  return { _tag: "panel", botId: botId.value };
};
