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

// A screenshot of the page in the desktop app's browser, from Ctrl+Shift+S:
// taken of what the tab shows, or the whole page, then cut to an area dragged
// on it and drawn on before it is copied, or saved where the person picks.
// Needs the web client built and a display (`xvfb-run`), as the smoke does.
// No real site is touched.

/** How tall the fake page is, in CSS pixels: well past the window. */
const TALL = 3000;
const TALL_PAGE = `<!doctype html><html><head><title>Tall Page</title></head>
<body style="margin:0"><div style="height:${TALL}px;background:linear-gradient(#c33,#33c)">Tall</div></body></html>`;

const Picture = Schema.Struct({
  width: Schema.Number,
  height: Schema.Number,
  green: Schema.Number,
});
const decodePicture = Schema.decodeUnknownSync(Picture);

/**
 * The picture on the clipboard once one is there: its size, and how many of
 * its pixels are the pen's green. The clipboard is emptied first.
 */
const copied = (app: ElectronApplication, copy: Effect.Effect<void>) =>
  Effect.gen(function* () {
    yield* Effect.promise(() => app.evaluate(({ clipboard }) => clipboard.clear()));
    yield* copy;
    return yield* Effect.promise(() =>
      app.evaluate(async ({ clipboard, nativeImage }) => {
        const [item] = await clipboard.read();
        if (item === undefined || !item.types.includes("image/png")) return null;
        const blob = await item.getType("image/png");
        const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
        const pixels = image.toBitmap();
        let green = 0;
        // BGRA, near #43a047.
        for (let at = 0; at < pixels.length; at += 4) {
          const near = (value: number | undefined, to: number) =>
            value !== undefined && Math.abs(value - to) < 24;
          if (near(pixels[at], 0x47) && near(pixels[at + 1], 0xa0) && near(pixels[at + 2], 0x43))
            green++;
        }
        return { ...image.getSize(), green };
      }),
    ).pipe(
      Effect.repeat({
        until: (picture) => picture !== null,
        schedule: Schedule.spaced("100 millis"),
      }),
      Effect.timeout(STEP),
      Effect.map(decodePicture),
    );
  });

/** Opens the editor with Ctrl+Shift+S, on what the tab shows. */
const openEditor = (page: Page) =>
  Effect.promise(async () => {
    await page.keyboard.press("Control+Shift+S");
    await page.getByRole("dialog", { name: "Screenshot of this page" }).waitFor({ timeout: STEP });
    await page.getByRole("application").waitFor({ timeout: STEP });
  });

const press = (page: Page, button: string) =>
  Effect.promise(() =>
    page.getByRole("button", { name: button, exact: true }).click({ timeout: STEP }),
  );

/** Drags on the picture from one point to another, each a fraction of its size. */
const drag = (page: Page, from: readonly [number, number], to: readonly [number, number]) =>
  Effect.promise(async () => {
    const box = await page.getByRole("application").boundingBox({ timeout: STEP });
    if (box === null) throw new Error("The picture is not shown.");
    const at = ([x, y]: readonly [number, number]) =>
      [box.x + box.width * x, box.y + box.height * y] as const;
    await page.mouse.move(...at(from));
    await page.mouse.down();
    await page.mouse.move(...at(to), { steps: 8 });
    await page.mouse.up();
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a screenshot in the desktop app's browser", (it) => {
  it.effect(
    "copies what the tab shows, the whole page and an area drawn on, and saves one where the person picks",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("shot-bot"),
          draft: { name: "Shot Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-shot-" });
        const saved = `${yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-shot-saved-" })}/tall.png`;
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(TALL_PAGE);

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
          await page.getByRole("tab", { name: "Tall Page" }).first().waitFor({ timeout: STEP });
        });

        // What the tab shows: as wide as the page, shorter than it.
        const shown = yield* copied(app, Effect.andThen(openEditor(page), press(page, "Copy")));
        yield* Effect.promise(() =>
          page.getByRole("status").getByText("Screenshot copied").waitFor({ timeout: STEP }),
        );
        assert.isAbove(shown.height, 100);
        assert.isBelow(shown.height, TALL);

        // The whole page: all of its height, taken anew once it is picked.
        const whole = yield* copied(
          app,
          Effect.gen(function* () {
            yield* openEditor(page);
            yield* Effect.promise(async () => {
              await page.getByRole("radio", { name: "Whole page" }).click({ timeout: STEP });
              await page
                .getByRole("radio", { name: "Whole page", checked: true })
                .waitFor({ timeout: STEP });
            });
            yield* press(page, "Copy");
          }),
        );
        assert.isAtLeast(whole.height, TALL);
        // The page's own width: the tab's, less its scroll bar.
        assert.isAtMost(whole.width, shown.width);
        assert.isAbove(whole.width, shown.width - 40);

        // An area dragged on the picture, half its width and two fifths of its height.
        const area = yield* copied(
          app,
          Effect.gen(function* () {
            yield* openEditor(page);
            yield* drag(page, [0.1, 0.1], [0.6, 0.5]);
            yield* press(page, "Copy");
          }),
        );
        assert.closeTo(area.width, shown.width * 0.5, 4);
        assert.closeTo(area.height, shown.height * 0.4, 4);

        // A line drawn with the green pen, and none once undone.
        const drawn = yield* copied(
          app,
          Effect.gen(function* () {
            yield* openEditor(page);
            yield* press(page, "Pen");
            yield* Effect.promise(() =>
              page.getByRole("radio", { name: "Green" }).click({ timeout: STEP }),
            );
            yield* drag(page, [0.2, 0.5], [0.8, 0.5]);
            yield* press(page, "Copy");
          }),
        );
        assert.equal(drawn.width, shown.width);
        assert.isAbove(drawn.green, 200);
        const undone = yield* copied(
          app,
          Effect.gen(function* () {
            yield* openEditor(page);
            yield* press(page, "Pen");
            yield* drag(page, [0.2, 0.5], [0.8, 0.5]);
            yield* Effect.promise(() => page.keyboard.press("Control+Z"));
            yield* press(page, "Copy");
          }),
        );
        assert.equal(undone.green, 0);

        // Text typed where the picture is clicked.
        const typed = yield* copied(
          app,
          Effect.gen(function* () {
            yield* openEditor(page);
            yield* press(page, "Text");
            yield* Effect.promise(async () => {
              await page.getByRole("radio", { name: "Green" }).click({ timeout: STEP });
              const box = await page.getByRole("application").boundingBox({ timeout: STEP });
              if (box === null) throw new Error("The picture is not shown.");
              await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.5);
              await page
                .getByRole("textbox", { name: "Text to add" })
                .pressSequentially("Hello", { timeout: STEP });
              await page.keyboard.press("Enter");
            });
            yield* press(page, "Copy");
          }),
        );
        assert.isAbove(typed.green, 20);

        // Saved where the person picks: the save dialog answers with a file of the test's.
        yield* Effect.promise(() =>
          app.evaluate(({ dialog }, saved) => {
            dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: saved });
          }, saved),
        );
        yield* openEditor(page);
        yield* press(page, "Save…");
        yield* Effect.promise(() =>
          page.getByRole("status").getByText("Screenshot saved").waitFor({ timeout: STEP }),
        );
        const file = yield* fs.readFile(saved);
        // A PNG's signature.
        assert.deepStrictEqual([...file.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
      }),
    180_000,
  );
});
