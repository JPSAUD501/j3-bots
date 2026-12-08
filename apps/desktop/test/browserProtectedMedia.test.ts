// SPDX-License-Identifier: AGPL-3.0-or-later
import { BRIDGE_KEY } from "@j3-bots/desktop-bridge";
import { ProtectedMediaState } from "@j3-bots/desktop-bridge/protectedMedia";
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect } from "vite-plus/test";
import type { Page } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// Protected video in the desktop app's browser (decision 0177): the app
// downloads the Widevine CDM from Google's update service as it first
// starts, and a page in a tab of the browser then has Widevine. Needs the
// web client built, a display (`xvfb-run`) and the internet, which the
// check is skipped without, saying so.

/** A page that asks for Widevine as a streaming site does, and says in its title what it got. */
const PROTECTED_PAGE = `<!doctype html><html><head><title>Asking</title></head><body><script>
  navigator
    .requestMediaKeySystemAccess("com.widevine.alpha", [
      {
        initDataTypes: ["cenc"],
        videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"', robustness: "SW_SECURE_CRYPTO" }],
      },
    ])
    .then((access) => access.createMediaKeys())
    .then(
      () => { document.title = "Widevine: yes"; },
      (error) => { document.title = "Widevine: " + error.name; },
    );
</script></body></html>`;

const decodeState = Schema.decodeUnknownEffect(ProtectedMediaState);

/** Protected video's state, as the main window's page asks the app for it. */
const stateOf = (main: Page) =>
  Effect.promise(() =>
    main.evaluate((key) => {
      const bridge: unknown = Reflect.get(window, key);
      const ask =
        typeof bridge === "object" && bridge !== null
          ? Reflect.get(bridge, "protectedMedia")
          : null;
      return typeof ask === "function" ? Promise.resolve(ask()) : null;
    }, BRIDGE_KEY),
  ).pipe(Effect.flatMap(decodeState), Effect.orDie);

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("protected video in the desktop app's browser", (it) => {
  it.effect(
    "a tab's page has Widevine once the app has set it up",
    (context) =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("protected-media-bot"),
          draft: { name: "Media Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-widevine-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(PROTECTED_PAGE);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })], {
          protectedMedia: true,
        });
        const main = yield* mainWindow(app);
        // Downloaded once, about 21 MB.
        const settled = yield* stateOf(main).pipe(
          Effect.repeat({
            until: (state) => state._tag !== "settingUp",
            schedule: Schedule.spaced("500 millis"),
          }),
          Effect.timeout("3 minutes"),
        );
        if (settled._tag === "failed" && settled.reason === "unreachable") {
          context.skip(
            "Google's update service, which the Widevine CDM comes from, is not reachable.",
          );
          return;
        }
        expect(settled._tag).toBe("ready");

        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Widevine: yes" }).first().waitFor({ timeout: STEP });
        });
      }),
    300_000,
  );
});
