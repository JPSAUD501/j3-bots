// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BROWSER_DOWNLOAD_CHUNK_BYTES,
  type BrowserActOutcome,
  type BrowserCardConfirmResult,
  type BrowserCookie,
  type BrowserCookieChanges,
  type BrowserDialogOutcome,
  type BrowserEvaluation,
  type BrowserExtensionCard,
  type BrowserExtensionChanges,
  type BrowserFillResult,
  type BrowserFormFillResult,
  type BrowserFormTaken,
  BrowserHostError,
  type BrowserLoginFillResult,
  type BrowserLoginTaken,
  type BrowserSignInAsked,
  type BrowserHostEvent,
  type BrowserHostExtension,
  type BrowserHostHello,
  BrowserHostRpcs,
  type BrowserImage,
  type BrowserOriginStorage,
  type BrowserStorageWritten,
  type BrowserPageChanges,
  type BrowserPageSnapshot,
  type BrowserPageState,
  type BrowserScreencastFrame,
  type BrowserHeldExtension,
  type BrowserTabRef,
  type BrowserExtensionId,
  MAX_ATTACHMENT_SIZE,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";
import type { DriverPage, PointerDrawing } from "./driver/DriverPage.ts";
import { type SwitchableSite, switchableSite } from "./extensions/sites.ts";

/** The page host protocol's calls, as one union. */
export type BrowserHostRpc = RpcGroup.Rpcs<typeof BrowserHostRpcs>;

/** What every host can do because this package's driver does it, whatever the host itself says. */
export const DRIVER_CAPABILITIES = {
  fullActions: true,
} as const satisfies BrowserHostHello["capabilities"];

/** What a page host call takes, by its name in the protocol. */
export type PageHostPayload<Tag extends BrowserHostRpc["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<BrowserHostRpc, Tag>
>;

/**
 * A browser that runs tabs for the J3 Bots server (decision 0110): the
 * desktop app's own browser or the server's. One method per call of
 * `BrowserHostRpcs`, so the server drives a host in its own process and one
 * across a connection alike.
 */
export interface PageHost {
  readonly hello: Effect.Effect<BrowserHostHello, BrowserHostError>;
  readonly events: Stream.Stream<BrowserHostEvent, BrowserHostError>;
  readonly open: (
    input: PageHostPayload<"tab.open">,
  ) => Effect.Effect<BrowserPageState, BrowserHostError>;
  readonly close: (tab: BrowserTabRef) => Effect.Effect<void, BrowserHostError>;
  readonly navigate: (
    input: PageHostPayload<"tab.navigate">,
  ) => Effect.Effect<BrowserPageState, BrowserHostError>;
  readonly snapshot: (
    input: PageHostPayload<"tab.snapshot">,
  ) => Effect.Effect<BrowserPageSnapshot, BrowserHostError>;
  readonly changes: (
    input: PageHostPayload<"tab.changes">,
  ) => Effect.Effect<BrowserPageChanges, BrowserHostError>;
  readonly act: (
    input: PageHostPayload<"tab.act">,
  ) => Effect.Effect<BrowserActOutcome, BrowserHostError>;
  readonly evaluate: (
    input: PageHostPayload<"tab.evaluate">,
  ) => Effect.Effect<BrowserEvaluation, BrowserHostError>;
  readonly waitFor: (
    input: PageHostPayload<"tab.waitFor">,
  ) => Effect.Effect<void, BrowserHostError>;
  /** Answers the dialog the page waits on, and says whether the page then opened a window. */
  readonly dialog: (
    input: Omit<PageHostPayload<"tab.dialog">, "tellOpened">,
  ) => Effect.Effect<BrowserDialogOutcome, BrowserHostError>;
  readonly screenshot: (
    input: PageHostPayload<"tab.screenshot">,
  ) => Effect.Effect<BrowserImage, BrowserHostError>;
  readonly screencast: (
    input: PageHostPayload<"tab.screencast">,
  ) => Stream.Stream<BrowserScreencastFrame, BrowserHostError>;
  readonly screencastAck: (
    input: PageHostPayload<"tab.screencastAck">,
  ) => Effect.Effect<void, BrowserHostError>;
  readonly input: (input: PageHostPayload<"tab.input">) => Effect.Effect<void, BrowserHostError>;
  readonly automation: (
    input: PageHostPayload<"tab.automation">,
  ) => Effect.Effect<void, BrowserHostError>;
  readonly emulate: (
    input: PageHostPayload<"tab.emulate">,
  ) => Effect.Effect<void, BrowserHostError>;
  readonly probe: (
    input: PageHostPayload<"tab.probe">,
  ) => Effect.Effect<{ readonly editable: boolean }, BrowserHostError>;
  readonly putFile: (
    input: PageHostPayload<"files.put">,
  ) => Effect.Effect<{ readonly path: string }, BrowserHostError>;
  readonly takeDownload: (
    input: PageHostPayload<"download.take">,
  ) => Effect.Effect<{ readonly bytes: Uint8Array }, BrowserHostError>;
  readonly fill: (
    input: PageHostPayload<"tab.fill">,
  ) => Effect.Effect<BrowserFillResult, BrowserHostError>;
  /** For a host with `logins`: a login the person picked, put into the page's sign-in fields. */
  readonly fillLogin: (
    input: PageHostPayload<"tab.fillLogin">,
  ) => Effect.Effect<BrowserLoginFillResult, BrowserHostError>;
  /** For a host with `logins`: the login the person chose to save from an offer. */
  readonly takeLogin: (
    input: PageHostPayload<"logins.take">,
  ) => Effect.Effect<BrowserLoginTaken, BrowserHostError>;
  /** For a host with `logins`: an offer's login, to compare with the saved ones; the offer stays. */
  readonly readLogin: (
    input: PageHostPayload<"logins.read">,
  ) => Effect.Effect<BrowserLoginTaken, BrowserHostError>;
  /** For a host with `siteSignIns`: the site whose sign-in over HTTP the tab asks the person for. */
  readonly signInAsked: (
    input: PageHostPayload<"tab.signInAsked">,
  ) => Effect.Effect<BrowserSignInAsked | null, BrowserHostError>;
  /** For a host with `siteSignIns`: answers it with a login the person picked; whether it still asked. */
  readonly answerSignIn: (
    input: PageHostPayload<"tab.answerSignIn">,
  ) => Effect.Effect<boolean, BrowserHostError>;
  /** For a host with `forms`: a bot's fill of the focused field's form with a saved address. */
  readonly fillForm: (
    input: PageHostPayload<"tab.fillForm">,
  ) => Effect.Effect<BrowserFormFillResult, BrowserHostError>;
  /** For a host with `forms` and a person: the person's fill of the form they asked from. */
  readonly autofill: (
    input: PageHostPayload<"tab.autofill">,
  ) => Effect.Effect<BrowserFormFillResult, BrowserHostError>;
  /** For a host with `cards` and a person: the person's yes to a card for the field they asked from. */
  readonly confirmCard: (
    input: PageHostPayload<"tab.confirmCard">,
  ) => Effect.Effect<BrowserCardConfirmResult, BrowserHostError>;
  /** For a host with `forms` and a person: the address the person chose to save from an offer. */
  readonly takeForm: (
    input: PageHostPayload<"forms.take">,
  ) => Effect.Effect<BrowserFormTaken, BrowserHostError>;
  /** For a host with `forms` and a person: an offer's address, to compare with the saved ones; the offer stays. */
  readonly readForm: (
    input: PageHostPayload<"forms.read">,
  ) => Effect.Effect<BrowserFormTaken, BrowserHostError>;
  readonly readCookies: Effect.Effect<
    { readonly cookies: ReadonlyArray<BrowserCookie> },
    BrowserHostError
  >;
  readonly writeCookies: (changes: BrowserCookieChanges) => Effect.Effect<void, BrowserHostError>;
  readonly readStorage: (
    input: PageHostPayload<"storage.read">,
  ) => Effect.Effect<{ readonly origins: ReadonlyArray<BrowserOriginStorage> }, BrowserHostError>;
  readonly writeStorage: (
    origins: ReadonlyArray<BrowserOriginStorage>,
  ) => Effect.Effect<BrowserStorageWritten, BrowserHostError>;
  readonly clearStorage: (
    clear: PageHostPayload<"storage.clear">["clear"],
  ) => Effect.Effect<void, BrowserHostError>;
  /** For a host with `storeExtensions`: the extensions from the store it has, now and as they change. */
  readonly storeExtensions: Stream.Stream<ReadonlyArray<BrowserHeldExtension>, BrowserHostError>;
  /** For a host with `extensionChanges`: adds and removes what the person said yes to on bots' cards. */
  readonly changeExtensions: (changes: BrowserExtensionChanges) => Effect.Effect<
    {
      readonly retry: ReadonlyArray<BrowserExtensionId>;
      readonly refused: ReadonlyArray<BrowserExtensionId>;
    },
    BrowserHostError
  >;
  /** For a host with `extensionChanges`: the card of an extension from the store it has, for a bot's ask to remove it. */
  readonly extensionCard: (
    id: BrowserExtensionId,
  ) => Effect.Effect<BrowserExtensionCard, BrowserHostError>;
  /** For a host with `extensionSites`: the extensions it runs, and whether each with a switch for a site is on for `site`. */
  readonly readExtensions: (input: {
    readonly site: SwitchableSite | null;
  }) => Effect.Effect<ReadonlyArray<BrowserHostExtension>, BrowserHostError>;
  /** For a host with `extensionSites`: turns an extension's own switch for a site. */
  readonly extensionSite: (input: {
    readonly extension: BrowserExtensionId;
    readonly site: SwitchableSite;
    readonly on: boolean;
  }) => Effect.Effect<void, BrowserHostError>;
}

/** The calls of a page host that are page work on a tab it holds. */
export type PageHostTabCalls = Pick<
  PageHost,
  | "navigate"
  | "snapshot"
  | "changes"
  | "act"
  | "evaluate"
  | "waitFor"
  | "dialog"
  | "screenshot"
  | "screencast"
  | "screencastAck"
  | "input"
  | "emulate"
  | "probe"
  | "fill"
  | "fillForm"
>;

const noTab = Effect.fail(new BrowserHostError({ reason: "no-tab" }));

/**
 * The page work of a host whose tabs are `DriverPage`s, which both hosts'
 * are: each call finds the tab's driver in `tabs` and runs there. A host
 * adds the calls it answers in its own way: hello, events, opening and
 * closing tabs, and sign-ins. `pointer` hears where a bot's action points,
 * and `drawn` says who draws a tab's pointer for someone now, the tab on a
 * screen or watched, if anyone: an action there waits for its pointer to arrive.
 */
export const driverTabCalls = (
  tabs: ReadonlyMap<BrowserTabRef, DriverPage>,
  pointer: (event: Extract<BrowserHostEvent, { readonly type: "pointer" }>) => Effect.Effect<void>,
  drawn: (tab: BrowserTabRef) => Effect.Effect<PointerDrawing | null>,
): PageHostTabCalls => {
  const on = <A>(
    tab: BrowserTabRef,
    run: (driver: DriverPage) => Effect.Effect<A, BrowserHostError>,
  ): Effect.Effect<A, BrowserHostError> =>
    Effect.suspend(() => {
      const driver = tabs.get(tab);
      return driver === undefined ? noTab : run(driver);
    });
  return {
    navigate: ({ tab, to, readiness, timeoutMs }) =>
      on(tab, (driver) => driver.navigate(to, { readiness, timeoutMs })),
    snapshot: ({ tab, ...options }) => on(tab, (driver) => driver.snapshot(options)),
    changes: ({ tab, reader }) => on(tab, (driver) => driver.readChanges(reader)),
    act: ({ tab, action }) =>
      on(tab, (driver) =>
        Effect.flatMap(
          driver.act(action, {
            point: (point, kind, aim) =>
              pointer({
                type: "pointer",
                tab,
                action: kind,
                x: point.x,
                y: point.y,
                ...(aim === undefined ? {} : { aim }),
              }),
            drawn: drawn(tab),
          }),
          (done) => Effect.map(driver.documents, (document) => ({ ...done, document })),
        ),
      ),
    evaluate: ({ tab, expression, awaitPromise, timeoutMs }) =>
      on(tab, (driver) => driver.evaluate({ expression, awaitPromise, timeoutMs })),
    waitFor: ({ tab, condition }) => on(tab, (driver) => driver.waitFor(condition)),
    dialog: ({ tab, accept, promptText }) =>
      on(tab, (driver) => driver.answerDialog(accept, promptText)),
    screenshot: ({ tab, format, quality }) =>
      on(tab, (driver) => driver.screenshot({ format, quality })),
    screencast: ({ tab, maxWidth, maxHeight, quality }) =>
      Stream.unwrap(
        Effect.sync(() => {
          const driver = tabs.get(tab);
          return driver === undefined
            ? Stream.fail(new BrowserHostError({ reason: "no-tab" }))
            : driver.screencast({ maxWidth, maxHeight, quality });
        }),
      ),
    screencastAck: ({ tab, frame }) => on(tab, (driver) => driver.screencastAck(frame)),
    input: ({ tab, input }) => on(tab, (driver) => driver.input(input)),
    emulate: ({ tab, view }) => on(tab, (driver) => driver.emulate(view)),
    probe: ({ tab, x, y }) =>
      on(tab, (driver) => Effect.map(driver.probe(x, y), (editable) => ({ editable }))),
    fill: ({ tab, ...request }) => on(tab, (driver) => driver.fill(request)),
    fillForm: ({ tab, ...request }) => on(tab, (driver) => driver.fillForm(request)),
  };
};

/** The handlers that answer `BrowserHostRpcs` with `host`, for the side that runs the browser. */
export const pageHostHandlers = (host: PageHost) =>
  BrowserHostRpcs.toLayer({
    "host.hello": () =>
      Effect.map(host.hello, (hello) => ({
        ...hello,
        capabilities: { ...hello.capabilities, ...DRIVER_CAPABILITIES },
      })),
    "host.events": () => host.events,
    "tab.open": (input) => host.open(input),
    "tab.close": ({ tab }) => host.close(tab),
    "tab.navigate": (input) => host.navigate(input),
    "tab.snapshot": (input) => host.snapshot(input),
    "tab.changes": (input) => host.changes(input),
    "tab.act": (input) => host.act(input),
    "tab.evaluate": (input) => host.evaluate(input),
    "tab.waitFor": (input) => host.waitFor(input),
    "tab.dialog": ({ tellOpened, ...input }) =>
      Effect.map(host.dialog(input), (done) => (tellOpened === true ? done : undefined)),
    "tab.screenshot": (input) => host.screenshot(input),
    "tab.screencast": (input) => host.screencast(input),
    "tab.screencastAck": (input) => host.screencastAck(input),
    "tab.input": (input) => host.input(input),
    "tab.automation": (input) => host.automation(input),
    "tab.emulate": (input) => host.emulate(input),
    "tab.probe": (input) => host.probe(input),
    "files.put": (input) => host.putFile(input),
    "download.take": (input) =>
      Stream.unwrap(Effect.map(host.takeDownload(input), ({ bytes }) => chunksOf(bytes))),
    "tab.fill": (input) => host.fill(input),
    "tab.fillLogin": (input) => host.fillLogin(input),
    "logins.take": (input) => host.takeLogin(input),
    "logins.read": (input) => host.readLogin(input),
    "tab.signInAsked": (input) => host.signInAsked(input),
    "tab.answerSignIn": (input) => host.answerSignIn(input),
    "tab.fillForm": (input) => host.fillForm(input),
    "tab.autofill": (input) => host.autofill(input),
    "tab.confirmCard": (input) => host.confirmCard(input),
    "forms.take": (input) => host.takeForm(input),
    "forms.read": (input) => host.readForm(input),
    "cookies.read": () => host.readCookies,
    "cookies.write": ({ changes }) => host.writeCookies(changes),
    "storage.read": (input) => host.readStorage(input),
    "storage.write": ({ origins }) => host.writeStorage(origins),
    "storage.clear": ({ clear }) => host.clearStorage(clear),
    "extensions.store": () => host.storeExtensions,
    "extensions.change": (changes) => host.changeExtensions(changes),
    "extensions.card": ({ id }) => host.extensionCard(id),
    // A switch is turned, or read, only for a site of its own: `all-urls` is every site's.
    "extensions.read": ({ site }) =>
      site === null
        ? host.readExtensions({ site: null })
        : Effect.flatMap(siteOf(site), (switchable) => host.readExtensions({ site: switchable })),
    "extensions.site": ({ site, ...input }) =>
      Effect.flatMap(siteOf(site), (switchable) =>
        host.extensionSite({ ...input, site: switchable }),
      ),
  });

/** `host` as a site an extension's switch is turned for, or a refusal. */
const siteOf = (host: string) => {
  const site = switchableSite(host);
  return site === null
    ? Effect.fail(
        new BrowserHostError({
          reason: "unsupported",
          detail: "An extension's switch is turned only for a site of its own.",
        }),
      )
    : Effect.succeed(site);
};

/** A host's client, as the server holds one: a call the connection loses fails as `closed`. */
export type PageHostClient = RpcClient.RpcClient<BrowserHostRpc, RpcClientError.RpcClientError>;

/** A download's bytes as `download.take` sends them, a chunk to a message. */
const chunksOf = (bytes: Uint8Array) =>
  Stream.fromIterable(
    Array.from({ length: Math.ceil(bytes.length / BROWSER_DOWNLOAD_CHUNK_BYTES) }, (_, index) =>
      bytes.subarray(
        index * BROWSER_DOWNLOAD_CHUNK_BYTES,
        (index + 1) * BROWSER_DOWNLOAD_CHUNK_BYTES,
      ),
    ),
  );

const sizeOf = (chunks: ReadonlyArray<Uint8Array>) =>
  chunks.reduce((total, chunk) => total + chunk.length, 0);

const joined = (chunks: ReadonlyArray<Uint8Array>) => {
  const bytes = new Uint8Array(sizeOf(chunks));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
};

/** A host that sends more of a download than an attachment may hold. */
const tooLarge = Effect.fail(
  new BrowserHostError({
    reason: "too-large",
    detail: "The download is larger than an attachment.",
  }),
);

const lost = (cause: RpcClientError.RpcClientError) =>
  Effect.fail(new BrowserHostError({ reason: "closed", detail: cause.message.slice(0, 500) }));

/** The host at the other end of `client`, for the server. */
export const remotePageHost = (client: PageHostClient): PageHost => ({
  hello: client["host.hello"]().pipe(Effect.catchTag("RpcClientError", lost)),
  events: client["host.events"]().pipe(
    Stream.catchTag("RpcClientError", (cause) => Stream.fromEffect(lost(cause))),
  ),
  open: (input) => client["tab.open"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  close: (tab) => client["tab.close"]({ tab }).pipe(Effect.catchTag("RpcClientError", lost)),
  navigate: (input) => client["tab.navigate"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  snapshot: (input) => client["tab.snapshot"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  changes: (input) => client["tab.changes"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  act: (input) => client["tab.act"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  evaluate: (input) => client["tab.evaluate"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  waitFor: (input) => client["tab.waitFor"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  dialog: (input) =>
    client["tab.dialog"]({ ...input, tellOpened: true }).pipe(
      Effect.map((done) => done ?? {}),
      Effect.catchTag("RpcClientError", lost),
    ),
  screenshot: (input) =>
    client["tab.screenshot"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  screencast: (input) =>
    client["tab.screencast"](input).pipe(
      Stream.catchTag("RpcClientError", (cause) => Stream.fromEffect(lost(cause))),
    ),
  screencastAck: (input) =>
    client["tab.screencastAck"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  input: (input) => client["tab.input"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  automation: (input) =>
    client["tab.automation"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  emulate: (input) => client["tab.emulate"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  probe: (input) => client["tab.probe"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  putFile: (input) => client["files.put"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  takeDownload: (input) =>
    client["download.take"](input).pipe(
      Stream.runFoldEffect(
        (): Array<Uint8Array> => [],
        (chunks, chunk) => {
          chunks.push(chunk);
          return sizeOf(chunks) <= MAX_ATTACHMENT_SIZE ? Effect.succeed(chunks) : tooLarge;
        },
      ),
      Effect.map((chunks) => ({ bytes: joined(chunks) })),
      Effect.catchTag("RpcClientError", lost),
    ),
  fill: (input) => client["tab.fill"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  fillLogin: (input) =>
    client["tab.fillLogin"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  takeLogin: (input) => client["logins.take"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  readLogin: (input) => client["logins.read"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  signInAsked: (input) =>
    client["tab.signInAsked"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  answerSignIn: (input) =>
    client["tab.answerSignIn"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  fillForm: (input) => client["tab.fillForm"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  autofill: (input) => client["tab.autofill"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  confirmCard: (input) =>
    client["tab.confirmCard"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  takeForm: (input) => client["forms.take"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  readForm: (input) => client["forms.read"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  readCookies: client["cookies.read"]().pipe(Effect.catchTag("RpcClientError", lost)),
  writeCookies: (changes) =>
    client["cookies.write"]({ changes }).pipe(Effect.catchTag("RpcClientError", lost)),
  readStorage: (input) =>
    client["storage.read"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  writeStorage: (origins) =>
    client["storage.write"]({ origins }).pipe(Effect.catchTag("RpcClientError", lost)),
  clearStorage: (clear) =>
    client["storage.clear"]({ clear }).pipe(Effect.catchTag("RpcClientError", lost)),
  storeExtensions: client["extensions.store"]().pipe(
    Stream.catchTag("RpcClientError", (cause) => Stream.fromEffect(lost(cause))),
  ),
  changeExtensions: (changes) =>
    client["extensions.change"](changes).pipe(Effect.catchTag("RpcClientError", lost)),
  extensionCard: (id) =>
    client["extensions.card"]({ id }).pipe(Effect.catchTag("RpcClientError", lost)),
  readExtensions: (input) =>
    client["extensions.read"](input).pipe(Effect.catchTag("RpcClientError", lost)),
  extensionSite: (input) =>
    client["extensions.site"](input).pipe(Effect.catchTag("RpcClientError", lost)),
});
