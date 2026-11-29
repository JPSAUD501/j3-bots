// SPDX-License-Identifier: AGPL-3.0-or-later
import { type IntentResult, refusedWith } from "@j3-bots/client-runtime";
import type { DeviceId, Folder, FolderId, NewFolder } from "@j3-bots/contracts";
import { FolderIcon } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { useI18n } from "../app/context";
import type { DesktopFolders } from "../live/desktopFolders";
import { Section } from "./SettingsSection";
import { Button } from "./ui/button";
import { Confirm } from "./ui/confirm";
import { lineField } from "./ui/field";
import { SkeletonRows } from "./ui/skeleton";

/** Adding and removing the folders bots may watch. */
export interface FoldersIntents {
  readonly add: (folder: NewFolder) => Promise<IntentResult<Folder>>;
  readonly remove: (folderId: FolderId) => Promise<IntentResult>;
  /** In the desktop app, this computer's folders. Absent in a browser. */
  readonly desktop?: DesktopFolders;
}

type Problem = "exists" | "full" | "server-path" | "here" | "failed";

const PROBLEM_TEXT = {
  exists: "settings.folders.exists",
  full: "settings.folders.full",
  "server-path": "settings.folders.badServerPath",
  here: "settings.folders.badHere",
  failed: "settings.folders.failed",
} as const satisfies Record<Problem, string>;

/** Why an add was refused, in the words its place calls for. */
const problemOf = (result: IntentResult<Folder>, where: NewFolder["where"]): Problem | null => {
  if (result._tag === "done") return null;
  if (refusedWith(result, "folder-exists")) return "exists";
  if (refusedWith(result, "folders-full")) return "full";
  if (refusedWith(result, "folder-path")) return where === "server" ? "server-path" : "here";
  return "failed";
};

/**
 * Settings → Folders (decision 0130): the folders the person gave bots, each
 * with the computer it is on, and adding one. In the desktop app, the
 * system's picker and Downloads in one tap; where the server is elsewhere,
 * also a path on the server, which it checks. `thisDevice` is this window's
 * device, and `serverHere` whether the server runs on this computer.
 */
export function FoldersSection({
  folders,
  connected,
  thisDevice,
  serverHere,
  intents,
}: {
  readonly folders: ReadonlyArray<Folder> | null;
  readonly connected: boolean;
  readonly thisDevice: DeviceId | null;
  readonly serverHere: boolean;
  readonly intents: FoldersIntents;
}) {
  const { t } = useI18n();
  const { desktop } = intents;
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloads, setDownloads] = useState<string | null>(null);
  useEffect(() => {
    if (desktop === undefined) return;
    let current = true;
    void desktop.downloads().then((path) => {
      if (current) setDownloads(path);
    });
    return () => {
      current = false;
    };
  }, [desktop]);

  /** Whether `folder` is on the computer this window runs on. */
  const isHere = (folder: Folder): boolean =>
    folder.computer._tag === "server" ? serverHere : folder.computer.deviceId === thisDevice;
  const where = (folder: Folder): string =>
    isHere(folder)
      ? t("settings.folders.thisComputer")
      : folder.computer._tag === "server"
        ? t("settings.folders.server")
        : t("settings.folders.on", {
            computer: folder.computerName ?? t("settings.folders.other"),
          });

  const add = async (folder: NewFolder): Promise<boolean> => {
    setBusy(true);
    setProblem(null);
    const result = await intents.add(folder);
    setBusy(false);
    setProblem(problemOf(result, folder.where));
    return result._tag === "done";
  };

  const giveHere = async (request: "downloads" | "pick") => {
    if (desktop === undefined || busy || !connected) return;
    const given = await desktop.give(request);
    if (given === null) return setProblem("failed");
    if (given._tag === "cancelled") return;
    // The app keeps only what the server took: a folder it refused is forgotten again.
    if (!(await add({ where: "this-computer", path: given.path }))) {
      await desktop.forget(given.path);
    }
  };

  const hasDownloads =
    downloads !== null &&
    (folders ?? []).some((folder) => isHere(folder) && folder.path === downloads);

  return (
    <>
      <Section title={t("settings.folders.list")}>
        {folders === null ? (
          <SkeletonRows />
        ) : folders.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("settings.folders.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {folders.map((folder) => (
              <FolderRow
                key={folder.id}
                folder={folder}
                where={where(folder)}
                connected={connected}
                onRemove={async () => {
                  const result = await intents.remove(folder.id);
                  if (result._tag === "done" && desktop !== undefined && isHere(folder)) {
                    await desktop.forget(folder.path);
                  }
                  return result._tag === "done";
                }}
              />
            ))}
          </ul>
        )}
        {desktop !== undefined && (
          <div className="flex flex-wrap gap-2">
            {!hasDownloads && (
              <Button
                size="sm"
                variant="outline"
                aria-disabled={busy || !connected}
                onClick={() => void giveHere("downloads")}
              >
                {t("settings.folders.addDownloads")}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              aria-disabled={busy || !connected}
              onClick={() => void giveHere("pick")}
            >
              {t("settings.folders.pick")}
            </Button>
          </div>
        )}
      </Section>
      {!serverHere && (
        <ServerPath
          busy={busy}
          connected={connected}
          onAdd={(path) => add({ where: "server", path })}
        />
      )}
      <p role="alert" className="text-xs text-blocked empty:hidden">
        {problem !== null && t(PROBLEM_TEXT[problem])}
      </p>
    </>
  );
}

/** A folder, where it is and its path, and removing it once the person confirms. */
function FolderRow({
  folder,
  where,
  connected,
  onRemove,
}: {
  readonly folder: Folder;
  readonly where: string;
  readonly connected: boolean;
  readonly onRemove: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");
  const remove = () => {
    setState("pending");
    void onRemove().then((done) => setState(done ? "idle" : "failed"));
  };
  return (
    <li className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
      <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{folder.name}</span>
        <span className="truncate text-2xs text-muted-foreground" title={folder.path}>
          {where} · {folder.path}
        </span>
        <span role="alert" className="text-2xs text-blocked empty:hidden">
          {state === "failed" && t("settings.folders.remove.failed", { name: folder.name })}
        </span>
      </span>
      <Confirm
        trigger={
          <Button
            size="sm"
            variant="destructive-outline"
            aria-disabled={state === "pending" || !connected}
          />
        }
        busy={state === "pending"}
        title={t("settings.folders.remove.title", { name: folder.name })}
        body={t("settings.folders.remove.body")}
        cancel={t("settings.folders.remove.cancel")}
        confirm={t("settings.folders.remove")}
        onConfirm={remove}
      >
        {t("settings.folders.remove")}
      </Confirm>
    </li>
  );
}

/** A folder on the server, by the path the person types, which the server checks. */
function ServerPath({
  busy,
  connected,
  onAdd,
}: {
  readonly busy: boolean;
  readonly connected: boolean;
  readonly onAdd: (path: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const id = useId();
  const [path, setPath] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const typed = path.trim();
    if (typed === "" || busy || !connected) return;
    void onAdd(typed).then((done) => {
      if (done) setPath("");
    });
  };
  return (
    <Section title={t("settings.folders.serverPath")}>
      <form onSubmit={submit} className="flex flex-col gap-1">
        <div className="flex gap-2">
          <input
            id={id}
            value={path}
            onChange={(event) => setPath(event.currentTarget.value)}
            aria-label={t("settings.folders.serverPath")}
            spellCheck={false}
            autoComplete="off"
            className={`${lineField} min-w-0 flex-1 font-mono`}
          />
          <Button type="submit" size="sm" aria-disabled={busy || !connected || path.trim() === ""}>
            {t("settings.folders.add")}
          </Button>
        </div>
        <p className="text-2xs text-pretty text-muted-foreground">
          {t("settings.folders.serverPath.hint")}
        </p>
      </form>
    </Section>
  );
}
