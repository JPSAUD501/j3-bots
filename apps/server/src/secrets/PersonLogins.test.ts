// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { makeFakePageHost } from "@j3-bots/browser/testing";
import {
  type BrowserLoginOffer,
  BrowserTabRef,
  DeviceId,
  type LoginFillFields,
  SecretId,
  SecretName,
  SiteOrigin,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { Browser } from "../browser/Browser.ts";
import { by } from "../testing/browser.ts";
import * as TestDomain from "../testing/domain.ts";
import { createBot } from "../testing/turns.ts";
import { TestPwnedPasswords } from "../testing/pwnedPasswords.ts";
import { PasswordCheckup } from "./PasswordCheckup.ts";
import { PersonLogins } from "./PersonLogins.ts";
import { Secrets } from "./Secrets.ts";

const laptop = DeviceId.make("device-laptop");
const phone = DeviceId.make("device-phone");
const SHOP = "https://shop.example.test";

/**
 * The person's desktop, whose app saves and fills their logins, with a tab
 * of theirs open at each of `pages`, each page showing the sign-in fields
 * given; the tabs, in order.
 */
const desktopWith = (pages: ReadonlyArray<readonly [string, LoginFillFields | null]>) =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const host = yield* makeFakePageHost({
      host: { kind: "desktop", device: laptop },
      capabilities: {
        screencast: true,
        input: true,
        nativeView: true,
        logins: true,
        siteSignIns: true,
      },
    });
    yield* browser
      .attachHost(host, yield* host.hello.pipe(Effect.orDie))
      .pipe(Scope.provide(yield* Scope.make()));
    while (!(yield* host.calls).some((call) => call.call === "host.events")) {
      yield* Effect.yieldNow;
    }
    const tabs: Array<BrowserTabRef> = [];
    for (const [index, [url, signIn]] of pages.entries()) {
      yield* host.serve(url, {
        title: "Sign in",
        tree: "",
        ...(signIn === null ? {} : { signIn }),
      });
      const ref = BrowserTabRef.make(`person-tab-${index}`);
      yield* browser.openForPerson({ device: laptop, ref, url }).pipe(Effect.orDie);
      tabs.push(ref);
    }
    return { host, tabs };
  });

it.effect(
  "saves the login the person sent under the page's exact origin, for them and no bot, and gives it a new password the next time",
  () =>
    Effect.gen(function* () {
      const logins = yield* PersonLogins;
      const secrets = yield* Secrets;
      const bot = yield* createBot("Ana");
      const { host, tabs } = yield* desktopWith([[`${SHOP}/login`, "both"]]);
      const [tab] = tabs;
      if (tab === undefined) return assert.fail("no tab");
      const send = (password: string) =>
        host.sendLogin(tab, { origin: SHOP, username: "ana@example.test", password });
      const save = (id: string, offer: BrowserLoginOffer) =>
        logins.saveFromTab({ id: SecretId.make(id), tab, offer, device: laptop });

      const first = yield* send("first-password");
      const added = yield* save("sec_personaaaaaaaaaa", first).pipe(Effect.orDie);
      assert.strictEqual(added.outcome, "added");
      assert.strictEqual(added.secret.name, "shop-example-test");
      assert.isTrue(added.secret.forYou);
      assert.deepStrictEqual(added.secret.access, { _tag: "bots", botIds: [] });
      assert.deepStrictEqual(added.secret.kind, {
        _tag: "login",
        origins: [SiteOrigin.make(SHOP)],
        hasTotp: false,
      });
      assert.deepStrictEqual(yield* secrets.usableBy(bot.id).pipe(Effect.orDie), []);

      // The offer was taken: it saves nothing again, and a retry under the same id changes nothing.
      const again = yield* save("sec_personbbbbbbbbbb", first).pipe(Effect.flip);
      assert.strictEqual(again._tag === "NotFound" ? again.resource : again._tag, "browser-tab");
      const retried = yield* save("sec_personaaaaaaaaaa", first).pipe(Effect.orDie);
      assert.strictEqual(retried.outcome, "unchanged");

      // The person signs in again with another password, then with the same one.
      const changed = yield* save("sec_personcccccccccc", yield* send("second-password")).pipe(
        Effect.orDie,
      );
      assert.deepStrictEqual([changed.outcome, changed.secret.id], ["updated", added.secret.id]);
      const same = yield* save("sec_persondddddddddd", yield* send("second-password")).pipe(
        Effect.orDie,
      );
      assert.deepStrictEqual([same.outcome, same.secret.id], ["unchanged", added.secret.id]);
      const kept = yield* secrets.forPerson(added.secret.id).pipe(Effect.orDie);
      assert.strictEqual(Redacted.value(kept.password), "second-password");
      assert.deepStrictEqual(
        (yield* secrets.list.pipe(Effect.orDie)).map((secret) => secret.name),
        [SecretName.make("shop-example-test")],
      );

      // Only the person on the desktop that runs the tab saves from it.
      const elsewhere = yield* logins
        .saveFromTab({
          id: SecretId.make("sec_personeeeeeeeeee"),
          tab,
          offer: yield* send("x"),
          device: phone,
        })
        .pipe(Effect.flip);
      assert.strictEqual(elsewhere._tag, "NotFound");
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "compares a login the person sent with the saved ones, as a browser's file is, and leaves the offer to save it",
  () =>
    Effect.gen(function* () {
      const logins = yield* PersonLogins;
      const { host, tabs } = yield* desktopWith([[`${SHOP}/login`, "both"]]);
      const [tab] = tabs;
      if (tab === undefined) return assert.fail("no tab");
      const send = (password: string) =>
        host.sendLogin(tab, { origin: SHOP, username: "ana@example.test", password });
      const match = (offer: BrowserLoginOffer) =>
        logins.matchOffer({ tab, offer, device: laptop }).pipe(Effect.orDie);

      const first = yield* send("first-password");
      assert.strictEqual(yield* match(first), "new");
      // Compared, the offer is still there to save.
      const added = yield* logins
        .saveFromTab({
          id: SecretId.make("sec_matchaaaaaaaaaaa"),
          tab,
          offer: first,
          device: laptop,
        })
        .pipe(Effect.orDie);
      assert.strictEqual(added.outcome, "added");

      assert.strictEqual(yield* match(yield* send("first-password")), "same");
      assert.strictEqual(yield* match(yield* send("second-password")), "changed");

      // Only the person on the desktop that runs the tab.
      const elsewhere = yield* logins
        .matchOffer({ tab, offer: yield* send("x"), device: phone })
        .pipe(Effect.flip);
      assert.strictEqual(elsewhere._tag, "NotFound");
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "checks a sign-in's password for leaks, keeps the answer on the login saved with it, and says unknown when it cannot ask",
  () =>
    Effect.gen(function* () {
      const logins = yield* PersonLogins;
      const checkup = yield* PasswordCheckup;
      const pwned = yield* TestPwnedPasswords;
      yield* pwned.breach("leaked-password");
      const { host, tabs } = yield* desktopWith([[`${SHOP}/login`, "both"]]);
      const [tab] = tabs;
      if (tab === undefined) return assert.fail("no tab");
      const send = (password: string) =>
        host.sendLogin(tab, { origin: SHOP, username: "ana@example.test", password });
      const check = (offer: BrowserLoginOffer) =>
        logins.checkOffer({ tab, offer, device: laptop }).pipe(Effect.orDie);
      const leakOf = (id: SecretId) =>
        Effect.map(
          checkup.report.pipe(Effect.orDie),
          (report) => report.logins.find((login) => login.id === id)?.leak,
        );

      assert.strictEqual(yield* check(yield* send("leaked-password")), "leaked");
      const offer = yield* send("a-long-unusual-passphrase");
      assert.strictEqual(yield* check(offer), "safe");
      const { secret } = yield* logins
        .saveFromTab({ id: SecretId.make("sec_leakaaaaaaaaaaaa"), tab, offer, device: laptop })
        .pipe(Effect.orDie);
      // Checked as it was saved.
      while ((yield* leakOf(secret.id)) == null) yield* Effect.yieldNow;

      // A breach later: signing in with it again finds it, and the saved login keeps that.
      yield* pwned.breach("a-long-unusual-passphrase");
      assert.strictEqual(yield* check(yield* send("a-long-unusual-passphrase")), "leaked");
      assert.isTrue((yield* leakOf(secret.id))?.leaked);

      // When the service cannot be asked: unknown, and what was known stays.
      yield* pwned.setReachable(false);
      assert.strictEqual(yield* check(yield* send("a-long-unusual-passphrase")), "unknown");
      assert.isTrue((yield* leakOf(secret.id))?.leaked);

      // Only the person on the desktop that runs the tab.
      const elsewhere = yield* logins
        .checkOffer({ tab, offer: yield* send("x"), device: phone })
        .pipe(Effect.flip);
      assert.strictEqual(elsewhere._tag, "NotFound");
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "fills a login for the person only on its exact origin, and never one that is only for bots",
  () =>
    Effect.gen(function* () {
      const logins = yield* PersonLogins;
      const secrets = yield* Secrets;
      const { host, tabs } = yield* desktopWith([
        [`${SHOP}/login`, "both"],
        ["https://account.shop.example.test/login", "both"],
        ["http://shop.example.test/login", "both"],
        [`${SHOP}/name-first`, "username"],
        [`${SHOP}/about`, null],
      ]);
      const [login, subdomain, plain, nameFirst, noFields] = tabs;
      if (
        login === undefined ||
        subdomain === undefined ||
        plain === undefined ||
        nameFirst === undefined ||
        noFields === undefined
      )
        return assert.fail("no tabs");
      const id = SecretId.make("sec_shopaaaaaaaaaaaa");
      yield* secrets
        .add({
          id,
          name: SecretName.make("shop"),
          draft: {
            _tag: "login",
            origins: [SiteOrigin.make(SHOP)],
            username: Redacted.make("ana@example.test"),
            password: Redacted.make("shop-password"),
            totp: null,
          },
          access: { _tag: "every-bot" },
        })
        .pipe(Effect.orDie);
      const fill = (tab: BrowserTabRef) => logins.fillTab({ id, tab, device: laptop });

      // A login for the bots alone is not the person's to fill.
      const notForYou = yield* fill(login).pipe(Effect.flip);
      assert.strictEqual(
        notForYou._tag === "NotFound" ? notForYou.resource : notForYou._tag,
        "secret",
      );
      assert.lengthOf(yield* host.loginFills, 0);

      yield* secrets.setForYou(id, true).pipe(Effect.orDie);
      assert.deepStrictEqual(yield* fill(login).pipe(Effect.orDie), {
        _tag: "filled",
        fields: "both",
      });
      assert.deepStrictEqual(yield* fill(nameFirst).pipe(Effect.orDie), {
        _tag: "filled",
        fields: "username",
      });
      assert.deepStrictEqual(
        (yield* host.loginFills).map((filled) => [
          filled.tab,
          filled.username === null ? null : Redacted.value(filled.username),
          Redacted.value(filled.password),
        ]),
        [
          [login, "ana@example.test", "shop-password"],
          [nameFirst, "ana@example.test", "shop-password"],
        ],
      );

      // Another origin of the same site, plain http away from this computer, a page with no
      // sign-in field: nothing is put in.
      assert.deepStrictEqual(yield* fill(subdomain).pipe(Effect.orDie), {
        _tag: "refused",
        reason: "origin",
      });
      assert.deepStrictEqual(yield* fill(plain).pipe(Effect.orDie), {
        _tag: "refused",
        reason: "insecure",
      });
      assert.deepStrictEqual(yield* fill(noFields).pipe(Effect.orDie), {
        _tag: "refused",
        reason: "field",
      });
      assert.lengthOf(yield* host.loginFills, 2);

      // Nor from another device than the desktop whose app runs the tab.
      const elsewhere = yield* logins.fillTab({ id, tab: login, device: phone }).pipe(Effect.flip);
      assert.strictEqual(elsewhere._tag, "NotFound");
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("fills no login into a tab while a bot the login does not allow is on it", () =>
  Effect.gen(function* () {
    const logins = yield* PersonLogins;
    const secrets = yield* Secrets;
    const browser = yield* Browser;
    const ana = yield* createBot("Ana");
    const bea = yield* createBot("Bea");
    const { host, tabs } = yield* desktopWith([[`${SHOP}/login`, "both"]]);
    const [tab] = tabs;
    if (tab === undefined) return assert.fail("no tab");
    const id = SecretId.make("sec_shopbbbbbbbbbbbb");
    yield* secrets
      .add({
        id,
        name: SecretName.make("shop"),
        draft: {
          _tag: "login",
          origins: [SiteOrigin.make(SHOP)],
          username: Redacted.make("ana@example.test"),
          password: Redacted.make("shop-password"),
          totp: null,
        },
        access: { _tag: "bots", botIds: [ana.id] },
      })
      .pipe(Effect.orDie);
    yield* secrets.setForYou(id, true).pipe(Effect.orDie);
    const fill = logins.fillTab({ id, tab, device: laptop }).pipe(Effect.orDie);

    // A bot the login allows may read the page it is filled into.
    yield* browser.tools.snapshot(by(ana.id), { tab }).pipe(Effect.orDie);
    assert.deepStrictEqual(yield* fill, { _tag: "filled", fields: "both" });

    // Another could read the password in its field.
    yield* browser.tools.snapshot(by(bea.id), { tab }).pipe(Effect.orDie);
    assert.deepStrictEqual(yield* fill, { _tag: "refused", reason: "bots" });
    assert.lengthOf(yield* host.loginFills, 1);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "names the person's logins on a tab's page by their user names, and no other site's, nor one only for bots",
  () =>
    Effect.gen(function* () {
      const logins = yield* PersonLogins;
      const secrets = yield* Secrets;
      const { tabs } = yield* desktopWith([
        [`${SHOP}/login`, "both"],
        ["https://account.shop.example.test/login", "both"],
      ]);
      const [login, subdomain] = tabs;
      if (login === undefined || subdomain === undefined) return assert.fail("no tabs");
      const add = (id: string, name: string, origin: string, username: string, forYou: boolean) =>
        Effect.gen(function* () {
          yield* secrets.add({
            id: SecretId.make(id),
            name: SecretName.make(name),
            draft: {
              _tag: "login",
              origins: [SiteOrigin.make(origin)],
              username: Redacted.make(username),
              password: Redacted.make(`${name}-password`),
              totp: null,
            },
            access: { _tag: "every-bot" },
          });
          if (forYou) yield* secrets.setForYou(SecretId.make(id), true);
        }).pipe(Effect.orDie);
      yield* add("sec_accountsaaaaaaaa", "shop-work", SHOP, "ana@work.example.test", true);
      yield* add("sec_accountsbbbbbbbb", "shop-code", SHOP, "", true);
      yield* add("sec_accountscccccccc", "shop-bots", SHOP, "bots@example.test", false);
      yield* add(
        "sec_accountsdddddddd",
        "account-shop",
        "https://account.shop.example.test",
        "ana@example.test",
        false,
      );
      const accounts = (tab: BrowserTabRef) =>
        logins.accountsForTab({ tab, device: laptop }).pipe(Effect.orDie);

      assert.deepStrictEqual(yield* accounts(login), [
        { id: SecretId.make("sec_accountsbbbbbbbb"), username: "" },
        { id: SecretId.make("sec_accountsaaaaaaaa"), username: "ana@work.example.test" },
      ]);
      assert.deepStrictEqual(yield* accounts(subdomain), []);

      // Only for the person on the desktop that runs the tab.
      const elsewhere = yield* logins
        .accountsForTab({ tab: login, device: phone })
        .pipe(Effect.flip);
      assert.strictEqual(elsewhere._tag, "NotFound");
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "signs in with the person's login only where the site that asks over HTTP is one of its origins",
  () =>
    Effect.gen(function* () {
      const logins = yield* PersonLogins;
      const secrets = yield* Secrets;
      const { host, tabs } = yield* desktopWith([[`${SHOP}/files`, null]]);
      const [tab] = tabs;
      if (tab === undefined) return assert.fail("no tab");
      const id = SecretId.make("sec_signinaaaaaaaaaa");
      yield* secrets
        .add({
          id,
          name: SecretName.make("shop"),
          draft: {
            _tag: "login",
            origins: [SiteOrigin.make(SHOP)],
            username: Redacted.make("ana@example.test"),
            password: Redacted.make("shop-password"),
            totp: null,
          },
          access: { _tag: "bots", botIds: [] },
        })
        .pipe(Effect.orDie);
      yield* secrets.setForYou(id, true).pipe(Effect.orDie);
      const signIn = logins.signInTab({ id, tab, device: laptop }).pipe(Effect.orDie);

      // Nothing asks; another site of the same name asks; the site asks over plain http, away
      // from this computer: the login goes nowhere.
      assert.deepStrictEqual(yield* signIn, { _tag: "refused", reason: "gone" });
      yield* host.askSignIn(tab, "https://account.shop.example.test");
      assert.deepStrictEqual(yield* signIn, { _tag: "refused", reason: "origin" });
      yield* host.askSignIn(tab, "http://shop.example.test");
      assert.deepStrictEqual(yield* signIn, { _tag: "refused", reason: "insecure" });
      assert.lengthOf(yield* host.signIns, 0);

      yield* host.askSignIn(tab, SHOP);
      assert.deepStrictEqual(yield* signIn, { _tag: "signedIn" });
      assert.deepStrictEqual(
        (yield* host.signIns).map((signedIn) => [
          signedIn.tab,
          signedIn.origin,
          signedIn.username === null ? null : Redacted.value(signedIn.username),
          Redacted.value(signedIn.password),
        ]),
        [[tab, SHOP, "ana@example.test", "shop-password"]],
      );

      // Only for the person on the desktop that runs the tab.
      yield* host.askSignIn(tab, SHOP);
      const elsewhere = yield* logins.signInTab({ id, tab, device: phone }).pipe(Effect.flip);
      assert.strictEqual(elsewhere._tag, "NotFound");
      assert.lengthOf(yield* host.signIns, 1);
    }).pipe(Effect.provide(TestDomain.layer)),
);
