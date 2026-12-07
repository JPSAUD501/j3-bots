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

// The reading list in the desktop app's browser's side panel: the page in
// front added from the menu, the panel beside the page, which gives it its
// room, the page marked read and taken off, through the server, which keeps
// the list. Needs the web client built and a display (`xvfb-run`), as the
// smoke does. No real site is touched.

const PAGE = `<!doctype html><html><head><title>Harbor Notes</title></head>
<body><p>Notes from the harbor.</p></body></html>`;

/** How wide the view of the page at `site` is, in the window. */
const viewWidth = (app: ElectronApplication, site: string) =>
  Effect.promise(() =>
    app.evaluate(({ BaseWindow, WebContentsView }, site) => {
      for (const window of BaseWindow.getAllWindows()) {
        for (const view of window.contentView.children) {
          if (view instanceof WebContentsView && view.webContents.getURL().startsWith(site)) {
            return view.getBounds().width;
          }
        }
      }
      return 0;
    }, site),
  );

/** Waits until the view of the page at `site` is as `until` wants it. */
const widthUntil = (app: ElectronApplication, site: string, until: (width: number) => boolean) =>
  viewWidth(app, site).pipe(
    Effect.repeat({ until, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

const click = (page: Page, role: "button" | "menuitem", name: string) =>
  Effect.promise(() => page.getByRole(role, { name, exact: true }).click({ timeout: STEP }));

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the reading list in the desktop app's browser", (it) => {
  it.effect(
    "adds the page from the menu beside it, marks it read and takes it off",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("reading-bot"),
          draft: { name: "Reading Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-reading-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(PAGE);

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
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
          await page.getByRole("tab", { name: "Harbor Notes" }).first().waitFor({ timeout: STEP });
        });
        const whole = yield* widthUntil(app, site, (width) => width > 0);

        // From the menu: the panel opens beside the page, which is that much narrower.
        yield* click(page, "button", "Menu");
        // Hovered, as a person reaches it: a click as it opens on the hover closes it again.
        yield* Effect.promise(() =>
          page
            .getByRole("menuitem", { name: "Reading list", exact: true })
            .hover({ timeout: STEP }),
        );
        yield* click(page, "menuitem", "Add tab to reading list");
        const panel = page.getByRole("complementary", { name: "Reading list" });
        yield* Effect.promise(async () => {
          await panel.getByRole("heading", { name: "Unread" }).waitFor({ timeout: STEP });
          await panel.getByRole("button", { name: "Harbor Notes" }).waitFor({ timeout: STEP });
        });
        const narrowed = yield* widthUntil(app, site, (width) => width < whole);
        assert.isAtMost(narrowed, whole - 300);
        // On the list to read already: not added again.
        assert.isTrue(
          yield* Effect.promise(() =>
            panel.getByRole("button", { name: "Add current tab" }).isDisabled(),
          ),
        );

        // Read: under its own heading, and the tab can go on again.
        yield* Effect.promise(async () => {
          await panel.getByRole("button", { name: "Harbor Notes" }).hover({ timeout: STEP });
          await panel.getByRole("button", { name: "Mark as read" }).click({ timeout: STEP });
          await panel
            .getByRole("heading", { name: "Read", exact: true })
            .waitFor({ timeout: STEP });
          await panel
            .getByRole("button", { name: "Add current tab" })
            .and(page.locator(":enabled"))
            .waitFor({ timeout: STEP });
        });

        // Taken off: the list is empty.
        yield* Effect.promise(async () => {
          await panel.getByRole("button", { name: "Harbor Notes" }).hover({ timeout: STEP });
          await panel
            .getByRole("button", { name: "Remove from reading list" })
            .click({ timeout: STEP });
          await panel
            .getByText("Pages you add to the reading list show here.")
            .waitFor({ timeout: STEP });
        });

        // Closed, the page has its room again.
        yield* click(page, "button", "Close side panel");
        yield* widthUntil(app, site, (width) => width === whole);
      }),
    180_000,
  );
});
