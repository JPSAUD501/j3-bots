// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotAppId,
  type BotAppSummary,
  hasSeveralSteps,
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
  type RoutineStep,
  type TelegramSummary,
} from "@j3-bots/contracts";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CirclePauseIcon,
  CpuIcon,
  FileTextIcon,
  GlobeIcon,
  NotebookTextIcon,
  PencilIcon,
  EyeIcon,
  PlugZapIcon,
  RotateCcwIcon,
  Share2Icon,
  ShieldCheckIcon,
  SquareIcon,
  Trash2Icon,
  WebhookIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import {
  asksYou,
  BROWSER_SETUP_DOCS,
  botStop,
  connectorsOf,
  roomStop,
  type Teammate,
  trackCast,
  trackTrigger,
  unarchivable,
} from "@j3-bots/client-runtime/presentation";
import { useBots, useI18n, usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { ConnectorTile, StatusWord } from "./connectors/parts";
import { useFocusAfterStop } from "./focusAfterStop";
import {
  activityTime,
  deleteBotText,
  fileSize,
  memoryFileName,
  pairLine,
  permissionModeText,
  routineLines,
} from "@j3-bots/client-runtime/wording";
import { RoomAvatar } from "./avatar/BotAvatar";
import { LiveBotAvatar } from "./avatar/mood";
import { FaceOf } from "./avatar/FaceOf";
import { AppTile } from "./apps/parts";
import { DocsLink } from "./DocsLink";
import { FileCard } from "./FileCard";
import { cardFace, cardRegion, useBotCard } from "./BotCard";
import { RoutineSentence } from "./RoutineTrack";
import { Button } from "./ui/button";
import { SkeletonRows } from "./ui/skeleton";
import { Confirm } from "./ui/confirm";
import { Kbd } from "./ui/kbd";
import { Switch } from "./ui/switch";
import { BackstageNotice } from "./Visibility";

interface PanelFrameProps {
  readonly title: string;
  readonly onClose: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  /** Names the pane for assistive technology. */
  readonly headingId?: string | undefined;
  readonly children: ReactNode;
}

/**
 * The details region's frame: a quiet bar with the pane's name, a back button
 * on a phone and a close button on wider layouts, over what scrolls.
 */
function PanelFrame({ title, onClose, headingRef, headingId, children }: PanelFrameProps) {
  const { t } = useI18n();
  return (
    <div data-slot="details" className="flex h-full min-h-0 flex-col">
      <header className="window-row flex h-14 shrink-0 items-center gap-1 window-px-2">
        <Button
          variant="ghost"
          size="icon"
          className="@tablet:hidden"
          onClick={onClose}
          aria-label={t("details.back")}
        >
          <ChevronLeftIcon />
        </Button>
        <h2
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className="truncate px-2 text-sm font-semibold text-muted-foreground outline-none"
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
          <XIcon />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">{children}</div>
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
        <span className="display-type truncate text-2xl">{name}</span>
        {badge}
      </p>
      <div className="flex flex-col items-center gap-2 text-sm text-pretty text-muted-foreground">
        {lines}
      </div>
      {actions !== undefined && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">{actions}</div>
      )}
    </section>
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
  children,
  ref,
}: {
  title: string;
  children: ReactNode;
  ref?: Ref<HTMLElement>;
}) {
  return (
    <section ref={ref} className="scroll-mt-2 px-5 pt-5">
      <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** A row of the details that opens something: it fills on hover and takes the row's press. */
const rowButton =
  "pressable pressable-row flex w-full min-w-0 items-start gap-3 rounded-md px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/** A quiet sentence where a list would be. */
function Quiet({ children }: { children: ReactNode }) {
  return <p className="appear text-sm text-muted-foreground">{children}</p>;
}

/** What the danger zone holds: last and on its own, below a hairline. */
function Apart({ children }: { children: ReactNode }) {
  return (
    <section className="mx-5 mt-6 flex flex-col items-start gap-3 border-t border-border pt-5">
      {children}
    </section>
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
      <SquareIcon aria-hidden className="size-3.5 shrink-0 fill-current text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{label}</span>
        {why !== undefined && <span className="text-xs text-muted-foreground">{why}</span>}
      </span>
      {end}
    </>
  );
}

/** Where the Stop sits: just under the profile, before anything the pane lists. */
function StopPlace({ children }: { children: ReactNode }) {
  return <section className="appear px-3 pb-1">{children}</section>;
}

export interface BotDetailsIntents {
  readonly setRoutineEnabled: (routineId: RoutineId, enabled: boolean) => void;
  /** Shows the routine's recent runs. */
  readonly openRoutine: (routineId: RoutineId) => void;
  readonly openAttachment: (attachment: Attachment) => void;
  readonly openMemoryFile: (path: MemoryPath) => void;
  /** Gives the bot the browser, or takes it away, from its next turn. */
  readonly setBrowser: (enabled: boolean) => void;
  /** Absent where the bot cannot be edited. */
  readonly editProfile?: () => void;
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

interface BotDetailsProps {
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
   * Its card asked for its routines (decision 0102): they come into view,
   * and `onAtRoutines` says the request is met, so it is met once.
   */
  readonly atRoutines?: boolean;
  readonly onAtRoutines?: () => void;
  /** The model's name as the engine reports it, or null if the engine does not offer it now. */
  readonly modelName: string | null;
  /** Whether the browser can run on the server's computer; null until the engine has said. */
  readonly browserHost: BrowserHostStatus | null;
  readonly intents: BotDetailsIntents;
  /** The keys that stop the bot, shown on its Stop. */
  readonly stopShortcut: { readonly label: string; readonly aria: string };
  /** Where the bot stands with Telegram, from a server that has it (`TelegramDetails`). */
  readonly telegram?: ReactNode;
  /** The bot's Telegram conversation as its roster row carries it, so deleting the bot names its Telegram bot. */
  readonly telegramSummary?: TelegramSummary | undefined;
  readonly onClose: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  readonly headingId?: string;
}

/**
 * Answers: what is this bot, and what runs without me. While it has work to
 * stop, Stop comes first under its profile; while it is behind the scenes, a
 * line says so after that, with Bring back to the list.
 */
export function BotDetails({
  bot,
  routines,
  files,
  memory,
  connectors,
  teammates,
  apps,
  atRoutines = false,
  onAtRoutines,
  modelName,
  browserHost,
  intents,
  stopShortcut,
  telegram,
  telegramSummary,
  onClose,
  headingRef,
  headingId,
}: BotDetailsProps) {
  const routinesRef = useRef<HTMLElement>(null);
  const reachedRoutines = useEffectEvent(() => onAtRoutines?.());
  useEffect(() => {
    if (!atRoutines) return;
    routinesRef.current?.scrollIntoView({ block: "start" });
    reachedRoutines();
  }, [atRoutines]);
  const i18n = useI18n();
  const { t } = i18n;
  const { name, title, job } = bot.profile;
  const mode = permissionModeText(bot.permissionMode, i18n);
  const stopRef = useFocusAfterStop(headingRef);
  const stop = botStop(bot);
  return (
    <PanelFrame
      title={t("conversation.details")}
      onClose={onClose}
      headingRef={headingRef}
      headingId={headingId}
    >
      <Profile
        picture={<LiveBotAvatar bot={bot} size={96} />}
        name={name}
        badge={bot.primary ? <Badge>{t("details.primary")}</Badge> : undefined}
        lines={
          <>
            {title !== "" && <span>{title}</span>}
            <span className="whitespace-pre-wrap">
              {job === "" ? t("details.noJob", { name }) : job}
            </span>
          </>
        }
        actions={
          <>
            {intents.editProfile && (
              <Button size="sm" onClick={intents.editProfile}>
                <PencilIcon aria-hidden />
                {t("details.editProfile", { name })}
              </Button>
            )}
            <Button size="sm" onClick={intents.shareTemplate}>
              <Share2Icon aria-hidden />
              {t("details.shareTemplate")}
            </Button>
          </>
        }
      />

      {stop !== "hidden" && (
        <StopPlace>
          <button
            ref={stopRef}
            type="button"
            onClick={stop === "force" ? intents.forceStop : intents.stop}
            aria-keyshortcuts={stopShortcut.aria}
            className={stopRow}
          >
            <StopRowContent
              label={stop === "force" ? t("details.forceStop") : t("details.stop")}
              {...(stop === "force" ? { why: t("details.forceStop.why") } : {})}
              end={
                <Kbd aria-hidden className="pointer-coarse:hidden">
                  {stopShortcut.label}
                </Kbd>
              }
            />
          </button>
        </StopPlace>
      )}
      {bot.hidden && <BackstageNotice name={name} onBringBack={intents.show} />}

      <DetailsSection title={t("details.routines")} ref={routinesRef}>
        {routines === null ? (
          <SkeletonRows />
        ) : routines.length === 0 ? (
          <Quiet>{t("details.noRoutines", { name })}</Quiet>
        ) : (
          <ul className="appear -mx-2 flex flex-col">
            {routines.map((routine) => (
              <RoutineRow
                key={routine.id}
                routine={routine}
                onToggle={(enabled) => intents.setRoutineEnabled(routine.id, enabled)}
                onOpen={() => intents.openRoutine(routine.id)}
              />
            ))}
          </ul>
        )}
      </DetailsSection>

      {apps.length > 0 && (
        <DetailsSection title={t("details.apps")}>
          <ul className="appear -mx-2 flex flex-col">
            {apps.map((app) => (
              <li key={app.id}>
                <button
                  type="button"
                  onClick={() => intents.openApp(app.id)}
                  className={cn(rowButton, "items-center")}
                >
                  <AppTile app={app} size={32} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{app.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {app.archived
                        ? `${t("apps.version", { version: app.version })} · ${t("apps.archivedGroup")}`
                        : t("apps.version", { version: app.version })}
                    </span>
                  </span>
                  <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </DetailsSection>
      )}

      {teammates.length > 0 && (
        <DetailsSection title={t("pairs.teammates")}>
          <ul className="appear -mx-2 flex flex-col [--avatar-cutout:var(--background)]">
            {teammates.map((teammate) => (
              <TeammateRow
                key={teammate.peer}
                teammate={teammate}
                onOpen={() => intents.openPair(teammate.pair.botIds)}
              />
            ))}
          </ul>
        </DetailsSection>
      )}

      {telegram !== undefined && (
        <DetailsSection title={t("telegram.name")}>{telegram}</DetailsSection>
      )}

      <DetailsSection title={t("details.files")}>
        {files === null ? (
          <SkeletonRows count={1} />
        ) : files.length === 0 ? (
          <Quiet>{t("details.noFiles", { name })}</Quiet>
        ) : (
          <div className="appear flex flex-col gap-1.5">
            {files.map(({ attachment }) => (
              <FileCard
                key={attachment.id}
                attachment={attachment}
                onOpen={() => intents.openAttachment(attachment)}
                className="w-full"
              />
            ))}
          </div>
        )}
      </DetailsSection>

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

      <DetailsSection title={t("details.connectors")}>
        {connectors === null ? (
          <SkeletonRows count={1} />
        ) : (
          <BotConnectors
            connectors={connectorsOf(connectors, bot.id)}
            name={name}
            onOpen={intents.openConnectors}
          />
        )}
      </DetailsSection>

      <DetailsSection title={t("details.model")}>
        <dl className="flex flex-col gap-3 text-sm">
          <div className="flex items-start gap-3">
            <CpuIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <dt className="sr-only">{t("details.runsOn")}</dt>
              <dd>{modelName ?? t("details.modelUnavailable")}</dd>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <ShieldCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <dt className="sr-only">{t("details.permissionMode")}</dt>
              <dd>{mode.name}</dd>
              <dd className="text-xs text-muted-foreground">{mode.description}</dd>
            </div>
          </div>
        </dl>
      </DetailsSection>

      <DetailsSection title={t("details.browser")}>
        <div className="flex items-start gap-3">
          <GlobeIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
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
            onCheckedChange={intents.setBrowser}
          />
        </div>
      </DetailsSection>

      <DetailsSection title={t("details.workingContext")}>
        <div className="flex flex-col items-start gap-3">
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
            <RotateCcwIcon aria-hidden />
            {t("details.freshStart")}
          </Confirm>
        </div>
      </DetailsSection>

      {/* Last and on its own, so the one action that cannot be undone is never next to another. */}
      <Apart>
        <DeleteBot
          name={name}
          body={deleteBotText({ bot, telegram: telegramSummary }, i18n)}
          onDelete={intents.deleteBot}
        />
      </Apart>
    </PanelFrame>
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
      {connectors.length === 0 ? (
        <Quiet>{t("details.noConnectors", { name })}</Quiet>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {connectors.map((connector) => (
            <li key={connector.id}>
              <button type="button" className={rowButton} onClick={() => onOpen(connector.id)}>
                <ConnectorTile name={connector.name} glyph={connector.glyph} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{connector.name}</span>
                  <StatusWord connector={connector} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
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
      <Trash2Icon aria-hidden />
      {t("details.delete", { name })}
    </Confirm>
  );
}

/**
 * A routine: name, schedule in words, next run, last result, and a switch to
 * pause it. The rest of the row opens its recent runs.
 */
function RoutineRow({
  routine,
  onToggle,
  onOpen,
}: {
  routine: Routine;
  onToggle: (enabled: boolean) => void;
  onOpen: () => void;
}) {
  const ctx = usePresentation();
  const { pluralParts, t } = ctx.i18n;
  const lines = routineLines(routine, ctx);
  // A routine with several steps reads back as its sentence, with who does it.
  const steps = hasSeveralSteps(routine.steps, routine.botId) ? routine.steps : null;
  const Icon = !routine.enabled
    ? CirclePauseIcon
    : routine.trigger._tag === "webhook"
      ? WebhookIcon
      : routine.trigger._tag === "event"
        ? PlugZapIcon
        : routine.trigger._tag === "page"
          ? EyeIcon
          : CalendarClockIcon;
  return (
    <li className="flex items-center gap-1">
      <button type="button" onClick={onOpen} title={t("routine.runs.hint")} className={rowButton}>
        <Icon
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0",
            routine.enabled ? "text-success" : "text-muted-foreground",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          {steps === null ? (
            <>
              <span className="truncate text-sm font-medium">{routine.name}</span>
              <span
                className={cn("text-xs text-muted-foreground", lines.expression && "font-mono")}
              >
                {lines.schedule}
              </span>
            </>
          ) : (
            <>
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm font-medium">{routine.name}</span>
                <RoutineCast steps={steps} />
              </span>
              <RoutineSentence
                trigger={trackTrigger(routine.trigger, routine.connectorName ?? null)}
                steps={steps}
                className="line-clamp-2 text-xs text-muted-foreground"
              />
            </>
          )}
          {lines.status && (
            <span
              className={cn(
                "text-2xs",
                lines.status.blocked ? "text-blocked" : "text-muted-foreground",
              )}
            >
              {lines.status.text}
            </span>
          )}
          {lines.lastRun && (
            // Only what went wrong is drawn in the blocked color; the run count stays quiet.
            <span className="text-2xs text-muted-foreground">
              {pluralParts<"routine.lastRunWithCount", ReactElement>(
                "routine.lastRunWithCount",
                routine.runCount,
                {
                  lastRun: (
                    <span key="lastRun" className={cn(lines.lastRun.failed && "text-blocked")}>
                      {lines.lastRun.text}
                    </span>
                  ),
                },
              )}
            </span>
          )}
        </span>
      </button>
      <span className="shrink-0 pe-2">
        <Switch checked={routine.enabled} onCheckedChange={onToggle} aria-label={routine.name} />
      </span>
    </li>
  );
}

/** Who does a routine's steps, as small faces, and an amber dot when it stops for the operator's yes. */
function RoutineCast({ steps }: { steps: ReadonlyArray<RoutineStep> }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-0.5">
      {trackCast(steps).map((botId) => (
        <FaceOf key={botId} botId={botId} size={16} />
      ))}
      {asksYou(steps) && <span className="ms-0.5 size-1.5 rounded-pill bg-waiting" />}
    </span>
  );
}

/** A room's member: its face, its name over its title, which open its card under a resting pointer. */
function MemberRow({ bot }: { bot: Bot }) {
  const card = useBotCard(bot.id);
  return (
    <li {...cardRegion} className="flex min-h-12 items-center gap-3 py-1.5">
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
    </li>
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
    <li>
      <button
        {...card.focus}
        type="button"
        {...cardRegion}
        onClick={onOpen}
        className={cn(rowButton, "items-center")}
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
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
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
  if (files.length === 0) return <Quiet>{empty}</Quiet>;
  return (
    <ul className="appear -mx-2 flex flex-col">
      {files.map((file) => (
        <li key={file.path}>
          <button
            type="button"
            onClick={() => onOpen(file.path)}
            className={cn(rowButton, "items-center")}
          >
            {file.path === "profile.md" ? (
              <NotebookTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            ) : (
              <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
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
            <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </li>
      ))}
    </ul>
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
 * A room's details: who is in it, how long bots may talk among
 * themselves, and what the operator does to the room itself. While the room's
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
  const stopRef = useFocusAfterStop(headingRef);
  return (
    <PanelFrame
      title={t("conversation.details")}
      onClose={onClose}
      headingRef={headingRef}
      headingId={headingId}
    >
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
            <Button size="sm" onClick={intents.editRoom}>
              <PencilIcon aria-hidden />
              {t("room.edit", { name })}
            </Button>
          )
        }
      />
      {stopping === "force" && (
        <StopPlace>
          {/* The operator confirmed the Stop already: Force stop goes at once. */}
          <button ref={stopRef} type="button" onClick={intents.forceStop} className={stopRow}>
            <StopRowContent label={t("room.forceStop")} why={t("room.forceStop.why", { name })} />
          </button>
        </StopPlace>
      )}
      {(stopping === "offered" || stopping === "stopping") && (
        <StopPlace>
          {/* One button through the whole Stop, so focus stays on it once the question closes. */}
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
            <StopRowContent label={stopping === "stopping" ? t("room.stopping") : t("room.stop")} />
          </Confirm>
        </StopPlace>
      )}
      {room.hidden && <BackstageNotice name={name} onBringBack={intents.show} />}
      <DetailsSection title={t("room.membersTitle")}>
        {members.length === 0 ? (
          <Quiet>{t("room.noMembers")}</Quiet>
        ) : (
          <ul className="flex flex-col [--avatar-cutout:var(--background)]">
            {members.map((bot) => (
              <MemberRow key={bot.id} bot={bot} />
            ))}
          </ul>
        )}
      </DetailsSection>
      <DetailsSection title={t("room.archiveSection")}>
        {archived && !unarchivable(room) ? (
          <p className="text-xs text-muted-foreground">{t("room.staysArchived")}</p>
        ) : archived ? (
          <PendingButton onPress={intents.unarchiveRoom}>
            <ArchiveRestoreIcon aria-hidden />
            {t("room.unarchive", { name })}
          </PendingButton>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <p className="text-xs text-muted-foreground">{t("room.archive.hint")}</p>
            <PendingButton onPress={intents.archiveRoom}>
              <ArchiveIcon aria-hidden />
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
          <Trash2Icon aria-hidden />
          {t("room.delete", { name })}
        </Confirm>
      </Apart>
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
