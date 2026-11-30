// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import { BRIDGE_KEY } from "@j3-bots/desktop-bridge";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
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

// The person's own cards in the desktop's browser: they pay on a fake shop on
// this computer, at a name under `localhost`, the strip offers to save the
// card, and it is saved in Secrets for them and no bot, without its security
// code. Then a checkout whose card number is in frames of a payment site on
// another port (`pay.localhost`), as many real checkouts are: one the shop
// lets be filled (`allow="autofill"`), which changes nothing today, as in
// Chrome, and one it does not. A card picked from the list under a field
// fills, after the person confirms it, only the frames Chromium's own
// autofill would fill (decision 0146): from the shop's field, the shop's
// fields alone; from the payment site's field, every frame of that site and
// the shop's name and expiry. The card reaches
// the tab's frames and the server, and the app's own pages only as the line
// that names it. Needs the web client built and a display (`xvfb-run`), as
// the smoke does. No real site is touched.

/** A made-up card, whose number passes the check every card number carries. */
const CARD = {
  typed: "4111 1111 1111 1111",
  number: "4111111111111111",
  holder: "Ana Souza",
  expiry: "04/29",
} as const;
const LABEL = "Visa •••• 1111, 04/29";

const payPage = `<!doctype html><html><head><title>Fake card field</title></head><body>
  <form><input id="number" autocomplete="cc-number" inputmode="numeric"></form></body></html>`;

/** The shop, whose checkout frames `pay`'s card number field twice. */
const shopPage = (pay: string) => (path: string) =>
  path.startsWith("/pay")
    ? `<!doctype html><html><head><title>Fake payment</title></head><body>
        <form method="post" action="/done">
          <input id="number" autocomplete="cc-number">
          <input id="holder" autocomplete="cc-name">
          <input id="expiry" autocomplete="cc-exp">
          <input id="cvc" autocomplete="cc-csc">
          <button type="submit">Pay</button>
        </form></body></html>`
    : path.startsWith("/checkout")
      ? `<!doctype html><html><head><title>Fake checkout</title></head><body>
          <form method="post" action="/done">
            <input id="holder" autocomplete="cc-name">
            <input id="expiry" autocomplete="cc-exp">
            <iframe id="allowed" allow="autofill" src="${pay}/number" width="300" height="60"></iframe>
            <iframe id="kept" src="${pay}/number" width="300" height="60"></iframe>
            <button type="submit">Pay</button>
          </form></body></html>`
      : `<!doctype html><html><head><title>Fake order</title></head><body><h1>Paid</h1></body></html>`;

const RECORDED = "j3CardsTestSent";
const ASKED = "j3CardsTestAsked";
const Recorded = Schema.Array(Schema.String);

/** Records everything the app's main process sends the windows' pages from now on, each message as JSON. */
const recordSentToWindows = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ BrowserWindow }, key) => {
      const sent: Array<string> = [];
      Reflect.set(globalThis, key, sent);
      for (const window of BrowserWindow.getAllWindows()) {
        const contents = window.webContents;
        const send = contents.send.bind(contents);
        contents.send = (channel: string, ...args: Array<unknown>) => {
          sent.push(JSON.stringify([channel, ...args]));
          send(channel, ...args);
        };
      }
    }, RECORDED),
  );

const sentToWindows = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate((_electron, key) => Reflect.get(globalThis, key), RECORDED),
  ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Recorded)), Effect.orDie);

/**
 * Answers the app's question before a card is filled as the person does,
 * with its first button (Fill), and records each question's detail. No
 * display shows a system dialog under `xvfb-run` for a person to answer.
 */
const confirmCards = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ dialog }, key) => {
      const asked: Array<string> = [];
      Reflect.set(globalThis, key, asked);
      const answer = (...args: Array<unknown>) => {
        const options: unknown = args.at(-1);
        const detail: unknown =
          typeof options === "object" && options !== null ? Reflect.get(options, "detail") : null;
        asked.push(typeof detail === "string" ? detail : "");
        return Promise.resolve({ response: 0, checkboxChecked: false });
      };
      Reflect.set(dialog, "showMessageBox", answer);
    }, ASKED),
  );

const confirmed = (app: ElectronApplication) =>
  Effect.promise(() => app.evaluate((_electron, key) => Reflect.get(globalThis, key), ASKED)).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Recorded)),
    Effect.orDie,
  );

/** The desktop's browser as the main window's page reads it over its bridge, as JSON. */
const stateRead = (main: Page) =>
  Effect.promise(() =>
    main.evaluate(async (key) => {
      const bridge: unknown = Reflect.get(window, key);
      const read: unknown =
        typeof bridge === "object" && bridge !== null ? Reflect.get(bridge, "browserState") : null;
      return typeof read === "function" ? JSON.stringify(await read()) : "";
    }, BRIDGE_KEY),
  );

/** The first page of the app that `found` takes, once there is one. */
const pageWhere = (app: ElectronApplication, found: (page: Page) => boolean) =>
  Effect.sync(() => app.windows().find(found)).pipe(
    Effect.filterOrFail(
      (each): each is Page => each !== undefined,
      () => "not yet",
    ),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(STEP),
    Effect.orDie,
  );

/** The list of saved cards the app draws under a field. */
const isList = (each: Page) => each.url().startsWith("data:text/html");

/** The values of the checkout's fields: the top page's, and each frame's card number. */
const checkoutValues = (checkout: Page) =>
  Effect.promise(async () => ({
    holder: await checkout.locator("#holder").inputValue(),
    expiry: await checkout.locator("#expiry").inputValue(),
    allowed: await checkout.frameLocator("#allowed").locator("#number").inputValue(),
    kept: await checkout.frameLocator("#kept").locator("#number").inputValue(),
  }));

/** Waits until the checkout's fields hold `expected`. */
const checkoutHolds = (
  checkout: Page,
  expected: { holder: string; expiry: string; allowed: string; kept: string },
) =>
  checkoutValues(checkout).pipe(
    Effect.filterOrFail(
      (values) =>
        values.holder === expected.holder &&
        values.expiry === expected.expiry &&
        values.allowed === expected.allowed &&
        values.kept === expected.kept,
      (values) => values,
    ),
    Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 100 }),
    Effect.mapError((values) => `the checkout holds ${JSON.stringify(values)}`),
    Effect.orDie,
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser and the person's cards", (it) => {
  it.effect(
    "saves the card the person pays with, and fills it into the checkout's frames as Chromium's autofill does, never giving the window the card",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const secrets = yield* Server.Secrets;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("cards-bot"),
          draft: { name: "Cards Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-cards-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        // Two sites at names under `localhost`, which Chromium answers with this computer itself
        // and keeps apart as sites, each frame of the payment site in a process of its own.
        const pay = (yield* fakeSite(payPage)).replace("//127.0.0.1:", "//pay.localhost:");
        const shop = (yield* fakeSite(shopPage(pay))).replace("//127.0.0.1:", "//shop.localhost:");

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        // What the app's pages hear from the server, and say to it.
        const frames: Array<string> = [];
        const listen = (shown: Page) =>
          shown.on("websocket", (socket) => {
            const keep = ({ payload }: { readonly payload: string | Buffer }) => {
              frames.push(typeof payload === "string" ? payload : payload.toString("utf8"));
            };
            socket.on("framereceived", keep);
            socket.on("framesent", keep);
          });
        listen(main);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const window = yield* openBrowser(app, main);
        listen(window);
        yield* recordSentToWindows(app);
        yield* confirmCards(app);
        const address = window.getByRole("combobox", { name: "Search or type an address" });
        const go = (url: string) =>
          Effect.promise(async () => {
            await address.first().click({ timeout: STEP });
            await window.keyboard.insertText(url);
            await window.keyboard.press("Enter");
          });

        // The person pays with their card: the strip offers to save it, without its code.
        yield* go(`${shop}/pay`);
        const payment = yield* pageWhere(app, (each) => each.url() === `${shop}/pay`);
        yield* Effect.promise(async () => {
          await payment.click("#number", { timeout: STEP });
          await payment.fill("#number", CARD.typed);
          await payment.fill("#holder", CARD.holder);
          await payment.fill("#expiry", CARD.expiry);
          await payment.fill("#cvc", "737");
          await payment.click("button", { timeout: STEP });
        });
        const offer = window.getByRole("region", { name: "Save card" });
        yield* Effect.promise(async () => {
          await offer.getByText(LABEL).waitFor({ timeout: STEP });
          await offer.getByText("Its security code isn’t saved.").waitFor({ timeout: STEP });
          await offer.getByRole("button", { name: "Save" }).click();
          await window.getByText("Card saved.", { exact: false }).waitFor({ timeout: STEP });
        });

        // Kept for the person alone, with its number, name and expiry.
        const saved = (yield* secrets.list.pipe(Effect.orDie)).filter(
          (secret) => secret.kind._tag === "card",
        );
        assert.lengthOf(saved, 1);
        const [kept] = saved;
        if (kept === undefined) return assert.fail("no card saved");
        assert.isTrue(kept.forYou);
        assert.deepStrictEqual(kept.access, { _tag: "bots", botIds: [] });
        const { values } = yield* secrets.formValues(kept.id).pipe(Effect.orDie);
        if (values._tag !== "card") return assert.fail("not a card");
        assert.deepStrictEqual(Redacted.value(values.card), {
          number: CARD.number,
          holder: CARD.holder,
          expiryMonth: "04",
          expiryYear: "2029",
        });

        // From the shop's own field: the shop's fields alone. No frame of another site turns
        // Chromium's `autofill` feature on, whatever the shop's `allow` says.
        yield* go(`${shop}/checkout`);
        const checkout = yield* pageWhere(app, (each) => each.url() === `${shop}/checkout`);
        yield* Effect.promise(() => checkout.click("#holder", { timeout: STEP }));
        const fromShop = yield* pageWhere(app, isList);
        yield* Effect.promise(() =>
          fromShop.getByRole("option", { name: LABEL }).click({ timeout: STEP }),
        );
        yield* checkoutHolds(checkout, {
          holder: CARD.holder,
          expiry: CARD.expiry,
          allowed: "",
          kept: "",
        });

        // From the payment site's own field: every frame of that site takes the card, and the
        // shop's fields its name and expiry.
        const reloaded = Effect.promise(() => checkout.waitForEvent("load", { timeout: STEP }));
        yield* Effect.all([reloaded, go(`${shop}/checkout`)], { concurrency: 2 });
        assert.deepStrictEqual(yield* checkoutValues(checkout), {
          holder: "",
          expiry: "",
          allowed: "",
          kept: "",
        });
        yield* Effect.promise(() =>
          checkout.frameLocator("#kept").locator("#number").click({ timeout: STEP }),
        );
        const fromFrame = yield* pageWhere(app, isList);
        yield* Effect.promise(() =>
          fromFrame.getByRole("option", { name: LABEL }).click({ timeout: STEP }),
        );
        yield* checkoutHolds(checkout, {
          holder: CARD.holder,
          expiry: CARD.expiry,
          allowed: CARD.number,
          kept: CARD.number,
        });

        // The person was asked before each fill, by the line that names the card.
        assert.deepStrictEqual(yield* confirmed(app), [LABEL, LABEL]);
        // The windows heard of the card only by that line.
        const sent = yield* sentToWindows(app);
        assert.isTrue(sent.some((message) => message.includes(LABEL)));
        const state = yield* stateRead(main);
        assert.isTrue(frames.length > 0);
        for (const heard of [...sent, state, ...frames])
          for (const value of [CARD.number, CARD.typed, CARD.holder])
            assert.notInclude(heard, value);
      }),
    240_000,
  );
});
