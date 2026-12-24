// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  type BotAppId,
  type ConnectorAppViewId,
  type Entry,
  type EntryId,
  HTTP_PATHS,
  Invalid,
  MAX_MINI_APP_INIT_DATA,
  MiniAppOpen,
  type MiniAppBot,
  type MiniAppCard,
  type MiniAppPanel,
  MiniAppRpcs,
  type MiniAppShown,
  NotAuthenticated,
  NotFound,
  type RoutineId,
  SecretName,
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
import { BrowserHelp } from "../../browser/BrowserHelp.ts";
import { serveView } from "../../browser/MediaSocket.ts";
import { ConnectorApps } from "../../connectors/ConnectorApps.ts";
import { Entries } from "../../entries/Entries.ts";
import { ChangeLog } from "../../persistence/ChangeLog.ts";
import { Routines } from "../../routines/Routines.ts";
import { serveRpcs } from "../../RpcSocket.ts";
import { SecretAsks } from "../../secrets/SecretAsks.ts";
import { Cards } from "../../turns/Cards.ts";
import { Stops } from "../../turns/Stops.ts";
import { CurrentMiniApp, type MiniAppTab, MiniApps } from "./MiniApps.ts";

// A Mini App's routes (decision 0136): the page proves itself at
// `HTTP_PATHS.telegramMiniApp` and gets a ticket for its own socket, which
// serves `MiniAppRpcs` and nothing else. The group is what a session can do:
// none of its requests names a bot, and each acts on the session's, so no
// request reaches another bot, a room, Settings, devices or secrets. A
// request that names an entry acts only on one of the session's bot: a card
// it waits on in its own conversation, which the panel lists, or what its
// Telegram conversation shows.

const operator = { _tag: "operator" } as const;

/** The kinds of the cards the panel lists (`MiniAppCard`). */
const CARD_KINDS = ["secret-request", "secret-ask", "browser-help"] as const;

/** Whether a card still waits for its answer. */
const isWaiting = (card: MiniAppCard): boolean =>
  card._tag === "secret-request" ? card.status === "pending" : card.status._tag === "pending";

const decodeSecretName = Schema.decodeUnknownOption(SecretName);

const isKind = <K extends Entry["_tag"]>(
  entry: Entry,
  kind: K,
): entry is Extract<Entry, { readonly _tag: K }> => entry._tag === kind;

/** What the panel shows of `bot`, and nothing else of it. */
const miniAppBotOf = (bot: Bot): MiniAppBot => ({
  id: bot.id,
  profile: { name: bot.profile.name, title: bot.profile.title, avatar: bot.profile.avatar },
  state: bot.state,
  temperament: bot.temperament,
  moment: bot.moment,
  stoppable:
    bot.state._tag === "thinking" ||
    bot.state._tag === "working" ||
    bot.settingsHeld ||
    bot.onScreen ||
    bot.forceStop,
  stopping: bot.stopping,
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
const handlers = MiniAppRpcs.toLayer(
  Effect.gen(function* () {
    const session = yield* CurrentMiniApp;
    const { botId } = session;
    const store = yield* BotStore;
    const bots = yield* Bots;
    const routines = yield* Routines;
    const stops = yield* Stops;
    const botApps = yield* BotApps;
    const appData = yield* AppData;
    const changes = yield* ChangeLog;
    const entries = yield* Entries;
    const cards = yield* Cards;
    const secretAsks = yield* SecretAsks;
    const browserHelp = yield* BrowserHelp;
    const connectorApps = yield* ConnectorApps;
    const miniApps = yield* MiniApps;
    const own = { _tag: "conversation", botId } as const;
    // A secret saved from Telegram is the asking bot's alone; the apps widen it.
    const askerOnly = { _tag: "bots", botIds: [botId] } as const;

    /**
     * A card of `kind` in the bot's own conversation, open or closed: the
     * service that answers it says when it closed.
     */
    const ownCard = <K extends MiniAppCard["_tag"]>(entryId: EntryId, kind: K) =>
      entries.find(entryId).pipe(
        Effect.flatMap((found) => {
          if (Option.isSome(found)) {
            const { target, entry } = found.value;
            if (target._tag === "conversation" && target.botId === botId && isKind(entry, kind)) {
              return Effect.succeed(entry);
            }
          }
          return Effect.fail(new NotFound({ resource: "entry" }));
        }),
      );

    /** An entry of the bot's Telegram conversation. */
    const telegramEntry = (entryId: EntryId) =>
      entries
        .find(entryId)
        .pipe(
          Effect.flatMap((found) =>
            Option.isSome(found) &&
            found.value.target._tag === "telegram" &&
            found.value.target.botId === botId
              ? Effect.succeed(found.value.entry)
              : Effect.fail(new NotFound({ resource: "entry" })),
          ),
        );

    /** A connector's app that the bot's reply opened in its Telegram conversation. */
    const ownView = Effect.fn("MiniApp.ownView")(function* (viewId: ConnectorAppViewId) {
      const entryId = yield* connectorApps.entryOf(viewId);
      if (Option.isSome(entryId)) {
        const entry = yield* telegramEntry(entryId.value).pipe(Effect.option);
        if (
          Option.isSome(entry) &&
          entry.value._tag === "connector-app" &&
          entry.value.app.viewId === viewId
        ) {
          return;
        }
      }
      return yield* new NotFound({ resource: "connector-app" });
    });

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
        waiting: yield* entries.pending(own, CARD_KINDS),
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
                    ((changed._tag === "bot" ||
                      changed._tag === "routines" ||
                      changed._tag === "conversation") &&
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
      // The secrets' requests carry values: none is logged, and none has a receipt.
      "miniApp.secret.provide": ({ entryId, answer }) =>
        ownCard(entryId, "secret-request").pipe(
          Effect.andThen(cards.provideSecret({ entryId, answer })),
        ),
      "miniApp.secretAsk.save": ({ entryId, id, draft }) =>
        ownCard(entryId, "secret-ask").pipe(
          Effect.flatMap((card) =>
            Option.match(decodeSecretName(card.name), {
              onNone: () => Effect.fail(new Invalid({ reason: "answer" })),
              onSome: (name) =>
                secretAsks.add({ id, name, draft, access: askerOnly, request: entryId }),
            }),
          ),
          Effect.asVoid,
        ),
      "miniApp.secretAsk.saveValues": ({ entryId, values }) =>
        ownCard(entryId, "secret-ask").pipe(
          Effect.andThen(secretAsks.addFromAsk({ request: entryId, access: askerOnly, values })),
          Effect.asVoid,
        ),
      "miniApp.secretAsk.decline": ({ commandId, entryId }) =>
        ownCard(entryId, "secret-ask").pipe(
          Effect.andThen(cards.answer({ commandId, entryId, answer: { _tag: "dismiss" } })),
        ),
      "miniApp.browserHelp.answer": ({ commandId, entryId, outcome }) =>
        ownCard(entryId, "browser-help").pipe(
          Effect.andThen(browserHelp.answer({ commandId, entryId, outcome })),
        ),
      "miniApp.browserHelp.view": ({ entryId }) =>
        ownCard(entryId, "browser-help").pipe(
          Effect.filterOrFail(isWaiting, () => new NotFound({ resource: "entry" })),
          Effect.flatMap((card) => miniApps.viewTicket({ session, entryId, ref: card.tab })),
        ),
      "miniApp.shown": ({ entryId }) =>
        telegramEntry(entryId).pipe(
          Effect.flatMap((entry): Effect.Effect<MiniAppShown, NotFound> => {
            if (entry._tag === "message" && entry.visual !== undefined) {
              return Effect.succeed({ _tag: "visual", visual: entry.visual });
            }
            if (entry._tag === "connector-app") {
              return Effect.succeed({ _tag: "connector-app", app: entry.app });
            }
            return Effect.fail(new NotFound({ resource: "entry" }));
          }),
        ),
      "miniApp.connectorApp.open": ({ viewId }) =>
        ownView(viewId).pipe(Effect.andThen(connectorApps.open(viewId))),
      "miniApp.connectorApp.callTool": (input) =>
        ownView(input.viewId).pipe(Effect.andThen(connectorApps.callTool(input))),
      "miniApp.connectorApp.readResource": (input) =>
        ownView(input.viewId).pipe(Effect.andThen(connectorApps.readResource(input))),
      "miniApp.connectorApp.setContext": (input) =>
        ownView(input.viewId).pipe(Effect.andThen(connectorApps.setContext(input))),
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

/**
 * Completes once the card of a Mini App's view no longer waits: answered in
 * any app, or expired. Checked again at each change of its conversation.
 */
const cardClosed = Effect.fn("MiniApp.cardClosed")(function* (tab: MiniAppTab) {
  const entries = yield* Entries;
  const changes = yield* ChangeLog;
  const signals = yield* changes.subscribe;
  const waiting = entries
    .find(tab.entryId)
    .pipe(
      Effect.map((found) =>
        Option.exists(
          found,
          ({ entry }) => entry._tag === "browser-help" && entry.status._tag === "pending",
        ),
      ),
    );
  if (!(yield* waiting)) return;
  yield* Stream.fromSubscription(signals).pipe(
    Stream.filter(
      (changed) => changed._tag === "conversation" && changed.botId === tab.session.botId,
    ),
    Stream.mapEffect(() => waiting),
    Stream.takeUntil((still) => !still),
    Stream.runDrain,
  );
}, Effect.scoped);

/**
 * A Mini App's view of the tab of a step its bot waits on in its browser:
 * the upgrade carries a ticket from `miniApp.browserHelp.view`, and is
 * answered 401 without one. It shows that tab alone, as the linked
 * account's device, and closes once the card does or the session ends.
 */
const view = HttpRouter.add(
  "GET",
  HTTP_PATHS.telegramMiniAppBrowser,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const ticket = new URL(request.url, "http://localhost").searchParams.get("ticket");
    if (ticket === null) return refuse;
    const miniApps = yield* MiniApps;
    const tab = yield* miniApps.authenticateView(ticket).pipe(Effect.option);
    if (Option.isNone(tab)) return refuse;
    return yield* Effect.raceAllFirst([
      serveView(request, tab.value.session.deviceId, (ref) => ref === tab.value.ref),
      miniApps.ended(tab.value.session).pipe(Effect.as(HttpServerResponse.empty())),
      cardClosed(tab.value).pipe(Effect.as(HttpServerResponse.empty())),
    ]);
  }),
);

/** A Mini App's routes: where it proves itself, its socket, and its view of a tab. */
export const routes = Layer.mergeAll(open, socket, view);
