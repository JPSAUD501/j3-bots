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

// The person's own addresses in the desktop's browser: they send a checkout
// form on a fake shop on this computer, at a name under `localhost`, the
// strip offers to save the address, and it is saved in Secrets for them and
// no bot, and the card the form held is offered after it; back on the
// checkout, a click into a field lists it under the field, and the row
// picked fills the form. The address reaches the tab's
// page and the server, and the app's own pages only as the line that names
// it. Needs the web client built and a display (`xvfb-run`), as the smoke
// does. No real site is touched.

/** A made-up address, as the person types it. */
const ADDRESS = {
  given: "Ana",
  family: "Souza",
  line1: "12 Example Street",
  city: "Springfield",
  zip: "01000-123",
  email: "ana@example.test",
} as const;
/** The fields the line that names it leaves out: none of them reaches the app's pages. */
const UNNAMED = [ADDRESS.city, ADDRESS.zip, ADDRESS.email];

const page = (path: string) =>
  path.startsWith("/checkout")
    ? `<!doctype html><html><head><title>Fake checkout</title></head><body>
        <form method="post" action="/done">
          <input id="given" autocomplete="shipping given-name">
          <input id="family" autocomplete="shipping family-name">
          <input id="line1" autocomplete="shipping address-line1">
          <input id="city" autocomplete="shipping address-level2">
          <input id="zip" autocomplete="shipping postal-code">
          <input id="email" type="email" autocomplete="email">
          <input id="card" autocomplete="cc-number">
          <button type="submit">Place order</button>
        </form></body></html>`
    : `<!doctype html><html><head><title>Fake order</title></head><body><h1>Ordered</h1></body></html>`;

const RECORDED = "j3AddressesTestSent";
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

/** The list of saved addresses the app draws under a field. */
const isList = (each: Page) => each.url().startsWith("data:text/html");

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser and the person's addresses", (it) => {
  it.effect(
    "saves the address the person sends in a form, and fills it from the list under a field, never giving the window the address",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const secrets = yield* Server.Secrets;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("addresses-bot"),
          draft: { name: "Addresses Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-addresses-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        // At a name under `localhost`, which Chromium answers with this computer itself: an
        // address is saved and filled there over plain `http:`, as on `localhost`.
        const site = (yield* fakeSite(page)).replace("//127.0.0.1:", "//shop.localhost:");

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
        const address = window.getByRole("combobox", { name: "Search or type an address" });
        const go = (url: string) =>
          Effect.promise(async () => {
            await address.first().click({ timeout: STEP });
            await window.keyboard.insertText(url);
            await window.keyboard.press("Enter");
          });

        // The person fills the checkout in and places the order: the strip offers to save it.
        yield* go(`${site}/checkout`);
        const checkout = yield* pageWhere(app, (each) => each.url() === `${site}/checkout`);
        // The page's own script cannot reach the world that hears the form.
        assert.strictEqual(
          yield* Effect.promise(() =>
            checkout.evaluate(() => typeof Reflect.get(globalThis, "j3AddressSeen")),
          ),
          "undefined",
        );
        yield* Effect.promise(async () => {
          await checkout.click("#given", { timeout: STEP });
          await checkout.fill("#given", ADDRESS.given);
          await checkout.fill("#family", ADDRESS.family);
          await checkout.fill("#line1", ADDRESS.line1);
          await checkout.fill("#city", ADDRESS.city);
          await checkout.fill("#zip", ADDRESS.zip);
          await checkout.fill("#email", ADDRESS.email);
          await checkout.fill("#card", "4111 1111 1111 1111");
          await checkout.click("button", { timeout: STEP });
        });
        const offer = window.getByRole("region", { name: "Save address" });
        yield* Effect.promise(async () => {
          await offer.getByText("Ana Souza, 12 Example Street").waitFor({ timeout: STEP });
          await offer.getByRole("button", { name: "Save" }).click();
          // The card the same form held is offered next; the person keeps it out, and then
          // reads that the address was saved.
          const card = window.getByRole("region", { name: "Save card" });
          await card.getByText("Visa •••• 1111").waitFor({ timeout: STEP });
          await card.getByRole("button", { name: "Not now" }).click();
          await window.getByText("Address saved.", { exact: false }).waitFor({ timeout: STEP });
        });

        // Kept for the person alone, with what the form held and no card.
        const saved = (yield* secrets.list.pipe(Effect.orDie)).filter(
          (secret) => secret.kind._tag === "address",
        );
        assert.lengthOf(saved, 1);
        const [kept] = saved;
        if (kept === undefined) return assert.fail("no address saved");
        assert.isTrue(kept.forYou);
        assert.deepStrictEqual(kept.access, { _tag: "bots", botIds: [] });
        const { values } = yield* secrets.formValues(kept.id).pipe(Effect.orDie);
        if (values._tag !== "address") return assert.fail("not an address");
        assert.deepStrictEqual(Redacted.value(values.address), {
          name: "Ana Souza",
          organization: "",
          streetAddress: ADDRESS.line1,
          neighborhood: "",
          city: ADDRESS.city,
          region: "",
          postalCode: ADDRESS.zip,
          country: "",
          phone: "",
          email: ADDRESS.email,
        });

        // Back on the checkout, a click into a field lists it under the field; picking it fills the form.
        yield* go(`${site}/checkout`);
        // The same tab, at the checkout again.
        const again = yield* pageWhere(app, (each) => each.url() === `${site}/checkout`);
        yield* Effect.promise(() => again.click("#zip", { timeout: STEP }));
        const list = yield* pageWhere(app, isList);
        yield* Effect.promise(async () => {
          const row = list.getByRole("option", { name: "Ana Souza, 12 Example Street" });
          await row.click({ timeout: STEP });
          await again.waitForFunction(
            (expected) => {
              const field = (id: string) => {
                const found = document.getElementById(id);
                return found instanceof HTMLInputElement ? found.value : null;
              };
              return (
                field("given") === expected.given &&
                field("family") === expected.family &&
                field("line1") === expected.line1 &&
                field("city") === expected.city &&
                field("zip") === expected.zip &&
                field("email") === expected.email &&
                field("card") === ""
              );
            },
            ADDRESS,
            { timeout: STEP },
          );
        });

        // The windows heard of the address only by the line that names it.
        const sent = yield* sentToWindows(app);
        assert.isTrue(sent.some((message) => message.includes("Ana Souza, 12 Example Street")));
        const state = yield* stateRead(main);
        assert.isTrue(frames.length > 0);
        for (const heard of [...sent, state, ...frames])
          for (const value of UNNAMED) assert.notInclude(heard, value);
      }),
    240_000,
  );
});
