// SPDX-License-Identifier: AGPL-3.0-or-later
import { FolderPath } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// The folders the person picks in the desktop app for bots to watch
// (decision 0130). The main process opens the system's folder picker and
// keeps what the person picked; the app lists and reads only those for a
// server elsewhere. The page gives the folder to the server, and tells the
// app to forget one the server refused or the person removed.

/** Which folder the person gives: their Downloads, or one they pick in the system's picker. */
export const GiveFolderRequest = Schema.Literals(["downloads", "pick"]);
export type GiveFolderRequest = typeof GiveFolderRequest.Type;

/**
 * What came of it: the folder, now kept by the app; or nothing, as the
 * person closed the picker.
 */
export const GivenFolder = Schema.Union([
  Schema.TaggedStruct("given", { path: FolderPath }),
  Schema.TaggedStruct("cancelled", {}),
]);
export type GivenFolder = typeof GivenFolder.Type;

/** The person's Downloads folder on this computer, as the system names it. */
export const DownloadsFolder = Schema.Struct({ path: FolderPath });
export type DownloadsFolder = typeof DownloadsFolder.Type;
