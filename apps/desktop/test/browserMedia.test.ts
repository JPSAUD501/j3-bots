// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { it } from "@effect/vitest";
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

// The audio and video of the desktop app's browser: the bar's media button
// pauses and plays a tab's video, puts it in picture in picture and goes to
// its tab, and the page's menu on the video puts it in picture in picture
// too; for a track the page names, it shows its title, artist and artwork,
// and its bar moves it. Needs the web client built and a display
// (`xvfb-run`), as the smoke does. No real site is touched.

/** A video that plays by itself, drawn by the page, with no file to fetch. */
const VIDEO_PAGE = `<!doctype html><html><head><title>Video Page</title></head>
<body style="margin:0"><video id="video" autoplay muted style="display:block;width:480px;height:270px"></video>
<script>
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const drawing = canvas.getContext("2d");
  let frame = 0;
  setInterval(() => {
    drawing.fillStyle = "hsl(" + (frame++ % 360) + " 60% 50%)";
    drawing.fillRect(0, 0, canvas.width, canvas.height);
  }, 40);
  document.getElementById("video").srcObject = canvas.captureStream(25);
</script></body></html>`;

/** A red pixel, as a PNG: the track's artwork. */
const ARTWORK_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * A minute of silence that plays by itself, made by the page, with no file to
 * fetch, which the page names as a track with its artist and artwork.
 */
const AUDIO_PAGE = `<!doctype html><html><head><title>Audio Page</title></head>
<body><audio id="audio" autoplay muted></audio>
<script>
  const rate = 8000;
  const samples = rate * 60;
  const buffer = new ArrayBuffer(44 + samples);
  const view = new DataView(buffer);
  const text = (at, word) => [...word].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  new Uint8Array(buffer, 44).fill(128);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: "Test Song",
    artist: "Test Artist",
    artwork: [{ src: "/art.png", sizes: "96x96", type: "image/png" }],
  });
  document.getElementById("audio").src = URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
</script></body></html>`;

const decodeSeconds = Schema.decodeUnknownSync(Schema.Finite);

/** How far in the audio of the tab at `url` is, in seconds. */
const audioTime = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL() === url && !each.isDestroyed())
          ?.executeJavaScript(`document.getElementById("audio").currentTime`),
      url,
    ),
  ).pipe(Effect.map(decodeSeconds));

const VideoState = Schema.Struct({ paused: Schema.Boolean, inPicture: Schema.Boolean });
const decodeVideoState = Schema.decodeUnknownSync(VideoState);

/** Whether the video of the tab at `url` is paused, and whether it is in picture in picture. */
const videoState = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL() === url && !each.isDestroyed())
          ?.executeJavaScript(
            `({ paused: document.getElementById("video").paused, inPicture: document.pictureInPictureElement !== null })`,
          ),
      url,
    ),
  ).pipe(Effect.map(decodeVideoState));

/** Waits until the video of the tab at `url` is as `wanted` says. */
const videoBecomes = (
  app: ElectronApplication,
  url: string,
  wanted: Partial<typeof VideoState.Type>,
) =>
  videoState(app, url).pipe(
    Effect.repeat({
      until: (now) =>
        (wanted.paused === undefined || now.paused === wanted.paused) &&
        (wanted.inPicture === undefined || now.inPicture === wanted.inPicture),
      schedule: Schedule.spaced("100 millis"),
    }),
    Effect.timeout(STEP),
  );

/** The person right-clicks the page of the tab at `url`, on its video. */
const rightClickVideo = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(({ webContents }, url) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => each.getURL() === url && !each.isDestroyed());
      for (const type of ["mouseDown", "mouseUp"] as const) {
        contents?.sendInputEvent({ type, x: 100, y: 100, button: "right", clickCount: 1 });
      }
    }, url),
  );

/** Opens the bar's media list and presses `button` on its row of the video's tab. */
const inMediaList = (page: Page, button: string) =>
  Effect.promise(async () => {
    await page.getByRole("button", { name: "Audio and video" }).click({ timeout: STEP });
    const list = page.getByRole("dialog", { name: "Audio and video" });
    await list.getByRole("button", { name: button, exact: true }).click({ timeout: STEP });
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "hidden", timeout: STEP });
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the audio and video in the desktop app's browser", (it) => {
  it.effect(
    "pause, play and picture in picture from the bar and the page's menu, and going to the tab",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("media-bot"),
          draft: { name: "Media Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-media-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(VIDEO_PAGE);
        const url = `${site}/`;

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
          await page.keyboard.insertText(url);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Video Page" }).first().waitFor({ timeout: STEP });
        });
        yield* videoBecomes(app, url, { paused: false });

        // The bar's button pauses the video and plays it again.
        yield* inMediaList(page, "Pause");
        yield* videoBecomes(app, url, { paused: true });
        yield* inMediaList(page, "Play");
        yield* videoBecomes(app, url, { paused: false });

        // It puts the video in picture in picture, and the page's menu on the video takes it out.
        yield* inMediaList(page, "Picture in picture");
        yield* videoBecomes(app, url, { inPicture: true });
        yield* rightClickVideo(app, url);
        yield* Effect.promise(() =>
          page
            .getByRole("menuitem", { name: "Picture in picture", exact: true })
            .click({ timeout: STEP }),
        );
        yield* videoBecomes(app, url, { inPicture: false });

        // From another tab, the video's name in the list goes back to its tab.
        yield* Effect.promise(async () => {
          await page.keyboard.press("Control+T");
          await page
            .getByRole("tab", { name: "Video Page", selected: false })
            .first()
            .waitFor({ timeout: STEP });
          await page.getByRole("button", { name: "Audio and video" }).click({ timeout: STEP });
          await page
            .getByRole("dialog", { name: "Audio and video" })
            .getByRole("button", { name: "Video Page" })
            .click({ timeout: STEP });
          await page
            .getByRole("tab", { name: "Video Page", selected: true })
            .first()
            .waitFor({ timeout: STEP });
        });

        // A track the page names shows as the page says, with its artwork, and its bar moves it.
        const audioSite = yield* fakeSite((path) =>
          path === "/art.png" ? { type: "image/png", body: ARTWORK_PNG } : AUDIO_PAGE,
        );
        const audioUrl = `${audioSite}/`;
        yield* Effect.promise(async () => {
          // The new tab in front has the address bar's cursor: what is typed goes to it.
          await page.keyboard.press("Control+T");
          await page
            .getByRole("tab", { name: "New tab", exact: true, selected: true })
            .waitFor({ timeout: STEP });
          await page.keyboard.insertText(audioUrl);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Audio Page" }).first().waitFor({ timeout: STEP });
          await page.getByRole("button", { name: "Audio and video" }).click({ timeout: STEP });
          const list = page.getByRole("dialog", { name: "Audio and video" });
          const track = list.getByRole("button", { name: /Test Song/ });
          await track.waitFor({ timeout: STEP });
          await track.getByText("Test Artist").waitFor({ timeout: STEP });
          await track.locator('img[src^="data:image/jpeg"]').waitFor({ timeout: STEP });
          // The bar's End moves the track to its end.
          await list.getByRole("slider", { name: "Position" }).focus({ timeout: STEP });
          await page.keyboard.press("End");
        });
        yield* audioTime(app, audioUrl).pipe(
          Effect.repeat({ until: (time) => time >= 59, schedule: Schedule.spaced("100 millis") }),
          Effect.timeout(STEP),
        );
      }),
    180_000,
  );
});
