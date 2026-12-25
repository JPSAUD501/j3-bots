// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeWorkerRunner from "@effect/platform-node/NodeWorkerRunner";
import { DesktopState, IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as RpcServer from "effect/rpc/RpcServer";
import { app, ipcMain, session } from "electron";
import { userDataFolder } from "../../identity.ts";
import { thisComputer } from "../../localServer/thisComputer.ts";
import {
  allowPages,
  APP_ORIGIN,
  fromApp,
  lockNavigation,
  registerScheme,
  servePages,
} from "../../pages.ts";
import { xServerHere } from "../../x11.ts";
import { type ScreenWindows, serveWindows } from "../windows.ts";
import { OverlayRpcs, type PagesLook } from "./protocol.ts";
import { PAGES_LOOK_CHANNEL } from "./start.ts";

// The process that shows a run's bar and marks on Wayland (decision 0193),
// where no app may put a window over the others or say where it goes. An app
// on X11 still may, through the X server the desktop keeps for older apps, but
// Chromium draws all of a process's windows one way: so these two are a
// process's own, the app's executable started again (`client.ts`), with a
// profile of its own beside the app's. It decides nothing. The app tells it
// what to show and hears what the person did, and it ends with the app.

registerScheme();
app.setPath("userData", `${userDataFolder(app.getPath("appData"), app.isPackaged)} Overlay`);
// The app is gone, however it went: its channel closed, or a message to it
// found that closed already. There is nothing here to save.
process.on("disconnect", () => app.exit());
process.on("error", () => app.exit());
// Electron would stop on an error with a box of its own, over whatever the
// person does. The app sees this process end, and starts another when it needs one.
process.on("uncaughtException", (error) => {
  // @effect-diagnostics-next-line globalConsole:off
  console.error(error);
  app.exit(1);
});
// Between two runs it shows no window.
app.on("window-all-closed", () => {});

const encodeState = Schema.encodeSync(DesktopState);
/** What its pages are told of the app: the bar and the marks need none of it. */
const NO_SERVER: DesktopState = {
  server: null,
  pairing: null,
  mode: null,
  localAvailable: false,
  localServer: null,
  phoneAccess: { on: false, origins: [] },
  startWithSystem: false,
};

const handlers = OverlayRpcs.toLayer(
  Effect.gen(function* () {
    yield* Effect.promise(() => app.whenReady());
    const path = yield* Path.Path;
    // Its pages reach no server: all they show and say goes through the app.
    yield* servePages(Effect.succeed(null));
    allowPages(session.defaultSession, () => false);
    app.on("web-contents-created", (_event, contents) => lockNavigation(contents));

    let look: PagesLook = {};
    session.defaultSession.registerPreloadScript({
      type: "frame",
      filePath: path.join(app.getAppPath(), "dist", "pagesLook.cjs"),
    });
    ipcMain.on(PAGES_LOOK_CHANNEL, (event) => {
      event.returnValue = look;
    });
    ipcMain.on(IPC_CHANNELS.state, (event) => {
      event.returnValue = encodeState(NO_SERVER);
    });

    const windows = yield* serveWindows({
      appOrigin: APP_ORIGIN,
      preload: path.join(app.getAppPath(), "dist", "preload.cjs"),
      fromApp,
      // A Wayland desktop composites the windows of its X server too.
      transparent: true,
      places: true,
      draws: true,
      server: yield* xServerHere({
        env: process.env,
        homeDirectory: app.getPath("home"),
        hostname: thisComputer().hostname,
      }),
      solidBackground: () => "#00000000",
    });
    /** Keeps how the pages look, and drops a bar made ahead with another look. */
    const wear = (next: PagesLook) =>
      Effect.suspend(() => {
        if (Object.entries(next).every(([key, value]) => look[key] === value)) return Effect.void;
        look = next;
        return windows.unprepare;
      });

    let open: ScreenWindows | null = null;
    /** What the windows of the open run answer; the app asks nothing while there are none. */
    const ofOpen = <A>(ask: (windows: ScreenWindows) => Effect.Effect<A>) =>
      Effect.suspend(() =>
        open === null ? Effect.die("No windows of a bot on the screen are open.") : ask(open),
      );
    return {
      prepare: ({ look: next }) => Effect.andThen(wear(next), windows.prepare),
      open: ({ look: next }) =>
        Stream.callback((queue) =>
          Effect.gen(function* () {
            yield* wear(next);
            open = yield* windows.open(null, (what) => {
              Queue.offerUnsafe(queue, what);
            });
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                open = null;
              }),
            );
            Queue.offerUnsafe(queue, { _tag: "open" });
          }),
        ),
      screen: () => ofOpen(({ screen }) => screen),
      standOn: ({ share }) => ofOpen(({ standOn }) => standOn(share)),
      bar: ({ bar }) => ofOpen((opened) => opened.bar(bar)),
      marks: ({ drawn }) => ofOpen((opened) => opened.marks(drawn)),
      makeRoom: ({ spots }) => ofOpen(({ makeRoom }) => makeRoom(spots)),
      focus: () => ofOpen(({ focus }) => focus),
      cue: ({ cue }) => ofOpen((opened) => opened.cue(cue)),
      leave: () => ofOpen(({ leave }) => leave),
      giveKeysBack: () => ofOpen(({ giveKeysBack }) => giveKeysBack),
      barNow: () => ofOpen(({ barNow }) => barNow),
    };
  }),
);

RpcServer.layer(OverlayRpcs).pipe(
  Layer.provide(handlers),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(NodeWorkerRunner.layer),
  Layer.provide(NodeServices.layer),
  Layer.launch,
  Effect.ensuring(Effect.sync(() => app.quit())),
  NodeRuntime.runMain,
);
