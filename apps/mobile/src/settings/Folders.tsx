// SPDX-License-Identifier: AGPL-3.0-or-later
import { refusedWith } from "@j3-bots/client-runtime";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import type { Folder } from "@j3-bots/contracts";
import { useState } from "react";
import { View } from "react-native";
import { Problem, Quiet, Section, SkeletonRows, TextField } from "../components/form.tsx";
import { useConfirm } from "../confirm.tsx";
import { useI18n } from "../i18n.ts";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";

/**
 * Settings → Folders (decision 0130): the folders the person gave bots, each
 * with the computer it is on, removing one, and adding a folder on the
 * server by its path. A phone has no folder of its own to give: a folder on
 * a computer is added from that computer's desktop app.
 */
export function FoldersSection(props: { readonly connected: boolean }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const folders = useReadable(client.folders.state);
  return (
    <>
      <Section open title={t("settings.folders.list")}>
        {folders._tag !== "ready" ? (
          <SkeletonRows />
        ) : folders.value.length === 0 ? (
          <Quiet>{t("settings.folders.empty")}</Quiet>
        ) : (
          folders.value.map((folder) => (
            <FolderRow key={folder.id} folder={folder} connected={props.connected} />
          ))
        )}
      </Section>
      <ServerPath connected={props.connected} />
    </>
  );
}

/** A folder, where it is and its path, and removing it once the person confirms. */
function FolderRow(props: { readonly folder: Folder; readonly connected: boolean }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const confirm = useConfirm();
  const { folder } = props;
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");
  const remove = () => {
    setState("pending");
    void client.folders
      .remove(folder.id)
      .then((result) => setState(result._tag === "done" ? "idle" : "failed"));
  };
  const where =
    folder.computer._tag === "server"
      ? t("settings.folders.server")
      : t("settings.folders.on", { computer: folder.computerName ?? t("settings.folders.other") });
  return (
    <View className="flex-row items-center gap-3 rounded-md border border-border px-3 py-2">
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-base text-foreground">
          {folder.name}
        </Text>
        <Text numberOfLines={2} className="text-xs text-muted-foreground">
          {where} · {folder.path}
        </Text>
        <Problem>
          {state === "failed" ? t("settings.folders.remove.failed", { name: folder.name }) : null}
        </Problem>
      </View>
      <Button
        variant="destructive"
        label={t("settings.folders.remove")}
        disabled={state === "pending" || !props.connected}
        onPress={() =>
          confirm({
            title: t("settings.folders.remove.title", { name: folder.name }),
            body: t("settings.folders.remove.body"),
            cancel: t("settings.folders.remove.cancel"),
            confirm: t("settings.folders.remove"),
            onConfirm: remove,
          })
        }
      />
    </View>
  );
}

type Problem = "exists" | "full" | "path" | "failed";

const PROBLEM_TEXT = {
  exists: "settings.folders.exists",
  full: "settings.folders.full",
  path: "settings.folders.badServerPath",
  failed: "settings.folders.failed",
} as const satisfies Record<Problem, string>;

/** A folder on the server, by the path the person types, which the server checks. */
function ServerPath(props: { readonly connected: boolean }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const typed = path.trim();
  const add = () => {
    if (typed === "" || busy || !props.connected) return;
    setBusy(true);
    setProblem(null);
    void client.folders.add({ where: "server", path: typed }).then((result) => {
      setBusy(false);
      if (result._tag === "done") return setPath("");
      setProblem(
        refusedWith(result, "folder-exists")
          ? "exists"
          : refusedWith(result, "folders-full")
            ? "full"
            : refusedWith(result, "folder-path")
              ? "path"
              : "failed",
      );
    });
  };
  return (
    <Section open title={t("settings.folders.serverPath")}>
      <TextField
        label={t("settings.folders.serverPath")}
        value={path}
        onChange={setPath}
        hint={t("settings.folders.serverPath.hint")}
        error={problem === null ? null : t(PROBLEM_TEXT[problem])}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <View className="items-start">
        <Button
          label={t("settings.folders.add")}
          disabled={busy || !props.connected || typed === ""}
          onPress={add}
        />
      </View>
    </Section>
  );
}
