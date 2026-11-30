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
  cardLabel,
  loginMayGoTo,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { type PersonTab, TabAccess } from "../browser/TabAccess.ts";
import { Secrets } from "./Secrets.ts";

// The person's own addresses and cards in a desktop's browser (decisions
// 0144 and 0146; `docs/architecture/server.md`, "The person's addresses and
// cards"). Saving one takes what the person sent from the tab's host, never
// from the page that asks: the desktop's window names the offer, and its page
// never holds the values. Filling one checks the tab's committed page and the
// bots on it; for a card, has the person confirm it on the computer and
// checks all of it again after their answer; takes the tab for the person as
// their own use of it does, and has the host fill the form the person asked
// from; nothing is sent. An address or a card is for every site, so no
// origin of its own is checked: the person picks it on the page.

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

/** Why an address or a card is not filled on the page at `url`, or null when it may be. */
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

    /** The person's tab, whose host fills forms with `kind`, and with an address at least. */
    const personTab = (tab: BrowserTabRef, device: DeviceId, kind: FormKind = "address") =>
      Effect.flatMap(
        tabs.personTab(tab, device, kind === "card" ? "cards" : "forms"),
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
      const { page } = yield* personTab(input.tab, input.device, input.kind);
      // The addresses or cards `secrets.fillFormTab` would fill on the committed page.
      if (page.loadError !== null || pageRefusal(page.url) !== null) return [];
      return yield* secrets.personForms(input.kind);
    });

    /**
     * The tab, its committed page and the saved values, when the person may
     * have them filled there now; or why not.
     */
    const fillable = Effect.fn("PersonForms.fillable")(function* (
      input: { readonly id: SecretId; readonly tab: BrowserTabRef; readonly device: DeviceId },
      kind: FormKind,
    ) {
      const { host, page, onIt } = yield* personTab(input.tab, input.device, kind);
      if (page.loading) return { _tag: "refused", reason: "loading" } as const;
      const refusal = page.loadError !== null ? "origin" : pageRefusal(page.url);
      if (refusal !== null) return { _tag: "refused", reason: refusal } as const;
      // Its values are opened only once the page is one it may be filled on, and read
      // each time: one changed meanwhile must still be for the person and these bots.
      const opened = yield* secrets.formValues(input.id);
      if (!opened.secret.forYou || opened.values._tag !== kind)
        return yield* new NotFound({ resource: "secret" });
      // A bot on the tab can read the page, the values in its fields with it.
      if (onIt.some((botId) => !accessAllows(opened.secret.access, botId)))
        return { _tag: "refused", reason: "bots" } as const;
      return { _tag: "fillable", host, url: page.url, values: opened.values } as const;
    });

    const fillTab = Effect.fn("PersonForms.fillTab")(function* (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) {
      const listed = (yield* secrets.list).find((secret) => secret.id === input.id);
      const kind = listed?.kind._tag;
      if (listed === undefined || !listed.forYou || (kind !== "address" && kind !== "card"))
        return yield* new NotFound({ resource: "secret" });
      const first = yield* fillable(input, kind);
      if (first._tag === "refused") return first satisfies PersonFormOutcome;
      if (first.values._tag === "card") {
        // Asked on the computer first, as a browser asks before it fills a card. The person
        // may take as long as they like, so everything below is checked after their yes.
        const answer = yield* first.host
          .confirmCard({ tab: input.tab, label: cardLabel(Redacted.value(first.values.card)) })
          .pipe(Effect.mapError(fromHost));
        if (answer._tag === "refused") return answer satisfies PersonFormOutcome;
      }
      // The person takes the tab, as their own input does: a bot's action there waits.
      if (!(yield* tabs.personUses(input.tab, input.device)))
        return { _tag: "refused", reason: "held" } satisfies PersonFormOutcome;
      const now = yield* fillable(input, kind);
      if (now._tag === "refused") return now satisfies PersonFormOutcome;
      const result = yield* now.host
        .autofill({ tab: input.tab, url: now.url, values: now.values })
        .pipe(Effect.mapError(fromHost));
      yield* Effect.logInfo(
        result._tag === "filled"
          ? "A form was filled for the person"
          : "A form was not filled for the person",
      ).pipe(
        Effect.annotateLogs({
          secretId: input.id,
          kind,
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
      return yield* secrets.matchForm(read.values);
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
      // An address or a card sent where none is filled is not kept either.
      if (pageRefusal(taken.origin) !== null)
        return yield* new NotFound({ resource: "browser-tab" });
      return yield* secrets.keepFormForPerson({ id: input.id, values: taken.values });
    });

    return PersonForms.of({ entriesForTab, fillTab, matchOffer, saveFromTab });
  }),
);
