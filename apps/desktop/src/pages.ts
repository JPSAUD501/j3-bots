// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ServerOrigin } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Mime from "effect/http/Mime";
import {
  app,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  protocol,
  type Session,
  shell,
  systemPreferences,
  type WebContents,
} from "electron";
import { inlineScriptSources, policyFor, resolveAsset } from "./assets.ts";
import { appOrigin, schemeOf } from "./identity.ts";
import { externalUrl, isAppUrl, isFrameUrl } from "./navigation.ts";
import { grants, holds } from "./permissions.ts";

// The app's own pages, the same in each process that shows any (`main.ts`,
// `screen/overlay/main.ts`): the web client's build on the app's scheme, what
// its pages may ask of the system, and where they may go.

export const APP_ORIGIN = appOrigin(app.isPackaged);
export const SCHEME = schemeOf(APP_ORIGIN);

/**
 * Registers the app's scheme, before `ready`, as Electron requires. `standard`
 * and `secure` make the page a secure context with a real origin, so Web
 * Locks, BroadcastChannel and IndexedDB behave as on an HTTPS site (as T3 Code
 * registers its own scheme). `codeCache` keeps V8's compiled code for the
 * client's scripts between launches, as Chromium does for an HTTPS site;
 * Electron keeps it for a custom scheme only when asked, and only for a
 * standard one.
 */
export const registerScheme = (): void =>
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        codeCache: true,
      },
    },
  ]);

/** Whether an IPC message comes from the top frame of one of the app's own pages. */
export const fromApp = (event: IpcMainEvent | IpcMainInvokeEvent): boolean =>
  event.senderFrame !== null &&
  event.senderFrame === event.sender.mainFrame &&
  isAppUrl(event.senderFrame.url, APP_ORIGIN);

/**
 * Serves the web client's build on the app's scheme while the scope lasts,
 * and answers where the build is. `server` is where the pages may connect.
 */
export const servePages = Effect.fn("desktop.servePages")(function* (
  server: Effect.Effect<ServerOrigin | null>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

  // The web client's build, from the same checkout in development.
  const webRoot = yield* fs.realPath(path.join(app.getAppPath(), "..", "web", "dist"));
  /** The real path of `segments` in the build: a regular file inside it, or `null`. */
  const fileInBuild = (segments: ReadonlyArray<string>) =>
    fs.realPath(path.join(webRoot, ...segments)).pipe(
      Effect.flatMap((real) =>
        real.startsWith(`${webRoot}${path.sep}`)
          ? fs.stat(real).pipe(Effect.map((info) => (info.type === "File" ? real : null)))
          : Effect.succeed(null),
      ),
      Effect.orElseSucceed(() => null),
    );
  // The app shell, resolved once: what the CSP's hashes are taken from is what is served.
  const appShell = yield* fileInBuild(["index.html"]);
  if (appShell === null) return yield* Effect.die("The web client's build has no index.html.");
  const indexHtml = yield* fs.readFileString(appShell);
  const scriptSources = yield* Effect.promise(() => inlineScriptSources(indexHtml));

  const serveFile = Effect.fn("desktop.serveFile")(
    function* (request: Request) {
      const answer = resolveAsset(
        { url: request.url, method: request.method, accept: request.headers.get("accept") },
        APP_ORIGIN,
      );
      if (answer._tag === "refused") return new Response(null, { status: answer.status });
      const headers = {
        "content-security-policy": policyFor(answer.segments, yield* server, scriptSources),
        "x-content-type-options": "nosniff",
      };
      // The file's real path, links resolved, must lie inside the build.
      const found = yield* fileInBuild(answer.segments);
      const file = found ?? (answer.appShell ? appShell : null);
      if (file === null) return new Response(null, { status: 404, headers });
      const body = yield* fs.readFile(file);
      return new Response(request.method === "HEAD" ? null : new Uint8Array(body), {
        headers: {
          ...headers,
          "content-type": Option.getOrElse(Mime.getType(file), () => "application/octet-stream"),
        },
      });
    },
    Effect.orElseSucceed(() => new Response(null, { status: 500 })),
  );

  yield* Effect.acquireRelease(
    Effect.sync(() => protocol.handle(SCHEME, (request) => runPromise(serveFile(request)))),
    () => Effect.sync(() => protocol.unhandle(SCHEME)),
  );
  return webRoot;
});

/**
 * What the app's pages in `session` may ask of the system: the app's page
 * only, never a frame in it, as a bot's visual and a connector's app are on
 * the app's scheme, though sandboxed. `capturesScreens` says which page may
 * have the screens.
 */
export const allowPages = (
  session: Session,
  capturesScreens: (contents: WebContents) => boolean,
): void => {
  session.setPermissionRequestHandler((contents, permission, grant, details) => {
    const microphone = grants(permission, "mediaTypes" in details ? details.mediaTypes : undefined);
    const granted =
      (microphone || (permission === "media" && capturesScreens(contents))) &&
      details.isMainFrame &&
      isAppUrl(details.requestingUrl, APP_ORIGIN);
    // macOS asks the operator itself, once, before the app hears the
    // microphone; a refusal there reaches the page as one here.
    if (granted && microphone && permission === "media" && process.platform === "darwin") {
      systemPreferences.askForMediaAccess("microphone").then(grant, () => grant(false));
      return;
    }
    grant(granted);
  });
  session.setPermissionCheckHandler(
    (contents, permission, requestingOrigin, details) =>
      (holds(permission, details.mediaType) ||
        (permission === "media" && contents !== null && capturesScreens(contents))) &&
      details.isMainFrame &&
      isAppUrl(requestingOrigin, APP_ORIGIN),
  );
};

/** Keeps a web contents on the app's pages, and sends links out to the system. */
export const lockNavigation = (contents: WebContents): void => {
  const stay = (event: { preventDefault: () => void }, url: string) => {
    if (!isAppUrl(url, APP_ORIGIN)) event.preventDefault();
  };
  contents.on("will-navigate", stay);
  contents.on("will-redirect", stay);
  // A frame inside the page: only a bot's visual or a connector's app, each
  // in its page of the app. Whatever either does then, it does not take its
  // frame anywhere else.
  contents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame && !isFrameUrl(event.url, APP_ORIGIN)) event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    const external = externalUrl(url);
    if (external !== null) void shell.openExternal(external);
    return { action: "deny" };
  });
};
