// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BatchParts,
  batchParts,
  type BatchStepMark,
  shownPlan,
  type WorkRow,
  type WorkRunRow,
  workRows,
} from "@j3-bots/client-runtime/presentation";
import {
  useJ3Client,
  usePhoneStepWords,
  useTurnRow,
  useWorkSteps,
} from "@j3-bots/client-runtime/react";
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
import type {
  Bot,
  BotId,
  EntryPreview,
  Plan,
  WorkFoldEntry,
  WorkImageId,
  WorkStep,
} from "@j3-bots/contracts";
import {
  Bot as BotIcon,
  ChevronRight,
  Ellipsis,
  FileText,
  Globe,
  ImageOff,
  type LucideIcon,
  MessageCircle,
  Pencil,
  Search,
  Terminal,
  Wrench,
  X,
} from "lucide-react-native";
import { reanimatedSpring, resolveAvatar, springs } from "@j3-bots/design-tokens";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { Text } from "../text.tsx";
import type { AvatarHandle } from "../components/avatar/BotAvatar.tsx";
import { LiveBotAvatar, useOffline } from "../components/avatar/mood.tsx";
import { Icon } from "../components/Icon.tsx";
import { Working } from "../components/States.tsx";
import { toneClass } from "../components/RosterRow.tsx";
import { SwapText } from "../components/SwapText.tsx";
import { enteringWhen, settleIn } from "../motion.ts";
import { useBotProfiles, useBots, usePresentation } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { useImage } from "../platform/images.ts";
import { AnimatedView } from "./animated.ts";
import { useFileOpener } from "./FileOpener.tsx";
import { LiveMark } from "./LiveMark.tsx";
import { LittleOneRow } from "./LittleOneRow.tsx";
import { LittleOnes } from "./LittleOnes.tsx";
import { PlanCard, PlanLine } from "./PlanCard.tsx";

const stepIcon = {
  command: Terminal,
  edit: Pencil,
  read: FileText,
  search: Search,
  web: Globe,
  tool: Wrench,
  delegation: BotIcon,
  other: Ellipsis,
} as const satisfies Record<WorkStep["kind"], LucideIcon>;

/** The bot of a turn under way, as its row shows it. */
export interface TurnBot {
  readonly bot: Bot;
  /** The bot's latest entry, so its avatar speaks while a message of its own arrives. */
  readonly lastEntry: EntryPreview | null;
}

/**
 * A turn's work in one row. While the turn runs: a small copy of the bot and
 * one short line saying, in plain words, what it is trying to do, with three
 * dots, never how many steps; under it, the bot's little ones while part of
 * the work runs in parallel, and the turn's plan as a short card. A press on
 * the line opens the steps so far. When it ends, the plan folds into a line of
 * its own, "Plan done, 4 of 4", and the row, which the conversation shows under
 * the reply, into a small muted "See what it did" that opens to every step; a
 * turn that stopped or failed says so before it. Little ones the turn handed
 * off keep the bot's face and the row's "Working" until the last is home
 * (decision 0095). Never opens by itself; its steps are read only while it is
 * open.
 */
export function WorkFold({
  fold,
  live,
  saidAt,
}: {
  /** The turn's fold; null for a turn under way that has done no work yet. */
  readonly fold: WorkFoldEntry | null;
  /** While the turn runs, its bot: the row says what it is doing, and for how long. */
  readonly live: TurnBot | null;
  /**
   * When the bot said something during the turn, in epoch milliseconds: a
   * run of steps alike ends there (`workRows`).
   */
  readonly saidAt: ReadonlyArray<number>;
}) {
  const [open, setOpen] = useState(false);
  // The plan folds into its line once the turn it showed ends; one that was over when it mounted is just there.
  const [wasLive, setWasLive] = useState(live !== null);
  if (live !== null && !wasLive) setWasLive(true);
  const turnEnded = live === null && wasLive;
  // The row keeps the bot's face while its turn runs and while little ones it handed off are out.
  const row = useTurnRow(fold, live !== null);
  const { folding } = row;
  const toggle = () => setOpen((was) => !was);
  // The turn's plan and little ones, and the bot whose they are: the one at work, or the fold's author.
  const face = useRef<AvatarHandle>(null);
  const profiles = useBotProfiles();
  const author =
    live?.bot ?? (fold?.author._tag === "bot" ? profiles.get(fold.author.botId) : undefined);
  const work = fold?.work ?? null;
  const plan = shownPlan(work);
  return (
    <View className={`${row.shape === "folded" ? "mt-0.5" : "mt-2"} px-4`}>
      {row.shape !== "folded" && author !== undefined ? (
        <FaceLine
          botId={author.id}
          live={live}
          hasSteps={fold !== null && fold.stepCount > 0}
          plan={work?.plan ?? null}
          open={open}
          onToggle={toggle}
          face={face}
        />
      ) : fold !== null ? (
        <AnimatedView {...enteringWhen(folding, settleIn(springs.pop))}>
          <EndLine fold={fold} open={open} onToggle={toggle} />
        </AnimatedView>
      ) : null}
      {/* For a row seen with the bot's face, and through its fold, so the block it took closes instead of jumping shut. */}
      {author !== undefined && (row.shape !== "folded" || folding) && (
        <LittleOnes
          littleOnes={work?.littleOnes ?? null}
          botId={author.id}
          live={row.shape !== "folded"}
          avatar={author.profile.avatar}
          face={face}
          onDrawn={row.drawn}
        />
      )}
      {live !== null && plan !== null && (
        <PlanCard plan={plan} tint={resolveAvatar(live.bot.profile.avatar).color} />
      )}
      {open && fold !== null && fold.stepCount > 0 && (
        <AnimatedView entering={opening} exiting={closing}>
          <Steps
            foldId={fold.id}
            working={fold.status._tag === "running"}
            turnFailed={failedOf(fold)}
            saidAt={saidAt}
          />
          {/* Every little one of the turn, those that are home too, each opening what it did. */}
          {author !== undefined && work !== null && work.littleOnes.ones.length > 0 && (
            <View className="ms-1.5 border-s border-border ps-3">
              {work.littleOnes.ones.map((one) => (
                <LittleOneRow
                  key={one.id}
                  one={one}
                  avatar={author.profile.avatar}
                  botId={author.id}
                />
              ))}
            </View>
          )}
        </AnimatedView>
      )}
      {live === null && plan !== null && <PlanLine plan={plan} folding={turnEnded} />}
    </View>
  );
}

/** A chevron that turns a quarter on `pop` as what it opens opens. */
function useChevron(open: boolean) {
  const turn = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    turn.set(withSpring(open ? 1 : 0, reanimatedSpring(springs.pop)));
  }, [open, turn]);
  return useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 90}deg` }] }));
}

const failedOf = (fold: WorkFoldEntry) =>
  fold.status._tag === "finished" && fold.status.ending === "failed";

/**
 * A fold's line once its turn has ended, under the reply: a small muted "See
 * what it did" that opens the steps, with no count and no chevron, after how
 * the turn ended when it did not end well, "Stopped", "Failed" in the blocked
 * tone. A turn stopped or failed before its first step says only that. A fold
 * this client no longer sees running says it works, with the quiet live mark.
 */
function EndLine({
  fold,
  open,
  onToggle,
}: {
  readonly fold: WorkFoldEntry;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const { status } = fold;
  const hasSteps = fold.stepCount > 0;
  const ended = status._tag === "finished" && status.ending === "completed";
  if (ended && !hasSteps) return null;
  return (
    <View className="min-h-8 flex-row items-center gap-2">
      {status._tag === "running" && <LiveMark />}
      {!ended && (
        <Text className={`text-2xs ${failedOf(fold) ? "text-blocked" : "text-muted-foreground"}`}>
          {workFoldTitle(fold, ctx)}
        </Text>
      )}
      {hasSteps && (
        <PressScale
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
          frame={{ alignSelf: "flex-start", marginStart: -4 }}
          className="min-h-11 justify-center rounded-md px-1"
        >
          <Text className={`text-2xs ${open ? "text-foreground" : "text-muted-foreground"}`}>
            {t("work.seeWhatItDid")}
          </Text>
        </PressScale>
      )}
    </View>
  );
}

/**
 * The row with the bot's face: the bot at list size in its state, and a line
 * beside it. While its turn runs, what it is trying to do, in a few plain
 * words, swapping as that changes, with three dots while it gets on with it;
 * once the turn has ended with little ones it handed off still out, that it
 * is working. Once there are steps, a press on the line opens them; nothing
 * else on the row says so, so it stays calm. The header says each new line
 * aloud.
 */
function FaceLine({
  botId,
  live,
  hasSteps,
  plan,
  open,
  onToggle,
  face,
}: {
  readonly botId: BotId;
  /** While its turn runs, the bot, so the line says what it does now. */
  readonly live: TurnBot | null;
  readonly hasSteps: boolean;
  /** The turn's plan, whose step under way is what the line says. */
  readonly plan: Plan | null;
  readonly open: boolean;
  readonly onToggle: () => void;
  /** The bot's face, for its little ones to make it answer. */
  readonly face: RefObject<AvatarHandle | null>;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const offline = useOffline();
  // Read here, not by the row, so a folded one does not draw again with each step of its bot.
  const inRoster = useBots().get(botId);
  const bot = live?.bot ?? inRoster;
  if (bot === undefined) return null;
  const line: StatusLine =
    live !== null
      ? turnLine(bot, offline, ctx, plan)
      : { text: t("presence.working"), tone: "default" };
  const words = (
    <>
      <LiveBotAvatar bot={bot} lastEntry={live?.lastEntry ?? null} size={24} ref={face} />
      <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
        <View className="min-w-0 shrink">
          <SwapText text={line.text} className={`text-xs ${toneClass[line.tone]}`} />
        </View>
        {/* The dots say it gets on with it: not while it waits, is quiet, or is out of touch. */}
        {line.tone === "default" && <Working small />}
      </View>
    </>
  );
  return (
    // Drawn over its little ones, which come out from behind the bot's face.
    <View style={styles.above} className="min-h-11 flex-row items-center">
      {hasSteps ? (
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={`${line.text}. ${t("work.showSteps")}`}
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
          frame={{ flex: 1 }}
          className="min-h-11 flex-row items-center gap-2.5"
        >
          {words}
        </PressScale>
      ) : (
        <View
          accessible
          accessibilityLabel={line.text}
          className="min-w-0 flex-1 flex-row items-center gap-2.5"
        >
          {words}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  above: { zIndex: 1 },
  quiet: { opacity: 0.6 },
});

/** The steps fade in as the fold opens and out as it closes; at once under reduced motion. */
const opening = FadeIn.duration(180);
const closing = FadeOut.duration(140);

/** The fold's steps. `working`: its turn has not ended (`stepText`, `stepMark`). */
function Steps({
  foldId,
  working,
  turnFailed,
  saidAt,
}: {
  readonly foldId: WorkFoldEntry["id"];
  readonly working: boolean;
  readonly turnFailed: boolean;
  readonly saidAt: ReadonlyArray<number>;
}) {
  const { t } = usePresentation().i18n;
  const state = useWorkSteps(foldId);
  if (state === null || state.phase === "loading") {
    return <Text className="py-2 ps-5 text-xs text-muted-foreground">{t("work.loading")}</Text>;
  }
  return (
    <WorkSteps steps={state.steps} working={working} turnFailed={turnFailed} saidAt={saidAt} />
  );
}

/** How a fold's rows read: whether their work goes on, and the tone a failure takes. */
interface Tone {
  readonly working: boolean;
  readonly failText: "text-blocked" | "text-muted-foreground";
  readonly failIcon: "accent-blocked" | "accent-muted-foreground";
}

/**
 * Steps as a work fold lists them, by a rule at their start: each step, steps
 * alike in a row as one line that opens, and where the bot said something.
 * `working`: the work they belong to has not ended (`stepText`, `stepMark`).
 * A failure the bot worked around reads as a neutral note; any other is quiet
 * unless the whole turn failed (`turnFailed`).
 */
export function WorkSteps({
  steps,
  working,
  turnFailed = false,
  saidAt,
}: {
  readonly steps: ReadonlyArray<WorkStep>;
  readonly working: boolean;
  readonly turnFailed?: boolean;
  readonly saidAt: ReadonlyArray<number>;
}) {
  const tone: Tone = turnFailed
    ? { working, failText: "text-blocked", failIcon: "accent-blocked" }
    : { working, failText: "text-muted-foreground", failIcon: "accent-muted-foreground" };
  return (
    <View className="ms-1.5 border-s border-border ps-3">
      {workRows(steps, saidAt, working).map((row) => (
        <Row key={rowKey(row)} row={row} tone={tone} />
      ))}
    </View>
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
function Row({ row, tone }: { readonly row: WorkRow; readonly tone: Tone }) {
  const { t } = usePresentation().i18n;
  switch (row._tag) {
    case "step": {
      const batch = batchParts(row.step);
      return batch === null ? (
        <StepRow step={row.step} tone={tone} workedAround={row.workedAround} />
      ) : (
        <BatchRow step={row.step} batch={batch} tone={tone} workedAround={row.workedAround} />
      );
    }
    case "run":
      return <RunRow run={row} tone={tone} />;
    case "said":
      return (
        <View className="min-h-7 flex-row items-start gap-2 py-1">
          <View className="mt-px">
            <Icon icon={MessageCircle} size="sm" color="accent-muted-foreground" />
          </View>
          <Text className="text-xs text-muted-foreground">{t("work.said")}</Text>
        </View>
      );
  }
}

/** A note after a line's words, kept with its dot so the dot never ends a line alone. */
const noted = (text: string) => `·\u00a0${text}`;

/** Where a line's browser steps went, after its words: "· shop.example", in monospace. */
function SiteNote({ site }: { readonly site: string | null }) {
  if (site === null) return null;
  return (
    <Text className="text-2xs text-muted-foreground">
      {"·\u00a0"}
      <Text className="font-mono">{site}</Text>
    </Text>
  );
}

/**
 * A failure on a line (`failureNote`): one the bot did not get past in the
 * tone a failure takes in its turn, one it worked around muted.
 */
function FailNote({ note, tone }: { readonly note: FailureNote | null; readonly tone: Tone }) {
  if (note === null) return null;
  return (
    <Text className={`text-xs ${note.failed ? tone.failText : "text-muted-foreground"}`}>
      {noted(note.text)}
    </Text>
  );
}

/**
 * One step in plain words, with no mark once it is done, dimmed when `quiet`:
 * what it worked on, the command and what it wrote, wait one press further
 * in, behind a small chevron, for whoever wants them. A failure the bot
 * worked around says so in neutral words beside it.
 */
function StepRow({
  step,
  tone,
  workedAround = false,
  quiet = false,
  part,
}: {
  readonly step: WorkStep;
  readonly tone: Tone;
  /** It failed and a step after it worked: the bot found another way. */
  readonly workedAround?: boolean;
  /** Listed inside a run it does not count in, as an update of the plan. */
  readonly quiet?: boolean;
  /**
   * For a step of a browser batch, its mark there in place of the step's own,
   * and in words why it did not finish; one that did not run is dimmed.
   */
  readonly part?: { readonly mark: BatchStepMark; readonly note: string | null };
}) {
  const { i18n } = usePresentation();
  const { working } = tone;
  const [open, setOpen] = useState(false);
  const chevron = useChevron(open);
  const phone = usePhoneStepWords(i18n.locale, step.phone !== undefined);
  const fill = step.fill ?? step.formFill;
  const more =
    fill === undefined &&
    (stepDetail(step) !== null ||
      stepProgress(step, working) !== null ||
      stepOutput(step, i18n) !== null);
  const text = stepText(step, working, i18n, phone);
  const note = failureNote({ failed: false, workedAround }, i18n);
  const line = (
    <>
      <View className="mt-px">
        <Icon icon={stepIcon[step.kind]} size="sm" color="accent-muted-foreground" />
      </View>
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
        <View className="flex-1 flex-row flex-wrap items-baseline gap-x-1.5">
          <Text selectable={!more} className="text-xs text-foreground">
            {text}
          </Text>
          <FailNote note={note} tone={tone} />
        </View>
      )}
      {part === undefined ? (
        <StepStatus step={step} tone={tone} workedAround={workedAround} />
      ) : (
        <PartStatus {...part} tone={tone} />
      )}
      {more && (
        <AnimatedView style={chevron}>
          <Icon icon={ChevronRight} size="sm" color="accent-muted-foreground" />
        </AnimatedView>
      )}
    </>
  );
  return (
    <View style={quiet || part?.mark === "notRun" ? styles.quiet : undefined}>
      {more ? (
        <PressScale
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={note === null ? text : `${text}, ${note}`}
          onPress={() => setOpen((was) => !was)}
          className="min-h-11 flex-row items-start gap-2 py-1"
        >
          {line}
        </PressScale>
      ) : (
        <View className="min-h-7 flex-row items-start gap-2 py-1">{line}</View>
      )}
      {open && (
        <AnimatedView entering={opening} exiting={closing} className="items-start gap-1 ps-6 pb-1">
          <StepDetail step={step} />
          <StepProgress step={step} working={working} />
          <StepOutput step={step} />
        </AnimatedView>
      )}
      {step.image !== undefined && (
        <View className="ps-6 pb-1">
          <StepImage id={step.image.id} />
        </View>
      )}
    </View>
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
}: {
  readonly step: WorkStep;
  readonly batch: BatchParts;
  readonly tone: Tone;
  readonly workedAround: boolean;
}) {
  const { i18n } = usePresentation();
  const [open, setOpen] = useState(false);
  const chevron = useChevron(open);
  const { stop } = batch;
  const text = stepText(step, tone.working, i18n);
  const stopped = stop === null ? null : batchStopText(stop, i18n);
  const { site } = batch;
  const failure = failureNote(
    { failed: stop?.why === "failed" && !workedAround, workedAround },
    i18n,
  );
  return (
    <View>
      <PressScale
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={[text, site, stopped, failure?.text ?? null]
          .filter((part) => part !== null)
          .join(", ")}
        onPress={() => setOpen((was) => !was)}
        className="min-h-11 flex-row items-start gap-2 py-1"
      >
        <View className="mt-px">
          <Icon icon={Wrench} size="sm" color="accent-muted-foreground" />
        </View>
        <View className="flex-1 flex-row flex-wrap items-baseline gap-x-1.5">
          <Text className="text-xs text-foreground">{text}</Text>
          <SiteNote site={site} />
          {stopped !== null && (
            <Text className="text-xs text-muted-foreground">{noted(stopped)}</Text>
          )}
          <FailNote note={failure} tone={tone} />
        </View>
        {/* Where it stopped short, the line says how it stands. */}
        {stop === null && <StepStatus step={step} tone={tone} workedAround={workedAround} />}
        <AnimatedView style={chevron}>
          <Icon icon={ChevronRight} size="sm" color="accent-muted-foreground" />
        </AnimatedView>
      </PressScale>
      {open && (
        <AnimatedView
          entering={opening}
          exiting={closing}
          className="ms-1.5 border-s border-border ps-3"
        >
          {batch.parts.map((part) => (
            <StepRow
              key={part.n}
              step={part.step}
              tone={tone}
              part={{ mark: part.mark, note: batchMarkText(part.mark, stop, i18n) }}
            />
          ))}
        </AnimatedView>
      )}
    </View>
  );
}

/**
 * Steps alike in a row as one line, "Used the browser · shop.example", never
 * how many times, which opens to each of them, an update of the plan among
 * them dimmed. A failure the bot did not get past shows on the line, so it
 * needs no opening to be seen; one it worked around, in neutral words.
 */
function RunRow({ run, tone }: { readonly run: WorkRunRow; readonly tone: Tone }) {
  const { i18n } = usePresentation();
  const [open, setOpen] = useState(false);
  const chevron = useChevron(open);
  const first = run.counted[0];
  const text = runText(run, i18n);
  const failure = failureNote(run, i18n);
  return (
    <View>
      <PressScale
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={[text, run.site, failure?.text ?? null]
          .filter((part) => part !== null)
          .join(", ")}
        onPress={() => setOpen((was) => !was)}
        className="min-h-11 flex-row items-start gap-2 py-1"
      >
        <View className="mt-px">
          <Icon icon={stepIcon[first?.kind ?? "tool"]} size="sm" color="accent-muted-foreground" />
        </View>
        <View className="flex-1 flex-row flex-wrap items-baseline gap-x-1.5">
          <Text className="text-xs text-foreground">{text}</Text>
          <SiteNote site={run.site} />
          <FailNote note={failure} tone={tone} />
        </View>
        {run.running && (
          <View className="mt-1.5">
            <LiveMark />
          </View>
        )}
        <AnimatedView style={chevron}>
          <Icon icon={ChevronRight} size="sm" color="accent-muted-foreground" />
        </AnimatedView>
      </PressScale>
      {open && (
        <AnimatedView
          entering={opening}
          exiting={closing}
          className="ms-1.5 border-s border-border ps-3"
        >
          {run.steps.map((step) => (
            <StepRow key={step.id} step={step} tone={tone} quiet={!run.counted.includes(step)} />
          ))}
        </AnimatedView>
      )}
    </View>
  );
}

/**
 * What a step worked on, as it was given, under its plain words: the command,
 * the path or the search, quiet and in monospace, for whoever opened the
 * steps to see it. Long ones wrap, so each reads in full.
 */
function StepDetail({ step }: { readonly step: WorkStep }) {
  const detail = stepDetail(step);
  if (detail === null) return null;
  return (
    <Text selectable face="mono" className="text-2xs text-muted-foreground">
      {detail}
    </Text>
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
    <Text numberOfLines={1} face="mono" className="text-2xs text-muted-foreground">
      {progress}
    </Text>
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
    <View className="w-full gap-1">
      {ending !== null && <Text className="text-2xs text-muted-foreground">{ending}</Text>}
      {text !== "" && (
        <Text
          selectable
          face="mono"
          className="rounded-md bg-muted p-2 text-2xs text-muted-foreground"
        >
          {text}
        </Text>
      )}
    </View>
  );
}

/**
 * The image a step looked at, small, in a frame of fixed size, so the list
 * never moves as it arrives; pressing it shows it large. One that cannot be
 * had any more says so in place of it.
 */
function StepImage({ id }: { readonly id: WorkImageId }) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const opener = useFileOpener();
  const image = useImage(client, { _tag: "work", id });
  // A file that stopped decoding as an image since the server checked it is as gone.
  const [undrawable, setUndrawable] = useState(false);
  const frame = "size-16 overflow-hidden rounded-md border border-border bg-muted";
  if (image._tag === "failed" || undrawable) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={t("work.image.unavailable")}
        className={`${frame} items-center justify-center`}
      >
        <Icon icon={ImageOff} color="accent-muted-foreground" />
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("work.image.open")}
      onPress={() => opener.openWorkImage(id)}
      className={frame}
    >
      {image._tag === "shown" && (
        <Image
          source={{ uri: image.uri }}
          resizeMode="cover"
          onError={() => setUndrawable(true)}
          style={{ flex: 1 }}
        />
      )}
    </Pressable>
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
    <View className="flex-1">
      <Text selectable className="text-xs text-foreground">
        {text}
      </Text>
      {detail !== "" && (
        <Text selectable className={`text-xs ${filled ? "text-muted-foreground" : tone.failText}`}>
          {detail}
        </Text>
      )}
    </View>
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
        <View className="flex-row items-center gap-1.5">
          <LiveMark />
          <Text className="text-2xs text-muted-foreground">{t("work.stepRunning")}</Text>
        </View>
      );
    case "failed":
      return workedAround ? null : (
        <View accessible accessibilityLabel={t("work.stepFailed")}>
          <Icon icon={X} size="sm" color={tone.failIcon} />
        </View>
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
      return (
        <View accessible accessibilityLabel={t("work.stepFailed")}>
          <Icon icon={X} size="sm" color={tone.failIcon} />
        </View>
      );
    case "stopped":
    case "notRun":
      return <Text className="text-2xs text-muted-foreground">{note}</Text>;
    case "completed":
    case null:
      return null;
  }
}
