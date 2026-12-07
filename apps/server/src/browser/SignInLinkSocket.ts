// SPDX-License-Identifier: AGPL-3.0-or-later
import { type LinkHost, linkHostOnSocket } from "@j3-bots/browser";
import {
  BROWSER_LINK_PROTOCOL_VERSION,
  BrowserHostError,
  type BrowserLinkEvent,
  type BrowserLinkHello,
  HTTP_PATHS,
  NotAuthenticated,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { LinkedBookmarks } from "../bookmarks/LinkedBookmarks.ts";
import { credentialOf } from "../RpcSocket.ts";
import { SignIns, type SignInsAttachment, type SignInsHost } from "./signins/SignIns.ts";

const refuse = HttpServerResponse.jsonUnsafe(new NotAuthenticated(), { status: 401 });

/** A linked browser keeps no site storage: the sign-ins never ask it for any. */
const noStorage = Effect.fail(new BrowserHostError({ reason: "unsupported" }));

/** `link` as a host of the shared sign-ins: cookies alone, of the sites it covers. */
const signInsHostOf = (link: LinkHost): SignInsHost => ({
  readCookies: link.readCookies,
  writeCookies: link.writeCookies,
  readStorage: () => noStorage,
  writeStorage: () => noStorage,
  clearStorage: () => noStorage,
});

/**
 * Syncs `link`, whose hello was checked, with the shared sign-ins until its
 * events end. Nothing is synced before its first event, the sites it shares
 * as the events start: every change after it reaches the sync, in order,
 * however long the first reconcile takes. The cookies it reports go to the
 * jar, and a new scope is reconciled at once.
 */
const syncLink = Effect.fn("SignInLinkSocket.syncLink")(function* (
  link: LinkHost,
  hello: BrowserLinkHello,
): Effect.fn.Return<void, never, SignIns | Scope.Scope> {
  const signIns = yield* SignIns;
  let attached: SignInsAttachment | undefined;
  yield* link.events.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* (event: BrowserLinkEvent) {
        if (attached !== undefined) {
          return yield* event.type === "cookies.changed"
            ? attached.event(event)
            : attached.rescope(event.scope);
        }
        if (event.type !== "scope.changed") {
          return yield* new BrowserHostError({
            reason: "refused",
            detail: "The link's events did not start with the sites it shares.",
          });
        }
        attached = yield* signIns.attach(signInsHostOf(link), {
          cookieStore: hello.cookieStore,
          browserRun: hello.browserRun,
          capabilities: { cookies: true, changeEvents: true },
          tabs: [],
          scope: event.scope,
        });
      }),
    ),
    Effect.ignore,
  );
});

/**
 * The sign-in link socket at `HTTP_PATHS.browserLink` (decision 0141): a
 * desktop app dials it with its device token as a bearer for each browser
 * the person linked on that computer, and relays the server's calls to that
 * browser's extension. A link that says it is another device's, or speaks
 * another version of the protocol, is closed before anything is synced; so
 * is one whose device is revoked. A link that names itself in its hello also
 * keeps the browser's bookmarks in step with J3 Bots' (decision 0159).
 * Nothing the socket carries is logged, but the protocol version of a hello
 * that speaks another.
 */
export const route = HttpRouter.add(
  "GET",
  HTTP_PATHS.browserLink,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* DeviceAuth;
    const signIns = yield* SignIns;
    const linkedBookmarks = yield* LinkedBookmarks;
    const credential = credentialOf(request).pipe(
      Option.filter((found) => found._tag === "bearer"),
    );
    if (Option.isNone(credential)) return refuse;
    const device = yield* auth.authenticate(credential.value).pipe(Effect.option);
    if (Option.isNone(device)) return refuse;
    if (request.headers["upgrade"]?.toLowerCase() !== "websocket") {
      return HttpServerResponse.empty({ status: 426 });
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { link } = yield* linkHostOnSocket(yield* request.upgrade);
        const hello = yield* link.hello;
        if (hello.device !== device.value) {
          return yield* Effect.logWarning("A linked browser said it was another computer's");
        }
        if (hello.protocol !== BROWSER_LINK_PROTOCOL_VERSION) {
          return yield* Effect.logWarning(
            "A linked browser speaks another version of the protocol",
            {
              protocol: hello.protocol,
            },
          );
        }
        // A link that names itself keeps the browser's bookmarks in step too (decision 0159).
        const bookmarks =
          hello.link === undefined
            ? Effect.void
            : linkedBookmarks.sync({
                link: hello.link,
                events: link.bookmarkEvents,
                write: link.writeBookmarks,
              });
        yield* Effect.raceFirst(
          Effect.all(
            [syncLink(link, hello).pipe(Effect.provideService(SignIns, signIns)), bookmarks],
            {
              concurrency: "unbounded",
              discard: true,
            },
          ),
          auth.revoked(device.value),
        );
      }),
    ).pipe(Effect.ignore);
    return HttpServerResponse.empty();
  }),
);
