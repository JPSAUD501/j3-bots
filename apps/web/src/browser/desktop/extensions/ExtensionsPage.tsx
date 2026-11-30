// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopExtension } from "@j3-bots/desktop-bridge/extensions";
import { PuzzleIcon } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm";
import { Switch } from "../../../components/ui/switch";
import { useDesktopExtensions } from "../../../live/desktopExtensions";
import type { InternalPageProps } from "../internal/InternalPage";
import { useExtensionWords } from "./words";

// The extensions of the shared tabs, each with what it can reach, to turn
// on or off, show in the toolbar, or open the options of. One the person
// loaded from a folder can be read again from it, or removed.

export function ExtensionsPage({ extensions: bridge, command }: InternalPageProps) {
  const { t } = useI18n();
  const extensions = useDesktopExtensions(bridge);
  const runs = extensions?.unavailable === null;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5 p-6">
        <header className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h1 className="text-xl font-semibold">{t("desktopBrowser.extensions")}</h1>
            <p className="text-sm text-muted-foreground">
              {t("desktopBrowser.extensions.description")}
            </p>
          </div>
          {runs && (
            <Button size="sm" onClick={() => command({ _tag: "loadUnpacked" })}>
              {t("desktopBrowser.extensions.loadUnpacked")}
            </Button>
          )}
        </header>
        {extensions?.unavailable === "no-sandbox" && (
          <p className="rounded-lg bg-muted p-3 text-sm">
            {t("desktopBrowser.extensions.noSandbox")}
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {(extensions?.extensions ?? []).map((extension) => (
            <Extension key={extension.id} extension={extension} runs={runs} command={command} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function Extension({
  extension,
  runs,
  command,
}: {
  readonly extension: DesktopExtension;
  readonly runs: boolean;
  readonly command: InternalPageProps["command"];
}) {
  const { t } = useI18n();
  const words = useExtensionWords();
  const id = useId();
  const [removing, setRemoving] = useState(false);
  const asks = words.asks(extension);
  const missing = words.missing(extension);
  const { source } = extension;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <div className="flex items-start gap-3">
        {extension.icon === null ? (
          <PuzzleIcon aria-hidden className="mt-0.5 size-8 shrink-0 text-muted-foreground" />
        ) : (
          <img alt="" src={extension.icon} className="mt-0.5 size-8 shrink-0" />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={`${id}-name`} className="truncate font-medium">
            {extension.name}{" "}
            <span className="font-normal text-muted-foreground">{extension.version}</span>
          </h2>
          {extension.description !== "" && (
            <p className="text-muted-foreground">{extension.description}</p>
          )}
          <p className="truncate text-xs text-muted-foreground">
            {source._tag === "bundled"
              ? t("desktopBrowser.extensions.bundled")
              : t("desktopBrowser.extensions.unpacked", { path: source.path })}
          </p>
        </div>
        <Switch
          checked={extension.on}
          readOnly={!runs}
          aria-labelledby={`${id}-name`}
          onCheckedChange={(on) => command({ _tag: "setExtension", extension: extension.id, on })}
        />
      </div>
      {extension.failed !== null && extension.on && (
        <p className="text-blocked">
          {t("desktopBrowser.extensions.failed", { reason: extension.failed })}
        </p>
      )}
      <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
        <p>{words.sites(extension)}</p>
        {asks !== null && <p>{asks}</p>}
        {missing !== null && <p>{missing}</p>}
      </div>
      <div className="-mx-1 flex flex-wrap items-center gap-1">
        <label className="flex h-8 items-center gap-2 px-1 text-xs">
          <Switch
            checked={extension.pinned}
            readOnly={!runs}
            onCheckedChange={(pinned) =>
              command({ _tag: "pinExtension", extension: extension.id, pinned })
            }
          />
          {t("desktopBrowser.extensions.pinned")}
        </label>
        <span className="flex-1" />
        {extension.options && (
          <Button
            size="sm"
            variant="ghost"
            disabled={!extension.running}
            onClick={() => command({ _tag: "extensionOptions", extension: extension.id })}
          >
            {t("desktopBrowser.extensions.options")}
          </Button>
        )}
        {source._tag === "unpacked" && (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={!runs}
              onClick={() => command({ _tag: "reloadExtension", extension: extension.id })}
            >
              {t("desktopBrowser.extensions.reload")}
            </Button>
            <Button size="sm" variant="destructive-outline" onClick={() => setRemoving(true)}>
              {t("desktopBrowser.extensions.remove")}
            </Button>
            <ConfirmDialog
              open={removing}
              onOpenChange={setRemoving}
              title={t("desktopBrowser.extensions.remove.title", { name: extension.name })}
              body={t("desktopBrowser.extensions.remove.detail")}
              cancel={t("desktopBrowser.extensions.cancel")}
              confirm={t("desktopBrowser.extensions.remove")}
              onConfirm={() => command({ _tag: "removeExtension", extension: extension.id })}
            />
          </>
        )}
      </div>
    </li>
  );
}
