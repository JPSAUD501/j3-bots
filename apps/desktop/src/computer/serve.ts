// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The person's home folder, where a command runs when it names none, is the system's to say.
import * as NodeOs from "node:os";
import {
  type ComputerSetup,
  type ComputerSystem,
  HTTP_PATHS,
  MAX_COMPUTER_FOLDERS,
  MAX_COMPUTER_PATH,
} from "@j3-bots/contracts";
import { IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import {
  ComputerFolderRequest,
  type ComputerLinkState,
  ComputerOnRequest,
} from "@j3-bots/desktop-bridge/computer";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import type { ServerLink } from "../browser/link.ts";
import { electronFetch } from "../electronFetch.ts";
import { computerLinkOn, DesktopSettings, leftComputerLink, type Settings } from "../settings.ts";
import { linkComputer, type LinkOptions, sayBye } from "./link.ts";
import { shellFor } from "./run.ts";

// Settings → This computer (decision 0143): whether bots may use this
// computer, and the folders the file tools work in, kept by the app; the
// link to the server while they may, for as long as the app runs, its window
// closed or not; and the `bye` that turning it off says, said again until
// the server hears it.

/** How long a `bye` the server did not hear waits before it is said again: at first, and at most. */
const FIRST_BYE_RETRY = Duration.seconds(2);
const BYE_RETRY = Duration.minutes(5);

const decodeOn = Schema.decodeUnknownOption(ComputerOnRequest);
const decodeFolder = Schema.decodeUnknownOption(ComputerFolderRequest);

const systemOf = (platform: NodeJS.Platform): ComputerSystem =>
  platform === "win32" ? "windows" : platform === "darwin" ? "macos" : "linux";

/** What the link does for the device signed in now: say a `bye` it owes, then link while on. */
interface Wanted {
  readonly signedIn: ServerLink;
  readonly on: boolean;
  readonly owesBye: boolean;
}

const wantedOf = (signedIn: ServerLink | null, settings: Settings): Wanted | null => {
  if (signedIn === null || settings.mode !== "remote" || signedIn.server !== settings.server) {
    return null;
  }
  return {
    signedIn,
    on: computerLinkOn(settings),
    owesBye: settings.computerLink.byeTo === signedIn.server,
  };
};

const sameWanted = (a: Wanted | null, b: Wanted | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.signedIn.server === b.signedIn.server &&
    a.signedIn.device === b.signedIn.device &&
    Redacted.value(a.signedIn.token) === Redacted.value(b.signedIn.token) &&
    a.on === b.on &&
    a.owesBye === b.owesBye);

export const serve = Effect.fn("desktop.computer")(function* (options: {
  readonly fromApp: (event: IpcMainInvokeEvent) => boolean;
  /** The window a folder is picked over. */
  readonly window: BrowserWindow;
  /** The server the app is signed in to, as the device it is there (`BrowserApp.serverLink`). */
  readonly serverLink: SubscriptionRef.SubscriptionRef<ServerLink | null>;
}) {
  const settings = yield* DesktopSettings;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  const platform = process.platform;
  const shell = shellFor(platform, process.env);
  const home = NodeOs.homedir();
  const connected = yield* SubscriptionRef.make(false);

  const setupOf = (now: Settings): ComputerSetup => ({
    system: systemOf(platform),
    shell: shell.program.slice(0, MAX_COMPUTER_PATH),
    home,
    folders: now.computerLink.folders,
  });
  const setups = settings.changes.pipe(
    Stream.map(setupOf),
    Stream.changesWith(
      (a, b) =>
        a.folders.length === b.folders.length &&
        a.folders.every((folder, at) => folder === b.folders[at]),
    ),
  );

  /** Whether `signedIn`'s server no longer takes its token: its socket ticket says so. */
  const refuses = (signedIn: ServerLink) =>
    Effect.promise(() =>
      electronFetch(new URL(HTTP_PATHS.socketTicket, signedIn.server).href, {
        method: "POST",
        headers: { authorization: `Bearer ${Redacted.value(signedIn.token)}` },
      }).then(
        (response) => response.status === 401,
        () => false,
      ),
    );

  const linkOptions = (signedIn: ServerLink): LinkOptions => ({
    origin: signedIn.server,
    token: signedIn.token,
    setups,
    setup: Effect.map(settings.get, setupOf),
    shell,
    connected: (up) => SubscriptionRef.set(connected, up),
  });

  /** Says the `bye` until the server hears it, waiting longer each time it does not. */
  const sayByeUntilHeard = Effect.fn("desktop.computer.sayBye")(function* (signedIn: ServerLink) {
    let wait = FIRST_BYE_RETRY;
    while (!(yield* sayBye(linkOptions(signedIn)))) {
      yield* Effect.sleep(wait);
      wait = Duration.min(Duration.times(wait, 2), BYE_RETRY);
    }
  });

  const payBye = (signedIn: ServerLink) =>
    sayByeUntilHeard(signedIn).pipe(
      Effect.andThen(
        settings.update((current) =>
          current.computerLink.byeTo === signedIn.server
            ? { ...current, computerLink: { ...current.computerLink, byeTo: null } }
            : current,
        ),
      ),
      Effect.catch((error) =>
        Effect.logWarning("Saving that the server forgot this computer failed", error),
      ),
    );

  const work = Effect.fn("desktop.computer.work")(function* (wanted: Wanted) {
    // Its `bye` first: turned on again before the server heard it, the computer starts afresh.
    if (wanted.owesBye) return yield* payBye(wanted.signedIn);
    if (!wanted.on) return;
    yield* linkComputer({
      ...linkOptions(wanted.signedIn),
      refused: refuses(wanted.signedIn),
      // The page hears of it too, and signs the device out; nothing is kept here to forget.
      onRefused: Effect.logInfo("The server no longer takes this computer's device"),
    });
  });

  const worker = yield* FiberHandle.make<void, never>();
  /** The device each server was last signed in as while the app ran, to say `bye` to one it left. */
  const lastSignedIn = new Map<string, ServerLink>();
  yield* SubscriptionRef.changes(options.serverLink).pipe(
    Stream.runForEach((now) =>
      Effect.sync(() => {
        if (now !== null) lastSignedIn.set(now.server, now);
      }),
    ),
    Effect.forkScoped,
  );
  // Leaving the server, for another or for the bots on this computer, turns it off there, and
  // its `bye` is said at once with the device the app was signed in as: the page has forgotten
  // it by now. One the app never signed in to since it started is said when it signs in again.
  yield* settings.changes.pipe(
    Stream.filter((now) => leftComputerLink(now) !== now),
    Stream.runForEach((now) =>
      Effect.gen(function* () {
        const left = now.computerLink.on;
        yield* settings
          .update(leftComputerLink)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("Saving that bots no longer use this computer failed", error),
            ),
          );
        const device = left === null ? undefined : lastSignedIn.get(left);
        if (device !== undefined) yield* Effect.forkScoped(payBye(device));
      }),
    ),
    Effect.forkScoped,
  );
  yield* Stream.zipLatest(SubscriptionRef.changes(options.serverLink), settings.changes).pipe(
    Stream.map(([now, current]) => wantedOf(now, current)),
    Stream.changesWith(sameWanted),
    Stream.runForEach((wanted) =>
      wanted === null ? FiberHandle.clear(worker) : FiberHandle.run(worker, work(wanted)),
    ),
    Effect.forkScoped,
  );

  // -------------------------------------------------------------------------
  // Settings → This computer

  const state = Effect.gen(function* () {
    const now = yield* settings.get;
    return {
      available: now.mode === "remote" && now.server !== null,
      on: computerLinkOn(now),
      folders: now.computerLink.folders,
      connected: computerLinkOn(now) && (yield* SubscriptionRef.get(connected)),
    } satisfies ComputerLinkState;
  });
  const saved = (what: string) => (change: (current: Settings) => Settings) =>
    settings.update(change).pipe(
      Effect.catch((error) => Effect.logWarning(`Saving ${what} failed`, error)),
      Effect.andThen(state),
    );

  const setOn = (request: unknown) =>
    Option.match(decodeOn(request), {
      onNone: () => state,
      onSome: ({ on }) =>
        saved("whether bots may use this computer")((current) => {
          if (current.mode !== "remote" || current.server === null) return current;
          const link = current.computerLink;
          return on
            ? { ...current, computerLink: { ...link, on: current.server } }
            : link.on === null
              ? current
              : // Only turning it off says `bye`: the server forgets the computer and its bots.
                { ...current, computerLink: { ...link, on: null, byeTo: link.on } };
        }),
    });

  const addFolder = Effect.gen(function* () {
    const picked = yield* Effect.promise(() =>
      dialog.showOpenDialog(options.window, { properties: ["openDirectory", "createDirectory"] }),
    );
    const [folder] = picked.filePaths;
    if (picked.canceled || folder === undefined || folder.length > MAX_COMPUTER_PATH) {
      return yield* state;
    }
    return yield* saved("a folder for the file tools")((current) => {
      const { folders } = current.computerLink;
      if (folders.includes(folder) || folders.length >= MAX_COMPUTER_FOLDERS) return current;
      return {
        ...current,
        computerLink: { ...current.computerLink, folders: [...folders, folder] },
      };
    });
  });

  const removeFolder = (request: unknown) =>
    Option.match(decodeFolder(request), {
      onNone: () => state,
      onSome: ({ folder }) =>
        saved("the folders for the file tools")((current) => ({
          ...current,
          computerLink: {
            ...current.computerLink,
            folders: current.computerLink.folders.filter((kept) => kept !== folder),
          },
        })),
    });

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      ipcMain.handle(IPC_CHANNELS.computerLink, (event) =>
        options.fromApp(event) ? runPromise(state) : null,
      );
      ipcMain.handle(IPC_CHANNELS.setComputerLink, (event, request: unknown) =>
        options.fromApp(event) ? runPromise(setOn(request)) : null,
      );
      ipcMain.handle(IPC_CHANNELS.addComputerFolder, (event) =>
        options.fromApp(event) ? runPromise(addFolder) : null,
      );
      ipcMain.handle(IPC_CHANNELS.removeComputerFolder, (event, request: unknown) =>
        options.fromApp(event) ? runPromise(removeFolder(request)) : null,
      );
    }),
    () =>
      Effect.sync(() => {
        ipcMain.removeHandler(IPC_CHANNELS.computerLink);
        ipcMain.removeHandler(IPC_CHANNELS.setComputerLink);
        ipcMain.removeHandler(IPC_CHANNELS.addComputerFolder);
        ipcMain.removeHandler(IPC_CHANNELS.removeComputerFolder);
      }),
  );
});
