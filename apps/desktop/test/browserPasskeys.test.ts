// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// A passkey in the desktop app's browser (decision 0145), as the person
// meets it: a page of a fake site asks for one, Electron draws none of
// Chromium's own dialog, and the strip under the toolbar says who asks; the
// person cancels and the page is told no, as Chromium's dialog would tell
// it. A frame of another site in the page, which runs in a process of its
// own, is seen the same from its first script. Needs the web client built
// and a display (`xvfb-run`), as the smoke does.

const KEYS_PAGE = `<!doctype html><html><head><title>Fake Keys</title></head>
<body><h1>Fake Keys</h1><script>
  window.results = {};
  window.signIn = (timeout) => {
    results.passkey = "waiting";
    navigator.credentials
      .get({ publicKey: { challenge: new Uint8Array(32), rpId: location.hostname, timeout } })
      .then((credential) => { results.passkey = credential.type; }, (error) => { results.passkey = error.name; });
  };
  // A frame of another site that asks as it loads, and says what it was told.
  addEventListener("message", (event) => { results.framed = event.data; });
  window.frameAsks = () => {
    const frame = document.createElement("iframe");
    frame.allow = "publickey-credentials-get *";
    frame.src = "http://other.localhost:" + location.port + "/asks";
    document.body.append(frame);
  };
</script></body></html>`;

const ASKS_PAGE = `<!doctype html><html><head><title>Asks</title></head><body><script>
  navigator.credentials
    .get({ publicKey: { challenge: new Uint8Array(32), rpId: location.hostname } })
    .then((credential) => credential.type, (error) => error.name)
    .then((answer) => parent.postMessage(answer, "*"));
</script></body></html>`;

/** Runs `code` in the main world of the tab showing `site`, and answers what it gives. */
const inPage = (app: ElectronApplication, site: string, code: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { site, code }) => {
        const page = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith(site));
        if (page === undefined) return Promise.resolve("");
        const answer: Promise<unknown> = page.executeJavaScript(code);
        return answer.then(
          (value) => (typeof value === "string" ? value : JSON.stringify(value)),
          () => "",
        );
      },
      { site, code },
    ),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a passkey in the desktop app's browser", (it) => {
  it.effect(
    "says under the toolbar who asks, and the person's cancel or the page's own time tells the page no",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("passkeys-bot"),
          draft: { name: "Keys Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-passkeys-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        // A passkey is for a site with a name: an IP address is no relying party.
        const site = (yield* fakeSite((path) =>
          path === "/asks" ? ASKS_PAGE : KEYS_PAGE,
        )).replace("127.0.0.1", "localhost");

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        const result = inPage(app, site, `results.passkey ?? ""`);
        const until = (done: (value: string) => boolean, read = result) =>
          read.pipe(
            Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
            Effect.timeout(STEP),
            Effect.orDie,
          );

        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        const strip = page.getByRole("region", { name: "Passkey" });
        yield* Effect.promise(async () => {
          const address = page.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Fake Keys" }).waitFor({ timeout: STEP });
        });

        // The page asks: the strip says who, and the person cancels.
        yield* inPage(app, site, "signIn(), 'asked'");
        yield* Effect.promise(() => strip.waitFor({ timeout: STEP }));
        assert.include(
          yield* Effect.promise(() => strip.getByRole("status").textContent()),
          "localhost asks for your passkey or security key",
        );
        assert.strictEqual(yield* result, "waiting");
        yield* Effect.promise(() =>
          strip.getByRole("button", { name: "Cancel" }).click({ timeout: STEP }),
        );
        yield* until((passkey) => passkey === "NotAllowedError");
        yield* Effect.promise(() => strip.waitFor({ state: "hidden", timeout: STEP }));

        // A frame of another site asks as it loads: the strip names that site.
        yield* inPage(app, site, "frameAsks(), 'asked'");
        yield* Effect.promise(() => strip.waitFor({ timeout: STEP }));
        assert.include(
          yield* Effect.promise(() => strip.getByRole("status").textContent()),
          "other.localhost asks for your passkey or security key",
        );
        yield* Effect.promise(() =>
          strip.getByRole("button", { name: "Cancel" }).click({ timeout: STEP }),
        );
        yield* until(
          (framed) => framed === "NotAllowedError",
          inPage(app, site, `results.framed ?? ""`),
        );
        yield* Effect.promise(() => strip.waitFor({ state: "hidden", timeout: STEP }));
      }),
    { timeout: 180_000 },
  );
});
