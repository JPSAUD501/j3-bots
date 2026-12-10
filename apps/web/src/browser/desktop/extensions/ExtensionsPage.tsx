// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type {
  DesktopExtension,
  DesktopExtensions,
  ExtensionAddFailure,
  ExtensionWithdrawal,
} from "@j3-bots/desktop-bridge/extensions";
import type { KeyWith } from "@j3-bots/i18n";
import { ChevronRightIcon, PuzzleIcon } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useI18n } from "../../../app/context";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm";
import { lineField } from "../../../components/ui/field";
import { Switch } from "../../../components/ui/switch";
import { useDesktopExtensions } from "../../../live/desktopExtensions";
import type { InternalPageProps } from "../internal/InternalPage";
import { ExtensionShortcuts } from "./ExtensionShortcuts";
import { useExtensionWords } from "./words";
import { Icon } from "../../../components/ui/icon";
import { ExtensionErrors } from "./ExtensionErrors";
import { ExtensionDetails } from "./ExtensionDetails";
import { SitePermissions } from "./SitePermissions";

// The extensions of the shared tabs, each with what it can reach, to turn
// on or off, show in the toolbar, or open the options of. More come from the
// Chrome Web Store, by its own button or by a link or id pasted here (decision
// 0129); one from the store, or loaded from a folder, can be removed. Their
// keyboard shortcuts have a view of their own (decision 0179), as do each
// one's details, with its site access, and the sites no extension may
// reach (decision 0180).

const STORE = "https://chromewebstore.google.com";

/** A newer version of an extension from the store, as its source names it. */
type StoreUpdate = NonNullable<Extract<DesktopExtension["source"], { _tag: "store" }>["update"]>;

export function ExtensionsPage({ extensions: bridge, tab, command }: InternalPageProps) {
  const { t } = useI18n();
  const extensions = useDesktopExtensions(bridge);
  const runs = extensions?.unavailable === null;
  /** The extension whose errors the page shows in place of the list, as Chrome's does. */
  const [errorsOf, setErrorsOf] = useState<BrowserExtensionId | null>(null);
  const [detailsOf, setDetailsOf] = useState<BrowserExtensionId | null>(null);
  const [view, setView] = useState<"list" | "shortcuts" | "sitePermissions">("list");
  const showing = extensions?.extensions.find((each) => each.id === errorsOf);
  const details = extensions?.extensions.find((each) => each.id === detailsOf);
  if (showing !== undefined)
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-2xl p-6">
          <ExtensionErrors
            extension={showing}
            bridge={bridge}
            command={command}
            onBack={() => setErrorsOf(null)}
          />
        </div>
      </div>
    );
  if (details !== undefined)
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-2xl p-6">
          <ExtensionDetails
            extension={details}
            runs={runs}
            command={command}
            onBack={() => setDetailsOf(null)}
          />
        </div>
      </div>
    );
  if (runs && view === "shortcuts")
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-2xl p-6">
          <ExtensionShortcuts
            extensions={extensions.extensions}
            command={command}
            onBack={() => setView("list")}
          />
        </div>
      </div>
    );
  if (runs && view === "sitePermissions")
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-2xl p-6">
          <SitePermissions
            blocked={extensions.blockedSites}
            command={command}
            onBack={() => setView("list")}
          />
        </div>
      </div>
    );
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5 p-6">
        <header className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="display-type me-auto text-xl">{t("desktopBrowser.extensions")}</h1>
            {runs && (
              <Button size="sm" onClick={() => command({ _tag: "loadUnpacked" })}>
                {t("desktopBrowser.extensions.loadUnpacked")}
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {t("desktopBrowser.extensions.description")}
          </p>
          {/* The views for every extension at once, each with its way back. */}
          {runs && (
            <div className="-ms-3 mt-1 flex flex-wrap gap-1">
              <ViewButton onClick={() => setView("sitePermissions")}>
                {t("desktopBrowser.extensions.sitePermissions")}
              </ViewButton>
              <ViewButton onClick={() => setView("shortcuts")}>
                {t("desktopBrowser.extensions.shortcuts")}
              </ViewButton>
            </div>
          )}
        </header>
        {extensions?.unavailable === "no-sandbox" && (
          <p className="rounded-lg bg-muted p-3 text-sm">
            {t("desktopBrowser.extensions.noSandbox")}
          </p>
        )}
        {runs && (
          <FromStore
            adding={extensions.adding}
            command={command}
            onStore={() => command({ _tag: "go", tab: tab.ref, input: STORE })}
          />
        )}
        <ul className="flex flex-col gap-3">
          {(extensions?.extensions ?? []).map((extension) => (
            <Extension
              key={extension.id}
              extension={extension}
              runs={runs}
              command={command}
              onErrors={() => setErrorsOf(extension.id)}
              onDetails={() => setDetailsOf(extension.id)}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Opens a view of the page in place of the list. */
function ViewButton({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Button size="sm" variant="ghost" className="gap-1 pe-2" onClick={onClick}>
      {children}
      <Icon icon={ChevronRightIcon} className="text-muted-foreground rtl:-scale-x-100" />
    </Button>
  );
}

function Extension({
  extension,
  runs,
  command,
  onErrors,
  onDetails,
}: {
  readonly extension: DesktopExtension;
  readonly runs: boolean;
  readonly command: InternalPageProps["command"];
  /** Shows its errors in place of the list. */
  readonly onErrors: () => void;
  /** Shows its details, with its site access, in place of the list. */
  readonly onDetails: () => void;
}) {
  const { t, plural } = useI18n();
  const words = useExtensionWords();
  const id = useId();
  const [removing, setRemoving] = useState(false);
  const asks = words.asks(extension);
  const missing = words.missing(extension);
  const { source } = extension;
  const withdrawn = source._tag === "store" ? source.withdrawn : null;
  const update = source._tag === "store" ? source.update : null;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <div className="flex items-start gap-3">
        {extension.icon === null ? (
          <Icon icon={PuzzleIcon} size="2xl" className="mt-0.5 text-muted-foreground" />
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
              : source._tag === "store"
                ? t("desktopBrowser.extensions.store")
                : t("desktopBrowser.extensions.unpacked", { path: source.path })}
          </p>
        </div>
        <Switch
          checked={extension.on && withdrawn === null}
          readOnly={!runs || withdrawn !== null}
          aria-labelledby={`${id}-name`}
          onCheckedChange={(on) => command({ _tag: "setExtension", extension: extension.id, on })}
        />
      </div>
      {withdrawn !== null && <p className="text-blocked">{t(WITHDRAWALS[withdrawn])}</p>}
      {update !== null && <Update extension={extension} update={update} command={command} />}
      {extension.failed !== null && extension.on && withdrawn === null && (
        <p className="text-blocked">
          {t("desktopBrowser.extensions.failed", { reason: extension.failed })}
        </p>
      )}
      <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
        <p>
          {words.sites(
            // The sites the person narrowed it to, of those it asks for (decision 0180).
            extension.siteAccess._tag === "specific" && extension.hosts.length > 0
              ? { ...extension, hosts: extension.siteAccess.sites }
              : extension,
          )}
        </p>
        {asks !== null && <p>{asks}</p>}
        {missing.map((sentence) => (
          <p key={sentence}>{sentence}</p>
        ))}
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
        <Button size="sm" variant="ghost" onClick={onDetails}>
          {t("desktopBrowser.extensions.details")}
        </Button>
        {extension.errors > 0 && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={plural("desktopBrowser.extensions.errors.count", extension.errors)}
            onClick={onErrors}
          >
            {t("desktopBrowser.extensions.errors")}
            <span className="rounded-full bg-blocked-surface px-1.5 text-xs tabular-nums text-blocked">
              {extension.errors}
            </span>
          </Button>
        )}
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
          <Button
            size="sm"
            variant="ghost"
            disabled={!runs}
            onClick={() => command({ _tag: "reloadExtension", extension: extension.id })}
          >
            {t("desktopBrowser.extensions.reload")}
          </Button>
        )}
        {source._tag !== "bundled" && (
          <>
            <Button size="sm" variant="destructive-outline" onClick={() => setRemoving(true)}>
              {t("desktopBrowser.extensions.remove")}
            </Button>
            <ConfirmDialog
              open={removing}
              onOpenChange={setRemoving}
              title={t("desktopBrowser.extensions.remove.title", { name: extension.name })}
              body={t(
                source._tag === "store"
                  ? "desktopBrowser.extensions.remove.store"
                  : "desktopBrowser.extensions.remove.detail",
              )}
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

/** Adds an extension from the Chrome Web Store by its link or id, or goes to the store. */
function FromStore({
  adding,
  command,
  onStore,
}: {
  readonly adding: DesktopExtensions["adding"];
  readonly command: InternalPageProps["command"];
  readonly onStore: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [from, setFrom] = useState("");
  const fetching = adding?._tag === "fetching";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (from.trim() === "" || fetching) return;
    command({ _tag: "addExtension", from: from.trim().slice(0, 2048) });
  };
  return (
    <form className="flex flex-col gap-1.5 text-sm" onSubmit={submit}>
      <label htmlFor={id} className="font-medium">
        {t("desktopBrowser.extensions.store.add")}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          placeholder={t("desktopBrowser.extensions.store.placeholder")}
          aria-invalid={adding?._tag === "failed" || undefined}
          className={cn(lineField, "min-w-0 flex-1 px-3")}
          spellCheck={false}
          autoComplete="off"
        />
        <Button type="submit" disabled={from.trim() === "" || fetching}>
          {fetching
            ? t("desktopBrowser.extensions.store.fetching")
            : t("desktopBrowser.extensions.store.submit")}
        </Button>
      </div>
      <p aria-live="polite" className="text-xs text-muted-foreground">
        {adding?._tag === "failed" ? (
          <span className="text-blocked">{t(FAILURES[adding.reason])}</span>
        ) : (
          <>
            {t("desktopBrowser.extensions.store.or")}{" "}
            <button
              type="button"
              className="text-foreground underline underline-offset-2"
              onClick={onStore}
            >
              {t("desktopBrowser.extensions.store.open")}
            </button>
          </>
        )}
      </p>
    </form>
  );
}

/** Why an extension could not be added from the store, in the person's words. */
const FAILURES: Readonly<Record<ExtensionAddFailure, KeyWith>> = {
  notStore: "desktopBrowser.extensions.store.notStore",
  unknown: "desktopBrowser.extensions.store.unknown",
  withdrawn: "desktopBrowser.extensions.store.withdrawn",
  unreachable: "desktopBrowser.extensions.store.unreachable",
  package: "desktopBrowser.extensions.store.package",
  installed: "desktopBrowser.extensions.store.installed",
};

/** Why Google withdrew an extension, as the page says it. */
const WITHDRAWALS: Readonly<Record<ExtensionWithdrawal, KeyWith>> = {
  malware: "desktopBrowser.extensions.withdrawn.malware",
  policy: "desktopBrowser.extensions.withdrawn.policy",
  unwanted: "desktopBrowser.extensions.withdrawn.unwanted",
};

/** A newer version from the store that asks for more than this one, waiting for the person's yes. */
function Update({
  extension,
  update,
  command,
}: {
  readonly extension: DesktopExtension;
  readonly update: StoreUpdate;
  readonly command: InternalPageProps["command"];
}) {
  const { t } = useI18n();
  const words = useExtensionWords();
  const asks = words.asks(update);
  return (
    <div className="flex items-start gap-3 rounded-md bg-muted p-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p>{t("desktopBrowser.extensions.update", { version: update.version })}</p>
        <p className="text-xs text-muted-foreground">
          {update.hosts.length > 0 && words.sites(update)}
          {update.hosts.length > 0 && asks !== null && " · "}
          {asks}
        </p>
      </div>
      <Button
        size="sm"
        onClick={() => command({ _tag: "updateExtension", extension: extension.id })}
      >
        {t("desktopBrowser.extensions.update.install")}
      </Button>
    </div>
  );
}
