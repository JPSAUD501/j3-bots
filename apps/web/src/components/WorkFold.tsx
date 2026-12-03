// SPDX-License-Identifier: AGPL-3.0-or-later
import { Collapsible } from "@base-ui/react/collapsible";
import type { Bot, EntryPreview, WorkFoldEntry, WorkImageId, WorkStep } from "@j3-bots/contracts";
import {
  BotIcon,
  CheckIcon,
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
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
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
import { resolveAvatar, springs } from "@j3-bots/design-tokens";
import { useBots, usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { play } from "../lib/motion";
import { touchTarget } from "../lib/touchTarget";
import {
  batchMarkText,
  batchStopText,
  fillDetail,
  fillText,
  formFillDetail,
  formFillText,
  runFailedText,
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
 * Plays the change of `root`'s height when its turn ends on screen, and again
 * when the little ones it handed off are home: the plan's card folds into its
 * line, the row into its own, and what follows the row closes up on `slide`
 * instead of jumping. `stage` is what the row shows; a row never goes back to
 * an earlier one. The height it starts from is the one last laid out, which
 * an observer keeps, since the little ones' block moves it between renders.
 */
function useFoldedHeight(root: RefObject<HTMLDivElement | null>, stage: string) {
  const height = useRef<number | null>(null);
  const shown = useRef(stage);
  useEffect(() => {
    const element = root.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      height.current = element.offsetHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);
  useLayoutEffect(() => {
    const element = root.current;
    const from = height.current;
    if (element === null || stage === shown.current) return;
    shown.current = stage;
    const to = element.offsetHeight;
    if (from === null || Math.abs(from - to) < 2) return;
    play(
      element,
      [
        { height: `${from}px`, overflow: "clip" },
        { height: `${to}px`, overflow: "clip" },
      ],
      springs.slide,
    );
  }, [root, stage]);
}

/**
 * A turn's work in one row. While the turn runs: a small copy of the bot and
 * one line saying, in plain words, what it is doing now; under it, the bot's
 * little ones while part of the work runs in parallel, and the turn's plan as
 * a short card. When it ends, the plan folds into a line of its own, "Plan
 * done, 4 of 4", and the row into one quiet line, "Worked · 6 steps", that
 * opens to every step, as the running row does once there are steps. Little
 * ones the turn handed off keep the bot's face and the row's "Working" until
 * the last is home (decision 0095). Never opens by itself.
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
  const { t, plural } = ctx.i18n;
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
      className="mt-3 max-w-(--layout-card-width) self-start data-live:w-full"
      {...(withFace ? { "data-live": "" } : {})}
    >
      {row.shape !== "folded" && author !== undefined ? (
        <FaceLine
          bot={author}
          lastEntry={live?.lastEntry ?? null}
          running={live !== null}
          hasSteps={hasSteps}
          run={fold?.run ?? null}
          face={face}
          anchor={anchor}
        />
      ) : fold !== null && !hasSteps ? (
        // A turn stopped or failed before its first step: how it ended, with nothing to open.
        <p
          className={cn(
            "flex min-h-8 items-center text-xs",
            folding && "arrive-pop origin-left",
            endTone(fold),
          )}
        >
          {workFoldTitle(fold, ctx)}
        </p>
      ) : fold !== null ? (
        <Collapsible.Trigger
          className={cn(
            "pressable group -ms-2 flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs hover:bg-muted hover:text-foreground",
            touchTarget,
            folding && "arrive-pop origin-left",
            endTone(fold),
          )}
        >
          <Icon
            icon={ChevronRightIcon}
            size="sm"
            className="transition-transform duration-(--duration-pop) ease-pop group-data-panel-open:rotate-90"
          />
          {/* A fold whose turn this client no longer sees running carries the quiet live mark. */}
          {fold.status._tag === "running" && <LiveMark />}
          <span>{workFoldTitle(fold, ctx)}</span>
          {/* The dot is its own item, so the line's gap stands on both sides of it. */}
          <span className="text-muted-foreground">·</span>
          <span className="text-muted-foreground">{plural("work.steps", fold.stepCount)}</span>
        </Collapsible.Trigger>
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
        <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0">
          {steps === null ? (
            <p className="py-2 ps-5 text-xs text-muted-foreground">{t("work.loading")}</p>
          ) : (
            <WorkStepRows
              steps={steps}
              working={working}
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
 * Steps as a turn's fold lists them: each in plain words, runs of steps alike
 * as one line that opens, and where the bot said something. `working` while
 * the work they belong to goes on (`stepMark`).
 */
export function WorkStepRows({
  steps,
  working,
  saidAt = NOTHING_SAID,
  onOpenImage,
}: {
  readonly steps: ReadonlyArray<WorkStep>;
  readonly working: boolean;
  readonly saidAt?: ReadonlyArray<number>;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  return (
    <ol className="mt-1.5 flex flex-col border-s border-border ps-3 ms-1.5">
      {workRows(steps, saidAt, working).map((row) => (
        <Row key={rowKey(row)} row={row} working={working} onOpenImage={onOpenImage} />
      ))}
    </ol>
  );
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
  working,
  onOpenImage,
}: {
  readonly row: WorkRow;
  readonly working: boolean;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const { t } = usePresentation().i18n;
  switch (row._tag) {
    case "step": {
      const batch = batchParts(row.step);
      return batch === null ? (
        <StepRow step={row.step} working={working} onOpenImage={onOpenImage} />
      ) : (
        <BatchRow step={row.step} batch={batch} working={working} onOpenImage={onOpenImage} />
      );
    }
    case "run":
      return <RunRow run={row} working={working} onOpenImage={onOpenImage} />;
    case "said":
      return (
        <li className="flex min-h-7 items-start gap-2 py-1 text-xs text-muted-foreground">
          <Icon icon={MessageCircleIcon} size="sm" className="mt-px" />
          <span>{t("work.said")}</span>
        </li>
      );
  }
}

/** One step: its plain words, what it worked on, and how it stands. */
function StepRow({
  step,
  working,
  quiet = false,
  part,
  onOpenImage,
}: {
  readonly step: WorkStep;
  readonly working: boolean;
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
  const phone = usePhoneStepWords(i18n.locale, step.phone !== undefined);
  const glyph = stepIcon[step.kind];
  return (
    <li
      className={cn(
        "flex min-h-7 items-start gap-2 py-1 text-xs",
        (quiet || part?.mark === "notRun") && "opacity-60",
      )}
    >
      <Icon icon={glyph} size="sm" className="mt-px text-muted-foreground" />
      {step.fill !== undefined ? (
        <FillLine
          text={fillText(step.fill, i18n)}
          detail={fillDetail(step.fill, i18n)}
          filled={step.fill.outcome._tag === "filled"}
        />
      ) : step.formFill !== undefined ? (
        <FillLine
          text={formFillText(step.formFill, i18n)}
          detail={formFillDetail(step.formFill, i18n)}
          filled={step.formFill.outcome._tag === "filled"}
        />
      ) : (
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1 wrap-break-word">
          <span>{stepText(step, working, i18n, phone)}</span>
          <StepDetail step={step} />
          <StepProgress step={step} working={working} />
          <StepOutput step={step} />
          {step.image !== undefined && <StepImage id={step.image.id} onOpen={onOpenImage} />}
        </span>
      )}
      {part === undefined ? <StepStatus step={step} working={working} /> : <PartStatus {...part} />}
    </li>
  );
}

/**
 * A browser batch as one line, "Used the browser · 6 steps", with where it
 * stopped short, "step 3 failed", which opens to each of its steps by its
 * own words, marked as it ran: done, failed, stopped and why, or not run.
 */
function BatchRow({
  step,
  batch,
  working,
  onOpenImage,
}: {
  readonly step: WorkStep;
  readonly batch: BatchParts;
  readonly working: boolean;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const { i18n } = usePresentation();
  const { stop } = batch;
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
            <span>{stepText(step, working, i18n)}</span>
            {stop !== null && (
              <span className={stop.why === "failed" ? "text-blocked" : "text-muted-foreground"}>
                · {batchStopText(stop, i18n)}
              </span>
            )}
          </span>
          {/* Where it stopped short, the line says how it stands. */}
          {stop === null && <StepStatus step={step} working={working} />}
          <Icon
            icon={ChevronRightIcon}
            size="sm"
            className="mt-px text-muted-foreground transition-transform duration-(--duration-pop) ease-pop group-data-panel-open:rotate-90"
          />
        </Collapsible.Trigger>
        <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0">
          <ol className="ms-1.5 flex flex-col border-s border-border ps-3">
            {batch.parts.map((part) => (
              <StepRow
                key={part.n}
                step={part.step}
                working={working}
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
 * Steps alike in a row as one line, "Used the browser 10 times · 1 failed",
 * which opens to each of them, an update of the plan among them dimmed.
 * Its failures show on the line, so they need no opening to be seen.
 */
function RunRow({
  run,
  working,
  onOpenImage,
}: {
  readonly run: WorkRunRow;
  readonly working: boolean;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const { i18n } = usePresentation();
  const first = run.counted[0];
  const glyph = stepIcon[first?.kind ?? "tool"];
  const failed = runFailedText(run, i18n);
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
            {run.site !== null && (
              <span className="font-mono text-2xs text-muted-foreground">{run.site}</span>
            )}
            {failed !== null && <span className="text-blocked">· {failed}</span>}
          </span>
          {run.running && (
            <span className="mt-1 flex">
              <LiveMark />
            </span>
          )}
          <Icon
            icon={ChevronRightIcon}
            size="sm"
            className="mt-px text-muted-foreground transition-transform duration-(--duration-pop) ease-pop group-data-panel-open:rotate-90"
          />
        </Collapsible.Trigger>
        <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0">
          <ol className="ms-1.5 flex flex-col border-s border-border ps-3">
            {run.steps.map((step) => (
              <StepRow
                key={step.id}
                step={step}
                working={working}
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
 * What a command on a computer wrote, once it ended, folded: how it ended
 * when that was not with success, then its output for whoever opens it.
 */
function StepOutput({ step }: { readonly step: WorkStep }) {
  const { i18n } = usePresentation();
  const output = stepOutput(step, i18n);
  if (output === null) return null;
  const { text, ending } = output;
  return (
    <Collapsible.Root className="w-full">
      <Collapsible.Trigger
        disabled={text === ""}
        className="pressable group -ms-1 flex items-center gap-1 rounded-md px-1 text-2xs text-muted-foreground enabled:hover:bg-muted"
      >
        {text !== "" && (
          <Icon
            icon={ChevronRightIcon}
            size="xs"
            className="transition-transform duration-(--duration-pop) ease-pop group-data-panel-open:rotate-90"
          />
        )}
        <span>{i18n.t("computer.step.output")}</span>
        {ending !== null && <span className="text-blocked">· {ending}</span>}
      </Collapsible.Trigger>
      <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0">
        <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-2xs whitespace-pre-wrap text-muted-foreground wrap-anywhere">
          {text}
        </pre>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

/**
 * A fill of a login or a form: which secret, then where it was filled, or why
 * it was not, in the blocked tone, with the page's origin as the server checked it.
 */
function FillLine({
  text,
  detail,
  filled,
}: {
  readonly text: string;
  readonly detail: string;
  readonly filled: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col wrap-break-word">
      <span>{text}</span>
      {detail !== "" && (
        <span className={filled ? "text-muted-foreground" : "text-blocked"}>{detail}</span>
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
 * beside it. While its turn runs, what it is doing now, in plain words,
 * swapping as it moves to a new step; once the turn has ended with little ones
 * it handed off still out, that it is working. Once there are steps, a chevron
 * opens them. Assistive technology reads the line once, not the visible line a
 * second time as it swaps; the conversation's header says each new line aloud.
 */
function FaceLine({
  bot,
  lastEntry,
  running,
  hasSteps,
  run,
  face,
  anchor,
}: {
  readonly bot: Bot;
  /** The bot's latest entry, so its avatar speaks while a message of its own arrives. */
  readonly lastEntry: EntryPreview | null;
  /** Whether its turn runs, so the line says what the bot does now. */
  readonly running: boolean;
  readonly hasSteps: boolean;
  /** The run of steps alike the turn is on, which the line counts. */
  readonly run: WorkFoldEntry["run"];
  /** The bot's face, for its little ones to make it answer. */
  readonly face: RefObject<AvatarHandle | null>;
  /** What frames that face: its little ones come out from under it. */
  readonly anchor: RefObject<HTMLSpanElement | null>;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const offline = useOffline();
  const line: StatusLine = running
    ? turnLine(bot, offline, ctx, run)
    : { text: t("presence.working"), tone: "default" };
  const card = useBotCard(bot.id);
  return (
    <div className="flex min-h-8 items-center gap-2.5 text-xs">
      {/* Above its little ones, which come out from behind it. Under a resting pointer, it opens its card. */}
      <span ref={anchor} {...card.hover} {...cardFace} className="relative z-2 flex shrink-0">
        <LiveBotAvatar bot={bot} lastEntry={lastEntry} size={24} ref={face} />
      </span>
      <span className="min-w-0 flex-1">
        <span aria-hidden>
          <SwapText text={line.text} className={toneClass[line.tone]} />
        </span>
        <span className="sr-only">{line.text}</span>
      </span>
      {hasSteps && (
        <Collapsible.Trigger
          aria-label={t("work.showSteps")}
          className={cn(
            "pressable pressable-round group -me-1.5 flex size-7 shrink-0 items-center justify-center rounded-pill text-muted-foreground hover:bg-muted hover:text-foreground",
            touchTarget,
          )}
        >
          <Icon
            icon={ChevronRightIcon}
            size="sm"
            className="transition-transform duration-(--duration-pop) ease-pop group-data-panel-open:rotate-90"
          />
        </Collapsible.Trigger>
      )}
    </div>
  );
}

/** A step's mark (`stepMark`): running, done or failed, or none. */
function StepStatus({ step, working }: { step: WorkStep; working: boolean }) {
  const { t } = usePresentation().i18n;
  switch (stepMark(step, working)) {
    case "running":
      return (
        <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
          <LiveMark />
          {t("work.stepRunning")}
        </span>
      );
    case "failed":
      return <Icon icon={XIcon} size="sm" className="text-blocked" label={t("work.stepFailed")} />;
    case "completed":
      return (
        <Icon
          icon={CheckIcon}
          size="sm"
          className="text-muted-foreground"
          label={t("work.stepDone")}
        />
      );
    case null:
      return null;
  }
}

/** A batch's step's mark (`batchParts`): done or failed, or in words why it did not finish. */
function PartStatus({
  mark,
  note,
}: {
  readonly mark: BatchStepMark;
  readonly note: string | null;
}) {
  const { t } = usePresentation().i18n;
  switch (mark) {
    case "completed":
      return (
        <Icon
          icon={CheckIcon}
          size="sm"
          className="text-muted-foreground"
          label={t("work.stepDone")}
        />
      );
    case "failed":
      return <Icon icon={XIcon} size="sm" className="text-blocked" label={t("work.stepFailed")} />;
    case "stopped":
    case "notRun":
      return <span className="shrink-0 text-2xs text-muted-foreground">{note}</span>;
    case null:
      return null;
  }
}
