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

// Reader mode's controls in the desktop app's browser's side panel: turning
// reader mode on opens them beside the article, which takes the size and
// colors picked there, and reading it aloud marks the sentence and the word
// being read, still marked as the colors change; turning it off closes them. The voice is the window's own
// stand-in, which says each sentence's first word and never ends: the voice a
// test machine has, if any, is not what is tested. Needs the web client built
// and a display (`xvfb-run`), as the smoke does. No real site is touched.

const SENTENCE = "Bread rises slowly in a cool kitchen, and the long rest gives it flavor. ";
const ARTICLE_PAGE = `<!doctype html><html lang="en"><head><title>Slow Bread</title></head><body>
<nav><a href="/">Home</a></nav>
<article><h1>Slow Bread</h1>
${["One", "Two", "Three", "Four", "Five", "Six"].map((step) => `<p>${step}. ${SENTENCE.repeat(3)}</p>`).join("\n")}
</article></body></html>`;

const Shown = Schema.Struct({
  theme: Schema.NullOr(Schema.String),
  style: Schema.NullOr(Schema.String),
  marks: Schema.Array(Schema.String),
});
type Shown = typeof Shown.Type;
const decodeShown = Schema.decodeUnknownSync(Shown);

/**
 * The article over the page at `url`, as the page's document has it: its
 * colors, its inline style and the class of each mark drawn on it. It is in a
 * closed shadow root, which only the debugger's view of the document reaches.
 */
const articleShows = (app: ElectronApplication, url: string) =>
  Effect.promise(() =>
    app.evaluate(async ({ webContents }, url) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => each.getURL() === url && !each.isDestroyed());
      interface Node {
        readonly attributes?: ReadonlyArray<string>;
        readonly children?: ReadonlyArray<Node>;
        readonly shadowRoots?: ReadonlyArray<Node>;
      }
      const empty = { theme: null, style: null, marks: [] };
      if (contents === undefined) return empty;
      const { root }: { root: Node } = await contents.debugger.sendCommand("DOM.getDocument", {
        depth: -1,
        pierce: true,
      });
      const attribute = (node: Node, name: string) => {
        const at = (node.attributes ?? []).findIndex(
          (each, index) => index % 2 === 0 && each === name,
        );
        return at === -1 ? null : (node.attributes?.[at + 1] ?? null);
      };
      const all = (node: Node): ReadonlyArray<Node> => [
        node,
        ...[...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap(all),
      ];
      const nodes = all(root);
      const page = nodes.find((node) => attribute(node, "class") === "page");
      const marks = nodes.find((node) => attribute(node, "class") === "marks");
      if (page === undefined) return empty;
      return {
        theme: attribute(page, "data-theme"),
        style: attribute(page, "style"),
        marks: (marks?.children ?? []).map((mark) => attribute(mark, "class") ?? ""),
      };
    }, url),
  ).pipe(Effect.map(decodeShown));

const articleBecomes = (app: ElectronApplication, url: string, until: (now: Shown) => boolean) =>
  articleShows(app, url).pipe(
    Effect.repeat({ until, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(STEP),
  );

const click = (page: Page, role: "button" | "radio", name: string) =>
  Effect.promise(() => page.getByRole(role, { name, exact: true }).click({ timeout: STEP }));

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("reader mode's controls in the desktop app's browser", (it) => {
  it.effect(
    "opens beside the article, sets how it looks, and marks what is read aloud",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("reader-controls-bot"),
          draft: { name: "Reader Controls Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-reader-look-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(ARTICLE_PAGE);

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
        // The window's voice: it starts each sentence, says its first word, and goes on no further.
        yield* Effect.promise(() =>
          page.evaluate(() => {
            speechSynthesis.speak = (utterance) => {
              queueMicrotask(() => {
                utterance.dispatchEvent(new SpeechSynthesisEvent("start", { utterance }));
                utterance.dispatchEvent(
                  new SpeechSynthesisEvent("boundary", {
                    utterance,
                    name: "word",
                    charIndex: 0,
                    charLength: 3,
                  }),
                );
              });
            };
            speechSynthesis.cancel = () => undefined;
          }),
        );

        // Reader mode on: its controls open beside the article, which shows as they say.
        yield* click(page, "button", "Reader mode");
        const panel = page.getByRole("complementary", { name: "Reader mode" });
        yield* Effect.promise(() => panel.waitFor({ timeout: STEP }));
        yield* articleBecomes(app, url, (now) => now.theme === "default");

        yield* click(page, "radio", "Sepia");
        yield* click(page, "button", "Larger text");
        const looked = yield* articleBecomes(
          app,
          url,
          (now) => now.theme === "sepia" && (now.style ?? "").includes("--size: 21px"),
        );
        assert.include(looked.style ?? "", "--size: 21px");

        // Read aloud: the sentence being said is marked in the article, and its word.
        yield* click(page, "button", "Read aloud");
        const marked = yield* articleBecomes(app, url, (now) => now.marks.includes("word"));
        assert.include(marked.marks, "sentence");
        // Other colors meanwhile: the mark stays on what is being read.
        yield* click(page, "radio", "Dark");
        const recolored = yield* articleBecomes(app, url, (now) => now.theme === "dark");
        assert.includeMembers([...recolored.marks], ["sentence", "word"]);
        yield* click(page, "button", "Stop reading aloud");
        yield* articleBecomes(app, url, (now) => now.marks.length === 0);

        // Reader mode off: the controls close with it.
        yield* click(page, "button", "Reader mode");
        yield* Effect.promise(() => panel.waitFor({ state: "detached", timeout: STEP }));
      }),
    180_000,
  );
});
