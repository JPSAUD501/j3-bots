// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserTabRef, CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// A tab whose page crashes stays in the strip, as Chrome's does: the window
// says what happened, and Reload opens the page again in a process of its
// own. A bot's tab, which the server parks for its bots as the page goes,
// comes back to the desktop under its ref. Needs the web client built and a
// display (`xvfb-run`), as the smoke does. No real site is touched.

const PAGE = `<!doctype html><html><head><title>Fake Errand</title></head>
<body><h1>Fake Errand</h1></body></html>`;

const CRASHED = "Something went wrong while showing this page";

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a tab whose page crashed", (it) => {
  it.effect(
    "stays in the strip with a page that says so, and Reload brings its page back, the server's tab with it",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("crash-bot"),
          draft: { name: "Crash Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-crashed-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(PAGE);
        const browser = yield* Server.Browser;

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const window = yield* openBrowser(app, main);

        /** Waits until the server lists `ref` as `where` says. */
        const listed = (ref: BrowserTabRef, where: (kind: string, loading: boolean) => boolean) =>
          browser.all.pipe(
            Stream.map(({ tabs }) => tabs.find((tab) => tab.ref === ref)),
            Stream.filter((tab) => tab !== undefined && where(tab.where.kind, tab.loading)),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
            Effect.timeout(STEP),
          );

        // The bot's tab, in front of the person.
        const errand = `${site}/errand`;
        const ref = yield* Server.botOpens(bot.id, errand);
        yield* listed(ref, (kind, loading) => kind === "desktop" && !loading);
        const tab = window.getByRole("tab", { name: /Fake Errand/ });
        yield* Effect.promise(() => tab.click({ timeout: STEP }));

        // Its page's process goes: the tab stays, the window says so, and the server parks it.
        yield* Effect.promise(() =>
          app.evaluate(({ webContents }, url) => {
            webContents
              .getAllWebContents()
              .find((contents) => contents.getURL() === url)
              ?.forcefullyCrashRenderer();
          }, errand),
        );
        yield* Effect.promise(() =>
          window.getByRole("heading", { name: CRASHED }).waitFor({ timeout: STEP }),
        );
        yield* Effect.promise(() => tab.waitFor({ timeout: STEP }));
        yield* listed(ref, (kind) => kind === "parked");

        // Reload: the page comes back, and so does the server's tab, under its ref.
        yield* Effect.promise(async () => {
          // The page's own Reload, beside what it says, not the toolbar's.
          await window
            .getByRole("heading", { name: CRASHED })
            .locator("xpath=..")
            .getByRole("button", { name: "Reload" })
            .click({ timeout: STEP });
          await window.getByRole("heading", { name: CRASHED }).waitFor({
            state: "detached",
            timeout: STEP,
          });
        });
        yield* listed(ref, (kind, loading) => kind === "desktop" && !loading);
      }),
    240_000,
  );
});
