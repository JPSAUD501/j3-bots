// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Folders the person gives bots (decision 0130). A bot's routine can run
 * when a file arrives in one of them: the bot names the folder, never a
 * path. Each folder is on one computer: the server's own, or a computer
 * whose desktop app is connected to the server, which looks at it for the
 * server. Only the person adds or removes one.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { CommandId, DeviceId, FolderId, Label } from "./base.ts";
import { CommandError } from "./errors.ts";

/** The most folders a server gives bots. */
export const MAX_FOLDERS = 20;

/** The most folder routines that are on at once. */
export const MAX_FOLDER_ROUTINES = 50;

/** The most name patterns a folder routine takes. */
export const MAX_FOLDER_PATTERNS = 10;

/** The most files one run of a folder routine names. */
export const MAX_FOLDER_RUN_FILES = 50;

/** A folder's name, as Settings and a routine show it: "Downloads". */
export const FolderName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80));
export type FolderName = typeof FolderName.Type;

/** A folder's absolute path on its computer, as that computer writes it. */
export const FolderPath = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096));

/** A file's name in a folder, as its computer lists it. */
export const FolderFileName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024));

/**
 * A pattern a file's name is matched with, whatever its case: `*` stands
 * for any characters and `?` for one, as in `*.pdf` or `fatura*`.
 */
export const FolderPattern = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));

/** Which computer a folder is on: the server's own, or a device's whose desktop app looks at it. */
export const FolderComputer = Schema.Union([
  Schema.TaggedStruct("server", {}),
  Schema.TaggedStruct("device", { deviceId: DeviceId }),
]);
export type FolderComputer = typeof FolderComputer.Type;

/** A folder the person gave bots. */
export const Folder = Schema.Struct({
  id: FolderId,
  name: FolderName,
  computer: FolderComputer,
  /** The device's name, as the person sees it in Devices; null for the server's own folder. */
  computerName: Schema.NullOr(Label),
  path: FolderPath,
  addedAt: Schema.DateTimeUtc,
});
export type Folder = typeof Folder.Type;

/**
 * A folder a routine runs on (decision 0130), when a file whose name
 * matches one of `patterns` arrives in it, or any file without them. Only
 * a bot sets one (`set_routine`), naming a folder the person gave. `folder`
 * and `computerName` are the folder's as the routine was set, so the
 * routine still reads in words once the folder is removed.
 */
export const FolderTrigger = Schema.TaggedStruct("folder", {
  folderId: FolderId,
  folder: FolderName,
  computerName: Schema.NullOr(Label),
  patterns: Schema.Array(FolderPattern).check(Schema.isMaxLength(MAX_FOLDER_PATTERNS)),
});
export type FolderTrigger = typeof FolderTrigger.Type;

/**
 * Why a folder watch stopped (decision 0130): the folder is gone or cannot
 * be read, it holds more entries than a watch lists, its computer does not
 * give it, or the person removed it from their folders.
 */
export const FOLDER_STOP_REASONS = [
  "folder-gone",
  "too-many-files",
  "not-given",
  "folder-removed",
] as const;
export type FolderStopReason = (typeof FOLDER_STOP_REASONS)[number];

/** Why a folder watch cannot look for now: its computer's app is not connected. */
export const FOLDER_WAIT_REASONS = ["computer-away"] as const;

/** What a folder is added as: on the computer the request comes from, or on the server by its path. */
export const NewFolder = Schema.Struct({
  /**
   * `this-computer`: a folder the desktop app picked on its own computer.
   * It is the server's own when the server runs there (the app's device is
   * the one signed in on that computer), and that computer's otherwise,
   * which the app lists for the server (`HTTP_PATHS.folderHost`).
   * `server`: a path on the server's machine, typed in Settings.
   */
  where: Schema.Literals(["this-computer", "server"]),
  path: FolderPath,
});
export type NewFolder = typeof NewFolder.Type;

const command = { commandId: CommandId };

/**
 * The person's folders. A server serves these when its roster snapshot
 * carries `folders`; a client offers Settings → Folders only then.
 */
export const FolderRpcs = RpcGroup.make(
  /** Every folder now, then all of them again after each change. */
  Rpc.make("folders.subscribe", { success: Schema.Array(Folder), stream: true }),
  /**
   * Gives bots a folder. Named after its last segment, with its computer's
   * name after it when another folder has that name. `Conflict("folder-exists")`
   * for one given already, `Conflict("folders-full")` past `MAX_FOLDERS`,
   * `Invalid("folder-path")` for a path the server cannot give.
   */
  Rpc.make("folder.add", {
    payload: { ...command, folder: NewFolder },
    success: Folder,
    error: CommandError,
  }),
  /** Takes a folder back. Each routine on it stops, and says why. */
  Rpc.make("folder.remove", {
    payload: { ...command, folderId: FolderId },
    error: CommandError,
  }),
);
