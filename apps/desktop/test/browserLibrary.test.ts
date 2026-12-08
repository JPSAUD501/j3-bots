// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { Page } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser as openWindow,
  pairFromLink,
  STEP,
} from "./electron.ts";

// The development build's bookmarks and history, as the person uses them:
// Ctrl+D on a page fills the star and keeps the page on the bookmarks bar,
// a click on the bar opens it again, Bookmark all tabs keeps every tab's page
// in a new folder there, and a second computer paired with the
// same server lists it on its own bar. The history page finds the visit by
// a word of its title and forgets it. A private window opens the bookmarks
// page in itself, and what it opens from there leaves no visit. A group of
// tabs saved from its editor waits on the bar once it is closed, and opens
// again from there. Needs the web client built and a display (`xvfb-run`),
// as the smoke does. No real site is touched.

const page = (title: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`;

const ADDRESS = "Search or type an address";

/**
 * Pairs the app on `profile` with the test server, and opens the browser's
 * window from the bot's conversation; answers that window.
 */
const openBrowser = (profile: string, botName: string) =>
  Effect.gen(function* () {
    const origin = yield* Server.origin;
    const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
    const { code } = yield* (yield* Server.Devices).startPairing;
    const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
    const main = yield* mainWindow(app);
    yield* pairFromLink(main);
    yield* Effect.promise(() => main.getByText(botName).first().click({ timeout: STEP }));
    return yield* openWindow(app, main);
  });

/** Types `address` into the bar of the tab in front, and waits for its page, `title`. */
const go = (window: Page, address: string, title: string) =>
  Effect.promise(async () => {
    await window.getByRole("combobox", { name: ADDRESS }).first().click({ timeout: STEP });
    await window.keyboard.insertText(address);
    await window.keyboard.press("Enter");
    await window.getByRole("tab", { name: title }).waitFor({ timeout: STEP });
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's bookmarks and history", (it) => {
  it.effect(
    "keeps a page with the star, opens it from the bar, keeps every tab in a folder, lists it on a second computer, forgets its visit from the history page, and opens the bookmarks page in a private window, whose visits the history never keeps",
    () =>
      Effect.gen(function* () {
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("library-bot"),
          draft: { name: "Library Bot", job: "" },
        });
        const fs = yield* FileSystem.FileSystem;
        const timetables = yield* fakeSite(page("Harbor Timetables"));
        const weather = yield* fakeSite(page("Coast Weather"));

        const first = yield* openBrowser(
          yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-library-" }),
          bot.profile.name,
        );
        yield* go(first, `${timetables}/`, "Harbor Timetables");

        // Ctrl+D keeps the page on the bar and opens the star's editor; Enter keeps it as it is.
        yield* Effect.promise(async () => {
          await first.getByRole("combobox", { name: ADDRESS }).first().click({ timeout: STEP });
          await first.keyboard.press("Control+d");
          await first.getByText("Bookmark added").waitFor({ timeout: STEP });
          await first.keyboard.press("Enter");
          await first.getByRole("button", { name: "Edit bookmark" }).waitFor({ timeout: STEP });
        });

        // The bar shows it; another page, and a click on the bar opens it again.
        yield* go(first, `${weather}/`, "Coast Weather");
        yield* Effect.promise(async () => {
          await first
            .getByRole("toolbar", { name: "Bookmarks bar" })
            .getByRole("button", { name: "Harbor Timetables" })
            .click({ timeout: STEP });
          await first.getByRole("tab", { name: "Harbor Timetables" }).waitFor({ timeout: STEP });
        });

        // Bookmark all tabs, from a tab's menu, keeps both pages in a new folder on the bar.
        yield* Effect.promise(async () => {
          await first.keyboard.press("Control+t");
          await first.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP });
        });
        yield* go(first, `${weather}/`, "Coast Weather");
        yield* Effect.promise(async () => {
          await first
            .getByRole("tab", { name: "Coast Weather" })
            .click({ button: "right", timeout: STEP });
          await first
            .getByRole("menuitem", { name: "Bookmark all tabs…" })
            .click({ timeout: STEP });
          await first.getByRole("textbox", { name: "Name" }).fill("Coast trip");
          await first.getByRole("button", { name: "Save" }).click({ timeout: STEP });
          await first
            .getByRole("toolbar", { name: "Bookmarks bar" })
            .getByRole("button", { name: "Coast trip" })
            .click({ timeout: STEP });
          const kept = first.getByRole("menuitem");
          await kept.filter({ hasText: "Coast Weather" }).waitFor({ timeout: STEP });
          // In the tabs' order, each after its site's letter, which stands for its icon.
          const names = await kept.allTextContents();
          const inOrder = ["Harbor Timetables", "Coast Weather"];
          if (
            names.length !== inOrder.length ||
            names.some((name, index) => !name.endsWith(inOrder[index] ?? ""))
          ) {
            throw new Error(`the folder holds ${names.join()}`);
          }
          await first.keyboard.press("Escape");
        });

        // A second computer paired with the same server lists it on its bar, which a new tab shows.
        const second = yield* openBrowser(
          yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-library-second-" }),
          bot.profile.name,
        );
        yield* Effect.promise(() =>
          second
            .getByRole("toolbar", { name: "Bookmarks bar" })
            .getByRole("button", { name: "Harbor Timetables" })
            .waitFor({ timeout: STEP }),
        );

        // The history page finds the visit by a word of its title, and forgets it.
        yield* Effect.promise(async () => {
          await first.getByRole("combobox", { name: ADDRESS }).first().click({ timeout: STEP });
          await first.keyboard.press("Control+h");
          await first.getByRole("heading", { name: "History" }).waitFor({ timeout: STEP });
          await first.getByPlaceholder("Search history").fill("harbor", { timeout: STEP });
          await first.getByRole("button", { name: "More for Harbor Timetables" }).click({
            timeout: STEP,
          });
          await first.getByRole("menuitem", { name: "Remove from history" }).click({
            timeout: STEP,
          });
          await first.getByText("No visits match “harbor”").waitFor({ timeout: STEP });
        });

        // From a private window the bookmarks page opens there, as Chrome's does in Incognito, and
        // a bookmark opened from it is a private tab's visit, which the history never keeps.
        yield* Effect.promise(async () => {
          const opened = first.context().waitForEvent("page", {
            predicate: (each) => URL.parse(each.url())?.pathname === "/browser",
            timeout: STEP,
          });
          await first.getByRole("combobox", { name: ADDRESS }).first().click({ timeout: STEP });
          await first.keyboard.press("Control+Shift+N");
          const privately = await opened;
          await privately.getByText("You’re browsing privately").waitFor({ timeout: STEP });
          await privately.getByRole("combobox", { name: ADDRESS }).first().click({ timeout: STEP });
          await privately.keyboard.press("Control+Shift+O");
          await privately.getByRole("tab", { name: "Bookmarks" }).waitFor({ timeout: STEP });
          assert.strictEqual(await first.getByRole("tab", { name: "Bookmarks" }).count(), 0);
          await privately
            .getByRole("button", { name: /Harbor Timetables.*127\.0\.0\.1/ })
            .click({ timeout: STEP });
          await privately.getByRole("tab", { name: "Harbor Timetables" }).waitFor({
            timeout: STEP,
          });
          const search = first.getByPlaceholder("Search history");
          // Every visit listed again, then a search asked anew.
          await search.fill("", { timeout: STEP });
          await first
            .getByRole("button", { name: "More for Coast Weather" })
            .waitFor({ timeout: STEP });
          await search.fill("harbor", { timeout: STEP });
          await first.getByText("No visits match “harbor”").waitFor({ timeout: STEP });
        });
      }),
    240_000,
  );

  it.effect(
    "saves a group of tabs from its editor, keeps it on the bar once it is closed, and opens it again from there",
    () =>
      Effect.gen(function* () {
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("groups-bot"),
          draft: { name: "Groups Bot", job: "" },
        });
        const fs = yield* FileSystem.FileSystem;
        const ferries = yield* fakeSite(page("Ferry Times"));
        const hotels = yield* fakeSite(page("Island Hotels"));
        const window = yield* openBrowser(
          yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-groups-" }),
          bot.profile.name,
        );
        yield* go(window, `${ferries}/`, "Ferry Times");
        yield* Effect.promise(async () => {
          await window.keyboard.press("Control+t");
          await window.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP });
        });
        yield* go(window, `${hotels}/`, "Island Hotels");
        // A tab outside the group, so the window stays as the group closes.
        yield* Effect.promise(async () => {
          await window.keyboard.press("Control+t");
          await window.getByRole("tab", { name: "New tab" }).waitFor({ timeout: STEP });
        });

        const fromMenu = (tab: string, ...rows: ReadonlyArray<string>) =>
          Effect.promise(async () => {
            await window.getByRole("tab", { name: tab }).click({ button: "right", timeout: STEP });
            for (const [index, row] of rows.entries()) {
              const item = window.getByRole("menuitem", { name: row, exact: true });
              await (index < rows.length - 1
                ? item.hover({ timeout: STEP })
                : item.click({ timeout: STEP }));
            }
          });
        // Both tabs in a group named Island trip.
        yield* fromMenu("Ferry Times", "Add tab to new group");
        yield* Effect.promise(async () => {
          const name = window.getByRole("textbox", { name: "Name this group" });
          await name.waitFor({ timeout: STEP });
          await window.waitForFunction(
            () => document.activeElement?.getAttribute("placeholder") === "Name this group",
            null,
            { timeout: STEP },
          );
          await window.keyboard.insertText("Island trip");
          await window.keyboard.press("Enter");
          await name.waitFor({ state: "detached", timeout: STEP });
        });
        yield* fromMenu("Island Hotels", "Add tab to group", "Island trip");

        // The strip's chip, which says whether the group is open; the bar's says nothing of it.
        const stripChip = window.locator("button[aria-expanded]", { hasText: "Island trip" });
        const barChip = window
          .getByRole("toolbar", { name: "Bookmarks bar" })
          .getByRole("button", { name: "Island trip · 2 tabs", exact: true });
        const saveSwitch = window.getByRole("switch", { name: "Save group" });

        // Saved from its editor, it shows on the bar.
        yield* Effect.promise(async () => {
          await stripChip.click({ button: "right", timeout: STEP });
          await saveSwitch.click({ timeout: STEP });
          await barChip.waitFor({ timeout: STEP });
          if (!(await saveSwitch.isChecked())) throw new Error("the switch went back off");
        });

        // Closed, its tabs go, and it stays on the bar.
        yield* Effect.promise(async () => {
          await window.getByRole("button", { name: "Close group" }).click({ timeout: STEP });
          await window.getByRole("tab", { name: "Ferry Times" }).waitFor({
            state: "detached",
            timeout: STEP,
          });
          await barChip.waitFor({ timeout: STEP });
        });

        // A click on the bar opens it again, whole, as the saved group.
        yield* Effect.promise(async () => {
          await barChip.click({ timeout: STEP });
          await window.getByRole("tab", { name: "Ferry Times" }).waitFor({ timeout: STEP });
          await window.getByRole("tab", { name: "Island Hotels" }).waitFor({ timeout: STEP });
          await stripChip.click({ button: "right", timeout: STEP });
          await saveSwitch.waitFor({ timeout: STEP });
          if (!(await saveSwitch.isChecked())) throw new Error("the group opened is not saved");
          await window.keyboard.press("Escape");
        });
      }),
    240_000,
  );
});
