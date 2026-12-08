// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  bubbleOf,
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// A page whose protected video cannot play in the desktop app's browser
// (decision 0177): with the Widevine CDM not set up, as the check's app
// never downloads it, the address bar shows the icon, and its bubble opens
// the page in Chrome. Chrome is a stand-in on the path that writes down the
// arguments it was started with. Needs the web client built and a display
// (`xvfb-run`), as the smoke does; Linux only, where the browser is looked
// for on the path. No real site is touched.

/** A page that asks for Widevine as a streaming site does. */
const PROTECTED_PAGE = `<!doctype html><html><head><title>Harbor Lights</title></head><body><script>
  navigator
    .requestMediaKeySystemAccess("com.widevine.alpha", [
      {
        initDataTypes: ["cenc"],
        videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }],
      },
    ])
    .catch(() => { document.title = "Harbor Lights: no video"; });
</script></body></html>`;

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a page whose protected video cannot play here", (it) => {
  it.effect.skipIf(process.platform !== "linux")(
    "is opened in Chrome from the icon in the address bar",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("other-browser-bot"),
          draft: { name: "Film Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-other-browser-" });
        const programs = path.join(profile, "programs");
        const started = path.join(profile, "chrome-arguments");
        yield* fs.makeDirectory(programs);
        const chrome = path.join(programs, "google-chrome-stable");
        yield* fs.writeFileString(
          chrome,
          `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(started)}\n`,
        );
        yield* fs.chmod(chrome, 0o755);
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(PROTECTED_PAGE);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })], { programs });
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const window = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          await window
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await window.keyboard.insertText(`${site}/`);
          await window.keyboard.press("Enter");
          await window
            .getByRole("tab", { name: "Harbor Lights: no video" })
            .first()
            .waitFor({ timeout: STEP });
          await window
            .getByRole("button", { name: "Protected video can’t play here" })
            .click({ timeout: STEP });
        });
        const bubble = yield* bubbleOf(app, "otherBrowser");
        yield* Effect.promise(async () => {
          await bubble
            .getByText("Protected video can’t play here on this computer.")
            .waitFor({ timeout: STEP });
          await bubble.getByRole("button", { name: "Open in Chrome" }).click({ timeout: STEP });
        });

        // Written once Chrome is started, which the app does not wait for.
        const handed = yield* fs.readFileString(started).pipe(
          Effect.filterOrFail(
            (text) => text.endsWith("\n"),
            () => "not yet",
          ),
          Effect.retry(Schedule.spaced("100 millis")),
          Effect.timeout(STEP),
        );
        assert.deepStrictEqual(handed.trimEnd().split("\n"), ["--", `${site}/`]);
      }),
    120_000,
  );
});
