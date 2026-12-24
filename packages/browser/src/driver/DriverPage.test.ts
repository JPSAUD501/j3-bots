// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import {
  type BrowserHostError,
  type BrowserPageState,
  type BrowserPointerAim,
  type BrowserScreencastFrame,
  BrowserTabRef,
  MAX_BROWSER_SNAPSHOT_LENGTH,
} from "@j3-bots/contracts";
import { moveArrival, moveResponse, pointer } from "@j3-bots/design-tokens";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { chromium, type Route } from "playwright-core";
import type { OwnViewport } from "./emulation.ts";
import { sessionReach } from "./pageReach.ts";
import type { PasskeyMode } from "./passkeys.ts";
import { MASKED_VALUE } from "./redact.ts";
import {
  type DriverPage,
  makeDriverPage,
  type PointerDrawing,
  type PointerReporter,
} from "./DriverPage.ts";

/** A Chromium to drive; CI and the checks set it, and without one these tests are skipped. */
const executablePath = process.env["J3_TEST_CHROMIUM"];

const SITE = "http://site.test";
/**
 * A site where a page may ask for a passkey: a secure context with a name.
 * A routed `https` page has no certificate, and Chromium refuses a passkey
 * there at once; a loopback name is secure over `http`.
 */
const KEYS = "http://localhost:9";

/** Fake pages, served by the test itself: nothing leaves the machine. */
const PAGES: Readonly<Record<string, string>> = {
  "/form": `<title>Form</title>
    <label>Name <input id="name"></label>
    <button onclick="document.querySelector('#out').textContent = 'sent ' + document.querySelector('#name').value">Send</button>
    <p id="out"></p>`,
  "/other": `<title>Other</title><button onclick="document.title = 'clicked'">Elsewhere</button>`,
  "/fits": `<meta name="viewport" content="width=device-width, initial-scale=1"><title>Fits</title>`,
  "/waiting": `<title>Waiting</title><button disabled onclick="document.title = 'clicked'">Go</button>`,
  "/long": `<title>Long</title><p>${"word ".repeat(6_000)}</p>`,
  "/secret": `<title>Signed in as hunter-two-secret</title>
    <label>Password <input type="password" value="hunter-two-secret"></label>
    <p>Your password is hunter-two-secret</p>`,
  "/pay": `<title>Checkout</title>
    <form>
      <label>Card number <input autocomplete="cc-number" value="4111 1111 1111 1111"></label>
      <label>Name on card <input id="holder" value="Ana Souza"></label>
    </form>
    <iframe srcdoc='<label>Numero do cartao <input name="cardnumber" value="5555555555554444"></label>'></iframe>`,
  // Elements a step names by what the accessibility tree calls them.
  "/names": `<meta charset="utf-8"><title>Names</title>
    <label><input type="checkbox" id="direct"> Só voos diretos</label>
    <button role="switch" aria-checked="false" aria-label="Notificações"
      onclick="this.setAttribute('aria-checked', String(this.getAttribute('aria-checked') !== 'true'))"></button>
    <label>E-mail <input id="email"></label>
    <label>Senha <input type="password" id="password"></label>
    <label>Mês <select><option value="1">Janeiro</option><option value="3">Março</option></select></label>
    <button>Comprar</button>
    <button>Plan: "Lisboa" it's ${"very ".repeat(30)}long</button>
    <label><input type="checkbox" id="keep"> Keep hunter-two-secret <input type="password" value="hunter-two-secret"></label>`,
  "/dialog": `<title>Dialog</title><button onclick="document.title = String(confirm('Leave?'))">Leave</button>`,
  // What opens a new tab: a link that asks for one, and the page's own script.
  "/shop": `<title>Shop</title>
    <a href="/other" target="_blank">Pay</a>
    <button onclick="window.open('/other')">Preview</button>
    <button onclick="document.title = 'stayed'">Stay</button>
    <button onclick="if (confirm('Leave?')) window.open('/other')">Ask</button>
    <button onclick="history.pushState(null, '', '/shop/review')">Continue</button>`,
  "/keeps": `<title>Keeps</title><input id="note">
    <script>addEventListener("beforeunload", (event) => event.preventDefault());</script>`,
  "/greets": `<title>Greets</title><script>alert("Hello");</script>`,
  // A frame away from the corner, past a margin, a border and padding.
  "/settings": `<title>Settings</title>
    <label>Display name <input></label>
    <iframe title="Support chat" style="display: block; margin: 120px 0 0 40px; border: 7px solid; padding: 11px 5px"
      srcdoc="<button onclick='top.document.title = &quot;sent&quot;'>Send</button>"></iframe>`,
  // A page with a frame of another site, which has a frame of a third.
  "/framed": `<title>Framed</title>
    <iframe allow="publickey-credentials-get *" src="http://other.localhost:9/inner"></iframe>`,
  "/inner": `<title>Inner</title>
    <iframe allow="publickey-credentials-get *" src="http://third.localhost:9/asks"></iframe>`,
  "/beside": `<title>Beside</title>
    <iframe allow="publickey-credentials-get *" src="http://other.localhost:9/passkey"></iframe>`,
  // Asks for a passkey as its first script runs.
  "/asks": `<title>Asks</title><script>
    window.asked = navigator.credentials
      .get({ publicKey: { challenge: new Uint8Array(32), rpId: location.hostname } })
      .then((credential) => credential.type, (error) => error.name);
  </script>`,
  "/passkey": `<title>Keys</title><script>
    const challenge = new Uint8Array(32);
    window.signIn = (timeout) => navigator.credentials
      .get({ publicKey: { challenge, rpId: location.hostname, ...(timeout === undefined ? {} : { timeout }) } })
      .then((credential) => credential.type, (error) => error.name);
    window.register = () => navigator.credentials
      .create({ publicKey: {
        challenge,
        rp: { id: location.hostname, name: "Keys" },
        user: { id: new Uint8Array(8), name: "ada@example.com", displayName: "Ada" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      } })
      .then((credential) => credential.type, (error) => error.name);
  </script>`,
};

/**
 * A driver over a fresh page of a Chromium launched for the test, at
 * Playwright's own size; at `before` already, when given, as the driver starts.
 */
const drivenAt = (viewport?: OwnViewport, passkeys: PasskeyMode = "wait", before?: string) =>
  Effect.gen(function* () {
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() =>
        chromium.launch({
          ...(executablePath === undefined ? {} : { executablePath }),
          headless: true,
        }),
      ),
      (opened) => Effect.promise(() => opened.close()),
    );
    // A context of the test's own, which may have more tabs than the driven one.
    const context = yield* Effect.promise(() => browser.newContext());
    const page = yield* Effect.promise(() => context.newPage());
    // Both sites serve the same pages.
    const serve = async (route: Route) => {
      const path = new URL(route.request().url()).pathname;
      const body = PAGES[path];
      if (path === "/refused") return route.abort("connectionrefused");
      return body === undefined
        ? route.fulfill({ status: 404, body: "" })
        : route.fulfill({ contentType: "text/html", body });
    };
    // For every tab of the context, as one the test opens beside the driven one.
    yield* Effect.promise(() => context.route(`${SITE}/**`, serve));
    yield* Effect.promise(() => context.route(`${KEYS}/**`, serve));
    yield* Effect.promise(() => context.route("http://*.localhost:9/**", serve));
    if (before !== undefined) yield* Effect.promise(() => page.goto(before));
    const cdp = yield* Effect.promise(() => page.context().newCDPSession(page));
    return yield* makeDriverPage({
      tab: BrowserTabRef.make("tab-1"),
      page,
      cdp,
      ...(viewport === undefined ? {} : { viewport }),
      passkeys: { mode: passkeys, reach: sessionReach(cdp) },
    });
  });
const driven = drivenAt();

const refOf = (tree: string, name: string) => {
  // Other attributes, such as [active], may come before the ref.
  const ref = new RegExp(`"${name}"(?: \\[[^\\]]+\\])*? \\[ref=(\\S+?)\\]`).exec(tree)?.[1];
  if (ref === undefined) throw new Error(`No ref for ${name} in:\n${tree}`);
  return `aria-ref=${ref}`;
};

const reason = (error: BrowserHostError) => error.reason;

/** The centre of the box of the element named `name` in a tree read with boxes. */
const centreOf = (tree: string, name: string) => {
  const box = new RegExp(`"${name}".*\\[box=(-?\\d+),(-?\\d+),(\\d+),(\\d+)\\]`).exec(tree);
  const [x, y, width, height] = (box ?? []).slice(1).map(Number);
  if (x === undefined || y === undefined || width === undefined || height === undefined)
    throw new Error(`No box for ${name} in:\n${tree}`);
  return [x + width / 2, y + height / 2] as const;
};

describe.skipIf(executablePath === undefined)("makeDriverPage", () => {
  it.live(
    "acts by the refs of the latest snapshot, and refuses them once the page changed",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        const first = yield* driver.snapshot({ includeImage: false });
        assert.strictEqual(first.title, "Form");
        const name = refOf(first.tree, "Name");
        assert.match(name, /^aria-ref=j3-[a-z\d]+-[a-z\d]+-e\d+$/);

        yield* driver.act({ action: "type", locator: name, text: "Ada" });
        yield* driver.act({ action: "click", locator: refOf(first.tree, "Send") });
        yield* driver.waitFor({ text: "sent Ada", timeoutMs: 2_000 });
        assert.deepStrictEqual(
          yield* driver.evaluate({
            expression: "document.querySelector('#out').textContent",
            awaitPromise: false,
          }),
          { value: "sent Ada" },
        );

        // Another snapshot of the same document keeps the refs: another bot's read takes nothing.
        const second = yield* driver.snapshot({ includeImage: false });
        assert.strictEqual(refOf(second.tree, "Name"), name);
        yield* driver.act({ action: "hover", locator: name });
        // A ref goes alone, so no selector can carry the browser's own numbers past the check.
        assert.strictEqual(
          reason(
            yield* Effect.flip(
              driver.act({ action: "click", locator: `button >> internal:has="${name}"` }),
            ),
          ),
          "invalid-target",
        );
        const send = refOf(second.tree, "Send");
        yield* driver.navigate({ kind: "url", url: `${SITE}/other` }, {});
        assert.strictEqual(
          reason(yield* Effect.flip(driver.act({ action: "click", locator: send }))),
          "stale-ref",
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "says what each action did, by its element's role and name, and never what was typed",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/names` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false });
        const act = (action: Parameters<DriverPage["act"]>[0]) => driver.act(action);

        // A box says whether the click left it checked.
        const direct = refOf(tree, "Só voos diretos");
        assert.deepStrictEqual(yield* act({ action: "click", locator: direct }), {
          did: { target: { role: "checkbox", name: "Só voos diretos", checked: true } },
        });
        assert.deepStrictEqual(yield* act({ action: "click", locator: direct }), {
          did: { target: { role: "checkbox", name: "Só voos diretos", checked: false } },
        });
        assert.deepStrictEqual(
          yield* act({ action: "click", locator: refOf(tree, "Notificações") }),
          { did: { target: { role: "switch", name: "Notificações", checked: true } } },
        );

        // A field by its name, the typing nowhere.
        const typed = [
          yield* act({ action: "type", locator: refOf(tree, "E-mail"), text: "ada@example.com" }),
          yield* act({ action: "type", locator: refOf(tree, "Senha"), text: "hunter-three" }),
        ];
        assert.deepStrictEqual(typed, [
          { did: { target: { role: "textbox", name: "E-mail" } } },
          { did: { target: { role: "textbox", name: "Senha" } } },
        ]);

        // A select by its own name and the option's label.
        assert.deepStrictEqual(
          yield* act({ action: "select", locator: refOf(tree, "Mês"), values: ["3"] }),
          {
            selected: ["3"],
            did: { target: { role: "combobox", name: "Mês" }, option: "Março" },
          },
        );

        // A name YAML quotes, with quotes of its own, is cut with an ellipsis.
        const plan = `aria-ref=${/- 'button "Plan: .*\[ref=(\S+?)\]/.exec(tree)?.[1] ?? ""}`;
        const long = yield* act({ action: "click", locator: plan });
        const name = long.did?.target?.name ?? "";
        assert.strictEqual(name.length, 80);
        assert.match(name, /^Plan: "Lisboa" it's very very .*…$/);
        // A name holds what the page hides behind dots as the snapshot does: masked.
        const keep = yield* act({
          action: "click",
          locator: refOf(tree, "Keep •••••••• ••••••••"),
        });
        assert.strictEqual(keep.did?.target?.name, `Keep ${MASKED_VALUE} ${MASKED_VALUE}`);
        assert.notInclude(JSON.stringify(keep), "hunter-two-secret");

        // A selector's element goes unnamed, and leaves the snapshot's refs working.
        assert.deepStrictEqual(yield* act({ action: "click", locator: "text=Comprar" }), {});
        assert.deepStrictEqual(yield* act({ action: "hover", locator: refOf(tree, "Comprar") }), {
          did: { target: { role: "button", name: "Comprar" } },
        });

        // A named key is kept, a character never; a point has no element to name.
        assert.deepStrictEqual(yield* act({ action: "press", key: "Enter" }), {
          did: { key: "Enter" },
        });
        assert.deepStrictEqual(yield* act({ action: "press", key: "a", modifiers: ["Control"] }), {
          did: { key: "Control+a" },
        });
        assert.deepStrictEqual(yield* act({ action: "press", key: "a" }), {});
        assert.deepStrictEqual(yield* act({ action: "click", x: 5, y: 5 }), {});
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "waits for a pointer drawn for someone to get there before it clicks or types, and for none otherwise",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false });
        yield* driver.evaluate({
          expression: `window.pressed = [];
            for (const kind of ["mousedown", "keydown"]) addEventListener(kind, () => pressed.push(Date.now()), true);`,
          awaitPromise: false,
        });
        const pressed = Effect.map(
          driver.evaluate({ expression: "pressed", awaitPromise: false }),
          ({ value }) => Schema.decodeUnknownSync(Schema.Array(Schema.Number))(value),
        );
        const points: Array<{ readonly action: "move" | "click"; readonly at: number }> = [];
        let drawing: PointerDrawing | null = "pictures";
        const reporter: PointerReporter = {
          point: (_, action) =>
            Effect.map(Clock.currentTimeMillis, (at) => void points.push({ action, at })),
          drawn: Effect.sync(() => drawing),
        };
        const send = refOf(tree, "Send");
        const name = refOf(tree, "Name");

        // New to the page, the pointer comes in from behind its arrow before the click lands.
        yield* driver.act({ action: "click", locator: send }, reporter);
        // Typing into a field the pointer is not on: it goes there first.
        yield* driver.act({ action: "type", locator: name, text: "a" }, reporter);
        // The field has the focus now, so the pointer stays where it is.
        yield* driver.act({ action: "type", locator: name, text: "d" }, reporter);
        // With no one to draw the pointer for, nothing waits.
        drawing = null;
        yield* driver.act({ action: "click", locator: send }, reporter);

        const [clicked, typed, , unwatched] = yield* pressed;
        const [first, toName, last] = points;
        assert.deepStrictEqual(
          points.map((point) => point.action),
          ["click", "move", "click"],
        );
        if (
          clicked === undefined ||
          typed === undefined ||
          unwatched === undefined ||
          first === undefined ||
          toName === undefined ||
          last === undefined
        )
          throw new Error("an action or a point is missing");
        assert.isAtLeast(clicked - first.at, moveArrival(pointer.arriveResponse) * 1000 - 20);
        assert.isAtLeast(typed - toName.at, moveArrival(moveResponse(0)) * 1000 - 20);
        assert.isBelow(unwatched - last.at, 400);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "says, as its pointer goes, what it is to do there and on which element, with the bot's reason",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/names` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false });
        const points: Array<{
          readonly at: { readonly x: number; readonly y: number };
          readonly aim: BrowserPointerAim | undefined;
        }> = [];
        const reporter: PointerReporter = {
          point: (at, _, aim) => Effect.sync(() => void points.push({ at, aim })),
          drawn: Effect.succeed("pictures"),
        };
        const act = (action: Parameters<DriverPage["act"]>[0]) => driver.act(action, reporter);
        const direct = refOf(tree, "Só voos diretos");

        // A box is checked, then unchecked; a switch turned on: as each stands before the click.
        yield* act({ action: "click", locator: direct, reason: "Only direct flights" });
        yield* act({ action: "click", locator: direct });
        yield* act({ action: "click", locator: refOf(tree, "Notificações") });
        // A field it types in, and something it points at.
        yield* act({ action: "type", locator: refOf(tree, "E-mail"), text: "a" });
        yield* act({ action: "hover", locator: refOf(tree, "Comprar") });
        // A selector's element has its box but no name; a point has neither.
        yield* act({ action: "click", locator: "text=Comprar" });
        yield* act({ action: "click", x: 5, y: 5 });

        assert.deepStrictEqual(
          points.map(({ aim }) =>
            aim === undefined
              ? null
              : { verb: aim.verb, name: aim.name ?? null, reason: aim.reason ?? null },
          ),
          [
            { verb: "check", name: "Só voos diretos", reason: "Only direct flights" },
            { verb: "uncheck", name: "Só voos diretos", reason: null },
            { verb: "switchOn", name: "Notificações", reason: null },
            { verb: "type", name: "E-mail", reason: null },
            { verb: "hover", name: "Comprar", reason: null },
            { verb: "click", name: null, reason: null },
            null,
          ],
        );
        // Each box is its element's, around the point the pointer goes to.
        for (const { at, aim } of points) {
          if (aim === undefined) continue;
          const { box } = aim;
          assert.isAbove(box.width, 0);
          assert.isAbove(box.height, 0);
          assert.approximately(at.x, box.x + box.width / 2, 0.5);
          assert.approximately(at.y, box.y + box.height / 2, 0.5);
        }
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "starts the pointer over where its drawing does: the page's own at a new document, viewers' at a new address",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        yield* driver.evaluate({
          expression: `window.pressed = [];
            addEventListener("mousedown", () => pressed.push(Date.now()), true);`,
          awaitPromise: false,
        });
        const points: Array<number> = [];
        let drawing: PointerDrawing = "page";
        const reporter: PointerReporter = {
          point: () => Effect.map(Clock.currentTimeMillis, (at) => void points.push(at)),
          drawn: Effect.sync(() => drawing),
        };
        /** Clicks Send at the address `search` gives the same document: how long the click waited for its pointer. */
        const clickSendAt = Effect.fn(function* (search: string) {
          yield* driver.evaluate({
            expression: `history.pushState(null, "", ${JSON.stringify(search)})`,
            awaitPromise: false,
          });
          const { tree } = yield* driver.snapshot({ includeImage: false });
          yield* driver.act({ action: "click", locator: refOf(tree, "Send") }, reporter);
          const { value } = yield* driver.evaluate({ expression: "pressed", awaitPromise: false });
          const pressed = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Number))(value);
          const [clicked, pointed] = [pressed.at(-1), points.at(-1)];
          if (clicked === undefined || pointed === undefined) throw new Error("no click or point");
          return clicked - pointed;
        });
        const arrival = moveArrival(pointer.arriveResponse) * 1000;

        assert.isAtLeast(yield* clickSendAt("?step=1"), arrival - 20);
        // The same document at a new address: the page's drawing keeps the pointer where it was.
        assert.isBelow(yield* clickSendAt("?step=2"), arrival - 150);
        // Viewers' drawing over pictures starts it over at a new address.
        drawing = "pictures";
        assert.isAtLeast(yield* clickSendAt("?step=3"), arrival - 20);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "never lets an action that waits land on the next page's element",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/waiting` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false });
        // The button is disabled, so the click waits for it.
        const click = yield* driver
          .act({ action: "click", locator: refOf(tree, "Go"), timeoutMs: 10_000 })
          .pipe(Effect.flip, Effect.forkChild);
        yield* Effect.sleep(300);
        yield* driver.navigate({ kind: "url", url: `${SITE}/other` }, {});
        // Another bot reads the new page, so the browser numbers its elements again.
        yield* driver.snapshot({ includeImage: false });
        assert.strictEqual((yield* Fiber.join(click)).reason, "stale-ref");
        assert.strictEqual((yield* driver.state).title, "Other");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "tells a tap on a text field from a tap elsewhere",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false, boxes: true });
        assert.isTrue(yield* driver.probe(...centreOf(tree, "Name")));
        assert.isFalse(yield* driver.probe(...centreOf(tree, "Send")));
        const waited = yield* Effect.flip(driver.waitFor({ text: "never shown", timeoutMs: 300 }));
        assert.strictEqual(waited.reason, "timeout");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "gives boxes only when asked, those in a frame where a click at them lands",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/settings` }, {});
        const plain = yield* driver.snapshot({ includeImage: false });
        assert.notInclude(plain.tree, "[box=");
        assert.deepStrictEqual(plain.viewport, { width: 1280, height: 720 });
        const { tree } = yield* driver.snapshot({ includeImage: false, boxes: true });
        const [x, y] = centreOf(tree, "Send");
        // Past the frame's margin, border and padding, as the page lays it out.
        assert.isAbove(x, 40 + 7 + 5);
        assert.isAbove(y, 120 + 7 + 11);
        yield* driver.act({ action: "click", x, y });
        assert.strictEqual((yield* driver.state).title, "sent");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "says how a picture's pixels map onto the viewport's",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        yield* driver.emulate({ width: 640, height: 480, scale: 2, touch: false });
        const { viewport, image } = yield* driver.snapshot({ includeImage: true });
        assert.deepStrictEqual(viewport, { width: 640, height: 480 });
        assert.strictEqual(image?.width, 1280);
        assert.strictEqual(image?.scale, 2);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "hides a password's value everywhere the snapshot shows it",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/secret` }, {});
        const snapshot = yield* driver.snapshot({ includeImage: true });
        assert.notInclude(snapshot.tree, "hunter-two-secret");
        assert.include(snapshot.tree, `Your password is ${MASKED_VALUE}`);
        assert.strictEqual(snapshot.title, `Signed in as ${MASKED_VALUE}`);
        assert.strictEqual(snapshot.image?.mimeType, "image/png");
        assert.isAbove(snapshot.image?.width ?? 0, 0);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "hides a card's number in the page and its frames, as a password's, and keeps the field",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/pay` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false });
        for (const number of ["4111 1111 1111 1111", "5555555555554444"])
          assert.notInclude(tree, number);
        // The field stays, so the bot sees it is filled.
        assert.include(tree, `textbox "Card number" `);
        assert.include(tree, `: ${MASKED_VALUE}`);
        // Only the number: the name on the card shows as the page has it.
        assert.include(tree, "Ana Souza");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "reports a page that failed to load, and refuses an address that is not the web",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        const failed = yield* driver.navigate({ kind: "url", url: `${SITE}/refused` }, {});
        assert.strictEqual(failed.url, `${SITE}/refused`);
        assert.deepStrictEqual(failed.loadError, {
          url: `${SITE}/refused`,
          code: -102,
          description: "ERR_CONNECTION_REFUSED",
        });
        assert.strictEqual(
          reason(
            yield* Effect.flip(driver.navigate({ kind: "url", url: "file:///etc/hosts" }, {})),
          ),
          "refused",
        );
        const loaded = yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        assert.strictEqual(loaded.loadError, null);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "returns from a click that opens a dialog, and answers the dialog",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/dialog` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false });
        yield* driver.act({ action: "click", locator: refOf(tree, "Leave") });
        assert.deepStrictEqual((yield* driver.state).dialog, {
          kind: "confirm",
          message: "Leave?",
          defaultValue: "",
        });
        // The page runs nothing while the dialog waits, so page work is refused, not left hanging.
        assert.strictEqual(
          reason(yield* Effect.flip(driver.snapshot({ includeImage: false }))),
          "refused",
        );
        yield* driver.answerDialog(true);
        assert.strictEqual((yield* driver.state).title, "true");
        assert.strictEqual(reason(yield* Effect.flip(driver.answerDialog(true))), "invalid-target");
        // A key that opens a dialog returns too: the button kept the focus.
        yield* driver.act({ action: "press", key: "Enter" });
        assert.strictEqual((yield* driver.state).dialog?.kind, "confirm");
        yield* driver.answerDialog(false);
        assert.strictEqual((yield* driver.state).title, "false");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "says when an action made the page open a new tab, and not when it did not",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/shop` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false });
        const opened = (name: string) =>
          Effect.map(
            driver.act({ action: "click", locator: refOf(tree, name) }),
            (done) => done.opened,
          );
        assert.strictEqual(yield* opened("Pay"), true);
        assert.isUndefined(yield* opened("Stay"));
        assert.strictEqual(yield* opened("Preview"), true);
        // One the page opens as its dialog closes comes of the answer.
        assert.isUndefined(yield* opened("Ask"));
        assert.deepStrictEqual(yield* driver.answerDialog(true), { opened: true });
        assert.isUndefined(yield* opened("Ask"));
        assert.deepStrictEqual(yield* driver.answerDialog(false), {});
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "counts a new document, and not an address the page's script changes",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/shop` }, {});
        const shop = yield* driver.documents;
        const { tree } = yield* driver.snapshot({ includeImage: false });
        yield* driver.act({ action: "click", locator: refOf(tree, "Continue") });
        assert.strictEqual((yield* driver.state).url, `${SITE}/shop/review`);
        assert.strictEqual(yield* driver.documents, shop);
        yield* driver.navigate({ kind: "url", url: `${SITE}/other` }, {});
        assert.strictEqual(yield* driver.documents, shop + 1);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "returns from a navigation the page left or the page it comes to answers with a dialog",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/keeps` }, {});
        yield* driver.act({ action: "type", locator: "#note", text: "bread" });
        const objected = yield* driver.navigate({ kind: "url", url: `${SITE}/other` }, {});
        assert.strictEqual(objected.dialog?.kind, "beforeunload");
        assert.strictEqual(objected.url, `${SITE}/keeps`);
        yield* driver.answerDialog(false);
        assert.strictEqual((yield* driver.state).title, "Keeps");
        yield* driver.navigate({ kind: "reload" }, {});
        yield* driver.answerDialog(true);
        const greeted = yield* driver.navigate({ kind: "url", url: `${SITE}/greets` }, {});
        assert.deepStrictEqual(greeted.dialog, {
          kind: "alert",
          message: "Hello",
          defaultValue: "",
        });
        yield* driver.answerDialog(true);
        assert.strictEqual((yield* driver.state).title, "Greets");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "cuts a tree with no line end in reach to its limit",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/long` }, {});
        const snapshot = yield* driver.snapshot({ includeImage: false });
        assert.isTrue(snapshot.truncated);
        assert.isAtMost(snapshot.tree.length, MAX_BROWSER_SNAPSHOT_LENGTH);
        assert.isAbove(snapshot.tree.length, MAX_BROWSER_SNAPSHOT_LENGTH / 2);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "gives a second screencast of a tab the page's pictures, ending the first, whose end stops nothing",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        const options = { maxWidth: 640, maxHeight: 480, quality: 50 };
        // The first holds a picture it never acknowledges, as a watcher that let go of it does.
        const first = yield* driver.screencast(options).pipe(Stream.runCollect, Effect.forkChild);
        yield* Effect.sleep(300);
        const second = yield* Queue.unbounded<BrowserScreencastFrame>();
        const watching = yield* driver.screencast(options).pipe(
          Stream.runForEach((frame) =>
            Queue.offer(second, frame).pipe(Effect.andThen(driver.screencastAck(frame.frame))),
          ),
          Effect.forkChild,
        );
        // The first ends on its own once the second takes its place.
        yield* Fiber.join(first);
        // Its end stopped nothing: a change to the page still comes to the second.
        yield* Effect.sleep(300);
        yield* Queue.clear(second);
        yield* driver.evaluate({
          expression: "document.body.style.background = 'rgb(200, 30, 30)'",
          awaitPromise: false,
        });
        yield* Queue.take(second).pipe(Effect.timeout("10 seconds"));
        yield* Fiber.interrupt(watching);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "stops a script that runs too long, and refuses a result over the limit",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        const stuck = yield* Effect.flip(
          driver.evaluate({ expression: "while (true) {}", awaitPromise: false, timeoutMs: 500 }),
        );
        assert.strictEqual(stuck.reason, "timeout");
        // The page answers again once the script is stopped.
        assert.deepStrictEqual(
          yield* driver.evaluate({ expression: "1 + 1", awaitPromise: false }),
          { value: 2 },
        );
        assert.deepStrictEqual(
          yield* driver.evaluate({
            expression: "await new Promise((done) => setTimeout(() => done('later'), 10))",
            awaitPromise: true,
          }),
          { value: "later" },
        );
        assert.strictEqual(
          reason(
            yield* Effect.flip(
              driver.evaluate({ expression: "'x'.repeat(70000)", awaitPromise: false }),
            ),
          ),
          "too-large",
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live("lays the page out at a viewer's area, touch included, and at its own size after", () =>
    Effect.gen(function* () {
      const driver = yield* drivenAt({ kind: "fixed", width: 1280, height: 720, scale: 1 });
      // A page made for phones, as it says: one that says nothing is laid out 980 pixels wide on a phone.
      yield* driver.navigate({ kind: "url", url: `${SITE}/fits` }, {});
      const laidOut = Effect.map(
        driver.evaluate({
          expression: "[innerWidth, innerHeight, devicePixelRatio, navigator.maxTouchPoints > 0]",
          awaitPromise: false,
        }),
        ({ value }) => value,
      );
      yield* driver.emulate({ width: 390, height: 700, scale: 3, touch: true });
      assert.deepStrictEqual(yield* laidOut, [390, 700, 3, true]);
      yield* driver.emulate(null);
      assert.deepStrictEqual(yield* laidOut, [1280, 720, 1, false]);
    }).pipe(Effect.scoped),
  );
  describe("a page's passkey requests", () => {
    /** The page's state once `check` holds of its passkey, within 5 s. */
    const passkeyWhere = (
      driver: DriverPage,
      check: (passkey: BrowserPageState["passkey"]) => boolean,
    ) =>
      Effect.gen(function* () {
        const deadline = (yield* Clock.currentTimeMillis) + 5_000;
        for (;;) {
          const state = yield* driver.state;
          if (check(state.passkey)) return state.passkey;
          if ((yield* Clock.currentTimeMillis) > deadline)
            throw new Error(`The passkey stayed ${JSON.stringify(state.passkey)}`);
          yield* Effect.sleep(50);
        }
      });
    const value = (driver: DriverPage, expression: string) =>
      Effect.map(driver.evaluate({ expression, awaitPromise: true }), (result) => result.value);

    /** What `expression` gives in the frame at `url`, once the page has one. */
    const inFrame = (driver: DriverPage, url: string, expression: string) =>
      Effect.gen(function* () {
        const deadline = (yield* Clock.currentTimeMillis) + 5_000;
        for (;;) {
          const frame = driver.page.frames().find((each) => each.url() === url);
          if (frame !== undefined)
            return yield* Effect.promise((): Promise<unknown> => frame.evaluate(expression));
          if ((yield* Clock.currentTimeMillis) > deadline) throw new Error(`No frame at ${url}`);
          yield* Effect.sleep(50);
        }
      });
    /** The page's global names, and the shape of the wrapped functions, as a page's script sees them. */
    const SEEN = `[
      Object.getOwnPropertyNames(globalThis).sort(),
      [navigator.credentials.get.name, navigator.credentials.get.length],
      [navigator.credentials.create.name, navigator.credentials.create.length],
      Object.getOwnPropertySymbols(CredentialsContainer.prototype).map(String),
      Function.prototype.toString.call(navigator.credentials.get),
    ]`;
    const seen = <E>(read: Effect.Effect<unknown, E>) =>
      read.pipe(
        Effect.flatMap(
          Schema.decodeUnknownEffect(
            Schema.Tuple([
              Schema.Array(Schema.String),
              Schema.Tuple([Schema.String, Schema.Number]),
              Schema.Tuple([Schema.String, Schema.Number]),
              Schema.Array(Schema.String),
              Schema.String,
            ]),
          ),
        ),
        Effect.orDie,
      );

    it.live(
      "says one waits for the person, and ends it as their cancel does",
      () =>
        Effect.gen(function* () {
          const driver = yield* drivenAt(undefined, "wait");
          yield* driver.navigate({ kind: "url", url: `${KEYS}/passkey` }, {});
          yield* value(driver, "(window.asked = signIn(), 0)");
          assert.deepStrictEqual(
            yield* passkeyWhere(driver, (passkey) => passkey?.status === "waiting"),
            { use: "sign-in", site: "localhost", status: "waiting" },
          );
          yield* driver.endPasskey;
          assert.strictEqual(yield* value(driver, "window.asked"), "NotAllowedError");
          assert.isNull(yield* passkeyWhere(driver, (passkey) => passkey === null));
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "watches a document that loaded before, and no document's script ever finds what tells the host",
      () =>
        Effect.gen(function* () {
          const driver = yield* drivenAt(undefined, "refuse", `${KEYS}/passkey`);
          // The same page in a tab no one drives: what a page sees of the browser alone.
          const plain = yield* Effect.promise(async () => {
            const opened = await driver.page.context().newPage();
            await opened.goto(`${KEYS}/passkey`);
            return opened;
          });
          const alone = yield* seen(Effect.promise((): Promise<unknown> => plain.evaluate(SEEN)));
          const loadedBefore = yield* seen(value(driver, SEEN));
          // All but the functions' source, as the browser's own.
          assert.deepStrictEqual(loadedBefore.slice(0, 4), alone.slice(0, 4));
          assert.strictEqual(yield* value(driver, "signIn()"), "NotAllowedError");
          assert.deepStrictEqual((yield* driver.state).passkey, {
            use: "sign-in",
            site: "localhost",
            status: "refused",
          });
          // A proxy of the browser's own function, whose source names none.
          assert.strictEqual(alone[4], "function get() { [native code] }");
          assert.strictEqual(loadedBefore[4], "function () { [native code] }");

          yield* driver.navigate({ kind: "url", url: `${KEYS}/passkey` }, {});
          assert.deepStrictEqual(yield* seen(value(driver, SEEN)), loadedBefore);
          // A frame the page makes, with no address of its own, is watched as the page.
          assert.deepStrictEqual(
            yield* value(
              driver,
              `(() => {
                const frame = document.body.appendChild(document.createElement("iframe"));
                const own = new Set(Object.getOwnPropertyNames(window));
                return [
                  Object.getOwnPropertyNames(frame.contentWindow).filter((name) => !own.has(name)),
                  Function.prototype.toString.call(frame.contentWindow.navigator.credentials.get),
                ];
              })()`,
            ),
            [[], "function () { [native code] }"],
          );
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "tells a frame of another site no at once, from its first script, and a frame within it too",
      () =>
        Effect.gen(function* () {
          const driver = yield* drivenAt(undefined, "refuse");
          yield* driver.navigate({ kind: "url", url: `${KEYS}/framed` }, {});
          assert.strictEqual(
            yield* inFrame(driver, "http://third.localhost:9/asks", "window.asked"),
            "NotAllowedError",
          );
          assert.deepStrictEqual((yield* driver.state).passkey, {
            use: "sign-in",
            site: "third.localhost",
            status: "refused",
          });
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "watches the frames of other sites that were there before it, which find nothing either",
      () =>
        Effect.gen(function* () {
          const driver = yield* drivenAt(undefined, "refuse", `${KEYS}/beside`);
          const frame = "http://other.localhost:9/passkey";
          const names = "Object.getOwnPropertyNames(globalThis).sort()";
          const before = yield* inFrame(driver, frame, names);
          assert.strictEqual(yield* inFrame(driver, frame, "signIn()"), "NotAllowedError");
          assert.deepStrictEqual((yield* driver.state).passkey, {
            use: "sign-in",
            site: "other.localhost",
            status: "refused",
          });
          assert.deepStrictEqual(yield* inFrame(driver, frame, names), before);
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "never runs a trap a page puts on Object.prototype, so the page gets neither the browser's function nor the script",
      () =>
        Effect.gen(function* () {
          const driver = yield* drivenAt(undefined, "refuse");
          yield* driver.navigate({ kind: "url", url: `${KEYS}/passkey` }, {});
          assert.deepStrictEqual(
            yield* value(
              driver,
              `(() => {
                const traps = ["getOwnPropertyDescriptor", "ownKeys", "has", "getPrototypeOf",
                  "isExtensible", "defineProperty", "deleteProperty", "construct"];
                const trapped = [];
                for (const trap of traps)
                  Object.defineProperty(Object.prototype, trap, {
                    configurable: true,
                    value(...args) {
                      trapped.push([trap, String(args[0]), String(this.apply), String(this.get)]);
                      return Reflect[trap](...args);
                    },
                  });
                let asked;
                try {
                  for (const wrapped of [navigator.credentials.get, navigator.credentials.create]) {
                    Object.getOwnPropertyDescriptor(wrapped, "name");
                    Reflect.ownKeys(wrapped);
                    Reflect.has(wrapped, "name");
                    Object.getPrototypeOf(wrapped);
                    Object.isExtensible(wrapped);
                  }
                  asked = navigator.credentials.get({
                    publicKey: { challenge: new Uint8Array(32), rpId: location.hostname },
                  });
                } finally {
                  for (const trap of traps) delete Object.prototype[trap];
                }
                return asked.then(
                  (credential) => [trapped, credential.type],
                  (error) => [trapped, error.name],
                );
              })()`,
            ),
            [[], "NotAllowedError"],
          );
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "keeps the page's own signal, from any frame, and fails a call as the browser would",
      () =>
        Effect.gen(function* () {
          const driver = yield* drivenAt(undefined, "wait");
          yield* driver.navigate({ kind: "url", url: `${KEYS}/passkey` }, {});
          const options = "publicKey: { challenge: new Uint8Array(32), rpId: location.hostname }";
          assert.strictEqual(
            yield* value(
              driver,
              `(() => {
                const frame = document.body.appendChild(document.createElement("iframe"));
                const controller = new frame.contentWindow.AbortController();
                const asked = navigator.credentials.get({ ${options}, signal: controller.signal });
                controller.abort();
                return asked.then((credential) => credential.type, (error) => error.name);
              })()`,
            ),
            "AbortError",
          );
          // Not thrown: told the page as a promise's failure, as the browser tells it.
          assert.strictEqual(
            yield* value(
              driver,
              `(() => {
                try {
                  return navigator.credentials
                    .get({ ${options}, signal: {} })
                    .then(() => "answered", (error) => error.name);
                } catch (error) {
                  return "threw " + error.name;
                }
              })()`,
            ),
            "TypeError",
          );
          assert.strictEqual(
            yield* value(
              driver,
              `(() => {
                try {
                  return navigator.credentials
                    .get({ get publicKey() { throw new RangeError("no"); } })
                    .then(() => "answered", (error) => error.name);
                } catch (error) {
                  return "threw " + error.name;
                }
              })()`,
            ),
            "RangeError",
          );
          assert.isNull((yield* driver.state).passkey ?? null);
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "lets a key answer it, as the page asked",
      () =>
        Effect.gen(function* () {
          const driver = yield* drivenAt(undefined, "wait");
          yield* driver.navigate({ kind: "url", url: `${KEYS}/passkey` }, {});
          // A security key of DevTools' own, which answers at once.
          const keys = yield* Effect.promise(() =>
            driver.page.context().newCDPSession(driver.page),
          );
          yield* Effect.promise(() => keys.send("WebAuthn.enable", { enableUI: false }));
          yield* Effect.promise(() =>
            keys.send("WebAuthn.addVirtualAuthenticator", {
              options: {
                protocol: "ctap2",
                transport: "usb",
                hasResidentKey: true,
                hasUserVerification: true,
                isUserVerified: true,
                automaticPresenceSimulation: true,
              },
            }),
          );
          assert.strictEqual(yield* value(driver, "register()"), "public-key");
          assert.isNull(yield* passkeyWhere(driver, (passkey) => passkey === null));
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "tells the page no at once where no one could answer, and says so until the next document",
      () =>
        Effect.gen(function* () {
          const driver = yield* drivenAt(undefined, "refuse");
          yield* driver.navigate({ kind: "url", url: `${KEYS}/passkey` }, {});
          const started = yield* Clock.currentTimeMillis;
          assert.strictEqual(yield* value(driver, "register()"), "NotAllowedError");
          assert.isBelow((yield* Clock.currentTimeMillis) - started, 5_000);
          const refused = { use: "register", site: "localhost", status: "refused" };
          assert.deepStrictEqual((yield* driver.state).passkey, refused);
          // A move within the document is no new document.
          yield* value(driver, "history.pushState(null, '', '/passkey#signed-out')");
          assert.deepStrictEqual((yield* driver.state).passkey, refused);
          yield* driver.navigate({ kind: "url", url: `${KEYS}/passkey` }, {});
          assert.isNull((yield* driver.state).passkey ?? null);
        }).pipe(Effect.scoped),
      60_000,
    );
  });
});
