// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication } from "playwright-core";
import { fakeSite, launch, linkTo, mainWindow, pairFromLink, STEP } from "./electron.ts";
import { makeDictionary } from "./pageFiles.ts";

// A field of the app's own page, the conversation's composer, as the person
// types in it: spelling is checked in the language the app shows, and follows
// it when the person changes it; a right-click on a misspelled word opens the
// system's menu with the spell checker's suggestions, Add to dictionary and
// the field's edits, in that language, and the suggestion picked takes the
// word's place. The system draws that menu outside the page, where no step
// can click it, so the check reads the menu the app hands the system and
// picks its row as the system does: the rows, and what each does, are the
// app's own. Needs the web client built and a display (`xvfb-run`), as the
// smoke does. No real site is touched.

/** Where the app's menu, handed to the system, is kept for the check to read. */
const SHOWN = "j3ShownMenu";
/** The composer: the conversation's field, whatever language its name is in. */
const COMPOSER = '[role="combobox"][contenteditable="plaintext-only"]';

const decodeLabels = Schema.decodeUnknownSync(Schema.Array(Schema.String));
const decodePoint = Schema.decodeUnknownSync(Schema.Tuple([Schema.Finite, Schema.Finite]));

/** The labels of the last menu the app handed the system, none if it handed none since `forgetMenu`. */
const shownMenu = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ Menu }, key) => {
      const shown: unknown = Reflect.get(globalThis, key);
      return shown instanceof Menu ? shown.items.map((item) => item.label) : [];
    }, SHOWN),
  ).pipe(Effect.map(decodeLabels));

/** Forgets the last menu the app handed the system, so the one read next is a new one. */
const forgetMenu = (app: ElectronApplication) =>
  Effect.promise(() => app.evaluate((_electron, key) => Reflect.set(globalThis, key, null), SHOWN));

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("the fields of the desktop app's own pages", (it) => {
  it.effect(
    "check spelling in the language the app shows, and correct a misspelled word from its menu",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("fields-bot"),
          draft: { name: "Fields Bot", job: "" },
        });
        // The bot's first turn ends without a word, so the composer does not wait for its hello.
        yield* Server.turnFinishes(bot.id);
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-fields-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        // The spell checker's dictionaries, of a few English words whatever language is asked
        // for, and the ones Chromium asked for.
        const asked = new Array<string>();
        const dictionary = makeDictionary(["garden", "gardens", "rose", "the", "a"]);
        const site = yield* fakeSite((path) => {
          if (!path.endsWith(".bdic")) return "<!doctype html>";
          asked.push(path);
          return { type: "application/octet-stream", body: dictionary };
        });

        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
            const main = yield* mainWindow(app);
            yield* Effect.promise(() =>
              app.evaluate(
                ({ Menu, session }, { dictionaries, key }) => {
                  session.defaultSession.setSpellCheckerDictionaryDownloadURL(dictionaries);
                  Menu.prototype.popup = function (this: unknown) {
                    Reflect.set(globalThis, key, this);
                  };
                },
                { dictionaries: `${site}/dictionaries/`, key: SHOWN },
              ),
            );
            yield* pairFromLink(main);

            // The app in Portuguese, from Settings: its spelling follows, from the fake site.
            yield* Effect.promise(async () => {
              await main.getByText(bot.profile.name).first().click({ timeout: STEP });
              await main
                .getByRole("button", { name: "Settings", exact: true })
                .click({ timeout: STEP });
              await main
                .getByRole("navigation", { name: "Settings sections" })
                .getByRole("button", { name: "Appearance" })
                .click({ timeout: STEP });
              await main.getByLabel("Language").selectOption("pt-BR", { timeout: STEP });
              await main.getByLabel("Idioma").waitFor({ timeout: STEP });
              await main.keyboard.press("Escape");
            });

            // Typed again until the dictionary has come: what was typed before is not checked
            // again.
            const typeAndRightClick = Effect.gen(function* () {
              const [x, y] = yield* Effect.promise(async () => {
                const composer = main.locator(COMPOSER).first();
                await composer.focus({ timeout: STEP });
                await main.keyboard.press("ControlOrMeta+A");
                await main.keyboard.insertText("gardne ");
                return composer.evaluate((field) => {
                  const words = document.createRange();
                  words.selectNodeContents(field);
                  const box = words.getClientRects()[0];
                  return box === undefined ? [0, 0] : [box.x + 4, box.y + box.height / 2];
                });
              }).pipe(Effect.map(decodePoint));
              yield* forgetMenu(app);
              yield* Effect.promise(() =>
                app.evaluate(
                  ({ webContents }, { page, x, y }) => {
                    const contents = webContents
                      .getAllWebContents()
                      .find((each) => each.getURL() === page && !each.isDestroyed());
                    for (const type of ["mouseDown", "mouseUp"] as const) {
                      contents?.sendInputEvent({ type, x, y, button: "right", clickCount: 1 });
                    }
                  },
                  { page: main.url(), x: Math.round(x), y: Math.round(y) },
                ),
              );
              // The menu comes once the page has answered the click; none, as for a click before
              // the field has laid out its words, and the words are typed again.
              return yield* shownMenu(app).pipe(
                Effect.repeat({
                  until: (shown) => shown.length > 0,
                  schedule: Schedule.spaced("50 millis"),
                }),
                Effect.timeoutOption("2 seconds"),
                Effect.map(Option.getOrElse((): ReadonlyArray<string> => [])),
              );
            });
            const labels = yield* typeAndRightClick.pipe(
              Effect.repeat({
                until: (shown) => shown.includes("garden"),
                schedule: Schedule.spaced("500 millis"),
              }),
              Effect.timeout(STEP),
            );
            assert.deepStrictEqual(labels.slice(0, 3), ["garden", "Adicionar ao dicionário", ""]);
            assert.includeMembers([...labels], ["Recortar", "Copiar", "Colar", "Selecionar tudo"]);
            assert.isTrue(asked.some((path) => path.startsWith("/dictionaries/pt-br")));

            // The suggestion picked, as the system picks a row, takes the misspelled word's place.
            yield* Effect.promise(() =>
              app.evaluate(
                ({ Menu }, { key, label }) => {
                  const shown: unknown = Reflect.get(globalThis, key);
                  if (shown instanceof Menu)
                    shown.items.find((item) => item.label === label)?.click();
                },
                { key: SHOWN, label: "garden" },
              ),
            );
            const text = yield* Effect.promise(() =>
              main.locator(COMPOSER).first().textContent({ timeout: STEP }),
            ).pipe(
              Effect.repeat({
                until: (now) => now === "garden ",
                schedule: Schedule.spaced("100 millis"),
              }),
              Effect.timeout(STEP),
            );
            assert.strictEqual(text, "garden ");
          }),
        );
      }),
    { timeout: 240_000 },
  );
});
