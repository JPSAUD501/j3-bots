// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  FOLDER_HOST_PROTOCOL_VERSION,
  FolderPath,
  HTTP_PATHS,
  type ServerOrigin,
} from "@j3-bots/contracts";
import { BrowserLink, IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import {
  type DownloadsFolder,
  GiveFolderRequest,
  type GivenFolder,
} from "@j3-bots/desktop-bridge/folders";
import { nodeFolderHost, serveFolderHostOnSocket } from "@j3-bots/folders";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import {
  app,
  type BrowserWindow,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
} from "electron";
import { linkToServer, refusesToken } from "../serverLink.ts";
import { makeGivenFolders } from "./given.ts";

// The folders the person gives bots from this app (decision 0130): the
// system's folder picker, and Downloads in one tap, kept in `folders.json`.
// When the bots live on a server elsewhere, the app lists and reads those
// folders for it over a socket of its own, which it dials whenever its
// browser does, with the same device token. When the server runs on this
// computer, it reads them itself and the app dials nothing.

const decodeLink = Schema.decodeUnknownOption(BrowserLink);
const decodeRequest = Schema.decodeUnknownOption(GiveFolderRequest);
const decodePath = Schema.decodeUnknownOption(FolderPath);

/** The system this app runs on, as the folder host says it. */
const platformOf = (platform: NodeJS.Platform): "linux" | "darwin" | "win32" =>
  platform === "darwin" || platform === "win32" ? platform : "linux";

export const serveFolders = (options: {
  readonly main: BrowserWindow;
  readonly fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  /** Where the folders picked are kept. */
  readonly file: string;
  /** The server the app keeps; a page cannot link the folders anywhere else. */
  readonly server: Effect.Effect<ServerOrigin | null>;
  /** Whether the server runs on this computer, which reads its folders itself. */
  readonly local: Effect.Effect<boolean>;
}): Effect.Effect<void, never, Scope.Scope | FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const given = yield* makeGivenFolders(options.file);
    const host = nodeFolderHost({ given: given.has });
    const platform = platformOf(process.platform);
    const link = yield* FiberHandle.make<void, never>();
    let linkedAs: string | null = null;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

    const linkTo = Effect.fn("DesktopFolders.linkTo")(function* (asked: BrowserLink) {
      if (asked === null || (yield* options.local)) {
        linkedAs = null;
        return yield* FiberHandle.clear(link);
      }
      if ((yield* options.server) !== asked.server) return;
      const key = `${asked.server} ${asked.deviceId} ${asked.token}`;
      if (key === linkedAs) return;
      linkedAs = key;
      const token = Redacted.make<string>(asked.token);
      const hello = { protocol: FOLDER_HOST_PROTOCOL_VERSION, device: asked.deviceId, platform };
      yield* FiberHandle.run(
        link,
        linkToServer({
          origin: asked.server,
          path: HTTP_PATHS.folderHost,
          token,
          serve: (socket) => serveFolderHostOnSocket(host, hello, socket),
          refused: refusesToken(asked.server, token),
          onRefused: Effect.sync(() => {
            linkedAs = null;
          }),
          ended: (end) => Effect.logDebug("The folders' link to the server ended", end),
        }),
      );
    });

    const downloads = (): DownloadsFolder => ({ path: app.getPath("downloads") });

    const give = Effect.fn("DesktopFolders.give")(function* (request: GiveFolderRequest) {
      const picked =
        request === "downloads"
          ? Option.some(downloads().path)
          : yield* Effect.promise(() =>
              dialog.showOpenDialog(options.main, {
                properties: ["openDirectory", "createDirectory"],
                defaultPath: downloads().path,
              }),
            ).pipe(
              Effect.map((result) =>
                result.canceled ? Option.none<string>() : Option.fromNullishOr(result.filePaths[0]),
              ),
            );
      const path = Option.flatMap(picked, decodePath);
      if (Option.isNone(path)) return { _tag: "cancelled" } satisfies GivenFolder;
      yield* given.add(path.value);
      return { _tag: "given", path: path.value } satisfies GivenFolder;
    });

    // The same link as the browser's: the main window's page sends it as it signs in.
    const onLink = (event: IpcMainEvent, raw: unknown) => {
      const decoded = decodeLink(raw);
      if (!options.fromApp(event) || event.sender !== options.main.webContents) return;
      if (Option.isSome(decoded)) runFork(linkTo(decoded.value));
    };

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        ipcMain.on(IPC_CHANNELS.browserLink, onLink);
        ipcMain.handle(IPC_CHANNELS.downloadsFolder, (event) =>
          options.fromApp(event) ? downloads() : null,
        );
        ipcMain.handle(IPC_CHANNELS.giveFolder, (event, raw: unknown) => {
          const request = decodeRequest(raw);
          if (!options.fromApp(event) || Option.isNone(request)) return null;
          return runPromise(give(request.value));
        });
        ipcMain.handle(IPC_CHANNELS.forgetFolder, (event, raw: unknown) => {
          const path = decodePath(raw);
          if (!options.fromApp(event) || Option.isNone(path)) return null;
          return runPromise(given.remove(path.value)).then(() => null);
        });
      }),
      () =>
        Effect.sync(() => {
          ipcMain.removeListener(IPC_CHANNELS.browserLink, onLink);
          ipcMain.removeHandler(IPC_CHANNELS.downloadsFolder);
          ipcMain.removeHandler(IPC_CHANNELS.giveFolder);
          ipcMain.removeHandler(IPC_CHANNELS.forgetFolder);
        }),
    );
  });
