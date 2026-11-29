// SPDX-License-Identifier: AGPL-3.0-or-later
/** The folders the sample server gives bots, and the person's changes to them. Development only. */
import type { IntentResult } from "@j3-bots/client-runtime";
import { Conflict, DeviceId, type Folder, FolderId, Invalid } from "@j3-bots/contracts";
import type { FoldersIntents } from "../components/FolderSettings";
import { SAMPLE_NOW } from "./sample";

export const sampleFolders: ReadonlyArray<Folder> = [
  {
    id: FolderId.make("downloads"),
    name: "Downloads",
    computer: { _tag: "device", deviceId: DeviceId.make("laptop") },
    computerName: "Firefox on Linux",
    path: "/home/person/Downloads",
    addedAt: SAMPLE_NOW,
  },
  {
    id: FolderId.make("scans"),
    name: "scans",
    computer: { _tag: "server" },
    computerName: null,
    path: "/srv/scans",
    addedAt: SAMPLE_NOW,
  },
];

let added = 0;

/** The sample server's folder intents over the list `get` reads and `set` replaces. */
export const sampleFoldersIntents = ({
  get,
  set,
}: {
  readonly get: () => ReadonlyArray<Folder>;
  readonly set: (folders: ReadonlyArray<Folder>) => void;
}): FoldersIntents => ({
  add: (folder) => {
    const folders = get();
    const refused = (error: Conflict | Invalid): Promise<IntentResult<Folder>> =>
      Promise.resolve({ _tag: "failed", failure: { _tag: "refused", error } });
    if (!folder.path.startsWith("/")) return refused(new Invalid({ reason: "folder-path" }));
    if (folders.some((other) => other.computer._tag === "server" && other.path === folder.path)) {
      return refused(new Conflict({ reason: "folder-exists" }));
    }
    const name =
      folder.path
        .split("/")
        .filter((part) => part !== "")
        .at(-1) ?? folder.path;
    const given: Folder = {
      id: FolderId.make(`sample-folder-${++added}`),
      name,
      computer: { _tag: "server" },
      computerName: null,
      path: folder.path,
      addedAt: SAMPLE_NOW,
    };
    set([...folders, given]);
    return Promise.resolve({ _tag: "done", value: given });
  },
  remove: (folderId) => {
    set(get().filter((folder) => folder.id !== folderId));
    return Promise.resolve({ _tag: "done", value: undefined });
  },
});
