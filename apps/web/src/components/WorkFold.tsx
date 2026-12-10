// SPDX-License-Identifier: AGPL-3.0-or-later
import { Collapsible } from "@base-ui/react/collapsible";
import type {
  Bot,
  EntryPreview,
  Plan,
  WorkFoldEntry,
  WorkImageId,
  WorkStep,
} from "@j3-bots/contracts";
import {
  BotIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FileTextIcon,
  GlobeIcon,
  ImageOffIcon,
  MessageCircleIcon,
  PencilIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  type BatchParts,
  batchParts,
  type BatchStepMark,
  shownPlan,
  type WorkRow,
  type WorkRunRow,
  workRows,
} from "@j3-bots/client-runtime/presentation";
import { usePhoneStepWords, useTurnRow } from "@j3-bots/client-runtime/react";
import { resolveAvatar } from "@j3-bots/design-tokens";
import { useBots, usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { touchTarget } from "../lib/touchTarget";
import { useFoldedHeight } from "../lib/useFoldedHeight";
import {
  batchMarkText,
  batchStopText,
  type FailureNote,
  failureNote,
  fillDetail,
  fillText,
  formFillDetail,
  formFillText,
  runText,
  type StatusLine,
  stepDetail,
  stepMark,
  stepOutput,
  stepProgress,
  stepText,
  turnLine,
  workFoldTitle,
} from "@j3-bots/client-runtime/wording";
import { useImage } from "./attachmentImages";
import type { AvatarHandle } from "./avatar/BotAvatar";
import { LiveBotAvatar, useOffline } from "./avatar/mood";
import { cardFace, useBotCard } from "./BotCard";
import { CodeLines } from "./CodeLines";
import { LiveMark } from "./LiveMark";
import { LittleOneRow } from "./LittleOneRow";
import { useLittleOneOpener } from "./littleOneOpener";
import { LittleOnes } from "./LittleOnes";
import { PlanCard, PlanLine } from "./PlanCard";
import { toneClass } from "./RosterRow";
import { SwapText } from "./SwapText";
import { Icon } from "./ui/icon";
import { Working } from "./Working";

const stepIcon: Record<WorkStep["kind"], typeof TerminalIcon> = {
  command: TerminalIcon,
  edit: PencilIcon,
  read: FileTextIcon,
  search: SearchIcon,
  web: GlobeIcon,
  tool: WrenchIcon,
  delegation: BotIcon,
  other: EllipsisIcon,
};

const NOTHING_SAID: ReadonlyArray<number> = [];

/** A panel that opens to what a line holds, growing on `slide`. */
const panelClass =
  "h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0";

const chevronClass =
  "transition-transform duration-(--duration-pop) ease-pop group-data-panel-open:rotate-90";

/** The bot of a turn under way, as its row shows it. */
export interface TurnBot {
  readonly bot: Bot;
  /** The bot's latest entry, so its avatar speaks while a message of its own arrives. */
  readonly lastEntry: EntryPreview | null;
}

interface WorkFoldProps {
  /** The turn's fold; null for a turn under way that has done no work yet. */
  readonly fold: WorkFoldEntry | null;
  /** While the turn runs, its bot: the row says what it is doing. */
  readonly live: TurnBot | null;
  /** The turn's steps once loaded; null while they load. */
  readonly steps: ReadonlyArray<WorkStep> | null;
  /**
   * True once the fold is open on screen, false once it closes or leaves the
   * screen: its steps are worth reading only meanwhile.
   */
  readonly onOpenChange: (open: boolean) => void;
  readonly defaultOpen?: boolean;
  /**
   * When the bot said something during the turn, in epoch milliseconds: a
   * run of steps alike ends there (`workRows`). Nothing, by default.
   */
  readonly saidAt?: ReadonlyArray<number>;
  /** Shows large an image a step looked at. */
  readonly onOpenImage: (id: WorkImageId) => void;
}

/**
 * A turn's work in one row. While the turn runs: a small copy of the bot and
 * one short line saying, in plain words, what it is trying to do, with three
 * dots, never how many steps; under it, the bot's little ones while part of
 * the work runs in parallel, and the turn's plan as a short card. A press on
 * the line opens the steps so far. When it ends, the plan folds into a line of
 * its own, "Plan done, 4 of 4", and the row, which the conversation shows under
 * the reply, into a small muted "See what it did" that opens to every step;
 * a turn that stopped or failed says so before it. Little ones the turn
 * handed off keep the bot's face and the row's "Working" until the last is
 * home (decision 0095). Never opens by itself.
 */
export function WorkFold({
  fold,
  live,
  steps,
  onOpenChange,
  defaultOpen = false,
  saidAt = NOTHING_SAID,
  onOpenImage,
}: WorkFoldProps) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const [open, setOpen] = useState(defaultOpen);
  const report = useEffectEvent(onOpenChange);
  useEffect(() => {
    if (!open) return;
    report(true);
    return () => report(false);
  }, [open]);
  // The plan folds into its line once the turn it showed ends; one that was over when it mounted is just there.
  const [wasLive, setWasLive] = useState(live !== null);
  if (live !== null && !wasLive) setWasLive(true);
  const turnEnded = live === null && wasLive;
  // The row keeps the bot's face while its turn runs and while little ones it handed off are out.
  const row = useTurnRow(fold, live !== null);
  const { folding } = row;
  const hasSteps = fold !== null && fold.stepCount > 0;
  // Once the turn has ended, a step still running, work it handed off, reads as part of it (`stepMark`).
  const working = fold?.status._tag === "running";
  // A step's failure shows in the blocked tone only when the whole turn failed.
  const turnFailed = fold?.status._tag === "finished" && fold.status.ending === "failed";
  const root = useRef<HTMLDivElement>(null);
  useFoldedHeight(root, row.shape);
  // The turn's plan and little ones, and the bot whose they are: the one at work, or the fold's author.
  const face = useRef<AvatarHandle>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const bots = useBots();
  const author =
    live?.bot ?? (fold?.author._tag === "bot" ? bots.get(fold.author.botId) : undefined);
  const work = fold?.work ?? null;
  const plan = shownPlan(work);
  const withFace = row.shape !== "folded" && author !== undefined;
  const openLittleOne = useLittleOneOpener();
  return (
    <Collapsible.Root
      ref={root}
      open={open && hasSteps}
      onOpenChange={setOpen}
      className={cn(
        "max-w-(--layout-card-width) self-start data-live:w-full",
        withFace ? "mt-3" : "mt-1",
        // Open, the steps take the row's width, not the width of the line that opened them.
        open && hasSteps && "w-full",
      )}
      {...(withFace ? { "data-live": "" } : {})}
    >
      {row.shape !== "folded" && author !== undefined ? (
        <FaceLine
          bot={author}
          lastEntry={live?.lastEntry ?? null}
          running={live !== null}
          hasSteps={hasSteps}
          plan={work?.plan ?? null}
          face={face}
          anchor={anchor}
        />
      ) : fold !== null ? (
        <EndLine fold={fold} hasSteps={hasSteps} folding={folding} />
      ) : null}
      {/* For a row seen with the bot's face, and through its fold, so the block it took closes instead of jumping shut. */}
      {author !== undefined && (row.shape !== "folded" || folding) && (
        <LittleOnes
          littleOnes={work?.littleOnes ?? null}
          live={withFace}
          avatar={author.profile.avatar}
          face={face}
          anchor={anchor}
          onDrawn={row.drawn}
        />
      )}
      {live !== null && plan !== null && (
        <PlanCard plan={plan} tint={resolveAvatar(live.bot.profile.avatar).color} />
      )}
      {hasSteps && (
        <Collapsible.Panel className={panelClass}>
          {steps === null ? (
            <p className="py-2 ps-5 text-xs text-muted-foreground">{t("work.loading")}</p>
          ) : (
            <WorkStepRows
              steps={steps}
              working={working}
              turnFailed={turnFailed}
              saidAt={saidAt}
              onOpenImage={onOpenImage}
            />
          )}
          {/* Every little one of the turn, those that are home too, each opening what it did. */}
          {author !== undefined && work !== null && work.littleOnes.ones.length > 0 && (
            <ul className="ms-1.5 flex flex-col border-s border-border ps-3">
              {work.littleOnes.ones.map((one) => (
                <LittleOneRow
                  key={one.id}
                  one={one}
                  avatar={author.profile.avatar}
                  onOpen={
                    openLittleOne === null
                      ? null
                      : (pressed) => openLittleOne(pressed, author.profile.avatar)
                  }
                />
              ))}
            </ul>
          )}
        </Collapsible.Panel>
      )}
      {live === null && plan !== null && <PlanLine plan={plan} folding={turnEnded} />}
    </Collapsible.Root>
  );
}

/**
 * A fold's line once its turn has ended, under the reply: a small muted "See
 * what it did" that opens the steps, with no count and no chevron, after how
 * the turn ended when it did not end well, "Stopped", "Failed" in the blocked
 * tone. A turn stopped or failed before its first step says only that. A fold
 * this client no longer sees running says it works, with the quiet live mark.
 */
function EndLine({
  fold,
  hasSteps,
  folding,
}: {
  readonly fold: WorkFoldEntry;
  readonly hasSteps: boolean;
  readonly folding: boolean;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const { status } = fold;
  const ended = status._tag === "finished" && status.ending === "completed";
  if (ended && !hasSteps) return null;
  return (
    <div
      className={cn(
        "flex min-h-6 items-center gap-2 text-2xs",
        folding && "arrive-pop origin-left",
      )}
    >
      {status._tag === "running" && <LiveMark />}
      {!ended && <span className={endTone(fold)}>{workFoldTitle(fold, ctx)}</span>}
      {hasSteps && (
        <Collapsible.Trigger
          className={cn(
            "pressable -mx-1 rounded-sm px-1 py-0.5 text-muted-foreground hover:text-foreground data-panel-open:text-foreground",
            touchTarget,
          )}
        >
          {t("work.seeWhatItDid")}
        </Collapsible.Trigger>
      )}
    </div>
  );
}

/**
 * Steps as a turn's fold lists them: each in plain words, runs of steps alike
 * as one line that opens, and where the bot said something. `working` while
 * the work they belong to goes on (`stepMark`). A failure the bot worked
 * around reads as a neutral note; any other is quiet unless the whole turn
 * failed (`turnFailed`).
 */
export function WorkStepRows({
  steps,
  working,
  turnFailed = false,
  saidAt = NOTHING_SAID,
  onOpenImage,
}: {
  readonly steps: ReadonlyArray<WorkStep>;
  readonly working: boolean;
  readonly turnFailed?: boolean;
  readonly saidAt?: ReadonlyArray<number>;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const tone: Tone = { working, failTone: turnFailed ? "text-blocked" : "text-muted-foreground" };
  return (
    <ol className="mt-1.5 flex flex-col border-s border-border ps-3 ms-1.5">
      {workRows(steps, saidAt, working).map((row) => (
        <Row key={rowKey(row)} row={row} tone={tone} onOpenImage={onOpenImage} />
      ))}
    </ol>
  );
}

/** How a fold's rows read: whether their work goes on, and the tone a failure takes. */
interface Tone {
  readonly working: boolean;
  readonly failTone: "text-blocked" | "text-muted-foreground";
}

const rowKey = (row: WorkRow): string => {
  switch (row._tag) {
    case "step":
      return row.step.id;
    case "run":
      return `run-${row.id}`;
    case "said":
      return row.key;
  }
};

/** A line of the turn's work: a step, a run of steps alike, or where the bot said something. */
function Row({
  row,
  tone,
  onOpenImage,
}: {
  readonly row: WorkRow;
  readonly tone: Tone;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const { t } = usePresentation().i18n;
  switch (row._tag) {
    case "step": {
      const batch = batchParts(row.step);
      return batch === null ? (
        <StepRow
          step={row.step}
          tone={tone}
          workedAround={row.workedAround}
          onOpenImage={onOpenImage}
        />
      ) : (
        <BatchRow
          step={row.step}
          batch={batch}
          tone={tone}
          workedAround={row.workedAround}
          onOpenImage={onOpenImage}
        />
      );
    }
    case "run":
      return <RunRow run={row} tone={tone} onOpenImage={onOpenImage} />;
    case "said":
      return (
        <li className="flex min-h-7 items-start gap-2 py-1 text-xs text-muted-foreground">
          <Icon icon={MessageCircleIcon} size="sm" className="mt-px" />
          <span>{t("work.said")}</span>
        </li>
      );
  }
}

/**
 * A note after a line's words, after a dot. Nothing parts the dot from the
 * note's first word, so the dot never ends a line alone.
 */
function Note({
  className,
  children,
}: {
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <span className={className}>
      <span aria-hidden className="me-1">
        ·
      </span>
      {children}
    </span>
  );
}

/** Where a line's browser steps went, after its words: "· shop.example", in monospace. */
function SiteNote({ site }: { readonly site: string | null }) {
  if (site === null) return null;
  return (
    <Note className="text-2xs text-muted-foreground">
      <span className="font-mono">{site}</span>
    </Note>
  );
}

/**
 * A failure on a line (`failureNote`): one the bot did not get past in the
 * tone a failure takes in its turn, one it worked around muted.
 */
function FailNote({ note, tone }: { readonly note: FailureNote | null; readonly tone: Tone }) {
  if (note === null) return null;
  return <Note className={note.failed ? tone.failTone : "text-muted-foreground"}>{note.text}</Note>;
}

/**
 * One step in plain words, with no mark once it is done: what it worked on,
 * the command and what it wrote, wait one press further in, behind a small
 * chevron, for whoever wants them. A failure the bot worked around says so
 * in neutral words beside it.
 */
function StepRow({
  step,
  tone,
  workedAround = false,
  quiet = false,
  part,
  onOpenImage,
}: {
  readonly step: WorkStep;
  readonly tone: Tone;
  /** It failed and a step after it worked: the bot found another way. */
  readonly workedAround?: boolean;
  /** Listed inside a run it does not count in, as an update of the plan: dimmed. */
  readonly quiet?: boolean;
  /**
   * For a step of a browser batch, its mark there in place of the step's own,
   * and in words why it did not finish; one that did not run is dimmed.
   */
  readonly part?: { readonly mark: BatchStepMark; readonly note: string | null };
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const { i18n } = usePresentation();
  const { working } = tone;
  const phone = usePhoneStepWords(i18n.locale, step.phone !== undefined);
  const glyph = stepIcon[step.kind];
  const fill = step.fill ?? step.formFill;
  const more =
    fill === undefined &&
    (stepDetail(step) !== null ||
      stepProgress(step, working) !== null ||
      stepOutput(step, i18n) !== null);
  const note = failureNote({ failed: false, workedAround }, i18n);
  const line = (
    <>
      <Icon icon={glyph} size="sm" className="mt-px text-muted-foreground" />
      {step.fill !== undefined ? (
        <FillLine
          text={fillText(step.fill, i18n)}
          detail={fillDetail(step.fill, i18n)}
          filled={step.fill.outcome._tag === "filled"}
          tone={tone}
        />
      ) : step.formFill !== undefined ? (
        <FillLine
          text={formFillText(step.formFill, i18n)}
          detail={formFillDetail(step.formFill, i18n)}
          filled={step.formFill.outcome._tag === "filled"}
          tone={tone}
        />
      ) : (
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 wrap-break-word">
          <span>{stepText(step, working, i18n, phone)}</span>
          <FailNote note={note} tone={tone} />
        </span>
      )}
      {part === undefined ? (
        <StepStatus step={step} tone={tone} workedAround={workedAround} />
      ) : (
        <PartStatus {...part} tone={tone} />
      )}
      {more && (
        <Icon
          icon={ChevronRightIcon}
          size="sm"
          className={cn("mt-px text-muted-foreground", chevronClass)}
        />
      )}
    </>
  );
  return (
    <li className={cn("py-0.5 text-xs", (quiet || part?.mark === "notRun") && "opacity-60")}>
      {more ? (
        <Collapsible.Root>
          <Collapsible.Trigger
            className={cn(
              "pressable group -ms-1 flex min-h-7 w-full items-start gap-2 rounded-md px-1 py-1 text-start hover:bg-muted",
              touchTarget,
            )}
          >
            {line}
          </Collapsible.Trigger>
          <Collapsible.Panel className={panelClass}>
            <span className="flex flex-col items-start gap-1 ps-6 pb-1">
              <StepDetail step={step} />
              <StepProgress step={step} working={working} />
              <StepOutput step={step} />
            </span>
          </Collapsible.Panel>
        </Collapsible.Root>
      ) : (
        <div className="flex min-h-7 items-start gap-2 py-1">{line}</div>
      )}
      {step.image !== undefined && (
        <span className="flex ps-6 pb-1">
          <StepImage id={step.image.id} onOpen={onOpenImage} />
        </span>
      )}
    </li>
  );
}

/**
 * A browser batch as one line, "Used the browser · shop.example", never how
 * many steps, with why it stopped short, "didn’t work", "ran out of time",
 * which opens to each of its steps by its own words, as it ran: failed,
 * stopped and why, or not run.
 */
function BatchRow({
  step,
  batch,
  tone,
  workedAround,
  onOpenImage,
}: {
  readonly step: WorkStep;
  readonly batch: BatchParts;
  readonly tone: Tone;
  readonly workedAround: boolean;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const { i18n } = usePresentation();
  const { stop } = batch;
  const stopped = stop === null ? null : batchStopText(stop, i18n);
  const failure = failureNote(
    { failed: stop?.why === "failed" && !workedAround, workedAround },
    i18n,
  );
  return (
    <li className="py-0.5 text-xs">
      <Collapsible.Root>
        <Collapsible.Trigger
          className={cn(
            "pressable group -ms-1 flex min-h-7 w-full items-start gap-2 rounded-md px-1 py-1 text-start hover:bg-muted",
            touchTarget,
          )}
        >
          <Icon icon={WrenchIcon} size="sm" className="mt-px text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 wrap-break-word">
            <span>{stepText(step, tone.working, i18n)}</span>
            <SiteNote site={batch.site} />
            {stopped !== null && <Note className="text-muted-foreground">{stopped}</Note>}
            <FailNote note={failure} tone={tone} />
          </span>
          {/* Where it stopped short, the line says how it stands. */}
          {stop === null && <StepStatus step={step} tone={tone} workedAround={workedAround} />}
          <Icon
            icon={ChevronRightIcon}
            size="sm"
            className={cn("mt-px text-muted-foreground", chevronClass)}
          />
        </Collapsible.Trigger>
        <Collapsible.Panel className={panelClass}>
          <ol className="ms-1.5 flex flex-col border-s border-border ps-3">
            {batch.parts.map((part) => (
              <StepRow
                key={part.n}
                step={part.step}
                tone={tone}
                part={{ mark: part.mark, note: batchMarkText(part.mark, stop, i18n) }}
                onOpenImage={onOpenImage}
              />
            ))}
          </ol>
        </Collapsible.Panel>
      </Collapsible.Root>
    </li>
  );
}

/**
 * Steps alike in a row as one line, "Used the browser · shop.example", never
 * how many times, which opens to each of them, an update of the plan among
 * them dimmed. A failure the bot did not get past shows on the line, so it
 * needs no opening to be seen; one it worked around, in neutral words.
 */
function RunRow({
  run,
  tone,
  onOpenImage,
}: {
  readonly run: WorkRunRow;
  readonly tone: Tone;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const { i18n } = usePresentation();
  const first = run.counted[0];
  const glyph = stepIcon[first?.kind ?? "tool"];
  const failure = failureNote(run, i18n);
  return (
    <li className="py-0.5 text-xs">
      <Collapsible.Root>
        <Collapsible.Trigger
          className={cn(
            "pressable group -ms-1 flex min-h-7 w-full items-start gap-2 rounded-md px-1 py-1 text-start hover:bg-muted",
            touchTarget,
          )}
        >
          <Icon icon={glyph} size="sm" className="mt-px text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 wrap-break-word">
            <span>{runText(run, i18n)}</span>
            <SiteNote site={run.site} />
            <FailNote note={failure} tone={tone} />
          </span>
          {run.running && (
            <span className="mt-1 flex">
              <LiveMark />
            </span>
          )}
          <Icon
            icon={ChevronRightIcon}
            size="sm"
            className={cn("mt-px text-muted-foreground", chevronClass)}
          />
        </Collapsible.Trigger>
        <Collapsible.Panel className={panelClass}>
          <ol className="ms-1.5 flex flex-col border-s border-border ps-3">
            {run.steps.map((step) => (
              <StepRow
                key={step.id}
                step={step}
                tone={tone}
                quiet={!run.counted.includes(step)}
                onOpenImage={onOpenImage}
              />
            ))}
          </ol>
        </Collapsible.Panel>
      </Collapsible.Root>
    </li>
  );
}

/**
 * What a step worked on, as it was given, under its plain words: the command,
 * the path or the search, quiet and in monospace, for whoever opened the
 * steps to see it. Long ones wrap, so each reads in full without a pointer.
 */
function StepDetail({ step }: { readonly step: WorkStep }) {
  const detail = stepDetail(step);
  if (detail === null) return null;
  return (
    <span className="w-full font-mono text-2xs whitespace-pre-wrap text-muted-foreground wrap-anywhere">
      {step.kind === "command" || step.computer?.action === "run" ? (
        <CodeLines text={detail} />
      ) : (
        detail
      )}
    </span>
  );
}

/**
 * While a step runs, the last line it wrote, as a command on a computer
 * writes it: one quiet line in monospace, swapping in place as more comes.
 */
function StepProgress({ step, working }: { readonly step: WorkStep; readonly working: boolean }) {
  const progress = stepProgress(step, working);
  if (progress === null) return null;
  return (
    <span className="w-full truncate font-mono text-2xs text-muted-foreground">{progress}</span>
  );
}

/**
 * What a command on a computer wrote, once it ended: how it ended when that
 * was not with success, quietly, then its output. It is already one press
 * in, behind its step.
 */
function StepOutput({ step }: { readonly step: WorkStep }) {
  const { i18n } = usePresentation();
  const output = stepOutput(step, i18n);
  if (output === null) return null;
  const { text, ending } = output;
  return (
    <span className="flex w-full flex-col gap-1">
      {ending !== null && <span className="text-2xs text-muted-foreground">{ending}</span>}
      {text !== "" && (
        <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-2xs whitespace-pre-wrap text-muted-foreground wrap-anywhere">
          {text}
        </pre>
      )}
    </span>
  );
}

/**
 * A fill of a login or a form: which secret, then where it was filled, or why
 * it was not, in the tone a failure takes, with the page's origin as the
 * server checked it.
 */
function FillLine({
  text,
  detail,
  filled,
  tone,
}: {
  readonly text: string;
  readonly detail: string;
  readonly filled: boolean;
  readonly tone: Tone;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col wrap-break-word">
      <span>{text}</span>
      {detail !== "" && (
        <span className={filled ? "text-muted-foreground" : tone.failTone}>{detail}</span>
      )}
    </span>
  );
}

/**
 * The image a step looked at, small, in a frame of fixed size, so the list
 * never moves as it arrives; a click shows it large. One that cannot be had
 * any more says so in place of it.
 */
function StepImage({
  id,
  onOpen,
}: {
  readonly id: WorkImageId;
  readonly onOpen: (id: WorkImageId) => void;
}) {
  const { t } = usePresentation().i18n;
  const image = useImage({ _tag: "work", id });
  // A file that stopped decoding as an image since the server checked it is as gone.
  const [undrawable, setUndrawable] = useState(false);
  const frame = "size-16 shrink-0 overflow-hidden rounded-md border border-border bg-muted";
  if (image?._tag === "failed" || undrawable) {
    return (
      <span
        role="img"
        aria-label={t("work.image.unavailable")}
        title={t("work.image.unavailable")}
        className={cn(frame, "flex items-center justify-center text-muted-foreground")}
      >
        <Icon icon={ImageOffIcon} />
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(id)}
      aria-label={t("work.image.open")}
      className={cn("pressable hover:opacity-90", frame)}
    >
      {image?._tag === "shown" && (
        <img
          src={image.url}
          alt=""
          onError={() => setUndrawable(true)}
          className="size-full object-cover"
        />
      )}
    </button>
  );
}

/** A failed turn's line in the blocked tone; any other ending's quiet. */
const endTone = (fold: WorkFoldEntry) =>
  fold.status._tag === "finished" && fold.status.ending === "failed"
    ? "text-blocked"
    : "text-muted-foreground";

/**
 * The row with the bot's face: the bot at list size in its state, and a line
 * beside it. While its turn runs, what it is trying to do, in a few plain
 * words, swapping as that changes, with three dots while it gets on with it;
 * once the turn has ended with little ones it handed off still out, that it
 * is working. Once there are steps, a press on the line opens them; nothing
 * else on the row says so, so it stays calm. Assistive technology reads the
 * line once, not the visible line a second time as it swaps; the
 * conversation's header says each new line aloud.
 */
function FaceLine({
  bot,
  lastEntry,
  running,
  hasSteps,
  plan,
  face,
  anchor,
}: {
  readonly bot: Bot;
  /** The bot's latest entry, so its avatar speaks while a message of its own arrives. */
  readonly lastEntry: EntryPreview | null;
  /** Whether its turn runs, so the line says what the bot does now. */
  readonly running: boolean;
  readonly hasSteps: boolean;
  /** The turn's plan, whose step under way is what the line says. */
  readonly plan: Plan | null;
  /** The bot's face, for its little ones to make it answer. */
  readonly face: RefObject<AvatarHandle | null>;
  /** What frames that face: its little ones come out from under it. */
  readonly anchor: RefObject<HTMLSpanElement | null>;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const offline = useOffline();
  const line: StatusLine = running
    ? turnLine(bot, offline, ctx, plan)
    : { text: t("presence.working"), tone: "default" };
  const card = useBotCard(bot.id);
  // The dots say it gets on with it: not while it waits, is quiet, or is out of touch.
  const words = (
    <>
      <span aria-hidden className="flex min-w-0 items-center gap-1.5">
        <SwapText text={line.text} className={toneClass[line.tone]} />
        {line.tone === "default" && <Working small />}
      </span>
      <span className="sr-only">{line.text}</span>
    </>
  );
  return (
    <div className="flex min-h-8 items-center gap-2.5 text-xs">
      {/* Above its little ones, which come out from behind it. Under a resting pointer, it opens its card. */}
      <span ref={anchor} {...card.hover} {...cardFace} className="relative z-2 flex shrink-0">
        <LiveBotAvatar bot={bot} lastEntry={lastEntry} size={24} ref={face} />
      </span>
      {hasSteps ? (
        <Collapsible.Trigger
          aria-label={`${line.text}. ${t("work.showSteps")}`}
          className={cn(
            "pressable -ms-1 flex min-h-7 min-w-0 items-center rounded-md px-1 text-start hover:bg-muted",
            touchTarget,
          )}
        >
          {words}
        </Collapsible.Trigger>
      ) : (
        <span className="flex min-w-0 flex-1 items-center">{words}</span>
      )}
    </div>
  );
}

/**
 * A step's mark (`stepMark`), only where it says something: running, or
 * failed in the tone failures take, unless the bot got past it. A step done
 * has none: done is how steps end.
 */
function StepStatus({
  step,
  tone,
  workedAround,
}: {
  readonly step: WorkStep;
  readonly tone: Tone;
  readonly workedAround: boolean;
}) {
  const { t } = usePresentation().i18n;
  switch (stepMark(step, tone.working)) {
    case "running":
      return (
        <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
          <LiveMark />
          {t("work.stepRunning")}
        </span>
      );
    case "failed":
      return workedAround ? null : (
        <Icon icon={XIcon} size="sm" className={tone.failTone} label={t("work.stepFailed")} />
      );
    case "completed":
    case null:
      return null;
  }
}

/** A batch's step's mark (`batchParts`): failed, or in words why it did not finish; none once done. */
function PartStatus({
  mark,
  note,
  tone,
}: {
  readonly mark: BatchStepMark;
  readonly note: string | null;
  readonly tone: Tone;
}) {
  const { t } = usePresentation().i18n;
  switch (mark) {
    case "failed":
      return <Icon icon={XIcon} size="sm" className={tone.failTone} label={t("work.stepFailed")} />;
    case "stopped":
    case "notRun":
      return <span className="shrink-0 text-2xs text-muted-foreground">{note}</span>;
    case "completed":
    case null:
      return null;
  }
}
