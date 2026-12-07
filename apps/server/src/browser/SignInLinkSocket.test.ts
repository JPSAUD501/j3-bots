// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { assert, it } from "@effect/vitest";
import { type LinkHost, serveLinkOnSocket } from "@j3-bots/browser";
import {
  BROWSER_LINK_PROTOCOL_VERSION,
  type BrowserCookie,
  type BrowserCookieChanges,
  type BrowserLinkEvent,
  type DeviceId,
  HTTP_PATHS,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";
import * as Socket from "effect/socket/Socket";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { Devices } from "../devices/Devices.ts";
import * as Http from "../http.ts";
import * as Ports from "../system/Ports.ts";
import * as TestDomain from "../testing/domain.ts";
import * as TestUpdates from "../testing/update.ts";
import * as RefusedNames from "../web/RefusedNames.ts";
import * as SignInLinkSocket from "./SignInLinkSocket.ts";
import { SignIns } from "./signins/SignIns.ts";

// The sign-in link socket as a desktop app relays a linked browser to it:
// the real route, over a real socket, with a fake browser at the other end
// that holds cookies in memory.

let devicesPaired = 0;

const pairedDevice = Effect.gen(function* () {
  const devices = yield* Devices;
  const { code } = yield* devices.startPairing;
  return yield* devices.pair({ code, name: `Laptop ${++devicesPaired}` });
});

const cookie = (name: string, value: string, domain: string): BrowserCookie => ({
  name,
  value,
  domain,
  hostOnly: false,
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax",
  expires: 4_000_000_000,
});

/**
 * A linked browser of `device`'s that shares `scope` and holds `cookies`,
 * relayed as the desktop app relays one: its events start with the sites
 * it shares, then each change from the call on.
 */
const fakeLink = (
  device: DeviceId,
  scope: ReadonlyArray<string>,
  cookies: ReadonlyArray<BrowserCookie>,
  protocol = BROWSER_LINK_PROTOCOL_VERSION,
) =>
  Effect.gen(function* () {
    const held = new Map(cookies.map((each) => [`${each.domain} ${each.name}`, each]));
    const events = yield* PubSub.unbounded<BrowserLinkEvent>();
    /** Its sites change `changes` and it reports them. */
    const siteChanges = (changes: BrowserCookieChanges) =>
      Effect.sync(() => {
        for (const key of changes.removed) held.delete(`${key.domain} ${key.name}`);
        for (const each of changes.set) held.set(`${each.domain} ${each.name}`, each);
      }).pipe(Effect.andThen(PubSub.publish(events, { type: "cookies.changed", changes })));
    /** What its sites change right after the next read of its cookies, before that read is answered. */
    const afterRead: Array<BrowserCookieChanges> = [];
    const link: LinkHost = {
      hello: Effect.succeed({
        protocol,
        device,
        cookieStore: "fake-chrome-store-0001",
        browserRun: "fake-chrome-run-00001",
      }),
      events: Stream.unwrap(
        Effect.map(PubSub.subscribe(events), (subscription) =>
          Stream.concat(
            Stream.succeed<BrowserLinkEvent>({ type: "scope.changed", scope }),
            Stream.fromSubscription(subscription),
          ),
        ),
      ),
      readCookies: Effect.gen(function* () {
        const read = { cookies: [...held.values()], scope };
        for (const changes of afterRead.splice(0)) yield* siteChanges(changes);
        return read;
      }),
      writeCookies: (changes) =>
        Effect.sync(() => {
          for (const key of changes.removed) held.delete(`${key.domain} ${key.name}`);
          for (const each of changes.set) held.set(`${each.domain} ${each.name}`, each);
        }),
      // Its hello names no link: the server never asks for its bookmarks.
      bookmarkEvents: Stream.die("The server asked a link that keeps no bookmarks for them."),
      writeBookmarks: () => Effect.die("The server wrote bookmarks to a link that keeps none."),
    };
    return { link, held, siteChanges, afterRead };
  });

/** `link` dials the route with `token` as a bearer and serves the server until the socket ends. */
const dial = (link: LinkHost, token: string) =>
  Effect.gen(function* () {
    const { address } = yield* HttpServer.HttpServer;
    if (!NetAddress.isInetAddress(address))
      return yield* Effect.die("The test server has no port.");
    const socket = yield* Socket.makeWebSocket(
      `ws://127.0.0.1:${address.port}${HTTP_PATHS.browserLink}`,
      { headers: { authorization: `Bearer ${token}` } },
    ).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor));
    return yield* serveLinkOnSocket(link, socket).pipe(Effect.forkScoped);
  });

/** The `Cookie` header the jar sends to `url` now. */
const sentTo = (url: string) =>
  Effect.gen(function* () {
    const signIns = yield* SignIns;
    return Option.fromNullishOr(yield* signIns.cookieHeaderFor(new URL(url), []));
  });

/** Waits until the jar sends `header` to `url`. */
const jarSends = (url: string, header: string) =>
  sentTo(url).pipe(
    Effect.repeat({
      until: (sent) => Option.getOrUndefined(sent) === header,
      schedule: Schedule.spaced("20 millis"),
      times: 250,
    }),
  );

const server = Ports.serve(
  Layer.mergeAll(Http.routes, SignInLinkSocket.route),
  NodeHttpServer.layerTest,
  { logAddress: false },
).pipe(
  Layer.provide([TestUpdates.layer, RefusedNames.layer]),
  Layer.provideMerge(TestDomain.layer),
);

it.layer(server, { excludeTestServices: true })("sign-in link socket", (it) => {
  it.effect("takes a device token as a bearer only", () =>
    Effect.gen(function* () {
      const missing = yield* HttpClient.get(HTTP_PATHS.browserLink);
      const wrong = yield* HttpClient.get(HTTP_PATHS.browserLink, {
        headers: { authorization: "Bearer not-a-device-token" },
      });
      assert.deepStrictEqual([missing.status, wrong.status], [401, 401]);
    }).pipe(Effect.scoped),
  );

  it.effect("syncs the shared sites' cookies both ways, until the device is revoked", () =>
    Effect.gen(function* () {
      const { deviceId, token } = yield* pairedDevice;
      const { link, held, siteChanges } = yield* fakeLink(
        deviceId,
        ["linked.test"],
        [cookie("sid", "from-chrome", "linked.test"), cookie("sid", "other", "unshared.test")],
      );
      const serving = yield* dial(link, token);
      yield* jarSends("https://linked.test/", "sid=from-chrome");
      assert.isTrue(Option.isNone(yield* sentTo("https://unshared.test/")));

      yield* siteChanges({ set: [cookie("sid", "renewed", "linked.test")], removed: [] });
      yield* jarSends("https://linked.test/", "sid=renewed");
      assert.strictEqual(held.get("unshared.test sid")?.value, "other");

      yield* (yield* DeviceAuth).revoke(deviceId);
      assert.strictEqual(yield* Fiber.join(serving), "closed");
    }).pipe(Effect.scoped),
  );

  it.effect("a change the browser reports during the first sync reaches the jar", () =>
    Effect.gen(function* () {
      const { deviceId, token } = yield* pairedDevice;
      const { link, afterRead } = yield* fakeLink(
        deviceId,
        ["during.test"],
        [cookie("sid", "first", "during.test")],
      );
      afterRead.push({ set: [cookie("sid", "renewed", "during.test")], removed: [] });
      yield* dial(link, token);
      yield* jarSends("https://during.test/", "sid=renewed");
    }).pipe(Effect.scoped),
  );

  it.effect("closes a link that says it is another device's, or speaks another protocol", () =>
    Effect.gen(function* () {
      const own = yield* pairedDevice;
      const other = yield* pairedDevice;
      const pretender = yield* fakeLink(
        other.deviceId,
        ["pretend.test"],
        [cookie("sid", "x", "pretend.test")],
      );
      assert.strictEqual(yield* Fiber.join(yield* dial(pretender.link, own.token)), "closed");
      const newer = yield* fakeLink(
        own.deviceId,
        ["newer.test"],
        [cookie("sid", "x", "newer.test")],
        BROWSER_LINK_PROTOCOL_VERSION + 1,
      );
      assert.strictEqual(yield* Fiber.join(yield* dial(newer.link, own.token)), "closed");
      assert.isTrue(Option.isNone(yield* sentTo("https://pretend.test/")));
      assert.isTrue(Option.isNone(yield* sentTo("https://newer.test/")));
    }).pipe(Effect.scoped),
  );
});
