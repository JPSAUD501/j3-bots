// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { makeFakePageHost } from "@j3-bots/browser/testing";
import {
  type AddressFields,
  type BrowserFormOffer,
  type BrowserHostHello,
  type CardFields,
  BrowserTabRef,
  DeviceId,
  SecretId,
  SecretName,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { Browser } from "../browser/Browser.ts";
import { by } from "../testing/browser.ts";
import * as TestDomain from "../testing/domain.ts";
import { createBot } from "../testing/turns.ts";
import { PersonForms } from "./PersonForms.ts";
import { Secrets } from "./Secrets.ts";

const laptop = DeviceId.make("device-laptop");
const phone = DeviceId.make("device-phone");
const SHOP = "https://shop.example.test";

/** A made-up address. */
const HOME: AddressFields = {
  name: "Ana Souza",
  organization: "",
  streetAddress: "12 Example Street",
  neighborhood: "",
  city: "Springfield",
  region: "",
  postalCode: "01000-000",
  country: "BR",
  phone: "",
  email: "",
};

/** A made-up card: a test number no bank issues. */
const VISA: CardFields = {
  number: "4111111111111111",
  holder: "ANA SOUZA",
  expiryMonth: "04",
  expiryYear: "2029",
};

const FILLS_FORMS: BrowserHostHello["capabilities"] = {
  screencast: true,
  input: true,
  nativeView: true,
  forms: true,
};

/**
 * The person's desktop, whose app fills forms, with a tab of theirs open at
 * each of `pages`, each with the fields an address fills in the form the
 * focus is in (`null`: none); the tabs, in order.
 */
const desktopWith = (
  pages: ReadonlyArray<readonly [string, number | null]>,
  capabilities = FILLS_FORMS,
) =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const host = yield* makeFakePageHost({
      host: { kind: "desktop", device: laptop },
      capabilities,
    });
    yield* browser
      .attachHost(host, yield* host.hello.pipe(Effect.orDie))
      .pipe(Scope.provide(yield* Scope.make()));
    while (!(yield* host.calls).some((call) => call.call === "host.events")) {
      yield* Effect.yieldNow;
    }
    const tabs: Array<BrowserTabRef> = [];
    for (const [index, [url, fields]] of pages.entries()) {
      yield* host.serve(url, {
        title: "Checkout",
        tree: "",
        ...(fields === null ? {} : { addressForm: fields, cardForm: 3 }),
      });
      const ref = BrowserTabRef.make(`person-tab-${index}`);
      yield* browser.openForPerson({ device: laptop, ref, url }).pipe(Effect.orDie);
      tabs.push(ref);
    }
    return { host, tabs };
  });

it.effect(
  "saves the address the person sent, for them and no bot, once, and finds it saved the next time",
  () =>
    Effect.gen(function* () {
      const forms = yield* PersonForms;
      const secrets = yield* Secrets;
      const bot = yield* createBot("Ana");
      const { host, tabs } = yield* desktopWith([[`${SHOP}/checkout`, 5]]);
      const [tab] = tabs;
      if (tab === undefined) return assert.fail("no tab");
      const send = () => host.sendForm(tab, { origin: SHOP, address: HOME });
      const match = (offer: BrowserFormOffer) =>
        forms.matchOffer({ tab, offer, device: laptop }).pipe(Effect.orDie);
      const save = (id: string, offer: BrowserFormOffer) =>
        forms.saveFromTab({ id: SecretId.make(id), tab, offer, device: laptop });

      const first = yield* send();
      assert.strictEqual(yield* match(first), "new");
      const added = yield* save("sec_formaaaaaaaaaaaa", first).pipe(Effect.orDie);
      assert.strictEqual(added.outcome, "added");
      assert.isTrue(added.secret.forYou);
      assert.deepStrictEqual(added.secret.kind, { _tag: "address" });
      assert.deepStrictEqual(added.secret.access, { _tag: "bots", botIds: [] });
      assert.deepStrictEqual(yield* secrets.usableBy(bot.id).pipe(Effect.orDie), []);
      const { values } = yield* secrets.formValues(added.secret.id).pipe(Effect.orDie);
      assert.deepStrictEqual(values._tag === "address" && Redacted.value(values.address), HOME);

      // The offer was taken; a retry under the same id changes nothing.
      const again = yield* save("sec_formbbbbbbbbbbbb", first).pipe(Effect.flip);
      assert.strictEqual(again._tag === "NotFound" ? again.resource : again._tag, "browser-tab");
      assert.strictEqual(
        (yield* save("sec_formaaaaaaaaaaaa", first).pipe(Effect.orDie)).outcome,
        "unchanged",
      );

      // The same address sent again is saved already: nothing to offer, nothing added.
      const second = yield* send();
      assert.strictEqual(yield* match(second), "same");
      const same = yield* save("sec_formcccccccccccc", second).pipe(Effect.orDie);
      assert.deepStrictEqual([same.outcome, same.secret.id], ["unchanged", added.secret.id]);
      assert.lengthOf(yield* secrets.list.pipe(Effect.orDie), 1);

      // Only the person on the desktop that runs the tab.
      const elsewhere = yield* forms
        .saveFromTab({
          id: SecretId.make("sec_formdddddddddddd"),
          tab,
          offer: yield* send(),
          device: phone,
        })
        .pipe(Effect.flip);
      assert.strictEqual(elsewhere._tag, "NotFound");
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "lists and fills only the person's addresses, on web pages the person may fill, from their desktop",
  () =>
    Effect.gen(function* () {
      const forms = yield* PersonForms;
      const secrets = yield* Secrets;
      const { host, tabs } = yield* desktopWith([
        [`${SHOP}/checkout`, 5],
        ["http://shop.example.test/checkout", 5],
        [`${SHOP}/about`, null],
      ]);
      const [checkout, plain, about] = tabs;
      if (checkout === undefined || plain === undefined || about === undefined)
        return assert.fail("no tabs");
      const add = (id: string, name: string, forYou: boolean) =>
        secrets
          .add({
            id: SecretId.make(id),
            name: SecretName.make(name),
            draft: { _tag: "address", address: Redacted.make({ ...HOME, name }) },
            access: { _tag: "every-bot" },
            forYou,
          })
          .pipe(Effect.orDie);
      yield* add("sec_listaaaaaaaaaaaa", "home", true);
      yield* add("sec_listbbbbbbbbbbbb", "bots-only", false);
      const id = SecretId.make("sec_listaaaaaaaaaaaa");

      assert.deepStrictEqual(
        yield* forms.entriesForTab({ tab: checkout, kind: "address", device: laptop }),
        [{ id, label: "home, 12 Example Street" }],
      );
      // Where it would not be filled, nothing is listed.
      assert.deepStrictEqual(
        yield* forms.entriesForTab({ tab: plain, kind: "address", device: laptop }),
        [],
      );

      const fill = (tab: BrowserTabRef, secret = id) =>
        forms.fillTab({ id: secret, tab, device: laptop });
      assert.deepStrictEqual(yield* fill(checkout).pipe(Effect.orDie), {
        _tag: "filled",
        fields: 5,
      });
      assert.deepStrictEqual(yield* fill(plain).pipe(Effect.orDie), {
        _tag: "refused",
        reason: "insecure",
      });
      assert.deepStrictEqual(yield* fill(about).pipe(Effect.orDie), {
        _tag: "refused",
        reason: "field",
      });
      const botsOnly = yield* fill(checkout, SecretId.make("sec_listbbbbbbbbbbbb")).pipe(
        Effect.flip,
      );
      assert.strictEqual(
        botsOnly._tag === "NotFound" ? botsOnly.resource : botsOnly._tag,
        "secret",
      );
      const elsewhere = yield* forms
        .fillTab({ id, tab: checkout, device: phone })
        .pipe(Effect.flip);
      assert.strictEqual(elsewhere._tag, "NotFound");

      assert.deepStrictEqual(
        (yield* host.formFills).map((one) => [
          one.tab,
          one.by,
          one.values._tag === "address" && Redacted.value(one.values.address).name,
        ]),
        [[checkout, "person", "home"]],
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("fills no address into a tab while a bot the address does not allow is on it", () =>
  Effect.gen(function* () {
    const forms = yield* PersonForms;
    const secrets = yield* Secrets;
    const browser = yield* Browser;
    const ana = yield* createBot("Ana");
    const bea = yield* createBot("Bea");
    const { host, tabs } = yield* desktopWith([[`${SHOP}/checkout`, 5]]);
    const [tab] = tabs;
    if (tab === undefined) return assert.fail("no tab");
    const id = SecretId.make("sec_botsaaaaaaaaaaaa");
    yield* secrets
      .add({
        id,
        name: SecretName.make("home"),
        draft: { _tag: "address", address: Redacted.make(HOME) },
        access: { _tag: "bots", botIds: [ana.id] },
        forYou: true,
      })
      .pipe(Effect.orDie);
    const fill = forms.fillTab({ id, tab, device: laptop }).pipe(Effect.orDie);

    // A bot the address allows may read the page it is filled into.
    yield* browser.tools.snapshot(by(ana.id), { tab }).pipe(Effect.orDie);
    assert.deepStrictEqual(yield* fill, { _tag: "filled", fields: 5 });

    // Another could read the address in its fields.
    yield* browser.tools.snapshot(by(bea.id), { tab }).pipe(Effect.orDie);
    assert.deepStrictEqual(yield* fill, { _tag: "refused", reason: "bots" });
    assert.lengthOf(yield* host.formFills, 1);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "saves the card the person sent and fills it again only where their desktop's app fills cards",
  () =>
    Effect.gen(function* () {
      const forms = yield* PersonForms;
      const secrets = yield* Secrets;
      const { host, tabs } = yield* desktopWith([[`${SHOP}/checkout`, 5]], {
        ...FILLS_FORMS,
        cards: true,
      });
      const [tab] = tabs;
      if (tab === undefined) return assert.fail("no tab");

      const offer = yield* host.sendForm(tab, { origin: SHOP, card: VISA });
      assert.strictEqual(yield* forms.matchOffer({ tab, offer, device: laptop }), "new");
      const added = yield* forms
        .saveFromTab({ id: SecretId.make("sec_cardaaaaaaaaaaaa"), tab, offer, device: laptop })
        .pipe(Effect.orDie);
      assert.deepStrictEqual(added.secret.kind, { _tag: "card" });
      assert.isTrue(added.secret.forYou);

      // Listed and filled as a card, never as an address.
      const id = added.secret.id;
      assert.deepStrictEqual(yield* forms.entriesForTab({ tab, kind: "card", device: laptop }), [
        { id, label: "Visa •••• 1111, 04/29" },
      ]);
      assert.deepStrictEqual(
        yield* forms.entriesForTab({ tab, kind: "address", device: laptop }),
        [],
      );
      assert.deepStrictEqual(yield* forms.fillTab({ id, tab, device: laptop }).pipe(Effect.orDie), {
        _tag: "filled",
        fields: 3,
      });
      assert.deepStrictEqual(
        (yield* host.formFills).map(
          (one) => one.values._tag === "card" && Redacted.value(one.values.card),
        ),
        [VISA],
      );
      assert.lengthOf(yield* secrets.list.pipe(Effect.orDie), 1);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "checks the bots on the tab again after the person confirms a card, however long they took",
  () =>
    Effect.gen(function* () {
      const forms = yield* PersonForms;
      const secrets = yield* Secrets;
      const browser = yield* Browser;
      const bea = yield* createBot("Bea");
      const { host, tabs } = yield* desktopWith([[`${SHOP}/checkout`, 5]], {
        ...FILLS_FORMS,
        cards: true,
      });
      const [tab] = tabs;
      if (tab === undefined) return assert.fail("no tab");
      const id = SecretId.make("sec_cardcccccccccccc");
      yield* secrets
        .add({
          id,
          name: SecretName.make("visa"),
          draft: { _tag: "card", card: Redacted.make(VISA) },
          access: { _tag: "bots", botIds: [] },
          forYou: true,
        })
        .pipe(Effect.orDie);

      // The person is asked on the computer, and takes their time.
      const answer = yield* host.holdNext("tab.confirmCard");
      const filling = yield* forms
        .fillTab({ id, tab, device: laptop })
        .pipe(Effect.orDie, Effect.forkChild);
      while (!(yield* host.calls).some((call) => call.call === "tab.confirmCard")) {
        yield* Effect.yieldNow;
      }
      // Meanwhile a bot the card does not allow comes onto the tab, where it could read it.
      yield* browser.tools.snapshot(by(bea.id), { tab }).pipe(Effect.orDie);
      yield* answer;

      assert.deepStrictEqual(yield* Fiber.join(filling), { _tag: "refused", reason: "bots" });
      assert.lengthOf(yield* host.formFills, 0);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("offers no card at all on a desktop whose app fills only addresses", () =>
  Effect.gen(function* () {
    const forms = yield* PersonForms;
    const secrets = yield* Secrets;
    const { host, tabs } = yield* desktopWith([[`${SHOP}/checkout`, 5]]);
    const [tab] = tabs;
    if (tab === undefined) return assert.fail("no tab");
    const id = SecretId.make("sec_cardbbbbbbbbbbbb");
    yield* secrets
      .add({
        id,
        name: SecretName.make("visa"),
        draft: { _tag: "card", card: Redacted.make(VISA) },
        access: { _tag: "bots", botIds: [] },
        forYou: true,
      })
      .pipe(Effect.orDie);

    const listed = yield* forms
      .entriesForTab({ tab, kind: "card", device: laptop })
      .pipe(Effect.flip);
    assert.strictEqual(listed._tag === "NotFound" ? listed.resource : listed._tag, "browser-tab");
    const fill = yield* forms.fillTab({ id, tab, device: laptop }).pipe(Effect.flip);
    assert.strictEqual(fill._tag === "NotFound" ? fill.resource : fill._tag, "browser-tab");
    assert.lengthOf(yield* host.formFills, 0);
  }).pipe(Effect.provide(TestDomain.layer)),
);
