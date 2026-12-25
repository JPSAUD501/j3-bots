// SPDX-License-Identifier: AGPL-3.0-or-later
import { loadedList } from "@j3-bots/client-runtime";
import {
  appsInDetails,
  asksYou,
  BROWSER_SETUP_DOCS,
  type BotDetailsList,
  type BotDetailsPage,
  botStop,
  connectorsOf,
  routinesInDetails,
  shortlist,
  type Teammate,
  teammatesOf,
  trackCast,
  trackTrigger,
} from "@j3-bots/client-runtime/presentation";
import {
  useBotFiles,
  useConnectors,
  useEngineStatus,
  useJ3Client,
  useMemory,
  usePairs,
  useReadable,
  useRoutines,
} from "@j3-bots/client-runtime/react";
import {
  activityTime,
  botModelName,
  deleteBotText,
  fileSize,
  memoryFileName,
  pairLine,
  permissionModeText,
  routineSwitchFailureText,
  routineLines,
} from "@j3-bots/client-runtime/wording";
import {
  type BotAppSummary,
  type Bot,
  type BotFile,
  type Connector,
  hasSeveralSteps,
  type MemoryFile,
  type Routine,
  type RoutineStep,
  type TelegramSummary,
} from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import {
  CalendarClock,
  ChevronRight,
  CirclePause,
  Cpu,
  FileText,
  Globe,
  NotebookText,
  Eye,
  PlugZap,
  Settings2,
  ShieldCheck,
  Webhook,
} from "lucide-react-native";
import { type ReactElement, type ReactNode, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { Text } from "../text.tsx";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { LiveBotAvatar } from "../components/avatar/mood.tsx";
import { DocsLink } from "../components/DocsLink.tsx";
import { DeleteButton, Quiet, Section, SkeletonRows } from "../components/form.tsx";
import { AfterRows, Rows } from "../components/Rows.tsx";
import { useConfirm } from "../confirm.tsx";
import { PressScale } from "../press.tsx";
import { Apart, Profile, ProfileLine } from "./Profile.tsx";
import { useBotCardPress } from "../components/BotCard.tsx";
import { Icon } from "../components/Icon.tsx";
import type { Navigation } from "../navigation.tsx";
import { useApps, useBots, usePresentation } from "../presentation.tsx";
import { AppTile } from "../apps/parts.tsx";
import { useSay } from "../toast.tsx";
import { Button, Switch } from "../ui.tsx";
import { FileKindIcon } from "../conversation/FileCard.tsx";
import { useFileOpener } from "../conversation/FileOpener.tsx";
import { RoutineSentence } from "../conversation/RoutineTrack.tsx";
import { useShareBotTemplate } from "../template/share.ts";
import { useBotPlacing } from "../screens/placing.ts";
import { BackstageNotice } from "./BackstageNotice.tsx";
import { useBotActions } from "./actions.ts";
import { useOpenConnectors } from "../connectors/intents.ts";
import { ConnectorTile, OpenRow, StatusWord } from "../connectors/parts.tsx";
import { StopRow, useFocusAfterStop } from "./StopRow.tsx";
import { TelegramSection } from "../telegram/TelegramSection.tsx";
import { useTelegram } from "../telegram/telegram.ts";

/** What each list of the first page says on its See all, and to a screen reader. */
const seeAllWords = {
  routines: ["details.routines.all", "details.routines.allLabel"],
  apps: ["details.apps.all", "details.apps.allLabel"],
  teammates: ["details.teammates.all", "details.teammates.allLabel"],
  files: ["details.files.all", "details.files.allLabel"],
} as const satisfies Record<BotDetailsList, readonly [string, string]>;

/**
 * Answers: what is this bot, and what runs without me (decision 0186). Its
 * first page has its profile, Stop while it has work to stop, that it is
 * behind the scenes while it is, then only the lists that hold something
 * (its routines, the apps it made, its teammates, the files it sent), three
 * rows each with See all, and last, Settings. `page` is one of the screens
 * those open over it: its settings, or one list in full.
 */
export function BotDetails({
  bot,
  telegram,
  page,
}: {
  readonly bot: Bot;
  /** The bot's Telegram conversation as its roster row carries it, so deleting the bot names its Telegram bot. */
  readonly telegram?: TelegramSummary | undefined;
  readonly page: BotDetailsPage;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Navigation>();
  const actions = useBotActions();
  const placing = useBotPlacing();
  const shareTemplate = useShareBotTemplate();
  const routines = loadedList(useRoutines(bot.id));
  const files = loadedList(useBotFiles(bot.id));
  const pairs = usePairs();
  const teammates = pairs._tag === "ready" ? teammatesOf(bot.id, pairs.value) : [];
  const library = useApps();
  const apps = library === null ? [] : [...library.values()].filter((app) => app.madeBy === bot.id);
  const { name, title, job } = bot.profile;
  const stop = botStop(bot);
  const stopFocus = useFocusAfterStop(stop !== "hidden");
  const open = (to: Exclude<BotDetailsPage, "main">) =>
    navigation.push("details", { item: { _tag: "bot", botId: bot.id }, page: to });
  const whole = page !== "main";

  /** A list of the first page, or the whole of it on its own page. */
  const list = <T,>(
    of: BotDetailsList,
    sectionTitle: string,
    items: ReadonlyArray<T> | null,
    keyOf: (item: T) => string,
    row: (item: T) => ReactNode,
  ) => {
    if (items === null || items.length === 0) return null;
    if (whole) {
      return (
        <Section>
          <Rows items={items} keyOf={keyOf}>
            {row}
          </Rows>
        </Section>
      );
    }
    const { rows: shown, all } = shortlist(items);
    const [label, aria] = seeAllWords[of];
    return (
      <Section
        title={sectionTitle}
        action={
          all !== null && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(aria, { count: all })}
              onPress={() => open(of)}
              className="-my-2 min-h-11 justify-center px-1"
            >
              <Text className="text-xs text-muted-foreground">{t(label, { count: all })}</Text>
            </Pressable>
          )
        }
      >
        <Rows items={shown} keyOf={keyOf}>
          {row}
        </Rows>
      </Section>
    );
  };
  const lists = {
    routines: list(
      "routines",
      t("details.routines"),
      routines === null ? null : routinesInDetails(routines),
      (routine) => routine.id,
      (routine) => (
        <RoutineRow
          routine={routine}
          onOpen={() =>
            navigation.navigate("routineRuns", { botId: bot.id, routineId: routine.id })
          }
        />
      ),
    ),
    apps: list(
      "apps",
      t("details.apps"),
      appsInDetails(apps),
      (app) => app.id,
      (app) => <AppRow app={app} onOpen={() => navigation.push("app", { appId: app.id })} />,
    ),
    teammates: list(
      "teammates",
      t("pairs.teammates"),
      teammates,
      (teammate) => teammate.peer,
      (teammate) => (
        <TeammateRow
          teammate={teammate}
          onOpen={() => navigation.navigate("pair", { botIds: teammate.pair.botIds })}
        />
      ),
    ),
    files: list(
      "files",
      t("details.files"),
      files,
      (file) => file.attachment.id,
      (file) => <FileRow file={file} />,
    ),
  };

  const body = (() => {
    switch (page) {
      case "settings":
        return <BotSettings bot={bot} telegram={telegram} />;
      case "routines":
        // The bot's card asks for its routines: with none yet, what one is and how to get one.
        return routines !== null && routines.length === 0 ? (
          <Section>
            <Quiet>{t("details.noRoutines", { name })}</Quiet>
          </Section>
        ) : (
          lists.routines
        );
      case "apps":
      case "teammates":
      case "files":
        return lists[page];
      case "main":
        return (
          <>
            <Profile
              picture={<LiveBotAvatar bot={bot} size={96} markPrimary />}
              name={name}
              headingRef={stopFocus.heading}
              badge={bot.primary ? t("details.primary") : null}
              lines={
                <>
                  {title !== "" && <ProfileLine>{title}</ProfileLine>}
                  {job === "" ? (
                    <ProfileLine>{t("details.noJob", { name })}</ProfileLine>
                  ) : (
                    <JobLines text={job} />
                  )}
                </>
              }
            >
              <Button
                variant="secondary"
                label={t("details.edit")}
                accessibilityLabel={t("details.editProfile", { name })}
                onPress={() => navigation.navigate("editBot", { botId: bot.id })}
              />
              <Button
                variant="secondary"
                label={t("details.share")}
                accessibilityLabel={t("details.shareTemplate")}
                onPress={() => shareTemplate(bot.id)}
              />
            </Profile>

            {(stop === "offered" || stop === "stopping") && (
              <StopRow
                label={stop === "stopping" ? t("details.stopping") : t("details.stop")}
                onPress={stop === "stopping" ? null : () => stopFocus.stopped(actions.stop(bot))}
              />
            )}
            {stop === "force" && (
              <StopRow
                label={t("details.forceStop")}
                why={t("details.forceStop.why")}
                onPress={() => stopFocus.stopped(actions.forceStop(bot))}
              />
            )}

            {bot.hidden && (
              <BackstageNotice name={name} onBringBack={() => placing.bringBack(bot)} />
            )}

            <Rows
              items={(["routines", "apps", "teammates", "files"] as const).filter(
                (of) => lists[of] !== null,
              )}
              keyOf={(of) => of}
            >
              {(of) => lists[of]}
            </Rows>

            {/* Everything else about the bot, one press away, after what it does. */}
            <AfterRows>
              <View className="mx-5 mt-8 border-t border-border pt-3">
                <OpenRow label={t("details.settingsOf", { name })} onPress={() => open("settings")}>
                  <Icon icon={Settings2} color="accent-muted-foreground" />
                  <Text className="min-w-0 flex-1 text-base font-medium text-foreground">
                    {t("details.settings")}
                  </Text>
                </OpenRow>
              </View>
            </AfterRows>
          </>
        );
    }
  })();
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      {body}
    </ScrollView>
  );
}

/**
 * A bot's job, in two lines at most: a long one ends there, with See all,
 * which shows the rest in place, and Show less. Whether two lines leave some
 * of it out is read from the whole text drawn where nothing shows it.
 */
function JobLines({ text }: { readonly text: string }) {
  const { t } = usePresentation().i18n;
  // The profile's lines take the window's width, less 20 px on each side.
  const width = useWindowDimensions().width - 40;
  const [read, setRead] = useState<{ readonly text: string; readonly lines: number } | null>(null);
  const [open, setOpen] = useState(false);
  const clipped = read !== null && read.text === text && read.lines > 2;
  return (
    <View className="items-center">
      <Text
        numberOfLines={open ? undefined : 2}
        className="mt-1 text-center text-sm text-muted-foreground"
      >
        {text}
      </Text>
      {(open || clipped) && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((shown) => !shown)}
          className="min-h-11 justify-center px-2"
        >
          <Text className="text-xs text-foreground underline">
            {open ? t("details.job.less") : t("details.job.more")}
          </Text>
        </Pressable>
      )}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        className="absolute start-0 top-0 opacity-0"
      >
        <Text
          className="text-center text-sm"
          style={{ width }}
          onTextLayout={(event) => setRead({ text, lines: event.nativeEvent.lines.length })}
        >
          {text}
        </Text>
      </View>
    </View>
  );
}

/**
 * A bot's settings, a screen over its details: its AI, what it may use (the
 * browser, its connectors, Telegram), its memory, and, apart at the end, a
 * fresh start and Delete.
 */
function BotSettings({
  bot,
  telegram,
}: {
  readonly bot: Bot;
  readonly telegram: TelegramSummary | undefined;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const confirm = useConfirm();
  const navigation = useNavigation<Navigation>();
  const actions = useBotActions();
  const engine = useEngineStatus();
  const memory = loadedList(useMemory({ _tag: "bot", botId: bot.id }));
  const connectors = useConnectors();
  const connectorsRead = connectors._tag !== "loading";
  const telegramRead = useTelegram()?._tag !== "loading";
  const { name } = bot.profile;
  const mode = permissionModeText(bot.permissionMode, ctx.i18n);
  const modelName = botModelName(engine._tag === "ready" ? engine.value : null, bot);
  const browserNeedsSetup =
    engine._tag === "ready" && engine.value.browser?._tag === "setup-required";
  // Both change in the bot's form, which opens at its model.
  const openAi = () => navigation.navigate("editBot", { botId: bot.id, at: "model" });
  const model = modelName ?? t("details.modelUnavailable");
  return (
    <>
      <Section title={t("details.ai")}>
        <OpenRow label={`${t("details.runsOn")}: ${model}`} onPress={openAi}>
          <Icon icon={Cpu} color="accent-muted-foreground" />
          <Text className="min-w-0 flex-1 text-base text-foreground">{model}</Text>
        </OpenRow>
        <OpenRow
          label={`${t("details.permissionMode")}: ${mode.name}. ${mode.description}`}
          onPress={openAi}
        >
          <Icon icon={ShieldCheck} color="accent-muted-foreground" />
          <View className="min-w-0 flex-1">
            <Text className="text-base text-foreground">{mode.name}</Text>
            <Text className="text-sm text-muted-foreground">{mode.description}</Text>
          </View>
        </OpenRow>
      </Section>

      <Section title={t("details.canUse")}>
        <BrowserRow bot={bot} needsSetup={browserNeedsSetup} />
        {connectors._tag === "loading" ? (
          <SkeletonRows count={1} />
        ) : (
          <BotConnectors bot={bot} connectors={connectorsOf(connectors.value, bot.id)} />
        )}
      </Section>

      {/* On a server with Telegram, always: where the bot stands there, and the step that moves it on. */}
      <AfterRows read={connectorsRead}>
        <TelegramSection bot={bot} />

        <Section title={t("details.memory")}>
          {memory === null ? (
            <SkeletonRows count={1} />
          ) : (
            <Rows
              items={memory}
              keyOf={(file) => file.path}
              empty={<Quiet>{t("details.noMemory", { name })}</Quiet>}
            >
              {(file) => (
                <MemoryRow
                  file={file}
                  onOpen={() =>
                    navigation.navigate("memoryFile", { botId: bot.id, path: file.path })
                  }
                />
              )}
            </Rows>
          )}
        </Section>
      </AfterRows>

      <AfterRows read={connectorsRead && telegramRead && memory !== null}>
        <Section title={t("details.workingContext")} apart>
          <Quiet>
            {t("details.freshStartHint", { name })} {t("details.freshStartStops", { name })}
          </Quiet>
          <View className="items-start">
            <Button
              variant="secondary"
              label={t("details.freshStart")}
              onPress={() =>
                confirm({
                  title: t("details.freshStart.title", { name }),
                  body: t("details.freshStart.body", { name }),
                  cancel: t("details.freshStart.cancel"),
                  confirm: t("details.freshStart"),
                  onConfirm: () => actions.freshStart(bot),
                })
              }
            />
          </View>
        </Section>

        {/* Last and on its own, so the one action that cannot be undone is never next to another. */}
        <Apart>
          <DeleteButton
            label={t("details.delete", { name })}
            title={t("details.delete.title", { name })}
            body={deleteBotText({ bot, telegram }, ctx.i18n)}
            cancel={t("details.delete.cancel", { name })}
            onDelete={() => actions.remove(bot)}
          />
        </Apart>
      </AfterRows>
    </>
  );
}

/** One of the apps a bot made: its tile, its name, its version, and whether it is archived. */
function AppRow({ app, onOpen }: { readonly app: BotAppSummary; readonly onOpen: () => void }) {
  const { t } = usePresentation().i18n;
  const detail = app.archived
    ? `${t("apps.version", { version: app.version })} · ${t("apps.archivedGroup")}`
    : t("apps.version", { version: app.version });
  return (
    <OpenRow label={`${app.name}, ${detail}`} onPress={onOpen}>
      <AppTile app={app} size={32} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-base font-medium text-foreground">
          {app.name}
        </Text>
        <Text numberOfLines={1} className="text-sm text-muted-foreground">
          {detail}
        </Text>
      </View>
    </OpenRow>
  );
}

/**
 * A file the bot sent: its kind, its name and when, in one row that opens it
 * (`FileOpener`); while its bytes come, it takes no second press.
 */
function FileRow({ file }: { readonly file: BotFile }) {
  const ctx = usePresentation();
  const opener = useFileOpener();
  const { attachment } = file;
  const opening = opener.opening(attachment);
  const time = activityTime(file.createdAt, ctx);
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={ctx.i18n.t("file.open", { name: attachment.name })}
      accessibilityHint={time}
      accessibilityState={{ busy: opening }}
      onPress={opening ? undefined : () => opener.open(attachment)}
      className="-mx-2 min-h-11 flex-row items-center gap-3 rounded-md px-2 py-1 active:bg-muted"
    >
      <View className="size-8 items-center justify-center rounded-md bg-muted">
        <FileKindIcon mediaType={attachment.mediaType} />
      </View>
      <Text numberOfLines={1} className="min-w-0 flex-1 text-base text-foreground">
        {attachment.name}
      </Text>
      <Text className="text-xs text-muted-foreground">{time}</Text>
    </PressScale>
  );
}

/**
 * A routine: its name, its trigger in words, its next run, how its last run
 * went, and a switch that pauses it. The rest of the row opens its runs.
 */
/** Who does a routine's steps, as small faces, and an amber dot when it stops for the operator's yes. */
function RoutineCast({ steps }: { readonly steps: ReadonlyArray<RoutineStep> }) {
  const bots = useBots();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="flex-row items-center gap-0.5"
    >
      {trackCast(steps).flatMap((botId) => {
        const bot = bots.get(botId);
        return bot === undefined
          ? []
          : [
              <BotAvatar
                key={botId}
                avatar={bot.profile.avatar}
                seed={bot.id}
                state="idle"
                size={16}
                still
              />,
            ];
      })}
      {asksYou(steps) && <View className="ms-0.5 size-1.5 rounded-pill bg-waiting" />}
    </View>
  );
}

function RoutineRow({
  routine,
  onOpen,
}: {
  readonly routine: Routine;
  readonly onOpen: () => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const client = useJ3Client();
  const say = useSay();
  const lines = routineLines(routine, ctx);
  // A routine with several steps reads back as its sentence, with who does it.
  const steps = hasSeveralSteps(routine.steps, routine.botId) ? routine.steps : null;
  const icon = !routine.enabled
    ? CirclePause
    : routine.trigger._tag === "webhook"
      ? Webhook
      : routine.trigger._tag === "event"
        ? PlugZap
        : routine.trigger._tag === "page"
          ? Eye
          : CalendarClock;
  const last = lines.lastRun;
  return (
    <View className="flex-row items-start gap-3">
      <View className="pt-0.5">
        <Icon icon={icon} color={routine.enabled ? "accent-success" : "accent-muted-foreground"} />
      </View>
      <PressScale
        depth="row"
        frame={{ flex: 1, minWidth: 0 }}
        accessibilityRole="button"
        accessibilityHint={t("routine.runs.hint")}
        onPress={onOpen}
        className="-my-1 gap-0.5 rounded-md py-1 active:bg-muted"
      >
        {steps === null ? (
          <>
            <Text numberOfLines={1} className="text-base text-foreground">
              {routine.name}
            </Text>
            <Text
              face={lines.expression ? "mono" : "text"}
              className="text-sm text-muted-foreground"
            >
              {lines.schedule}
            </Text>
          </>
        ) : (
          <>
            <View className="flex-row items-center gap-2">
              <Text numberOfLines={1} className="min-w-0 shrink text-base text-foreground">
                {routine.name}
              </Text>
              <RoutineCast steps={steps} />
            </View>
            <RoutineSentence
              trigger={trackTrigger(routine.trigger, routine.connectorName ?? null)}
              steps={steps}
              className="text-sm"
              lines={2}
            />
          </>
        )}
        {lines.status !== null && (
          <Text
            className={
              lines.status.blocked ? "text-xs text-blocked" : "text-xs text-muted-foreground"
            }
          >
            {lines.status.text}
          </Text>
        )}
        {last !== null && (
          // Only what went wrong is drawn in the blocked color; the run count stays quiet.
          <Text className="text-xs text-muted-foreground">
            {ctx.i18n.pluralParts<"routine.lastRunWithCount", ReactElement>(
              "routine.lastRunWithCount",
              routine.runCount,
              {
                lastRun: (
                  <Text key="lastRun" className={last.failed ? "text-blocked" : ""}>
                    {last.text}
                  </Text>
                ),
              },
            )}
          </Text>
        )}
      </PressScale>
      <Switch
        accessibilityLabel={routine.name}
        value={routine.enabled}
        onChange={(enabled) =>
          void client.setRoutineEnabled(routine.id, enabled).then((result) => {
            const text = routineSwitchFailureText(
              result,
              { name: routine.name, enabled },
              ctx.i18n,
            );
            if (text !== null) say(text);
          })
        }
      />
    </View>
  );
}

/**
 * Whether the bot may use the browser on the server's computer, with the
 * operator's sign-ins there, from its next turn; and, while it may, whether
 * that computer still needs setting up for it.
 */
function BrowserRow({ bot, needsSetup }: { readonly bot: Bot; readonly needsSetup: boolean }) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const say = useSay();
  // The switch is a permission: it is changed only from what the server has now.
  const roster = useReadable(client.roster);
  const unreached = roster._tag === "ready" && roster.stale;
  const { name } = bot.profile;
  return (
    <View className="flex-row items-start gap-3">
      <View className="pt-0.5">
        <Icon icon={Globe} color="accent-muted-foreground" />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base text-foreground">{t("details.browser.use")}</Text>
        <Text className="text-sm text-muted-foreground">{t("details.browser.hint", { name })}</Text>
        {unreached && <Quiet>{t("connection.changes.offline")}</Quiet>}
        {bot.browser && botStop(bot) !== "hidden" && (
          <Text className="text-sm text-muted-foreground">
            {t("details.browser.offStops", { name })}
          </Text>
        )}
        {bot.browser && needsSetup && (
          <View className="items-start">
            <Text className="text-sm text-blocked">{t("details.browser.setup")}</Text>
            <DocsLink href={BROWSER_SETUP_DOCS} label={t("details.browser.howToFix")} />
          </View>
        )}
      </View>
      <Switch
        accessibilityLabel={t("details.browser.use")}
        value={bot.browser}
        disabled={unreached}
        onChange={(enabled) =>
          void client.setBrowser(bot.id, enabled).then((result) => {
            if (result._tag === "failed") say(t("details.browser.failed", { name }));
          })
        }
      />
    </View>
  );
}

/**
 * A teammate the bot wrote with: its face, its name over its title, then the
 * latest message between them after who wrote it, and when. It opens their
 * conversation, and a long press the teammate's card. A deleted teammate is
 * named so, its face left blank.
 */
function TeammateRow({
  teammate,
  onOpen,
}: {
  readonly teammate: Teammate;
  readonly onOpen: () => void;
}) {
  const ctx = usePresentation();
  const peer = useBots().get(teammate.peer);
  const name = peer?.profile.name ?? ctx.i18n.t("bot.unknown");
  const title = peer?.profile.title ?? "";
  // A long press opens the teammate's card (decision 0102); a deleted one has none.
  const card = useBotCardPress(peer === undefined ? null : peer.id, name);
  const line = pairLine(teammate.pair, ctx);
  const time = activityTime(teammate.pair.lastMessage.createdAt, ctx);
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={[name, title, time, line].filter((part) => part !== "").join(", ")}
      onPress={onOpen}
      {...card?.props}
      className="-mx-2 min-h-11 flex-row items-center gap-3 rounded-md px-2 py-1 active:bg-muted"
    >
      {peer === undefined ? (
        <View className="size-7 rounded-pill bg-muted" />
      ) : (
        <BotAvatar avatar={peer.profile.avatar} seed={peer.id} state="idle" size={28} still />
      )}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-baseline gap-2">
          <Text numberOfLines={1} className="min-w-0 flex-1 text-base text-foreground">
            {name}
          </Text>
          <Text className="text-xs text-muted-foreground">{time}</Text>
        </View>
        {title !== "" && (
          <Text numberOfLines={2} className="text-xs text-muted-foreground">
            {title}
          </Text>
        )}
        <Text numberOfLines={1} className="text-sm text-muted-foreground">
          {line}
        </Text>
      </View>
      <Icon icon={ChevronRight} size="sm" color="accent-muted-foreground" />
    </PressScale>
  );
}

/** A memory file: the profile note or a period's log, with its size and when it changed. */
function MemoryRow({ file, onOpen }: { readonly file: MemoryFile; readonly onOpen: () => void }) {
  const ctx = usePresentation();
  const name = memoryFileName(file.path, ctx.i18n);
  const detail = ctx.i18n.t("memory.sizeAndDate", {
    size: fileSize(file.size, ctx.i18n.locale),
    time: activityTime(file.updatedAt, ctx),
  });
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint={detail}
      onPress={onOpen}
      className="-mx-2 min-h-11 flex-row items-center gap-3 rounded-md px-2 active:bg-muted"
    >
      <Icon
        icon={file.path === "profile.md" ? NotebookText : FileText}
        color="accent-muted-foreground"
      />
      <Text numberOfLines={1} className="min-w-0 flex-1 text-base text-foreground">
        {name}
      </Text>
      <Text className="text-xs text-muted-foreground">{detail}</Text>
      <Icon icon={ChevronRight} size="sm" color="accent-muted-foreground" />
    </PressScale>
  );
}

/**
 * The connectors the bot may use, each with its status, opening its page;
 * then the connectors screen, where the operator connects more for it.
 */
function BotConnectors({
  bot,
  connectors,
}: {
  readonly bot: Bot;
  readonly connectors: ReadonlyArray<Connector>;
}) {
  const { t } = usePresentation().i18n;
  const open = useOpenConnectors();
  return (
    <>
      <Rows
        items={connectors}
        keyOf={(connector) => connector.id}
        empty={<Quiet>{t("details.noConnectors", { name: bot.profile.name })}</Quiet>}
      >
        {(connector) => (
          <PressScale
            depth="row"
            accessibilityRole="button"
            accessibilityLabel={connector.name}
            onPress={() => open({ _tag: "connector", connectorId: connector.id, signIn: false })}
            className="-mx-2 min-h-11 flex-row items-center gap-3 rounded-md px-2 py-1 active:bg-muted"
          >
            <ConnectorTile name={connector.name} glyph={connector.glyph} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text numberOfLines={1} className="text-base text-foreground">
                {connector.name}
              </Text>
              <StatusWord connector={connector} />
            </View>
            <Icon icon={ChevronRight} size="sm" color="accent-muted-foreground" />
          </PressScale>
        )}
      </Rows>
      <AfterRows>
        <View className="items-start">
          <Button
            variant="secondary"
            label={t("details.connectors.manage")}
            onPress={() => open({ _tag: "home" })}
          />
        </View>
      </AfterRows>
    </>
  );
}
