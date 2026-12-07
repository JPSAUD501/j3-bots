// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, SecretId, SecretName, ServerOrigin, SiteOrigin } from "@j3-bots/contracts";
import { BRIDGE_KEY } from "@j3-bots/desktop-bridge";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication, Page } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// The person's own logins in the desktop's browser: they sign in on a fake
// site on this computer, at a name under `localhost`, the strip offers to save the login, and it is saved in Secrets under
// the page's exact origin, for them and no bot; back on the sign-in page, the
// key in the address bar fills it, and so does the list under its fields. On a
// sign-up, the list under the new password field puts a strong password in,
// and the strip offers to save it once the form is sent. The password reaches the tab's page and
// the server, never the app's own pages: neither what the app sends them nor
// what they hear from the server holds it. Needs the web client built and a
// display (`xvfb-run`), as the smoke does. No real site is touched.

const USERNAME = "ana@example.test";
const PASSWORD = "fake-pass-7Hq2-only-in-the-tab";
const NEW_PASSWORD = "fake-pass-9Wz4-changed-in-the-tab";

const NEW_USERNAME = "bea@example.test";

const page = (path: string) =>
  path.startsWith("/join")
    ? `<!doctype html><html><head><title>Fake sign up</title></head><body>
        <form method="post" action="/welcome">
          <input id="new-user" name="username" autocomplete="username">
          <input id="new-pass" name="password" type="password" autocomplete="new-password">
          <input id="repeat" name="repeat" type="password" autocomplete="new-password">
          <button type="submit">Sign up</button>
        </form></body></html>`
    : path.startsWith("/login")
      ? `<!doctype html><html><head><title>Fake sign in</title></head><body>
        <form method="post" action="/welcome">
          <input id="user" name="username" autocomplete="username">
          <input id="pass" name="password" type="password" autocomplete="current-password">
          <button type="submit">Sign in</button>
        </form></body></html>`
      : `<!doctype html><html><head><title>Fake welcome</title></head><body><h1>Signed in</h1></body></html>`;

const RECORDED = "j3LoginsTestSent";
const Recorded = Schema.Array(Schema.String);

/**
 * Records everything the app's main process sends the windows' pages from
 * now on, each message as JSON, for `sentToWindows` to read back.
 */
const recordSentToWindows = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ BrowserWindow }, key) => {
      const sent: Array<string> = [];
      Reflect.set(globalThis, key, sent);
      for (const window of BrowserWindow.getAllWindows()) {
        const contents = window.webContents;
        const send = contents.send.bind(contents);
        contents.send = (channel: string, ...args: Array<unknown>) => {
          sent.push(JSON.stringify([channel, ...args]));
          send(channel, ...args);
        };
      }
    }, RECORDED),
  );

const sentToWindows = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate((_electron, key) => Reflect.get(globalThis, key), RECORDED),
  ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Recorded)), Effect.orDie);

/** The desktop's browser as the main window's page reads it over its bridge, as JSON. */
const stateRead = (main: Page) =>
  Effect.promise(() =>
    main.evaluate(async (key) => {
      const bridge: unknown = Reflect.get(window, key);
      const read: unknown =
        typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "browserState") : null;
      return typeof read === "function" ? JSON.stringify(await read()) : "";
    }, BRIDGE_KEY),
  );

/** The page of the app's tab at `url`, once it has one. */
const tabAt = (app: ElectronApplication, url: string) =>
  Effect.sync(() => app.windows().find((each) => each.url() === url)).pipe(
    Effect.filterOrFail(
      (found): found is Page => found !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser and the person's logins", (it) => {
  it.effect(
    "saves the login the person signs in with under the page's origin, and fills it there, never giving the window the password",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const secrets = yield* Server.Secrets;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("logins-bot"),
          draft: { name: "Logins Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-logins-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        // At a name under `localhost`, which Chromium answers with this computer itself: a login
        // goes there over plain `http:`, as on `localhost`.
        const site = (yield* fakeSite(page)).replace("//127.0.0.1:", "//shop.localhost:");

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        // What the app's pages hear from the server, and say to it.
        const frames: Array<string> = [];
        const listen = (shown: Page) =>
          shown.on("websocket", (socket) => {
            const keep = ({ payload }: { readonly payload: string | Buffer }) => {
              frames.push(typeof payload === "string" ? payload : payload.toString("utf8"));
            };
            socket.on("framereceived", keep);
            socket.on("framesent", keep);
          });
        listen(main);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const window = yield* openBrowser(app, main);
        listen(window);
        yield* recordSentToWindows(app);
        const address = window.getByRole("combobox", { name: "Search or type an address" });
        const go = (url: string) =>
          Effect.promise(async () => {
            await address.first().click({ timeout: STEP });
            await window.keyboard.insertText(url);
            await window.keyboard.press("Enter");
          });

        // The person signs in, and the page moves on: the strip offers to save the login.
        yield* go(`${site}/login`);
        const signIn = yield* tabAt(app, `${site}/login`);
        // The page's own script cannot reach the world that hears the sign-in.
        assert.strictEqual(
          yield* Effect.promise(() =>
            signIn.evaluate(() => typeof Reflect.get(globalThis, "j3SignInSent")),
          ),
          "undefined",
        );
        yield* Effect.promise(async () => {
          await signIn.click("#user", { timeout: STEP });
          await signIn.fill("#user", USERNAME);
          await signIn.fill("#pass", PASSWORD);
          await signIn.click("button", { timeout: STEP });
        });
        const host = new URL(site).host;
        const offer = window.getByRole("region", { name: "Save login" });
        yield* Effect.promise(async () => {
          await offer.getByText(`${USERNAME} · ${host}`).waitFor({ timeout: STEP });
          await offer.getByRole("button", { name: "Save" }).click();
          await window.getByText("Login saved.", { exact: false }).waitFor({ timeout: STEP });
        });

        // Kept for the person alone, under the exact origin.
        const saved = (yield* secrets.list.pipe(Effect.orDie)).filter(
          (secret) => secret.kind._tag === "login",
        );
        assert.lengthOf(saved, 1);
        const [login] = saved;
        if (login === undefined) return assert.fail("no login saved");
        assert.isTrue(login.forYou);
        assert.deepStrictEqual(login.access, { _tag: "bots", botIds: [] });
        assert.deepStrictEqual(login.kind._tag === "login" ? login.kind.origins : [], [
          SiteOrigin.make(site),
        ]);
        const kept = yield* secrets.forPerson(login.id).pipe(Effect.orDie);
        assert.deepStrictEqual(
          [
            kept.username === null ? null : Redacted.value(kept.username),
            Redacted.value(kept.password),
          ],
          [USERNAME, PASSWORD],
        );

        // Back on the sign-in page, the key fills it.
        yield* go(`${site}/login`);
        const again = yield* tabAt(app, `${site}/login`);
        yield* Effect.promise(async () => {
          await again.locator("#pass").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Fill a login" }).click({ timeout: STEP });
          // Named by its account, not by the secret's name.
          await window
            .getByRole("menuitem", { name: USERNAME, exact: true })
            .click({ timeout: STEP });
          await again.waitForFunction(
            ([username, password]) => {
              const field = (id: string) => {
                const found = document.getElementById(id);
                return found instanceof HTMLInputElement ? found.value : null;
              };
              return field("user") === username && field("pass") === password;
            },
            [USERNAME, PASSWORD],
            { timeout: STEP },
          );
        });

        // Loaded again, a click into its password field lists the login under it, by its
        // account; the row picked fills the page's fields as the key does.
        yield* go(`${site}/login`);
        const listed = yield* tabAt(app, `${site}/login`);
        yield* Effect.promise(async () => {
          await listed.waitForFunction(
            () => {
              const found = document.getElementById("pass");
              return found instanceof HTMLInputElement && found.value === "";
            },
            undefined,
            { timeout: STEP },
          );
          await listed.click("#pass", { timeout: STEP });
        });
        const list = yield* Effect.sync(() =>
          app.windows().find((each) => each.url().startsWith("data:text/html")),
        ).pipe(
          Effect.filterOrFail(
            (each): each is Page => each !== undefined,
            () => "not yet",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
          Effect.orDie,
        );
        yield* Effect.promise(async () => {
          await list.getByRole("option", { name: USERNAME, exact: true }).click({ timeout: STEP });
          await listed.waitForFunction(
            ([username, password]) => {
              const field = (id: string) => {
                const found = document.getElementById(id);
                return found instanceof HTMLInputElement ? found.value : null;
              };
              return field("user") === username && field("pass") === password;
            },
            [USERNAME, PASSWORD],
            { timeout: STEP },
          );
        });

        // A new password for it, signed in with: the strip offers to update the saved one.
        yield* Effect.promise(async () => {
          await again.fill("#pass", NEW_PASSWORD);
          await again.click("button", { timeout: STEP });
          await offer.getByText("Update the saved password?").waitFor({ timeout: STEP });
          await offer.getByRole("button", { name: "Update" }).click();
          await window.getByText("Password updated.").waitFor({ timeout: STEP });
        });
        const updated = yield* secrets.forPerson(login.id).pipe(Effect.orDie);
        assert.strictEqual(Redacted.value(updated.password), NEW_PASSWORD);

        // The windows heard of the offer, by its username, and never of the password.
        const sent = yield* sentToWindows(app);
        assert.isTrue(sent.some((message) => message.includes(USERNAME)));
        const state = yield* stateRead(main);
        assert.include(state, `"url":"${site}/welcome"`);
        assert.isTrue(frames.length > 0);
        for (const heard of [...sent, state, ...frames]) {
          assert.notInclude(heard, PASSWORD);
          assert.notInclude(heard, NEW_PASSWORD);
        }

        // A second login of the same account there: each row also says which login it is.
        const other = SecretName.make("shop-other");
        yield* secrets
          .add({
            id: SecretId.make("sec_logintestother00"),
            name: other,
            draft: {
              _tag: "login",
              origins: [SiteOrigin.make(site)],
              username: Redacted.make(USERNAME),
              password: Redacted.make("fake-pass-other-login"),
              totp: null,
            },
            access: { _tag: "bots", botIds: [] },
            forYou: true,
          })
          .pipe(Effect.orDie);
        yield* go(`${site}/login`);
        yield* Effect.promise(async () => {
          await again.locator("#pass").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Fill a login" }).click({ timeout: STEP });
          const rows = window.getByRole("menuitem").filter({ hasText: USERNAME });
          await rows.filter({ hasText: login.name }).waitFor({ timeout: STEP });
          await rows.filter({ hasText: other }).waitFor({ timeout: STEP });
          assert.strictEqual(await rows.count(), 2);
          await window.keyboard.press("Escape");
        });

        // A sign-up: the list under the new password field puts in a strong password, made in
        // the app's main process, into both of the form's new password fields.
        yield* go(`${site}/join`);
        const join = yield* tabAt(app, `${site}/join`);
        yield* Effect.promise(async () => {
          await join.fill("#new-user", NEW_USERNAME);
          await join.click("#new-pass", { timeout: STEP });
        });
        const suggestions = yield* Effect.sync(() =>
          app.windows().find((each) => each.url().startsWith("data:text/html")),
        ).pipe(
          Effect.filterOrFail(
            (each): each is Page => each !== undefined,
            () => "not yet",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
          Effect.orDie,
        );
        const made = yield* Effect.promise(async () => {
          await suggestions
            .getByRole("option", { name: "Use a strong password" })
            .click({ timeout: STEP });
          await join.waitForFunction(
            () => {
              const value = (id: string) => {
                const found = document.getElementById(id);
                return found instanceof HTMLInputElement ? found.value : "";
              };
              return value("new-pass").length === 16 && value("repeat") === value("new-pass");
            },
            undefined,
            { timeout: STEP },
          );
          return join.inputValue("#new-pass");
        });
        // Sent, it is offered to save, and saved for the person.
        yield* Effect.promise(async () => {
          await join.click("button", { timeout: STEP });
          await offer.getByText(`${NEW_USERNAME} · ${host}`).waitFor({ timeout: STEP });
          await offer.getByRole("button", { name: "Save" }).click();
          await window.getByText("Login saved.", { exact: false }).waitFor({ timeout: STEP });
        });
        const joined = (yield* secrets.list.pipe(Effect.orDie)).filter(
          (secret) =>
            secret.kind._tag === "login" && secret.id !== login.id && secret.name !== other,
        );
        const [madeLogin] = joined;
        if (madeLogin === undefined) return assert.fail("the suggested password was not saved");
        const madeKept = yield* secrets.forPerson(madeLogin.id).pipe(Effect.orDie);
        assert.strictEqual(Redacted.value(madeKept.password), made);
        // Made in the app and put in the page: never sent to the app's own pages.
        for (const heard of [...(yield* sentToWindows(app)), yield* stateRead(main)])
          assert.notInclude(heard, made);
      }),
    240_000,
  );
});
