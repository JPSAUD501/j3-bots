// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import {
  type BrowserHostError,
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
import { chromium } from "playwright-core";
import type { OwnViewport } from "./emulation.ts";
import { MASKED_VALUE } from "./redact.ts";
import { makeDriverPage, type PointerDrawing, type PointerReporter } from "./DriverPage.ts";
import { SNAPSHOT_FIXTURES } from "./snapshotFixtures.ts";

/** A Chromium to drive; CI and the checks set it, and without one these tests are skipped. */
const executablePath = process.env["J3_TEST_CHROMIUM"];

const SITE = "http://site.test";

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
  "/dialog": `<title>Dialog</title><button onclick="document.title = String(confirm('Leave?'))">Leave</button>`,
  ...SNAPSHOT_FIXTURES,
};

/** A driver over a fresh page of a Chromium launched for the test, at Playwright's own size. */
const drivenAt = (viewport?: OwnViewport) =>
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
    const page = yield* Effect.promise(() => browser.newPage());
    yield* Effect.promise(() =>
      page.route(`${SITE}/**`, async (route) => {
        const path = new URL(route.request().url()).pathname;
        const body = PAGES[path];
        if (path === "/refused") return route.abort("connectionrefused");
        return body === undefined
          ? route.fulfill({ status: 404, body: "" })
          : route.fulfill({ contentType: "text/html", body });
      }),
    );
    const cdp = yield* Effect.promise(() => page.context().newCDPSession(page));
    return yield* makeDriverPage({
      tab: BrowserTabRef.make("tab-1"),
      page,
      cdp,
      ...(viewport === undefined ? {} : { viewport }),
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

/**
 * The browser's refs of what a bot can act on in a tree as Playwright writes
 * it: every element with a role of its own, and a container that is named,
 * shows a pointer cursor or has the focus.
 */
const targetsOf = (tree: string) =>
  Array.from(
    tree.matchAll(/^ *- '?(\S+)( ")?.*?\[ref=((?:f\d+)?e\d+)\](.*)$/gm),
    ([line = "", role, named, ref = "", after = ""]) =>
      role !== "generic" ||
      named !== undefined ||
      /\[(?:cursor=pointer|active)\]/.test(line + after)
        ? [ref]
        : [],
  ).flat();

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
        const { tree } = yield* driver.snapshot({ includeImage: false });
        const centre = (name: string) => {
          const box = new RegExp(`"${name}".*\\[box=(\\d+),(\\d+),(\\d+),(\\d+)\\]`).exec(tree);
          const [x, y, width, height] = (box ?? []).slice(1).map(Number);
          if (x === undefined || y === undefined || width === undefined || height === undefined)
            throw new Error(`No box for ${name} in:\n${tree}`);
          return [x + width / 2, y + height / 2] as const;
        };
        assert.isTrue(yield* driver.probe(...centre("Name")));
        assert.isFalse(yield* driver.probe(...centre("Send")));
        const waited = yield* Effect.flip(driver.waitFor({ text: "never shown", timeoutMs: 300 }));
        assert.strictEqual(waited.reason, "timeout");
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
    "keeps every element a bot can act on in its tree, by the refs it acts with",
    () =>
      Effect.gen(function* () {
        const driver = yield* driven;
        for (const path of Object.keys(SNAPSHOT_FIXTURES)) {
          yield* driver.navigate({ kind: "url", url: `${SITE}${path}` }, {});
          const full = yield* Effect.promise(() =>
            driver.page.ariaSnapshot({ mode: "ai", boxes: true }),
          );
          const { tree } = yield* driver.snapshot({ includeImage: false });
          const shown = new Set(
            Array.from(tree.matchAll(/\[ref=j3-[a-z\d]+-[a-z\d]+-(\S+?)\]/g), (ref) => ref[1]),
          );
          const actionable = targetsOf(full);
          assert.isAbove(actionable.length, 10, path);
          for (const ref of actionable)
            assert.isTrue(shown.has(ref), `${path} lost ${ref}:\n${tree}`);
        }
        // The refs it shows act, in the page and in a frame of it.
        yield* driver.navigate({ kind: "url", url: `${SITE}/settings` }, {});
        const settings = (yield* driver.snapshot({ includeImage: false })).tree;
        yield* driver.act({
          action: "type",
          locator: refOf(settings, "Display name"),
          text: "Ada",
        });
        yield* driver.act({ action: "type", locator: refOf(settings, "Message"), text: "Hello" });
        assert.deepStrictEqual(
          yield* driver.evaluate({
            expression:
              "[document.querySelector('#f0').value, document.querySelector('iframe').contentDocument.querySelector('input').value]",
            awaitPromise: false,
          }),
          { value: ["Ada", "Hello"] },
        );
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
});
