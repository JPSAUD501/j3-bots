// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { CommandId, type LoginCheckup, SecretId, SecretName, SiteOrigin } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { SettingsService } from "../settings/SettingsService.ts";
import * as TestDomain from "../testing/domain.ts";
import { TestPwnedPasswords } from "../testing/pwnedPasswords.ts";
import { PasswordCheckup } from "./PasswordCheckup.ts";
import { Secrets } from "./Secrets.ts";

const STRONG = "vX7#qL2!mR9@tK4$wBz";
const ALSO_STRONG = "Jp3&Wn8^cT1*yH6%sQd";
const WEAK = "password123";

const idOf = (n: number) => SecretId.make(`sec_checkup${String(n).padStart(9, "0")}`);

/** Adds a login for `origin` with `password`, for no bot. */
const addLogin = (n: number, password: string, origin: string) =>
  Effect.gen(function* () {
    const secrets = yield* Secrets;
    return yield* secrets.add({
      id: idOf(n),
      name: SecretName.make(`login-${n}`),
      draft: {
        _tag: "login",
        origins: [SiteOrigin.make(origin)],
        username: Redacted.make(`ana${n}@example.com`),
        password: Redacted.make(password),
        totp: null,
      },
      access: { _tag: "bots", botIds: [] },
    });
  }).pipe(Effect.orDie);

/** The checkup of each login, by its number. */
const byLogin = (logins: ReadonlyArray<LoginCheckup>) =>
  new Map(logins.map((login) => [Number(login.id.slice(-9)), login]));

/** The report once every login in it has a leak result, as the checks after each save leave it. */
const settled = Effect.gen(function* () {
  const checkup = yield* PasswordCheckup;
  for (;;) {
    const report = yield* checkup.report.pipe(Effect.orDie);
    if (report.logins.every((login) => login.leak !== null)) return report;
    yield* Effect.yieldNow;
  }
});

it.effect(
  "groups logins as Chrome's checkup does: leaked as the service says, weak by zxcvbn, reused only across sites",
  () =>
    Effect.gen(function* () {
      const checkup = yield* PasswordCheckup;
      const pwned = yield* TestPwnedPasswords;
      yield* pwned.breach(ALSO_STRONG);
      // One password on two sites; another on two parts of one site; a weak one.
      yield* addLogin(1, STRONG, "https://shop.example.com");
      yield* addLogin(2, STRONG, "https://accounts.example.net");
      yield* addLogin(3, ALSO_STRONG, "https://mail.example.org");
      yield* addLogin(4, ALSO_STRONG, "https://accounts.example.org");
      yield* addLogin(5, WEAK, "https://weak.example.io");

      // Each was checked as it was saved.
      const saved = byLogin((yield* settled).logins);
      assert.deepStrictEqual(
        [...saved].map(([n, login]) => [n, login.leak?.leaked, login.weak, login.reused]),
        [
          [1, false, false, true],
          [2, false, false, true],
          [3, true, false, false],
          [4, true, false, false],
          [5, false, true, false],
        ],
      );

      // Checking again asks one range for each password, not for each login.
      const before = (yield* pwned.asked).length;
      const ran = byLogin((yield* checkup.run.pipe(Effect.orDie)).logins);
      assert.strictEqual((yield* pwned.asked).length - before, 3);
      assert.deepStrictEqual(
        [...ran].map(([n, login]) => [n, login.leak?.leaked]),
        [
          [1, false],
          [2, false],
          [3, true],
          [4, true],
          [5, false],
        ],
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "drops a result once the password changes, and keeps a check that could not be made unknown, never safe",
  () =>
    Effect.gen(function* () {
      const checkup = yield* PasswordCheckup;
      const secrets = yield* Secrets;
      const pwned = yield* TestPwnedPasswords;
      yield* pwned.breach(WEAK);
      yield* addLogin(1, WEAK, "https://shop.example.com");
      const [found] = (yield* settled).logins;
      assert.isTrue(found?.leak?.leaked);

      yield* pwned.setReachable(false);
      const asked = (yield* pwned.asked).length;
      yield* secrets
        .update({ id: idOf(1), changes: { password: Redacted.make(STRONG) } })
        .pipe(Effect.orDie);
      // The check the change starts reaches nothing.
      while ((yield* pwned.asked).length === asked) yield* Effect.yieldNow;
      const [changed] = (yield* checkup.report.pipe(Effect.orDie)).logins;
      assert.isNull(changed?.leak);
      const [unreached] = (yield* checkup.run.pipe(Effect.orDie)).logins;
      assert.isNull(unreached?.leak);

      yield* pwned.setReachable(true);
      const [checked] = (yield* checkup.run.pipe(Effect.orDie)).logins;
      assert.isFalse(checked?.leak?.leaked);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "with leak detection off, sends nothing to the service and shows no login as checked, until it is on again",
  () =>
    Effect.gen(function* () {
      const checkup = yield* PasswordCheckup;
      const settings = yield* SettingsService;
      const pwned = yield* TestPwnedPasswords;
      yield* pwned.breach(WEAK);
      yield* addLogin(1, WEAK, "https://shop.example.com");
      const [found] = (yield* settled).logins;
      assert.isTrue(found?.leak?.leaked);

      const turn = (on: boolean) =>
        settings
          .update({
            commandId: CommandId.make(`leak-detection-${on ? "on" : "off"}`),
            changes: { passwordLeakDetection: on },
          })
          .pipe(Effect.orDie);
      yield* turn(false);
      const asked = (yield* pwned.asked).length;
      // What was found before is not shown, a check now asks nothing, and a sign-in is not checked.
      const [hidden] = (yield* checkup.report.pipe(Effect.orDie)).logins;
      assert.isNull(hidden?.leak);
      const [unchecked] = (yield* checkup.run.pipe(Effect.orDie)).logins;
      assert.isNull(unchecked?.leak);
      assert.strictEqual(
        yield* checkup
          .checkPassword({ password: Redacted.make(WEAK), savedAs: null })
          .pipe(Effect.orDie),
        "unknown",
      );
      assert.strictEqual((yield* pwned.asked).length, asked);
      // The weak and reused groups are the server's own work, and stay.
      assert.isTrue(unchecked?.weak);

      yield* turn(true);
      const [again] = (yield* checkup.run.pipe(Effect.orDie)).logins;
      assert.isTrue(again?.leak?.leaked);
      assert.strictEqual((yield* pwned.asked).length, asked + 1);
    }).pipe(Effect.provide(TestDomain.layer)),
);
