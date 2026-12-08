// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type CheckupReport,
  type Conflict,
  type LoginCheckup,
  type OfferLeak,
  type SecretId,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { getDomain } from "tldts";
import { SettingsStore } from "../settings/SettingsStore.ts";
import { hashOf, type HashPrefix, PwnedPasswords } from "./PwnedPasswords.ts";
import { type CheckupLogin, type LeakResult, Secrets } from "./Secrets.ts";
import { loadWeakCheck } from "./strength.ts";

// Password Checkup (decision 0176; `docs/architecture/server.md`, "Password
// Checkup"), as Chrome's: which logins have a password found in a data
// breach, a weak one, or one a login of another site has too. Weak and
// reused are worked out here, from the passwords, each time they are asked
// for; nothing about them is kept. Leaked asks Have I Been Pwned with the
// first five hex digits of each password's SHA-1, and keeps only the answer
// beside the login. It is checked when the person asks, when a login's
// password is saved or changed, and when they sign in with it, while the
// person keeps leak detection on (`Settings.passwordLeakDetection`, Chrome's
// "Warn you if passwords are exposed in a data breach"). Off, nothing goes
// to the service and no login shows a leak result.

/** How many ranges are asked at once while every login is checked. */
const RANGES_AT_ONCE = 4;

export class PasswordCheckup extends Context.Service<
  PasswordCheckup,
  {
    /** `secrets.checkup`: what is known now, asking nothing over the network. */
    readonly report: Effect.Effect<CheckupReport, Conflict>;
    /** `secrets.runCheckup`: every login checked for leaks now, while leak detection is on, then the report. */
    readonly run: Effect.Effect<CheckupReport, Conflict>;
    /**
     * Whether `password` was found in a breach; `unknown` when it was not
     * checked: leak detection is off, or the service could not be asked. The
     * login `savedAs` keeps the answer, while that is still its password.
     */
    readonly checkPassword: (input: {
      readonly password: Redacted.Redacted<string>;
      readonly savedAs: SecretId | null;
    }) => Effect.Effect<OfferLeak, Conflict>;
  }
>()("@j3-bots/server/secrets/PasswordCheckup") {}

/**
 * The site an origin is part of, as reuse counts sites: its registrable
 * domain, a public suffix's private names such as `github.io` apart, so
 * `accounts.example.com` and `shop.example.com` are one site; the host
 * itself where it has none, as an address or `localhost`.
 */
const siteOf = (origin: string): string => {
  const host = new URL(origin).hostname;
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
};

/**
 * Which of `logins` have a password that a login sharing none of their
 * sites has too: the same password on another site. Two accounts of one
 * site with one password are not reuse.
 */
const reusedAmong = (
  logins: ReadonlyArray<{
    readonly id: SecretId;
    readonly origins: ReadonlyArray<string>;
    readonly password: Redacted.Redacted<string>;
  }>,
): ReadonlySet<SecretId> => {
  const byPassword = new Map<string, Array<{ id: SecretId; sites: ReadonlySet<string> }>>();
  for (const login of logins) {
    const password = Redacted.value(login.password);
    const sites = new Set(login.origins.map(siteOf));
    const same = byPassword.get(password);
    if (same === undefined) byPassword.set(password, [{ id: login.id, sites }]);
    else same.push({ id: login.id, sites });
  }
  const reused = new Set<SecretId>();
  for (const same of byPassword.values()) {
    for (const login of same) {
      const elsewhere = same.some(
        (other) => other !== login && ![...other.sites].some((site) => login.sites.has(site)),
      );
      if (elsewhere) reused.add(login.id);
    }
  }
  return reused;
};

export const layer = Layer.effect(
  PasswordCheckup,
  Effect.gen(function* () {
    const secrets = yield* Secrets;
    const pwned = yield* PwnedPasswords;
    const settings = yield* SettingsStore;
    /** Whether the person lets passwords be checked against the service now. */
    const detecting = Effect.map(settings.get, (now) => now.passwordLeakDetection !== false);
    const weakCheck = yield* Effect.cached(loadWeakCheck);
    /** One check of many logins at a time: a save meanwhile waits for it. */
    const checking = Semaphore.makeUnsafe(1);
    /** Each login's weak verdict, while it is as it was when measured. */
    let measured = new Map<SecretId, { readonly at: number; readonly weak: boolean }>();

    const reportOf = Effect.fn("PasswordCheckup.reportOf")(function* (
      logins: ReadonlyArray<CheckupLogin>,
    ) {
      const isWeak = yield* weakCheck;
      // Off, what was found before is not shown either: no login counts as checked.
      const leaks = yield* detecting;
      const reused = reusedAmong(logins);
      const next = new Map<SecretId, { readonly at: number; readonly weak: boolean }>();
      const rows: Array<LoginCheckup> = [];
      for (const login of logins) {
        const at = DateTime.toEpochMillis(login.updatedAt);
        const known = measured.get(login.id);
        const weak =
          known !== undefined && known.at === at
            ? known.weak
            : isWeak(Redacted.value(login.password));
        next.set(login.id, { at, weak });
        rows.push({
          id: login.id,
          leak: leaks ? login.leak : null,
          weak,
          reused: reused.has(login.id),
        });
      }
      measured = next;
      return { logins: rows } satisfies CheckupReport;
    });

    const report = Effect.flatMap(secrets.checkupLogins, reportOf);

    /**
     * Checks `logins` for leaks, one range for each prefix their passwords'
     * hashes share, and keeps each answer. A range that could not be asked
     * keeps nothing for its logins: they stay unknown. How many could not be.
     */
    const checkLogins = Effect.fn("PasswordCheckup.checkLogins")(function* (
      logins: ReadonlyArray<CheckupLogin>,
    ) {
      const byPrefix = new Map<
        HashPrefix,
        Array<{ readonly login: CheckupLogin; readonly suffix: string }>
      >();
      for (const login of logins) {
        const { prefix, suffix } = hashOf(login.password);
        const same = byPrefix.get(prefix);
        if (same === undefined) byPrefix.set(prefix, [{ login, suffix }]);
        else same.push({ login, suffix });
      }
      const answers = yield* Effect.forEach(
        byPrefix,
        ([prefix, hashed]) =>
          pwned.range(prefix).pipe(
            Effect.flatMap((found) =>
              Effect.map(DateTime.now, (at) =>
                hashed.map(({ login, suffix }): LeakResult => ({
                  id: login.id,
                  password: login.password,
                  leaked: found.has(suffix),
                  at,
                })),
              ),
            ),
            Effect.option,
          ),
        { concurrency: RANGES_AT_ONCE },
      );
      const results = answers.flatMap((answer) => Option.getOrElse(answer, () => []));
      yield* secrets.recordLeaks(results);
      const unchecked = logins.length - results.length;
      yield* Effect.logInfo("Passwords were checked for leaks").pipe(
        Effect.annotateLogs({
          checked: results.length,
          leaked: results.filter((result) => result.leaked).length,
          unchecked,
        }),
      );
    });

    const run = checking.withPermit(
      Effect.gen(function* () {
        if (yield* detecting) yield* checkLogins(yield* secrets.checkupLogins);
        return yield* report;
      }),
    );

    const checkPassword = Effect.fn("PasswordCheckup.checkPassword")(function* (input: {
      readonly password: Redacted.Redacted<string>;
      readonly savedAs: SecretId | null;
    }) {
      if (!(yield* detecting)) return "unknown" satisfies OfferLeak;
      const { prefix, suffix } = hashOf(input.password);
      const found = yield* Effect.option(pwned.range(prefix));
      if (Option.isNone(found)) {
        yield* Effect.logWarning("A password could not be checked for leaks");
        return "unknown" satisfies OfferLeak;
      }
      const leaked = found.value.has(suffix);
      if (input.savedAs !== null) {
        yield* secrets.recordLeaks([
          { id: input.savedAs, password: input.password, leaked, at: yield* DateTime.now },
        ]);
      }
      return leaked ? ("leaked" satisfies OfferLeak) : ("safe" satisfies OfferLeak);
    });

    /** A login whose password was just saved or changed, checked for leaks. */
    const checkSaved = (id: SecretId) =>
      checking.withPermit(
        Effect.gen(function* () {
          if (!(yield* detecting)) return;
          const login = (yield* secrets.checkupLogins).find((each) => each.id === id);
          if (login !== undefined) yield* checkLogins([login]);
        }),
      );

    yield* secrets.passwordsSaved.pipe(
      Stream.runForEach((id) =>
        // Secrets that cannot be read now check nothing: the checkup asks again.
        checkSaved(id).pipe(Effect.catchTag("Conflict", () => Effect.void)),
      ),
      Effect.forkScoped,
    );

    return PasswordCheckup.of({ report, run, checkPassword });
  }),
);
