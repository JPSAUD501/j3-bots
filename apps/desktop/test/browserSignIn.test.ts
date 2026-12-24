// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the fake sites are plain node:http servers that ask for HTTP Basic.
import * as NodeHttp from "node:http";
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
import { launch, linkTo, mainWindow, openBrowser, pairFromLink, STEP } from "./electron.ts";

// A site that asks for a user name and password over HTTP Basic, as the
// person meets it in the desktop's browser (decision 0162): the strip under
// the toolbar asks for them; a wrong one asks again, and the right one lets
// the page in, after which the strip offers to save it, for the person
// alone, under the site's origin. A login of the person's saved for another
// such site signs in from its button, its password never coming to the
// window's page. A bot that goes to such a site is never asked: it sees the
// site's refusal. The sites are fake, at names under `localhost`, which
// Chromium answers with this computer. Needs the web client built and a
// display (`xvfb-run`), as the smoke does.

const USERNAME = "ana@example.test";
const PASSWORD = "fake-pass-4Rt6-for-the-site";
const SAVED_PASSWORD = "fake-pass-8Jm1-saved-for-the-site";

/** A site that lets `username` and `password` in over HTTP Basic, and refuses anything else. */
const basicSite = (name: string, username: string, password: string) =>
  Effect.acquireRelease(
    Effect.callback<NodeHttp.Server>((resume) => {
      const expected = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
      const server = NodeHttp.createServer((request, response) => {
        if (request.headers.authorization === expected) {
          response
            .writeHead(200, { "content-type": "text/html" })
            .end(
              "<!doctype html><html><head><title>Fake files</title></head><body><h1>Your files</h1></body></html>",
            );
          return;
        }
        response
          .writeHead(401, {
            "content-type": "text/html",
            "www-authenticate": 'Basic realm="Fake files"',
          })
          .end(
            "<!doctype html><html><head><title>Fake refusal</title></head><body><h1>Not signed in</h1></body></html>",
          );
      });
      server.once("error", (cause) => resume(Effect.die(cause)));
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) =>
      Effect.callback<void>((resume) => {
        server.closeAllConnections();
        server.close(() => resume(Effect.void));
      }),
  ).pipe(
    Effect.flatMap((server) => {
      const address = server.address();
      return address === null || typeof address === "string"
        ? Effect.die("not an IP listener")
        : Effect.succeed(`http://${name}.localhost:${address.port}`);
    }),
  );

/** The browser's state as the main window's page reads it over the bridge, as JSON. */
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
})("a site that asks to sign in over HTTP in the desktop app's browser", (it) => {
  it.effect(
    "asks the person under the toolbar, offers to save what the site took, signs in with a saved login, and never asks for a bot",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const secrets = yield* Server.Secrets;
        const browser = yield* Server.Browser;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("sign-in-bot"),
          draft: { name: "Files Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-sign-in-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const typed = yield* basicSite("typed", USERNAME, PASSWORD);
        const saved = yield* basicSite("saved", USERNAME, SAVED_PASSWORD);
        const bots = yield* basicSite("bots", USERNAME, PASSWORD);

        // A login of the person's, saved for one of the sites.
        const savedId = SecretId.make("sec_signintestsaved0");
        yield* secrets
          .add({
            id: savedId,
            name: SecretName.make("saved-files"),
            draft: {
              _tag: "login",
              origins: [SiteOrigin.make(saved)],
              username: Redacted.make(USERNAME),
              password: Redacted.make(SAVED_PASSWORD),
              totp: null,
            },
            access: { _tag: "bots", botIds: [] },
          })
          .pipe(Effect.orDie);
        yield* secrets.setForYou(savedId, true).pipe(Effect.orDie);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const window = yield* openBrowser(app, main);
        const address = window.getByRole("combobox", { name: "Search or type an address" });
        const go = (url: string) =>
          Effect.promise(async () => {
            await address.first().click({ timeout: STEP });
            await window.keyboard.insertText(url);
            await window.keyboard.press("Enter");
          });
        const signIn = window.getByRole("region", { name: "Sign in" });
        const typeLogin = (username: string, password: string) =>
          Effect.promise(async () => {
            await signIn.getByRole("textbox", { name: "Username" }).fill(username);
            await signIn.getByLabel("Password").fill(password);
            await signIn.getByRole("button", { name: "Sign in", exact: true }).click();
          });

        // The site asks: the strip names it, under the toolbar. A wrong password is asked again.
        yield* go(`${typed}/`);
        yield* Effect.promise(() =>
          signIn.getByText(`Sign in to ${new URL(typed).host}`).waitFor({ timeout: STEP }),
        );
        yield* typeLogin(USERNAME, "not-the-password");
        // Asked anew: the strip comes back empty.
        yield* Effect.promise(() =>
          signIn
            .getByRole("textbox", { name: "Username" })
            .inputValue({ timeout: STEP })
            .catch(() => "gone"),
        ).pipe(
          Effect.repeat({
            until: (value) => value === "",
            schedule: Schedule.spaced("100 millis"),
          }),
          Effect.timeout(STEP),
        );

        // The right one lets the page in, and the strip offers to save it.
        yield* typeLogin(USERNAME, PASSWORD);
        const files = yield* tabAt(app, `${typed}/`);
        yield* Effect.promise(() =>
          files.getByRole("heading", { name: "Your files" }).waitFor({ timeout: STEP }),
        );
        const offer = window.getByRole("region", { name: "Save login" });
        yield* Effect.promise(async () => {
          await offer.getByText(`${USERNAME} · ${new URL(typed).host}`).waitFor({ timeout: STEP });
          await offer.getByRole("button", { name: "Save" }).click();
          await window.getByText("Login saved.", { exact: false }).waitFor({ timeout: STEP });
        });
        const kept = (yield* secrets.list.pipe(Effect.orDie)).find(
          (secret) =>
            secret.kind._tag === "login" && secret.kind.origins.includes(SiteOrigin.make(typed)),
        );
        if (kept === undefined) return assert.fail("the login was not saved");
        assert.isTrue(kept.forYou);
        assert.deepStrictEqual(kept.access, { _tag: "bots", botIds: [] });
        assert.strictEqual(
          Redacted.value((yield* secrets.forPerson(kept.id).pipe(Effect.orDie)).password),
          PASSWORD,
        );

        // The other site asks: the person's login saved for it signs in from its button.
        yield* go(`${saved}/`);
        yield* Effect.promise(async () => {
          await signIn
            .getByRole("button", { name: "Sign in with saved-files" })
            .click({ timeout: STEP });
          await signIn.waitFor({ state: "hidden", timeout: STEP });
        });
        const savedFiles = yield* tabAt(app, `${saved}/`);
        yield* Effect.promise(() =>
          savedFiles.getByRole("heading", { name: "Your files" }).waitFor({ timeout: STEP }),
        );
        assert.notInclude(yield* stateRead(main), SAVED_PASSWORD);

        // A bot goes to a site that asks: it sees the site's refusal, and nothing asks the person.
        const { tab } = yield* browser.tools
          .open(Server.by(bot.id), { url: `${bots}/` })
          .pipe(Effect.orDie);
        const refused = yield* tabAt(app, `${bots}/`);
        yield* Effect.promise(() =>
          refused.getByRole("heading", { name: "Not signed in" }).waitFor({ timeout: STEP }),
        );
        const state = yield* stateRead(main);
        assert.include(state, tab);
        assert.notInclude(state, '"signIn":{');
      }),
    { timeout: 180_000 },
  );
});
