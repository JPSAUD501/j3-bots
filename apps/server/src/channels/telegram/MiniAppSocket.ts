// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  type BotAppId,
  HTTP_PATHS,
  MAX_MINI_APP_INIT_DATA,
  MiniAppOpen,
  type MiniAppBot,
  type MiniAppPanel,
  MiniAppRpcs,
  NotAuthenticated,
  NotFound,
  type RoutineId,
  SocketTicketGrant,
} from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { AppData } from "../../apps/AppData.ts";
import { BotApps } from "../../apps/BotApps.ts";
import { isJson, readText } from "../../body.ts";
import { BotStore } from "../../bots/BotStore.ts";
import { Bots } from "../../bots/Bots.ts";
import { ChangeLog } from "../../persistence/ChangeLog.ts";
import { Routines } from "../../routines/Routines.ts";
import { serveRpcs } from "../../RpcSocket.ts";
import { Stops } from "../../turns/Stops.ts";
import { CurrentMiniApp, MiniApps } from "./MiniApps.ts";

// A Mini App's routes (decision 0136): the page proves itself at
// `HTTP_PATHS.telegramMiniApp` and gets a ticket for its own socket, which
// serves `MiniAppRpcs` and nothing else. The group is what a session can do:
// none of its requests names a bot, and each acts on the session's, so no
// request reaches another bot, a room, Settings, devices or secrets.

const operator = { _tag: "operator" } as const;

/** What the panel shows of `bot`, and nothing else of it. */
export const miniAppBotOf = (bot: Bot): MiniAppBot => ({
  id: bot.id,
  profile: { name: bot.profile.name, title: bot.profile.title, avatar: bot.profile.avatar },
  state: bot.state,
  stoppable:
    bot.state._tag === "thinking" ||
    bot.state._tag === "working" ||
    bot.settingsHeld ||
    bot.forceStop,
  browser: bot.browser,
});

/** Room for `MiniAppOpen`'s JSON around the most `initData` the server reads. */
const OPEN_BODY_LIMIT = MAX_MINI_APP_INIT_DATA + 1024;

/** How long the panel waits after a change for the next, since a turn touches its bot at each step. */
const PANEL_SETTLE = Duration.millis(250);

const refuse = HttpServerResponse.jsonUnsafe(new NotAuthenticated(), { status: 401 });
const unsupportedMediaType = HttpServerResponse.empty({ status: 415 });

const decodeOpen = Schema.decodeUnknownOption(Schema.fromJsonString(MiniAppOpen));

/** The requests of one Mini App socket, acting for its session's bot. */
export const handlers = MiniAppRpcs.toLayer(
  Effect.gen(function* () {
    const { botId } = yield* CurrentMiniApp;
    const store = yield* BotStore;
    const bots = yield* Bots;
    const routines = yield* Routines;
    const stops = yield* Stops;
    const botApps = yield* BotApps;
    const appData = yield* AppData;
    const changes = yield* ChangeLog;

    /** The app, when the session's bot made it and it is not archived. */
    const ownApp = Effect.fn("MiniApp.ownApp")(function* (appId: BotAppId) {
      const app = yield* botApps.find(appId);
      if (Option.isNone(app) || app.value.madeBy !== botId || app.value.archived) {
        return yield* new NotFound({ resource: "bot-app" });
      }
    });

    /** The routine, when it is the session's bot's. */
    const ownRoutine = Effect.fn("MiniApp.ownRoutine")(function* (routineId: RoutineId) {
      const own = yield* routines.list(botId);
      if (!own.some((routine) => routine.id === routineId)) {
        return yield* new NotFound({ resource: "routine" });
      }
    });

    const panel = Effect.gen(function* () {
      const bot = yield* store.find(botId);
      if (Option.isNone(bot)) return yield* new NotFound({ resource: "bot" });
      const { apps } = yield* botApps.library;
      return {
        bot: miniAppBotOf(bot.value.bot),
        routines: yield* routines.list(botId),
        apps: apps.filter((app) => app.madeBy === botId && !app.archived),
      } satisfies MiniAppPanel;
    });

    return {
      "miniApp.subscribe": () =>
        Stream.unwrap(
          Effect.gen(function* () {
            // Joined before the panel is read, so no change falls between.
            const signals = yield* changes.subscribe;
            const first = yield* panel;
            return Stream.concat(
              Stream.make(first),
              Stream.fromSubscription(signals).pipe(
                Stream.filter(
                  (changed) =>
                    changed._tag === "apps" ||
                    ((changed._tag === "bot" || changed._tag === "routines") &&
                      changed.botId === botId),
                ),
                Stream.debounce(PANEL_SETTLE),
                Stream.mapEffect(() => panel),
              ),
            );
          }),
        ),
      "miniApp.stop": ({ commandId }) => stops.stopBot({ commandId, botId }),
      "miniApp.setRoutine": ({ commandId, routineId, enabled }) =>
        ownRoutine(routineId).pipe(
          Effect.andThen(
            routines.update({ commandId, routineId, changes: { enabled }, author: operator }),
          ),
        ),
      "miniApp.setBrowser": ({ commandId, on }) =>
        bots.update({ commandId, botId, changes: { browser: on } }).pipe(Effect.asVoid),
      "miniApp.app.open": ({ appId }) => ownApp(appId).pipe(Effect.andThen(botApps.open(appId))),
      "miniApp.app.data.subscribe": ({ appId, after }) =>
        Stream.unwrap(ownApp(appId).pipe(Effect.as(appData.subscribe(appId, after)))),
      "miniApp.app.data.write": ({ commandId, appId, version, ops }) =>
        ownApp(appId).pipe(
          Effect.andThen(appData.write({ commandId, appId, version, ops, author: operator })),
        ),
    };
  }),
);

/** `POST` a `MiniAppOpen`: a ticket for the Mini App socket, or 401. */
const open = HttpRouter.add(
  "POST",
  HTTP_PATHS.telegramMiniApp,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!isJson(request.headers["content-type"])) return unsupportedMediaType;
    const body = yield* readText(request, OPEN_BODY_LIMIT).pipe(Effect.option);
    const opening = Option.flatMap(body, decodeOpen);
    if (Option.isNone(opening)) return refuse;
    const miniApps = yield* MiniApps;
    return yield* miniApps.open(opening.value).pipe(
      Effect.flatMap((grant) =>
        HttpServerResponse.schemaJson(SocketTicketGrant)(grant).pipe(Effect.orDie),
      ),
      Effect.catchTag("NotAuthenticated", () => Effect.succeed(refuse)),
    );
  }),
);

/**
 * The Mini App socket: the upgrade carries a ticket from `open`, and is
 * answered 401 without one. The socket closes once the session ends.
 */
const socket = HttpRouter.add(
  "GET",
  HTTP_PATHS.telegramMiniAppSocket,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const ticket = new URL(request.url, "http://localhost").searchParams.get("ticket");
    if (ticket === null) return refuse;
    const miniApps = yield* MiniApps;
    const session = yield* miniApps.authenticate(ticket).pipe(Effect.option);
    if (Option.isNone(session)) return refuse;
    return yield* Effect.raceFirst(
      serveRpcs(MiniAppRpcs, handlers).pipe(Effect.provideService(CurrentMiniApp, session.value)),
      miniApps.ended(session.value).pipe(Effect.as(HttpServerResponse.empty())),
    );
  }),
);

/** A Mini App's routes: where it proves itself, and its socket. */
export const routes = Layer.mergeAll(open, socket);
