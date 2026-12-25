// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotAppId,
  type BotAppSummary,
  type Attachment,
  type Bot,
  type BotFile,
  type BrowserHostStatus,
  type Connector,
  type ConnectorId,
  type MemoryFile,
  type MemoryPath,
  type PairBotIds,
  type Room,
  type Routine,
  type RoutineId,
  type TelegramSummary,
} from "@j3-bots/contracts";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CpuIcon,
  FileTextIcon,
  GlobeIcon,
  NotebookTextIcon,
  PencilIcon,
  type LucideIcon,
  RotateCcwIcon,
  Settings2Icon,
  Share2Icon,
  ShieldCheckIcon,
  SquareIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  appsInDetails,
  BROWSER_SETUP_DOCS,
  type BotDetailsPage,
  botStop,
  connectorsOf,
  roomStop,
  routinesInDetails,
  shortlist,
  type Teammate,
  unarchivable,
} from "@j3-bots/client-runtime/presentation";
import { useBots, useI18n, usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { ConnectorTile, StatusWord } from "./connectors/parts";
import { useFocusAfterStop } from "./focusAfterStop";
import { Fold } from "./Fold";
import { PageStack, useFocusOnPage, useShownPage } from "./PageStack";
import { RowList } from "./RowList";
import {
  activityTime,
  deleteBotText,
  fileSize,
  memoryFileName,
  pairLine,
  permissionModeText,
} from "@j3-bots/client-runtime/wording";
import { RoomAvatar } from "./avatar/RoomAvatar";
import { LiveBotAvatar } from "./avatar/mood";
import { FaceOf } from "./avatar/FaceOf";
import { AppTile } from "./apps/parts";
import { DocsLink } from "./DocsLink";
import { FileKindIcon } from "./FileCard";
import { cardFace, cardRegion, useBotCard } from "./BotCard";
import { RoutineRow } from "./RoutineRow";
import { Button } from "./ui/button";
import { SkeletonRows } from "./ui/skeleton";
import { Confirm } from "./ui/confirm";
import { Kbd } from "./ui/kbd";
import { Switch } from "./ui/switch";
import { BackstageNotice } from "./Visibility";
import { paneBar, paneTitle } from "./ui/paneBar";
import { Icon } from "./ui/icon";

interface PanelFrameProps {
  readonly title: string;
  readonly onClose: () => void;
  /** On a page of the details under their first: Back to that first page, at every width. */
  readonly onBack?: (() => void) | undefined;
  readonly headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  /** Names the pane for assistive technology. */
  readonly headingId?: string | undefined;
  /** The page it shows, by name: `main` for the first. */
  readonly page: string;
  readonly children: ReactNode;
}

/**
 * The details region's frame: a quiet bar with the pane's name, a back button
 * on a phone and a close button on wider layouts, over what scrolls. A page
 * under the first has its own Back, to the first, at every width.
 */
function PanelFrame({
  title,
  onClose,
  onBack,
  headingRef,
  headingId,
  page,
  children,
}: PanelFrameProps) {
  const { t } = useI18n();
  const body = useRef<HTMLDivElement>(null);
  useFocusOnPage(page, body, () => headingRef?.current);
  return (
    <div data-slot="details" className="flex h-full min-h-0 flex-col">
      <header className={paneBar}>
        {onBack === undefined ? (
          <Button
            variant="ghost"
            size="icon"
            className="@tablet:hidden"
            onClick={onClose}
            aria-label={t("details.back")}
          >
            <Icon icon={ChevronLeftIcon} />
          </Button>
        ) : (
          <Button variant="ghost" size="icon" onClick={onBack} aria-label={t("details.toDetails")}>
            <Icon icon={ChevronLeftIcon} />
          </Button>
        )}
        <h2
          ref={useShownPage(headingRef)}
          id={useShownPage(headingId)}
          tabIndex={-1}
          className={cn(paneTitle, "px-2")}
        >
          {title}
        </h2>
        <Button
          variant="ghost-muted"
          size="icon"
          className="ms-auto hidden @tablet:inline-flex"
          onClick={onClose}
          aria-label={t("details.close")}
        >
          <Icon icon={XIcon} />
        </Button>
      </header>
      <PageStack
        path={page === "main" ? [page] : ["main", page]}
        pageRef={body}
        className="overflow-y-auto pb-6"
      >
        {children}
      </PageStack>
    </div>
  );
}

/**
 * Who the pane is about, centered as on a profile: the picture, the name in
 * the display face, a quiet line under it, and the actions on it.
 */
function Profile({
  picture,
  name,
  badge,
  lines,
  actions,
}: {
  picture: ReactNode;
  name: string;
  badge?: ReactNode;
  lines: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="flex flex-col items-center px-5 pt-2 pb-5 text-center [--avatar-cutout:var(--background)]">
      {picture}
      <p className="mt-3 flex max-w-full items-center gap-2">
        <span className="display-type min-w-0 text-2xl text-balance wrap-break-word">{name}</span>
        {badge}
      </p>
      <div className="flex w-full flex-col items-center gap-2 text-sm text-pretty text-muted-foreground">
        {lines}
      </div>
      {actions !== undefined && (
        // Side by side and alike, each as wide as the other, as a profile's actions are.
        <div className="mt-4 flex w-full justify-center gap-2 *:max-w-40 *:flex-1">{actions}</div>
      )}
    </section>
  );
}

/**
 * A bot's job, in two lines at most: a long one ends there, with See all,
 * which shows the rest in place, and Show less, which folds it again. Keyed
 * by its text, so a new job is read again, folded.
 */
function Job({ text }: { text: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  // Whether two lines leave some of it out, read again as the pane's width changes.
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || open) return;
    const observer = new ResizeObserver(() =>
      setClipped(element.scrollHeight > element.clientHeight + 1),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);
  return (
    <span className="flex w-full flex-col items-center gap-0.5">
      <span
        ref={ref}
        id={id}
        className={cn("max-w-full whitespace-pre-wrap", !open && "line-clamp-2")}
      >
        {text}
      </span>
      {(open || clipped) && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((shown) => !shown)}
          className="rounded-sm text-xs text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {open ? t("details.job.less") : t("details.job.more")}
        </button>
      )}
    </span>
  );
}

function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
      {children}
    </span>
  );
}

function DetailsSection({
  title,
  action,
  children,
}: {
  /** None for the one list of a page its bar names. */
  title?: string | undefined;
  /** Beside the title, at its end: a list's See all. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="px-5 pt-5">
      {title !== undefined && (
        <div className="mb-2 flex min-h-5 items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** A row of the details that opens something: it fills on hover and takes the row's press. */
const rowButton =
  "pressable pressable-row flex w-full min-w-0 items-start gap-3 rounded-md px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/** A quiet sentence where a list would be, level with what its rows hold. */
function Quiet({ children }: { children: ReactNode }) {
  return <p className="appear px-2 text-sm text-muted-foreground">{children}</p>;
}

/** What the danger zone holds: last and on its own, below a hairline. */
function Apart({ children }: { children: ReactNode }) {
  return (
    <section className="mx-5 mt-6 flex flex-col items-start gap-3 border-t border-border pt-5">
      {children}
    </section>
  );
}

/** A list's See all, beside its title: the whole list on a page of its own. */
function SeeAll({
  label,
  aria,
  page,
  onOpen,
}: {
  label: string;
  aria: string;
  /** The page it opens, which gives it the focus back. */
  page: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      data-place={page}
      onClick={onOpen}
      aria-label={aria}
      className="-my-1 rounded-sm px-1 py-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
    >
      {label}
    </button>
  );
}

/**
 * A list of the details' first page: shown only with something in it, its
 * first rows (`shortlist`), and See all beside its title when it holds more.
 * On the list's own page, every row, under the page's bar.
 */
function ListSection<T>({
  title,
  items,
  page,
  whole,
  seeAll,
  onSeeAll,
  keyOf,
  inset = false,
  children,
}: {
  readonly title: string;
  readonly items: ReadonlyArray<T> | null;
  /** The list's own page, which shows it all under the page's bar. */
  readonly page: string;
  /** That page is the one shown. */
  readonly whole: boolean;
  readonly seeAll: (count: number) => { readonly label: string; readonly aria: string };
  readonly onSeeAll: () => void;
  readonly keyOf: (item: T) => string;
  /** Its rows only tell, so none has a fill that reaches past the title. */
  readonly inset?: boolean;
  /** A row. */
  readonly children: (item: T) => ReactNode;
}) {
  const { rows, all } =
    whole || items === null ? { rows: items ?? [], all: null } : shortlist(items);
  const more = all === null ? null : seeAll(all);
  return (
    <Fold>
      {rows.length > 0 && (
        <DetailsSection
          title={whole ? undefined : title}
          action={
            more !== null && (
              <SeeAll label={more.label} aria={more.aria} page={page} onOpen={onSeeAll} />
            )
          }
        >
          <RowList items={rows} keyOf={keyOf} className={inset ? undefined : "-mx-2"}>
            {children}
          </RowList>
        </DetailsSection>
      )}
    </Fold>
  );
}

/**
 * The row that stops the work under way: an icon, what it does, and what it
 * shows at its end. While it stops, it is marked disabled and takes no hover.
 */
const stopRow = cn(
  rowButton,
  "items-center aria-disabled:text-muted-foreground aria-disabled:hover:bg-transparent",
);

/** The Stop row: its label, and, for a Force stop, the one line that says why it is offered. */
function StopRowContent({ label, why, end }: { label: string; why?: string; end?: ReactNode }) {
  return (
    <>
      <Icon icon={SquareIcon} size="sm" className="fill-current text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{label}</span>
        {why !== undefined && <span className="text-xs text-muted-foreground">{why}</span>}
      </span>
      {end}
    </>
  );
}

/** Where the Stop sits, while there is one: just under the profile, before anything the pane lists. */
function StopPlace({ children }: { children: ReactNode }) {
  return <Fold>{children && <section className="px-3 pb-1">{children}</section>}</Fold>;
}

/** How long the lists wait for one another, in ms: under what is noticed as a wait. */
const GATHERING = 150;

/**
 * Whether what follows the profile shows: once every list there is `known`, so
 * they come together, or after a moment without one, which then opens in its
 * place when it arrives.
 */
function useGathered(known: boolean): boolean {
  const [gathered, setGathered] = useState(known);
  if (known && !gathered) setGathered(true);
  useEffect(() => {
    if (gathered) return;
    const waited = window.setTimeout(() => setGathered(true), GATHERING);
    return () => window.clearTimeout(waited);
  }, [gathered]);
  return gathered;
}

export interface BotDetailsIntents {
  readonly setRoutineEnabled: (routine: Routine, enabled: boolean) => void;
  /** Shows the routine's recent runs. */
  readonly openRoutine: (routineId: RoutineId) => void;
  readonly openAttachment: (attachment: Attachment) => void;
  readonly openMemoryFile: (path: MemoryPath) => void;
  /** Gives the bot the browser, or takes it away, from its next turn. */
  readonly setBrowser: (enabled: boolean) => void;
  /** Absent where the bot cannot be edited; `"model"` opens its form at its model. */
  readonly editProfile?: (at?: "model") => void;
  /** Stops the bot's work under way at once, as its keyboard shortcut does. */
  readonly stop: () => void;
  /** Stop, for an AI that ignores it (`botStop` is `force`), as the shortcut then does. */
  readonly forceStop: () => void;
  /** Brings a bot behind the scenes back to the roster's list. */
  readonly show: () => void;
  readonly freshStart: () => void;
  readonly deleteBot: () => void;
  readonly shareTemplate: () => void;
  /** Opens the connectors screen for this bot: on one connector's page, or on all of them. */
  readonly openConnectors: (connectorId: ConnectorId | null) => void;
  /** Opens the conversation between this bot and a teammate. */
  readonly openPair: (botIds: PairBotIds) => void;
  /** Opens one of the apps it made on its own screen. */
  readonly openApp: (appId: BotAppId) => void;
}

export interface BotDetailsProps {
  readonly bot: Bot;
  /** Null while they load, as for `files` and `memory`. */
  readonly routines: ReadonlyArray<Routine> | null;
  /** Files the bot delivered, newest first. */
  readonly files: ReadonlyArray<BotFile> | null;
  readonly memory: ReadonlyArray<MemoryFile> | null;
  /** Every connector the operator added, the bot's among them; null while they load. */
  readonly connectors: ReadonlyArray<Connector> | null;
  /** The teammates it wrote or heard from, latest first (`teammatesOf`), deleted ones included. */
  readonly teammates: ReadonlyArray<Teammate>;
  /** The apps it made, archived ones too; empty where the server keeps none. */
  readonly apps: ReadonlyArray<BotAppSummary>;
  /**
   * The page shown (decision 0186): the first, the bot's settings, or one of
   * its lists in full; `onPage` moves between them.
   */
  readonly page: BotDetailsPage;
  readonly onPage: (page: BotDetailsPage) => void;
  /** The model's name as the engine reports it, or null if the engine does not offer it now. */
  readonly modelName: string | null;
  /** Whether the browser can run on the server's computer; null until the engine has said. */
  readonly browserHost: BrowserHostStatus | null;
  readonly intents: BotDetailsIntents;
  /** The keys that stop the bot, shown on its Stop. */
  readonly stopShortcut: { readonly label: string; readonly aria: string };
  /** The bot is as last heard, not as the server has it now: what it may use changes only from that. */
  readonly stale: boolean;
  /** Where the bot stands with Telegram, from a server that has it (`TelegramDetails`). */
  readonly telegram?: ReactNode;
  /** The bot's Telegram conversation as its roster row carries it, so deleting the bot names its Telegram bot. */
  readonly telegramSummary?: TelegramSummary | undefined;
  readonly onClose: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  readonly headingId?: string;
}

/**
 * Answers: what is this bot, and what runs without me (decision 0186). Its
 * first page has its profile; while it has work to stop, Stop under it; while
 * it is behind the scenes, a line that says so; then only the lists that hold
 * something, three rows each with See all; and last, Settings, a page of its
 * own with its AI, what it may use, its memory, a fresh start and Delete.
 */
export function BotDetails({
  bot,
  routines,
  files,
  memory,
  connectors,
  teammates,
  apps,
  page,
  onPage,
  modelName,
  browserHost,
  intents,
  stopShortcut,
  stale,
  telegram,
  telegramSummary,
  onClose,
  headingRef,
  headingId,
}: BotDetailsProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const { name, title, job } = bot.profile;
  const stop = botStop(bot);
  const stopRef = useFocusAfterStop(headingRef, stop !== "hidden");
  const gathered = useGathered(routines !== null && files !== null);
  const frame = (pageTitle: string, children: ReactNode) => (
    <PanelFrame
      title={pageTitle}
      onClose={onClose}
      {...(page === "main" ? {} : { onBack: () => onPage("main") })}
      headingRef={headingRef}
      headingId={headingId}
      page={page}
    >
      {children}
    </PanelFrame>
  );
  const lists = {
    routines: (
      <ListSection
        title={t("details.routines")}
        items={routines === null ? null : routinesInDetails(routines)}
        page="routines"
        whole={page === "routines"}
        seeAll={(count) => ({
          label: t("details.routines.all", { count }),
          aria: t("details.routines.allLabel", { count }),
        })}
        onSeeAll={() => onPage("routines")}
        keyOf={(routine) => routine.id}
      >
        {(routine) => (
          <RoutineRow
            routine={routine}
            onToggle={(enabled) => intents.setRoutineEnabled(routine, enabled)}
            onOpen={() => intents.openRoutine(routine.id)}
          />
        )}
      </ListSection>
    ),
    apps: (
      <ListSection
        title={t("details.apps")}
        items={appsInDetails(apps)}
        page="apps"
        whole={page === "apps"}
        seeAll={(count) => ({
          label: t("details.apps.all", { count }),
          aria: t("details.apps.allLabel", { count }),
        })}
        onSeeAll={() => onPage("apps")}
        keyOf={(app) => app.id}
      >
        {(app) => <AppRow app={app} onOpen={() => intents.openApp(app.id)} />}
      </ListSection>
    ),
    teammates: (
      <ListSection
        title={t("pairs.teammates")}
        items={teammates}
        page="teammates"
        whole={page === "teammates"}
        seeAll={(count) => ({
          label: t("details.teammates.all", { count }),
          aria: t("details.teammates.allLabel", { count }),
        })}
        onSeeAll={() => onPage("teammates")}
        keyOf={(teammate) => teammate.peer}
      >
        {(teammate) => (
          <TeammateRow teammate={teammate} onOpen={() => intents.openPair(teammate.pair.botIds)} />
        )}
      </ListSection>
    ),
    files: (
      <ListSection
        title={t("details.files")}
        items={files}
        page="files"
        whole={page === "files"}
        seeAll={(count) => ({
          label: t("details.files.all", { count }),
          aria: t("details.files.allLabel", { count }),
        })}
        onSeeAll={() => onPage("files")}
        keyOf={(file) => file.attachment.id}
      >
        {(file) => <FileRow file={file} onOpen={() => intents.openAttachment(file.attachment)} />}
      </ListSection>
    ),
  };

  switch (page) {
    case "settings":
      return frame(
        t("details.settings"),
        <BotSettings
          bot={bot}
          memory={memory}
          connectors={connectors}
          modelName={modelName}
          browserHost={browserHost}
          intents={intents}
          stale={stale}
          telegram={telegram}
          telegramSummary={telegramSummary}
        />,
      );
    case "routines":
      // The bot's card asks for its routines: with none yet, what one is and how to get one.
      return frame(
        t("details.routines"),
        routines !== null && routines.length === 0 ? (
          <DetailsSection>
            <div className="-mx-2">
              <Quiet>{t("details.noRoutines", { name })}</Quiet>
            </div>
          </DetailsSection>
        ) : (
          lists.routines
        ),
      );
    case "apps":
      return frame(t("details.apps"), lists.apps);
    case "teammates":
      return frame(t("pairs.teammates"), lists.teammates);
    case "files":
      return frame(t("details.files"), lists.files);
    case "main":
      return frame(
        t("conversation.details"),
        <>
          <Profile
            picture={<LiveBotAvatar bot={bot} size={96} />}
            name={name}
            badge={bot.primary ? <Badge>{t("details.primary")}</Badge> : undefined}
            lines={
              <>
                {title !== "" && <span>{title}</span>}
                {job === "" ? (
                  <span>{t("details.noJob", { name })}</span>
                ) : (
                  <Job key={job} text={job} />
                )}
              </>
            }
            actions={
              <>
                {intents.editProfile && (
                  <Button
                    size="sm"
                    onClick={() => intents.editProfile?.()}
                    aria-label={t("details.editProfile", { name })}
                  >
                    <Icon icon={PencilIcon} size="sm" />
                    {t("details.edit")}
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={intents.shareTemplate}
                  aria-label={t("details.shareTemplate")}
                >
                  <Icon icon={Share2Icon} size="sm" />
                  {t("details.share")}
                </Button>
              </>
            }
          />

          <StopPlace>
            {stop !== "hidden" && (
              <button
                ref={stopRef}
                type="button"
                onClick={() => {
                  if (stop === "force") intents.forceStop();
                  else if (stop === "offered") intents.stop();
                }}
                aria-disabled={stop === "stopping"}
                aria-keyshortcuts={stopShortcut.aria}
                className={stopRow}
              >
                <StopRowContent
                  label={
                    stop === "stopping"
                      ? t("details.stopping")
                      : stop === "force"
                        ? t("details.forceStop")
                        : t("details.stop")
                  }
                  {...(stop === "force" ? { why: t("details.forceStop.why") } : {})}
                  end={
                    stop !== "stopping" && (
                      <Kbd aria-hidden className="pointer-coarse:hidden">
                        {stopShortcut.label}
                      </Kbd>
                    )
                  }
                />
              </button>
            )}
          </StopPlace>
          <Fold>{bot.hidden && <BackstageNotice name={name} onBringBack={intents.show} />}</Fold>

          {gathered && (
            <>
              {lists.routines}
              {lists.apps}
              {lists.teammates}
              {lists.files}

              {/* Everything else about the bot, one press away, after what it does. */}
              <section className="mx-5 mt-6 border-t border-border pt-3">
                <div className="-mx-2">
                  <button
                    type="button"
                    data-place="settings"
                    onClick={() => onPage("settings")}
                    aria-label={t("details.settingsOf", { name })}
                    className={cn(rowButton, "items-center")}
                  >
                    <Icon icon={Settings2Icon} className="text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {t("details.settings")}
                    </span>
                    <Icon icon={ChevronRightIcon} className="text-muted-foreground" />
                  </button>
                </div>
              </section>
            </>
          )}
        </>,
      );
  }
}

/**
 * A bot's settings, a page of its details: its AI, what it may use (the
 * browser, its connectors, Telegram), its memory, and, apart at the end, a
 * fresh start and Delete.
 */
function BotSettings({
  bot,
  memory,
  connectors,
  modelName,
  browserHost,
  intents,
  stale,
  telegram,
  telegramSummary,
}: {
  bot: Bot;
  memory: ReadonlyArray<MemoryFile> | null;
  connectors: ReadonlyArray<Connector> | null;
  modelName: string | null;
  browserHost: BrowserHostStatus | null;
  intents: BotDetailsIntents;
  stale: boolean;
  telegram: ReactNode;
  telegramSummary: TelegramSummary | undefined;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const { name } = bot.profile;
  const mode = permissionModeText(bot.permissionMode, i18n);
  const stop = botStop(bot);
  const { editProfile } = intents;
  // Both change in the bot's form, which opens at its model.
  const openAi = editProfile === undefined ? undefined : () => editProfile("model");
  return (
    <>
      <DetailsSection title={t("details.ai")}>
        <dl className="-mx-2 flex flex-col">
          <SettingRow icon={CpuIcon} term={t("details.runsOn")} onOpen={openAi}>
            <dd className="text-sm">{modelName ?? t("details.modelUnavailable")}</dd>
          </SettingRow>
          <SettingRow icon={ShieldCheckIcon} term={t("details.permissionMode")} onOpen={openAi}>
            <dd className="text-sm">{mode.name}</dd>
            <dd className="text-xs text-muted-foreground">{mode.description}</dd>
          </SettingRow>
        </dl>
      </DetailsSection>

      <DetailsSection title={t("details.canUse")}>
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <Icon icon={GlobeIcon} className="mt-0.5 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <label htmlFor={`${bot.id}-browser`} className="block text-sm">
                {t("details.browser.use")}
              </label>
              <p className="text-xs text-muted-foreground">{t("details.browser.hint", { name })}</p>
              {bot.browser && stop !== "hidden" && (
                <p className="text-xs text-muted-foreground">
                  {t("details.browser.offStops", { name })}
                </p>
              )}
              {bot.browser && browserHost?._tag === "setup-required" && (
                <p className="mt-1 text-xs text-blocked">
                  {t("details.browser.setup")}{" "}
                  <DocsLink href={BROWSER_SETUP_DOCS}>{t("details.browser.howToFix")}</DocsLink>
                </p>
              )}
            </div>
            <Switch
              id={`${bot.id}-browser`}
              checked={bot.browser}
              disabled={stale}
              onCheckedChange={intents.setBrowser}
            />
          </div>
          {connectors === null ? (
            <SkeletonRows count={1} />
          ) : (
            <BotConnectors
              connectors={connectorsOf(connectors, bot.id)}
              name={name}
              onOpen={intents.openConnectors}
            />
          )}
        </div>
      </DetailsSection>

      {telegram !== undefined && (
        <DetailsSection title={t("telegram.name")}>{telegram}</DetailsSection>
      )}

      <DetailsSection title={t("details.memory")}>
        {memory === null ? (
          <SkeletonRows count={1} />
        ) : (
          <MemoryList
            files={memory}
            onOpen={intents.openMemoryFile}
            empty={t("details.noMemory", { name })}
          />
        )}
      </DetailsSection>

      <Apart>
        <h3 className="text-xs font-medium text-muted-foreground">{t("details.workingContext")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("details.freshStartHint", { name })} {t("details.freshStartStops", { name })}
        </p>
        <Confirm
          trigger={<Button size="sm" />}
          title={t("details.freshStart.title", { name })}
          body={t("details.freshStart.body", { name })}
          cancel={t("details.freshStart.cancel")}
          confirm={t("details.freshStart")}
          onConfirm={intents.freshStart}
        >
          <Icon icon={RotateCcwIcon} size="sm" />
          {t("details.freshStart")}
        </Confirm>
      </Apart>

      {/* Last and on its own, so the one action that cannot be undone is never next to another. */}
      <Apart>
        <DeleteBot
          name={name}
          body={deleteBotText({ bot, telegram: telegramSummary }, i18n)}
          onDelete={intents.deleteBot}
        />
      </Apart>
    </>
  );
}

/**
 * One of a bot's settings: its icon, what it is (for a screen reader) and its
 * value; a row that opens where it changes, where it can be changed here.
 */
function SettingRow({
  icon,
  term,
  onOpen,
  children,
}: {
  icon: LucideIcon;
  term: string;
  onOpen: (() => void) | undefined;
  children: ReactNode;
}) {
  const body = (
    <>
      <Icon icon={icon} className="mt-0.5 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <dt className="sr-only">{term}</dt>
        {children}
      </div>
    </>
  );
  return onOpen === undefined ? (
    <div className="flex items-start gap-3 px-2 py-2">{body}</div>
  ) : (
    <div>
      <button type="button" onClick={onOpen} className={cn(rowButton, "items-start")}>
        {body}
        <Icon icon={ChevronRightIcon} className="mt-0.5 text-muted-foreground" />
      </button>
    </div>
  );
}

/** One of the apps a bot made: its tile, its name, its version, and whether it is archived. */
function AppRow({ app, onOpen }: { app: BotAppSummary; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onOpen} className={cn(rowButton, "items-center")}>
      <AppTile app={app} size={32} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{app.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {app.archived
            ? `${t("apps.version", { version: app.version })} · ${t("apps.archivedGroup")}`
            : t("apps.version", { version: app.version })}
        </span>
      </span>
      <Icon icon={ChevronRightIcon} className="text-muted-foreground" />
    </button>
  );
}

/** A file the bot sent: its kind, its name and when, in one row that opens it. */
function FileRow({ file, onOpen }: { file: BotFile; onOpen: () => void }) {
  const ctx = usePresentation();
  const { attachment } = file;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={ctx.i18n.t("file.open", { name: attachment.name })}
      className={cn(rowButton, "items-center")}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <FileKindIcon mediaType={attachment.mediaType} />
      </span>
      <span className="min-w-0 flex-1 truncate text-sm">{attachment.name}</span>
      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
        {activityTime(file.createdAt, ctx)}
      </span>
    </button>
  );
}

/**
 * The connectors the bot may use, each with its status, opening its page;
 * then the connectors screen, where the operator looks after them.
 */
function BotConnectors({
  connectors,
  name,
  onOpen,
}: {
  connectors: ReadonlyArray<Connector>;
  name: string;
  onOpen: (connectorId: ConnectorId | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="appear flex flex-col gap-2">
      <RowList
        items={connectors}
        keyOf={(connector) => connector.id}
        className="-mx-2"
        empty={<Quiet>{t("details.noConnectors", { name })}</Quiet>}
      >
        {(connector) => (
          <button type="button" className={rowButton} onClick={() => onOpen(connector.id)}>
            <ConnectorTile name={connector.name} glyph={connector.glyph} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{connector.name}</span>
              <StatusWord connector={connector} />
            </span>
          </button>
        )}
      </RowList>
      <Button size="sm" className="self-start" onClick={() => onOpen(null)}>
        {t("details.connectors.manage")}
      </Button>
    </div>
  );
}

/**
 * Deleting a bot asks first, naming what goes and what stays; the intent is
 * emitted only once the operator confirms. Cancel is where focus starts.
 */
function DeleteBot({ name, body, onDelete }: { name: string; body: string; onDelete: () => void }) {
  const { t } = useI18n();
  return (
    <Confirm
      trigger={<Button size="sm" variant="destructive-outline" />}
      title={t("details.delete.title", { name })}
      body={body}
      cancel={t("details.delete.cancel", { name })}
      confirm={t("details.delete", { name })}
      onConfirm={onDelete}
    >
      <Icon icon={Trash2Icon} size="sm" />
      {t("details.delete", { name })}
    </Confirm>
  );
}

/** A room's member: its face, its name over its title, which open its card under a resting pointer. */
function MemberRow({ bot }: { bot: Bot }) {
  const card = useBotCard(bot.id);
  return (
    <div
      {...cardRegion}
      className="flex min-h-12 items-center gap-3 py-1.5 [--avatar-cutout:var(--background)]"
    >
      <span {...card.hover} {...cardFace} className="flex">
        <LiveBotAvatar bot={bot} size={32} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span {...card.hover} className="truncate text-sm font-medium">
          {bot.profile.name}
        </span>
        {bot.profile.title !== "" && (
          <span className="truncate text-xs text-muted-foreground">{bot.profile.title}</span>
        )}
      </span>
    </div>
  );
}

/**
 * A teammate: its face, its name over its title, and the latest message
 * between the two, which the row opens.
 */
function TeammateRow({ teammate, onOpen }: { teammate: Teammate; onOpen: () => void }) {
  const ctx = usePresentation();
  const peer = useBots().get(teammate.peer);
  const { pair } = teammate;
  // A teammate deleted since has no card.
  const card = useBotCard(peer === undefined ? null : peer.id);
  return (
    <button
      {...card.focus}
      type="button"
      {...cardRegion}
      onClick={onOpen}
      className={cn(rowButton, "items-center [--avatar-cutout:var(--background)]")}
    >
      <span {...card.hover} {...cardFace} className="flex">
        <FaceOf botId={teammate.peer} size={32} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-2">
          <span {...card.hover} className="truncate text-sm font-medium">
            {peer?.profile.name ?? ctx.i18n.t("bot.unknown")}
          </span>
          <span className="ms-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
            {activityTime(pair.lastMessage.createdAt, ctx)}
          </span>
        </span>
        {peer !== undefined && peer.profile.title !== "" && (
          <span className="line-clamp-2 text-xs text-muted-foreground">{peer.profile.title}</span>
        )}
        <span className="truncate text-xs text-muted-foreground">{pairLine(pair, ctx)}</span>
      </span>
      <Icon icon={ChevronRightIcon} className="text-muted-foreground" />
    </button>
  );
}

function MemoryList({
  files,
  onOpen,
  empty,
}: {
  files: ReadonlyArray<MemoryFile>;
  onOpen: (path: MemoryPath) => void;
  empty: string;
}) {
  const ctx = usePresentation();
  return (
    <RowList
      items={files}
      keyOf={(file) => file.path}
      className="appear -mx-2"
      empty={<Quiet>{empty}</Quiet>}
    >
      {(file) => (
        <button
          type="button"
          onClick={() => onOpen(file.path)}
          className={cn(rowButton, "items-center")}
        >
          {file.path === "profile.md" ? (
            <Icon icon={NotebookTextIcon} className="text-muted-foreground" />
          ) : (
            <Icon icon={FileTextIcon} className="text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate text-sm">
            {memoryFileName(file.path, ctx.i18n)}
          </span>
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {ctx.i18n.t("memory.sizeAndDate", {
              size: fileSize(file.size, ctx.i18n.locale),
              time: activityTime(file.updatedAt, ctx),
            })}
          </span>
          <Icon icon={ChevronRightIcon} size="sm" className="text-muted-foreground" />
        </button>
      )}
    </RowList>
  );
}

export interface RoomDetailsIntents {
  readonly editRoom: () => void;
  /** Stops the work addressed to the room; its Stop asks first. */
  readonly stop: () => void;
  /** Stop, for a member's AI that ignores the room's Stop (`roomStop` is `force`). */
  readonly forceStop: () => void;
  /** Brings a room behind the scenes back to the roster's list. */
  readonly show: () => void;
  /** Resolves once the server answered, whatever it said. */
  readonly archiveRoom: () => Promise<void>;
  /** Asks for members first when the room has too few. Resolves like `archiveRoom`. */
  readonly unarchiveRoom: () => Promise<void>;
  readonly deleteRoom: () => void;
}

/**
 * A room's details: who is in it, three members at most with See all, how
 * long bots may talk among themselves, and what the operator does to the
 * room itself. While the room's
 * work is under way, Stop comes first under its profile, and asks first;
 * while it is behind the scenes, a line says so after that, with Bring back to the list.
 */
export function RoomDetails({
  room,
  intents,
  onClose,
  headingRef,
  headingId,
}: {
  room: Room;
  intents: RoomDetailsIntents;
  onClose: () => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  headingId?: string;
}) {
  const { t, plural } = useI18n();
  const bots = useBots();
  const { name } = room;
  const archived = room.status === "archived";
  const members = room.members.flatMap((id) => {
    const bot = bots.get(id);
    return bot ? [bot] : [];
  });
  const stopping = roomStop(room);
  const stopRef = useFocusAfterStop(headingRef, stopping !== "hidden");
  // Its members in full, with Back, once they are more than its first page lists.
  const [page, setPage] = useState<"main" | "members">("main");
  const membersList = (
    <ListSection
      title={t("room.membersTitle")}
      items={members}
      page="members"
      whole={page === "members"}
      seeAll={(count) => ({
        label: t("room.members.all", { count }),
        aria: t("room.members.allLabel", { count }),
      })}
      onSeeAll={() => setPage("members")}
      keyOf={(bot) => bot.id}
      inset
    >
      {(bot) => <MemberRow bot={bot} />}
    </ListSection>
  );
  return (
    <PanelFrame
      title={page === "members" ? t("room.membersTitle") : t("conversation.details")}
      onClose={onClose}
      onBack={page === "members" ? () => setPage("main") : undefined}
      headingRef={headingRef}
      headingId={headingId}
      page={page}
    >
      {page === "members" ? (
        membersList
      ) : (
        <>
          <Profile
            picture={
              <RoomAvatar
                members={members.map((bot) => ({ id: bot.id, avatar: bot.profile.avatar }))}
                size={96}
              />
            }
            name={name}
            badge={archived ? <Badge>{t("room.archivedBadge")}</Badge> : undefined}
            lines={
              archived ? (
                <span>{t("room.archivedLine")}</span>
              ) : (
                <span>
                  {room.botsOnly === true
                    ? t("room.botsOnlyLine", { count: plural("room.memberCount", members.length) })
                    : plural("room.memberCount", members.length)}
                </span>
              )
            }
            // Its bots chose who talks in a room of bots only: the operator reads it.
            actions={
              archived || room.botsOnly === true ? undefined : (
                <Button size="sm" onClick={intents.editRoom} aria-label={t("room.edit", { name })}>
                  <Icon icon={PencilIcon} size="sm" />
                  {t("details.edit")}
                </Button>
              )
            }
          />
          <StopPlace>
            {stopping === "force" ? (
              // The operator confirmed the Stop already: Force stop goes at once.
              <button ref={stopRef} type="button" onClick={intents.forceStop} className={stopRow}>
                <StopRowContent
                  label={t("room.forceStop")}
                  why={t("room.forceStop.why", { name })}
                />
              </button>
            ) : (
              (stopping === "offered" || stopping === "stopping") && (
                // One button through the whole Stop, so focus stays on it once the question closes.
                <Confirm
                  trigger={
                    <button
                      ref={stopRef}
                      type="button"
                      aria-disabled={stopping === "stopping"}
                      className={stopRow}
                    />
                  }
                  title={t("room.stop.title", { name })}
                  body={t("room.stop.body", { name })}
                  cancel={t("room.stop.cancel")}
                  confirm={t("room.stop")}
                  onConfirm={intents.stop}
                  busy={stopping === "stopping"}
                >
                  <StopRowContent
                    label={stopping === "stopping" ? t("room.stopping") : t("room.stop")}
                  />
                </Confirm>
              )
            )}
          </StopPlace>
          <Fold>{room.hidden && <BackstageNotice name={name} onBringBack={intents.show} />}</Fold>
          {membersList}
          <DetailsSection title={t("room.archiveSection")}>
            {archived && !unarchivable(room) ? (
              <p className="text-xs text-muted-foreground">{t("room.staysArchived")}</p>
            ) : archived ? (
              <PendingButton onPress={intents.unarchiveRoom}>
                <Icon icon={ArchiveRestoreIcon} size="sm" />
                {t("room.unarchive", { name })}
              </PendingButton>
            ) : (
              <div className="flex flex-col items-start gap-3">
                <p className="text-xs text-muted-foreground">{t("room.archive.hint")}</p>
                <PendingButton onPress={intents.archiveRoom}>
                  <Icon icon={ArchiveIcon} size="sm" />
                  {t("room.archive", { name })}
                </PendingButton>
              </div>
            )}
          </DetailsSection>
          {/* Last and on its own, so the one action that cannot be undone is never next to another. */}
          <Apart>
            <Confirm
              trigger={<Button size="sm" variant="destructive-outline" />}
              title={t("room.delete.title", { name })}
              body={t("room.delete.body", { name })}
              cancel={t("room.delete.cancel", { name })}
              confirm={t("room.delete", { name })}
              onConfirm={intents.deleteRoom}
            >
              <Icon icon={Trash2Icon} size="sm" />
              {t("room.delete", { name })}
            </Confirm>
          </Apart>
        </>
      )}
    </PanelFrame>
  );
}

/** A button that takes no second press until what it started has an answer. */
function PendingButton({
  onPress,
  children,
}: {
  onPress: () => Promise<void>;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      size="sm"
      aria-disabled={pending}
      onClick={() => {
        if (pending) return;
        setPending(true);
        void onPress().finally(() => setPending(false));
      }}
    >
      {children}
    </Button>
  );
}
