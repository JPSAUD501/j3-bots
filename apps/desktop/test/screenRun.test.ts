// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ProviderId, SCREEN_PICTURE_SIDE, ServerOrigin } from "@j3-bots/contracts";
import { SCREEN_BAR_PATH, SCREEN_MARKS_PATH } from "@j3-bots/desktop-bridge";
import { SCREEN_JUDGE_INSTRUCTIONS, SCREEN_NAMES_INSTRUCTIONS } from "@j3-bots/prompts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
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

// A bot on the screen (decision 0192), with a scripted model: the shortcut's
// menu item opens its bar and the app gets out of the way; the first time the
// person is asked before anything is seen; then a request typed in the bar
// has the bot write in a page of the browser, ask beside the page's button
// whether to press it, and press it once the person said yes, with the
// computer's own mouse and keyboard, on the screen it was given a picture of,
// and say so under the bar; Stop ends a reply that hangs; and closing the bar
// leaves the app minimized, or brings it back where no window manager
// minimizes it and it was hidden. Needs the web client built and a display
// (`xvfb-run`), as the smoke does. No real site is touched.

const FORM = `<!doctype html><html><head><title>Form</title></head>
<body style="margin:0"><input id="name" style="display:block;width:400px;height:60px">
<button id="send" style="display:block;width:400px;height:60px"
  onclick="document.title = 'Sent ' + document.getElementById('name').value">Send</button>
</body></html>`;

const decodeMiddles = Schema.decodeUnknownEffect(
  Schema.Struct({ name: Schema.String, send: Schema.String }),
);

/** The page of the app's window at `path`, once there is one. */
const windowAt = (app: ElectronApplication, path: string) =>
  Effect.sync(() => app.windows().find((page) => URL.parse(page.url())?.pathname === path)).pipe(
    Effect.filterOrFail(
      (page): page is Page => page !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
  );

/** How each of the app's windows stands, by its page's path. */
const standing = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ BrowserWindow }) =>
      Object.fromEntries(
        BrowserWindow.getAllWindows().map((window) => [
          URL.parse(window.webContents.getURL())?.pathname ?? "",
          window.isMinimized() ? "minimized" : window.isVisible() ? "shown" : "hidden",
        ]),
      ),
    ),
  );

/** How far down the desktop the bar's window is. */
const barTop = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(
      ({ BrowserWindow }, path) =>
        BrowserWindow.getAllWindows()
          .find((window) => URL.parse(window.webContents.getURL())?.pathname === path)
          ?.getBounds().y,
      SCREEN_BAR_PATH,
    ),
  );

/** The two corners of a part of the picture around `middle`, as the bot writes them. */
const aroundOf = (middle: string) => {
  const [x = 0, y = 0] = middle.split(",").map(Number);
  return `${x - 60},${y - 10} ${x + 60},${y + 10}`;
};

/** The bar's button takes no press for a moment after it changed what it does. */
const BUTTON_CHANGES = 500;

/** The middle of the form's field and of its button, as the bot writes a point of its picture. */
const middlesOf = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(
      async ({ screen, webContents }, { url, side }) => {
        const tab = webContents.getAllWebContents().find((each) => each.getURL() === url);
        const { width, height } = screen.getPrimaryDisplay().bounds;
        const scale = Math.min(1, side / Math.max(width, height));
        return tab?.executeJavaScript(`Object.fromEntries(["name", "send"].map((id) => {
          const { x, y, width, height } = document.getElementById(id).getBoundingClientRect();
          const at = (start, page, size) => Math.round((start + page + size / 2) * ${scale});
          // A page knows its window's corner; its tab lies along the window's foot.
          const top = screenY + outerHeight - innerHeight;
          return [id, at(screenX, x, width) + "," + at(top, y, height)];
        }))`);
      },
      { url, side: SCREEN_PICTURE_SIDE },
    ),
  ).pipe(Effect.andThen(decodeMiddles));

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a bot on the screen", (it) => {
  it.effect(
    "asks first, does what it is asked with the mouse and the keyboard, stops, and goes",
    () =>
      Effect.gen(function* () {
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("screen-bot"),
          draft: { name: "Screen Bot", job: "", primary: true },
        });
        const replies: Array<Server.ScriptedReply> = [];
        const scripted = Server.scriptedScreenModel({
          hears: false,
          replies,
          beside: (instructions) => {
            if (instructions === SCREEN_JUDGE_INSTRUCTIONS) return () => "wait";
            return instructions === SCREEN_NAMES_INSTRUCTIONS ? () => "" : null;
          },
        });
        yield* (yield* Server.TestScreenModels).set(ProviderId.make("claude"), scripted.model);
        const { code } = yield* (yield* Server.Devices).startPairing;
        const server = yield* Schema.decodeEffect(ServerOrigin)((yield* Server.origin).origin);
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-screen-" });
        const url = `${yield* fakeSite(FORM)}/`;

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().waitFor({ timeout: STEP }),
        );
        const browser = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          await browser
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await browser.keyboard.insertText(url);
          await browser.keyboard.press("Enter");
          await browser.getByRole("tab", { name: "Form" }).first().waitFor({ timeout: STEP });
        });

        yield* Effect.promise(() =>
          app.evaluate(({ Menu }) =>
            Menu.getApplicationMenu()?.getMenuItemById("onScreen")?.click(),
          ),
        );
        const bar = yield* windowAt(app, SCREEN_BAR_PATH);
        const skin = bar.getByRole("region", { name: "Helping Hand from Screen Bot" });
        const field = bar.getByRole("textbox", { name: "Ask Screen Bot…" });
        yield* Effect.promise(async () => {
          const agree = bar.getByRole("button", { name: "Let Screen Bot start" });
          await agree.waitFor({ timeout: STEP });
          assert.strictEqual(scripted.opened.length, 0, "the model was reached before a yes");
          await agree.click();
          await field.waitFor({ timeout: STEP });
        });
        const during = yield* standing(app).pipe(
          Effect.repeat({
            until: (windows) => windows["/"] !== "shown",
            schedule: Schedule.spaced("100 millis"),
          }),
          Effect.timeout(STEP),
        );
        assert.strictEqual(during["/browser"], "shown", "the browser went with the app");

        const { name, send } = yield* middlesOf(app, url);
        replies.push(
          {
            pieces: [`doing : Filling it in\nclick ${name} : name\ntype : `, "Ação & <b>\n"],
          },
          {
            pieces: [
              `box ${aroundOf(send)} : This sends your name\n`,
              "ask : Send it now?\n",
              `click ${send} : Send\n`,
            ],
          },
          { pieces: ["done : It is ", "sent."] },
          { pieces: ["doing : Thinking\n"], end: "hangs" },
        );
        const place = yield* barTop(app);
        yield* Effect.promise(async () => {
          await field.fill("send my name");
          await field.press("Enter");
          await bar.getByText("Send it now?").waitFor({ timeout: STEP });
        });
        const asks = yield* barTop(app);
        // It leaves its place for the button, where windows can be see-through to draw there at all.
        if (SCREEN_MARKS_PATH in (yield* standing(app))) {
          assert.isAbove(asks ?? 0, place ?? 0);
        }
        yield* Effect.promise(async () => {
          await bar.waitForTimeout(BUTTON_CHANGES);
          await bar.getByRole("button", { name: "Yes" }).click();
          await bar.getByText("It is sent.").first().waitFor({ timeout: STEP });
          await browser
            .getByRole("tab", { name: "Sent Ação & <b>" })
            .first()
            .waitFor({ timeout: STEP });
          assert.include(scripted.turns[0]?.text, "send my name");
          for (const { picture } of scripted.turns) {
            // Null for one the server has already.
            if (picture !== null)
              assert.deepStrictEqual([...picture.subarray(0, 2)], [0xff, 0xd8], "not a JPEG");
          }

          await bar.waitForTimeout(BUTTON_CHANGES);
          await field.fill("and now?");
          await field.press("Enter");
          await bar.getByText("Thinking").waitFor({ timeout: STEP });
          // Its buttons come out as the pointer comes to it.
          await skin.hover();
          await bar.waitForTimeout(BUTTON_CHANGES);
          await bar.getByRole("button", { name: "Stop" }).click();
          await bar.getByText("Stopped").waitFor({ timeout: STEP });
        });
        yield* Effect.sync(scripted.interrupted).pipe(
          Effect.repeat({ until: (times) => times === 1, schedule: Schedule.spaced("50 millis") }),
          Effect.timeout(STEP),
        );

        yield* Effect.promise(async () => {
          await bar.waitForTimeout(BUTTON_CHANGES);
          await bar.getByRole("button", { name: "Close" }).click();
        });
        yield* standing(app).pipe(
          Effect.repeat({
            // The marks' window goes once the hands let go of the keyboard.
            until: (windows) =>
              windows["/"] === (during["/"] === "minimized" ? "minimized" : "shown") &&
              windows[SCREEN_BAR_PATH] !== "shown" &&
              !(SCREEN_MARKS_PATH in windows),
            schedule: Schedule.spaced("100 millis"),
          }),
          Effect.timeout(STEP),
        );
      }).pipe(Effect.scoped),
    { timeout: 120_000 },
  );
});
