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
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// Reader mode in the desktop app's browser: on an article, the address bar's
// button shows the article over the page, which a screen reader reads alone,
// and leaves the page's own styles as they are; the button again shows
// the page. A bot's step on the tab gets the page itself, the article gone
// before the step runs, and the button is gone while the bot is on it. Needs
// the web client built and a display (`xvfb-run`), as the smoke does. No real
// site is touched.

const SENTENCE =
  "Bread rises slowly in a cool kitchen, and the long rest gives the dough the time it needs to grow a deep and even flavor. ";
const ARTICLE_PAGE = `<!doctype html><html lang="en"><head><title>Slow Bread</title></head><body>
<nav><a href="/">Home</a> <a href="/shop">Shop the bakery</a></nav>
<aside><p>Sign up for our newsletter and never miss a sale.</p></aside>
<article><h1>Slow Bread</h1>
${["One", "Two", "Three", "Four", "Five", "Six"].map((step) => `<p>${step}. ${SENTENCE.repeat(3)}</p>`).join("\n")}
</article></body></html>`;

const PageShows = Schema.Struct({
  reader: Schema.Boolean,
  onTop: Schema.Boolean,
  pageStyled: Schema.Boolean,
});
const decodePageShows = Schema.decodeUnknownSync(PageShows);

/**
 * Whether the tab at `url` has its article, whether the article is what the
 * view shows at its middle, and whether the page's root and body still have
 * no style of the app's.
 */
const pageShows = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL() === url && !each.isDestroyed())
          ?.executeJavaScript(
            `({
              reader: document.querySelector("j3-reader") !== null,
              onTop: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.localName === "j3-reader",
              pageStyled: document.documentElement.getAttribute("style") !== null || document.body.getAttribute("style") !== null,
            })`,
          ),
      url,
    ),
  ).pipe(Effect.map(decodePageShows));

const pageBecomes = (app: ElectronApplication, url: string, reader: boolean) =>
  pageShows(app, url).pipe(
    Effect.repeat({
      until: (now) => now.reader === reader && now.onTop === reader,
      schedule: Schedule.spaced("100 millis"),
    }),
    Effect.timeout(STEP),
  );

/** Runs `code` as the page's own script in the tab at `url`, and what it gives. */
const pageRuns = (app: ElectronApplication, url: string, code: string) =>
  Effect.promise((): Promise<unknown> =>
    app.evaluate(
      ({ webContents }, { url, code }) =>
        webContents
          .getAllWebContents()
          .find((each) => each.getURL() === url && !each.isDestroyed())
          ?.executeJavaScript(code),
      { url, code },
    ),
  );

const decodeNames = Schema.decodeUnknownSync(Schema.Array(Schema.String));

/** Every name in the accessibility tree of the tab at `url`: what the person's screen reader reads. */
const readAloud = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(async ({ webContents }, url) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => each.getURL() === url && !each.isDestroyed());
      if (contents === undefined) return [];
      const tree: { nodes?: Array<{ ignored?: boolean; name?: { value?: unknown } }> } =
        await contents.debugger.sendCommand("Accessibility.getFullAXTree");
      // A node the tree keeps as ignored is one no screen reader reads.
      return (tree.nodes ?? []).flatMap((node) =>
        node.ignored !== true && typeof node.name?.value === "string" && node.name.value !== ""
          ? [node.name.value]
          : [],
      );
    }, url),
  ).pipe(Effect.map((names) => decodeNames(names).join("\n")));

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("reader mode in the desktop app's browser", (it) => {
  it.effect(
    "shows an article over its page and the page again, and gives way to a bot",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("reader-bot"),
          draft: { name: "Reader Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-reader-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(ARTICLE_PAGE);
        const browser = yield* Server.Browser;
        /** The tab at `url` as the server lists it, once `done` takes it. */
        const listed = (url: string, done: (tab: SharedBrowserTab) => boolean) =>
          browser.all.pipe(
            Stream.map(({ tabs }) => tabs.find((tab) => tab.url === url && done(tab))),
            Stream.filter((tab) => tab !== undefined),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
            Effect.timeout(STEP),
          );

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        const url = `${site}/`;
        yield* Effect.promise(async () => {
          await page
            .getByRole("combobox", { name: "Search or type an address" })
            .first()
            .click({ timeout: STEP });
          await page.keyboard.insertText(url);
          await page.keyboard.press("Enter");
        });
        const toggle = page.getByRole("button", { name: "Reader mode" });

        // The article shows over the page: its words, none of the page's menus and boxes, and the
        // page keeps its own styles.
        yield* Effect.promise(() => toggle.click({ timeout: STEP }));
        const shown = yield* pageBecomes(app, url, true);
        assert.isFalse(shown.pageStyled);
        const read = yield* readAloud(app, url);
        assert.include(read, "Bread rises slowly in a cool kitchen");
        assert.notInclude(read, "Sign up for our newsletter");
        assert.notInclude(read, "Shop the bakery");
        yield* Effect.promise(() =>
          page
            .getByRole("button", { name: "Reader mode", pressed: true })
            .waitFor({ timeout: STEP }),
        );

        // The button again shows the page, which the screen reader reads again.
        yield* Effect.promise(() => toggle.click({ timeout: STEP }));
        yield* pageBecomes(app, url, false);
        assert.include(yield* readAloud(app, url), "Shop the bakery");

        // A page that puts in a body of its own, inert, while the article shows keeps it so.
        yield* Effect.promise(() => toggle.click({ timeout: STEP }));
        yield* pageBecomes(app, url, true);
        yield* pageRuns(
          app,
          url,
          `{ const next = document.body.cloneNode(true); next.inert = true; document.body.replaceWith(next); }`,
        );
        yield* Effect.promise(() => toggle.click({ timeout: STEP }));
        yield* pageBecomes(app, url, false);
        assert.strictEqual(yield* pageRuns(app, url, "document.body.inert"), true);
        yield* pageRuns(app, url, "document.body.inert = false");

        // A bot that comes on the tab gets the page itself, and the button goes while it is there.
        yield* Effect.promise(() => toggle.click({ timeout: STEP }));
        yield* pageBecomes(app, url, true);
        // The person's address holds the tab for them until 10 s on (`BROWSER_PERSON_HOLD_MS`).
        const article = yield* listed(
          url,
          (tab) => tab.where.kind === "desktop" && tab.heldBy === null,
        );
        // The bot's first step already finds no article over the page.
        const title = yield* browser.tools.evaluate(Server.by(bot.id), {
          tab: article.ref,
          expression: `document.querySelector("j3-reader") === null ? document.title : "under the article"`,
        });
        assert.strictEqual(title.value, "Slow Bread");
        yield* pageBecomes(app, url, false);
        yield* Effect.promise(() => toggle.waitFor({ state: "detached", timeout: STEP }));
      }),
    180_000,
  );
});
