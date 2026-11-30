// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import type { BotAppId, BotAppSummary, BotAppVersion, BotId } from "@j3-bots/contracts";
import {
  AppWindowIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  HistoryIcon,
  PinIcon,
  PinOffIcon,
  Trash2Icon,
} from "lucide-react";
import { useRender } from "@base-ui/react/use-render";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { useBots, useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { FaceOf } from "../avatar/TeamAvatars";
import { Button } from "../ui/button";
import { ConfirmDialog } from "../ui/confirm";
import { alertDialog, dialogBackdrop, dialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import type { AppsPlace, BotAppAccess } from "./access";
import { BotAppBlock } from "./BotAppCard";
import { AppTile } from "./parts";

// Every bot app the person has, by the bot that made each, and one app on
// its own screen (decision 0131). An app is the person's: they pin it,
// archive it, go back to an earlier version, or delete it.

/**
 * The Apps screen, in place of a conversation: the list, or one app on its
 * own with its versions open on request. `apps` is null until the library loads.
 */
export function AppsScreen({
  place,
  apps,
  access,
  appLink,
  onBack,
}: {
  readonly place: AppsPlace;
  readonly apps: ReadonlyArray<BotAppSummary> | null;
  readonly access: BotAppAccess;
  /** The element a row renders as: a router link to the app's screen. */
  readonly appLink: (appId: BotAppId) => ReactElement;
  /** Phones only: back to the roster. */
  readonly onBack: () => void;
}) {
  if (place._tag === "list") {
    return <AppsList apps={apps} access={access} appLink={appLink} onBack={onBack} />;
  }
  const app = apps?.find((each) => each.id === place.appId) ?? null;
  return (
    <AppScreen
      appId={place.appId}
      app={app}
      loading={apps === null}
      versions={place.versions}
      access={access}
    />
  );
}

/** The header of the Apps screen: its title, and on a phone the way back. */
function ScreenHeader({
  title,
  backLabel,
  onBack,
  children,
}: {
  readonly title: string;
  readonly backLabel: string;
  readonly onBack: () => void;
  readonly children?: ReactElement | null;
}) {
  return (
    <header className="window-row flex h-14 shrink-0 items-center gap-1 border-b border-border window-px-2 @tablet:window-px-3">
      <Button variant="ghost" size="icon" onClick={onBack} aria-label={backLabel}>
        <ChevronLeftIcon />
      </Button>
      <h2 className="min-w-0 flex-1 truncate px-1.5 text-sm font-medium">{title}</h2>
      {children}
    </header>
  );
}

/** A maker's apps, or the archived ones, under one heading. */
interface AppGroup {
  readonly key: string;
  /** The maker, for its face; null for the archived group. */
  readonly botId: BotId | null;
  readonly apps: ReadonlyArray<BotAppSummary>;
}

/**
 * The apps in use by the bot that made each, in the library's order (most
 * recently published first), so the maker of the latest comes first; the
 * archived ones after, together.
 */
const groupsOf = (apps: ReadonlyArray<BotAppSummary>): ReadonlyArray<AppGroup> => {
  const makers = new Map<BotId, Array<BotAppSummary>>();
  for (const app of apps) {
    if (app.archived) continue;
    const list = makers.get(app.madeBy) ?? [];
    list.push(app);
    makers.set(app.madeBy, list);
  }
  const groups: Array<AppGroup> = [...makers].map(([botId, list]) => ({
    key: botId,
    botId,
    apps: list,
  }));
  const archived = apps.filter((app) => app.archived);
  return archived.length === 0
    ? groups
    : [...groups, { key: "archived", botId: null, apps: archived }];
};

function AppsList({
  apps,
  access,
  appLink,
  onBack,
}: {
  readonly apps: ReadonlyArray<BotAppSummary> | null;
  readonly access: BotAppAccess;
  readonly appLink: (appId: BotAppId) => ReactElement;
  readonly onBack: () => void;
}) {
  const { t } = useI18n();
  const [deleting, setDeleting] = useState<BotAppSummary | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const groups = apps === null ? [] : groupsOf(apps);
  return (
    <section aria-label={t("apps.title")} className="flex min-h-0 flex-1 flex-col">
      <div className="@tablet:hidden">
        <ScreenHeader title={t("apps.title")} backLabel={t("conversation.back")} onBack={onBack} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-1 px-4 py-6 @tablet:px-8 @tablet:py-10">
          <h1 className="display-type hidden text-3xl @tablet:block">{t("apps.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("apps.lead")}</p>
          {apps === null ? (
            <p role="status" className="py-8 text-sm text-muted-foreground">
              {t("apps.loading")}
            </p>
          ) : apps.length === 0 ? (
            <p className="py-8 text-sm text-muted-foreground">{t("apps.empty")}</p>
          ) : (
            groups.map((group) =>
              group.botId === null ? (
                <section key={group.key} aria-label={t("apps.archivedGroup")} className="mt-5">
                  <button
                    type="button"
                    aria-expanded={archivedOpen}
                    onClick={() => setArchivedOpen(!archivedOpen)}
                    className="flex cursor-pointer items-center gap-1.5 rounded-sm py-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {archivedOpen ? (
                      <ChevronDownIcon aria-hidden className="size-3.5" />
                    ) : (
                      <ChevronRightIcon aria-hidden className="size-3.5" />
                    )}
                    {t("apps.archivedGroup")} · {group.apps.length}
                  </button>
                  {archivedOpen && (
                    <AppRows
                      apps={group.apps}
                      access={access}
                      appLink={appLink}
                      onDelete={setDeleting}
                    />
                  )}
                </section>
              ) : (
                <MakerGroup key={group.key} botId={group.botId}>
                  <AppRows
                    apps={group.apps}
                    access={access}
                    appLink={appLink}
                    onDelete={setDeleting}
                  />
                </MakerGroup>
              ),
            )
          )}
        </div>
      </div>
      <DeleteAppDialog app={deleting} access={access} onClose={() => setDeleting(null)} />
    </section>
  );
}

/** One maker's apps, under its face and name; a deleted bot's under the words for one. */
function MakerGroup({
  botId,
  children,
}: {
  readonly botId: BotId;
  readonly children: ReactElement;
}) {
  const { t } = useI18n();
  const name = useBots().get(botId)?.profile.name ?? t("bot.unknown");
  return (
    <section aria-label={name} className="mt-5">
      <h3 className="flex items-center gap-2 py-1 text-xs font-medium text-muted-foreground">
        <FaceOf botId={botId} size={18} />
        {name}
      </h3>
      {children}
    </section>
  );
}

function AppRows({
  apps,
  access,
  appLink,
  onDelete,
}: {
  readonly apps: ReadonlyArray<BotAppSummary>;
  readonly access: BotAppAccess;
  readonly appLink: (appId: BotAppId) => ReactElement;
  readonly onDelete: (app: BotAppSummary) => void;
}) {
  return (
    <ul className="flex flex-col">
      {apps.map((app) => (
        <AppRow key={app.id} app={app} access={access} link={appLink(app.id)} onDelete={onDelete} />
      ))}
    </ul>
  );
}

/** An app: its mark, name and version, whether it is pinned, and its menu. The row opens it. */
function AppRow({
  app,
  access,
  link,
  onDelete,
}: {
  readonly app: BotAppSummary;
  readonly access: BotAppAccess;
  readonly link: ReactElement;
  readonly onDelete: (app: BotAppSummary) => void;
}) {
  const { t } = useI18n();
  return (
    <li className="group/row relative flex items-center rounded-lg hover:bg-row-hover">
      <AppRowLink link={link}>
        <AppTile app={app} size={36} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{app.name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {t("apps.version", { version: app.version })}
            {app.pinned && <> · {t("apps.pinned")}</>}
          </span>
        </span>
      </AppRowLink>
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={t("apps.menu", { name: app.name })}
              className="absolute end-2"
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup side="bottom" align="end">
          <AppMenuRows app={app} access={access} onDelete={() => onDelete(app)} />
        </MenuPopup>
      </Menu>
    </li>
  );
}

/** The row's link, taking the whole row but its menu button. */
function AppRowLink({
  link,
  children,
}: {
  readonly link: ReactElement;
  readonly children: ReactNode;
}) {
  return useRender({
    defaultTagName: "a",
    render: link,
    props: {
      className:
        "flex min-w-0 flex-1 items-center gap-3 rounded-lg py-2 ps-2 pe-12 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
      children,
    },
  });
}

/** What the person can do with an app, in its menu on the Apps page and over its own screen. */
export function AppMenuRows({
  app,
  access,
  onDelete,
}: {
  readonly app: BotAppSummary;
  readonly access: BotAppAccess;
  readonly onDelete: () => void;
}) {
  const { t } = useI18n();
  const openWindow = access.openWindow;
  return (
    <>
      {openWindow !== null && (
        <MenuItem icon={<AppWindowIcon />} onClick={() => openWindow(app.id)}>
          {t("apps.openWindow")}
        </MenuItem>
      )}
      {!app.archived && (
        <MenuItem
          icon={app.pinned ? <PinOffIcon /> : <PinIcon />}
          onClick={() => void access.update(app.id, { pinned: !app.pinned })}
        >
          {app.pinned ? t("apps.unpin") : t("apps.pin")}
        </MenuItem>
      )}
      <MenuItem
        icon={<HistoryIcon />}
        onClick={() => access.show({ _tag: "app", appId: app.id, versions: true })}
      >
        {t("apps.versions")}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        icon={app.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
        onClick={() => void access.update(app.id, { archived: !app.archived })}
      >
        {app.archived ? t("apps.unarchive") : t("apps.archive")}
      </MenuItem>
      <MenuItem icon={<Trash2Icon />} destructive onClick={onDelete}>
        {t("apps.delete")}
      </MenuItem>
    </>
  );
}

/**
 * Asks before an app is deleted, saying what goes with it, and offers to
 * archive it instead, which only puts it out of the way.
 */
export function DeleteAppDialog({
  app,
  access,
  onClose,
  onDeleted,
}: {
  /** The app asked about; null while the dialog is closed. */
  readonly app: BotAppSummary | null;
  readonly access: BotAppAccess;
  readonly onClose: () => void;
  readonly onDeleted?: () => void;
}) {
  const { t } = useI18n();
  // Kept while the dialog closes, so its words do not empty as it goes.
  const [shown, setShown] = useState(app);
  if (app !== null && app !== shown) setShown(app);
  return (
    <AlertDialog.Root
      open={app !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup className={cn(alertDialog, "z-50 max-w-md gap-2 p-5")}>
          {shown !== null && (
            <>
              <AlertDialog.Title className={dialogTitle}>
                {t("apps.delete.title", { name: shown.name })}
              </AlertDialog.Title>
              <AlertDialog.Description className="text-sm text-muted-foreground">
                {t("apps.delete.body")}
              </AlertDialog.Description>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                {!shown.archived && (
                  <AlertDialog.Close
                    render={<Button />}
                    onClick={() => void access.update(shown.id, { archived: true })}
                  >
                    {t("apps.archive")}
                  </AlertDialog.Close>
                )}
                <AlertDialog.Close render={<Button />}>{t("apps.delete.cancel")}</AlertDialog.Close>
                <AlertDialog.Close
                  render={<Button variant="destructive" />}
                  onClick={() =>
                    void access.remove(shown.id).then((removed) => {
                      if (removed) onDeleted?.();
                    })
                  }
                >
                  {t("apps.delete.confirm")}
                </AlertDialog.Close>
              </div>
            </>
          )}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/** One app on its own screen, with its menu over it; its versions open over it on request. */
function AppScreen({
  appId,
  app,
  loading,
  versions,
  access,
}: {
  readonly appId: BotAppId;
  /** Null while the library loads, and once the app is gone. */
  readonly app: BotAppSummary | null;
  readonly loading: boolean;
  readonly versions: boolean;
  readonly access: BotAppAccess;
}) {
  const { t } = useI18n();
  const [deleting, setDeleting] = useState<BotAppSummary | null>(null);
  const back = () => access.show({ _tag: "list" });
  return (
    <section aria-label={app?.name ?? t("apps.title")} className="flex min-h-0 flex-1 flex-col">
      <ScreenHeader title={app?.name ?? t("apps.title")} backLabel={t("apps.back")} onBack={back}>
        {app === null ? null : (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost-muted"
                  size="icon"
                  aria-label={t("apps.menu", { name: app.name })}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup side="bottom" align="end">
              <AppMenuRows app={app} access={access} onDelete={() => setDeleting(app)} />
            </MenuPopup>
          </Menu>
        )}
      </ScreenHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {app !== null ? (
          <div className="mx-auto flex max-w-3xl flex-col py-0 @tablet:px-6 @tablet:py-6">
            <BotAppBlock
              key={app.id}
              app={{ appId: app.id, name: app.name, icon: app.icon }}
              madeBy={app.madeBy}
              access={access}
              place="screen"
            />
          </div>
        ) : (
          <p role="status" className="px-4 py-10 text-center text-sm text-muted-foreground">
            {loading ? t("apps.loading") : t("apps.notFound")}
          </p>
        )}
      </div>
      {app !== null && (
        <VersionsDialog
          app={app}
          open={versions}
          access={access}
          onClose={() => access.show({ _tag: "app", appId, versions: false })}
        />
      )}
      <DeleteAppDialog
        app={deleting}
        access={access}
        onClose={() => setDeleting(null)}
        onDeleted={back}
      />
    </section>
  );
}

type Versions =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly versions: ReadonlyArray<BotAppVersion> }
  | { readonly _tag: "failed" };

/**
 * The versions the server keeps of an app, newest first, each with what its
 * bot wrote about it. Restoring one asks first, and says when the data goes
 * back with it, losing what changed since.
 */
function VersionsDialog({
  app,
  open,
  access,
  onClose,
}: {
  readonly app: BotAppSummary;
  readonly open: boolean;
  readonly access: BotAppAccess;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const [restoring, setRestoring] = useState<BotAppVersion | null>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(opening) => {
        if (!opening) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup className={cn(alertDialog, "max-h-[80vh] max-w-md gap-3 p-5")}>
          <Dialog.Title className={dialogTitle}>
            {t("apps.versions.title", { name: app.name })}
          </Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">
            {t("apps.versions.lead")}
          </Dialog.Description>
          {/* Read again each time it opens, and when the app's version changes under it. */}
          <VersionList key={app.version} app={app} access={access} onRestore={setRestoring} />
          <div className="flex justify-end">
            <Dialog.Close render={<Button />}>{t("apps.versions.close")}</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
      <ConfirmDialog
        open={restoring !== null}
        onOpenChange={(opening) => {
          if (!opening) setRestoring(null);
        }}
        title={t("apps.versions.restoreTitle", { version: restoring?.version ?? 0 })}
        body={
          restoring?.restoresData === true
            ? t("apps.versions.restoreDataBody")
            : t("apps.versions.restoreBody")
        }
        cancel={t("apps.delete.cancel")}
        confirm={t("apps.versions.restore")}
        tone={restoring?.restoresData === true ? "destructive" : "primary"}
        onConfirm={() => {
          if (restoring !== null) void access.restore(app.id, restoring.version);
        }}
      />
    </Dialog.Root>
  );
}

/** The versions, read as it mounts: each time the dialog opens. */
function VersionList({
  app,
  access,
  onRestore,
}: {
  readonly app: BotAppSummary;
  readonly access: BotAppAccess;
  readonly onRestore: (version: BotAppVersion) => void;
}) {
  const { t } = useI18n();
  const [versions, setVersions] = useState<Versions>({ _tag: "loading" });
  useEffect(() => {
    let current = true;
    void access.versions(app.id).then((read) => {
      if (current)
        setVersions(read === null ? { _tag: "failed" } : { _tag: "ready", versions: read });
    });
    return () => {
      current = false;
    };
  }, [access, app.id]);
  const bots = useBots();
  // Who published each version, any bot, or the operator for one they restored.
  const titleOf = (version: BotAppVersion) =>
    version.publishedBy === null
      ? t("apps.versions.versionByYou", { version: version.version })
      : t("apps.versions.versionBy", {
          version: version.version,
          bot: bots.get(version.publishedBy)?.profile.name ?? t("eventLine.deletedBot"),
        });
  return versions._tag === "loading" ? (
    <span aria-hidden className="skeleton h-24 rounded-lg" />
  ) : versions._tag === "failed" ? (
    <p role="status" className="text-sm text-muted-foreground">
      {t("apps.versions.failed")}
    </p>
  ) : (
    <ol className="-mx-1 flex min-h-0 flex-col overflow-y-auto">
      {versions.versions.map((version) => (
        <li key={version.version} className="flex items-start gap-3 rounded-lg px-1 py-2">
          {version.publishedBy === null ? (
            <span aria-hidden className="size-5 shrink-0" />
          ) : (
            <FaceOf botId={version.publishedBy} size={20} />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="text-sm font-medium">
              {titleOf(version)}
              {version.version === app.version && (
                <span className="ms-2 rounded-pill bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                  {t("apps.versions.inUse")}
                </span>
              )}
            </p>
            {version.note !== null && (
              <p className="text-xs wrap-break-word text-muted-foreground">{version.note}</p>
            )}
            {version.migrated && (
              <p className="text-2xs text-muted-foreground">{t("apps.versions.migrated")}</p>
            )}
            {version.restoresData === false && (
              <p className="text-2xs text-muted-foreground">{t("apps.versions.dataGone")}</p>
            )}
          </div>
          {version.version !== app.version && version.restoresData !== false && (
            <Button size="sm" onClick={() => onRestore(version)}>
              {t("apps.versions.restore")}
            </Button>
          )}
        </li>
      ))}
    </ol>
  );
}
