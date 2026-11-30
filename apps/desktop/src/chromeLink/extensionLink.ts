// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LinkHost } from "@j3-bots/browser";
import {
  BROWSER_LINK_PROTOCOL_VERSION,
  type BrowserCookie,
  type BrowserCookieChanges,
  type BrowserCookieKey,
  BrowserHostError,
  type BrowserLinkEvent,
  type BrowserLinkScope,
  type DeviceId,
} from "@j3-bots/contracts";
import {
  type AppMessage,
  decodeExtensionMessage,
  type ExtensionMessage,
  type LinkStatus,
  MAX_MESSAGE_TO_EXTENSION,
} from "@j3-bots/chrome-link/protocol";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

// One connection from J3 Link (decision 0141), once it said hello: the
// browser it runs in, as the server's sign-ins hold a linked browser. The
// app relays the server's calls to the extension, each by a number its
// answer names, and the extension's changes to the server. A connection
// that closes fails the calls it had not answered; the extension's next
// connection is another link of the same browser.

/** The extension's first words on a connection. */
export type ExtensionHello = Extract<ExtensionMessage, { readonly _tag: "hello" }>;

/** How long the extension has to answer a call. */
const ANSWER_WITHIN = Duration.seconds(30);

/**
 * The most bytes of a `writeCookies` the app sends in one message, under
 * what the browser takes (`MAX_MESSAGE_TO_EXTENSION`), with room for the
 * frame's own words.
 */
const WRITE_BUDGET = MAX_MESSAGE_TO_EXTENSION - 16 * 1024;

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * `changes` in parts each under `budget` bytes as JSON, removals first, in
 * their order. One cookie never needs a part to itself: a cookie is a few
 * kilobytes at most, as browsers keep them.
 */
export const partsOf = (
  changes: BrowserCookieChanges,
  budget: number = WRITE_BUDGET,
): ReadonlyArray<BrowserCookieChanges> => {
  interface Part {
    readonly set: Array<BrowserCookie>;
    readonly removed: Array<BrowserCookieKey>;
  }
  const empty = (): Part => ({ set: [], removed: [] });
  const parts: Array<Part> = [];
  let part = empty();
  let size = bytesOf(part);
  const add = (cost: number, put: (into: Part) => void) => {
    if (size + cost > budget && (part.set.length > 0 || part.removed.length > 0)) {
      parts.push(part);
      part = empty();
      size = bytesOf(part);
    }
    put(part);
    size += cost;
  };
  for (const key of changes.removed) add(bytesOf(key) + 1, (into) => into.removed.push(key));
  for (const cookie of changes.set) add(bytesOf(cookie) + 1, (into) => into.set.push(cookie));
  if (part.set.length > 0 || part.removed.length > 0 || parts.length === 0) parts.push(part);
  return parts;
};

/** The extension's end of a connection, as the listener hands it over. */
export interface NativeConnection {
  /** Sends `message` to the extension. */
  readonly post: (message: AppMessage) => void;
  /** Closes the connection; the extension hears it end. */
  readonly close: () => void;
}

export interface ExtensionLink {
  readonly hello: ExtensionHello;
  /** The sites it shares now. */
  readonly scope: () => BrowserLinkScope;
  /** Tells the extension where the link stands. */
  readonly status: (status: LinkStatus) => void;
  /** Tells the extension the app forgot the link, and closes it. */
  readonly unlink: () => void;
  /** Closes the connection; the extension connects again later. */
  readonly close: () => void;
  /** Hands the link a message the extension sent after its hello. */
  readonly received: (raw: unknown) => void;
  /** The connection closed: the calls it had not answered fail. */
  readonly closed: () => void;
  /** The link as the server's sign-ins hold it, relayed by the device `device`. */
  readonly host: (device: DeviceId) => LinkHost;
}

const closedError = () =>
  new BrowserHostError({ reason: "closed", detail: "The browser's link closed." });

/**
 * The link of `connection`, whose extension said `hello`. `scopeChanged`
 * hears each time the person shares a site more or one less, `unlinked`
 * that they pressed Unlink, with the sites the link shared.
 */
export const makeExtensionLink = Effect.fn("ChromeLink.makeExtensionLink")(function* (options: {
  readonly connection: NativeConnection;
  readonly hello: ExtensionHello;
  readonly scopeChanged: (scope: BrowserLinkScope) => void;
  readonly unlinked: (scope: BrowserLinkScope) => void;
}) {
  const { connection, hello } = options;
  const events = yield* PubSub.unbounded<BrowserLinkEvent>();
  let scope = hello.scope;
  let calls = 0;
  let open = true;
  const reads = new Map<number, (cookies: ReadonlyArray<BrowserCookie>) => void>();
  const writes = new Map<number, (done: void) => void>();
  const failures = new Set<() => void>();

  /** Makes call `call` with `message`, and waits for its answer, which `answers` hears of. */
  const call = <A>(
    answers: Map<number, (value: A) => void>,
    message: (call: number) => AppMessage,
  ): Effect.Effect<A, BrowserHostError> =>
    Effect.callback<A, BrowserHostError>((resume) => {
      if (!open) return resume(Effect.fail(closedError()));
      const id = calls++;
      const fail = () => resume(Effect.fail(closedError()));
      failures.add(fail);
      answers.set(id, (value) => {
        answers.delete(id);
        failures.delete(fail);
        resume(Effect.succeed(value));
      });
      connection.post(message(id));
      return Effect.sync(() => {
        answers.delete(id);
        failures.delete(fail);
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: ANSWER_WITHIN,
        orElse: () =>
          Effect.fail(
            new BrowserHostError({ reason: "timeout", detail: "The browser did not answer." }),
          ),
      }),
    );

  const received = (raw: unknown) => {
    const decoded = decodeExtensionMessage(raw);
    if (decoded._tag === "None") return connection.close();
    const message = decoded.value;
    switch (message._tag) {
      case "cookies":
        return reads.get(message.call)?.(message.cookies);
      case "written":
        return writes.get(message.call)?.(undefined);
      case "cookiesChanged":
        PubSub.publishUnsafe(events, { type: "cookies.changed", changes: message.changes });
        return;
      case "scopeChanged":
        scope = message.scope;
        PubSub.publishUnsafe(events, { type: "scope.changed", scope });
        return options.scopeChanged(scope);
      case "unlinked":
        return options.unlinked(message.scope);
      case "hello":
        // Said once, first: another is not the extension this app knows.
        return connection.close();
    }
  };

  const link: ExtensionLink = {
    hello,
    scope: () => scope,
    status: (status) => {
      if (open) connection.post({ _tag: "status", status });
    },
    unlink: () => {
      if (open) connection.post({ _tag: "unlink" });
      connection.close();
    },
    close: () => connection.close(),
    received,
    closed: () => {
      open = false;
      for (const fail of failures) fail();
      failures.clear();
    },
    host: (device) => ({
      hello: Effect.sync(() => ({
        protocol: BROWSER_LINK_PROTOCOL_VERSION,
        device,
        cookieStore: hello.cookieStore,
        browserRun: hello.browserRun,
        scope,
      })),
      events: Stream.fromPubSub(events),
      readCookies: Effect.map(
        call(reads, (id) => ({ _tag: "readCookies", call: id })),
        (cookies) => ({ cookies }),
      ),
      writeCookies: (changes) =>
        Effect.forEach(
          partsOf(changes),
          (part) => call<void>(writes, (id) => ({ _tag: "writeCookies", call: id, changes: part })),
          { discard: true },
        ),
    }),
  };
  return link;
});
