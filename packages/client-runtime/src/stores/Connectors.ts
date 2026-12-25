// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  type CommandError,
  type CommandLine,
  type ConnectorCommandError,
  type Connector,
  type ConnectorAppAnswer,
  type ConnectorAppContext,
  type ConnectorAppContextOutcome,
  type ConnectorAppView,
  type ConnectorAppViewId,
  type ConnectorFieldValue,
  type ConnectorGrant,
  ConnectorId,
  type ConnectorListingDetails,
  type ConnectorPrompt,
  type Language,
  type ListingRef,
  type PromptArguments,
  type SignInRedirect,
  type SignInStarted,
  type T3CodeAddress,
  type T3CodeConnected,
  type T3CodeHere,
  type T3CodeTarget,
  type T3CodeThere,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Connection, type J3RpcClient, type NotPaired } from "../connection/Connection.ts";
import { Roster } from "./Roster.ts";
import {
  Actions,
  type ConnectorIntentFailure,
  connectorIntentResult,
  type IntentResult,
  intentResult,
} from "../intents/Actions.ts";
import { applyConnectorChange, sameGrant } from "../presentation/connectors.ts";
import type { Readable } from "../Store.ts";
import { makePending } from "./pending.ts";
import { mapped } from "./changed.ts";
import { isStale, loading, mapReady, markStale, ready, type Synced } from "./synced.ts";

/**
 * What changes in a connector the operator added: its name, values its form
 * took, or a command connector's whole command line, once the operator
 * confirmed it.
 */
export interface ConnectorChanges {
  readonly name?: Connector["name"];
  readonly values?: ReadonlyArray<ConnectorFieldValue>;
  readonly command?: CommandLine;
}

/**
 * The requests of T3 Code's page in Settings. Each is the person's own press: `find`
 * looks on the server's machine, `check` reads an address they pasted, and
 * `connect` adds the T3 Code as a connector, under a new id, which its
 * sign-in starts on next. Against a server older than 0.17.0 each fails as
 * `unexpected`.
 */
export interface T3CodeCalls {
  readonly find: Effect.Effect<IntentResult<T3CodeHere>>;
  readonly check: (address: T3CodeAddress) => Effect.Effect<IntentResult<T3CodeThere>>;
  readonly connect: (
    target: T3CodeTarget,
  ) => Effect.Effect<IntentResult<T3CodeConnected, ConnectorIntentFailure>>;
}

/**
 * The operator's connectors, kept live on every socket, and the operator's
 * changes to them. A request that carries a value or a sign-in has no command
 * id (`ConnectorRpcs`): each is safe to send again as it stands, so a socket
 * that drops sends it again.
 */
export class Connectors extends Context.Service<
  Connectors,
  {
    readonly state: Readable<Synced<ReadonlyArray<Connector>>>;
    /** The prompts the connectors `botId` may use offer, for the `/` menu of its conversation. */
    readonly prompts: (botId: BotId) => Effect.Effect<IntentResult<ReadonlyArray<ConnectorPrompt>>>;
    /**
     * A gallery entry's page, in `language`: what an ask to add one that
     * signs in with the operator's own app shows them to set that app up.
     */
    readonly listing: (
      ref: ListingRef,
      language: Language,
    ) => Effect.Effect<IntentResult<ConnectorListingDetails>>;
    /** A prompt as its server writes it from the operator's arguments, for their draft. */
    readonly renderPrompt: (input: {
      readonly botId: BotId;
      readonly connectorId: ConnectorId;
      readonly name: string;
      readonly arguments: PromptArguments;
    }) => Effect.Effect<IntentResult<{ readonly text: string; readonly cut: boolean }>>;
    readonly update: (
      connectorId: ConnectorId,
      changes: ConnectorChanges,
    ) => Effect.Effect<IntentResult<Connector, ConnectorIntentFailure>>;
    readonly remove: (connectorId: ConnectorId) => Effect.Effect<IntentResult>;
    /** Sets which bots may use the connector, shown at once and as it was again if the server refuses. */
    readonly setBots: (
      connectorId: ConnectorId,
      grant: ConnectorGrant,
    ) => Effect.Effect<IntentResult<void, ConnectorIntentFailure>>;
    /** Whether the server has yet to answer a change of a connector's bots. */
    readonly saving: Readable<boolean>;
    /** A sign-in only this device can finish, which it opens in the system browser. */
    readonly beginSignIn: (
      connectorId: ConnectorId,
      redirect: SignInRedirect,
    ) => Effect.Effect<IntentResult<SignInStarted>>;
    /** Finishes a `relay` or `paste` sign-in with the address the browser returned to. */
    readonly completeSignIn: (url: Redacted.Redacted<string>) => Effect.Effect<IntentResult>;
    /** A connector's app a bot's reply shows, ready to draw. */
    readonly openApp: (viewId: ConnectorAppViewId) => Effect.Effect<IntentResult<ConnectorAppView>>;
    /** A tool call an app asked for, made as the bot whose call opened it; `allowed` once the operator allowed it. */
    readonly callAppTool: (
      viewId: ConnectorAppViewId,
      name: string,
      args: Schema.JsonObject,
      allowed: boolean,
    ) => Effect.Effect<IntentResult<ConnectorAppAnswer>>;
    /** A resource an app asked to read, of its own connector. */
    readonly readAppResource: (
      viewId: ConnectorAppViewId,
      uri: string,
    ) => Effect.Effect<IntentResult<ConnectorAppAnswer>>;
    /** What an app sets as context for its bot's next turn where it is shown. */
    readonly setAppContext: (
      viewId: ConnectorAppViewId,
      context: ConnectorAppContext,
    ) => Effect.Effect<IntentResult<ConnectorAppContextOutcome>>;
    /** T3 Code's page in Settings: the person's own T3 Code, found, checked and connected (`T3CodeRpcs`). */
    readonly t3Code: T3CodeCalls;
  }
>()("@j3-bots/client-runtime/stores/Connectors") {}

type ConnectorList = Synced<ReadonlyArray<Connector>>;

export const layer = Layer.effect(
  Connectors,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const random = yield* SecureRandom.SecureRandom;
    const roster = yield* Roster;
    const connectors = yield* makePending<ConnectorList, J3RpcClient, NotPaired>({
      initial: loading,
      connection,
      commandId: actions.commandId,
    });

    yield* connection
      .eachSession((client) =>
        connectors
          .follow(
            client,
            // With the connectors on the server's own machine, such as the person's
            // T3 Code, from a server that has them: an older one takes no payload.
            Stream.unwrap(
              Effect.map(roster.t3CodeOn(client), (has) =>
                client["connectors.subscribe"](has ? { withLoopback: true } : null),
              ),
            ),
            (event, current) =>
              ready(
                event._tag === "snapshot"
                  ? event.connectors
                  : applyConnectorChange(
                      current._tag === "ready" ? current.value : [],
                      event.upsert,
                      event.remove,
                    ),
              ),
          )
          .pipe(Effect.ensuring(Effect.sync(() => connectors.confirm(markStale)))),
      )
      .pipe(Effect.forkScoped);

    /** Shows a connector the server answered with before its change comes through the subscription. */
    const show = (connector: Connector) =>
      Effect.sync(() =>
        connectors.confirm((current) =>
          mapReady(current, (list) => applyConnectorChange(list, [connector], [])),
        ),
      );

    const answered = <A>(effect: Effect.Effect<A, CommandError | NotPaired>) =>
      effect.pipe(Effect.exit, Effect.map(intentResult));

    /** A command that sets what a connector sends or which bots it goes to, which a secret it names can refuse. */
    const settled = <A>(effect: Effect.Effect<A, ConnectorCommandError | NotPaired>) =>
      effect.pipe(Effect.exit, Effect.map(connectorIntentResult));

    const granted = (connectorId: ConnectorId, grant: ConnectorGrant) => (current: ConnectorList) =>
      mapReady(current, (list) =>
        mapped(list, (connector) =>
          connector.id === connectorId && !sameGrant(connector.grant, grant)
            ? { ...connector, grant }
            : connector,
        ),
      );
    const setBots = Effect.fn("Connectors.setBots")(
      (connectorId: ConnectorId, grant: ConnectorGrant) =>
        settled(
          connectors
            .run({
              about: [connectorId],
              sets: connectorId,
              apply: (current) =>
                isStale(current) ? current : granted(connectorId, grant)(current),
              send: (client, commandId) =>
                client["connector.setBots"]({ commandId, connectorId, grant }),
              // The server leaves out a bot deleted meanwhile.
              answered: (connector) => granted(connectorId, connector.grant),
            })
            .pipe(
              Effect.asVoid,
              // The later change says how it went.
              Effect.catchTag("Superseded", () => Effect.void),
            ),
        ),
    );

    const remove = Effect.fn("Connectors.remove")(function* (connectorId: ConnectorId) {
      const commandId = yield* actions.commandId;
      return yield* answered(
        connection
          .call((client) => client["connector.remove"]({ commandId, connectorId }))
          .pipe(
            Effect.tap(() =>
              Effect.sync(() =>
                connectors.confirm((current) =>
                  mapReady(current, (list) => applyConnectorChange(list, [], [connectorId])),
                ),
              ),
            ),
          ),
      );
    });

    const prompts = Effect.fn("Connectors.prompts")(function* (botId: BotId) {
      return yield* answered(connection.call((client) => client["connector.prompts"]({ botId })));
    });

    const listing = Effect.fn("Connectors.listing")(function* (
      ref: ListingRef,
      language: Language,
    ) {
      return yield* answered(
        connection.call((client) => client["connectors.get"]({ ref, language })),
      );
    });

    const renderPrompt = Effect.fn("Connectors.renderPrompt")(function* (input: {
      readonly botId: BotId;
      readonly connectorId: ConnectorId;
      readonly name: string;
      readonly arguments: PromptArguments;
    }) {
      return yield* answered(connection.call((client) => client["connector.renderPrompt"](input)));
    });

    const update = Effect.fn("Connectors.update")(function* (
      connectorId: ConnectorId,
      changes: ConnectorChanges,
    ) {
      return yield* settled(
        connection
          .call((client) => client["connector.update"]({ connectorId, ...changes }))
          .pipe(Effect.tap(show)),
      );
    });

    const beginSignIn = Effect.fn("Connectors.beginSignIn")(function* (
      connectorId: ConnectorId,
      redirect: SignInRedirect,
    ) {
      return yield* answered(
        connection.call((client) => client["connector.beginSignIn"]({ connectorId, redirect })),
      );
    });

    const completeSignIn = Effect.fn("Connectors.completeSignIn")(function* (
      url: Redacted.Redacted<string>,
    ) {
      return yield* answered(
        connection.call((client) => client["connector.completeSignIn"]({ url })),
      );
    });

    const openApp = Effect.fn("Connectors.openApp")(function* (viewId: ConnectorAppViewId) {
      return yield* answered(connection.call((client) => client["connectorApp.open"]({ viewId })));
    });

    const callAppTool = Effect.fn("Connectors.callAppTool")(function* (
      viewId: ConnectorAppViewId,
      name: string,
      args: Schema.JsonObject,
      allowed: boolean,
    ) {
      return yield* answered(
        connection.call((client) =>
          client["connectorApp.callTool"]({ viewId, name, arguments: args, allowed }),
        ),
      );
    });

    const readAppResource = Effect.fn("Connectors.readAppResource")(function* (
      viewId: ConnectorAppViewId,
      uri: string,
    ) {
      return yield* answered(
        connection.call((client) => client["connectorApp.readResource"]({ viewId, uri })),
      );
    });

    const setAppContext = Effect.fn("Connectors.setAppContext")(function* (
      viewId: ConnectorAppViewId,
      context: ConnectorAppContext,
    ) {
      return yield* answered(
        connection.call((client) => client["connectorApp.setContext"]({ viewId, context })),
      );
    });

    /** A new connector's id, minted here so the request can be sent again as it stands. */
    const newConnectorId = random
      .randomBytes(12)
      .pipe(
        Effect.map((bytes) =>
          ConnectorId.make(
            `conn_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`,
          ),
        ),
      );

    const t3Code: T3CodeCalls = {
      find: answered(connection.call((client) => client["t3code.find"]())).pipe(
        Effect.withSpan("Connectors.t3Code.find"),
      ),
      check: Effect.fn("Connectors.t3Code.check")(function* (address: T3CodeAddress) {
        return yield* answered(connection.call((client) => client["t3code.check"]({ address })));
      }),
      connect: Effect.fn("Connectors.t3Code.connect")(function* (target: T3CodeTarget) {
        const id = yield* newConnectorId;
        return yield* settled(
          connection
            .call((client) => client["t3code.connect"]({ id, target }))
            .pipe(
              Effect.tap((connected) =>
                connected._tag === "connected" ? show(connected.connector) : Effect.void,
              ),
            ),
        );
      }),
    };

    return Connectors.of({
      state: connectors.drawn,
      saving: connectors.unsaved,
      prompts,
      listing,
      renderPrompt,
      update,
      remove,
      setBots,
      beginSignIn,
      completeSignIn,
      openApp,
      callAppTool,
      readAppResource,
      setAppContext,
      t3Code,
    });
  }),
);
