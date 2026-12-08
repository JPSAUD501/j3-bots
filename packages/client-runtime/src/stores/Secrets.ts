// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AutofillEntry,
  type BrowserFormOffer,
  type FormKind,
  type FormOfferMatch,
  type FormSaveOutcome,
  type PersonFormOutcome,
  type AddressesImported,
  type SavedAddress,
  type SavedCard,
  type BrowserLoginOffer,
  type BrowserTabRef,
  type CheckupReport,
  type CommandError,
  type EntryId,
  type LoginCandidate,
  type LoginMatch,
  type LoginAccount,
  type LoginOfferMatch,
  type LoginSaveOutcome,
  type OfferLeak,
  type PersonFillOutcome,
  type PersonSignInOutcome,
  type Secret,
  type SecretAccess,
  type SecretChanges,
  type SecretDraft,
  type SecretField,
  type SecretId,
  type SecretName,
  type SecretRequestFieldId,
  type SecretsStatus,
  type TotpPreview,
} from "@j3-bots/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import { Connection, type J3RpcClient, type NotPaired } from "../connection/Connection.ts";
import { Cell, type Readable } from "../Store.ts";
import { Roster } from "./Roster.ts";
import { latestRead } from "./Settings.ts";
import { newSecretId } from "./secretId.ts";

/**
 * The operator's secrets as this client shows them: `loading` until the
 * server first tells their state. `secrets` are the saved ones, without
 * their values, while the state is `ready`; null while they are read and
 * whenever it is not. `listFailure`: why they could not be read, as when
 * the file is damaged; null otherwise. `stale`: the connection dropped, and
 * what shows is what the server last told.
 */
export type SecretsView =
  | { readonly _tag: "loading" }
  | {
      readonly _tag: "ready";
      readonly status: SecretsStatus;
      readonly secrets: ReadonlyArray<Secret> | null;
      readonly listFailure: SecretsFailure | null;
      readonly stale: boolean;
    };

/** Why a request about secrets did not take effect. */
export type SecretsFailure =
  /** The server refused it, with its reason: a name taken, a one-time code setup it can't read. */
  | { readonly _tag: "refused"; readonly error: CommandError }
  | { readonly _tag: "not-paired" }
  /** The server failed unexpectedly. Its cause is in the server's log. */
  | { readonly _tag: "unexpected" };

export type SecretsResult<A = void> =
  | { readonly _tag: "done"; readonly value: A }
  | { readonly _tag: "failed"; readonly failure: SecretsFailure };

/**
 * A secret to add: its name, its values, the bots that may use it, and,
 * for a login or an address, whether it is for the person too (decisions
 * 0114 and 0144).
 */
export interface NewSecret {
  readonly name: SecretName;
  readonly draft: SecretDraft;
  readonly access: SecretAccess;
  readonly forYou?: boolean | undefined;
}

/**
 * The values the operator typed into a bot's ask for several (`values`), each
 * by its field, with the name the card saves it under.
 */
export interface AskedValues {
  readonly request: EntryId;
  readonly access: SecretAccess;
  readonly values: ReadonlyArray<{
    readonly field: SecretRequestFieldId;
    readonly name: SecretName;
    readonly value: Redacted.Redacted<string>;
  }>;
}

/**
 * The operator's secrets, on the server: their state, followed, and the list,
 * read again whenever the revision moves while they are `ready`. Every value
 * goes to the server, and comes back, as a `Redacted`, and none is kept here:
 * a revealed value or a code is the caller's to show and let go of.
 *
 * Every request may run again on a new socket when the one it went out on
 * drops (`Connection.call`), which the server's requests take: a secret is
 * added under an id this client chose, once.
 */
export class Secrets extends Context.Service<
  Secrets,
  {
    readonly view: Readable<SecretsView>;
    /** Adds a secret; with `request`, it answers that bot's ask for it. */
    readonly add: (
      secret: NewSecret,
      request: EntryId | null,
    ) => Effect.Effect<SecretsResult<Secret>>;
    /** Answers a bot's ask for several values, each added as a single value. */
    readonly addFromAsk: (
      asked: AskedValues,
    ) => Effect.Effect<SecretsResult<ReadonlyArray<Secret>>>;
    readonly update: (id: SecretId, changes: SecretChanges) => Effect.Effect<SecretsResult<Secret>>;
    readonly remove: (id: SecretId) => Effect.Effect<SecretsResult>;
    readonly setAccess: (
      id: SecretId,
      access: SecretAccess,
    ) => Effect.Effect<SecretsResult<Secret>>;
    /** Whether the person's own browser fills the login for them (decision 0114). */
    readonly setForYou: (id: SecretId, forYou: boolean) => Effect.Effect<SecretsResult<Secret>>;
    /** One value of a secret, which the server records as shown on this device. */
    readonly reveal: (
      id: SecretId,
      field: SecretField,
    ) => Effect.Effect<SecretsResult<Redacted.Redacted<string>>>;
    readonly totpPreview: (id: SecretId) => Effect.Effect<SecretsResult<TotpPreview>>;
    /**
     * How each of `logins` stands against the saved logins, compared on the
     * server, which shows no value for it; `null` from a server that does not
     * compare them (`loginMatches`).
     */
    readonly matchLogins: (
      logins: ReadonlyArray<LoginCandidate>,
    ) => Effect.Effect<SecretsResult<ReadonlyArray<LoginMatch> | null>>;
    /**
     * How the login the app offers to save as `offer` stands against the
     * saved ones, compared on the server (decision 0114): the offer stays.
     */
    readonly matchOffer: (
      tab: BrowserTabRef,
      offer: BrowserLoginOffer,
    ) => Effect.Effect<SecretsResult<LoginOfferMatch>>;
    /**
     * Whether the password of the login the app offers to save as `offer`
     * was found in a data breach, checked on the server (decision 0176): the
     * offer stays.
     */
    readonly checkOffer: (
      tab: BrowserTabRef,
      offer: BrowserLoginOffer,
    ) => Effect.Effect<SecretsResult<OfferLeak>>;
    /** Password Checkup as the server knows it now, asking nothing over the network (decision 0176). */
    readonly checkup: Effect.Effect<SecretsResult<CheckupReport>>;
    /** Password Checkup with every login checked for leaks now (decision 0176). */
    readonly runCheckup: Effect.Effect<SecretsResult<CheckupReport>>;
    /**
     * Saves the login the person sent in a tab of this desktop's browser,
     * which the app offered as `offer` (decision 0114): the server takes its
     * values from the app, never from here.
     */
    readonly saveFromTab: (
      tab: BrowserTabRef,
      offer: BrowserLoginOffer,
    ) => Effect.Effect<
      SecretsResult<{ readonly outcome: LoginSaveOutcome; readonly secret: Secret }>
    >;
    /**
     * The person's logins on the page of a tab of this desktop's browser, by
     * their user names (decision 0114): never a password.
     */
    readonly accountsForTab: (
      tab: BrowserTabRef,
    ) => Effect.Effect<SecretsResult<ReadonlyArray<LoginAccount>>>;
    /** Fills a login for the person into a tab of this desktop's browser (decision 0114). */
    readonly fillTab: (
      tab: BrowserTabRef,
      id: SecretId,
    ) => Effect.Effect<SecretsResult<PersonFillOutcome>>;
    /**
     * Signs in for the person with a saved login where a site asks over HTTP
     * in a tab of this desktop's browser (decision 0162).
     */
    readonly signInTab: (
      tab: BrowserTabRef,
      id: SecretId,
    ) => Effect.Effect<SecretsResult<PersonSignInOutcome>>;
    /** An address's values, which the server records as shown on this device (decision 0144). */
    readonly revealAddress: (id: SecretId) => Effect.Effect<SecretsResult<SavedAddress>>;
    /** A card's values, which the server records as shown on this device (decision 0146). */
    readonly revealCard: (id: SecretId) => Effect.Effect<SecretsResult<SavedCard>>;
    /**
     * The person's saved addresses or cards a form of `kind` on a tab of this
     * desktop's browser can take, each by a line of its values (decision 0144).
     */
    readonly autofillForTab: (
      tab: BrowserTabRef,
      kind: FormKind,
    ) => Effect.Effect<SecretsResult<ReadonlyArray<AutofillEntry>>>;
    /** Fills a saved address or card for the person into the form they asked from (decisions 0144, 0146). */
    readonly fillFormTab: (
      tab: BrowserTabRef,
      id: SecretId,
    ) => Effect.Effect<SecretsResult<PersonFormOutcome>>;
    /** How the address or card the app offers to save as `offer` stands against the saved ones. */
    readonly matchFormOffer: (
      tab: BrowserTabRef,
      offer: BrowserFormOffer,
    ) => Effect.Effect<SecretsResult<FormOfferMatch>>;
    /** Saves the address or card the person sent in a tab, which the app offered as `offer`. */
    readonly saveFormFromTab: (
      tab: BrowserTabRef,
      offer: BrowserFormOffer,
    ) => Effect.Effect<
      SecretsResult<{ readonly outcome: FormSaveOutcome; readonly secret: Secret }>
    >;
    /** Saves addresses brought in from another browser, for the person (decision 0144). */
    readonly importAddresses: (
      addresses: ReadonlyArray<SavedAddress>,
    ) => Effect.Effect<SecretsResult<AddressesImported>>;
    /** Saves cards brought in from another browser, for the person (decision 0146). */
    readonly importCards: (
      cards: ReadonlyArray<SavedCard>,
    ) => Effect.Effect<SecretsResult<AddressesImported>>;
  }
>()("@j3-bots/client-runtime/stores/Secrets") {}

/** The result of a request, for a UI that shows outcomes rather than causes. */
const secretsResult = <A>(exit: Exit.Exit<A, CommandError | NotPaired>): SecretsResult<A> => {
  if (Exit.isSuccess(exit)) return { _tag: "done", value: exit.value };
  const error = Cause.findErrorOption(exit.cause);
  if (error._tag === "None") return { _tag: "failed", failure: { _tag: "unexpected" } };
  return {
    _tag: "failed",
    failure:
      error.value._tag === "NotPaired"
        ? { _tag: "not-paired" }
        : { _tag: "refused", error: error.value },
  };
};

export const layer = Layer.effect(
  Secrets,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const roster = yield* Roster;
    const random = yield* SecureRandom.SecureRandom;
    const view = new Cell<SecretsView>({ _tag: "loading" });

    const showSecrets = latestRead(
      (listed: {
        readonly secrets: ReadonlyArray<Secret> | null;
        readonly listFailure: SecretsFailure | null;
      }) =>
        view.update((current) => (current._tag === "ready" ? { ...current, ...listed } : current)),
    );
    const notListed = { secrets: null, listFailure: null };
    const refused = (error: CommandError) =>
      Effect.succeed({ secrets: null, listFailure: { _tag: "refused", error } as const });

    /** Follows the secrets' state on one socket, reading the list whenever it may have changed. */
    const follow = (client: J3RpcClient) => {
      let listed: number | null = null;
      return client["secrets.status"]().pipe(
        Stream.runForEach((status) =>
          Effect.gen(function* () {
            view.update((current) => {
              const kept = current._tag === "ready" && status.state === "ready";
              return {
                _tag: "ready",
                status,
                secrets: kept ? current.secrets : null,
                listFailure: kept ? current.listFailure : null,
                stale: false,
              };
            });
            if (status.state !== "ready") {
              listed = null;
              return yield* showSecrets(Effect.succeed(notListed));
            }
            if (listed === status.revision) return;
            listed = status.revision;
            // Addresses and cards only from a server that keeps them: an older one takes no payload.
            const withAddresses = yield* roster.addressesOn(client);
            const withCards = yield* roster.cardsOn(client);
            yield* showSecrets(
              client["secrets.list"](
                withAddresses || withCards
                  ? {
                      ...(withAddresses ? { withAddresses } : {}),
                      ...(withCards ? { withCards } : {}),
                    }
                  : undefined,
              ).pipe(
                Effect.map((secrets) => ({ secrets, listFailure: null })),
                Effect.catchTags({
                  // No longer ready before the list came back: the next status says so.
                  Conflict: (error) =>
                    error.reason === "secrets-unavailable"
                      ? Effect.succeed(notListed)
                      : refused(error),
                  NotFound: refused,
                  Invalid: refused,
                }),
                Effect.catchDefect(() =>
                  Effect.succeed({ secrets: null, listFailure: { _tag: "unexpected" } as const }),
                ),
              ),
            );
          }),
        ),
      );
    };

    yield* connection
      .eachSession((client) =>
        follow(client).pipe(
          Effect.andThen(Effect.never),
          Effect.ensuring(
            Effect.sync(() =>
              view.update((current) =>
                current._tag === "ready" && !current.stale ? { ...current, stale: true } : current,
              ),
            ),
          ),
        ),
      )
      .pipe(Effect.forkScoped);

    const request = <A>(
      use: (client: J3RpcClient) => Effect.Effect<A, CommandError | RpcClientError>,
    ): Effect.Effect<SecretsResult<A>> =>
      connection.call(use).pipe(Effect.exit, Effect.map(secretsResult));

    const newId = newSecretId(random);

    return Secrets.of({
      view,
      add: Effect.fn("Secrets.add")(function* (secret: NewSecret, entry: EntryId | null) {
        const id = yield* newId;
        return yield* request((client) =>
          client["secrets.add"]({
            id,
            name: secret.name,
            draft: secret.draft,
            access: secret.access,
            forYou: secret.forYou === true,
            request: entry,
          }),
        );
      }),
      addFromAsk: Effect.fn("Secrets.addFromAsk")(function* (asked: AskedValues) {
        const values = yield* Effect.forEach(asked.values, ({ field, value }) =>
          Effect.map(newId, (id) => ({ field, id, value })),
        );
        return yield* request((client) =>
          client["secrets.addFromAsk"]({ request: asked.request, access: asked.access, values }),
        );
      }),
      update: Effect.fn("Secrets.update")(function* (id: SecretId, changes: SecretChanges) {
        return yield* request((client) => client["secrets.update"]({ id, changes }));
      }),
      remove: Effect.fn("Secrets.remove")(function* (id: SecretId) {
        return yield* request((client) => client["secrets.delete"]({ id }));
      }),
      setAccess: Effect.fn("Secrets.setAccess")(function* (id: SecretId, access: SecretAccess) {
        return yield* request((client) => client["secrets.setAccess"]({ id, access }));
      }),
      setForYou: Effect.fn("Secrets.setForYou")(function* (id: SecretId, forYou: boolean) {
        return yield* request((client) => client["secrets.setForYou"]({ id, forYou }));
      }),
      reveal: Effect.fn("Secrets.reveal")(function* (id: SecretId, field: SecretField) {
        return yield* request((client) => client["secrets.reveal"]({ id, field }));
      }),
      totpPreview: Effect.fn("Secrets.totpPreview")(function* (id: SecretId) {
        return yield* request((client) => client["secrets.totpPreview"]({ id }));
      }),
      matchLogins: Effect.fn("Secrets.matchLogins")(function* (
        logins: ReadonlyArray<LoginCandidate>,
      ) {
        return yield* request((client) =>
          Effect.flatMap(roster.loginMatchesOn(client), (served) =>
            served ? client["secrets.matchLogins"]({ logins }) : Effect.succeed(null),
          ),
        );
      }),
      matchOffer: Effect.fn("Secrets.matchOffer")(function* (
        tab: BrowserTabRef,
        offer: BrowserLoginOffer,
      ) {
        return yield* request((client) => client["secrets.matchOffer"]({ tab, offer }));
      }),
      checkOffer: Effect.fn("Secrets.checkOffer")(function* (
        tab: BrowserTabRef,
        offer: BrowserLoginOffer,
      ) {
        return yield* request((client) => client["secrets.checkOffer"]({ tab, offer }));
      }),
      checkup: request((client) => client["secrets.checkup"]()),
      runCheckup: request((client) => client["secrets.runCheckup"]()),
      saveFromTab: Effect.fn("Secrets.saveFromTab")(function* (
        tab: BrowserTabRef,
        offer: BrowserLoginOffer,
      ) {
        const id = yield* newId;
        return yield* request((client) => client["secrets.saveFromTab"]({ id, tab, offer }));
      }),
      accountsForTab: Effect.fn("Secrets.accountsForTab")(function* (tab: BrowserTabRef) {
        return yield* request((client) => client["secrets.accountsForTab"]({ tab }));
      }),
      fillTab: Effect.fn("Secrets.fillTab")(function* (tab: BrowserTabRef, id: SecretId) {
        return yield* request((client) => client["secrets.fillTab"]({ id, tab }));
      }),
      signInTab: Effect.fn("Secrets.signInTab")(function* (tab: BrowserTabRef, id: SecretId) {
        return yield* request((client) => client["secrets.signInTab"]({ id, tab }));
      }),
      revealAddress: Effect.fn("Secrets.revealAddress")(function* (id: SecretId) {
        return yield* request((client) => client["secrets.revealAddress"]({ id }));
      }),
      revealCard: Effect.fn("Secrets.revealCard")(function* (id: SecretId) {
        return yield* request((client) => client["secrets.revealCard"]({ id }));
      }),
      autofillForTab: Effect.fn("Secrets.autofillForTab")(function* (
        tab: BrowserTabRef,
        kind: FormKind,
      ) {
        return yield* request((client) => client["secrets.autofillForTab"]({ tab, kind }));
      }),
      fillFormTab: Effect.fn("Secrets.fillFormTab")(function* (tab: BrowserTabRef, id: SecretId) {
        return yield* request((client) => client["secrets.fillFormTab"]({ id, tab }));
      }),
      matchFormOffer: Effect.fn("Secrets.matchFormOffer")(function* (
        tab: BrowserTabRef,
        offer: BrowserFormOffer,
      ) {
        return yield* request((client) => client["secrets.matchFormOffer"]({ tab, offer }));
      }),
      saveFormFromTab: Effect.fn("Secrets.saveFormFromTab")(function* (
        tab: BrowserTabRef,
        offer: BrowserFormOffer,
      ) {
        const id = yield* newId;
        return yield* request((client) => client["secrets.saveFormFromTab"]({ id, tab, offer }));
      }),
      importAddresses: Effect.fn("Secrets.importAddresses")(function* (
        addresses: ReadonlyArray<SavedAddress>,
      ) {
        const imported = yield* Effect.forEach(addresses, (address) =>
          Effect.map(newId, (id) => ({ id, address })),
        );
        return yield* request((client) =>
          client["secrets.importAddresses"]({ addresses: imported }),
        );
      }),
      importCards: Effect.fn("Secrets.importCards")(function* (cards: ReadonlyArray<SavedCard>) {
        const imported = yield* Effect.forEach(cards, (card) =>
          Effect.map(newId, (id) => ({ id, card })),
        );
        return yield* request((client) => client["secrets.importCards"]({ cards: imported }));
      }),
    });
  }),
);
