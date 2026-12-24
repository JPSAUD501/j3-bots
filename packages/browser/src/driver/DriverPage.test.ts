// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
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
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as NetAddress from "effect/net/NetAddress";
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

/** Enough of a page that one change is not most of it. */
const REST = "<p>What a page says besides.</p>".repeat(12);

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
  // Pages that go on after an action: with their server's answer, or without end.
  "/saves": `<title>Saves</title>${REST}<ul id="list"><li>Tea</li></ul>
    <button onclick="fetch('/slow').then((r) => r.text()).then((said) => {
      const item = document.createElement('li'); item.textContent = said; list.append(item); })">Add</button>
    <button>Idle</button>
    <button onclick="fetch('/never')">Pay</button>
    <button onclick="setTimeout(() => fetch('/never'), 200)">Pay once</button>
    <button onclick="fetch('/never'); alert('Sending')">Pay and tell</button>
    <button onclick="history.pushState(null, '', '/saves/new')">Rename</button>`,
  // Goes on to a second request as the first is answered, whose body it never reads.
  "/pays": `<title>Pays</title>${REST}
    <button onclick="fetch('/accepted').then(() => fetch('/never'))">Pay</button>`,
  // Pages that hold a request open from the start, their own or a frame's.
  "/chat": `<title>Chat</title>${REST}<button>Idle</button><script>fetch('/never');</script>`,
  "/embeds": `<title>Embeds</title>${REST}<button>Idle</button>
    <button onclick="setTimeout(() => { at.textContent = 'closed'; }, 400)">Close</button><p id="at"></p>
    <iframe src="/never"></iframe>`,
  "/polls": `<title>Polls</title>${REST}<p id="at"></p><button onclick="at.textContent = 'pressed'">Press</button>
    <script>const poll = () => fetch('/slow').then(poll); poll();</script>`,
  // A page with two frames of its own, one of which shows one thing after another.
  "/ads": `<title>Ads</title>${REST}<button onclick="document.title = 'added'">Add</button>
    <iframe src="/ad"></iframe><iframe src="/card"></iframe>`,
  "/ad": `<title>Ad</title><button onclick="top.document.title = 'offered'">Offer</button>`,
  "/card": `<title>Card</title><button onclick="top.document.title = 'paid'">Pay</button>`,
  "/orders": `<title>Orders</title><ul id="rows"></ul><button>Next page</button><script>
    rows.innerHTML = Array.from({ length: 2000 }, (_, i) =>
      '<li>Order ' + i + ' <button onclick="document.title = \\'refunded ' + i + '\\'">Refund ' + i + '</button></li>').join('');
    </script>`,
  // A frame away from the corner, past a margin, a border and padding.
  "/settings": `<title>Settings</title>
    <label>Display name <input></label>
    <iframe title="Support chat" style="display: block; margin: 120px 0 0 40px; border: 7px solid; padding: 11px 5px"
      srcdoc="<button onclick='top.document.title = &quot;sent&quot;'>Send</button>"></iframe>`,
  // A list in a box of the page, which takes more as it comes to its end, and a page that never moves.
  "/feed": `<title>Feed</title><style>body { margin: 0; overflow: hidden }</style>
    <div id="feed" aria-label="Feed" role="region" style="height: 400px; overflow-y: auto"></div>
    <div style="height: 3000px"></div><script>
    const more = () => { for (let i = 0; i < 20; i++) {
      const row = document.createElement('p'); row.textContent = 'Row ' + feed.children.length; feed.append(row); } };
    more();
    let left = 1;
    feed.addEventListener('scroll', () => {
      if (left > 0 && feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 1) { left--; setTimeout(more, 500); } });
    </script>`,
  // Editors in frames, of the same site and of another, which take the focus as they are clicked.
  "/mail": `<title>Mail</title><iframe id="same" src="/editor"></iframe>
    <iframe id="other" src="http://other.localhost:9/editor"></iframe>`,
  "/editor": `<title>Editor</title><div role="textbox" aria-label="Message" contenteditable style="height: 80px"></div>`,
  // A board that follows the mouse itself, as drag libraries do, and one told by the keys held.
  "/board": `<title>Board</title><style>body { margin: 0 } div { height: 100px; width: 200px; border: 0 }</style>
    <div id="card">Card</div><div>Doing</div><div id="done">Done</div><script>
    let steps = 0, held = false;
    card.addEventListener('mousedown', () => { held = true; });
    addEventListener('mousemove', () => { if (held) steps++; });
    addEventListener('mouseup', (event) => {
      if (held) document.title = (steps > 5 ? 'moved to ' : 'jumped to ') + event.target.textContent; held = false; });
    addEventListener('click', (event) => {
      if (event.ctrlKey && event.shiftKey) document.title = 'chosen ' + event.target.textContent; });
    </script>`,
  // A button whose file input is in no document, as an uploader's is.
  "/attach": `<title>Attach</title><button onclick="
      const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
      input.onchange = () => { document.title = [...input.files].map((file) => file.name).join(', '); };
      input.click();">Attach files</button>`,
  // What a wait must not take for shown: text kept hidden, and text only a frame shows.
  "/loads": `<title>Loads</title><p id="spinner">Loading</p><p style="display: none">Failed</p>
    <iframe srcdoc="<p>Your receipt</p>"></iframe>
    <button onclick="setTimeout(() => spinner.remove(), 300)">Go</button>`,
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

/** Answers as a server that takes a moment does; a page that left meanwhile hears nothing. */
const answerLate = async (route: Route) => {
  await Effect.runPromise(Effect.sleep("300 millis"));
  await route.fulfill({ body: "Bread" }).catch(() => undefined);
};

/**
 * A server on this machine for the same pages, which answers `/accepted` after a while and ends
 * the answer's body a while later: what the test answers through Playwright comes whole.
 */
const answersInParts = Effect.gen(function* () {
  yield* HttpServer.serveEffect(
    Effect.gen(function* () {
      const { url } = yield* HttpServerRequest.HttpServerRequest;
      // Until the browser that asked is closed.
      if (url === "/never") return yield* Effect.interruptible(Effect.never);
      if (url !== "/accepted") return HttpServerResponse.html(PAGES[url] ?? "");
      yield* Effect.sleep("700 millis");
      return HttpServerResponse.stream(
        Stream.concat(
          Stream.succeed(new TextEncoder().encode("Accepted")),
          Stream.fromEffectDrain(Effect.sleep("300 millis")),
        ),
      );
    }),
  );
  const { address } = yield* HttpServer.HttpServer;
  if (!NetAddress.isInetAddress(address)) return yield* Effect.die("The site listens on TCP");
  return `http://127.0.0.1:${address.port}`;
});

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
      if (path === "/slow") return answerLate(route);
      if (path === "/never") return;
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
      fileRequests: true,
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
    "acts by the refs of a page, and refuses them once the tab went to another",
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
    "says what an action changed once the page is done with it, to each reader since they read it",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/saves` }, {});
        // A page they have not read comes whole.
        const first = yield* driver.readChanges("ana");
        assert.isUndefined(first.change);
        const add = refOf(first.tree ?? "", "Add");
        yield* driver.act({ action: "click", locator: add });
        const added = yield* driver.readChanges("ana");
        assert.strictEqual(added.change?.kind, "changed");
        assert.match(added.change?.lines ?? "", /^\+ .*listitem \[ref=\S+\]: Bread$/m);
        assert.isUndefined(added.waiting);
        assert.notMatch(added.change?.lines ?? "", /^[+~-] .*Tea/m);
        assert.include((yield* driver.readChanges("rui")).tree ?? "", "Bread");

        const idle = refOf(first.tree ?? "", "Idle");
        yield* driver.act({ action: "click", locator: idle });
        yield* driver.readChanges("ana");
        yield* driver.act({ action: "click", locator: idle });
        assert.strictEqual((yield* driver.readChanges("ana")).change?.kind, "none");

        // A server slower than the wait is told apart from a step that did nothing.
        yield* driver.act({ action: "click", locator: refOf(first.tree ?? "", "Pay") });
        const paying = yield* driver.readChanges("ana");
        assert.strictEqual(paying.change?.kind, "focus");
        assert.isTrue(paying.waiting);

        // A new address of the same document is the same page: its refs go on, and so does the reader.
        yield* driver.act({ action: "click", locator: refOf(first.tree ?? "", "Rename") });
        const renamed = yield* driver.readChanges("ana");
        assert.strictEqual(renamed.url, `${SITE}/saves/new`);
        assert.isDefined(renamed.change);
        yield* driver.act({ action: "click", locator: add });

        yield* driver.navigate({ kind: "url", url: `${SITE}/form` }, {});
        assert.include((yield* driver.readChanges("ana")).tree ?? "", '"Send"');
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "says a request is still open until a reading told of it, once, past a dialog, a timer and the navigation that opened it",
    () =>
      Effect.gen(function* () {
        // Before the browser, so it closes after it, with no request still open.
        const site = yield* answersInParts;
        const driver = yield* driven;
        const click = (name: string) => driver.act({ action: "click", locator: `text="${name}"` });
        yield* driver.navigate({ kind: "url", url: `${SITE}/saves` }, {});
        yield* driver.readChanges("ana");
        yield* click("Pay and tell");
        assert.strictEqual((yield* driver.readChanges("ana")).dialog?.message, "Sending");
        yield* driver.answerDialog(true);
        assert.isTrue((yield* driver.readChanges("ana")).waiting);
        // Told once: a later step that starts nothing is not said to wait for it.
        yield* click("Idle");
        assert.isUndefined((yield* driver.readChanges("ana")).waiting);
        yield* click("Pay once");
        const later = yield* driver.readChanges("ana");
        assert.strictEqual(later.change?.kind, "focus");
        assert.isTrue(later.waiting);

        yield* driver.navigate({ kind: "url", url: `${SITE}/chat` }, {});
        yield* driver.snapshot({ includeImage: false, reader: "ana" });
        yield* click("Idle");
        assert.isTrue((yield* driver.readChanges("ana")).waiting);
        yield* click("Idle");
        assert.isUndefined((yield* driver.readChanges("ana")).waiting);

        // The next request began before the body of the one it follows had ended.
        yield* driver.navigate({ kind: "url", url: `${site}/pays` }, {});
        yield* driver.readChanges("ana");
        yield* click("Pay");
        assert.isTrue((yield* driver.readChanges("ana")).waiting);
      }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
    60_000,
  );

  it.live(
    "answers with a dialog that opens while the page is read, and soon on a page with a frame that never loads",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate(
          { kind: "url", url: `${SITE}/embeds` },
          { readiness: "domContentLoaded" },
        );
        // Its frame holds each reading for a second or more, so a dialog opens in the middle of one.
        yield* driver.readChanges("ana");
        yield* driver.act({ action: "click", locator: "text=Idle" });
        const began = yield* Clock.currentTimeMillis;
        assert.strictEqual((yield* driver.readChanges("ana")).change?.kind, "focus");
        assert.isBelow((yield* Clock.currentTimeMillis) - began, 7_000);
        // A reading that ends late saw the page early: what came meanwhile is looked for again.
        yield* driver.act({ action: "click", locator: "text=Close" });
        assert.include((yield* driver.readChanges("ana")).change?.lines ?? "", "closed");

        const warnSoon = driver.evaluate({
          expression: "void setTimeout(() => alert('Late'), 500)",
          awaitPromise: false,
        });
        yield* warnSoon;
        assert.strictEqual((yield* driver.readChanges("ana")).dialog?.message, "Late");
        yield* driver.answerDialog(true);
        yield* warnSoon;
        const refused = yield* Effect.flip(driver.snapshot({ includeImage: false }));
        assert.strictEqual(refused.reason, "refused");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "gives the page to a reader whose first reading was refused or found nothing",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/saves` }, {});
        const part = { includeImage: false, reader: "ana" };
        const refused = yield* Effect.flip(driver.snapshot({ ...part, within: "j3-gone-e1" }));
        assert.strictEqual(refused.reason, "stale-ref");
        assert.strictEqual((yield* driver.snapshot({ ...part, find: "invoice" })).found, 0);
        yield* driver.act({ action: "click", locator: "text=Idle" });
        assert.include((yield* driver.readChanges("ana")).tree ?? "", "What a page says besides.");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "reads a page that never goes quiet all the same, a moment after the action",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/polls` }, {});
        const { tree } = yield* driver.snapshot({ includeImage: false, reader: "ana" });
        yield* driver.act({ action: "click", locator: refOf(tree, "Press") });
        const began = yield* Clock.currentTimeMillis;
        const { change } = yield* driver.readChanges("ana");
        assert.include(change?.lines ?? "", "pressed");
        assert.isBelow((yield* Clock.currentTimeMillis) - began, 5_000);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "keeps the refs of a page and its other frames when one frame goes on, and ends only that one's",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        // From its second document on, Playwright writes the refs of the page as it does a frame's.
        yield* driver.navigate({ kind: "url", url: `${SITE}/other` }, {});
        yield* driver.navigate({ kind: "url", url: `${SITE}/ads` }, {});
        const { tree = "" } = yield* driver.readChanges("ana");
        const ad = driver.page.frames().find((frame) => frame.url().endsWith("/ad"));
        const click = (name: string) =>
          driver.act({ action: "click", locator: refOf(tree, name) }).pipe(
            Effect.andThen(driver.state),
            Effect.map(({ title }) => title),
          );
        // A new address of the same document is no other one.
        yield* Effect.promise(async () => ad?.evaluate("location.hash = 'more'"));
        assert.strictEqual(yield* click("Offer"), "offered");

        yield* Effect.promise(async () => ad?.goto(`${SITE}/ad?next`));
        assert.strictEqual(reason(yield* Effect.flip(click("Offer"))), "stale-ref");
        assert.strictEqual(yield* click("Add"), "added");
        const { change } = yield* driver.readChanges("ana");
        assert.match(change?.lines ?? "", /^\+ .*button "Offer"/m);
        assert.notMatch(change?.lines ?? "", /^[-+] .*"(?:Add|Pay)"/m);
        // Its number is taken by the new one now.
        assert.strictEqual(reason(yield* Effect.flip(click("Offer"))), "stale-ref");
        assert.strictEqual(yield* click("Pay"), "paid");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "finds and reads on to what is past an answer's end, with refs that act, and never a hidden value",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/orders` }, {});
        const whole = yield* driver.snapshot({ includeImage: false });
        assert.isTrue(whole.truncated);
        assert.notInclude(whole.tree, "Refund 1500");
        assert.include(whole.tree, "Next page");
        const { tree, found } = yield* driver.snapshot({
          includeImage: false,
          find: "refund 1500",
        });
        assert.strictEqual(found, 1);
        yield* driver.act({ action: "click", locator: refOf(tree, "Refund 1500") });
        assert.strictEqual((yield* driver.state).title, "refunded 1500");

        const [, from = ""] = /… \d+ more(?: lines)? from (\S+)/.exec(whole.tree) ?? [];
        const next = yield* driver.snapshot({ includeImage: false, from });
        const [, first = ""] = /"Refund (\d+)"/.exec(next.tree) ?? [];
        assert.include(whole.tree, `"Refund ${Number(first) - 1}"`);
        const alone = yield* driver.snapshot({
          includeImage: false,
          within: refOf(tree, "Refund 1500"),
        });
        assert.strictEqual(alone.tree.split("\n").length, 1);

        yield* driver.navigate({ kind: "url", url: `${SITE}/secret` }, {});
        const secret = yield* driver.snapshot({ includeImage: false, find: "hunter-two-secret" });
        assert.strictEqual(secret.found, 0);
        assert.notInclude(secret.tree, "hunter");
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

  it.live(
    "scrolls the list under the point, and says when it is at its end for now, whatever the locked page behind it has left",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/feed` }, {});
        const list = 'role=region[name="Feed"]';
        const scroll = (deltaY: number) => driver.act({ action: "scroll", locator: list, deltaY });
        assert.deepStrictEqual((yield* scroll(100)).scrolled, { moved: true, end: false });
        assert.deepStrictEqual((yield* scroll(5_000)).scrolled, { moved: true, end: true });
        yield* driver.waitFor({ text: "Row 39", timeoutMs: 5_000 });
        assert.deepStrictEqual((yield* scroll(5_000)).scrolled, { moved: true, end: true });
        assert.deepStrictEqual((yield* scroll(5_000)).scrolled, { moved: false, end: true });
        const over = yield* driver.act({ action: "scroll", x: 100, y: 100, deltaY: -5_000 });
        assert.deepStrictEqual(over.scrolled, { moved: true, end: true });
        // The list is at its start: with the page free to move, the wheel goes on to it.
        yield* driver.evaluate({
          expression: "document.body.style.overflow = 'auto'; scrollTo(0, 100)",
          awaitPromise: false,
        });
        const beyond = yield* driver.act({ action: "scroll", x: 100, y: 100, deltaY: -40 });
        assert.deepStrictEqual(beyond.scrolled, { moved: true, end: false, outer: true });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "types into the editor that has the focus in a frame, of the same site or of another",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/mail` }, {});
        const read = yield* driver.snapshot({ includeImage: false });
        const [same, other] = [...read.tree.matchAll(/"Message".*? \[ref=(\S+?)\]/g)];
        for (const [site, ref] of [
          ["same", same?.[1]],
          ["other", other?.[1]],
        ] as const) {
          yield* driver.act({ action: "click", locator: `aria-ref=${ref}` });
          yield* driver.act({ action: "type", text: `Hello ${site}` });
          yield* driver.act({ action: "type", text: `Bye ${site}`, clear: true });
        }
        yield* driver.waitFor({ text: "Bye same", timeoutMs: 5_000 });
        yield* driver.waitFor({ text: "Bye other", timeoutMs: 5_000 });
        yield* driver.waitFor({ text: "Hello", gone: true, timeoutMs: 5_000 });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "drags between points in steps a board can follow, and clicks with keys held",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/board` }, {});
        yield* driver.act({ action: "drag", x: 50, y: 50, toX: 50, toY: 250 });
        assert.strictEqual(
          (yield* driver.snapshot({ includeImage: false })).title,
          "moved to Done",
        );
        yield* driver.act({
          action: "click",
          locator: "#card",
          modifiers: ["Control", "Shift"],
        });
        assert.strictEqual((yield* driver.snapshot({ includeImage: false })).title, "chosen Card");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "gives a page's request for files a bot's, until another action turns it down",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/attach` }, {});
        const attach = "role=button";
        yield* driver.act({ action: "click", locator: attach });
        assert.strictEqual((yield* driver.readChanges("ana")).filesAsked, "several");
        const { filename } = import.meta;
        yield* driver.act({ action: "upload", paths: [filename] });
        const after = yield* driver.snapshot({ includeImage: false });
        assert.strictEqual(after.title, "DriverPage.test.ts");
        assert.isUndefined(after.filesAsked);

        yield* driver.act({ action: "click", locator: attach });
        assert.strictEqual((yield* driver.readChanges("ana")).filesAsked, "several");
        yield* driver.act({ action: "hover", locator: attach });
        assert.strictEqual(
          reason(yield* Effect.flip(driver.act({ action: "upload", paths: [filename] }))),
          "invalid-target",
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "waits for what the page shows, in its frames too, and for what it no longer shows",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        yield* driver.navigate({ kind: "url", url: `${SITE}/loads` }, {});
        yield* driver.waitFor({ text: "Your receipt", timeoutMs: 5_000 });
        const waits = (condition: Parameters<DriverPage["waitFor"]>[0]) =>
          Effect.map(Effect.flip(driver.waitFor({ ...condition, timeoutMs: 300 })), reason);
        assert.strictEqual(yield* waits({ text: "Failed" }), "timeout");
        assert.strictEqual(yield* waits({ locator: "text=Failed" }), "timeout");
        assert.strictEqual(yield* waits({ text: "Loading", gone: true }), "timeout");

        const { tree } = yield* driver.snapshot({ includeImage: false });
        const locator = `aria-ref=${/\[ref=(\S+?)\]: Loading/.exec(tree)?.[1] ?? "none"}`;
        yield* driver.act({ action: "click", locator: refOf(tree, "Go") });
        yield* driver.waitFor({ locator, text: "Loading", gone: true, timeoutMs: 5_000 });
        // Its ref names nothing any more, which is what was waited for.
        yield* driver.waitFor({ locator, gone: true, timeoutMs: 300 });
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
