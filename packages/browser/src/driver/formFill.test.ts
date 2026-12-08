// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { type AddressFields, BrowserTabRef, type CardFields } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { chromium, type Page } from "playwright-core";
import { makeDriverPage } from "./DriverPage.ts";
import { watchFormsSource } from "./formScripts.ts";
import { sessionReach } from "./pageReach.ts";

/** A Chromium to drive; CI and the checks set it, and without one these tests are skipped. */
const executablePath = process.env["J3_TEST_CHROMIUM"];

const SITE = "http://shop.test";

/** A made-up address. */
const ADDRESS: AddressFields = {
  name: "Ana Maria Souza",
  organization: "Example Books",
  streetAddress: "12 Example Street\nApartment 3",
  neighborhood: "Centro",
  city: "Springfield",
  region: "SP",
  postalCode: "01000-000",
  country: "BR",
  phone: "+55 11 5555-0100",
  email: "ana@example.com",
};

/** Fake pages, served by the test itself: nothing leaves the machine. */
const PAGES: Readonly<Record<string, string>> = {
  // A sign-in, a search beside it, and a sign-up that asks for a new password.
  [`${SITE}/sign-in`]: `<html lang="en"><title>Sign in</title>
    <input id="find" type="search" aria-label="Search">
    <form action="/done">
      <input id="user" type="text" aria-label="Email or user name">
      <input id="pass" type="password" aria-label="Password">
      <button>Sign in</button>
    </form>
    <form action="/done">
      <input id="new-user" type="email" aria-label="Email" autocomplete="username">
      <input id="new-pass" type="password" aria-label="New password" autocomplete="new-password">
    </form></html>`,
  // A sign-in that asks for the name first, on a page of its own.
  [`${SITE}/name-first`]: `<html lang="en"><title>Sign in</title>
    <form action="/done"><input id="name" type="email" aria-label="Email"><button>Next</button></form></html>`,
  // A checkout whose fields say what they take, as `autocomplete` tokens.
  [`${SITE}/checkout`]: `<html lang="en"><title>Checkout</title>
    <form id="ship" action="/done">
      <input id="given" autocomplete="shipping given-name">
      <input id="family" autocomplete="shipping family-name">
      <input id="line1" autocomplete="shipping address-line1">
      <input id="line2" autocomplete="shipping address-line2">
      <input id="city" autocomplete="shipping address-level2">
      <select id="country" autocomplete="shipping country">
        <option value="">Choose</option><option value="US">United States</option>
        <option value="BR">Brazil</option>
      </select>
      <input id="zip" autocomplete="shipping postal-code" value="99999">
      <input id="email" type="email" autocomplete="email">
      <input id="card" autocomplete="cc-number">
      <input id="hidden" autocomplete="tel" style="display: none">
      <input id="off" autocomplete="organization" disabled>
      <button>Pay</button>
    </form>
    <input id="search" type="search" placeholder="Search">
    <script>
      window.heard = [];
      for (const field of document.querySelectorAll("input, select"))
        for (const type of ["input", "change"])
          field.addEventListener(type, () => window.heard.push(field.id + ":" + type));
    </script>`,
  // A Brazilian form that names its fields only in words, and has none for a house number.
  [`${SITE}/cadastro`]: `<html lang="pt-BR"><title>Endereço</title>
    <form>
      <label>Nome completo <input id="nome" name="nome"></label>
      <label>CEP <input id="cep" name="cep"></label>
      <label>Endereço <input id="rua" name="logradouro"></label>
      <label>Número <input id="numero" name="numero"></label>
      <label>Complemento <input id="complemento" name="complemento"></label>
      <label>Bairro <input id="bairro" name="bairro"></label>
      <label>Cidade <input id="cidade" name="cidade"></label>
      <label>Estado <select id="uf" name="uf">
        <option value="">Selecione</option><option value="RJ">Rio de Janeiro</option>
        <option value="SP">São Paulo</option></select></label>
      <label>País <input id="pais" name="pais"></label>
      <label>CPF <input id="cpf" name="cpf"></label>
      <label>Celular <input id="celular" name="celular"></label>
    </form>`,
  // A one-line street, and a form that asks only for things an address does not hold.
  [`${SITE}/plain`]: `<html lang="en"><title>Plain</title>
    <form><input id="address" name="address"><input id="city" name="city"></form>
    <form><input id="coupon" name="coupon"><input id="user" name="username"></form>`,
  // A payment form with a field for month and year together, and one for the security code.
  [`${SITE}/pay`]: `<html lang="en"><title>Pay</title>
    <form>
      <input id="number" autocomplete="cc-number">
      <input id="holder" autocomplete="cc-name">
      <input id="expiry" autocomplete="cc-exp" maxlength="5" placeholder="MM/YY">
      <input id="cvc" autocomplete="cc-csc">
      <input id="email" type="email" autocomplete="email">
    </form>`,
  // A Portuguese one that names its fields in words, with lists for the month and the year.
  [`${SITE}/pagamento`]: `<html lang="pt-BR"><title>Pagamento</title>
    <form>
      <label>Número do cartão <input id="numero" name="numeroCartao"></label>
      <label>Nome impresso no cartão <input id="nome" name="nomeCartao"></label>
      <label>Mês de validade <select id="mes" name="validadeMes">
        <option value="">Mês</option><option value="1">01</option><option value="4">04</option>
      </select></label>
      <label>Ano de validade <select id="ano" name="validadeAno">
        <option value="">Ano</option><option value="2028">2028</option><option value="2029">2029</option>
      </select></label>
      <label>CVV <input id="cvv" name="cvv"></label>
    </form>`,
  [`${SITE}/done`]: `<title>Done</title>`,
};

/** A made-up card, whose number passes the check every card number carries. */
const CARD: CardFields = {
  number: "4111111111111111",
  holder: "ANA SOUZA",
  expiryMonth: "04",
  expiryYear: "2029",
};

/** A driver over a page of a Chromium launched for the test. */
const driven = Effect.gen(function* () {
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() =>
      chromium.launch({
        ...(executablePath === undefined ? {} : { executablePath }),
        headless: true,
      }),
    ),
    (opened) => Effect.promise(() => opened.close()),
  );
  const page = yield* Effect.promise(() => browser.newPage());
  yield* Effect.promise(() =>
    page.context().route("**/*", (route) => {
      const url = new URL(route.request().url());
      const body = PAGES[`${url.origin}${url.pathname}`];
      return body === undefined
        ? route.fulfill({ status: 404, body: "" })
        : route.fulfill({ contentType: "text/html", body });
    }),
  );
  const cdp = yield* Effect.promise(() => page.context().newCDPSession(page));
  const driver = yield* makeDriverPage({
    tab: BrowserTabRef.make("tab-1"),
    page,
    cdp,
    passkeys: { mode: "wait", reach: sessionReach(cdp) },
  });
  return { driver, page, cdp };
});

const open = (page: Page, path: string) =>
  Effect.promise(() => page.goto(`${SITE}${path}`, { waitUntil: "load" }));

const fillWith = (url: string, address: AddressFields = ADDRESS) => ({
  url,
  values: { _tag: "address" as const, address: Redacted.make(address) },
});

/** Each field's value, by its id. */
const valuesOf = (page: Page, ids: ReadonlyArray<string>) =>
  Effect.promise(() =>
    Promise.all(ids.map((id) => page.locator(`#${id}`).inputValue())).then((values) =>
      Object.fromEntries(ids.map((id, index) => [id, values[index] ?? ""])),
    ),
  );

describe.skipIf(executablePath === undefined)("fillForm", () => {
  it.live(
    "fills the focused field's form by its autocomplete tokens, and nothing that is not an address",
    () =>
      Effect.gen(function* () {
        const { driver, page } = yield* driven;
        yield* open(page, "/checkout");
        yield* Effect.promise(() => page.focus("#given"));
        const result = yield* driver.fillForm(fillWith(`${SITE}/checkout`));
        assert.deepStrictEqual(result, { _tag: "filled", fields: 7 });
        assert.deepStrictEqual(
          yield* valuesOf(page, [
            "given",
            "family",
            "line1",
            "line2",
            "city",
            "country",
            "zip",
            "email",
            "card",
            "hidden",
            "off",
            "search",
          ]),
          {
            given: "Ana",
            family: "Maria Souza",
            line1: "12 Example Street",
            line2: "Apartment 3",
            city: "Springfield",
            country: "BR",
            // A field the page had filled keeps what it holds.
            zip: "99999",
            email: "ana@example.com",
            card: "",
            hidden: "",
            off: "",
            search: "",
          },
        );
        // The page hears each field it filled change, as from a browser's own autofill.
        const heard = yield* Effect.promise(() =>
          page.evaluate((): Array<string> => {
            const said: unknown = Reflect.get(window, "heard");
            return Array.isArray(said)
              ? said.filter((each): each is string => typeof each === "string")
              : [];
          }),
        );
        assert.includeMembers(heard, ["given:input", "given:change", "country:change"]);
        assert.strictEqual(page.url(), `${SITE}/checkout`);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "reads fields named only in words, picks a list's option by its value, and leaves a house number alone",
    () =>
      Effect.gen(function* () {
        const { driver, page } = yield* driven;
        yield* open(page, "/cadastro");
        yield* Effect.promise(() => page.focus("#cep"));
        const result = yield* driver.fillForm(fillWith(`${SITE}/cadastro`));
        assert.deepStrictEqual(result, { _tag: "filled", fields: 9 });
        assert.deepStrictEqual(
          yield* valuesOf(page, [
            "nome",
            "cep",
            "rua",
            "numero",
            "complemento",
            "bairro",
            "cidade",
            "uf",
            "pais",
            "cpf",
            "celular",
          ]),
          {
            nome: "Ana Maria Souza",
            cep: "01000-000",
            rua: "12 Example Street",
            numero: "",
            complemento: "Apartment 3",
            bairro: "Centro",
            cidade: "Springfield",
            uf: "SP",
            pais: "Brasil",
            cpf: "",
            celular: "+55 11 5555-0100",
          },
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "puts a street's lines on one line where the form has a single field",
    () =>
      Effect.gen(function* () {
        const { driver, page } = yield* driven;
        yield* open(page, "/plain");
        yield* Effect.promise(() => page.focus("#city"));
        const result = yield* driver.fillForm(fillWith(`${SITE}/plain`));
        assert.deepStrictEqual(result, { _tag: "filled", fields: 2 });
        assert.deepStrictEqual(yield* valuesOf(page, ["address", "city"]), {
          address: "12 Example Street, Apartment 3",
          city: "Springfield",
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "refuses where the focus is on no address field, or the page is not the one checked",
    () =>
      Effect.gen(function* () {
        const { driver, page } = yield* driven;
        yield* open(page, "/plain");
        yield* Effect.promise(() => page.focus("#coupon"));
        assert.deepStrictEqual(yield* driver.fillForm(fillWith(`${SITE}/plain`)), {
          _tag: "refused",
          reason: "field",
        });
        yield* Effect.promise(() => page.focus("#city"));
        assert.deepStrictEqual(yield* driver.fillForm(fillWith(`${SITE}/elsewhere`)), {
          _tag: "refused",
          reason: "navigated",
        });
        assert.deepStrictEqual(yield* valuesOf(page, ["address", "city", "coupon", "user"]), {
          address: "",
          city: "",
          coupon: "",
          user: "",
        });
      }).pipe(Effect.scoped),
    60_000,
  );
});

describe.skipIf(executablePath === undefined)("fillForm with a card", () => {
  const withCard = (url: string) => ({
    url,
    values: { _tag: "card" as const, card: Redacted.make(CARD) },
  });

  it.live(
    "fills a card's number, name and expiry by the fields' tokens, and never the security code",
    () =>
      Effect.gen(function* () {
        const { driver, page } = yield* driven;
        yield* open(page, "/pay");
        yield* Effect.promise(() => page.click("#number"));
        const result = yield* driver.fillForm(withCard(`${SITE}/pay`));
        assert.deepStrictEqual(result, { _tag: "filled", fields: 3 });
        assert.deepStrictEqual(
          yield* valuesOf(page, ["number", "holder", "expiry", "cvc", "email"]),
          {
            number: CARD.number,
            holder: "ANA SOUZA",
            expiry: "04/29",
            cvc: "",
            email: "",
          },
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "fills a form that names its card fields in Portuguese, choosing the month and year from their lists",
    () =>
      Effect.gen(function* () {
        const { driver, page } = yield* driven;
        yield* open(page, "/pagamento");
        yield* Effect.promise(() => page.click("#nome"));
        const result = yield* driver.fillForm(withCard(`${SITE}/pagamento`));
        assert.deepStrictEqual(result, { _tag: "filled", fields: 4 });
        assert.deepStrictEqual(yield* valuesOf(page, ["numero", "nome", "mes", "ano", "cvv"]), {
          numero: CARD.number,
          nome: "ANA SOUZA",
          mes: "4",
          ano: "2029",
          cvv: "",
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "fills no card where the focus is on an address field",
    () =>
      Effect.gen(function* () {
        const { driver, page } = yield* driven;
        yield* open(page, "/checkout");
        yield* Effect.promise(() => page.click("#city"));
        const result = yield* driver.fillForm(withCard(`${SITE}/checkout`));
        assert.deepStrictEqual(result, { _tag: "refused", reason: "field" });
        assert.strictEqual(yield* Effect.promise(() => page.locator("#card").inputValue()), "");
      }).pipe(Effect.scoped),
    60_000,
  );
});

describe.skipIf(executablePath === undefined)("watchForms", () => {
  /** Runs the watcher in an isolated world of every document of `page`, and what it hands over. */
  const watched = (page: Page) =>
    Effect.gen(function* () {
      const cdp = yield* Effect.promise(() => page.context().newCDPSession(page));
      const seen: Array<unknown> = [];
      cdp.on("Runtime.bindingCalled", (event) => {
        const message: unknown = JSON.parse(event.payload);
        if (event.name === "j3Seen") seen.push(message);
      });
      // As the tab's driver has them on: a world's script runs only with the Page domain on.
      yield* Effect.promise(() => cdp.send("Page.enable"));
      yield* Effect.promise(() => cdp.send("Runtime.enable"));
      yield* Effect.promise(() =>
        cdp.send("Runtime.addBinding", { name: "j3Seen", executionContextName: "j3-watch" }),
      );
      yield* Effect.promise(() =>
        cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: watchFormsSource("j3Seen"),
          worldName: "j3-watch",
        }),
      );
      return seen;
    });

  it.live(
    "says where the person clicked into an address or a card field, and hands over the address and card a form sends",
    () =>
      Effect.gen(function* () {
        const { page } = yield* driven;
        const seen = yield* watched(page);
        yield* open(page, "/checkout");
        yield* Effect.promise(() => page.click("#line1"));
        yield* Effect.promise(() => page.click("#search"));
        yield* Effect.promise(() => page.click("#card"));
        yield* Effect.promise(async () => {
          await page.fill("#given", "Ana");
          await page.fill("#family", "Souza");
          await page.fill("#line1", "12 Example Street");
          await page.fill("#city", "Springfield");
          await page.selectOption("#country", "BR");
          await page.fill("#card", "4111 1111 1111 1111");
          await page.click("button");
          await page.waitForURL(`${SITE}/done?**`);
        });
        const asked = seen.flatMap((message) =>
          typeof message === "object" && message !== null && "kind" in message
            ? [[message.kind, "origin" in message ? message.origin : null]]
            : [],
        );
        // Each with the frame's origin at the click, which a card is filled into only while it stays.
        assert.deepStrictEqual(asked, [
          ["address", SITE],
          ["card", SITE],
        ]);
        assert.deepInclude(seen, { type: "blur" });
        assert.deepInclude(seen, {
          type: "sent",
          origin: SITE,
          card: { number: "4111111111111111", holder: "", expiryMonth: "", expiryYear: "" },
          address: {
            name: "Ana Souza",
            organization: "",
            streetAddress: "12 Example Street",
            neighborhood: "",
            city: "Springfield",
            region: "",
            postalCode: "99999",
            country: "BR",
            phone: "",
            email: "",
          },
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "says where the person clicked into the fields a login fills, and into a new password's",
    () =>
      Effect.gen(function* () {
        const { page } = yield* driven;
        const seen = yield* watched(page);
        const kinds = () =>
          seen.flatMap((message) =>
            typeof message === "object" && message !== null && "kind" in message
              ? [message.kind]
              : [],
          );
        yield* open(page, "/sign-in");
        for (const field of ["#find", "#user", "#pass", "#new-user", "#new-pass"])
          yield* Effect.promise(() => page.click(field));
        // The first password field shown and the name before it; the sign-up's new password apart.
        assert.deepStrictEqual(kinds(), ["login", "login", "newPassword"]);
        yield* open(page, "/name-first");
        yield* Effect.promise(() => page.click("#name"));
        assert.deepStrictEqual(kinds(), ["login", "login", "newPassword", "login"]);
      }).pipe(Effect.scoped),
    60_000,
  );
});
