// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LinkHost } from "@j3-bots/browser";
import {
  BROWSER_LINK_PROTOCOL_VERSION,
  type BrowserCookie,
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
  partsOf,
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
// connection is another link of the same browser. The server's events start
// with the sites the link shares as it subscribes, so no change after them
// is lost to it.

/** The extension's first words on a connection. */
export type ExtensionHello = Extract<ExtensionMessage, { readonly _tag: "hello" }>;

/** How long the extension has to answer a call. */
const ANSWER_WITHIN = Duration.seconds(30);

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

/** A call the app made and the extension has yet to answer. */
interface Pending<A> {
  readonly succeed: (value: A) => void;
  readonly fail: (error: BrowserHostError) => void;
}

/** The answer to a read: the cookies, and the sites the extension read them under. */
interface ReadAnswer {
  readonly cookies: ReadonlyArray<BrowserCookie>;
  readonly scope: BrowserLinkScope;
}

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
  const reads = new Map<number, Pending<ReadAnswer>>();
  /** The parts of each read the extension sent so far. */
  const readParts = new Map<number, Array<BrowserCookie>>();
  const writes = new Map<number, Pending<void>>();
  /** How to fail each call not answered yet, by its number. */
  const failures = new Map<number, (error: BrowserHostError) => void>();

  /** Makes call `call` with `message`, and waits for its answer, which `answers` hears of. */
  const call = <A>(
    answers: Map<number, Pending<A>>,
    message: (call: number) => AppMessage,
  ): Effect.Effect<A, BrowserHostError> =>
    Effect.callback<A, BrowserHostError>((resume) => {
      if (!open) return resume(Effect.fail(closedError()));
      const id = calls++;
      const done = () => {
        answers.delete(id);
        failures.delete(id);
        readParts.delete(id);
      };
      const fail = (error: BrowserHostError) => {
        done();
        resume(Effect.fail(error));
      };
      failures.set(id, fail);
      answers.set(id, {
        succeed: (value) => {
          done();
          resume(Effect.succeed(value));
        },
        fail,
      });
      connection.post(message(id));
      return Effect.sync(done);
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
      case "cookies": {
        const read = reads.get(message.call);
        if (read === undefined) return;
        const parts = [...(readParts.get(message.call) ?? []), ...message.cookies];
        if (!message.last) return void readParts.set(message.call, parts);
        return read.succeed({ cookies: parts, scope: message.scope });
      }
      case "written":
        return writes.get(message.call)?.succeed(undefined);
      case "failed":
        return failures.get(message.call)?.(
          new BrowserHostError({ reason: "refused", detail: "The browser failed the call." }),
        );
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
      case "unheard":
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
      for (const fail of failures.values()) fail(closedError());
    },
    host: (device) => ({
      hello: Effect.sync(() => ({
        protocol: BROWSER_LINK_PROTOCOL_VERSION,
        device,
        cookieStore: hello.cookieStore,
        browserRun: hello.browserRun,
      })),
      // The sites shared as the server subscribes, then every event from then on.
      events: Stream.unwrap(
        Effect.map(PubSub.subscribe(events), (subscription) =>
          Stream.concat(
            Stream.succeed<BrowserLinkEvent>({ type: "scope.changed", scope }),
            Stream.fromSubscription(subscription),
          ),
        ),
      ),
      readCookies: call(reads, (id) => ({ _tag: "readCookies", call: id })),
      writeCookies: (changes) =>
        Effect.forEach(
          partsOf(changes),
          (part) => call(writes, (id) => ({ _tag: "writeCookies", call: id, changes: part })),
          { discard: true },
        ),
    }),
  };
  return link;
});
