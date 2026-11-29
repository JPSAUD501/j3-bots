// SPDX-License-Identifier: AGPL-3.0-or-later
import { NonNegativeInt } from "@j3-bots/contracts";
import type { RoutineFolderFiles } from "@j3-bots/prompts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { json } from "../persistence/columns.ts";

/**
 * One file a folder watch's run was started for (decision 0130): copied
 * into the bot's workspace at `copy`; too large to copy, at `path` on the
 * server's own computer, or left on another (`path` null); or gone before
 * it could be copied.
 */
const RunFile = Schema.Union([
  Schema.TaggedStruct("copied", { name: Schema.String, size: NonNegativeInt, copy: Schema.String }),
  Schema.TaggedStruct("large", {
    name: Schema.String,
    size: NonNegativeInt,
    path: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("gone", { name: Schema.String }),
]);

export type RunFile = typeof RunFile.Type;

/**
 * What a run of a folder watch's routine keeps as its trigger data: the
 * folder as the routine named it, the files, how many more arrived than it
 * names, and whether they were found as the server or the computer's app
 * came back, when they arrived while nothing looked.
 */
const FolderRunData = Schema.Struct({
  folder: Schema.String,
  computer: Schema.NullOr(Schema.String),
  files: Schema.Array(RunFile),
  more: NonNegativeInt,
  found: Schema.NullOr(Schema.Literals(["server-start", "app-return"])),
});

/** `FolderRunData` as the `trigger_data` column stores it. */
export const FolderRunDataJson = json(FolderRunData);

const decodeFolderRun = Schema.decodeUnknownOption(FolderRunDataJson);

/**
 * What a run on a folder watch was started for, from its trigger data; none
 * from data this server cannot read, which another version wrote.
 */
export const folderFilesOf = (data: string): Option.Option<RoutineFolderFiles> =>
  Option.map(decodeFolderRun(data), (run) => ({
    folder: run.folder,
    computer: run.computer,
    files: run.files.map((file) => ({ ...file })),
    more: run.more,
    found: run.found,
  }));
