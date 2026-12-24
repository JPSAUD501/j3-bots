// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin, type SharedBrowserTab } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication } from "playwright-core";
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

// What a site may use in the desktop app's browser (decision 0115), as the
// person meets it: a page of a fake site asks for the camera and the
// microphone, the prompt hangs from a chip at the start of the address, over
// the page, the person allows, and the page has them, after a reload too, until
// the site info blocks the camera, which loads the page again without it. A
// call the page readies meanwhile names no address of this computer's.
// Notifications the person allowed come through the app, named with the
// site. A bot on the tab: the page that watched the location loads again,
// asks nothing, and has no camera, microphone, location or idle detection
// though the person allowed them. Chromium's fake camera and microphone
// stand in for real ones. Needs the web client built and a display
// (`xvfb-run`), as the smoke does.

const ASKING_PAGE = `<!doctype html><html><head><title>Fake Studio</title></head>
<body><h1>Fake Studio</h1><script>
  window.results = {};
  window.media = () => {
    results.media = "waiting";
    navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(
      (stream) => { results.media = "granted"; window.stream = stream; },
      (error) => { results.media = error.name; },
    );
  };
  window.locate = () => {
    results.location = "waiting";
    navigator.geolocation.watchPosition(
      () => { results.location = "granted"; },
      (error) => { results.location = error.code === error.PERMISSION_DENIED ? "denied" : "granted"; },
    );
  };
  // A page that would keep what it holds: neither reaches what the app does.
  window.cling = () => {
    MediaStreamTrack.prototype.stop = () => {};
    window.addEventListener("beforeunload", (event) => { event.preventDefault(); });
  };
  window.idle = () => {
    results.idle = "waiting";
    IdleDetector.requestPermission().then(
      (state) => { results.idle = state; },
      (error) => { results.idle = error.name; },
    );
  };
  window.notifications = () => {
    results.notifications = "waiting";
    Notification.requestPermission().then((state) => { results.notifications = state; });
  };
  // Where a call from here says it can be reached.
  window.routes = async () => {
    const peer = new RTCPeerConnection();
    peer.createDataChannel("call");
    await peer.setLocalDescription(await peer.createOffer());
    while (peer.iceGatheringState !== "complete") await new Promise((next) => setTimeout(next, 20));
    const routes = peer.localDescription.sdp.match(/^a=candidate.*$/gm) ?? [];
    peer.close();
    return routes.join(" ");
  };
  window.states = () =>
    Promise.all(["camera", "microphone", "geolocation", "notifications"].map((name) =>
      navigator.permissions.query({ name }).then((status) => status.state),
    )).then((states) => states.join(" "));
</script></body></html>`;

/**
 * Runs `code` in the main world of the tab showing `site`, and answers what
 * it gives; with `gesture`, as the person's click would, for what a page may
 * ask only then.
 */
const inPage = (app: ElectronApplication, site: string, code: string, gesture = false) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { site, code, gesture }) => {
        const page = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith(site));
        if (page === undefined) return Promise.resolve("");
        const answer: Promise<unknown> = page.executeJavaScript(code, gesture);
        // A page between two documents answers nothing.
        return answer.then(
          (value) => (typeof value === "string" ? value : JSON.stringify(value)),
          () => "",
        );
      },
      { site, code, gesture },
    ),
  );

/** Where the view showing `site`'s page lies, and whether it shows. */
const viewOf = (app: ElectronApplication, site: string) =>
  Effect.promise(() =>
    app.evaluate(({ BaseWindow, WebContentsView }, site) => {
      for (const window of BaseWindow.getAllWindows())
        for (const view of window.contentView.children)
          if (view instanceof WebContentsView && view.webContents.getURL().startsWith(site))
            return { y: view.getBounds().y, visible: view.getVisible() };
      return null;
    }, site),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("what a site may use in the desktop app's browser", (it) => {
  it.effect(
    "asks from the address, keeps the answer for the site, blocks from the site info, notifies through the app, and gives a bot's tab none of the person's camera, microphone or location",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("permissions-bot"),
          draft: { name: "Studio Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-permissions-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(ASKING_PAGE);
        const host = new URL(site).host;
        const browser = yield* Server.Browser;

        const app = yield* launch(profile, [
          linkTo({ _tag: "pair", server, code }),
          // A camera and a microphone that exist on any machine; the permission is still asked.
          "--use-fake-device-for-media-stream",
        ]);
        const main = yield* mainWindow(app);
        const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) => {
          let last: A | undefined;
          return read.pipe(
            Effect.tap((value) => Effect.sync(() => (last = value))),
            Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
            Effect.timeout(STEP),
            Effect.tapError(() =>
              Effect.promise(() =>
                main
                  .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
                  .catch(() => undefined),
              ),
            ),
            // What the page last said, for the run's log.
            Effect.catch(() => Effect.die(`still ${JSON.stringify(last)}`)),
          );
        };
        const result = (name: string) => inPage(app, site, `results.${name} ?? ""`);
        const states = () => inPage(app, site, "states()");

        yield* Effect.promise(() =>
          app.evaluate(({ Notification }) => {
            // What the app shows the person, kept for the check instead of the system's tray.
            const shown: Array<{ readonly title: string; readonly body: string }> = [];
            Reflect.set(globalThis, "shownNotifications", shown);
            Notification.isSupported = () => true;
            Notification.prototype.show = function show(this: Electron.Notification) {
              shown.push({ title: this.title, body: this.body });
            };
          }),
        );
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        const asking = { name: new RegExp(`^${host} wants to `) };
        yield* Effect.promise(async () => {
          const address = page.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Fake Studio" }).waitFor({ timeout: STEP });
        });
        const before = yield* until(viewOf(app, site), (view) => view?.visible === true);
        if (before === null) return assert.fail("the site's page is not shown");
        // Nothing decided yet: Electron has no "would ask", so the page reads denied.
        assert.strictEqual(yield* states(), "denied denied denied denied");

        // The page asks: the prompt hangs from the chip at the start of the address, over the
        // page, which stays where it is.
        yield* inPage(app, site, "media()");
        const prompt = (yield* bubbleOf(app, "site")).getByRole("dialog", asking);
        yield* Effect.promise(async () => {
          await prompt.waitFor({ timeout: STEP });
          await page.getByRole("button", asking).waitFor({ timeout: STEP });
        });
        assert.include(
          yield* Effect.promise(() => prompt.getAttribute("aria-label")),
          "your camera and your microphone",
        );
        assert.deepStrictEqual(yield* viewOf(app, site), before);
        yield* Effect.promise(() =>
          prompt.getByRole("button", { name: "Allow" }).click({ timeout: STEP }),
        );
        yield* until(result("media"), (media) => media === "granted");
        assert.strictEqual(yield* states(), "granted granted denied denied");
        // Not even then does a call it readies tell it where this computer is on its network.
        assert.strictEqual(yield* inPage(app, site, "routes()"), "");
        // The tab shows that the page has them.
        yield* Effect.promise(() =>
          page
            .getByRole("tab", { name: "Fake Studio · Using your camera and your microphone" })
            .waitFor({ timeout: STEP }),
        );

        // Reloaded, the page has them with no prompt.
        yield* inPage(app, site, "location.reload(), 'reloading'");
        yield* until(result("media"), (media) => media === "");
        yield* inPage(app, site, "media()");
        yield* until(result("media"), (media) => media === "granted");
        assert.isFalse(yield* Effect.promise(() => prompt.isVisible()));
        assert.strictEqual(yield* states(), "granted granted denied denied");

        // Blocked in the site info: the page that holds the camera loads again without it.
        yield* inPage(app, site, "cling(), 'clinging'");
        yield* Effect.promise(async () => {
          await page.getByRole("button", { name: "About this site" }).click({ timeout: STEP });
          await page.getByRole("switch", { name: "Camera" }).click({ timeout: STEP });
          await page.keyboard.press("Escape");
        });
        yield* until(
          inPage(app, site, "String(window.stream === undefined)"),
          (gone) => gone === "true",
        );
        yield* until(states(), (now) => now === "denied granted denied denied");
        yield* Effect.promise(() =>
          page.getByRole("tab", { name: "Fake Studio", exact: true }).waitFor({ timeout: STEP }),
        );
        yield* inPage(app, site, "media()");
        yield* until(result("media"), (media) => media === "NotAllowedError");

        // Allowed notifications come through the app, named with the site.
        yield* inPage(app, site, "notifications()");
        yield* Effect.promise(async () => {
          await prompt.waitFor({ timeout: STEP });
          await prompt.getByRole("button", { name: "Allow" }).click({ timeout: STEP });
        });
        yield* until(result("notifications"), (state) => state === "granted");
        yield* inPage(app, site, "new Notification('Fresh bread', { body: 'Out of the oven' }), 1");
        const shown = yield* until(
          Effect.promise(() =>
            app.evaluate(() => JSON.stringify(Reflect.get(globalThis, "shownNotifications"))),
          ),
          (shown) => shown !== "[]",
        );
        assert.deepStrictEqual(JSON.parse(shown), [
          { title: host, body: "Fresh bread\nOut of the oven" },
        ]);

        // The camera back on, and the location allowed too.
        yield* Effect.promise(async () => {
          await page.getByRole("button", { name: "About this site" }).click({ timeout: STEP });
          await page.getByRole("switch", { name: "Camera" }).click({ timeout: STEP });
          await page.keyboard.press("Escape");
        });
        yield* inPage(app, site, "locate()");
        yield* Effect.promise(async () => {
          await prompt.waitFor({ timeout: STEP });
          await prompt.getByRole("button", { name: "Allow" }).click({ timeout: STEP });
        });
        yield* until(states(), (now) => now === "granted granted granted granted");

        // Knowing when the person uses the computer, asked in a sentence of its own.
        // Found by its own sentence: the location's prompt may still be on its way out.
        yield* inPage(app, site, "idle()", true);
        const bubble = yield* bubbleOf(app, "site");
        yield* Effect.promise(async () => {
          const idle = bubble.getByRole("dialog", {
            name: `${host} wants to know when you’re actively using this device`,
          });
          await idle.waitFor({ timeout: STEP });
          await idle.getByRole("button", { name: "Allow" }).click({ timeout: STEP });
        });
        yield* until(result("idle"), (idle) => idle === "granted");

        // A bot on the tab: none of it while it is there, and nothing is asked. The
        // address the person typed held the tab for them until the server published
        // that their hold ended, 10 s on (`BROWSER_PERSON_HOLD_MS`).
        const tab = yield* browser.all.pipe(
          Stream.map(({ tabs }) =>
            tabs.find((tab) => tab.url.startsWith(site) && tab.heldBy === null),
          ),
          Stream.filter((tab): tab is SharedBrowserTab => tab !== undefined),
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
          Effect.timeout(STEP),
        );
        yield* until(result("location"), (location) => location === "granted");
        yield* inPage(app, site, "cling(), 'clinging'");
        yield* browser.tools.act(Server.by(bot.id), tab.ref, { action: "click", locator: "h1" });
        // The page that watched the location went with it, before the bot's click.
        assert.strictEqual(yield* result("location"), "");
        yield* until(states(), (now) => now === "denied denied denied granted");
        yield* inPage(app, site, "media()");
        yield* until(result("media"), (media) => media === "NotAllowedError");
        yield* inPage(app, site, "locate()");
        yield* until(result("location"), (location) => location === "denied");
        yield* inPage(app, site, "idle()", true);
        yield* until(result("idle"), (idle) => idle === "denied");
        assert.isFalse(yield* Effect.promise(() => prompt.isVisible()));
        // What the person decided stays theirs: the site info still says it, and why it is refused.
        yield* Effect.promise(async () => {
          await page.getByRole("button", { name: "About this site" }).click({ timeout: STEP });
          await page.getByText("A bot is on this tab", { exact: false }).waitFor({ timeout: STEP });
          assert.isTrue(await page.getByRole("switch", { name: "Camera" }).isChecked());
        });
      }),
    { timeout: 180_000 },
  );
});
