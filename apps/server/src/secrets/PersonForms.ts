// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AutofillEntry,
  type BrowserFormOffer,
  type BrowserHostError,
  type BrowserTabRef,
  Conflict,
  type DeviceId,
  type FormKind,
  type FormOfferMatch,
  type FormSaveOutcome,
  NotFound,
  type PersonFormOutcome,
  type Secret,
  type SecretId,
  accessAllows,
  loginMayGoTo,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { type PersonTab, TabAccess } from "../browser/TabAccess.ts";
import { Secrets } from "./Secrets.ts";

// The person's own addresses in a desktop's browser (decision 0144;
// `docs/architecture/server.md`, "The person's addresses"). Saving one takes
// what the person sent from the tab's host, never from the page that asks:
// the desktop's window names the offer, and its page never holds the values.
// Filling one checks the tab's committed page and the bots on it, takes the
// tab for the person as their own use of it does, and has the host fill the
// form the person asked from; nothing is sent. An address is for every site,
// so no origin of its own is checked: the person picks it on the page.

export class PersonForms extends Context.Service<
  PersonForms,
  {
    /** `secrets.autofillForTab`, for the person on `device`. */
    readonly entriesForTab: (input: {
      readonly tab: BrowserTabRef;
      readonly kind: FormKind;
      readonly device: DeviceId;
    }) => Effect.Effect<ReadonlyArray<AutofillEntry>, Conflict | NotFound>;
    /** `secrets.fillFormTab`, for the person on `device`. */
    readonly fillTab: (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) => Effect.Effect<PersonFormOutcome, Conflict | NotFound>;
    /** `secrets.matchFormOffer`, for the person on `device`. */
    readonly matchOffer: (input: {
      readonly tab: BrowserTabRef;
      readonly offer: BrowserFormOffer;
      readonly device: DeviceId;
    }) => Effect.Effect<FormOfferMatch, Conflict | NotFound>;
    /** `secrets.saveFormFromTab`, for the person on `device`. */
    readonly saveFromTab: (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly offer: BrowserFormOffer;
      readonly device: DeviceId;
    }) => Effect.Effect<
      { readonly outcome: FormSaveOutcome; readonly secret: Secret },
      Conflict | NotFound
    >;
  }
>()("@j3-bots/server/secrets/PersonForms") {}

/** Why an address is not filled on the page at `url`, or null when it may be. */
const pageRefusal = (url: string): "origin" | "insecure" | null => {
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:"))
    return "origin";
  // Plain `http:` only on the computer that loads the page, as for a login.
  return loginMayGoTo(parsed) ? null : "insecure";
};

/** A host's failure, as the person's request sees it: the tab or offer gone, or the browser. */
const fromHost = (error: BrowserHostError) =>
  error.reason === "no-tab" || error.reason === "invalid-target"
    ? new NotFound({ resource: "browser-tab" })
    : new Conflict({ reason: "browser-unavailable" });

export const layer = Layer.effect(
  PersonForms,
  Effect.gen(function* () {
    const secrets = yield* Secrets;
    const tabs = yield* TabAccess;

    const personTab = (tab: BrowserTabRef, device: DeviceId) =>
      Effect.flatMap(
        tabs.personTab(tab, device, "forms"),
        Option.match({
          onNone: () => Effect.fail(new NotFound({ resource: "browser-tab" })),
          onSome: (found: PersonTab) => Effect.succeed(found),
        }),
      );

    const entriesForTab = Effect.fn("PersonForms.entriesForTab")(function* (input: {
      readonly tab: BrowserTabRef;
      readonly kind: FormKind;
      readonly device: DeviceId;
    }) {
      const { page } = yield* personTab(input.tab, input.device);
      // The addresses `secrets.fillFormTab` would fill on the committed page.
      if (page.loadError !== null || pageRefusal(page.url) !== null) return [];
      return yield* secrets.personAddresses;
    });

    const fillTab = Effect.fn("PersonForms.fillTab")(function* (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) {
      const { host, page, onIt } = yield* personTab(input.tab, input.device);
      // Its values are opened only once the page is one it may be filled on.
      const listed = (yield* secrets.list).find((secret) => secret.id === input.id);
      if (listed === undefined || !listed.forYou || listed.kind._tag !== "address")
        return yield* new NotFound({ resource: "secret" });
      if (page.loading) return { _tag: "refused", reason: "loading" } satisfies PersonFormOutcome;
      const refusal = page.loadError !== null ? "origin" : pageRefusal(page.url);
      if (refusal !== null) return { _tag: "refused", reason: refusal } satisfies PersonFormOutcome;
      // A bot on the tab can read the page, the address in its fields with it.
      if (onIt.some((botId) => !accessAllows(listed.access, botId)))
        return { _tag: "refused", reason: "bots" } satisfies PersonFormOutcome;
      // The person takes the tab, as their own input does: a bot's action there waits.
      if (!(yield* tabs.personUses(input.tab, input.device)))
        return { _tag: "refused", reason: "held" } satisfies PersonFormOutcome;
      // Read with its values: one changed meanwhile must still be for the person and these bots.
      const opened = yield* secrets.addressValues(input.id);
      if (!opened.secret.forYou) return yield* new NotFound({ resource: "secret" });
      if (onIt.some((botId) => !accessAllows(opened.secret.access, botId)))
        return { _tag: "refused", reason: "bots" } satisfies PersonFormOutcome;
      const result = yield* host
        .autofill({
          tab: input.tab,
          url: page.url,
          values: { _tag: "address", address: opened.address },
        })
        .pipe(Effect.mapError(fromHost));
      yield* Effect.logInfo(
        result._tag === "filled"
          ? "An address was filled for the person"
          : "An address was not filled",
      ).pipe(
        Effect.annotateLogs({
          secretId: input.id,
          ...(result._tag === "filled" ? { fields: result.fields } : { reason: result.reason }),
        }),
      );
      return result satisfies PersonFormOutcome;
    });

    const matchOffer = Effect.fn("PersonForms.matchOffer")(function* (input: {
      readonly tab: BrowserTabRef;
      readonly offer: BrowserFormOffer;
      readonly device: DeviceId;
    }) {
      const { host } = yield* personTab(input.tab, input.device);
      // Read, not taken: the offer stays for the person to answer. Compared, then dropped.
      const read = yield* host
        .readForm({ tab: input.tab, offer: input.offer })
        .pipe(Effect.mapError(fromHost));
      if (pageRefusal(read.origin) !== null)
        return yield* new NotFound({ resource: "browser-tab" });
      return yield* secrets.matchAddress(read.values.address);
    });

    const saveFromTab = Effect.fn("PersonForms.saveFromTab")(function* (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly offer: BrowserFormOffer;
      readonly device: DeviceId;
    }) {
      const { host } = yield* personTab(input.tab, input.device);
      // A retry of a save that was answered finds it saved: the offer it took is gone.
      const saved = (yield* secrets.list).find((secret) => secret.id === input.id);
      if (saved !== undefined) return { outcome: "unchanged" as const, secret: saved };
      const taken = yield* host
        .takeForm({ tab: input.tab, offer: input.offer })
        .pipe(Effect.mapError(fromHost));
      // An address sent where none is filled is not kept either.
      if (pageRefusal(taken.origin) !== null)
        return yield* new NotFound({ resource: "browser-tab" });
      return yield* secrets.keepAddressForPerson({ id: input.id, address: taken.values.address });
    });

    return PersonForms.of({ entriesForTab, fillTab, matchOffer, saveFromTab });
  }),
);
