// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { Locator, Page } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// A link or text dropped on the desktop app's browser: on a tab it opens
// there, on the strip's new tab button in a new tab, and on a new tab in
// that tab. The drops are the window page's own events, as a drag from a
// page or another app ends in it. Needs the web client built and a display
// (`xvfb-run`), as the smoke does. No real site is touched.

const pageNamed = (path: string) => {
  const name = `${path.slice(1, 2).toUpperCase()}${path.slice(2)} Page`;
  return `<!doctype html><html><head><title>${name}</title></head><body>${name}</body></html>`;
};

/**
 * Drags `data`, by type, over `target` and drops it there, `across` of the
 * way along it: its middle unless said.
 */
const dropOn = (
  page: Page,
  target: Locator,
  data: Readonly<Record<string, string>>,
  across = 0.5,
) =>
  Effect.promise(async () => {
    const dataTransfer = await page.evaluateHandle((data) => {
      const carried = new DataTransfer();
      for (const [type, value] of Object.entries(data)) carried.setData(type, value);
      return carried;
    }, data);
    const box = await target.boundingBox({ timeout: STEP });
    if (box === null) throw new Error("nothing to drop on");
    const at = { clientX: box.x + box.width * across, clientY: box.y + box.height / 2 };
    await target.dispatchEvent("dragenter", { dataTransfer, ...at });
    await target.dispatchEvent("dragover", { dataTransfer, ...at });
    await target.dispatchEvent("drop", { dataTransfer, ...at });
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("dropping on the desktop app's browser", (it) => {
  it.effect(
    "opens a link dropped on a tab there, one dropped between two tabs or on the strip in a new tab, and text dropped on a new tab in it",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("drop-bot"),
          draft: { name: "Drop Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-drop-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(pageNamed);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        const tabs = page.getByRole("tab");
        const tabNamed = (name: string) => page.getByRole("tab", { name, exact: true });
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/first`);
          await page.keyboard.press("Enter");
          await tabNamed("First Page").waitFor({ timeout: STEP });
        });

        // A link dropped on the tab opens in it.
        yield* dropOn(page, tabNamed("First Page"), {
          "text/uri-list": `${site}/second`,
          "text/plain": `${site}/second`,
        });
        yield* Effect.promise(async () => {
          await tabNamed("Second Page").waitFor({ timeout: STEP });
          if ((await tabs.count()) !== 1) throw new Error(`${await tabs.count()} tabs, not 1`);
        });

        // A link dropped on the strip's new tab button opens in a new tab, in front.
        yield* dropOn(page, page.getByRole("button", { name: "New tab", exact: true }).first(), {
          "text/uri-list": `${site}/third`,
        });
        yield* Effect.promise(async () => {
          await page
            .getByRole("tab", { name: "Third Page", exact: true, selected: true })
            .waitFor({ timeout: STEP });
          await tabNamed("Second Page").waitFor({ timeout: STEP });
        });

        // A link dropped near the left edge of the first tab opens in a new tab before it.
        yield* dropOn(page, tabNamed("Second Page"), { "text/uri-list": `${site}/fifth` }, 0.1);
        yield* Effect.promise(async () => {
          await page
            .getByRole("tab", { name: "Fifth Page", exact: true, selected: true })
            .waitFor({ timeout: STEP });
          // The first tab of the strip, once the tabs have moved there.
          await page.waitForFunction(
            () => document.querySelector('[role="tab"]')?.textContent?.includes("Fifth Page"),
            null,
            { timeout: STEP },
          );
        });

        // An address dropped as text on a new tab opens in that tab.
        yield* Effect.promise(async () => {
          await page.keyboard.press("Control+T");
          await page
            .getByRole("tab", { name: "New tab", exact: true, selected: true })
            .waitFor({ timeout: STEP });
        });
        // On a tile of the sites visited, which lies on the new tab's page.
        const { host, hostname } = new URL(site);
        yield* dropOn(page, page.getByRole("button", { name: hostname }).first(), {
          "text/plain": `${host}/fourth`,
        });
        yield* Effect.promise(async () => {
          await page
            .getByRole("tab", { name: "Fourth Page", exact: true, selected: true })
            .waitFor({ timeout: STEP });
          if ((await tabs.count()) !== 4) throw new Error(`${await tabs.count()} tabs, not 4`);
        });
      }),
    180_000,
  );
});
