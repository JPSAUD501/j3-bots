// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserHostError,
  type BrowserLoginOffer,
  type BrowserTabRef,
  Conflict,
  type DeviceId,
  type LoginAccount,
  type LoginOfferMatch,
  type OfferLeak,
  type LoginSaveOutcome,
  NotFound,
  type PersonFillOutcome,
  type PersonSignInOutcome,
  type Secret,
  type SecretId,
  type SiteOrigin,
  accessAllows,
  loginMayGoTo,
  siteOriginOf,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { type PersonTab, TabAccess } from "../browser/TabAccess.ts";
import { PasswordCheckup } from "./PasswordCheckup.ts";
import { Secrets } from "./Secrets.ts";

// The person's own logins in a desktop's browser (decision 0114;
// `docs/architecture/server.md`, "The person's logins"). Saving one takes
// what the person sent from the tab's host, never from the page that asks:
// the desktop's window names the offer, and its page never holds the
// password. Filling one checks the tab's committed page against the login's
// origins and the bots on it, takes the tab for the person as their own use
// of it does, and has the host put the values in; nothing is sent. Signing
// in where a site asks over HTTP (decision 0162) checks the site the host
// says asks, and has the host answer it: no page holds the values.

export class PersonLogins extends Context.Service<
  PersonLogins,
  {
    /** `secrets.matchOffer`, for the person on `device`. */
    readonly matchOffer: (input: {
      readonly tab: BrowserTabRef;
      readonly offer: BrowserLoginOffer;
      readonly device: DeviceId;
    }) => Effect.Effect<LoginOfferMatch, Conflict | NotFound>;
    /** `secrets.checkOffer`, for the person on `device` (decision 0176). */
    readonly checkOffer: (input: {
      readonly tab: BrowserTabRef;
      readonly offer: BrowserLoginOffer;
      readonly device: DeviceId;
    }) => Effect.Effect<OfferLeak, Conflict | NotFound>;
    /** `secrets.saveFromTab`, for the person on `device`. */
    readonly saveFromTab: (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly offer: BrowserLoginOffer;
      readonly device: DeviceId;
    }) => Effect.Effect<
      { readonly outcome: LoginSaveOutcome; readonly secret: Secret },
      Conflict | NotFound
    >;
    /** `secrets.accountsForTab`, for the person on `device`. */
    readonly accountsForTab: (input: {
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) => Effect.Effect<ReadonlyArray<LoginAccount>, Conflict | NotFound>;
    /** `secrets.fillTab`, for the person on `device`. */
    readonly fillTab: (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) => Effect.Effect<PersonFillOutcome, Conflict | NotFound>;
    /** `secrets.signInTab`, for the person on `device`. */
    readonly signInTab: (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) => Effect.Effect<PersonSignInOutcome, Conflict | NotFound>;
  }
>()("@j3-bots/server/secrets/PersonLogins") {}

/** The page's origin as a login is saved for it, or why a login is not filled there. */
const pageOrigin = (
  url: string,
): { readonly origin: SiteOrigin } | { readonly refused: "origin" | "insecure" } => {
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:"))
    return { refused: "origin" };
  // Plain `http:` only on the computer that loads the page, as for a bot's fill.
  if (!loginMayGoTo(parsed)) return { refused: "insecure" };
  return Option.match(siteOriginOf(parsed.origin), {
    onNone: () => ({ refused: "origin" }) as const,
    onSome: (origin) => ({ origin }),
  });
};

/** A host's failure, as the person's request sees it: the tab or offer gone, or the browser. */
const fromHost = (error: BrowserHostError) =>
  error.reason === "no-tab" || error.reason === "invalid-target"
    ? new NotFound({ resource: "browser-tab" })
    : new Conflict({ reason: "browser-unavailable" });

export const layer = Layer.effect(
  PersonLogins,
  Effect.gen(function* () {
    const secrets = yield* Secrets;
    const tabs = yield* TabAccess;
    const checkup = yield* PasswordCheckup;

    const personTab = (
      tab: BrowserTabRef,
      device: DeviceId,
      needs: "logins" | "siteSignIns" = "logins",
    ) =>
      Effect.flatMap(
        tabs.personTab(tab, device, needs),
        Option.match({
          onNone: () => Effect.fail(new NotFound({ resource: "browser-tab" })),
          onSome: (found: PersonTab) => Effect.succeed(found),
        }),
      );

    const matchOffer = Effect.fn("PersonLogins.matchOffer")(function* (input: {
      readonly tab: BrowserTabRef;
      readonly offer: BrowserLoginOffer;
      readonly device: DeviceId;
    }) {
      const { host } = yield* personTab(input.tab, input.device);
      // Read, not taken: the offer stays for the person to answer. Compared, then dropped.
      const read = yield* host
        .readLogin({ tab: input.tab, offer: input.offer })
        .pipe(Effect.mapError(fromHost));
      const page = pageOrigin(read.origin);
      if ("refused" in page) return yield* new NotFound({ resource: "browser-tab" });
      const [match] = yield* secrets.matchLogins([
        { origin: page.origin, username: read.username, password: read.password },
      ]);
      return match?._tag ?? "new";
    });

    const checkOffer = Effect.fn("PersonLogins.checkOffer")(function* (input: {
      readonly tab: BrowserTabRef;
      readonly offer: BrowserLoginOffer;
      readonly device: DeviceId;
    }) {
      const { host } = yield* personTab(input.tab, input.device);
      // Read, not taken, as for the comparison: the offer stays for the person to answer.
      const read = yield* host
        .readLogin({ tab: input.tab, offer: input.offer })
        .pipe(Effect.mapError(fromHost));
      const page = pageOrigin(read.origin);
      if ("refused" in page) return yield* new NotFound({ resource: "browser-tab" });
      // The login saved already with this password keeps the answer, as the checkup's would.
      const [match] = yield* secrets.matchLogins([
        { origin: page.origin, username: read.username, password: read.password },
      ]);
      return yield* checkup.checkPassword({
        password: read.password,
        savedAs: match?._tag === "same" ? match.id : null,
      });
    });

    const saveFromTab = Effect.fn("PersonLogins.saveFromTab")(function* (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly offer: BrowserLoginOffer;
      readonly device: DeviceId;
    }) {
      const { host } = yield* personTab(input.tab, input.device);
      // A retry of a save that was answered finds it saved: the offer it took is gone.
      const saved = (yield* secrets.list).find((secret) => secret.id === input.id);
      if (saved !== undefined) return { outcome: "unchanged" as const, secret: saved };
      const taken = yield* host
        .takeLogin({ tab: input.tab, offer: input.offer })
        .pipe(Effect.mapError(fromHost));
      // A host's origin is checked as a page's is: no login is kept for one it may not be filled on.
      const page = pageOrigin(taken.origin);
      if ("refused" in page) return yield* new NotFound({ resource: "browser-tab" });
      return yield* secrets
        .keepForPerson({
          id: input.id,
          origin: page.origin,
          username: taken.username,
          password: taken.password,
        })
        .pipe(Effect.catchTag("Invalid", () => Effect.die("A kept login had a one-time code.")));
    });

    const accountsForTab = Effect.fn("PersonLogins.accountsForTab")(function* (input: {
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) {
      const { page } = yield* personTab(input.tab, input.device);
      // The logins `secrets.fillTab` would fill on the committed page, and no other site's.
      const at = pageOrigin(page.url);
      if ("refused" in at || page.loadError !== null) return [];
      return yield* secrets.personAccounts(at.origin);
    });

    const fillTab = Effect.fn("PersonLogins.fillTab")(function* (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) {
      const { host, page, onIt } = yield* personTab(input.tab, input.device);
      // Its values are opened only once the page is one it may be filled on, as a bot's fill does.
      const listed = (yield* secrets.list).find((secret) => secret.id === input.id);
      if (listed === undefined || !listed.forYou || listed.kind._tag !== "login")
        return yield* new NotFound({ resource: "secret" });
      if (page.loading) return { _tag: "refused", reason: "loading" } satisfies PersonFillOutcome;
      const at = pageOrigin(page.url);
      if ("refused" in at)
        return { _tag: "refused", reason: at.refused } satisfies PersonFillOutcome;
      if (page.loadError !== null || !listed.kind.origins.includes(at.origin))
        return { _tag: "refused", reason: "origin" } satisfies PersonFillOutcome;
      // A bot on the tab can read the page, the password in its field with it.
      if (onIt.some((botId) => !accessAllows(listed.access, botId)))
        return { _tag: "refused", reason: "bots" } satisfies PersonFillOutcome;
      // The person takes the tab, as their own input does: a bot's action there waits.
      if (!(yield* tabs.personUses(input.tab, input.device)))
        return { _tag: "refused", reason: "held" } satisfies PersonFillOutcome;
      // Read with its values: a login changed meanwhile must still be for the person and this page.
      const login = yield* secrets.forPerson(input.id);
      if (login.secret.kind._tag !== "login" || !login.secret.kind.origins.includes(at.origin))
        return { _tag: "refused", reason: "origin" } satisfies PersonFillOutcome;
      if (onIt.some((botId) => !accessAllows(login.secret.access, botId)))
        return { _tag: "refused", reason: "bots" } satisfies PersonFillOutcome;
      const result = yield* host
        .fillLogin({
          tab: input.tab,
          url: page.url,
          username: login.username,
          password: login.password,
        })
        .pipe(Effect.mapError(fromHost));
      yield* Effect.logInfo(
        result._tag === "filled" ? "A login was filled for the person" : "A login was not filled",
      ).pipe(
        Effect.annotateLogs({
          secretId: input.id,
          ...(result._tag === "filled" ? { fields: result.fields } : { reason: result.reason }),
        }),
      );
      return result satisfies PersonFillOutcome;
    });

    const signInTab = Effect.fn("PersonLogins.signInTab")(function* (input: {
      readonly id: SecretId;
      readonly tab: BrowserTabRef;
      readonly device: DeviceId;
    }) {
      const { host } = yield* personTab(input.tab, input.device, "siteSignIns");
      const listed = (yield* secrets.list).find((secret) => secret.id === input.id);
      if (listed === undefined || !listed.forYou || listed.kind._tag !== "login")
        return yield* new NotFound({ resource: "secret" });
      const asked = yield* host.signInAsked({ tab: input.tab }).pipe(Effect.mapError(fromHost));
      if (asked === null) return { _tag: "refused", reason: "gone" } satisfies PersonSignInOutcome;
      const at = pageOrigin(asked.origin);
      if ("refused" in at)
        return { _tag: "refused", reason: at.refused } satisfies PersonSignInOutcome;
      if (!listed.kind.origins.includes(at.origin))
        return { _tag: "refused", reason: "origin" } satisfies PersonSignInOutcome;
      // No bot is checked: the values go to the site, not into a page a bot can read. Whatever
      // the site then lets the partition in with is the bots' too, as its cookies are.
      if (!(yield* tabs.personUses(input.tab, input.device)))
        return { _tag: "refused", reason: "held" } satisfies PersonSignInOutcome;
      const login = yield* secrets.forPerson(input.id);
      if (login.secret.kind._tag !== "login" || !login.secret.kind.origins.includes(at.origin))
        return { _tag: "refused", reason: "origin" } satisfies PersonSignInOutcome;
      const answered = yield* host
        .answerSignIn({
          tab: input.tab,
          origin: at.origin,
          username: login.username,
          password: login.password,
        })
        .pipe(Effect.mapError(fromHost));
      yield* Effect.logInfo(
        answered ? "A site was signed in to for the person" : "A site was not signed in to",
      ).pipe(Effect.annotateLogs({ secretId: input.id }));
      return answered
        ? ({ _tag: "signedIn" } satisfies PersonSignInOutcome)
        : ({ _tag: "refused", reason: "gone" } satisfies PersonSignInOutcome);
    });

    return PersonLogins.of({
      matchOffer,
      checkOffer,
      saveFromTab,
      accountsForTab,
      fillTab,
      signInTab,
    });
  }),
);
