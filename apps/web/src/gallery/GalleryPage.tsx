// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Every component in every state, in both themes, from the sample team. A
 * development tool for reviewing the design, so its own headings are not
 * translated; everything it shows is.
 */
import {
  type AppTarget,
  AttachmentId,
  type AvatarChoice,
  type BotAppDeleteEntry,
  BotAppId,
  type BotAppRef,
  BotId,
  type BotTemplate,
  BrowserExtensionId,
  BrowserLoginOffer,
  Conflict,
  type Connector,
  EffortLevel,
  type EngineStatus,
  type Entry,
  EntryId,
  EntryOrder,
  Invalid,
  LANGUAGES,
  type MessageQuote,
  type Language,
  type ModelChoice,
  MemoryPath,
  MemoryRevision,
  ModelId,
  type Notification,
  type NotificationKind,
  type PairBotIds,
  pairBotIds,
  PairingCode,
  ProviderId,
  type ProviderStatus,
  type AskedPage,
  type Bot,
  type MiniAppCard,
  type MiniAppPanel as MiniAppPanelData,
  BrowserTabRef,
  type BrowserTabWhere,
  type MessageEntry,
  type Room,
  RoomId,
  type RosterItem,
  type RosterItemKey,
  type TailscaleState,
  type TailscaleSystem,
  type TurnWork,
  type WorkFoldEntry,
  type RoutineRun,
  ServerOrigin,
  type Skill,
  type SuggestedReply,
  TEMPLATE_FORMAT,
  TEMPLATE_VERSION,
  TemplateTooLarge,
  RoutineRunId,
  type HarnessLocation,
  type SignInHarness,
  type UsageWindow,
  CloudVoiceModelId,
  type VoiceSettings,
  T3CodeAddress,
  type TelegramStatus,
  type TelegramSummary,
  type QuestionEntry,
  type Secret,
  SecretId,
  SecretName,
  SectionId,
  SiteOrigin,
} from "@j3-bots/contracts";
import {
  type BrowserConnections,
  type BrowserHome,
  type BrowserStartup,
  type Accelerator,
  DEFAULT_SCREEN_SHORTCUT,
  DEFAULT_SHORTCUT,
  type BrowserContextMenu,
  type BrowserWindowKind,
  type DesktopBrowserState,
  type DesktopBrowserTab,
  type DesktopTabGroup,
  type LocalPairingLink,
  type LocalServerState,
  type LookingAtSettings,
  type PhoneAccess,
  type RecordingCheck,
  type ServerUpdate,
  TabGroupId,
  type UseThisComputerResult,
} from "@j3-bots/desktop-bridge";
import { ImportSourceId } from "@j3-bots/desktop-bridge/browserImport";
import type { DesktopExtension, DesktopExtensions } from "@j3-bots/desktop-bridge/extensions";
import {
  avatarCast,
  avatarShapeNames,
  botColors,
  colors,
  fontFamilies,
  freeAvatar,
  press,
  radii,
  resolveAvatar,
  shadows,
  springs,
  themeColorVariables,
  typeScale,
  type Spring,
  type Themed,
  type TypeInput,
  type AvatarPoke,
  avatarSeed,
  avatarStates,
} from "@j3-bots/design-tokens";
import * as DateTime from "effect/DateTime";
import * as Struct from "effect/Struct";
import { ChevronLeftIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { ReleaseNotesPage } from "../components/ReleaseNotesPage";
import {
  type ComponentProps,
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  firstAccountOf,
  isHidden,
  turnsNotRead,
  type DraftFile,
  type DraftMention,
  type PairingFailure,
  type RecentTurns,
  type RecentTurnsState,
  type Revealed,
  type RoutineCardCommand,
  type SignInView,
} from "@j3-bots/client-runtime";
import {
  type BotDetailsPage,
  buildTimeline,
  noticeSettingsBot,
  type ConnectorsPlace,
  EVERYONE,
  latestOfLine,
  liveTurn,
  teammatesOf,
  withLiveTurn,
  mentionOptions,
  type OnboardingStep,
  readThrough,
  rowOrder,
  sameModel,
  type ModelSetting,
  noAccountEdits,
  setUpAccounts,
  type ThemeChoice,
  themeChoices,
  themePalettes,
  PAGE_MARK,
  type PagedWriting,
  QUOTE_MARK,
  quotedAt,
  type QuotedWriting,
  rewrittenPages,
  rewrittenQuotes,
  unpagedAt,
  unquotedAt,
  reactionsWith,
  withComment,
  isQuotable,
  replyInApp,
} from "@j3-bots/client-runtime/presentation";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { aiAccountName, themeName } from "@j3-bots/client-runtime/wording";
import { Dialog } from "@base-ui/react/dialog";
import {
  AiSessionProvider,
  type QuickMessageState,
  type SignInRoute,
} from "@j3-bots/client-runtime/react";
import { ClockProvider, OperatorTimeZone } from "../app/clock";
import { BotHead } from "../quick/BotHead";
import { listedBots } from "../quick/bots";
import { BotStrip } from "../quick/BotStrip";
import { QuickAccess } from "../quick/QuickAccess";
import type { Level } from "../record/level";
import { Pill, type PillProps } from "../record/Pill";
import { type Microphone, RecordSheetBody, type RecordSheetBodyProps } from "../record/RecordSheet";
import type { PictureChip, WindowChipsView } from "../quick/WindowChips";
import { RosterProvider, useBots, useI18n } from "../app/context";
import { I18nProvider } from "../app/messages";
import { DocumentsProvider } from "../components/documents/documents";
import { DocumentPane } from "../components/documents/DocumentViewer";
import { MessageFile } from "../components/FileCard";
import { AttachmentImagesProvider } from "../components/attachmentImages";
import { ApprovalCard } from "../components/ApprovalCard";
import { ConnectorAuthCard } from "../components/connectors/ConnectorCards";
import { ExtensionAskCard } from "../components/ExtensionAskCard";
import { ConnectorAskCard } from "../components/connectors/ConnectorAskCard";
import { ConnectorInputCard } from "../components/connectors/ConnectorInputCard";
import { ConnectorsScreen } from "../components/connectors/ConnectorsDialog";
import { AvatarPicker } from "../components/avatar/AvatarPicker";
import { type AvatarHandle, AvatarsAsleep, BotAvatar } from "../components/avatar/BotAvatar";
import { RoomAvatar } from "../components/avatar/RoomAvatar";
import {
  Composer,
  type MentionCandidate,
  type MentionChoices,
  MentionList,
  quoteInComposer,
} from "../components/Composer";
import { conversationChoicesOf } from "../components/mentionChoices";
import { ConversationHeader } from "../components/ConversationHeader";
import { BotDetails, type BotDetailsProps, RoomDetails } from "../components/DetailsPanel";
import { ConnectionBanner, type LocalLine } from "../components/ConnectionBanner";
import {
  ConnectInstead,
  LocalServerFailed,
  LocalServerFailedBody,
  LocalSignIn,
  MovedAwayScreen,
  StoppingLocal,
  StopUsingComputer,
  WhereBotsLive,
} from "../components/LocalMode";
import { ServerAddress } from "../components/ServerAddress";
import type {
  ConversationView,
  DesktopLookingAt,
  DesktopPhone,
  DesktopShortcut,
  DesktopSystem,
  ShellIntents,
  TailscaleIntents,
} from "../shell/data";
import type { ComputerLinkState } from "@j3-bots/desktop-bridge/computer";
import { SettingsButton } from "../components/SettingsButton";
import { WindowReading } from "../components/settings/Computer";
import { SettingsPanel } from "../components/settings/SettingsPanel";
import {
  AppVersion,
  ChannelPage,
  Privacy,
  ServerVersion,
  WhatsNew,
} from "../components/settings/About";
import type { SettingsAsked } from "../components/settings/place";
import { WherePage } from "../components/settings/Where";
import type { UpdateChannel } from "@j3-bots/contracts";
import {
  type Pairing as PhonePairing,
  PairPhone,
  PhoneAccessSetting,
} from "../components/PhoneAccess";
import { TailscaleReach } from "../components/TailscaleReach";
import { EditBotDialog, EditBotForm, type EditBotFormProps } from "../components/EditBotDialog";
import { NewBotForm } from "../components/NewBotForm";
import { ModelPickerPanel } from "../components/ModelPicker";
import type { ModelStars } from "../components/modelStars";
import { BotAccountNotice } from "../components/BotAccountNotice";
import { AccountSetup } from "../components/AiAccountSetup";
import { dialogTitle } from "../components/ui/dialog";
import { NoSelection, QuietConversation, QuietRoom } from "../components/EmptyStates";
import { Onboarding } from "../onboarding/Onboarding";
import { EventLine } from "../components/EventLine";
import { MemoryFile, type MemoryFileProps } from "../components/MemoryViewer";
import { MessageBubble } from "../components/MessageBubble";
import { OpenQuote, QuoteCommentEditor } from "../components/Quotes";
import { NeedsUpdateLine, NoticeLine } from "../components/NoticeLine";
import { Incompatible, Pairing, StorageFailed } from "../components/Pairing";
import {
  UpdatePromptDialog,
  UpdatePromptPanel,
  type UpdatePromptView,
} from "../components/UpdatePrompt";
import { VisualTheme } from "../components/VisualCard";
import { QuestionCard } from "../components/QuestionCard";
import { RoomDialog, RoomForm, type RoomFormProps } from "../components/RoomDialog";
import { Roster } from "../components/Roster";
import { Backstage, SectionBlock, useFoldedSections } from "../components/RosterGroups";
import { RosterRail } from "../components/RosterRail";
import { SidebarToggle } from "../components/SidebarToggle";
import type { RosterIntents, RosterMenuContext } from "../components/RosterMenu";
import { AnsweringLine } from "../components/AnsweringLine";
import { RoomWork } from "../components/RoomWork";
import { RosterRow } from "../components/RosterRow";
import { AvatarMarks } from "../components/avatar/AvatarMarks";
import { RoutineRunList, RoutineRunsDialog } from "../components/RoutineRuns";
import { RoutineTrack, RoutineTrackWindow } from "../components/RoutineTrack";
import {
  playedTrack,
  sampleTrackCommand,
  trackMoments,
  trackName,
  trackOwner,
  trackRoutine,
  trackRuns,
  trackSteps,
  trackEventTrigger,
  trackTrigger,
} from "./sampleRoutineTrack";
import { BotCard, QuickMessageField } from "../components/BotCard";
import { BrowserProvider } from "../browser/context";
import { TabGridList } from "../browser/live/TabGrid";
import { BrowserEntry } from "../browser/BrowserEntry";
import { DesktopBrowser } from "../browser/desktop/DesktopBrowser";
import type { BrowserLogins } from "../browser/desktop/logins";
import { Broke } from "../components/Broke";
import { BrowserHelpCard } from "../components/BrowserHelpCard";
import { RailBroke } from "../components/Part";
import { PointerStage } from "./PointerStage";
import { Moments, Moods, Night, RoomLooks, Temperaments, Works } from "./personality";
import type { BarPresence, TabFace } from "../browser/desktop/presence/bar";
import { TabHold } from "../browser/TabHold";
import {
  type BotBrowsing,
  type BotItem,
  type PinStrip,
  type TabLine,
  type TabGridCard,
  tabGridOf,
  type ViewerTab,
} from "@j3-bots/client-runtime/presentation";
import { CardBrowsingView } from "../browser/CardBrowsing";
import { SecretRequestCard } from "../components/SecretRequestCard";
import {
  ShareTemplateContent,
  ShareTemplateDialog,
  TemplateForm,
} from "../components/TemplateDialogs";
import { type QuoteDrafting, Timeline, type TimelineIntents } from "../components/Timeline";
import { TimelineScroller } from "../components/TimelineScroller";
import { EngineSection } from "../components/settings/Accounts";
import { ConnectionsSection } from "../components/ConnectionsSection";
import type { LocalProviderSetup } from "../components/ProviderSetup";
import { UsageSection } from "../components/UsageSection";
import { SecretAskCard } from "../components/SecretAskCard";
import { askAccessOf, type SecretsAccess } from "../components/secrets/parts";
import { MiniAppPanel } from "../miniApp/MiniAppPanel";
import type { MiniAppCardIntents } from "../miniApp/WaitingCard";
import { WorkFold } from "../components/WorkFold";
import type { DictationSource } from "../components/Dictation";
import { VoicePage, VoiceTest } from "../components/settings/Voice";
import { sampleDictation, sampleVoice, sampleVoiceWith } from "./sampleVoice";
import { Button } from "../components/ui/button";
import { TelegramButton } from "../components/telegram/TelegramButton";
import { TelegramDetails } from "../components/telegram/TelegramDetails";
import { TelegramHistory } from "../components/telegram/TelegramHistory";
import { sampleTelegramIntents } from "./sampleTelegram";
import { Checkbox } from "../components/ui/checkbox";
import { Confirm, ConfirmDialog } from "../components/ui/confirm";
import { NewBotDialog } from "../components/NewBotDialog";
import { lineField, textField } from "../components/ui/field";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Switch } from "../components/ui/switch";
import { LANGUAGE_NAMES, notificationText } from "@j3-bots/i18n";
import { cn } from "../lib/cn";
import { iconUrl, notificationIcon } from "../live/notificationIcon";
import type {
  DesktopLocal,
  DesktopUpdate,
  DiagnosticsIntents,
  RemoteServerUpdate,
  ShellData,
} from "../shell/data";
import { DiagnosticsSheet, type DiagnosticsSheetState } from "../components/Diagnostics";
import { floats } from "../skin/skin";
import { rosterIntents } from "../shell/rosterIntents";
import { Shell } from "../shell/Shell";
import { shellShortcuts } from "../shell/shortcuts";
import { SAMPLE_NOW, ids, sampleEfforts, sampleTeam } from "./sample";
import { sampleBookmarks } from "./sampleBookmarks";
import { SAMPLE_COMPUTER, sampleBrowser } from "./sampleBrowser";
import {
  sampleBrowserState,
  sampleDesktopBrowser,
  sampleDesktopExtensions,
  sampleDesktopTab,
  sampleTabRef,
} from "./sampleDesktopBrowser";
import {
  longPlan,
  playedHandOff,
  playedRoom,
  playedTurn,
  type PlayedBeat,
  sampleLittleOnes,
  samplePlan,
  unnamedLittleOne,
} from "./sampleWork";
import {
  sampleAskingAppRef,
  sampleConnectorAppAccess,
  sampleConnectorAppRef,
} from "./sampleConnectorApps";
import { sampleAppIds, sampleBotAppAccess, sampleBotApps } from "./sampleBotApps";
import { AppsScreen } from "../components/apps/AppsScreen";
import { AppStageProvider, type StagedFrom } from "../components/AppStage";
import type { AppsPlace } from "../components/apps/access";
import {
  connectorsHolder,
  sampleConnectors,
  sampleConnectorsIntents,
  sampleOwnAppSetup,
  sampleT3Code,
} from "./sampleConnectors";
import {
  type T3CodeAddressCheck,
  type T3CodeFinding,
  T3CodeView,
} from "../components/T3CodeSettings";
import type { ConnectorSignIn, SignInPhase } from "@j3-bots/client-runtime/react";
import { sampleSkills, sampleSkillsIntents } from "./sampleSkills";
import { sampleCardIntents, sampleProviderActions, useSampleSource } from "./sampleSource";
import { sampleLook, sampleThemeLibrary, sampleThemesIntents } from "./sampleThemes";
import { ThemeForm, ThemeSettings } from "../components/ThemeSettings";
import { ShownThemesProvider } from "../themes/ThemeRuntime";
import { sampleSentEvents } from "./usageData";
import { SentPanel } from "../components/UsageData";
import { useSampleSecrets } from "./sampleSecrets";
import {
  sampleBar,
  sampleCursor,
  sampleDrawing,
  sampleMarks,
  screenBotOf,
  screenProblems,
} from "./sampleScreen";
import { ShortcutSetting } from "../components/settings/ShortcutSetting";
import type { EarsState } from "../screen/ears";
import { ScreenBar, type ScreenBarProps } from "../screen/ScreenBar";
import { ScreenMarks } from "../screen/ScreenMarks";
import { ordered } from "./entries";
import { galleryVariants } from "./variants";
import { galleryImage } from "./workImages";
import { SAMPLE_DOCUMENTS, sampleDocumentBytes } from "./sampleDocuments";
import {
  appPhases,
  appUpdate,
  endedDone,
  laterEntry,
  promptViews,
  SAMPLE_NEXT,
  SAMPLE_NIGHTLY,
  said,
  serverStatuses,
  serverUpdate,
  serverViews,
  whatsNewViews,
} from "./updates";
import { Icon } from "../components/ui/icon";

const team = sampleTeam(SAMPLE_NOW);
const variants = galleryVariants(SAMPLE_NOW);
const bots = team.roster.flatMap((item) => (item._tag === "bot" ? [item.bot] : []));
const nothing = () => {};
/** A changed setting, as if the server had kept it. */
const settingSaved = () => Promise.resolve(true);
/** A room with no work under way: it offers no Stop. */
const restingRoom: Room = {
  ...team.room,
  id: RoomId.make("weekend-plans"),
  name: "Weekend plans",
  members: [team.bots.moss.id, team.bots.pip.id],
  work: "none",
  forceStop: false,
  answering: [],
};
/** The sample room while the server ends its work. */
const stoppingRoom: Room = { ...team.room, work: "stopping", answering: [] };
/** The room's Stop, which a member's AI ignores. */
const forceStopRoom: Room = { ...team.room, work: "stopping", answering: [], forceStop: true };
const shortcuts = shellShortcuts();
/** The type scale's two sets: the one a page shows depends on its pointer, so both are drawn. */
const typeInputs: ReadonlyArray<TypeInput> = ["pointer", "touch"];

/**
 * What the address asks to see alone: one section (`?section=first-run`), in
 * it one frame by its label (`&frame=Welcome`), and the language it starts in
 * (`&lang=pt-BR`). So one state can be looked at, measured or captured without
 * the rest of the gallery moving on the page.
 */
const only = (() => {
  const asked = new URLSearchParams(window.location.search);
  const lang = asked.get("lang");
  return {
    section: asked.get("section"),
    frame: asked.get("frame"),
    stage: asked.get("stage"),
    dark: asked.get("theme") === "dark",
    locale: LANGUAGES.find((language) => language === lang) ?? "en",
  };
})();

export default function GalleryPage() {
  const [locale, setLocale] = useState<Language>(only.locale);
  return (
    <I18nProvider locale={locale}>
      <ClockProvider now={SAMPLE_NOW}>
        <OperatorTimeZone timeZone={team.settings.timeZone}>
          <RosterProvider roster={team.roster} engine={team.engine} apps={sampleBotApps}>
            {only.stage !== null ? (
              <DialogStage name={only.stage} dark={only.dark} />
            ) : (
              <div className="min-h-full">
                <div className="mx-auto flex max-w-[90rem] flex-col gap-12 px-4 py-8 @container">
                  <header className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <h1 className="display-type text-3xl">Gallery</h1>
                      <p className="text-sm text-muted-foreground">
                        Every component and state, in both themes, from the sample team. Development
                        only.
                      </p>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="Language"
                      className="flex gap-1 rounded-md bg-muted p-1"
                    >
                      {LANGUAGES.map((l) => (
                        <button
                          key={l}
                          type="button"
                          role="radio"
                          aria-checked={l === locale}
                          onClick={() => setLocale(l)}
                          className="rounded-sm px-2.5 py-1 text-xs aria-checked:bg-background aria-checked:shadow-raised"
                        >
                          {LANGUAGE_NAMES[l]}
                        </button>
                      ))}
                    </div>
                  </header>
                  <TokensSection />
                  <PrimitivesSection />
                  <MotionSection />
                  <AvatarsSection />
                  <PersonalitySection />
                  <NotificationsSection />
                  <RosterSection />
                  <BotCardSection />
                  <RosterOrganizeSection />
                  <BubblesSection />
                  <OpeningSection />
                  <ReactionsSection />
                  <QuotesSection />
                  <RecordOfferSection />
                  <ScreenRecordingSection />
                  <OpeningOnYourScreenSection />
                  <OnYourScreenSection />
                  <DocumentsSection />
                  <CardsSection />
                  <BrowserLineSection />
                  <RoutineTracksSection />
                  <WorkSection />
                  <ConnectorAppsSection />
                  <BotAppsSection />
                  <PlanAndLittleOnesSection />
                  <NoticesSection />
                  <ComposerSection />
                  <DetailsSection />
                  <ConnectorsGallerySection />
                  <EditingSection />
                  <ChoosingAiSection />
                  <TemplatesSection />
                  <RoomsSection />
                  <SettingsPagesSection />
                  <T3CodeGallerySection />
                  <ThemesSection />
                  <EngineSettingsSection />
                  <SecretsGallerySection />
                  <UsageGallerySection />
                  <PrivacyGallerySection />
                  <FirstRunSection />
                  <LocalFirstRunSection />
                  <FirstRunWideSection />
                  <EmptyStatesSection />
                  <ConnectionSection />
                  <WhereBotsLiveSection />
                  <PhoneAccessSection />
                  <TailscaleGallerySection />
                  <UpdatesGallerySection />
                  <QuickAccessSection />
                  <TelegramSection />
                  <MiniAppSection />
                  <ShellSection />
                  <DesktopBrowserSection />
                </div>
              </div>
            )}
          </RosterProvider>
        </OperatorTimeZone>
      </ClockProvider>
    </I18nProvider>
  );
}

/** A section's place in the page's address, from its title: "First run" is `#first-run`. */
const anchor = (title: string) => title.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");

function Section({
  title,
  children,
  stacked = false,
}: {
  title: string;
  /** What each theme's panel shows, or a function of the theme for what draws its own colors. */
  children: ReactNode | ((theme: keyof Themed) => ReactNode);
  stacked?: boolean;
}) {
  if (only.section !== null && only.section !== anchor(title)) return null;
  return (
    <section id={anchor(title)} className="flex scroll-mt-4 flex-col gap-3">
      <h2 className="display-type text-2xl">{title}</h2>
      <div className={cn("grid gap-4", !stacked && "@wide:grid-cols-2")}>
        {(["light", "dark"] as const).map((theme) => (
          <div
            key={theme}
            className={cn(
              theme,
              "min-w-0 rounded-lg border border-border bg-background p-4 text-foreground",
            )}
          >
            <p className="mb-3 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
              {theme}
            </p>
            <div className="flex flex-col gap-6">
              <VisualTheme value={theme}>
                {typeof children === "function" ? children(theme) : children}
              </VisualTheme>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Labeled({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <p className="text-2xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function TokensSection() {
  return (
    <Section title="Tokens">
      <Labeled label="Color roles">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
          {Object.keys(colors).map((role) => (
            <div key={role} className="flex flex-col gap-1">
              <span
                className="h-9 rounded-md border border-border"
                style={{ background: `var(--${role})` }}
              />
              <span className="truncate font-mono text-2xs text-muted-foreground">{role}</span>
            </div>
          ))}
        </div>
      </Labeled>
      <Labeled label="Bot palette">
        <div className="flex flex-wrap gap-3">
          {botColors.map((color) => (
            <div key={color} className="flex w-14 flex-col items-center gap-1">
              <span className="size-9 rounded-pill" style={{ background: `var(--bot-${color})` }} />
              <span className="font-mono text-2xs text-muted-foreground">{color}</span>
            </div>
          ))}
        </div>
      </Labeled>
      <Labeled label="Faces">
        <div className="flex flex-col gap-1">
          <p className="display-type text-3xl">{fontFamilies.display}</p>
          <p className="text-lg">
            {fontFamilies.text} <span className="font-medium">medium</span>{" "}
            <span className="font-semibold">semibold</span>
          </p>
          <p className="font-mono text-sm">{fontFamilies.mono}: pnpm test --filter web != 0</p>
        </div>
      </Labeled>
      {typeInputs.map((input) => (
        <Labeled key={input} label={`Type scale, ${input}`}>
          <div className="flex flex-col gap-1">
            {Object.entries(typeScale).map(([name, step]) => {
              const { size, lineHeight } = step[input];
              return (
                <p
                  key={name}
                  className={size >= typeScale["2xl"][input].size ? "display-type" : undefined}
                  style={{ fontSize: `${size / 16}rem`, lineHeight: `${lineHeight / 16}rem` }}
                >
                  <span className="me-3 inline-block w-16 font-sans font-normal tracking-normal text-2xs text-muted-foreground">
                    {name} {size}/{lineHeight}
                  </span>
                  Scout finished the report
                </p>
              );
            })}
          </div>
        </Labeled>
      ))}
      <Labeled label="Elevation">
        <div className="flex flex-wrap gap-4">
          {Object.keys(shadows).map((name) => (
            <div key={name} className="flex flex-col items-center gap-1">
              <span
                className="size-16 rounded-lg bg-surface"
                style={{ boxShadow: `var(--elevation-${name})` }}
              />
              <span className="font-mono text-2xs text-muted-foreground">{name}</span>
            </div>
          ))}
        </div>
      </Labeled>
      <Labeled label="Radii">
        <div className="flex flex-wrap gap-3">
          {Object.entries(radii).map(([name, px]) => (
            <div key={name} className="flex flex-col items-center gap-1">
              <span
                className="size-12 border border-border bg-muted"
                style={{ borderRadius: px >= 9999 ? "9999px" : `${px / 16}rem` }}
              />
              <span className="font-mono text-2xs text-muted-foreground">{name}</span>
            </div>
          ))}
        </div>
      </Labeled>
    </Section>
  );
}

/** An avatar the gallery shows in every state: the scout, until Generate draws another. */
interface Subject {
  readonly avatar: AvatarChoice;
  readonly seed: string;
}

const scout: Subject = {
  avatar: resolveAvatar(team.bots.scout.profile.avatar),
  seed: team.bots.scout.id,
};

/** The `count`th generated avatar: a shape, a color and a seed, drawn from a hash of the count. */
const generated = (count: number): Subject => {
  const seed = `generated-${count}`;
  const hash = avatarSeed(seed);
  return {
    avatar: {
      shape: avatarShapeNames[hash % avatarShapeNames.length] ?? "dome",
      color: botColors[(hash >>> 8) % botColors.length] ?? "slate",
    },
    seed,
  };
};

const AVATAR_SIZES = [24, 40, 96] as const;

/** The looks the first 24 bots take when nobody chooses one: the cast, then twelve more pairs. */
const firstLooks = Array.from({ length: 24 }).reduce<Array<AvatarChoice>>(
  (taken) => [...taken, freeAvatar(taken)],
  [],
);

function PrimitivesSection() {
  const { t } = useI18n();
  const [on, setOn] = useState(true);
  const [checked, setChecked] = useState(true);
  return (
    <Section title="Primitives">
      <Labeled label="Buttons: hover, and press to feel the spring back">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary">{t("editBot.save")}</Button>
          <Button>{t("editBot.cancel")}</Button>
          <Button variant="outline">{t("details.freshStart")}</Button>
          <Button variant="ghost">{t("settings.title")}</Button>
          <Button variant="ghost-muted">{t("roster.new.cancel")}</Button>
          <Button variant="destructive">{t("details.delete", { name: "Scout" })}</Button>
          <Button variant="destructive-outline">{t("room.delete", { name: "Launch" })}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm">
            {t("editBot.save")}
          </Button>
          <Button size="sm">{t("details.freshStart")}</Button>
          <Button variant="primary" disabled>
            {t("editBot.save")}
          </Button>
          <Button size="icon" variant="ghost" aria-label={t("roster.new")}>
            <Icon icon={PlusIcon} />
          </Button>
          <Button size="icon-sm" variant="ghost-muted" aria-label={t("settings.title")}>
            <Icon icon={SettingsIcon} />
          </Button>
        </div>
      </Labeled>
      <Labeled label="Fields: empty, filled, refused, read-only">
        <div className="grid max-w-sm gap-2">
          <input className={lineField} placeholder={t("settings.name.placeholder")} />
          <input className={lineField} defaultValue="Ada" aria-label={t("editBot.name")} />
          <input
            className={lineField}
            defaultValue=""
            aria-invalid
            aria-label={t("editBot.name")}
          />
          <input
            className={lineField}
            defaultValue="Scout"
            readOnly
            aria-label={t("editBot.name")}
          />
          <textarea
            className={cn(textField, "field-sizing-content min-h-20 resize-none py-2")}
            placeholder={t("editBot.titleField.placeholder")}
          />
        </div>
      </Labeled>
      <Labeled label="Switch and checkbox">
        <div className="flex items-center gap-6">
          <Switch checked={on} onCheckedChange={setOn} aria-label="Switch" />
          <Switch checked={false} disabled aria-label="Disabled switch" />
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={checked} onCheckedChange={setChecked} />
            Checkbox
          </label>
        </div>
      </Labeled>
      <Labeled label="Menu and confirmation: open to see them spring in">
        <div className="flex flex-wrap items-center gap-2">
          <Menu>
            <MenuTrigger render={<Button />}>{t("roster.new")}</MenuTrigger>
            <MenuPopup side="bottom">
              <MenuItem onClick={nothing}>{t("newBot.title")}</MenuItem>
              <MenuItem onClick={nothing} hint={t("details.freshStart")}>
                {t("settings.title")}
              </MenuItem>
            </MenuPopup>
          </Menu>
          <Confirm
            trigger={<Button variant="destructive-outline" />}
            title={t("details.delete.title", { name: "Scout" })}
            body={t("details.delete.body", { name: "Scout" })}
            cancel={t("details.delete.cancel", { name: "Scout" })}
            confirm={t("details.delete", { name: "Scout" })}
            onConfirm={nothing}
          >
            {t("details.delete", { name: "Scout" })}
          </Confirm>
        </div>
      </Labeled>
    </Section>
  );
}

/** A spring's track: pressing the card sends the ball to the other end on that spring. */
function SpringCard({ name, spring }: { name: string; spring: Spring }) {
  const track = useRef<HTMLSpanElement>(null);
  const ball = useRef<HTMLSpanElement>(null);
  const [atEnd, setAtEnd] = useState(false);
  const replay = () => {
    const box = track.current;
    const dot = ball.current;
    if (box === null || dot === null) return;
    const end = `translateX(${box.clientWidth - dot.clientWidth}px)`;
    const [from, to] = atEnd ? [end, "translateX(0)"] : ["translateX(0)", end];
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    dot.animate([{ transform: from }, { transform: to }], {
      duration: reduced ? 0 : spring.duration,
      easing: spring.easing,
      fill: "both",
    });
    setAtEnd(!atEnd);
  };
  return (
    <button
      type="button"
      onClick={replay}
      className="pressable flex flex-col gap-1 rounded-lg border border-border bg-surface p-4 text-start shadow-raised hover:bg-muted"
    >
      <span className="display-type text-lg capitalize">{name}</span>
      <span ref={track} className="relative my-2 block h-3.5 w-full rounded-pill bg-muted">
        <span
          ref={ball}
          className="absolute start-0 top-0 block size-3.5 rounded-pill bg-foreground"
        />
      </span>
      <span className="text-xs text-muted-foreground">
        {spring.frequency} Hz, damping {spring.damping}, settles in {spring.duration} ms
      </span>
    </button>
  );
}

/** Every look the gallery's lively rows draw from. */
const looks = avatarShapeNames.flatMap((shape, row) =>
  botColors.map((color, column) => ({ shape, color, order: (row * 7 + column * 5) % 144 })),
);
const lookAt = (index: number): AvatarChoice => {
  const look = looks.toSorted((a, b) => a.order - b.order)[index % looks.length];
  return look === undefined ? avatarCast[0] : { shape: look.shape, color: look.color };
};

/**
 * Avatars alive, to try by hand: the eye follows the pointer only from close
 * by, a press holds the bot down, and a tap gets an answer. The buttons ask
 * all of them at once for what the app asks one of.
 */
function AliveAvatars() {
  const handles = useRef(new Map<number, AvatarHandle>());
  const [entrance, setEntrance] = useState(0);
  const all = (poke: AvatarPoke) => {
    for (const handle of handles.current.values()) handle.poke(poke);
  };
  const tapAll = () => {
    all("press");
    all("tap");
  };
  return (
    <div data-gallery-block="alive" className="flex flex-col gap-4">
      <div key={entrance} className="flex flex-wrap items-end gap-x-10 gap-y-6 pt-16 pb-2">
        {[96, 96, 64, 40, 40, 24].map((size, index) => (
          <BotAvatar
            key={`${size}-${index === 1 ? "b" : index === 4 ? "d" : "a"}`}
            ref={(handle) => {
              if (handle === null) return;
              handles.current.set(index, handle);
              return () => {
                handles.current.delete(index);
              };
            }}
            avatar={lookAt(index * 13 + 2)}
            seed={`alive-${index}`}
            state="idle"
            size={size}
            entrance={entrance > 0 && { delay: index * 120 }}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button data-gallery="alive-tap" onClick={tapAll}>
          Tap them all
        </Button>
        <Button
          variant="ghost"
          data-gallery="alive-enter"
          onClick={() => setEntrance(entrance + 1)}
        >
          Bring them in
        </Button>
        <Button variant="ghost" onClick={() => all("cheer")}>
          Good news
        </Button>
      </div>
    </div>
  );
}

/** A bot the gallery makes on the spot, as the roster's row `count`. */
const madeBot = (count: number): RosterItem => {
  const look = lookAt(count * 7 + 3);
  const names = ["Nora", "Leo", "Ruby", "Owen", "Ellie", "Sam", "Jack", "Maya"];
  return {
    _tag: "bot",
    bot: {
      ...team.bots.moss,
      id: BotId.make(`made-${count}`),
      primary: false,
      profile: {
        ...team.bots.moss.profile,
        name: names[count % names.length] ?? "Nora",
        avatar: look,
      },
    },
    lastEntry: null,
    lastActivityAt: DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) + count * 1000),
    unread: false,
  };
};

/** A room the gallery makes on the spot, of the sample team's bots. */
const madeRoom = (count: number): RosterItem => ({
  _tag: "room",
  room: {
    ...restingRoom,
    id: RoomId.make(`made-room-${count}`),
    name: ["Launch week", "Reading group", "Trip to Lisbon"][count % 3] ?? "Launch week",
    members: [bots[count % bots.length], bots[(count + 3) % bots.length]].flatMap((bot) =>
      bot === undefined ? [] : [bot.id],
    ),
  },
  lastEntry: null,
  lastActivityAt: DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) + count * 1000),
  unread: false,
});

/** A roster of `items`, at its width beside a conversation, that only shows them. */
function PlainRoster({ items }: { items: ReadonlyArray<RosterItem> }) {
  const folded = useFoldedSections(null);
  return (
    <RosterProvider roster={[...team.roster, ...items]} engine={team.engine}>
      <div className="flex h-full flex-col bg-sidebar">
        <Roster
          items={items}
          sections={null}
          selected={null}
          rowLink={() => rowButton(nothing)}
          pairs={[]}
          selectedPair={null}
          pairLink={() => rowButton(nothing)}
          pairIntents={quietPairIntents}
          onNewBot={nothing}
          onNewFromTemplate={nothing}
          onNewRoom={nothing}
          intents={quietIntents}
          strip={null}
          pinned={quietPinned}
          folded={folded}
          searchMessages={null}
          onOpenMessage={nothing}
        />
      </div>
    </RosterProvider>
  );
}

/**
 * Bots and rooms coming into the roster and leaving it: each button is what
 * the server tells a client when someone, the operator or a bot, makes or
 * deletes one.
 */
function RosterComings() {
  const [made, setMade] = useState<ReadonlyArray<RosterItem>>([]);
  const [count, setCount] = useState(0);
  const add = (item: RosterItem) => {
    setMade([...made, item]);
    setCount(count + 1);
  };
  const base = team.roster.filter((item) => item._tag === "bot" && !item.bot.hidden).slice(0, 4);
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap gap-2 border-b border-border bg-background p-2">
        <Button size="sm" data-gallery="roster-bot" onClick={() => add(madeBot(count))}>
          New bot
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-gallery="roster-room"
          onClick={() => add(madeRoom(count))}
        >
          New room
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-gallery="roster-remove"
          onClick={() => setMade(made.slice(0, -1))}
        >
          Delete the newest
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <PlainRoster items={[...base, ...made]} />
      </div>
    </div>
  );
}

/** A full roster, every bot idle and alive: what the frame loop is measured against. */
const fullRoster: ReadonlyArray<RosterItem> = Array.from({ length: 40 }, (_, index) =>
  madeBot(index),
);

function MotionSection() {
  return (
    <Section title="Motion">
      <Labeled label="Alive: bring the pointer close to one (its eye follows within about two of its own widths, and lets go by three); press and hold; tap, and tap again">
        <AliveAvatars />
      </Labeled>
      <div className="flex flex-wrap gap-4">
        <Frame
          label="Entering the roster and leaving it: a bot, a room with its members' faces"
          width={340}
          height={520}
          replay
        >
          <RosterComings />
        </Frame>
        <Frame label="A full roster, forty bots, live" width={340} height={720}>
          <PlainRoster items={fullRoster} />
        </Frame>
      </div>
      <Labeled label="Springs: press a card to replay it">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3">
          {Object.entries(springs).map(([name, spring]) => (
            <SpringCard key={name} name={name} spring={spring} />
          ))}
        </div>
      </Labeled>
      <Labeled label="Press">
        <p className="text-sm text-muted-foreground">
          A control scales to {press.scale} in {press.duration} ms, a round icon button to{" "}
          {press.roundScale} and a row to {press.rowScale}, then springs back on pop. Reduced motion
          keeps the colors and drops every move.
        </p>
      </Labeled>
    </Section>
  );
}

/** How a bot carries itself besides its state (decision 0189), each frame by itself with `&frame=<key>`. */
function PersonalitySection() {
  const frames: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly frame: ReactNode;
  }> = [
    {
      key: "temperaments",
      label: "Temperament at card size: calm, middle, lively, idle",
      frame: <Temperaments size={96} />,
    },
    {
      key: "temperaments-list",
      label: "The same at list size: quiet, as every face under 44 px",
      frame: <Temperaments size={32} />,
    },
    {
      key: "moods",
      label: "Each mood, on a calm bot and on a lively one",
      frame: <Moods size={64} />,
    },
    {
      key: "works",
      label: "Work: reading, writing, browsing, running a command, searching, and any other",
      frame: <Works size={80} />,
    },
    {
      key: "room",
      label:
        "A room: Ana and Bia wave as it shows; each looks at whoever answers, and nods as it finishes",
      frame: <RoomLooks size={64} />,
    },
    {
      key: "moments",
      label: "Moments: a big task done, a first task, a milestone, back on its feet after an error",
      frame: <Moments size={72} />,
    },
    {
      key: "night",
      label:
        "The hour: idle by day, late in the evening, deep in the night; and the day's first open",
      frame: <Night size={80} />,
    },
  ];
  return (
    <Section title="Personality">
      {frames
        .filter(({ key }) => only.frame === null || only.frame === key)
        .map(({ key, label, frame }) => (
          <Labeled key={key} label={label}>
            {frame}
          </Labeled>
        ))}
    </Section>
  );
}

function AvatarsSection() {
  const [subject, setSubject] = useState(scout);
  const [count, setCount] = useState(0);
  const [picked, setPicked] = useState<AvatarChoice>(avatarCast[0]);
  const [name, setName] = useState("Scout");
  const subjectName = `${subject.avatar.shape} · ${subject.avatar.color}`;
  return (
    <Section title="Avatars">
      <Labeled label={`Every state at 24, 40 and 96 px: ${subjectName}`}>
        <div className="flex flex-col gap-3">
          {AVATAR_SIZES.map((size) => (
            <div key={size} className="flex flex-wrap items-end gap-3">
              {avatarStates.map((state) => (
                <div key={state} className="flex min-w-16 flex-col items-center gap-1">
                  <BotAvatar
                    avatar={subject.avatar}
                    seed={subject.seed}
                    state={state}
                    size={size}
                  />
                  {size === 96 && (
                    <span className="font-mono text-2xs text-muted-foreground">{state}</span>
                  )}
                </div>
              ))}
              <div className="flex min-w-16 flex-col items-center gap-1">
                <BotAvatar
                  avatar={subject.avatar}
                  seed={subject.seed}
                  state="working"
                  stalled
                  size={size}
                />
                {size === 96 && (
                  <span className="font-mono text-2xs text-muted-foreground">stalled</span>
                )}
              </div>
            </div>
          ))}
          <div className="flex gap-2">
            <Button
              onClick={() => {
                setSubject(generated(count + 1));
                setCount(count + 1);
              }}
            >
              Generate
            </Button>
            <Button variant="ghost" onClick={() => setSubject(scout)}>
              Scout
            </Button>
          </div>
        </div>
      </Labeled>
      <Labeled label="Still: as under reduced motion and in notifications, at 40 px">
        <div className="flex flex-wrap items-end gap-3">
          {avatarStates.map((state) => (
            <BotAvatar
              key={state}
              avatar={subject.avatar}
              seed={subject.seed}
              state={state}
              size={40}
              still
            />
          ))}
        </div>
      </Labeled>
      <Labeled label="The primary bot's mark at 24, 32, 40, 52 and 64 px, and beside each the status dot a face carries in the rail and the card, in the other lower corner: the star names a role, so the light still says what the bot is doing">
        <div className="flex flex-wrap items-end gap-4">
          {([24, 32, 40, 52, 64] as const).map((size) => (
            <AvatarMarks key={size} primary status="working" size={size}>
              <BotAvatar
                avatar={team.bots.scout.profile.avatar}
                seed={team.bots.scout.id}
                state="working"
                size={size}
              />
            </AvatarMarks>
          ))}
        </div>
      </Labeled>
      <Labeled label="The first 24 bots' looks, in the order new bots take them, and a room">
        <div className="flex flex-wrap items-end gap-3">
          {firstLooks.map((avatar) => (
            <div
              key={`${avatar.shape}/${avatar.color}`}
              className="flex w-16 flex-col items-center gap-1"
            >
              <BotAvatar
                avatar={avatar}
                seed={`cast-${avatar.shape}-${avatar.color}`}
                state="idle"
                size={40}
              />
              <span className="font-mono text-2xs text-muted-foreground">
                {avatar.shape}
                <br />
                {avatar.color}
              </span>
            </div>
          ))}
          <RoomAvatar
            members={[team.bots.atlas, team.bots.wren].map((bot) => ({
              id: bot.id,
              avatar: bot.profile.avatar,
            }))}
            size={40}
          />
        </div>
      </Labeled>
      <Labeled label="Picker, with a name to type">
        <div className="flex max-w-md flex-col gap-3">
          <input
            aria-label="Name"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            className={lineField}
          />
          <AvatarPicker value={picked} onChange={setPicked} name={name} seed="gallery-picker" />
        </div>
      </Labeled>
    </Section>
  );
}

const sampleNotification = (
  kind: NotificationKind,
  botId: BotId,
  target: AppTarget = { _tag: "conversation", botId },
): Notification => ({
  target,
  entryId: EntryId.make(`${kind}-${botId}`),
  botId,
  kind,
  preview: null,
  connector: kind === "connector" ? "sign-in" : null,
  browserHelp: kind === "browser-help" ? { reason: "login", site: "tickets.example.com" } : null,
});

/**
 * One notification of each kind, from bots in different states (Otto is idle
 * when he asks; Ledger is blocked), and one from a room.
 */
const sampleNotifications: ReadonlyArray<Notification> = [
  sampleNotification("message", ids.scout),
  sampleNotification("question", ids.otto),
  sampleNotification("approval", ids.atlas),
  sampleNotification("secret-request", ids.iris),
  sampleNotification("browser-help", ids.otto),
  sampleNotification("message", ids.ledger),
  sampleNotification("message", ids.wren, { _tag: "room", roomId: ids.newsletter }),
];

/** A notification as a system shows one: its icon as the app draws it, its title and its body. */
function NotificationPreview({
  notification,
  theme,
}: {
  notification: Notification;
  theme: keyof Themed;
}) {
  const i18n = useI18n();
  const [icon, setIcon] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void notificationIcon(notification, team.roster, theme).then((png) => {
      if (current) setIcon(iconUrl(png));
    });
    return () => {
      current = false;
    };
  }, [notification, theme]);
  const profileOf = (id: BotId) =>
    team.roster.flatMap((row) =>
      row._tag === "bot" && row.bot.id === id ? [row.bot.profile] : [],
    )[0];
  const name = (id: BotId) => profileOf(id)?.name ?? null;
  const botTitle = (id: BotId) => profileOf(id)?.title ?? "";
  const roomName = (id: RoomId) =>
    team.roster.flatMap((row) =>
      row._tag === "room" && row.room.id === id ? [row.room.name] : [],
    )[0] ?? null;
  const text = notificationText(notification, { botName: name, botTitle, roomName }, i18n);
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
      {icon === null ? (
        <span className="size-12 shrink-0" />
      ) : (
        <img src={icon} alt="" width={48} height={48} className="shrink-0" />
      )}
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{text?.title}</p>
        <p className="truncate text-xs text-muted-foreground">{text?.body}</p>
        <p className="font-mono text-2xs text-muted-foreground">{notification.kind}</p>
      </div>
    </div>
  );
}

function NotificationsSection() {
  return (
    <Section title="Notifications">
      {(theme) => (
        <Labeled label="Each kind, with the icon drawn in the theme the system is in">
          <div className="grid gap-2 @wide:grid-cols-2">
            {sampleNotifications.map((notification) => (
              <NotificationPreview
                key={notification.entryId}
                notification={notification}
                theme={theme}
              />
            ))}
          </div>
        </Labeled>
      )}
    </Section>
  );
}

const memberAvatars = (item: RosterItem) =>
  item._tag === "room"
    ? item.room.members.flatMap((id) =>
        bots.filter((b) => b.id === id).map((b) => ({ id: b.id, avatar: b.profile.avatar })),
      )
    : [];

/** Maple with the longest title a bot takes, to show where a row cuts what. */
const longTitled = team.roster.flatMap((item) =>
  item._tag === "bot" && item.bot.id === ids.maple
    ? [
        {
          ...item,
          bot: {
            ...item.bot,
            profile: { ...item.bot.profile, title: "Competitor bakeries and their launches" },
          },
        },
      ]
    : [],
);

function RosterSection() {
  return (
    <Section title="Roster rows">
      <Labeled label="Each bot's name over its title, then its status line; a room, and Moss, a bot with no title, in two lines">
        <ul className="flex w-(--layout-roster-width) max-w-full flex-col gap-px rounded-md bg-sidebar p-2">
          {team.roster.map((item, index) => (
            <li key={item._tag === "bot" ? item.bot.id : item.room.id}>
              <RosterRow item={item} selected={index === 0} memberAvatars={memberAvatars(item)} />
            </li>
          ))}
        </ul>
      </Labeled>
      <Labeled label="The longest title on a narrow roster: two lines at most, the status line cut first">
        <ul className="flex w-60 max-w-full flex-col gap-px rounded-md bg-sidebar p-2">
          {longTitled.map((item) => (
            <li key="long">
              <RosterRow item={item} selected={false} />
            </li>
          ))}
        </ul>
      </Labeled>
    </Section>
  );
}

/** The roster alone, at its width beside a conversation, with its own copy of the sample team. */
function RosterFrame() {
  const source = useSampleSource();
  const folded = useFoldedSections(source.data.sections);
  const [selected, setSelected] = useState<RosterItemKey | null>({
    _tag: "bot",
    botId: ids.atlas,
  });
  return (
    <div className="flex h-full flex-col bg-sidebar">
      <Roster
        items={source.data.roster ?? []}
        sections={source.data.sections}
        selected={selected}
        rowLink={(item) => rowButton(() => setSelected(rowKey(item)))}
        pairs={source.data.pairs ?? []}
        selectedPair={null}
        pairLink={() => rowButton(nothing)}
        pairIntents={quietPairIntents}
        onNewBot={nothing}
        onNewFromTemplate={nothing}
        onNewRoom={nothing}
        intents={rosterIntents(source.intents, {
          selected,
          select: setSelected,
          setDetailsOpen: nothing,
        })}
        strip={stripOf(source.data)}
        pinned={{
          ...quietPinned,
          unpinApp: (appId) => void source.intents.botApps.update(appId, { pinned: false }),
          arrange: source.intents.arrangePins,
        }}
        searchMessages={source.data.searchMessages}
        onOpenMessage={(target) =>
          setSelected(
            target._tag === "room"
              ? { _tag: "room", roomId: target.roomId }
              : { _tag: "bot", botId: target.botId },
          )
        }
        folded={folded}
      />
    </div>
  );
}

/** The roster folded to its rail of faces, with its own copy of the sample team. */
function RailFrame() {
  const source = useSampleSource();
  const folded = useFoldedSections(source.data.sections);
  const [selected, setSelected] = useState<RosterItemKey | null>({
    _tag: "bot",
    botId: ids.atlas,
  });
  return (
    <div className="flex h-full flex-col bg-sidebar">
      <RosterRail
        items={source.data.roster ?? []}
        sections={source.data.sections}
        selected={selected}
        rowLink={(item) => rowButton(() => setSelected(rowKey(item)))}
        folded={folded}
        strip={stripOf(source.data)}
        appLink={() => rowButton(nothing)}
        selectedApp={null}
        onSearch={nothing}
        searchFocused={false}
        onSearchFocused={nothing}
        onNewBot={nothing}
        onNewFromTemplate={nothing}
        onNewRoom={nothing}
        expand={<SidebarToggle collapsed onToggle={nothing} focused={false} onFocused={nothing} />}
      />
    </div>
  );
}

const quietPairIntents = { talkTo: nothing, startRoom: nothing };

/** The Pinned strip as the sample's server orders it. */
const stripOf = (data: ShellData): PinStrip | null =>
  data.pins === null ? null : { pins: data.pins, apps: data.apps };

/** A Pinned strip whose apps lead nowhere and whose order stays. */
const quietPinned = {
  appLink: () => rowButton(nothing),
  selectedApp: null,
  unpinApp: nothing,
  arrange: nothing,
};

const quietIntents: RosterIntents = {
  placeBot: nothing,
  placeRoom: nothing,
  markRead: nothing,
  markUnread: nothing,
  createSection: () => ({ id: SectionId.make("new"), made: Promise.resolve(null) }),
  updateSection: nothing,
  deleteSection: nothing,
  openDetails: nothing,
  shareTemplate: nothing,
  deleteBot: nothing,
};

const quietMenu: RosterMenuContext = {
  intents: quietIntents,
  sections: team.sections,
  primary: team.bots.scout,
  ask: nothing,
  nameSection: nothing,
};

const homeSection = team.sections[0];
// The sample's bot behind the scenes, and its room as it would be there.
const hiddenConversations = team.roster.flatMap((item) =>
  isHidden(item)
    ? [item]
    : item._tag === "room"
      ? [{ ...item, room: { ...item.room, hidden: true } }]
      : [],
);

/** A bot as its card shows it in each status, and a sample of the rest of the team for its own. */
const cardBots: ReadonlyArray<{ readonly label: string; readonly bot: Bot }> = [
  { label: "Working, by you", bot: team.bots.scout },
  {
    label: "Working, with little ones",
    bot: {
      ...team.bots.scout,
      state:
        team.bots.scout.state._tag === "working"
          ? { ...team.bots.scout.state, littleOnes: 2 }
          : team.bots.scout.state,
    },
  },
  { label: "Waiting for you", bot: team.bots.atlas },
  { label: "Free, made by another bot", bot: team.bots.wren },
  { label: "Paused by a usage limit", bot: team.bots.ledger },
  {
    label: "Stopped by a problem",
    bot: { ...team.bots.otto, state: { _tag: "blocked", failure: "unreachable", retryAt: null } },
  },
  { label: "No title and no job", bot: team.bots.moss },
  {
    label: "The longest title, in two lines",
    bot: {
      ...team.bots.wren,
      profile: { ...team.bots.wren.profile, title: "Competitor bakeries and their launches" },
    },
  },
];

/** Where a quick message stands, under its field. */
const quickStates: ReadonlyArray<{ readonly label: string; readonly state: QuickMessageState }> = [
  { label: "Sending", state: { _tag: "sending" } },
  { label: "Sent", state: { _tag: "sent" } },
  { label: "Not sent: it waits in the conversation", state: { _tag: "failed" } },
  { label: "Too long to send", state: { _tag: "invalid", problem: "too-long" } },
  { label: "The bot is gone", state: { _tag: "gone" } },
];

/** What only a frame of this label, or the whole section, shows. */
function Only({ label, children }: { label: string; children: ReactNode }) {
  if (only.frame !== null && only.frame !== label) return null;
  return <Labeled label={label}>{children}</Labeled>;
}

function BotCardSection() {
  const rooms = [team.room, restingRoom];
  const quietActions = {
    talk: nothing,
    startRoom: nothing,
    openRoutines: nothing,
    openDetails: nothing,
  };
  const send = () => Promise.resolve({ _tag: "done", value: EntryId.make("quick") } as const);
  return (
    <Section title="Bot card">
      <div className="flex flex-wrap items-start gap-4">
        {cardBots.map(({ label, bot }) => (
          <Only key={label} label={label}>
            <BotCard
              bot={bot}
              rooms={rooms}
              routines={team.routines[bot.id] ?? []}
              send={send}
              actions={quietActions}
            />
          </Only>
        ))}
      </div>
      <div className="flex flex-wrap items-start gap-4">
        {quickStates.map(({ label, state }) => (
          <Only key={label} label={`Quick message: ${label}`}>
            <div className="w-80">
              <QuickMessageField
                name="Wren"
                quick={{ text: "", setText: nothing, state, submit: nothing }}
                onOpen={nothing}
              />
            </div>
          </Only>
        ))}
      </div>
    </Section>
  );
}

function RosterOrganizeSection() {
  return (
    <Section title="Organizing the roster">
      <Frame
        label="The pinned bots as large avatars, the primary one marked; rooms and the bots in no section; a section with bots, one with none yet; the row to what is behind the scenes. Right-click a row or tile, or its “…”, for its menu"
        width={340}
        height={980}
      >
        <RosterFrame />
      </Frame>
      <Frame
        label="Folded to its rail: the faces in the roster's order, a dot while something is unread and the bot's status; rest on a face for its name, then its card"
        width={72}
        height={760}
      >
        <RailFrame />
      </Frame>
      {homeSection !== undefined && (
        // A section being named takes focus as it appears, so the gallery leaves it to the roster above.
        <Labeled label="A folded section with something unread">
          <div className="flex w-(--layout-roster-width) max-w-full flex-col rounded-md bg-sidebar p-2">
            <SectionBlock
              section={homeSection}
              index={0}
              sections={team.sections}
              unread
              folded
              onFold={nothing}
              naming={null}
              onType={nothing}
              onStartRename={nothing}
              onRename={nothing}
              menu={quietMenu}
            >
              {null}
            </SectionBlock>
          </div>
        </Labeled>
      )}
      <Frame
        label="Behind the scenes: a bot and a room, each with Bring back to the list"
        width={340}
        height={240}
      >
        <div className="h-full bg-sidebar p-2">
          <Backstage
            items={hiddenConversations}
            between={null}
            selected={null}
            rowLink={() => rowButton(nothing)}
            onBack={nothing}
            onBringBack={nothing}
          />
        </div>
      </Frame>
    </Section>
  );
}

const timelineIntents: TimelineIntents = {
  answerQuestion: nothing,
  openBotSettings: nothing,
  routineCard: nothing,
  dismissQuestion: nothing,
  decideApproval: nothing,
  provideSecret: nothing,
  declineSecret: nothing,
  answerBrowserHelp: nothing,
  openBrowserHelp: nothing,
  declineSecretAsk: nothing,
  retryNotice: nothing,
  retryMessage: nothing,
  react: nothing,
  openWorkFold: nothing,
  openAttachment: nothing,
  openWorkImage: nothing,
  openRoutine: nothing,
  openConversation: nothing,
  signInConnector: nothing,
  answerConnectorInput: nothing,
  openConnectorPage: nothing,
  connectorAskSetup: sampleOwnAppSetup,
  allowConnectorAsk: nothing,
  declineConnectorAsk: nothing,
  connectorApp: sampleConnectorAppAccess,
  botApps: sampleBotAppAccess,
  answerAppDelete: nothing,
  answerExtension: nothing,
  resendMessage: nothing,
  discardMessage: nothing,
  closeWorkFold: nothing,
};

const workSteps = (entryId: string) => team.workSteps[entryId] ?? null;

/** Every gallery entry is held: a quoted one shows at once, or was deleted since. */
const revealIn =
  (entries: ReadonlyArray<Entry>) =>
  (entryId: string): Promise<Revealed> =>
    Promise.resolve(entries.some((entry) => entry.id === entryId) ? "shown" : "missing");
const notSubmitting = () => false;

/** The connector apps' samples quote nothing, and offer no Reply or Quote. */
const appSampleQuotes = { reveal: revealIn([]), drafting: null };

function BubblesSection() {
  const gallerySecrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const { bubbles, visualBubbles, escapingVisual, embeddingVisual } = variants;
  const { t } = useI18n();
  return (
    <Section title="Bubbles">
      <Labeled label="Single bubbles, with no tightened corner: the operator, the operator from quick access with the window they wrote over, received, read, read with no room for the ticks on its last line, read by everyone in a room, queued, cancelled, refused, perhaps delivered, being sent again, on its way from this device, not sent from it, answered with no record on this device, a bot with code, a bot with files, a bot with a picture, shown as a photo">
        <div className="flex flex-col gap-2">
          <MessageBubble
            message={bubbles.operator}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.lookingAt}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.received}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.read}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.readLong}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.read}
            position="single"
            inRoom
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.pending}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.cancelled}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.failed}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.unresolved}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.retrying}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
            submitting
          />
          <MessageBubble
            message={bubbles.sending}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.notSent}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
            onDiscard={nothing}
          />
          {/* In a room, refused because the member it mentions left: Send again sends it to the room. */}
          <MessageBubble
            message={bubbles.notSent}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
            onDiscard={nothing}
            refusedMentions={{ _tag: "left-room", names: ["Wren"] }}
            retryLabel={t("message.retry.room")}
          />
          {/* In a bot's conversation, refused because the room it mentions was archived since. */}
          <MessageBubble
            message={bubbles.notSent}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
            onDiscard={nothing}
            refusedMentions={{ _tag: "not-mentionable", names: [team.room.name] }}
          />
          <MessageBubble
            message={bubbles.unrecorded}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={bubbles.bot}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <GalleryDocuments>
            <MessageBubble
              message={bubbles.withFiles}
              position="single"
              onOpenAttachment={nothing}
              onRetry={nothing}
            />
          </GalleryDocuments>
          <AttachmentImagesProvider fetch={galleryImage}>
            <MessageBubble
              message={bubbles.withPhoto}
              position="single"
              onOpenAttachment={nothing}
              onRetry={nothing}
            />
          </AttachmentImagesProvider>
        </div>
      </Labeled>
      <Labeled label="Mentions in a room: each member's a chip with its face on a tint of its color, in the operator's bubble and in another bot's; @everyone and a deleted bot's name in the bubble's own text">
        <MentionBubbles />
      </Labeled>
      <Labeled label="Mentions in a bot's conversation: another bot as its chip, a room it is in as a chip with the room's mark on a neutral fill. In the app, a tap on either opens what it names">
        <ConversationMentionBubble />
      </Labeled>
      <Labeled label="A bot's visuals, each above its message: a chart, a table and a diagram">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          {visualBubbles.map((visualMessage) => (
            <MessageBubble
              key={visualMessage.id}
              message={visualMessage}
              position="single"
              onOpenAttachment={nothing}
              onRetry={nothing}
            />
          ))}
        </div>
      </Labeled>
      <Labeled label="A visual that tries to get out of its frame: the client's storage and API, the window around it, a popup, the network, a peer connection, a frame of its own and spoofed messages; Leave takes its frame elsewhere, and Hang never ends">
        <div className="max-w-(--layout-text-column)">
          <MessageBubble
            message={escapingVisual}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="A visual that embeds another page, which a client never shows">
        <div className="max-w-(--layout-text-column)">
          <MessageBubble
            message={embeddingVisual}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="A conversation">
        <div className="max-w-(--layout-text-column)">
          <Timeline
            rows={withLiveTurn(
              buildTimeline(team.entries[`bot:${ids.scout}`] ?? []),
              liveTurn(team.bots.scout),
            )}
            room={null}
            workSteps={workSteps}
            submitting={notSubmitting}
            intents={timelineIntents}
            secrets={gallerySecrets}
            turnBot={{ bot: team.bots.scout, lastEntry: null }}
            onOpenPair={nothing}
            onOpenRoom={nothing}
            onOpenBot={nothing}
            quotes={{
              reveal: revealIn(team.entries[`bot:${ids.scout}`] ?? []),
              drafting: null,
            }}
            recordScreen={null}
            openScreen={null}
          />
        </div>
      </Labeled>
      <Labeled label="A room: each speaker named over their messages, their face beside the last">
        <div className="max-w-(--layout-text-column)">
          <Timeline
            rows={buildTimeline(team.entries[`room:${ids.newsletter}`] ?? [])}
            room={team.room}
            workSteps={workSteps}
            submitting={notSubmitting}
            intents={timelineIntents}
            secrets={gallerySecrets}
            onOpenPair={nothing}
            onOpenRoom={nothing}
            onOpenBot={nothing}
            quotes={{
              reveal: revealIn(team.entries[`room:${ids.newsletter}`] ?? []),
              drafting: null,
            }}
            recordScreen={null}
            openScreen={null}
          />
        </div>
      </Labeled>
    </Section>
  );
}

/** A conversation of the sample team as it opens: read after `after` ms, or never when null. */
function OpeningConversation({
  voices,
  after,
  holds = "entries",
}: {
  voices: ComponentProps<typeof TimelineScroller>["voices"];
  after: number | null;
  /** What it turns out to hold: a message sent while it is read shows from the start. */
  holds?: "entries" | "nothing" | "entries-and-sent";
}) {
  const [read, setRead] = useState(after === 0);
  useEffect(() => {
    if (after === null) return;
    const timer = window.setTimeout(() => setRead(true), after);
    return () => window.clearTimeout(timer);
  }, [after]);
  const secrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const entries =
    holds === "nothing"
      ? []
      : (team.entries[voices === "room" ? `room:${ids.newsletter}` : `bot:${ids.scout}`] ?? []);
  const rows = buildTimeline([
    ...(read ? entries : []),
    ...(holds === "entries-and-sent" ? [variants.bubbles.sending] : []),
  ]);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <TimelineScroller
        read={read}
        rows={rows.length}
        voices={voices}
        column="px-3 py-4"
        empty={read && rows.length === 0 ? <QuietRoom room={team.room} /> : null}
      >
        <Timeline
          rows={rows}
          room={voices === "room" ? team.room : null}
          workSteps={workSteps}
          submitting={notSubmitting}
          intents={timelineIntents}
          secrets={secrets}
          onOpenPair={nothing}
          onOpenRoom={nothing}
          onOpenBot={nothing}
          quotes={{ reveal: revealIn(entries), drafting: null }}
          recordScreen={null}
          openScreen={null}
        />
      </TimelineScroller>
    </div>
  );
}

function OpeningSection() {
  return (
    <Section title="Opening a conversation">
      <Frame label="Still being read, a bot's" width={420} height={480}>
        <OpeningConversation voices="bot" after={null} />
      </Frame>
      <Frame label="Still being read, a room's" width={420} height={480}>
        <OpeningConversation voices="room" after={null} />
      </Frame>
      <Frame label="Still being read, two bots'" width={420} height={400}>
        <OpeningConversation voices="pair" after={null} />
      </Frame>
      <Frame label="Read at once: its rows settle in" width={420} height={480} replay>
        <OpeningConversation voices="bot" after={0} />
      </Frame>
      <Frame
        label="Read after a second: its shape gives way to its rows"
        width={420}
        height={480}
        replay
      >
        <OpeningConversation voices="room" after={1000} />
      </Frame>
      <Frame
        label="A message sent while it is read: it stays as the rest settles in over it"
        width={420}
        height={480}
        replay
      >
        <OpeningConversation voices="bot" after={1000} holds="entries-and-sent" />
      </Frame>
      <Frame
        label="Read after a second, with nothing in it: its shape gives way to that"
        width={420}
        height={480}
        replay
      >
        <OpeningConversation voices="room" after={1000} holds="nothing" />
      </Frame>
    </Section>
  );
}

function ReactionsSection() {
  const { reactions } = variants;
  return (
    <Section title="Reactions">
      <Labeled label="Under a message, a bot's and the operator's: one pill per emoji, a count past one, the operator's own marked. Hover a pill for who reacted, a deleted bot among them; hover a message for React. Clicking your pill takes it off, another sets that emoji as yours">
        <ReactingBubbles />
      </Labeled>
      <Frame
        label="React open: the quick reactions, the operator's 🎉 marked, then More"
        width={420}
        height={150}
        replay
      >
        <div className="flex h-full flex-col justify-end p-4">
          <MessageBubble
            message={reactions.onBot}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
            onReact={nothing}
            reactionView="quick"
          />
        </div>
      </Frame>
      <Frame label="More open: every reaction, by group" width={420} height={470} replay>
        <div className="flex h-full flex-col justify-end p-4">
          <MessageBubble
            message={reactions.onBot}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
            onReact={nothing}
            reactionView="picker"
          />
        </div>
      </Frame>
      <Labeled label="After taking off your 🎉: two left, and the pill no longer marked">
        <MessageBubble
          message={reactions.removed}
          position="single"
          onOpenAttachment={nothing}
          onRetry={nothing}
          onReact={nothing}
        />
      </Labeled>
    </Section>
  );
}

function RecordOfferSection() {
  const { recordOffer } = variants;
  return (
    <Section title="A bot's offer to record the screen">
      <Labeled label="In the desktop app and its quick access: Record your screen under the bot's message, which opens the recorder">
        <div className="max-w-(--layout-text-column)">
          <MessageBubble
            message={recordOffer}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
            recordScreen={{ _tag: "here", record: nothing }}
          />
        </div>
      </Labeled>
      <Labeled label="In a browser, which cannot record: a quiet line saying to open the app on the computer">
        <div className="max-w-(--layout-text-column)">
          <MessageBubble
            message={recordOffer}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
            recordScreen={{ _tag: "elsewhere" }}
          />
        </div>
      </Labeled>
    </Section>
  );
}

/** A microphone's level held still, so every frame draws the same bars. */
const heldLevel: Level = { open: () => ({ read: () => 0.55, close: () => undefined }) };

/** What the sheet hears from the app on each system, as it first opens. */
const sheetChecks = {
  firstMac: {
    input: "everything",
    passwords: "hidden",
    screen: "needed",
    keys: "needed",
    space: "enough",
    busy: false,
  },
  windows: {
    input: "everything",
    passwords: "hidden",
    screen: "not-needed",
    keys: "not-needed",
    space: "enough",
    busy: false,
  },
  x11LowSpace: {
    input: "everything",
    passwords: "pause",
    screen: "not-needed",
    keys: "not-needed",
    space: "low",
    busy: false,
  },
  wayland: {
    input: "screen-and-voice",
    passwords: "pause",
    screen: "not-needed",
    keys: "not-needed",
    space: "enough",
    busy: false,
  },
} as const satisfies Record<string, RecordingCheck>;

const sheetMicrophones: ReadonlyArray<Microphone> = [
  { id: "mic-built-in", label: "MacBook Pro Microphone" },
  { id: "mic-headset", label: "USB Headset" },
];

function SheetFrame({
  label,
  height,
  ...props
}: { label: string; height: number } & Partial<Omit<RecordSheetBodyProps, "titleId">>) {
  const titleId = useId();
  return (
    <Frame label={label} width={448} height={height}>
      <div className="flex h-full flex-col gap-4 bg-surface p-5">
        <RecordSheetBody
          titleId={titleId}
          recipient={team.bots.scout.profile.name}
          check={sheetChecks.windows}
          microphones={sheetMicrophones}
          microphone="default"
          level={heldLevel}
          microphoneFailed={false}
          countdown={null}
          problem={null}
          onMicrophone={nothing}
          onAskAccess={nothing}
          onStart={nothing}
          onClose={nothing}
          {...props}
        />
      </div>
    </Frame>
  );
}

function PillFrame({ label, ...props }: { label: string } & Partial<PillProps>) {
  const { scout } = team.bots;
  return (
    <Frame label={label} width={244} height={68}>
      <div className="px-3.5 pt-2.5">
        <Pill
          face={{ avatar: scout.profile.avatar, seed: scout.id }}
          phase="recording"
          level={heldLevel}
          space="enough"
          solid={false}
          onPause={nothing}
          onResume={nothing}
          onStop={nothing}
          onDiscard={nothing}
          {...props}
        />
      </div>
    </Frame>
  );
}

/** A recording's zip in the composer, on its way to the server. */
const recordingFile: DraftFile = {
  _tag: "uploading",
  key: "recording",
  name: "Screen recording 2026-11-20 14.32.zip",
  mediaType: "application/zip",
  size: 412_000_000,
  sent: 150_000_000,
};

/** The same zip just after Stop, its voice being written down before it uploads. */
const transcribingFile: DraftFile = {
  _tag: "uploading",
  key: "recording",
  name: "Screen recording 2026-11-20 14.32.zip",
  mediaType: "application/zip",
  size: 412_000_000,
  sent: 0,
  transcribing: 0.4,
};

function ScreenRecordingSection() {
  const scoutName = team.bots.scout.profile.name;
  const draftKey = useId();
  return (
    <Section title="Recording the screen">
      <Labeled label="In the desktop app, + offers files and Record your screen. Elsewhere it opens the file picker, as before">
        <div className="max-w-(--layout-text-column) pt-28">
          <Composer
            draftKey={draftKey}
            recipient={scoutName}
            value=""
            onValueChange={nothing}
            onAttachFiles={nothing}
            onRecordScreen={nothing}
            addMenuOpen
            onSend={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="The sheet before recording: what is recorded and where it goes, the microphone with its level live, then Start">
        <div className="flex flex-wrap gap-4">
          <SheetFrame label="Windows: everything, a password kept as typed" height={470} />
          <SheetFrame
            label="macOS the first time: its permissions, until they are given"
            height={600}
            check={sheetChecks.firstMac}
          />
          <SheetFrame
            label="X11 with a nearly full disk: pause before a password"
            height={520}
            check={sheetChecks.x11LowSpace}
            microphone="mic-headset"
          />
          <SheetFrame
            label="Wayland: the screens and the voice only"
            height={470}
            check={sheetChecks.wayland}
          />
          <SheetFrame
            label="A microphone it cannot open, and no voice picked after"
            height={500}
            microphoneFailed
            level={null}
          />
          <SheetFrame label="Counting down" height={230} countdown={2} />
        </div>
      </Labeled>
      <Labeled label="The floating control, small and round: the bot listening, a red dot, the voice's level, and Discard, Pause and Stop as icons named in their tooltips; starting; paused; Discard asking once more; a nearly full disk; in a room; saving">
        <div className="flex flex-wrap gap-4">
          <PillFrame label="Recording" />
          <PillFrame label="Starting" phase="starting" />
          <PillFrame label="Paused" phase="paused" />
          <PillFrame label="Discard, asking once more" discarding />
          <PillFrame label="Recording, the disk nearly full" space="low" />
          <PillFrame label="In a room, with no voice" face={null} level={null} />
          <PillFrame label="Saving" phase="finishing" />
        </div>
      </Labeled>
      <Labeled label="Stopped: the recording's zip in the composer, its voice being written down first (hover for how far), then uploading">
        <div className="max-w-(--layout-text-column)">
          <ComposerDemo initial="" recipient={scoutName} files={[transcribingFile]} />
        </div>
      </Labeled>
      <Labeled label="Uploading, once its transcript is in it, or it goes without one">
        <div className="max-w-(--layout-text-column)">
          <ComposerDemo initial="" recipient={scoutName} files={[recordingFile]} />
        </div>
      </Labeled>
    </Section>
  );
}

const earsOff: EarsState = { _tag: "off", why: null };
/** On, with nobody speaking now, though they have before. */
const earsOn = {
  _tag: "on",
  level: { open: () => ({ read: () => 0, close: () => undefined }) },
  by: "ChatGPT",
  takes: true,
  worded: 1,
} satisfies EarsState;
const earsHearing: EarsState = { ...earsOn, level: heldLevel };

/** A wallpaper under what floats over the screen, a light one or a dark one, as a photo would be. */
const wallpapers: Readonly<Record<keyof Themed, string>> = {
  light:
    "radial-gradient(60% 80% at 20% 10%, #fdf3dc 0%, transparent 70%), radial-gradient(70% 70% at 85% 25%, #9cc7e8 0%, transparent 70%), radial-gradient(90% 60% at 60% 100%, #7fa86b 0%, transparent 75%), linear-gradient(#cfe3ef, #c9b98a)",
  dark: "radial-gradient(50% 70% at 75% 15%, #58407c 0%, transparent 70%), radial-gradient(80% 60% at 15% 90%, #0e3a4a 0%, transparent 75%), radial-gradient(40% 40% at 55% 60%, #a14e3a 0%, transparent 80%), linear-gradient(#141627, #0b0d14)",
};

function BarFrame({
  label,
  width = 452,
  height,
  wallpaper,
  replay = false,
  ...props
}: {
  label: string;
  width?: number;
  height: number;
  wallpaper: keyof Themed;
  replay?: boolean;
} & BarSampleProps) {
  return (
    <Frame label={label} width={width} height={height} replay={replay}>
      <div className="relative h-full" style={{ background: wallpapers[wallpaper] }}>
        <BarSample {...props} />
      </div>
    </Frame>
  );
}

type BarSampleProps = Pick<ScreenBarProps, "bar"> &
  Partial<Omit<ScreenBarProps, "bar">> & {
    /** What the bar goes on to, a moment later. */
    readonly then?: Partial<Pick<ScreenBarProps, "bar" | "ears">>;
  };

function BarSample({ then, ...props }: BarSampleProps) {
  const [now, setNow] = useState(props);
  const goOn = useEffectEvent(() => setNow((before) => ({ ...before, ...then })));
  useEffect(() => {
    const timer = window.setTimeout(() => goOn(), 700);
    return () => window.clearTimeout(timer);
  }, []);
  const { bar, ears = bar.hears === null ? earsOff : earsOn, ...rest } = now;
  return (
    <ScreenBar
      bar={bar}
      ears={ears}
      onMicrophone={nothing}
      onWrote={nothing}
      focus={0}
      tellsPointsOnly={false}
      said={nothing}
      {...rest}
    />
  );
}

/** A page of some other app, whose colors are its own: what the marks are drawn over. */
function SamplePage({ theme }: { theme: keyof Themed }) {
  const dark = theme === "dark";
  const line = dark ? "#2c3140" : "#d9dee7";
  return (
    <div
      className="absolute inset-0 text-sm"
      style={{ background: dark ? "#11141c" : "#f7f8fa", color: dark ? "#d5dae6" : "#2a3140" }}
    >
      <p className="absolute top-5 left-10 text-lg font-semibold">Invoice 2041</p>
      {["Design work", "Hosting, October", "Shipping"].map((item, index) => (
        <p
          key={item}
          className="absolute left-10 flex w-64 justify-between border-b py-1.5"
          style={{ top: 60 + index * 34, borderColor: line }}
        >
          <span>{item}</span>
          <span className="tabular-nums">{["1,180.00", "84.00", "48.00"][index]}</span>
        </p>
      ))}
      <p className="absolute top-[164px] left-10 flex h-9 w-64 items-center justify-between font-semibold">
        <span>Total</span>
        <span className="tabular-nums">1,312.00</span>
      </p>
      <p className="absolute top-20 right-6 text-xs">Invoices (12)</p>
      <div
        className="absolute flex h-9 w-32 items-center justify-center rounded-md text-xs font-semibold"
        style={{ left: 576, top: 354, background: "#2f6fed", color: "#ffffff" }}
      >
        Save changes
      </div>
    </div>
  );
}

function OnYourScreenSection() {
  const { scout, wren } = team.bots;
  const answer =
    "It still has last month’s shipping in it, R$ 48. Take that line out and it adds up to R$ 1,264, which is what you quoted.";
  return (
    <Section title="A bot on your screen" stacked>
      {(theme) => (
        <>
          <Labeled label="The bar at the top of the screen, over a wallpaper: the first time, what the bot sees and uses, and what macOS still has to allow">
            <div className="flex flex-wrap gap-4">
              <BarFrame
                label="First time"
                height={430}
                wallpaper={theme}
                bar={sampleBar(scout, {
                  _tag: "consent",
                  needs: [],
                  hears: { live: "ChatGPT", phrases: "OpenAI" },
                })}
              />
              <BarFrame
                label="First time on macOS, permissions to give"
                height={500}
                wallpaper={theme}
                bar={sampleBar(scout, {
                  _tag: "consent",
                  needs: ["screen", "control"],
                  hears: { live: "ChatGPT", phrases: null },
                })}
              />
              <BarFrame
                label="First time where it can only point, with nothing to hear them yet"
                height={360}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  { _tag: "consent", needs: [], hears: { live: null, phrases: null } },
                  { acts: false, escapeStops: false, account: null },
                )}
              />
            </div>
          </Labeled>
          <Labeled label="What it is at: the bot itself, whose eye says the state, whose lower edge is moved by the voice, and whose buttons come out as the pointer comes to it">
            <div className="flex flex-wrap gap-4">
              <BarFrame
                label="Opening"
                height={64}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  { _tag: "opening", asks: false, asked: false },
                  { hears: null },
                )}
                ears={{ ...earsOn, by: null, takes: false, worded: 0 }}
              />
              <BarFrame
                label="Opening, with the microphone off"
                height={64}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  { _tag: "opening", asks: false, asked: false },
                  { hears: null },
                )}
              />
              <BarFrame
                label="Opening, while GNOME asks the person"
                height={128}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  { _tag: "opening", asks: true, asked: false },
                  { hears: null },
                )}
              />
              <BarFrame
                label="Opening, with a request that waits for it"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "opening", asks: false, asked: true })}
              />
              <BarFrame
                label="Ready, before their first words"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" })}
                ears={{ ...earsOn, worded: 0 }}
              />
              <BarFrame
                label="Ready, and they speak"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" })}
                ears={earsHearing}
              />
              <BarFrame
                label="Ready, and nobody speaks"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" })}
              />
              <BarFrame
                label="Ready, writing with the microphone on"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" })}
                focus={1}
              />
              <BarFrame
                label="Ready, with the microphone off"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" })}
                ears={earsOff}
              />
              <BarFrame
                label="Ready, once they turned the microphone off"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" })}
                then={{ ears: earsOff }}
              />
              <BarFrame
                label="Ready, where the system drags the window: free of the edge, its buttons always out"
                height={72}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  { _tag: "ready" },
                  { stand: { hangs: false, at: { x: 0, y: 12 }, systemDrags: true } },
                )}
              />
              <BarFrame
                label="Dragged down from the edge"
                height={110}
                wallpaper={theme}
                bar={sampleBar(
                  wren,
                  { _tag: "working", doing: "Reading the invoice" },
                  { stand: { hangs: false, at: { x: -60, y: 32 }, systemDrags: false } },
                )}
              />
              <BarFrame
                label="The microphone pressed where nothing can hear"
                height={130}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" })}
                ears={{ _tag: "off", why: "nobody" }}
              />
              <BarFrame
                label="Ready, where it can only point"
                height={112}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" }, { acts: false })}
                tellsPointsOnly
              />
              <BarFrame
                label="The microphone is not allowed"
                height={160}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "ready" })}
                ears={{ _tag: "off", why: "denied" }}
              />
              <BarFrame
                label="Working, nothing said yet"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "working", doing: null })}
              />
              <BarFrame
                label="Working"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "working", doing: "Reading the invoice" })}
              />
              <BarFrame
                label="Working, and they speak over it"
                height={64}
                wallpaper={theme}
                bar={sampleBar(wren, { _tag: "working", doing: "Reading the invoice" })}
                ears={earsHearing}
              />
              <BarFrame
                label="Working, with the microphone off"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "working", doing: "Reading the invoice" })}
                ears={earsOff}
              />
              <BarFrame
                label="Working, a long line"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, {
                  _tag: "working",
                  doing: "Looking through last month’s invoices for the one with the shipping",
                })}
              />
              <BarFrame
                label="Asking for something else while it works"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "working", doing: "Reading the invoice" })}
                focus={1}
              />
              <BarFrame
                label="Waiting for the person"
                height={64}
                wallpaper={theme}
                bar={sampleBar(wren, { _tag: "waiting" })}
              />
              <BarFrame
                label="Asking"
                height={100}
                wallpaper={theme}
                bar={sampleBar(scout, {
                  _tag: "asking",
                  text: "Remove this line?",
                  told: null,
                  about: null,
                })}
              />
              <BarFrame
                label="Asking, a long question"
                height={120}
                wallpaper={theme}
                bar={sampleBar(scout, {
                  _tag: "asking",
                  text: "Send this to all 212 people on the list? It can’t be taken back.",
                  told: null,
                  about: null,
                })}
                ears={earsHearing}
              />
              <BarFrame
                label="Asking about a part of the screen, above it"
                width={480}
                height={150}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  {
                    _tag: "asking",
                    text: "Send it now?",
                    told: "It goes to all 212 people on the list.",
                    about: { from: { x: 0, y: 0 }, to: { x: 80, y: 30 } },
                  },
                  { beside: { side: "above", beak: 60 } },
                )}
              />
              <BarFrame
                label="A step for the person, at a part of the screen"
                width={480}
                height={150}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  {
                    _tag: "yours",
                    told: "1 of 3. Select the table and open Data.",
                    about: { from: { x: 0, y: 0 }, to: { x: 80, y: 30 } },
                  },
                  { beside: { side: "right", beak: 40 } },
                )}
              />
              <BarFrame
                label="A step for the person, with no room beside it"
                height={100}
                wallpaper={theme}
                bar={sampleBar(scout, {
                  _tag: "yours",
                  told: "1 of 3. Select the table and open Data.",
                  about: null,
                })}
              />
              <BarFrame
                label="Done, for a moment"
                height={64}
                wallpaper={theme}
                replay
                bar={sampleBar(scout, { _tag: "working", doing: "Reading the invoice" })}
                then={{ bar: sampleBar(scout, { _tag: "ready" }) }}
              />
              <BarFrame
                label="Stopped"
                height={64}
                wallpaper={theme}
                bar={sampleBar(scout, { _tag: "stopped" })}
              />
            </div>
          </Labeled>
          <Labeled label="In every color a bot has">
            <div className="flex flex-wrap gap-4">
              {botColors.map((color) => (
                <BarFrame
                  key={color}
                  label={color}
                  width={440}
                  height={96}
                  wallpaper={theme}
                  bar={sampleBar(
                    { ...scout, profile: { ...scout.profile, avatar: { shape: "dome", color } } },
                    { _tag: "asking", text: "Remove this line?", told: null, about: null },
                  )}
                />
              ))}
            </div>
          </Labeled>
          <Labeled label="What it says hangs under the bar and grows downward; a long answer scrolls">
            <div className="flex flex-wrap gap-4">
              <BarFrame
                label="Speaking"
                height={150}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  { _tag: "working", doing: "Reading the invoice" },
                  { balloon: { text: "It still has last month’s", writing: true } },
                )}
              />
              <BarFrame
                label="Said, and ready again"
                height={190}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  { _tag: "ready" },
                  { balloon: { text: answer, writing: false } },
                )}
              />
              <BarFrame
                label="A very long answer"
                height={400}
                wallpaper={theme}
                bar={sampleBar(
                  scout,
                  { _tag: "ready" },
                  { balloon: { text: Array(8).fill(answer).join("\n\n"), writing: false } },
                )}
              />
            </div>
          </Labeled>
          <Labeled label="Every problem, in one plain sentence">
            <div className="flex flex-wrap gap-4">
              {Struct.keys(screenProblems).map((problem) => (
                <BarFrame
                  key={problem}
                  label={`Problem: ${problem}`}
                  height={128}
                  wallpaper={theme}
                  bar={sampleBar(scout, {
                    _tag: "problem",
                    problem,
                    again: screenProblems[problem],
                  })}
                />
              ))}
            </div>
          </Labeled>
          <Frame
            label="What it draws over the screen: frames with a note each, one at the edge, and its own pointer, which just clicked"
            width={760}
            height={420}
            replay
          >
            <div className="relative h-full">
              <SamplePage theme={theme} />
              <ScreenMarks
                bot={screenBotOf(scout)}
                marks={sampleMarks}
                drawing={[]}
                cursor={sampleCursor}
                bar={null}
                reading={null}
                onNotes={() => {}}
              />
            </div>
          </Frame>
          <Frame
            label="What it draws there by hand: lines, shapes and words, in its color or another"
            width={760}
            height={420}
            replay
          >
            <div className="relative h-full">
              <SamplePage theme={theme} />
              <ScreenMarks
                bot={screenBotOf(scout)}
                marks={[]}
                drawing={sampleDrawing}
                cursor={null}
                bar={null}
                reading={null}
                onNotes={() => {}}
              />
            </div>
          </Frame>
        </>
      )}
    </Section>
  );
}

/** The ways to put a bot on the screen. */
function OpeningOnYourScreenSection() {
  const { scout } = team.bots;
  const draftKey = useId();
  const narrowKey = useId();
  return (
    <Section title="Opening a bot on your screen">
      <Labeled label="The hand in the desktop app's composer, also as narrow as quick access's, a bot's offer there and in a browser, and the shortcut">
        <div className="flex max-w-(--layout-text-column) flex-col gap-4">
          <Composer
            draftKey={draftKey}
            recipient={scout.profile.name}
            value=""
            onValueChange={nothing}
            onAttachFiles={nothing}
            onOpenScreen={nothing}
            dictation={sampleDictation()}
            screenShortcut="Ctrl+Shift+Y"
            onSend={nothing}
          />
          <div className="w-[358px]">
            <Composer
              draftKey={narrowKey}
              recipient={scout.profile.name}
              value=""
              onValueChange={nothing}
              onAttachFiles={nothing}
              onOpenScreen={nothing}
              dictation={sampleDictation()}
              suggestion={{
                text: "Move the second meeting to Friday morning",
                after: EntryId.make("gallery-answer"),
              }}
              onSend={nothing}
            />
          </div>
          {(
            [{ _tag: "here", open: () => Promise.resolve(false) }, { _tag: "elsewhere" }] as const
          ).map((open) => (
            <MessageBubble
              key={open._tag}
              message={variants.screenOffer}
              position="single"
              onOpenAttachment={nothing}
              onRetry={nothing}
              openScreen={open}
            />
          ))}
          <ShortcutSetting
            opens="screen"
            shortcut={{
              status: { accelerator: DEFAULT_SCREEN_SHORTCUT, state: "registered" },
              change: () => Promise.resolve(null),
            }}
          />
        </div>
      </Labeled>
    </Section>
  );
}

function QuotesSection() {
  const { quotes } = variants;
  const scoutName = team.bots.scout.profile.name;
  return (
    <Section title="Reply and quote">
      <Labeled label="Try it: hover a message for Reply, or select part of one's text for Quote. The composer gathers what you quote, and a sent message's card goes to its source and lights it">
        <QuotingDemo />
      </Labeled>
      <Labeled label="Composer replying: the reply as a chip inside the field, above the text: the reply arrow, Scout's face, the start of the message on one line, and Cancel reply">
        <div className="max-w-(--layout-text-column)">
          <ComposerDemo initial="" recipient={scoutName} quotes={[quotes.replyToScout]} />
        </div>
      </Labeled>
      <Labeled label="Composer with two passages quoted where they were put, each a chip in the text: the quote mark, the words shortened, the pencil for a comment; Backspace takes a chip whole, and the first is commented">
        <div className="max-w-(--layout-text-column)">
          <ComposerDemo
            initial={`Let’s keep ${QUOTE_MARK} as it is, and Wren brings ${QUOTE_MARK}.`}
            recipient={scoutName}
            quotes={quotes.commented}
          />
        </div>
      </Labeled>
      <Labeled label="A draft whose passages have no place, written on the phone or before places: chips above the text, each with its author's face and a way out">
        <div className="max-w-(--layout-text-column)">
          <ComposerDemo initial="Let’s do this" recipient={scoutName} quotes={quotes.commented} />
        </div>
      </Labeled>
      <Labeled label="A comment being written, over a chip's pencil or by a selection's Quote: optional, Enter saves">
        <div className="w-fit rounded-lg border border-border bg-surface shadow-overlay">
          <QuoteCommentEditor
            passage="test ride on Saturday at 10"
            initial="Can we move this to 11?"
            saveLabel="Save"
            onSave={nothing}
            onCancel={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="Sent: two passages in the text where they were put, each a chip that goes to its source, the operator's comment under the text after its chip">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          <MessageBubble
            message={quotes.inline}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="Sent: a reply to Scout's message, and passages sent before places, one with the operator's comment under it; each a quiet block at the top of its bubble, with no colored bar">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          <MessageBubble
            message={quotes.reply}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={quotes.twoPassages}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
          <MessageBubble
            message={quotes.commentedSent}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="Composer asking about pages of the browser, each a chip where the caret was when the page's menu asked: the site's icon (a globe without one), what was asked about, and the page's title; Backspace takes a chip whole">
        <div className="max-w-(--layout-text-column)">
          <ComposerDemo
            initial={`Is ${PAGE_MARK} still on? See ${PAGE_MARK} and ${PAGE_MARK}`}
            recipient={scoutName}
            pages={[quotes.asked.selection, quotes.asked.link, quotes.asked.page]}
          />
        </div>
      </Labeled>
      <Labeled label="Sent: a passage of a page and a link on it, each a chip in the text that opens its page">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          <MessageBubble
            message={quotes.pagesSent}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="In a room: Wren replies to Juniper's draft">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          <MessageBubble
            message={quotes.roomReply}
            position="single"
            speaker={ids.wren}
            tint={team.bots.wren.profile.avatar}
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="The source a card or chip went to, lit: a soft tint behind its row that shows and fades, without moving">
        <div className="max-w-(--layout-text-column)">
          <MessageBubble
            message={quotes.source}
            position="single"
            tint={team.bots.scout.profile.avatar}
            onOpenAttachment={nothing}
            onRetry={nothing}
            sourceLit
          />
        </div>
      </Labeled>
      <Frame
        label="A reply whose message was deleted since: its card says so once tapped"
        width={420}
        height={130}
        replay
      >
        <MissingSource message={quotes.missing} />
      </Frame>
    </Section>
  );
}

/** A reply whose source is gone, its card tapped as it shows. */
function MissingSource({ message }: { readonly message: (typeof variants)["quotes"]["missing"] }) {
  const own = useRef<HTMLDivElement>(null);
  useEffect(() => {
    own.current?.querySelector("button")?.click();
  }, []);
  return (
    <div ref={own} className="flex h-full flex-col justify-end p-4">
      <OpenQuote value={() => Promise.resolve("missing")}>
        <MessageBubble
          message={message}
          position="single"
          onOpenAttachment={nothing}
          onRetry={nothing}
        />
      </OpenQuote>
    </div>
  );
}

/** Scout's news, Wren's note and the operator's reply, over a composer that takes what they quote. */
function QuotingDemo() {
  const gallerySecrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const { quotes } = variants;
  const entries = ordered([quotes.source, quotes.wrenNote, quotes.reply]);
  const draftKey = useId();
  const field = useRef<HTMLDivElement>(null);
  const draft = useDemoDraft("");
  const drafting: QuoteDrafting = {
    drafted: draft.writing.quotes,
    quote: (quote) =>
      quoteInComposer(field.current, quote, draft.writing.quotes, (at) => draft.quote(quote, at)),
    comments: true,
  };
  return (
    <div className="flex max-w-(--layout-text-column) flex-col gap-3">
      <Timeline
        rows={buildTimeline(entries)}
        room={null}
        workSteps={workSteps}
        submitting={notSubmitting}
        intents={timelineIntents}
        secrets={gallerySecrets}
        onOpenPair={nothing}
        onOpenRoom={nothing}
        onOpenBot={nothing}
        quotes={{ reveal: revealIn(entries), drafting }}
        recordScreen={null}
        openScreen={null}
      />
      <Composer
        draftKey={draftKey}
        recipient={team.bots.scout.profile.name}
        value={draft.writing.text}
        mentions={draft.writing.mentions}
        onValueChange={draft.setText}
        quotes={draft.writing.quotes}
        onUnquote={draft.unquote}
        onCommentQuote={draft.comment}
        onSend={() => draft.reset("")}
        inputRef={field}
      />
    </div>
  );
}

/**
 * A gallery composer's draft: its text, the mentions picked in it, what it
 * quotes and the pages it asks about, which follow its edits as the device's
 * drafts do (decisions 0118 and 0123).
 */
function useDemoDraft(
  initial: string,
  initialMentions: ReadonlyArray<DraftMention> = [],
  initialQuotes: ReadonlyArray<MessageQuote> = [],
  initialPages: ReadonlyArray<AskedPage> = [],
) {
  const [writing, setWriting] = useState<QuotedWriting & PagedWriting>({
    text: initial,
    mentions: initialMentions,
    quotes: initialQuotes,
    pages: initialPages,
  });
  return {
    writing,
    setText: (text: string, mentions: ReadonlyArray<DraftMention>, order?: ReadonlyArray<string>) =>
      setWriting((current) => {
        const quoted = rewrittenQuotes(current.quotes, current.text, { text, mentions }, order);
        const paged = rewrittenPages(current.pages, quoted.writing, order);
        return { ...paged.writing, quotes: quoted.quotes, pages: paged.pages };
      }),
    quote: (quote: MessageQuote, at?: number): "added" | "full" => {
      const next = quotedAt(writing, quote, at);
      if (next !== "full") setWriting(next);
      return next === "full" ? "full" : "added";
    },
    unquote: (index: number) => setWriting((current) => unquotedAt(current, index)),
    unask: (index: number) => setWriting((current) => unpagedAt(current, index)),
    comment: (index: number, comment: string) =>
      setWriting((current) => {
        const quote = current.quotes[index];
        return quote === undefined
          ? current
          : { ...current, quotes: current.quotes.with(index, withComment(quote, comment)) };
      }),
    /** Starts the draft over as `text`, quoting and asking about nothing. */
    reset: (text: string) => setWriting({ text, mentions: [], quotes: [], pages: [] }),
  };
}

/** A bot's message and the operator's, whose reactions change as the operator picks. */
function ReactingBubbles() {
  const { onBot, onOperator } = variants.reactions;
  const [botReactions, setBotReactions] = useState(onBot.reactions ?? []);
  const [operatorReactions, setOperatorReactions] = useState(onOperator.reactions ?? []);
  return (
    <div className="flex max-w-(--layout-text-column) flex-col gap-2">
      <MessageBubble
        message={{ ...onBot, reactions: botReactions }}
        position="single"
        onOpenAttachment={nothing}
        onRetry={nothing}
        onReact={(emoji) => setBotReactions((current) => reactionsWith(current, emoji))}
      />
      <MessageBubble
        message={{ ...onOperator, reactions: operatorReactions }}
        position="single"
        onOpenAttachment={nothing}
        onRetry={nothing}
        onReact={(emoji) => setOperatorReactions((current) => reactionsWith(current, emoji))}
      />
    </div>
  );
}

/** The gallery's documents, read as the server's would be, in the gallery's language. */
function GalleryDocuments({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  return (
    <DocumentsProvider key={locale} fetch={sampleDocumentBytes} locale={locale}>
      {children}
    </DocumentsProvider>
  );
}

const documentCards = [
  SAMPLE_DOCUMENTS.pdf,
  SAMPLE_DOCUMENTS.word,
  SAMPLE_DOCUMENTS.sheet,
  SAMPLE_DOCUMENTS.csv,
  SAMPLE_DOCUMENTS.markdown,
  SAMPLE_DOCUMENTS.text,
  SAMPLE_DOCUMENTS.slides,
  SAMPLE_DOCUMENTS.large,
  SAMPLE_DOCUMENTS.damaged,
  SAMPLE_DOCUMENTS.unreachable,
  SAMPLE_DOCUMENTS.loading,
];

const documentViews = [
  { label: "A PDF: its pages, drawn as they come into view", file: SAMPLE_DOCUMENTS.pdf },
  {
    label: "A Word document: headings, bold and italic, a numbered list, a table and a picture",
    file: SAMPLE_DOCUMENTS.word,
  },
  {
    label: "A spreadsheet: its sheets as tabs, dates and percentages in the reader's language",
    file: SAMPLE_DOCUMENTS.sheet,
  },
  { label: "A CSV file, with semicolons and a quoted field", file: SAMPLE_DOCUMENTS.csv },
  {
    label: "Markdown: headings, lists, a task list, a quote and a table",
    file: SAMPLE_DOCUMENTS.markdown,
  },
  { label: "Plain text", file: SAMPLE_DOCUMENTS.text },
  {
    label: "A presentation: each slide as its title, text and pictures",
    file: SAMPLE_DOCUMENTS.slides,
  },
  {
    label: "Couldn't open: no Word document inside, so it says why that may be and offers Save",
    file: SAMPLE_DOCUMENTS.damaged,
  },
  {
    label: "Too big: it unpacks past what a device reads, and offers Save",
    file: SAMPLE_DOCUMENTS.tooBig,
  },
  { label: "Out of reach: the server did not give its bytes", file: SAMPLE_DOCUMENTS.unreachable },
  { label: "Opening", file: SAMPLE_DOCUMENTS.loading },
] as const;

function DocumentsSection() {
  return (
    <Section title="Documents">
      <GalleryDocuments>
        <Labeled label="Cards in a conversation: each kind with the top of its first page or its first rows, and what it holds once read; a PDF too large to fetch for a card, one that cannot be read, one out of reach and one arriving">
          <div className="flex flex-wrap gap-2">
            {documentCards.map((file) => (
              <MessageFile key={file.id} attachment={file} onOpen={nothing} />
            ))}
          </div>
        </Labeled>
        {documentViews.map(({ label, file }) => (
          <Labeled key={file.id} label={`The viewer. ${label}`}>
            <div className="flex h-[30rem] flex-col overflow-hidden rounded-lg bg-viewer text-viewer-foreground">
              <DocumentPane attachment={file} onClose={nothing} onSave={nothing} />
            </div>
          </Labeled>
        ))}
      </GalleryDocuments>
    </Section>
  );
}

/** Who is on a tab: the faces, the one quiet line, and each bot's own pointer. */
/** A tab of the gallery's browser that `botId` is on, at `url`, acting there when `acting`. */
const sampleViewerTab = (name: string, botId: BotId, url: string, acting = true): ViewerTab => ({
  ref: BrowserTabRef.make(`tab_gallery_${name}`),
  url,
  title: "",
  loading: false,
  where: { kind: "server" },
  onIt: [botId],
  acting: acting ? botId : null,
  holder: { _tag: "bot", botId },
  private: false,
  icon: null,
  group: null,
});

/** `botId` on a tab at `url`, and on tabs at `more` besides. */
const sampleBrowsing = (botId: BotId, url: string, ...more: ReadonlyArray<string>): BotBrowsing => {
  const tab = sampleViewerTab(`${botId}_now`, botId, url);
  const others = more.map((each, index) =>
    sampleViewerTab(`${botId}_${index}`, botId, each, false),
  );
  return { botId, tab, tabs: [tab, ...others] };
};

/**
 * The way into the browser in the roster's footer, above Settings, while Scout
 * is on a tab: a row in the whole roster, the globe alone on the rail.
 */
function BrowserEntrySamples() {
  const source = useSampleSource();
  const bots = [...useBots().values()];
  const [browser] = useState(() => sampleBrowser([ids.scout]));
  return (
    <BrowserProvider source={browser}>
      <div className="flex flex-wrap items-end gap-4">
        <Labeled label="The roster's footer: the browser's globe above Settings, its dot while Scout is on a tab; on the web it opens Scout's tab, in the desktop app the browser's own window">
          <div className="w-72 rounded-md border border-border bg-sidebar">
            <SettingsButton
              data={source.data}
              intents={source.intents}
              browser={
                <BrowserEntry
                  bots={bots}
                  selected={ids.scout}
                  desktop={null}
                  compact={false}
                  onSee={nothing}
                />
              }
            />
          </div>
        </Labeled>
        <Labeled label="On the rail: the globe alone">
          <div className="w-(--layout-rail-width) rounded-md border border-border bg-sidebar">
            <SettingsButton
              data={source.data}
              intents={source.intents}
              compact
              browser={
                <BrowserEntry
                  bots={bots}
                  selected={ids.scout}
                  desktop={null}
                  compact
                  onSee={nothing}
                />
              }
            />
          </div>
        </Labeled>
      </div>
    </BrowserProvider>
  );
}

/** A bot's card, under what it does now, while it is on two tabs. */
function CardBrowsingSamples() {
  const bot = useBots().get(ids.scout);
  if (bot === undefined) return null;
  const scout = sampleBrowsing(
    ids.scout,
    "https://www.trailhead.example/tents",
    "https://prices.example",
  );
  return (
    <Labeled label="In the bot's card, under what it does now: the site, how many more tabs it is on, and See, which opens the tab">
      <div className="w-80 rounded-lg border border-border px-3 py-2.5">
        <CardBrowsingView bot={bot} browsing={scout} onSee={nothing} />
      </div>
    </Labeled>
  );
}

function BrowserLineSection() {
  const bots = useBots();
  const lines: ReadonlyArray<{
    readonly label: string;
    readonly line: Exclude<TabLine, { readonly _tag: "empty" }>;
  }> = [
    { label: "Bots on the tab", line: { _tag: "on-it", bots: [ids.scout, ids.wren] } },
    { label: "The person uses the page", line: { _tag: "waits-for-you", bots: [ids.scout] } },
    { label: "The person stopped", line: { _tag: "back-in", bots: [ids.scout], seconds: 3 } },
    {
      label: "After Wait for me",
      line: { _tag: "waits-until-continue", bots: [ids.scout, ids.wren] },
    },
    { label: "In use on another device", line: { _tag: "elsewhere", bots: [ids.scout] } },
    { label: "A saved login being typed", line: { _tag: "signing-in", bots: [ids.scout] } },
  ];
  const scout = bots.get(ids.scout);
  const wren = bots.get(ids.wren);
  return (
    <Section title="The browser: who has a tab and the bots' pointers">
      <Labeled label="At the end of the viewer's toolbar, then in the address of the desktop's browser: Wait for me while bots are on the tab, who waits for the person, the countdown with Now once the person stops, Continue after Wait for me, and what holds the tab elsewhere. Nothing says what a bot is doing">
        <div className="flex max-w-xl flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          {lines.map(({ label, line }) => (
            <Only key={label} label={label}>
              <div className="flex min-h-11 items-center justify-end gap-1 px-2 py-1.5">
                <TabHold line={line} onWait={nothing} onGiveBack={nothing} />
              </div>
              <div className="flex min-h-11 items-center justify-end gap-1 px-2 py-1.5">
                <TabHold inAddress line={line} onWait={nothing} onGiveBack={nothing} />
              </div>
            </Only>
          ))}
        </div>
      </Labeled>
      {scout !== undefined && wren !== undefined && (
        <Labeled label="Each bot's own pointer: an arrow in its color that leans into a move on its tip and stands upright at rest. Going to an element to act on it, it marks the element's corners in its color and says what it is to do there (Check · Direct flights only), until a beat after it acts; a click shows a small ring as it lands; a mouse resting on the arrow shows why, or else the bot's name, clear of the page's edges; a bot new to the tab comes in from behind its arrow; while the person holds the tab both move aside, faded">
          <PointerStage bots={[scout, wren]} />
        </Labeled>
      )}
      <CardBrowsingSamples />
      <BrowserEntrySamples />
      <PhoneTabGroupsSamples />
    </Section>
  );
}

/** The first pending question, answered for real: what was sent comes back as the answered card. */
function OwnWordsSample() {
  const [entry, setEntry] = useState<QuestionEntry | undefined>(variants.questions[0]);
  if (entry === undefined) return null;
  return (
    <QuestionCard
      entry={entry}
      onAnswer={(answers) => setEntry({ ...entry, status: { _tag: "answered", answers } })}
      onDismiss={() => setEntry({ ...entry, status: { _tag: "dismissed" } })}
      freeAnswers
    />
  );
}

function CardsSection() {
  return (
    <Section title="Questions, approvals and credentials">
      <Labeled label="Question: pending (tap an option), recommended and destructive options, a form of radio buttons, checkboxes and text, a harness question larger than a card used to hold (headers, previews, five questions stacked), answered, dismissed, expired, refused">
        <div className="flex flex-col gap-3">
          {variants.questions.map((entry) => (
            <QuestionCard
              key={entry.id}
              entry={entry}
              onAnswer={nothing}
              onDismiss={nothing}
              freeAnswers
            />
          ))}
        </div>
      </Labeled>
      <Frame
        label="A question answered in the operator's own words: Other answer… opens a field, and Enter sends it"
        width={460}
        height={330}
        padded
        replay
      >
        <OwnWordsSample />
      </Frame>
      <Labeled label="Approval: a whole command, indentation kept; one with the reason it asks; a summary only, with no grant for the session; a file change, its path above the coloured diff; a file read; a decision on its way; allowed; denied; expired; refused">
        <div className="flex flex-col gap-3">
          {variants.approvals.map(({ entry, submitting }) => (
            <ApprovalCard key={entry.id} entry={entry} onDecide={nothing} submitting={submitting} />
          ))}
        </div>
      </Labeled>
      <Labeled label="Approval becoming exact while it waits: the change arrives after the summary, and focus in the summary moves to it">
        <ApprovalBecomingExact />
      </Labeled>
      <Labeled label="A bot asks for a secret: a login, a value, either while the secrets can’t be read; saved, declined, expired">
        <AskCards />
      </Labeled>
      <Labeled label="Connector sign-in: pending, signed in, removed">
        <div className="flex flex-col gap-3">
          {variants.connectorAuths.map((entry) => (
            <ConnectorAuthCard key={entry.id} entry={entry} onSignIn={nothing} />
          ))}
        </div>
      </Labeled>
      <Labeled label="A service asks: a form, a page to open, answered, declined, no longer needed">
        <div className="flex flex-col gap-3">
          {variants.connectorInputs.map((entry) => (
            <ConnectorInputCard
              key={entry.id}
              entry={entry}
              onAnswer={nothing}
              onOpenPage={nothing}
            />
          ))}
        </div>
      </Labeled>
      <Labeled label="A bot asks your yes to add a connector: an address in your own network, an app you register; added, declined, failed, closed without an answer">
        <div className="flex flex-col gap-3">
          {variants.connectorAsks.map((entry) => (
            <ConnectorAskCard
              key={entry.id}
              entry={entry}
              setup={sampleOwnAppSetup}
              onAllow={nothing}
              onDecline={nothing}
              onOpenPage={nothing}
            />
          ))}
        </div>
      </Labeled>
      <Labeled label="A bot asks your yes to add an extension, or to remove one: what the review before you add one shows; then said yes, kept">
        <div className="flex flex-col gap-3">
          {variants.extensionAsks.map((entry) => (
            <ExtensionAskCard key={entry.id} entry={entry} onAnswer={nothing} />
          ))}
        </div>
      </Labeled>
      <Labeled label="Credential: one value pending with a link, provided, declined, expired; a sign-in asking for an email and a password, pending, provided, declined, expired">
        <div className="flex flex-col gap-3">
          {variants.secrets.map((entry) => (
            <SecretRequestCard
              key={entry.id}
              entry={entry}
              onProvide={nothing}
              onDecline={nothing}
            />
          ))}
        </div>
      </Labeled>
      <Labeled label="Help in the browser: a check, a sign-in, a step on no site; done, declined, the tab closed, expired">
        <div className="flex flex-col gap-3">
          {variants.browserHelps.map((entry) => (
            <BrowserHelpCard
              key={entry.id}
              entry={entry}
              onOpen={nothing}
              onDone={nothing}
              onDecline={nothing}
            />
          ))}
        </div>
      </Labeled>
      <Labeled label="In the conversation, a settled card is one quiet line that opens to the card: signed in, a question answered, a command allowed, a credential not sent">
        <SettledCards />
      </Labeled>
    </Section>
  );
}

/** A bot's ask for a secret in each state, each with secrets of its own. */
function AskCards() {
  const ready = askAccessOf(useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW }));
  const unreadable = askAccessOf(useSampleSecrets({ state: "unreadable", now: () => SAMPLE_NOW }));
  const [login, value, values, ...closed] = variants.asks;
  if (login === undefined || value === undefined || values === undefined) return null;
  // In Telegram, what is saved is the asking bot's alone.
  const inTelegram = { ...ready, view: null, sharing: false };
  return (
    <div className="flex flex-col gap-3">
      <SecretAskCard entry={login} secrets={ready} onDecline={nothing} />
      <SecretAskCard entry={value} secrets={ready} onDecline={nothing} />
      <SecretAskCard entry={values} secrets={ready} onDecline={nothing} />
      <SecretAskCard entry={value} secrets={unreadable} onDecline={nothing} />
      <SecretAskCard entry={login} secrets={inTelegram} onDecline={nothing} />
      {closed.map((entry) => (
        <SecretAskCard key={entry.id} entry={entry} secrets={ready} onDecline={nothing} />
      ))}
    </div>
  );
}

/** Cards the operator settled, as the conversation shows them: each one line that opens to its card. */
function SettledCards() {
  const gallerySecrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const settled = [
    variants.browserHelps.find((entry) => entry.status._tag === "done"),
    variants.questions.find((entry) => entry.status._tag === "answered"),
    variants.approvals
      .map(({ entry }) => entry)
      .find((entry) => entry.status._tag === "decided" && entry.status.decision !== "deny"),
    variants.secrets.find((entry) => entry.status === "declined"),
  ].filter((entry) => entry !== undefined);
  return (
    <div className="max-w-(--layout-text-column)">
      <Timeline
        rows={buildTimeline(settled)}
        room={null}
        workSteps={workSteps}
        submitting={notSubmitting}
        intents={timelineIntents}
        secrets={gallerySecrets}
        onOpenPair={nothing}
        onOpenRoom={nothing}
        onOpenBot={nothing}
        quotes={appSampleQuotes}
        recordScreen={null}
        openScreen={null}
      />
    </div>
  );
}

/** Scout in each state a turn under way can be in, from the sample's `now`. */
const turnStates = (() => {
  const ago = (seconds: number) =>
    DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) - seconds * 1000);
  const as = (state: Bot["state"]): Bot => ({ ...team.bots.scout, state });
  const running = variants.folds[0];
  // A turn on a step of its plan: the line says that step, in the bot's words.
  const planned: WorkFoldEntry["work"] = {
    plan: {
      steps: [
        { text: "Find the March invoices", status: "done" },
        { text: "Check the totals against the bank statement", status: "running" },
        { text: "Write you a summary", status: "pending" },
      ],
    },
    littleOnes: { ones: [], working: 0, total: 0 },
  };
  return [
    {
      name: "thinking",
      bot: as({
        _tag: "thinking",
        since: ago(7),
        stalled: false,
        typing: false,
        retrying: false,
      }),
      fold: null,
    },
    {
      name: "typing",
      bot: as({
        _tag: "thinking",
        since: ago(3),
        stalled: false,
        typing: true,
        retrying: false,
      }),
      fold: null,
    },
    {
      name: "working",
      bot: as({
        _tag: "working",
        since: ago(72),
        stalled: false,
        typing: false,
        retrying: false,
        activity: "pnpm test billing",
        activityKind: "command",
        tool: null,
        littleOnes: 0,
      }),
      fold: running?.entry ?? null,
    },
    {
      // On a step of its plan, the line says that step, never the tool it is using.
      name: "on its plan",
      bot: as({
        _tag: "working",
        since: ago(40),
        stalled: false,
        typing: false,
        retrying: false,
        activity: "Using the browser",
        activityKind: "tool",
        tool: "browser",
        littleOnes: 0,
      }),
      fold: running === undefined ? null : { ...running.entry, work: planned },
    },
    {
      name: "waiting",
      bot: as({ _tag: "waiting", entryId: EntryId.make("variant-approval"), since: ago(134) }),
      fold: running?.entry ?? null,
    },
    {
      name: "stalled",
      bot: as({
        _tag: "working",
        since: ago(1220),
        stalled: true,
        typing: false,
        retrying: false,
        activity: null,
        activityKind: null,
        tool: null,
        littleOnes: 0,
      }),
      fold: running?.entry ?? null,
    },
    {
      name: "retrying",
      bot: as({
        _tag: "working",
        since: ago(95),
        stalled: false,
        typing: false,
        retrying: true,
        activity: "pnpm test billing",
        activityKind: "command",
        tool: null,
        littleOnes: 0,
      }),
      fold: running?.entry ?? null,
    },
    {
      // On a browser step, what it does on the page.
      name: "past an hour",
      bot: as({
        _tag: "working",
        since: ago(3723),
        stalled: false,
        typing: false,
        retrying: false,
        activity: null,
        activityKind: "tool",
        tool: "browser",
        browserAction: "navigate",
        littleOnes: 0,
      }),
      fold: running?.entry ?? null,
    },
  ] as const;
})();

/** A reply with a connector's app in it: the operator's question, the app, what Scout said after. */
const appReplies = () => {
  const scout = { _tag: "bot", botId: ids.scout } as const;
  let order = 0;
  const said = (author: Entry["author"], minutes: number, text: string): Entry => ({
    _tag: "message",
    id: EntryId.make(`app-reply-${++order}`),
    order: EntryOrder.make(order),
    author,
    createdAt: minutesAgo(minutes),
    text,
    attachments: [],
    mentions: { _tag: "bots", ids: [] },
    delivery: { _tag: "delivered" },
    commandId: null,
    reactions: [],
  });
  const app = (ref: typeof sampleConnectorAppRef, minutes: number): Entry => ({
    _tag: "connector-app",
    id: EntryId.make(`app-reply-${++order}`),
    order: EntryOrder.make(order),
    author: scout,
    createdAt: minutesAgo(minutes),
    app: ref,
  });
  const asked = said({ _tag: "operator" }, 6, "Which of the three does the shop have in my size?");
  const shown = [
    asked,
    app(sampleConnectorAppRef, 5),
    said(scout, 5, "Only the Ridge 7 comes in M right now, and there are two."),
  ];
  const reply = said(scout, 1, "Held: the Ridge 7 in M waits for you until Saturday.");
  const earlier = [
    said({ _tag: "operator" }, 40, "Any news from the shop about the test ride?"),
    said(scout, 39, "Saturday at ten works for them. I put it in your calendar."),
    said({ _tag: "operator" }, 38, "Great, thanks."),
  ];
  return {
    shown: buildTimeline(shown),
    asking: buildTimeline([asked, app(sampleAskingAppRef, 5)]),
    // Full screen once the operator asked to hold it: Scout's answer shows over the app.
    withReply: buildTimeline([...shown, reply]),
    fullscreen: {
      key: sampleConnectorAppRef.viewId,
      mode: "fullscreen",
      since: readThrough(buildTimeline(shown).map(rowOrder)),
    } satisfies StagedFrom,
    scrolled: buildTimeline([...earlier, ...shown]),
    pinned: { key: sampleConnectorAppRef.viewId, mode: "pip", since: null } satisfies StagedFrom,
  };
};

/** A conversation in a frame, its area and its composer, with an app shown other than in the reply. */
function StagedConversation({
  rows,
  staged,
}: {
  rows: ReturnType<typeof buildTimeline>;
  staged: StagedFrom;
}) {
  const gallerySecrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  return (
    <div className="flex h-full flex-col bg-background">
      <div ref={setArea} className="relative flex min-h-0 flex-1 flex-col">
        <div ref={setScroller} className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
          <div className="px-3 py-4">
            <AppStageProvider area={area} scroller={scroller} rows={rows} initial={staged}>
              <Timeline
                rows={rows}
                room={null}
                workSteps={workSteps}
                submitting={notSubmitting}
                intents={timelineIntents}
                secrets={gallerySecrets}
                onOpenPair={nothing}
                onOpenRoom={nothing}
                onOpenBot={nothing}
                quotes={appSampleQuotes}
                recordScreen={null}
                openScreen={null}
              />
            </AppStageProvider>
          </div>
        </div>
      </div>
      <div className="px-3 pt-1 pb-3">
        <ComposerDemo initial="" recipient={team.bots.scout.profile.name} />
      </div>
    </div>
  );
}

function ConnectorAppsSection() {
  const [appReply] = useState(appReplies);
  const gallerySecrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const timeline = (rows: ReturnType<typeof buildTimeline>) => (
    <div className="max-w-(--layout-text-column)">
      <Timeline
        rows={rows}
        room={null}
        workSteps={workSteps}
        submitting={notSubmitting}
        intents={timelineIntents}
        secrets={gallerySecrets}
        onOpenPair={nothing}
        onOpenRoom={nothing}
        onOpenBot={nothing}
        quotes={appSampleQuotes}
        recordScreen={null}
        openScreen={null}
      />
    </div>
  );
  return (
    <Section title="Connector apps">
      <Labeled label="In the bot's reply, where its call happened, and the reply going on below it">
        {timeline(appReply.shown)}
      </Labeled>
      <Labeled label="An app asking to run one of its connector's tools: the operator allows it, under the frame, where the app cannot reach">
        {timeline(appReply.asking)}
      </Labeled>
      <Frame
        label="Full screen over the conversation, with its composer, and the bot's reply over the app"
        width={640}
        height={560}
      >
        <StagedConversation rows={appReply.withReply} staged={appReply.fullscreen} />
      </Frame>
      <Frame label="Pinned at the top while the conversation scrolls" width={640} height={460}>
        <StagedConversation rows={appReply.scrolled} staged={appReply.pinned} />
      </Frame>
    </Section>
  );
}

/**
 * Bot apps in replies: the card a first version leaves, the same card once
 * the app is archived or deleted, and a bot asking to delete one.
 */
const botAppReplies = () => {
  const juniper = { _tag: "bot", botId: ids.juniper } as const;
  let order = 0;
  const next = (minutes: number) => ({
    id: EntryId.make(`bot-app-${++order}`),
    order: EntryOrder.make(order),
    createdAt: minutesAgo(minutes),
  });
  const said = (author: Entry["author"], minutes: number, text: string): Entry => ({
    _tag: "message",
    ...next(minutes),
    author,
    text,
    attachments: [],
    mentions: { _tag: "bots", ids: [] },
    delivery: { _tag: "delivered" },
    commandId: null,
    reactions: [],
  });
  const card = (madeBy: BotId, app: Pick<BotAppRef, "appId" | "name" | "icon">): Entry => ({
    _tag: "bot-app",
    ...next(10),
    author: { _tag: "bot", botId: madeBy },
    app: { ...app, version: 1, note: null },
  });
  const asking = (status: BotAppDeleteEntry["status"]): Entry => ({
    _tag: "bot-app-delete",
    ...next(2),
    author: juniper,
    app: { appId: sampleAppIds.scores, name: "Board games", icon: "trophy" },
    status,
  });
  return {
    made: buildTimeline([
      said({ _tag: "operator" }, 12, "Can we keep the shopping list somewhere we both tick off?"),
      card(ids.juniper, {
        appId: sampleAppIds.shopping,
        name: "Shopping list",
        icon: "shopping-cart",
      }),
      said(juniper, 10, "Here it is. Add to it any time; I see what you change."),
    ]),
    archived: buildTimeline([
      card(ids.scout, { appId: sampleAppIds.pantry, name: "Pantry", icon: "package" }),
    ]),
    // An app no longer in the library.
    deleted: buildTimeline([
      card(ids.scout, {
        appId: BotAppId.make("bapp_gone000000000000000"),
        name: "Trip budget",
        icon: "wallet",
      }),
    ]),
    asking: buildTimeline([
      said({ _tag: "operator" }, 3, "We don't play board games anymore, you can drop that app."),
      asking("pending"),
    ]),
    closed: buildTimeline([asking("deleted"), asking("declined")]),
  };
};

function BotAppsSection() {
  const [replies] = useState(botAppReplies);
  const gallerySecrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const timeline = (rows: ReturnType<typeof buildTimeline>) => (
    <div className="max-w-(--layout-text-column)">
      <Timeline
        rows={rows}
        room={null}
        workSteps={workSteps}
        submitting={notSubmitting}
        intents={timelineIntents}
        secrets={gallerySecrets}
        onOpenPair={nothing}
        onOpenRoom={nothing}
        onOpenBot={nothing}
        quotes={appSampleQuotes}
        recordScreen={null}
        openScreen={null}
      />
    </div>
  );
  return (
    <Section title="Bot apps">
      <Labeled label="In the bot's reply, where it published the app: the person's records, who changed each, and the pin and full screen in its header">
        {timeline(replies.made)}
      </Labeled>
      <Labeled label="Archived: read-only, with Unarchive; deleted: a quiet line where it was">
        <div className="flex flex-col gap-4">
          {timeline(replies.archived)}
          {timeline(replies.deleted)}
        </div>
      </Labeled>
      <Labeled label="A bot asks before it deletes an app: pending, then deleted, then kept">
        <div className="flex flex-col gap-4">
          {timeline(replies.asking)}
          {timeline(replies.closed)}
        </div>
      </Labeled>
      <Frame
        label="The Apps page: the apps by who made them, the archived ones folded, and the way in at the roster's foot; Shopping list pinned in the strip"
        width={1280}
        height={720}
      >
        <ShellFrame initial={null} initialApps={{ _tag: "list" }} />
      </Frame>
      <Frame
        label="The Apps page while its list loads: skeleton rows in its place"
        width={640}
        height={360}
      >
        <div className="flex h-full flex-col bg-background">
          <AppsScreen
            place={{ _tag: "list" }}
            apps={null}
            access={sampleBotAppAccess}
            appLink={() => rowButton(nothing)}
            onBack={nothing}
          />
        </div>
      </Frame>
      <Frame label="One app on its own screen, with its menu" width={1280} height={720}>
        <ShellFrame
          initial={null}
          initialApps={{ _tag: "app", appId: sampleAppIds.shopping, versions: false }}
        />
      </Frame>
      <Frame label="Its versions: what each changed, and Restore" width={1280} height={720}>
        <ShellFrame
          initial={null}
          initialApps={{ _tag: "app", appId: sampleAppIds.scores, versions: true }}
        />
      </Frame>
    </Section>
  );
}

function WorkSection() {
  return (
    <AttachmentImagesProvider fetch={galleryImage}>
      <Section title="A turn's work">
        <Labeled label="Under way: thinking before any step, typing the next message of a first contact, working on a step (its steps open), on a step of its plan, which its line says in the bot's words, waiting on the operator, stalled, having trouble reaching its AI while it is tried again, past an hour on a browser step, which its line says by what it does on the page">
          <div className="flex max-w-(--layout-text-column) flex-col gap-2">
            {turnStates.map(({ name, bot, fold }) => (
              <WorkFold
                key={name}
                fold={fold}
                live={{ bot, lastEntry: null }}
                steps={fold === null ? null : (variants.folds[0]?.steps ?? null)}
                onOpenChange={nothing}
                onOpenImage={nothing}
              />
            ))}
          </div>
        </Labeled>
        <Labeled label="Folded: running with no turn seen, finished, images it looked at (shown, arriving, gone), finished with work it handed off still running, using a connector's skills, loading its steps, stopped, failed, filling saved logins (filled, refused on a lookalike, secrets unavailable)">
          <div className="flex flex-col gap-2">
            {variants.folds.map(({ entry, steps, open }) => (
              <WorkFold
                key={entry.id}
                fold={entry}
                live={null}
                steps={steps}
                defaultOpen={open}
                onOpenChange={nothing}
                onOpenImage={nothing}
              />
            ))}
          </div>
        </Labeled>
      </Section>
    </AttachmentImagesProvider>
  );
}

/** Scout at work on `doing`, with `littleOnes` of its little ones at work. */
const scoutWorking = (doing: string, littleOnes = 0): Bot => ({
  ...team.bots.scout,
  state: {
    _tag: "working",
    since: DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) - 72_000),
    stalled: false,
    typing: false,
    retrying: false,
    activity: doing,
    activityKind: "command",
    tool: null,
    littleOnes,
  },
});

/** The gallery's running fold, carrying `work`; finished when the turn is not `live`. */
const foldWith = (id: string, work: TurnWork, live = true): WorkFoldEntry | null => {
  const running = variants.folds[0]?.entry;
  const finished = variants.folds[1]?.entry;
  const base = live ? running : finished;
  return base === undefined ? null : { ...base, id: EntryId.make(id), work };
};

/**
 * One turn played from its first step to its end, from `beats`, with `reply`
 * over its row once the turn is over, as the conversation puts a finished
 * turn's work under its reply. Replay starts it again.
 */
function PlayedTurn({
  beats,
  reply = null,
}: {
  readonly beats: ReadonlyArray<PlayedBeat>;
  readonly reply?: MessageEntry | null;
}) {
  const [run, setRun] = useState(0);
  return (
    <div className="flex min-h-64 max-w-(--layout-text-column) flex-col items-start gap-2">
      <Button variant="outline" size="sm" onClick={() => setRun(run + 1)}>
        Replay
      </Button>
      <PlayedOnce key={run} beats={beats} reply={reply} />
    </div>
  );
}

/** The turn played once, from its first beat, on its own timers. */
function PlayedOnce({
  beats,
  reply,
}: {
  readonly beats: ReadonlyArray<PlayedBeat>;
  readonly reply: MessageEntry | null;
}) {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const timers = beats.map((played, index) => window.setTimeout(() => setBeat(index), played.at));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [beats]);
  const played = beats[beat];
  if (played === undefined) return null;
  const working = played.work.littleOnes.ones.filter((one) => one.status === "working").length;
  return (
    <div className="flex w-full flex-col">
      {!played.live && reply !== null && (
        <div className="arrive mt-3">
          <MessageBubble
            message={reply}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
        </div>
      )}
      <WorkFold
        fold={foldWith("fold-played", played.work, played.live)}
        live={played.live ? { bot: scoutWorking(played.doing, working), lastEntry: null } : null}
        steps={null}
        onOpenChange={nothing}
        onOpenImage={nothing}
      />
    </div>
  );
}

/**
 * A member's turn in a room played whole, with no plan: its place arrives as
 * it splits into two, one does its part, the other fails, and its place goes
 * once the last is home. Replay starts it again.
 */
function PlayedRoom() {
  const [run, setRun] = useState(0);
  return (
    <div className="flex min-h-48 max-w-(--layout-text-column) flex-col items-start gap-2">
      <Button variant="outline" size="sm" onClick={() => setRun(run + 1)}>
        Replay
      </Button>
      <PlayedRoomOnce key={run} />
    </div>
  );
}

function PlayedRoomOnce() {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const timers = playedRoom.map((played, index) =>
      window.setTimeout(() => setBeat(index), played.at),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);
  const work = playedRoom[beat]?.work ?? null;
  const room = {
    ...team.room,
    answering: [ids.juniper],
    memberWork: work === null ? [] : [{ botId: ids.juniper, work }],
  };
  return (
    <div className="flex w-full flex-col">
      <RoomWork room={room} />
      <AnsweringLine room={room} />
    </div>
  );
}

function PlanAndLittleOnesSection() {
  const none = sampleLittleOnes([]);
  const turn = (id: string, work: TurnWork, live = true) => (
    <WorkFold
      fold={foldWith(id, work, live)}
      live={live ? { bot: scoutWorking("Comparing the three vendors"), lastEntry: null } : null}
      steps={null}
      onOpenChange={nothing}
      onOpenImage={nothing}
    />
  );
  const split = (count: number): RosterItem => ({
    _tag: "bot",
    bot: scoutWorking("Comparing the three vendors", count),
    unread: false,
    lastEntry: null,
    lastActivityAt: null,
  });
  return (
    <Section title="A turn's plan and its little ones">
      <Labeled label="A turn played whole: the plan moves on, the bot splits into three, one fails, they go home, and the turn folds. Hover a little one for its line in full">
        <PlayedTurn beats={playedTurn} />
      </Labeled>
      <Labeled label="Work handed off: the bot splits into three and replies while they still work; they stay under its face, the row says it is working, and it folds once the last is home">
        <PlayedTurn beats={playedHandOff} reply={variants.bubbles.handOff} />
      </Labeled>
      <Labeled label="The plan while the turn runs: its first step, half way, a long plan around where the bot is">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          {turn("fold-plan-first", { plan: samplePlan(0), littleOnes: none })}
          {turn("fold-plan-half", { plan: samplePlan(2), littleOnes: none })}
          {turn("fold-plan-long", { plan: longPlan, littleOnes: none })}
        </div>
      </Labeled>
      <Labeled label="The little ones at work: three by the plan, four and more with no plan, one alone, one the engine gave no words for">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          {turn("fold-little-three", {
            plan: samplePlan(1),
            littleOnes: sampleLittleOnes(["working", "working", "working"]),
          })}
          {turn("fold-little-more", {
            plan: null,
            littleOnes: sampleLittleOnes(["working", "working", "done", "working", "working"], 2),
          })}
          {turn("fold-little-one", { plan: null, littleOnes: sampleLittleOnes(["working"]) })}
          {turn("fold-little-unnamed", { plan: null, littleOnes: unnamedLittleOne })}
        </div>
      </Labeled>
      <Labeled label="A reply with its little ones still out: the turn is over, and the three it handed off still work under the bot's face">
        <div className="flex max-w-(--layout-text-column) flex-col">
          {turn(
            "fold-handed-off",
            {
              plan: null,
              littleOnes: sampleLittleOnes(["working", "working", "working"]),
            },
            false,
          )}
          <div className="mt-3">
            <MessageBubble
              message={variants.bubbles.handOff}
              position="single"
              onOpenAttachment={nothing}
              onRetry={nothing}
            />
          </div>
        </div>
      </Labeled>
      <Labeled label="Once the turn is over: the plan done, a plan a stopped turn left half way, and no line for a plan of one step">
        <div className="flex flex-col gap-2">
          {turn("fold-plan-done", { plan: samplePlan(4), littleOnes: none }, false)}
          {turn("fold-plan-partial", { plan: samplePlan(2), littleOnes: none }, false)}
          {turn("fold-plan-single", { plan: samplePlan(0, ["Reply"]), littleOnes: none }, false)}
        </div>
      </Labeled>
      <Labeled label="In a room: under each member whose turn there has a plan or little ones, above who is answering">
        <div className="flex max-w-(--layout-text-column) flex-col">
          <RoomWork
            room={{
              ...team.room,
              memberWork: [
                {
                  botId: ids.juniper,
                  work: {
                    plan: samplePlan(1),
                    littleOnes: sampleLittleOnes(["working", "working"]),
                  },
                },
                { botId: ids.scout, work: { plan: samplePlan(2), littleOnes: none } },
              ],
            }}
          />
          <AnsweringLine room={team.room} />
        </div>
      </Labeled>
      <Labeled label="A member's turn in a room played whole, with no plan: it splits into two, one does its part, one fails, and its place goes once the last is home">
        <PlayedRoom />
      </Labeled>
      <Labeled label="In the roster: a dot by the avatar for each little one at work, four at most">
        <ul className="flex w-(--layout-roster-width) max-w-full flex-col gap-px rounded-md bg-sidebar p-2">
          {[1, 3, 6].map((count) => (
            <li key={count}>
              <RosterRow item={split(count)} selected={false} />
            </li>
          ))}
        </ul>
      </Labeled>
    </Section>
  );
}

function NoticesSection() {
  return (
    <Section title="Notices and event lines">
      <Labeled label="Notices">
        <div className="flex flex-col">
          {variants.notices.map((entry) => (
            <NoticeLine
              key={entry.id}
              entry={entry}
              onRetry={nothing}
              onOpenConversation={nothing}
              onOpenSettings={
                noticeSettingsBot(entry.notice, team.bots.scout.id) === null ? null : nothing
              }
            />
          ))}
        </div>
      </Labeled>
      <Labeled label="A kind from a newer server">
        <NeedsUpdateLine />
      </Labeled>
      <Labeled label="Event lines: handoffs, routine changes, a saved name, a team">
        <div className="flex flex-col">
          {variants.eventLines.map((line) => (
            <EventLine
              key={latestOfLine(line).id}
              line={line}
              room={null}
              onOpenRoutine={nothing}
              onOpenPair={nothing}
              onOpenRoom={nothing}
              onOpenAppVersions={nothing}
            />
          ))}
        </div>
      </Labeled>
    </Section>
  );
}

/** A summary approval that the button makes exact, as the engine's fetched change does. */
function ApprovalBecomingExact() {
  const [fetched, setFetched] = useState(false);
  const { summary, exact } = variants.approvalBecomingExact;
  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        data-gallery-fetch
        disabled={fetched}
        onClick={() => setFetched(true)}
        className="rounded-sm bg-muted px-2.5 py-1 text-xs disabled:opacity-50"
      >
        Bring the fetched change
      </button>
      <div className="w-full">
        <ApprovalCard entry={fetched ? exact : summary} onDecide={nothing} />
      </div>
    </div>
  );
}

/** Files in every state the composer shows: uploading, ready, and refused. */
const draftFiles: ReadonlyArray<DraftFile> = [
  {
    _tag: "uploading",
    key: "photo",
    name: "Team photo.jpg",
    mediaType: "image/jpeg",
    size: 2_400_000,
    sent: 900_000,
  },
  {
    _tag: "ready",
    key: "brief",
    attachment: {
      id: AttachmentId.make("gallery-brief"),
      name: "Brief.pdf",
      mediaType: "application/pdf",
      size: 184_000,
    },
  },
  {
    _tag: "failed",
    key: "video",
    name: "Launch video.mov",
    mediaType: "video/quicktime",
    size: 900_000_000,
    problem: "too-large",
  },
];

/** Room messages that mention members, `@everyone` and a bot deleted since. */
function MentionBubbles() {
  const { bubbles } = variants;
  const { scout, wren, juniper } = team.bots;
  const gone = BotId.make("gallery-deleted-bot");
  return (
    <div className="flex max-w-(--layout-text-column) flex-col gap-2">
      <MessageBubble
        message={{ ...bubbles.operator, text: "@Scout and @Juniper, can you check the numbers?" }}
        position="single"
        mentionable={[
          { name: scout.profile.name, of: { _tag: "bot", botId: scout.id } },
          { name: juniper.profile.name, of: { _tag: "bot", botId: juniper.id } },
        ]}
        onOpenAttachment={nothing}
        onRetry={nothing}
      />
      <MessageBubble
        message={{ ...bubbles.bot, text: "On it. @Wren, the photo from the workshop is yours." }}
        position="single"
        tint={scout.profile.avatar}
        mentionable={[{ name: wren.profile.name, of: { _tag: "bot", botId: wren.id } }]}
        onOpenAttachment={nothing}
        onRetry={nothing}
      />
      <MessageBubble
        message={{ ...bubbles.operator, text: "@everyone, thanks. @Pip had it last week." }}
        position="single"
        mentionable={[
          { name: EVERYONE, of: null },
          { name: "Pip", of: { _tag: "bot", botId: gone } },
        ]}
        onOpenAttachment={nothing}
        onRetry={nothing}
      />
    </div>
  );
}

/** The operator's message in Scout's conversation, naming another bot and a room Scout is in. */
function ConversationMentionBubble() {
  const { wren } = team.bots;
  return (
    <div className="flex max-w-(--layout-text-column) flex-col gap-2">
      <MessageBubble
        message={{
          ...variants.bubbles.operator,
          text: `Ask @${wren.profile.name} for the workshop photo, then tell @${team.room.name} it is in.`,
        }}
        position="single"
        mentionable={[
          { name: wren.profile.name, of: { _tag: "bot", botId: wren.id } },
          { name: team.room.name, of: { _tag: "room", roomId: team.room.id } },
        ]}
        onOpenAttachment={nothing}
        onRetry={nothing}
      />
    </div>
  );
}

function ComposerDemo({
  initial,
  recipient,
  files: initialFiles = [],
  sending = false,
  notSaved = false,
  replaced: initialReplaced = null,
  mentionable,
  mentions: initialMentions = [],
  suggestion = null,
  quotes: initialQuotes = [],
  pages: initialPages = [],
  dictation,
  dictating = false,
}: {
  initial: string;
  recipient: string;
  /** What the draft quotes. */
  quotes?: ReadonlyArray<MessageQuote>;
  /** The pages of the browser it asks about. */
  pages?: ReadonlyArray<AskedPage>;
  files?: ReadonlyArray<DraftFile>;
  sending?: boolean;
  /** The device could not keep the draft yet. */
  notSaved?: boolean;
  /** Text another tab replaced, on offer. */
  replaced?: string | null;
  /** What `@` offers: in a room, its members; in a bot's conversation, its bots and rooms. */
  mentionable?: MentionChoices;
  /** The mentions picked in `initial`. */
  mentions?: ReadonlyArray<DraftMention>;
  /** A suggested reply. */
  suggestion?: SuggestedReply | null;
  /** Dictation: a microphone beside Send. */
  dictation?: DictationSource;
  /** The microphone is pressed as the frame shows, so it shows dictation under way. */
  dictating?: boolean;
}) {
  const draftKey = useId();
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (dictating) frame.current?.querySelector<HTMLElement>("[data-dictation]")?.click();
  }, [dictating]);
  const draft = useDemoDraft(initial, initialMentions, initialQuotes, initialPages);
  const [files, setFiles] = useState(initialFiles);
  const [replaced, setReplaced] = useState(initialReplaced);
  const [aside, setAside] = useState(false);
  return (
    <div ref={frame}>
      <Composer
        draftKey={draftKey}
        recipient={recipient}
        value={draft.writing.text}
        mentions={draft.writing.mentions}
        onValueChange={draft.setText}
        files={files}
        quotes={draft.writing.quotes}
        onUnquote={draft.unquote}
        onCommentQuote={draft.comment}
        pages={draft.writing.pages}
        onUnask={draft.unask}
        sending={sending}
        notSaved={notSaved}
        onAttachFiles={nothing}
        onDetachFile={(key) => setFiles((current) => current.filter((file) => file.key !== key))}
        onSend={() => draft.reset("")}
        dictation={dictation}
        {...(mentionable === undefined ? {} : { mentionable })}
        suggestion={aside ? null : suggestion}
        onSetAside={() => setAside(true)}
        {...(replaced === null
          ? {}
          : {
              replaced: {
                revision: 1,
                onRestore: () => {
                  draft.reset(replaced);
                  setReplaced(null);
                },
                onDismiss: () => setReplaced(null),
              },
            })}
      />
    </div>
  );
}

function ComposerSection() {
  return (
    <Section title="Conversation header and composer">
      <Labeled label="Headers: a working bot, a waiting bot and a blocked bot, each its face and its name over its title; Moss, a bot with no title, by its name alone; a room with work under way, the same room while its work stops, a room at rest. None offers Stop: it is in the details">
        <div className="flex flex-col gap-2">
          {(
            [
              { key: "working", subject: { _tag: "bot", bot: team.bots.scout } },
              { key: "waiting", subject: { _tag: "bot", bot: team.bots.atlas } },
              { key: "blocked", subject: { _tag: "bot", bot: team.bots.ledger } },
              { key: "untitled", subject: { _tag: "bot", bot: team.bots.moss } },
              { key: "room", subject: { _tag: "room", room: team.room } },
              { key: "room-stopping", subject: { _tag: "room", room: stoppingRoom } },
              { key: "room-resting", subject: { _tag: "room", room: restingRoom } },
            ] as const
          ).map(({ key, subject }) => (
            <div key={key} className="rounded-md border border-border">
              <ConversationHeader
                subject={subject}
                detailsOpen={false}
                onToggleDetails={nothing}
                onBack={nothing}
                folds={[]}
                onAnnounce={nothing}
              />
            </div>
          ))}
        </div>
      </Labeled>
      <Labeled label="Composer: empty, with a draft, with files uploading, ready and refused, handing a draft over, which takes no files dropped on it, not saved on the device yet, and offering back text another tab replaced">
        <div className="flex max-w-(--layout-text-column) flex-col gap-3">
          <ComposerDemo initial="" recipient={team.bots.scout.profile.name} />
          <ComposerDemo
            initial={
              "Ask whether the photo can go on the website too.\nAnd keep the intro under 80 words."
            }
            recipient={team.room.name}
          />
          <ComposerDemo
            initial="The brief and the photo for Friday."
            recipient={team.bots.scout.profile.name}
            files={draftFiles}
          />
          <ComposerDemo
            initial="On its way to the outbox."
            recipient={team.bots.scout.profile.name}
            sending
          />
          <ComposerDemo
            initial="Held here until the device can keep it."
            recipient={team.bots.ledger.profile.name}
            notSaved
          />
          <ComposerDemo
            initial="Book the venue for the 14th."
            recipient={team.bots.atlas.profile.name}
            replaced="Book the venue for the 14th, and ask about parking."
          />
        </div>
      </Labeled>
      <div className="flex flex-wrap gap-4">
        <Frame label="Dictation: at rest, the microphone beside Send" width={440} height={120}>
          <div className="p-3">
            <ComposerDemo
              initial=""
              recipient={team.bots.scout.profile.name}
              dictation={sampleDictation()}
            />
          </div>
        </Frame>
        <Frame
          label="Dictation: recording, in the composer: Cancel, the time, the level and Stop. The field still takes typing"
          width={440}
          height={120}
        >
          <div className="p-3">
            <ComposerDemo
              initial="Hi Atlas, "
              recipient={team.bots.atlas.profile.name}
              dictation={sampleDictation()}
              dictating
            />
          </div>
        </Frame>
        <Frame label="Dictation: being written down, in place" width={440} height={120}>
          <div className="p-3">
            <ComposerDemo
              initial="Hi Atlas, "
              recipient={team.bots.atlas.profile.name}
              dictation={sampleDictation({ state: { _tag: "finishing" } })}
              dictating
            />
          </div>
        </Frame>
        <Frame
          label="Dictation: the service refused the key, said inside the composer with Set up"
          width={440}
          height={160}
        >
          <div className="p-3">
            <ComposerDemo
              initial=""
              recipient={team.bots.scout.profile.name}
              dictation={sampleDictation({ state: { _tag: "failed", reason: "cloud-refused" } })}
              dictating
            />
          </div>
        </Frame>
        <Frame
          label="Dictation: not set up, in quick access, where Settings is not at hand (elsewhere a press opens Settings → Voice)"
          width={440}
          height={160}
        >
          <div className="p-3">
            <ComposerDemo
              initial=""
              recipient={team.bots.scout.profile.name}
              dictation={sampleDictation({
                reach: { _tag: "blocked", block: "setup" },
                setUp: false,
              })}
              dictating
            />
          </div>
        </Frame>
        <Frame label="Dictation: the microphone not allowed" width={440} height={160}>
          <div className="p-3">
            <ComposerDemo
              initial=""
              recipient={team.bots.scout.profile.name}
              dictation={sampleDictation({ refusedFor: "denied" })}
              dictating
            />
          </div>
        </Frame>
        <Frame
          label="Dictation: a page on plain http, where a press explains"
          width={440}
          height={180}
        >
          <div className="p-3">
            <ComposerDemo
              initial=""
              recipient={team.bots.scout.profile.name}
              dictation={sampleDictation({ reach: { _tag: "blocked", block: "insecure-page" } })}
              dictating
            />
          </div>
        </Frame>
      </div>
      <Labeled label="Composer offering the reply a bot suggests with its message: faint in place of the placeholder, whole however long, and ending in the key that takes it (Tab, or Space where the screen is touched), which can be pressed. Taken, it is the draft, to send or change; typing hides it, Escape sets it aside">
        <div className="flex max-w-(--layout-text-column) flex-col gap-3">
          <ComposerDemo
            initial=""
            recipient={team.bots.scout.profile.name}
            suggestion={{
              text: "Move the second meeting to Friday morning",
              after: EntryId.make("gallery-answer"),
            }}
          />
          <ComposerDemo
            initial=""
            recipient={team.bots.scout.profile.name}
            suggestion={{
              text: "Yes, move it to Friday at ten, tell everyone who was invited, and book the small room next to the kitchen if it is free",
              after: EntryId.make("gallery-long-answer"),
            }}
          />
        </div>
      </Labeled>
    </Section>
  );
}

const READY_BROWSER = { _tag: "ready" } as const;
const BROWSER_NEEDS_SETUP = { _tag: "setup-required", needs: ["sandbox"] } as const;

const detailsIntents = {
  setRoutineEnabled: nothing,
  openRoutine: nothing,
  openAttachment: nothing,
  openMemoryFile: nothing,
  editProfile: nothing,
  stop: nothing,
  forceStop: nothing,
  show: nothing,
  freshStart: nothing,
  deleteBot: nothing,
  shareTemplate: nothing,
  setBrowser: nothing,
  openConnectors: nothing,
  openPair: nothing,
  openApp: nothing,
};

/** The sample apps `botId` made. */
const appsMadeBy = (botId: BotId) => sampleBotApps.filter((app) => app.madeBy === botId);

const roomIntents = {
  editRoom: nothing,
  stop: nothing,
  forceStop: nothing,
  show: nothing,
  archiveRoom: () => Promise.resolve(),
  unarchiveRoom: () => Promise.resolve(),
  deleteRoom: nothing,
};

/** The sample room after deleting bots left it with one: archived. */
const archivedRoom: Room = {
  id: team.room.id,
  name: team.room.name,
  pinned: false,
  hidden: false,
  createdAt: team.room.createdAt,
  status: "archived",
  members: [team.bots.scout.id],
  archivedAt: SAMPLE_NOW,
};

function Pane({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-[40rem] w-(--layout-details-width) max-w-full flex-col overflow-hidden rounded-md border border-border">
      {children}
    </div>
  );
}

/** A run that started `minutesAgo` before SAMPLE_NOW and took a minute, unless it is still going. */
const sampleRun = (
  minutesAgo: number,
  status: RoutineRun["status"],
  change: Partial<RoutineRun> = {},
): RoutineRun => ({
  id: RoutineRunId.make(`gallery-run-${minutesAgo}`),
  startedAt: DateTime.subtract(SAMPLE_NOW, { minutes: minutesAgo }),
  finishedAt:
    status === "running" ? null : DateTime.subtract(SAMPLE_NOW, { minutes: minutesAgo - 1 }),
  status,
  attempts: status === "skipped" ? 0 : 1,
  delivered: status === "delivered" ? [EntryId.make(`gallery-said-${minutesAgo}`)] : [],
  note: null,
  ...change,
});

/** Every way a run can end, newest first, as the price watch's history could show them. */
const sampleRuns: ReadonlyArray<RoutineRun> = [
  sampleRun(2, "running"),
  sampleRun(353, "delivered"),
  sampleRun(24 * 60 + 353, "silent", {
    note: "No price dropped: the three bikes cost what they did yesterday.",
  }),
  sampleRun(2 * 24 * 60 + 353, "failed", {
    attempts: 3,
    failure: { _tag: "permission-mode-refused", permissionMode: "full-access", allowed: "auto" },
  }),
  sampleRun(3 * 24 * 60 + 353, "failed", { attempts: 2 }),
  sampleRun(3 * 24 * 60 + 354, "skipped"),
  // Monday's 08:47 run started at 10:47: J3 Bots wasn't running at 08:47.
  sampleRun(4 * 24 * 60 + 233, "delivered", {
    dueAt: DateTime.subtract(SAMPLE_NOW, { minutes: 4 * 24 * 60 + 353 }),
  }),
  sampleRun(8 * 24 * 60 + 353, "delivered"),
];

const trackEntry = (name: string) => EntryId.make(`gallery-track-${name}`);

/** A run of the sample routine on its card, answered, retried and stopped as the server would. */
function PlayableTrack({ run: first, label }: { run: RoutineRun; label: string }) {
  const [run, setRun] = useState(first);
  const [submitting, setSubmitting] = useState(false);
  const command = (next: RoutineCardCommand) => {
    setSubmitting(true);
    window.setTimeout(() => {
      setRun((current) => sampleTrackCommand(current, next));
      setSubmitting(false);
    }, 600);
  };
  return (
    <RoutineTrack
      entryId={trackEntry(label)}
      name={trackName}
      trigger={trackTrigger}
      owner={trackOwner}
      steps={trackSteps}
      run={run}
      submitting={submitting}
      onAnswer={(step, choice, note) =>
        command({ _tag: "answer", runId: run.id, step, choice, note })
      }
      onRetry={() => command({ _tag: "retry", runId: run.id })}
      onStop={() => command({ _tag: "stop", runId: run.id })}
    />
  );
}

/** The hand-off, played over and over: a step ends, the light runs down the line, the next bot catches it. */
function PlayedTrack() {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(
      () => setAt((current) => (current + 1) % playedTrack.length),
      2600,
    );
    return () => window.clearInterval(timer);
  }, []);
  return (
    <RoutineTrack
      entryId={trackEntry("played")}
      name={trackName}
      trigger={trackTrigger}
      owner={trackOwner}
      steps={trackSteps}
      run={playedTrack[at] ?? null}
      onStop={nothing}
    />
  );
}

/** A routine just made, its stations coming in again each time it is pressed. */
function ArrivingTrack() {
  const [key, setKey] = useState(0);
  return (
    <div className="flex flex-col items-start">
      <RoutineTrack
        key={key}
        entryId={trackEntry("new")}
        name={trackName}
        trigger={trackTrigger}
        owner={trackOwner}
        steps={trackSteps}
        run={null}
        arriving
      />
      <Button variant="ghost-muted" size="sm" className="mt-2" onClick={() => setKey(key + 1)}>
        Play again
      </Button>
    </div>
  );
}

const trackMomentFrames: ReadonlyArray<readonly [string, keyof typeof trackMoments]> = [
  ["Running: Scout at work, its row lit in its color", "gathering"],
  ["Past the condition: Atlas at work", "drafting"],
  ["Needs your yes: the ask inside the stop (answer it)", "waiting"],
  ["You said yes: Wren at work", "sending"],
  ["A failed step: what happened, what to do, what is kept, Try again (press it)", "failed"],
  ["Blocked, in the bot's own words", "blocked"],
  ["Trying again by itself after an attempt that never started", "retrying"],
  ["Stopped by you at the yes", "stopped"],
];

const trackEndings: ReadonlyArray<readonly [string, keyof typeof trackMoments]> = [
  ["Done, folded into its line (open it)", "done"],
  ["A condition that did not hold: stopped quietly, the light at the siding's bar", "nothingNew"],
  ["You said no", "saidNo"],
  ["No answer in time", "timedOut"],
  ["The yes was not needed", "notNeeded"],
];

function RoutineTracksSection() {
  const { scout } = team.bots;
  return (
    <Section title="Routines in steps (the Track)">
      <Labeled label="At rest, as a bot just made it: the sentence, then the stations coming in">
        <ArrivingTrack />
      </Labeled>
      <Labeled label="The hand-off, played: a step ends, the light runs down the line, the next bot catches it">
        <div className="flex flex-col">
          <PlayedTrack />
        </div>
      </Labeled>
      {trackMomentFrames.map(([label, moment]) => (
        <Labeled key={moment} label={label}>
          <div className="flex flex-col">
            <PlayableTrack run={trackMoments[moment]} label={moment} />
          </div>
        </Labeled>
      ))}
      <Labeled label="On a connector's event: the trigger reads in its words, with the connector's mark, at rest and in a run">
        <div className="flex flex-col">
          <RoutineTrack
            entryId={trackEntry("event-rest")}
            name={trackName}
            trigger={trackEventTrigger}
            owner={trackOwner}
            steps={trackSteps}
            run={null}
          />
          <RoutineTrack
            entryId={trackEntry("event-run")}
            name={trackName}
            trigger={trackEventTrigger}
            owner={trackOwner}
            steps={trackSteps}
            run={trackMoments.waiting}
            onAnswer={nothing}
            onStop={nothing}
          />
        </div>
      </Labeled>
      <Labeled label="How a run ends: each folds into one line that opens its whole rail">
        <div className="flex flex-col">
          {trackEndings.map(([label, moment]) => (
            <div key={moment} className="flex flex-col">
              <span className="mt-3 text-2xs text-muted-foreground">{label}</span>
              <RoutineTrack
                entryId={trackEntry(moment)}
                name={trackName}
                trigger={trackTrigger}
                owner={trackOwner}
                steps={trackSteps}
                run={trackMoments[moment]}
              />
            </div>
          ))}
        </div>
      </Labeled>
      <Labeled label="Where it lives: the bot's routines, with who does it and the sentence; its runs, on its track at rest and each run's mini rail; quick access around the stop">
        <div className="flex flex-wrap items-start gap-4">
          <Pane>
            <SampleBotDetails
              bot={scout}
              page="routines"
              apps={appsMadeBy(scout.id)}
              routines={[trackRoutine, ...(team.routines[scout.id] ?? [])]}
              memory={team.memory[scout.id] ?? []}
              files={team.files[scout.id] ?? []}
              connectors={sampleConnectors}
              teammates={[]}
              modelName="Claude Code · Claude Sonnet 5.5"
              browserHost={READY_BROWSER}
              intents={detailsIntents}
              stopShortcut={shortcuts.stop}
              onClose={nothing}
            />
          </Pane>
          <Pane>
            <RoutineRunList
              routine={trackRoutine}
              runs={{ _tag: "ready", value: { runs: trackRuns, hasOlder: false }, stale: false }}
            />
          </Pane>
          <div className="w-80 rounded-md border border-border bg-surface p-3">
            <RoutineTrackWindow
              name={trackName}
              trigger={trackTrigger}
              owner={trackOwner}
              steps={trackSteps}
              run={trackMoments.waiting}
              onAnswer={nothing}
            />
          </div>
        </div>
      </Labeled>
    </Section>
  );
}

/** A bot's details as the shell shows them: See all, Settings and Back move between their pages. */
function SampleBotDetails({
  page: first = "main",
  ...props
}: Omit<BotDetailsProps, "page" | "onPage" | "stale"> & { readonly page?: BotDetailsPage }) {
  const [page, setPage] = useState<BotDetailsPage>(first);
  return <BotDetails {...props} stale={false} page={page} onPage={setPage} />;
}

/** A bot that has worked for months: a long job, many routines, files and apps. */
const busyScout: Bot = {
  ...team.bots.scout,
  profile: {
    ...team.bots.scout.profile,
    job: "Keeps the shortlist of e-bikes for the operator's commute and watches their prices. Reads reviews on the sites the operator trusts, compares range, weight and service near home, and writes a short note when something changes. Asks before spending money, signing up anywhere or writing to a shop.",
  },
};
const busyFiles = Object.values(team.files)
  .flat()
  .toSorted((x, y) => DateTime.toEpochMillis(y.createdAt) - DateTime.toEpochMillis(x.createdAt));
/** A bot made a minute ago: nothing of its own yet. */
const newBot: Bot = {
  ...team.bots.moss,
  profile: { ...team.bots.moss.profile, job: "" },
};

/** What a page of the details shows for the busy bot, but its page and its bot. */
const busyDetails = {
  apps: sampleBotApps,
  routines: team.routines[team.bots.scout.id] ?? [],
  memory: team.memory[team.bots.scout.id] ?? [],
  files: busyFiles,
  connectors: sampleConnectors,
  teammates: teammatesOf(team.bots.scout.id, team.pairs),
  modelName: "Claude Code · Claude Sonnet 5.5",
  browserHost: READY_BROWSER,
  intents: detailsIntents,
  stopShortcut: shortcuts.stop,
  onClose: nothing,
} as const;

/** A room of more members than its details list before See all. */
const bigRoom: Room = {
  ...team.room,
  members: Object.values(team.bots).map((bot) => bot.id),
};

function DetailsSection() {
  const { scout, moss } = team.bots;
  const priceWatch = team.routines[scout.id]?.[0] ?? null;
  return (
    <Section title="Details panel">
      <div className="flex flex-wrap gap-4">
        <Labeled label="A busy bot: its job in two lines, three rows of each list with See all, then Settings">
          <Pane>
            <SampleBotDetails bot={busyScout} {...busyDetails} />
          </Pane>
        </Labeled>
        <Labeled label="A bot made a minute ago: its profile and Settings, nothing empty">
          <Pane>
            <SampleBotDetails
              bot={newBot}
              apps={[]}
              routines={[]}
              memory={[]}
              files={[]}
              connectors={[]}
              teammates={[]}
              modelName="Claude Code · Claude Sonnet 5.5"
              browserHost={READY_BROWSER}
              intents={detailsIntents}
              stopShortcut={shortcuts.stop}
              onClose={nothing}
            />
          </Pane>
        </Labeled>
        <Labeled label="Its settings: its AI, what it can use, its memory, then Start fresh and Delete">
          <Pane>
            <SampleBotDetails bot={busyScout} {...busyDetails} page="settings" />
          </Pane>
        </Labeled>
        <Labeled label="Settings of a bot new to everything: the browser needs setting up, no connector, no memory">
          <Pane>
            <SampleBotDetails
              bot={newBot}
              apps={[]}
              routines={[]}
              memory={[]}
              files={[]}
              connectors={[]}
              teammates={[]}
              modelName={null}
              browserHost={BROWSER_NEEDS_SETUP}
              intents={detailsIntents}
              stopShortcut={shortcuts.stop}
              onClose={nothing}
              page="settings"
            />
          </Pane>
        </Labeled>
        <Labeled label="See all: one list in full, with Back">
          <Pane>
            <SampleBotDetails bot={busyScout} {...busyDetails} page="files" />
          </Pane>
        </Labeled>
        <Labeled label="Its card's Routines, on a bot with none: what a routine is">
          <Pane>
            <SampleBotDetails
              bot={newBot}
              apps={[]}
              routines={[]}
              memory={[]}
              files={[]}
              connectors={[]}
              teammates={[]}
              modelName={null}
              browserHost={READY_BROWSER}
              intents={detailsIntents}
              stopShortcut={shortcuts.stop}
              onClose={nothing}
              page="routines"
            />
          </Pane>
        </Labeled>
        <Labeled label="Behind the scenes, with nothing to stop: the line under its profile">
          <Pane>
            <SampleBotDetails
              bot={{ ...moss, hidden: true }}
              apps={appsMadeBy(moss.id)}
              routines={[]}
              memory={[]}
              files={[]}
              connectors={[]}
              teammates={[]}
              modelName={null}
              browserHost={READY_BROWSER}
              intents={detailsIntents}
              stopShortcut={shortcuts.stop}
              onClose={nothing}
            />
          </Pane>
        </Labeled>
        <Labeled label="Its Stop is under way: nothing to press until its work has ended">
          <Pane>
            <SampleBotDetails bot={{ ...busyScout, stopping: true }} {...busyDetails} />
          </Pane>
        </Labeled>
        <Labeled label="Its AI ignores the Stop: Force stop, with why">
          <Pane>
            <SampleBotDetails bot={{ ...busyScout, forceStop: true }} {...busyDetails} />
          </Pane>
        </Labeled>
        <Labeled label="While its lists load">
          <Pane>
            <SampleBotDetails
              bot={scout}
              apps={[]}
              routines={null}
              memory={null}
              files={null}
              connectors={null}
              teammates={[]}
              modelName="Claude Code · Claude Sonnet 5.5"
              browserHost={READY_BROWSER}
              intents={detailsIntents}
              stopShortcut={shortcuts.stop}
              onClose={nothing}
            />
          </Pane>
        </Labeled>
        <Pane>
          <RoutineRunList
            routine={priceWatch}
            runs={{
              _tag: "ready",
              value: { runs: sampleRuns, hasOlder: true },
              stale: false,
            }}
          />
        </Pane>
        <Pane>
          <RoutineRunList routine={priceWatch} runs={null} />
        </Pane>
        <Labeled label="A room of many: three members, then See all">
          <Pane>
            <RoomDetails room={bigRoom} intents={roomIntents} onClose={nothing} />
          </Pane>
        </Labeled>
        <Pane>
          <RoomDetails room={team.room} intents={roomIntents} onClose={nothing} />
        </Pane>
        <Pane>
          {/* Behind the scenes while its work stops: the line after the Stop. */}
          <RoomDetails
            room={{ ...stoppingRoom, hidden: true }}
            intents={roomIntents}
            onClose={nothing}
          />
        </Pane>
        <Pane>
          {/* A member's AI ignores the room's Stop: Force stop, with why. */}
          <RoomDetails room={forceStopRoom} intents={roomIntents} onClose={nothing} />
        </Pane>
        <Pane>
          <RoomDetails room={archivedRoom} intents={roomIntents} onClose={nothing} />
        </Pane>
        <Pane>
          {/* A room of bots only left too small takes no members from the operator: it stays archived. */}
          <RoomDetails
            room={{ ...archivedRoom, botsOnly: true }}
            intents={roomIntents}
            onClose={nothing}
          />
        </Pane>
      </div>
    </Section>
  );
}

/** The sample engine with Codex signed in, so a bot can move between two providers. */
const twoProviders: EngineStatus = {
  ...team.engine,
  providers: team.engine.providers.map((provider) =>
    provider.harness === "codex"
      ? {
          ...provider,
          status: { _tag: "ready" },
          models: [
            {
              id: ModelId.make("gpt-5.5-codex"),
              name: "GPT-5.5 Codex",
              efforts: sampleEfforts("low", "medium", "high", "xhigh"),
            },
          ],
        }
      : provider,
  ),
};
const toCodex = { providerId: ProviderId.make("codex"), modelId: ModelId.make("gpt-5.5-codex") };

const claudeWork = ProviderId.make("claude-work");
const opus = ModelId.make("claude-opus-5-5");
const onOpus: ModelChoice = { providerId: ProviderId.make("claude-code"), modelId: opus };

/**
 * The sample engine on a server that lets the operator set accounts up
 * (decision 0108): Claude Code; a second Claude account they added, named
 * Work and turned off; and Codex, signed out. Claude Opus also runs fast.
 */
const withAccounts: EngineStatus = {
  ...team.engine,
  providers: team.engine.providers.flatMap((provider): ReadonlyArray<ProviderStatus> => {
    const setup = {
      enabled: true,
      added: false,
      binaryPath: null,
      launchArguments: "",
      home: `/srv/j3/providers/${provider.id}`,
    };
    if (provider.harness !== "claude-code") return [{ ...provider, setup }];
    const models = provider.models.map((model) =>
      model.id === opus ? { ...model, fast: true as const } : model,
    );
    return [
      { ...provider, models, setup },
      {
        ...provider,
        id: claudeWork,
        name: "Work",
        status: { _tag: "unavailable", checking: false, reason: "disabled" },
        models,
        usage: [],
        setup: { ...setup, enabled: false, added: true, home: `/srv/j3/providers/${claudeWork}` },
      },
    ];
  }),
};

/** Stars kept in the frame, as a server that keeps them would. */
function useSampleStars(initial: ReadonlyArray<ModelChoice>): ModelStars {
  const [favorites, setFavorites] = useState(initial);
  return {
    favorites,
    onStar: (choice, starred) =>
      setFavorites((current) =>
        starred ? [...current, choice] : current.filter((each) => !sameModel(each, choice)),
      ),
  };
}

/** An edit form as the dialog holds it, in a frame the size of a sheet. */
function EditBotVariant({
  label,
  ...props
}: { label: string } & Partial<Omit<EditBotFormProps, "titleId">>) {
  const titleId = useId();
  return (
    <Frame label={label} width={400} height={720}>
      <div className="h-full bg-background">
        <EditBotForm
          bot={team.bots.scout}
          engine={twoProviders}
          save={undefined}
          connected
          onSave={nothing}
          onClose={nothing}
          titleId={titleId}
          stars={null}
          {...props}
        />
      </div>
    </Frame>
  );
}

const profileNote = {
  path: MemoryPath.make("profile.md"),
  revision: MemoryRevision.make("r2"),
  text: "# Profile\n\n- Prefers short answers.\n- Ships on Thursdays; no deploys on Fridays.\n- Time zone: America/Sao_Paulo.\n",
};
const editedNote = `${profileNote.text}- Reviews pull requests in the morning.\n`;
/** A read that never answers, so the gallery keeps showing the newer version loading. */
const neverRead = () => new Promise<boolean>(() => {});

/** A memory file as the viewer holds it, in a frame the size of a sheet. */
function MemoryVariant({
  label,
  ...props
}: { label: string } & Partial<Omit<MemoryFileProps, "titleId">>) {
  const titleId = useId();
  return (
    <Frame label={label} width={400} height={360}>
      <div className="h-full bg-background">
        <MemoryFile
          title="Profile"
          reading={{ _tag: "read", document: profileNote }}
          save={undefined}
          connected
          onSave={nothing}
          onDiscard={nothing}
          onLoadNewer={neverRead}
          onClose={nothing}
          titleId={titleId}
          {...props}
        />
      </div>
    </Frame>
  );
}

/** A template as a research bot's share would make it, for both of its sheets. */
const scoutTemplate: BotTemplate = {
  format: TEMPLATE_FORMAT,
  version: TEMPLATE_VERSION,
  profile: {
    name: "Scout",
    title: "Research",
    avatar: team.bots.scout.profile.avatar,
    job: "Finds sources on what I ask about, reads them, and sends a short summary with links. Never buys or signs up for anything.",
  },
  model: toCodex,
  permissionMode: "full-access",
  skills: [
    {
      name: "source-check",
      text: "---\nname: source-check\ndescription: How to judge a source before quoting it.\n---\n\n1. Prefer the primary source.\n2. Note the date; older than a year needs saying so.\n3. Two independent sources before calling something settled.\n",
    },
    {
      name: "weekly-digest",
      text: "---\nname: weekly-digest\ndescription: The shape of the Friday digest.\n---\n\nThree items at most, one line each, a link under each.\n",
    },
  ],
  routines: [
    {
      name: "Friday digest",
      instruction:
        "Read what was saved this week and send a digest of at most three items. Send nothing if nothing was saved.",
      trigger: { _tag: "schedule", cron: "0 16 * * 5" },
    },
    {
      name: "New paper",
      instruction: "Summarize the paper the webhook names in three lines and send it.",
      trigger: { _tag: "webhook" },
    },
  ],
};

/** A template's sheet as the dialog holds it, in a frame the size of a sheet. */
function TemplateFrame({
  label,
  children,
}: {
  label: string;
  children: (titleId: string) => ReactNode;
}) {
  const titleId = useId();
  return (
    <Frame label={label} width={400} height={760}>
      <div className="flex h-full flex-col bg-background">{children(titleId)}</div>
    </Frame>
  );
}

const shareActions = {
  onRetry: nothing,
  onDownload: nothing,
  onCopy: () => Promise.resolve(true),
  onClose: nothing,
};

function TemplatesSection() {
  const elsewhere = { ...scoutTemplate, model: { ...toCodex, modelId: ModelId.make("gpt-6") } };
  const untitled = { ...scoutTemplate, profile: { ...scoutTemplate.profile, title: "" } };
  const { t } = useI18n();
  const stars = useSampleStars([onOpus]);
  return (
    <Section title="Templates: sharing a bot and creating one from a file">
      <div className="flex flex-wrap gap-4">
        <TemplateFrame label="Share: what the file holds, before it leaves">
          {(titleId) => (
            <ShareTemplateContent
              share={{ _tag: "ready", template: scoutTemplate }}
              titleId={titleId}
              {...shareActions}
            />
          )}
        </TemplateFrame>
        <TemplateFrame label="Share: the template could not be read">
          {(titleId) => (
            <ShareTemplateContent
              share={{ _tag: "failed", name: "Scout" }}
              titleId={titleId}
              {...shareActions}
            />
          )}
        </TemplateFrame>
        <TemplateFrame label="Share: the file would be too large to read">
          {(titleId) => (
            <ShareTemplateContent
              share={{
                _tag: "too-large",
                name: "Scout",
                error: new TemplateTooLarge({
                  size: 1_210_000,
                  largest: { _tag: "skill", name: "source-review" },
                }),
              }}
              titleId={titleId}
              {...shareActions}
            />
          )}
        </TemplateFrame>
        <TemplateFrame label="Create: the mode it asks for is capped by the default">
          {(titleId) => (
            <TemplateForm
              template={scoutTemplate}
              engine={twoProviders}
              stars={stars}
              connected
              onCreate={() => new Promise(() => {})}
              onClose={nothing}
              titleId={titleId}
            />
          )}
        </TemplateFrame>
        <TemplateFrame label="Create: its model is not on this server">
          {(titleId) => (
            <TemplateForm
              template={elsewhere}
              engine={twoProviders}
              stars={stars}
              connected
              onCreate={() => new Promise(() => {})}
              onClose={nothing}
              titleId={titleId}
            />
          )}
        </TemplateFrame>
        <TemplateFrame label="Create: a template from a bot with no title asks for one before Create">
          {(titleId) => (
            <TemplateForm
              template={untitled}
              engine={twoProviders}
              stars={stars}
              connected
              onCreate={() => new Promise(() => {})}
              onClose={nothing}
              titleId={titleId}
            />
          )}
        </TemplateFrame>
        <TemplateFrame label="Create: another model picked in place of the template's, its effort and Fast">
          {(titleId) => (
            <TemplateForm
              template={scoutTemplate}
              engine={withAccounts}
              stars={stars}
              defaultPick={{ model: onOpus, effort: EffortLevel.make("high"), fast: true }}
              connected
              onCreate={() => new Promise(() => {})}
              onClose={nothing}
              titleId={titleId}
            />
          )}
        </TemplateFrame>
        <Frame
          label="New bot: a name and a title, both required, and what it runs on, the server's choice until one is picked; type a name and press Create to see the title asked for"
          width={448}
          height={700}
        >
          <div className="flex h-full flex-col gap-3 bg-popover p-5">
            <h2 className={dialogTitle}>{t("newBot.title")}</h2>
            <p className="text-sm text-muted-foreground">{t("newBot.body")}</p>
            <NewBotForm
              engine={withAccounts}
              stars={stars}
              bots={Object.values(team.bots)}
              onCreate={() => new Promise(() => {})}
              onCancel={nothing}
            />
          </div>
        </Frame>
      </div>
    </Section>
  );
}

function EditingSection() {
  const edit = { text: editedNote, revision: MemoryRevision.make("r1") };
  return (
    <Section title="Editing a bot and its memory">
      <div className="flex flex-wrap gap-4">
        <EditBotVariant label="Edit: as saved; type to try the inline checks" />
        <EditBotVariant
          label="Edit: saving, a move to another provider"
          save={{ _tag: "saving", changes: { model: toCodex, permissionMode: "auto" } }}
        />
        <EditBotVariant
          label="Edit: the engine refused the model"
          save={{
            _tag: "failed",
            changes: { model: toCodex },
            failure: { _tag: "refused", error: new Invalid({ reason: "model" }) },
          }}
        />
        <EditBotVariant
          label="Edit: effort chosen; pick GPT-5.5 Codex to see it fall back"
          bot={{
            ...team.bots.scout,
            model: { ...team.bots.scout.model, modelId: ModelId.make("claude-opus-5-5") },
            effort: EffortLevel.make("max"),
          }}
        />
        <EditBotVariant
          label="Edit: the model no longer offers the bot's effort"
          bot={{ ...team.bots.scout, effort: EffortLevel.make("max") }}
        />
        <EditBotVariant
          label="Edit: the bot's account was removed; Choose another AI opens the picker"
          engine={withAccounts}
          bot={{
            ...team.bots.scout,
            model: { providerId: ProviderId.make("claude-old"), modelId: opus },
          }}
        />
        <EditBotVariant
          label="Edit: the bot's account is turned off"
          engine={withAccounts}
          bot={{ ...team.bots.scout, model: { providerId: claudeWork, modelId: opus } }}
        />
        <EditBotVariant
          label="Edit: failed, offline"
          connected={false}
          engine={team.engine}
          save={{
            _tag: "failed",
            changes: { profile: { title: "Research lead" } },
            failure: { _tag: "unexpected" },
          }}
        />
      </div>
      <div className="flex flex-wrap gap-4">
        <MemoryVariant label="Memory: read" />
        <MemoryVariant label="Memory: reading" reading={{ _tag: "reading" }} />
        <MemoryVariant label="Memory: saving" save={{ _tag: "saving", changes: edit }} />
        <MemoryVariant
          label="Memory: changed on the server meanwhile"
          save={{
            _tag: "failed",
            changes: edit,
            failure: { _tag: "refused", error: new Conflict({ reason: "stale-revision" }) },
          }}
        />
        <MemoryVariant
          label="Memory: linked out of private data, offline"
          connected={false}
          save={{
            _tag: "failed",
            changes: edit,
            failure: { _tag: "refused", error: new Conflict({ reason: "private-location" }) },
          }}
        />
      </div>
    </Section>
  );
}

/** The picker as it opens, in a frame its size, keeping what is picked and starred. */
function PickerFrame({
  label,
  start,
  query,
  engine = withAccounts,
  keepsStars = true,
  offerEffort = true,
}: {
  label: string;
  start: ModelSetting;
  query?: string;
  engine?: EngineStatus;
  keepsStars?: boolean;
  offerEffort?: boolean;
}) {
  const [value, setValue] = useState(start);
  const stars = useSampleStars([onOpus]);
  return (
    <Frame label={label} width={576} height={480}>
      <ModelPickerPanel
        engine={engine}
        value={value}
        onChange={setValue}
        offerEffort={offerEffort}
        stars={keepsStars ? stars : null}
        {...(query === undefined ? {} : { defaultQuery: query })}
      />
    </Frame>
  );
}

/** What Settings holds of the Work account, with `edits` typed. */
function AccountFrame({ label, edits }: { label: string; edits: { readonly binaryPath: string } }) {
  const entry = setUpAccounts(withAccounts).find(({ provider }) => provider.id === claudeWork);
  if (entry === undefined) return null;
  return (
    <Frame padded label={label} width={420} height={620}>
      <AccountSetup
        entry={entry}
        name={aiAccountName(withAccounts, entry.account)}
        actions={providerActions}
        defaultEdits={{ ...noAccountEdits, ...edits }}
      />
    </Frame>
  );
}

function ChoosingAiSection() {
  const onSonnet = { ...onOpus, modelId: ModelId.make("claude-sonnet-5-5") };
  const offBot = { ...team.bots.scout, model: { providerId: claudeWork, modelId: opus } };
  const goneBot = {
    ...team.bots.atlas,
    model: { providerId: ProviderId.make("claude-old"), modelId: opus },
  };
  return (
    <Section title="Choosing the AI: the picker and the accounts">
      <div className="flex flex-wrap gap-4">
        <PickerFrame
          label="Picker: the bot's model, starred, with its effort and Fast; on the rail Starred and each account, one turned off and one signed out"
          start={{ model: onOpus, effort: EffortLevel.make("high"), fast: true }}
        />
        <PickerFrame
          label="Picker: a search runs across every account"
          start={{ model: onSonnet, effort: null, fast: false }}
          query="opus"
        />
        <PickerFrame
          label="Picker: a search with no match"
          start={{ model: onSonnet, effort: null, fast: false }}
          query="gemini"
        />
        <PickerFrame
          label="Picker: a bot on an account turned off, whose models wait until it is on"
          start={{ model: { providerId: claudeWork, modelId: opus }, effort: null, fast: false }}
        />
        <PickerFrame
          label="Picker: a server that keeps no stars and takes no effort when creating"
          start={{ model: onSonnet, effort: null, fast: false }}
          engine={twoProviders}
          keepsStars={false}
          offerEffort={false}
        />
        <Frame
          padded
          label="Settings, AI accounts: each account set up, Work turned off, and Add account"
          width={420}
          height={760}
        >
          <EngineSection
            engine={withAccounts}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <AccountFrame
          label="Settings, AI accounts: one account, a program path that is not a full path"
          edits={{ binaryPath: "claude" }}
        />
        <AccountFrame
          label="Settings, AI accounts: one account, another program, which restarts the account; press Remove account to see it asked first"
          edits={{ binaryPath: "/opt/claude-work/bin/claude" }}
        />
        <Labeled label="Conversation: a bot whose account is turned off, and one whose account was removed">
          <div className="flex max-w-(--layout-text-column) flex-col">
            <BotAccountNotice bot={offBot} engine={withAccounts} onChoose={nothing} />
            <BotAccountNotice bot={goneBot} engine={withAccounts} onChoose={nothing} />
          </div>
        </Labeled>
      </div>
    </Section>
  );
}

/**
 * The connectors screen on one page, in a frame the size of a sheet, over a
 * server of the sample's that answers and keeps what changes in the frame.
 */
function ConnectorsVariant({
  label,
  at,
  route = { _tag: "paste" },
  connected = true,
  initial = sampleConnectors,
  initialSkills = sampleSkills,
}: {
  label: string;
  at: ConnectorsPlace;
  route?: SignInRoute;
  connected?: boolean;
  initial?: ReadonlyArray<Connector>;
  initialSkills?: ReadonlyArray<Skill>;
}) {
  const titleId = useId();
  const [connectors, setConnectors] = useState(initial);
  const [intents] = useState(() =>
    sampleConnectorsIntents(connectorsHolder(initial, setConnectors), route),
  );
  const [skills, setSkills] = useState(initialSkills);
  const [skillsIntents] = useState(() => {
    let current = initialSkills;
    return sampleSkillsIntents({
      get: () => current,
      set: (next) => {
        current = next;
        setSkills(next);
      },
    });
  });
  return (
    <Frame label={label} width={400} height={720}>
      <div className="flex h-full flex-col bg-background">
        <ConnectorsScreen
          titleId={titleId}
          opening={at}
          connectors={connectors}
          stale={!connected}
          bots={Object.values(team.bots)}
          skills={skills}
          connected={connected}
          intents={intents}
          skillsIntents={skillsIntents}
          onClose={nothing}
        />
      </div>
    </Frame>
  );
}

const sampleConnectorId = (index: number) => {
  const connector = sampleConnectors[index];
  if (connector === undefined) throw new Error(`No sample connector ${index}`);
  return connector.id;
};

/** The desktop app's way back from a sign-in, listening on a port of the sample's. */
const relay: SignInRoute = {
  _tag: "relay",
  listen: () => Promise.resolve(51734),
  expect: () => Promise.resolve(true),
  onReturn: () => nothing,
  stop: nothing,
};

const connectorAt = (index: number, signIn = false): ConnectorsPlace => ({
  _tag: "connector",
  connectorId: sampleConnectorId(index),
  signIn,
});

/** J3 Bots' own skills alone: what a home has before any bot adds one. */
const shippedSkills = sampleSkills.filter((skill) => skill.shipped);

function ConnectorsGallerySection() {
  return (
    <Section title="Connectors and skills">
      <div className="flex flex-wrap gap-4">
        <SettingsFrame
          label="Settings: the connectors, T3 Code's row and the skills"
          wide
          at={{ page: "connectors", sub: null }}
        />
        <SettingsFrame
          label="Settings, on a phone: one connector"
          wide={false}
          at={{
            page: "connectors",
            sub: { _tag: "connector", connectorId: sampleConnectorId(0), signIn: false },
          }}
        />
        <ConnectorsVariant label="What the bots added" at={{ _tag: "home" }} />
        <ConnectorsVariant
          label="None yet: ask a bot"
          at={{ _tag: "home" }}
          initial={[]}
          initialSkills={shippedSkills}
        />
        <ConnectorsVariant label="Offline" at={{ _tag: "home" }} connected={false} />
        <ConnectorsVariant
          label="Connected, for all bots, with the skills its server offers"
          at={connectorAt(0)}
        />
        <ConnectorsVariant
          label="Signing in again from a browser: paste the address"
          at={connectorAt(1, true)}
        />
        <ConnectorsVariant
          label="Signing in again from the desktop app"
          at={connectorAt(1, true)}
          route={relay}
        />
        <ConnectorsVariant label="Can't reach, on an older revision" at={connectorAt(2)} />
        <ConnectorsVariant label="Secrets unavailable" at={connectorAt(3)} />
        <ConnectorsVariant label="Names a secret one of its bots may not use" at={connectorAt(4)} />
        <ConnectorsVariant label="Runs a command a bot added" at={connectorAt(5)} />
      </div>
    </Section>
  );
}

/** The room form as the dialog holds it, in a frame the size of a sheet. */
function RoomFormVariant({
  label,
  ...props
}: { label: string } & Partial<Omit<RoomFormProps, "titleId">>) {
  const titleId = useId();
  return (
    <Frame label={label} width={400} height={720}>
      <div className="h-full bg-background">
        <RoomForm
          mode={{ _tag: "create" }}
          bots={bots}
          connected
          onSubmit={() => new Promise(() => {})}
          onClose={nothing}
          titleId={titleId}
          {...props}
        />
      </div>
    </Frame>
  );
}

const roomMembers: MentionChoices = {
  candidates: team.room.members.flatMap((id): ReadonlyArray<MentionCandidate> => {
    const bot = bots.find((candidate) => candidate.id === id);
    return bot
      ? [
          {
            _tag: "bot",
            id,
            name: bot.profile.name,
            title: bot.profile.title,
            avatar: bot.profile.avatar,
          },
        ]
      : [];
  }),
  everyone: true,
};

/** What `@` offers in Scout's conversation: the other bots, and the room Scout is in. */
const scoutsMentions = conversationChoicesOf(team.bots.scout.id, team.roster);

/** The mention list as it opens above the composer, for `query` typed after `@`. */
function MentionVariant({
  label,
  query,
  active,
  choices = roomMembers,
}: {
  label: string;
  query: string;
  active: number;
  choices?: MentionChoices;
}) {
  const listId = useId();
  const { t } = useI18n();
  return (
    <Labeled label={label}>
      <div className="relative h-56 max-w-72">
        <MentionList
          id={listId}
          options={mentionOptions(query, choices.candidates, choices.everyone)}
          candidates={choices.candidates}
          label={t(choices.everyone ? "mention.label" : "mention.labelConversation")}
          active={active}
          optionId={(index) => `${listId}-${index}`}
          onPick={nothing}
        />
      </div>
    </Labeled>
  );
}

function RoomsSection() {
  const { scout, wren, juniper } = team.bots;
  return (
    <Section title="Rooms: the room form and mentions">
      <div className="flex flex-wrap gap-4">
        <RoomFormVariant label="New room: empty; pick bots, then Create to see what is missing" />
        <RoomFormVariant
          label="New room: the server refused the bots, one of them deleted meanwhile"
          initial={{
            name: "Launch week",
            members: [scout.id, wren.id],
            hidden: false,
          }}
          initialFailure={{ _tag: "refused", error: new Invalid({ reason: "room-members" }) }}
        />
        <RoomFormVariant
          label="Edit: as saved"
          mode={{ _tag: "edit", room: team.room, gone: false }}
        />
        <RoomFormVariant
          label="Edit: the room was archived meanwhile, offline"
          mode={{ _tag: "edit", room: team.room, gone: false }}
          connected={false}
          initial={{
            name: team.room.name,
            members: [juniper.id, scout.id],
            hidden: team.room.hidden,
          }}
          initialFailure={{ _tag: "refused", error: new Conflict({ reason: "room-archived" }) }}
        />
        <RoomFormVariant
          label="Unarchive: a room left with one bot"
          mode={{ _tag: "unarchive", room: archivedRoom, gone: false }}
        />
        <RoomFormVariant
          label="Edit: the room was deleted while the form was open; it stays open and saves nothing"
          mode={{ _tag: "edit", room: team.room, gone: true }}
        />
      </div>
      <div className="flex flex-wrap gap-6">
        <MentionVariant
          label="Mentions: after @, every member and @everyone, the second one active"
          query=""
          active={1}
        />
        <MentionVariant label="Mentions: after @w, the members it matches" query="w" active={0} />
        <MentionVariant label="Mentions: after @ev, only everyone" query="ev" active={0} />
        <MentionVariant
          label="Mentions in a bot's conversation: after @, its other bots by their faces and the rooms it is in by their marks, no @everyone"
          query=""
          active={0}
          choices={scoutsMentions}
        />
        <MentionVariant
          label="Mentions in a bot's conversation: after @sp, the room it matches"
          query="sp"
          active={0}
          choices={scoutsMentions}
        />
      </div>
      <Labeled label="Composer in a room: type @ to open the list; arrows, Enter, Tab and Escape work, and so does a tap. Only a pick mentions">
        <div className="max-w-(--layout-text-column) pt-60">
          <ComposerDemo initial="" recipient={team.room.name} mentionable={roomMembers} />
        </div>
      </Labeled>
      <Labeled label="Composer in a room with picks: each a chip with its member's face, deleted whole; @everyone stays text, and so does a pick run into a word">
        <div className="max-w-(--layout-text-column)">
          <ComposerDemo
            initial="@Scout and @Wren, then @everyone and @Juniperish "
            recipient={team.room.name}
            mentionable={roomMembers}
            mentions={[
              { _tag: "bot", botId: scout.id, label: scout.profile.name, position: 0 },
              { _tag: "bot", botId: wren.id, label: wren.profile.name, position: 11 },
              { _tag: "everyone", position: 23 },
              { _tag: "bot", botId: juniper.id, label: juniper.profile.name, position: 37 },
            ]}
          />
        </div>
      </Labeled>
      <Labeled label="Composer in a bot's conversation with picks: another bot and a room it is in, each a chip, deleted whole. Type @ for the list">
        <div className="max-w-(--layout-text-column) pt-60">
          <ComposerDemo
            initial={`@${wren.profile.name} and @${team.room.name}, the photo is in `}
            recipient={scout.profile.name}
            mentionable={scoutsMentions}
            mentions={[
              { _tag: "bot", botId: wren.id, label: wren.profile.name, position: 0 },
              {
                _tag: "room",
                roomId: team.room.id,
                label: team.room.name,
                position: wren.profile.name.length + 6,
              },
            ]}
          />
        </div>
      </Labeled>
    </Section>
  );
}

function Frame({
  label,
  width,
  height,
  padded = false,
  replay = false,
  children,
}: {
  label: string;
  width: number;
  height: number;
  /** As a page of Settings sets its groups in. */
  padded?: boolean;
  /** Offers Replay, which starts what the frame shows again from its first moment. */
  replay?: boolean;
  children: ReactNode;
}) {
  const [run, setRun] = useState(0);
  if (only.frame !== null && only.frame !== label) return null;
  return (
    <Labeled label={label} className="max-w-full">
      <div
        key={run}
        data-gallery-frame={label}
        // What a frame shows stays in it: a sheet's scrim, fixed to the window in the app, is fixed
        // to the frame here, so one frame's open sheet never covers the rest of the gallery.
        className={cn(
          // A column, so a screen that fills the window (`flex-1`) fills the frame.
          "flex max-w-full flex-col overflow-hidden rounded-md border border-border [contain:layout]",
          padded && "overflow-y-auto p-5",
        )}
        style={{ width: `${width / 16}rem`, height: `${height / 16}rem` }}
      >
        {children}
      </div>
      {replay && (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setRun(run + 1)}>
          Replay
        </Button>
      )}
    </Labeled>
  );
}

/** The sample engine with Claude Code's status `claude` and Codex's `codex`. */
const engineWith = (
  claude: ProviderStatus["status"],
  codex: ProviderStatus["status"],
): EngineStatus => ({
  ...team.engine,
  providers: team.engine.providers.map((p, index) => ({
    ...p,
    status: index === 0 ? claude : codex,
  })),
});

const notInstalled = { _tag: "unavailable", checking: false, reason: "not-installed" } as const;

/** The two providers with these versions and updates. */
type Versioned = Pick<ProviderStatus, "version" | "update">;
const withVersions = (claude: Versioned, codex: Versioned): EngineStatus => ({
  ...team.engine,
  providers: team.engine.providers.map((p, index) => ({ ...p, ...(index === 0 ? claude : codex) })),
});
const behindUpdatable: Versioned = {
  version: { installed: "2.1.0", latest: "2.2.0", canUpdate: true },
};

const minutesAgo = (minutes: number) =>
  DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) - minutes * 60_000);

/** The sample engine with each provider's harness `copy` set: Claude Code's first, then Codex's. */
const engineWithCopies = (
  claude: Pick<ProviderStatus, "status" | "copy">,
  codex: Pick<ProviderStatus, "status" | "copy">,
): EngineStatus => ({
  ...team.engine,
  providers: team.engine.providers.map((p, index) => ({ ...p, ...(index === 0 ? claude : codex) })),
});

const noCopy = {
  source: "none",
  version: null,
  latest: "0.172.0",
  installable: true,
  task: null,
  last: null,
} as const;

/** The server's own copies as they arrive: Claude Code half downloaded, Codex being checked. */
const copiesArriving = {
  "claude-code": {
    ...noCopy,
    task: { _tag: "downloading", receivedBytes: 96_000_000, totalBytes: 200_434_347 },
  },
  codex: { ...noCopy, task: { _tag: "verifying" } },
} as const;

const engines = {
  starting: null,
  // As the server sends them: no provider is reported before the engine runs.
  engineStarting: { ...team.engine, state: { _tag: "starting" }, providers: [] },
  downloading: {
    ...team.engine,
    state: { _tag: "starting", install: { receivedBytes: 42_400_000, totalBytes: 180_200_000 } },
    providers: [],
  },
  downloadingNoTotal: {
    ...team.engine,
    state: { _tag: "starting", install: { receivedBytes: 42_400_000, totalBytes: null } },
    providers: [],
  },
  down: { ...team.engine, state: { _tag: "unavailable", reason: "down" } },
  portInUse: { ...team.engine, state: { _tag: "unavailable", reason: "port-in-use" } },
  installFailed: { ...team.engine, state: { _tag: "unavailable", reason: "install-failed" } },
  /** The engine's download done, its move into place refused while another program held it. */
  installFailedInUse: {
    ...team.engine,
    state: { _tag: "unavailable", reason: "install-failed", installFailure: "in-use" },
  },
  credentialRefused: {
    ...team.engine,
    state: { _tag: "unavailable", reason: "credential-refused" },
  },
  incompatible: { ...team.engine, state: { _tag: "incompatible", runningVersion: "0.1.8" } },
  checking: {
    ...team.engine,
    providers: team.engine.providers.map((p, index) => ({
      ...p,
      status:
        index === 0
          ? ({ _tag: "unavailable", checking: true } as const)
          : ({ _tag: "sign-in-required", command: "j3-bots provider connect" } as const),
    })),
  },
  connect: {
    ...team.engine,
    providers: team.engine.providers.map((p) => ({
      ...p,
      status: { _tag: "sign-in-required", command: "j3-bots provider connect" } as const,
    })),
  },
  noModels: {
    ...team.engine,
    providers: team.engine.providers.map((p, index) => ({
      ...p,
      status: index === 0 ? ({ _tag: "ready" } as const) : notInstalled,
      models: [],
    })),
  },
  unusable: {
    ...team.engine,
    providers: team.engine.providers.map((p, index) => ({
      ...p,
      status:
        index === 0
          ? ({
              _tag: "limited",
              resetsAt: team.engine.providers[0]?.usage[0]?.resetsAt ?? null,
            } as const)
          : notInstalled,
    })),
  },
  notInstalled: engineWith(notInstalled, notInstalled),
  failed: engineWith(
    {
      _tag: "unavailable",
      checking: false,
      reason: "failed",
      detail: "Claude Agent CLI is installed but failed to run. Timed out while running command.",
    },
    notInstalled,
  ),
  /** Claude Code found but failing, Codex signed out: the sign-in would not fix Claude Code. */
  failedBesideSignIn: engineWith(
    {
      _tag: "unavailable",
      checking: false,
      reason: "failed",
      detail: "Claude Agent CLI is installed but failed to run. Timed out while running command.",
    },
    { _tag: "sign-in-required", command: "j3-bots provider connect" },
  ),
  disabled: engineWith(
    { _tag: "unavailable", checking: false, reason: "disabled" },
    { _tag: "unavailable", checking: false, reason: "disabled" },
  ),
  /** Claude Code on the server's own copy, with a newer one out; Codex being installed. */
  ownCopies: engineWithCopies(
    {
      status: { _tag: "ready" },
      copy: {
        source: "j3",
        version: "2.1.300",
        latest: "2.1.330",
        installable: true,
        task: null,
        last: { _tag: "installed", version: "2.1.300", at: minutesAgo(3 * 24 * 60) },
      },
    },
    {
      status: notInstalled,
      copy: {
        ...noCopy,
        task: { _tag: "downloading", receivedBytes: 61_000_000, totalBytes: 200_434_347 },
      },
    },
  ),
  /**
   * The first run: neither harness on the machine, J3 Bots downloading both.
   * The engine's own "not found" detail is there, as it sends it, and stays off the screen.
   */
  bothInstalling: engineWithCopies(
    {
      status: { ...notInstalled, detail: "Claude Agent CLI (`claude`) is not installed." },
      copy: {
        ...noCopy,
        latest: "2.1.330",
        task: { _tag: "downloading", receivedBytes: 42_000_000, totalBytes: 230_000_000 },
      },
    },
    {
      status: { ...notInstalled, detail: "Codex CLI (`codex`) is not installed or not on PATH." },
      copy: { ...noCopy, task: { _tag: "verifying" } },
    },
  ),
  /** Claude Code's first install refused while another program held its new copy. */
  copyInUse: engineWithCopies(
    {
      status: { ...notInstalled, detail: "Claude Agent CLI (`claude`) is not installed." },
      copy: {
        ...noCopy,
        latest: "2.1.330",
        last: { _tag: "failed", reason: "in-use", at: minutesAgo(1) },
      },
    },
    { status: { _tag: "ready" }, copy: { ...noCopy, source: "j3", version: "0.172.0" } },
  ),
  /** The engine running, both harnesses on their way: Claude Code half downloaded, Codex being checked. */
  harnessesArriving: { ...team.engine, providers: [], harnesses: copiesArriving },
  /** A new machine as its server starts: the engine and both harnesses downloading at once. */
  allArriving: {
    ...team.engine,
    state: { _tag: "starting", install: { receivedBytes: 42_400_000, totalBytes: 180_200_000 } },
    providers: [],
    harnesses: copiesArriving,
  },
  /** Claude Code being downloaded for the first time, Codex still to be. */
  gettingClaude: engineWithCopies(
    {
      status: notInstalled,
      copy: {
        ...noCopy,
        task: { _tag: "downloading", receivedBytes: 84_000_000, totalBytes: 200_434_347 },
      },
    },
    { status: notInstalled, copy: noCopy },
  ),
  /** Claude Code's first download did not check, with the engine's own account of the missing harness. */
  gettingFailed: engineWithCopies(
    {
      status: {
        ...notInstalled,
        detail: "Claude Agent CLI (`claude`) was not found on PATH.",
      },
      copy: { ...noCopy, last: { _tag: "failed", reason: "checksum", at: minutesAgo(2) } },
    },
    { status: notInstalled, copy: noCopy },
  ),
  /** A machine J3 Bots installs no build for: the operator installs the harness themselves. */
  cannotGet: engineWithCopies(
    { status: notInstalled, copy: { ...noCopy, installable: false } },
    { status: notInstalled, copy: { ...noCopy, installable: false } },
  ),
  /** Claude Code's update waits for its bots; Codex's install failed its checksum. */
  copyWaitingAndFailed: engineWithCopies(
    {
      status: { _tag: "ready" },
      copy: {
        source: "j3",
        version: "2.1.300",
        latest: "2.1.330",
        installable: true,
        task: { _tag: "waiting" },
        last: null,
      },
    },
    {
      status: notInstalled,
      copy: { ...noCopy, last: { _tag: "failed", reason: "checksum", at: minutesAgo(2) } },
    },
  ),
} as const;

/** The sample engine with Codex signed in again and Claude Code's windows changed by `windows`. */
const usageEngine = (
  windows: (usage: ReadonlyArray<UsageWindow>) => ReadonlyArray<UsageWindow>,
  claudeStatus: ProviderStatus["status"] = { _tag: "ready" },
): EngineStatus => ({
  ...team.engine,
  providers: team.engine.providers.map((p, index) =>
    index === 0
      ? { ...p, status: claudeStatus, usage: windows(p.usage) }
      : { ...p, status: { _tag: "ready" } },
  ),
});

/** Claude Code's window at `index` at its limit. */
const atLimit = (index: number) => (usage: ReadonlyArray<UsageWindow>) =>
  usage.map((w, i) => (i === index ? { ...w, usedPercent: 100 } : w));

const usageEngines = {
  /** Claude Code at its five-hour limit; Codex reporting no limit. */
  atLimit: usageEngine(atLimit(0), {
    _tag: "limited",
    resetsAt: team.engine.providers[0]?.usage[0]?.resetsAt ?? null,
  }),
  /** One model's weekly window at its limit: the provider still runs its other models. */
  modelAtLimit: usageEngine(atLimit(2)),
  /** The five-hour window full when last checked, its reset since passed. */
  resetPassed: usageEngine((usage) =>
    usage.map((w, i) =>
      i === 0
        ? { ...w, usedPercent: 100, resetsAt: DateTime.subtract(SAMPLE_NOW, { minutes: 3 }) }
        : w,
    ),
  ),
  /** Through a provider connection: no provider reports a window. */
  noWindows: usageEngine(() => []),
  /** Every provider signed out, reporting no window. */
  signedOut: {
    ...engines.connect,
    providers: engines.connect.providers.map((p) => ({ ...p, usage: [] })),
  },
};

/** The day's turns, read and current. */
const turnsRead = (
  value: RecentTurns,
  extra: Partial<Omit<RecentTurnsState, "read">> & { readonly stale?: boolean } = {},
): RecentTurnsState => ({
  read: { _tag: "ready", value, stale: extra.stale ?? false },
  loadingMore: extra.loadingMore ?? false,
  failed: extra.failed ?? false,
});

/** The day's latest turns, with earlier ones of the day on the server. */
const firstPage: RecentTurns = {
  ...team.recentTurns,
  turns: team.recentTurns.turns.slice(0, 9),
  hasMore: true,
  canLoadMore: true,
};

/** The sample's names, made long enough to wrap on a phone. */
const longNames = {
  roster: team.roster.map((item) =>
    item._tag === "bot" && item.bot.id === ids.atlas
      ? {
          ...item,
          bot: {
            ...item.bot,
            profile: { ...item.bot.profile, name: "Atlas, keeper of the release notes" },
          },
        }
      : item,
  ),
  turns: {
    ...team.recentTurns,
    turns: team.recentTurns.turns.map((turn) =>
      turn.routine?._tag === "routine"
        ? {
            ...turn,
            routine: { ...turn.routine, name: `${turn.routine.name} for every open branch` },
          }
        : turn,
    ),
  },
};

/**
 * Settings as the dialog fills: on a wide screen, `page` beside the list of
 * pages, or the first page; on a phone's width, the list, or `page` alone.
 * The pages move as in the app; the sample team's settings fill them.
 */
/** The sample server's themes, read only: what the gallery's theme frames show. */
const galleryThemeIntents = sampleThemesIntents({ get: () => sampleThemeLibrary, set: nothing });
const galleryThemeChoices = themeChoices(sampleThemeLibrary);

/** Gives what is under it the sample's themes, with `shown` as this device's, drawing none on the page. */
function ThemesFor({ shown, children }: { shown: string; children: ReactNode }) {
  const value = useMemo(
    () => ({
      themes: {
        supported: true,
        library: sampleThemeLibrary,
        known: true,
        look: sampleLook(sampleThemeLibrary),
      },
      intents: galleryThemeIntents,
      shown: galleryThemeChoices.find((choice) => choice.id === shown) ?? null,
    }),
    [shown],
  );
  return <ShownThemesProvider value={value}>{children}</ShownThemesProvider>;
}

/** A conversation's pieces in a built-in theme's own colors, whatever the page shows. */
function ThemedSample({ choice, appearance }: { choice: ThemeChoice; appearance: keyof Themed }) {
  const i18n = useI18n();
  const style: CSSProperties & Readonly<Record<`--${string}`, string>> = {
    ...themeColorVariables(themePalettes(choice.definition)[appearance], appearance),
  };
  return (
    <div
      style={style}
      className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3 text-foreground"
    >
      <p className="text-xs text-muted-foreground">{themeName(choice, i18n)}</p>
      <MessageBubble
        message={variants.bubbles.operator}
        position="single"
        onOpenAttachment={nothing}
        onRetry={nothing}
      />
      <MessageBubble
        message={variants.bubbles.handOff}
        position="single"
        onOpenAttachment={nothing}
        onRetry={nothing}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm">
          Send
        </Button>
        <Button size="sm">Later</Button>
        <Switch checked readOnly={false} aria-label="On" />
      </div>
    </div>
  );
}

function ThemesSection() {
  const builtIns = galleryThemeChoices.filter((choice) => choice.origin._tag === "built-in");
  return (
    <Section title="Themes">
      {(theme) => (
        <>
          <div className="flex flex-wrap gap-4">
            <Frame
              padded
              label="The picker: Palco in use, new devices start with it"
              width={560}
              height={640}
            >
              <ThemesFor shown="palco">
                <ThemeSettings appearance={theme} />
              </ThemesFor>
            </Frame>
            <Frame
              padded
              label="A theme Scout made, in use: who made it, and Delete"
              width={560}
              height={640}
            >
              <ThemesFor shown="low-tide">
                <ThemeSettings appearance={theme} />
              </ThemesFor>
            </Frame>
            <Frame
              padded
              label="Create from colors: the theme in light and dark as it changes"
              width={448}
              height={600}
            >
              <ThemeForm
                editing={{ _tag: "new" }}
                save={galleryThemeIntents.save}
                apply={nothing}
                onDone={nothing}
              />
            </Frame>
          </div>
          <Labeled label="Each built-in in its own colors: the operator's message, a bot's, buttons and a switch">
            <div className="grid gap-3 @wide:grid-cols-2">
              {builtIns.map((choice) => (
                <ThemedSample key={choice.id} choice={choice} appearance={theme} />
              ))}
            </div>
          </Labeled>
          <Labeled label="A bot's offer of a theme it saved: Apply theme, with the theme's colors">
            <div className="max-w-(--layout-text-column)">
              <ThemesFor shown="palco">
                <MessageBubble
                  message={variants.themeOffer}
                  position="single"
                  onOpenAttachment={nothing}
                  onRetry={nothing}
                />
              </ThemesFor>
            </div>
          </Labeled>
          <Labeled label="Once it shows on this device: a quiet line says so">
            <div className="max-w-(--layout-text-column)">
              <ThemesFor shown="low-tide">
                <MessageBubble
                  message={variants.themeOffer}
                  position="single"
                  onOpenAttachment={nothing}
                  onRetry={nothing}
                />
              </ThemesFor>
            </div>
          </Labeled>
          <Labeled label="A theme deleted since: no button, a line saying so">
            <div className="max-w-(--layout-text-column)">
              <ThemesFor shown="palco">
                <MessageBubble
                  message={variants.goneThemeOffer}
                  position="single"
                  onOpenAttachment={nothing}
                  onRetry={nothing}
                />
              </ThemesFor>
            </div>
          </Labeled>
        </>
      )}
    </Section>
  );
}

function SettingsFrame({
  label,
  wide,
  at = null,
  height = 640,
  query,
  secrets,
  app,
}: {
  label: string;
  wide: boolean;
  at?: SettingsPlace | null;
  /** What the person typed in the search over the list. */
  query?: string;
  height?: number;
  /** In place of the sample's own. */
  secrets?: SecretsAccess;
  /** What only the desktop app gives Settings. */
  app?: Pick<
    ShellIntents,
    | "local"
    | "server"
    | "shortcut"
    | "screenShortcut"
    | "lookingAt"
    | "computer"
    | "browserImport"
    | "browserSearch"
    | "browserDownloads"
    | "browserExtensions"
    | "home"
    | "startup"
    | "spelling"
    | "connections"
    | "openSiteSettings"
  >;
}) {
  const source = useSampleSource();
  const [shown, setShown] = useState<SettingsAsked | null>(at);
  return (
    <Frame label={label} width={wide ? 768 : 390} height={height}>
      <Dialog.Root>
        <div className="flex h-full flex-col bg-surface">
          <SettingsPanel
            data={{
              ...source.data,
              secrets: secrets?.view ?? source.data.secrets,
              settingsPlace: shown,
            }}
            intents={{
              ...source.intents,
              secrets: secrets?.intents ?? source.intents.secrets,
              showSettingsPlace: setShown,
              serverUpdate: serverUpdate(said(serverStatuses.available)),
              ...app,
            }}
            titleId={`settings-${label}`}
            wide={wide}
            {...(query === undefined ? undefined : { initialQuery: query })}
          />
        </div>
      </Dialog.Root>
    </Frame>
  );
}

/** Dictation's settings as the Voice frames start from. */
const sampleVoiceSettings: VoiceSettings = {
  place: "automatic",
  provider: "openai",
  language: "auto",
  words: ["J3 Bots"],
  removeFillers: true,
  cleanUp: false,
  model: null,
  openRouterModel: null,
};

/** A sign-in that stays where `phase` puts it, for a frame that shows that moment. */
const heldSignIn = (phase: SignInPhase): ConnectorSignIn => ({
  phase,
  start: nothing,
  openAgain: nothing,
  paste: nothing,
  cancel: nothing,
});

const sampleT3CodeAddress = T3CodeAddress.make("https://laptop.example.net/mcp");

/** T3 Code's page in Settings at one moment: `finding` and `connector` as given, the rest as left alone. */
function T3CodeFrame({
  label,
  finding = { _tag: "answered", here: { _tag: "found", version: "0.1.14", label: "Studio" } },
  connector = null,
  onBotsComputer = true,
  text = "",
  check = { _tag: "empty" },
  phase = { _tag: "idle" },
  justConnected = false,
  problem = null,
  height = 420,
}: {
  label: string;
  finding?: T3CodeFinding;
  connector?: Connector | null;
  onBotsComputer?: boolean;
  text?: string;
  check?: T3CodeAddressCheck;
  phase?: SignInPhase;
  justConnected?: boolean;
  problem?: string | null;
  height?: number;
}) {
  const [typed, setTyped] = useState(text);
  return (
    <Frame padded label={label} width={480} height={height}>
      <div className="flex flex-col gap-8">
        <T3CodeView
          connector={connector}
          loading={false}
          connected
          onBotsComputer={onBotsComputer}
          finding={finding}
          address={{ text: typed, check, onChange: setTyped }}
          connecting={null}
          problem={problem}
          justConnected={justConnected}
          signIn={heldSignIn(phase)}
          onLookAgain={nothing}
          onConnect={nothing}
          onReconnect={nothing}
          onChooseBots={nothing}
          onDisconnect={() => Promise.resolve(true)}
          onOpenSecrets={nothing}
        />
      </div>
    </Frame>
  );
}

function T3CodeGallerySection() {
  const inTenMinutes = DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) + 10 * 60_000);
  return (
    <Section title="Settings: T3 Code">
      <div className="flex flex-wrap gap-4">
        <SettingsFrame
          label="Wide: T3 Code, found on this computer"
          wide
          at={{ page: "connectors", sub: { _tag: "t3code" } }}
        />
        <SettingsFrame
          label="Phone: T3 Code"
          wide={false}
          at={{ page: "connectors", sub: { _tag: "t3code" } }}
        />
        <T3CodeFrame label="Looking for it" finding={{ _tag: "looking" }} />
        <T3CodeFrame label="Found: one Connect" />
        <T3CodeFrame
          label="Found on the bots' computer, seen from another one"
          onBotsComputer={false}
          height={560}
        />
        <T3CodeFrame
          label="Too old to connect"
          finding={{ _tag: "answered", here: { _tag: "too-old", version: "0.1.9" } }}
          height={560}
        />
        <T3CodeFrame
          label="Not found: look again, or paste its address"
          finding={{ _tag: "answered", here: { _tag: "not-found" } }}
          height={560}
        />
        <T3CodeFrame label="Couldn't look" finding={{ _tag: "failed" }} height={560} />
        <T3CodeFrame
          label="Another computer: found over the internet"
          finding={{ _tag: "answered", here: { _tag: "not-found" } }}
          text={sampleT3CodeAddress}
          check={{
            _tag: "answered",
            address: sampleT3CodeAddress,
            there: { _tag: "found", version: "0.1.14", label: "Laptop", route: "internet" },
          }}
          height={720}
        />
        <T3CodeFrame
          label="Another computer: found in the own network"
          finding={{ _tag: "answered", here: { _tag: "not-found" } }}
          text={sampleT3CodeAddress}
          check={{
            _tag: "answered",
            address: sampleT3CodeAddress,
            there: { _tag: "found", version: "0.1.14", label: "Laptop", route: "own-network" },
          }}
          height={720}
        />
        <T3CodeFrame
          label="Another computer: something else answers"
          finding={{ _tag: "answered", here: { _tag: "not-found" } }}
          text={sampleT3CodeAddress}
          check={{ _tag: "answered", address: sampleT3CodeAddress, there: { _tag: "not-t3-code" } }}
          height={560}
        />
        <T3CodeFrame
          label="Another computer: not an https address"
          finding={{ _tag: "answered", here: { _tag: "not-found" } }}
          text="http://laptop.example.net/mcp"
          check={{ _tag: "invalid" }}
          height={560}
        />
        <T3CodeFrame
          label="Approve it in T3 Code"
          connector={sampleT3Code({ _tag: "needs-sign-in", reason: "not-signed-in" })}
          phase={{ _tag: "waiting", route: "relay", expiresAt: inTenMinutes, pasteRefused: false }}
          height={480}
        />
        <T3CodeFrame
          label="Connected, just now"
          connector={sampleT3Code()}
          justConnected
          height={480}
        />
        <T3CodeFrame
          label="Needs you: the 30-day approval ended"
          connector={sampleT3Code({ _tag: "needs-sign-in", reason: "expired" })}
          height={520}
        />
        <T3CodeFrame
          label="Needs you, seen from another computer: approve it on the bots' computer"
          connector={sampleT3Code({ _tag: "needs-sign-in", reason: "expired" })}
          onBotsComputer={false}
          height={520}
        />
        <T3CodeFrame
          label="Not answering"
          connector={sampleT3Code({ _tag: "failing", reason: "unreachable", since: SAMPLE_NOW })}
          height={520}
        />
        <T3CodeFrame
          label="Connected on another computer"
          connector={sampleT3Code({ _tag: "connected" }, "https://laptop.example.net")}
          height={480}
        />
      </div>
    </Section>
  );
}

const galleryShortcut = (accelerator: Accelerator): DesktopShortcut => ({
  status: { accelerator, state: "registered" },
  change: () => Promise.resolve(null),
});

/** Settings in the desktop app, at This computer: with the bots here, and facing a server. */
function ThisComputerFrames() {
  const local = useGalleryLocal();
  const lookingAt = useGalleryLookingAt({
    title: true,
    pictureByDefault: false,
    reach: "window",
    screen: "not-needed",
  });
  const [forBots, setForBots] = useState(true);
  const link = (on: boolean): ComputerLinkState => ({ on, connected: on });
  const shared = {
    lookingAt,
    shortcut: galleryShortcut(DEFAULT_SHORTCUT),
    screenShortcut: galleryShortcut(DEFAULT_SCREEN_SHORTCUT),
  };
  return (
    <>
      <SettingsFrame
        label="Wide, the desktop app: this computer, where the bots live"
        wide
        at={{ page: "computer", sub: null }}
        app={{ ...shared, local }}
      />
      <SettingsFrame
        label="Wide, the desktop app facing a server: this computer, which bots may use"
        wide
        at={{ page: "computer", sub: null }}
        app={{
          ...shared,
          server: { address: "https://j3.example.test", forget: () => Promise.resolve(false) },
          computer: {
            state: () => Promise.resolve(link(forBots)),
            setOn: (on) => {
              setForBots(on);
              return Promise.resolve(link(on));
            },
          },
        }}
      />
    </>
  );
}

/** A choice the app keeps, which answers with what was chosen. */
function useKept<A extends object>(initial: A) {
  const [value, setValue] = useState<A>(() => initial);
  return {
    value,
    change: (next: A) => {
      setValue(() => next);
      return Promise.resolve(next);
    },
  };
}

/** J3 Browser's page in the desktop app, a level down from each of its rows, and searched. */
function BrowserSettingsFrames() {
  const [browser] = useState(() => sampleDesktopBrowser(sampleBrowserState([], null)));
  const [extensions] = useState(() => sampleDesktopExtensions());
  const [openLinks, setOpenLinks] = useState(true);
  const startup = useKept<BrowserStartup>({ _tag: "continue" });
  const home = useKept<BrowserHome>({ button: false, page: null });
  const [spelling, setSpelling] = useState<ReadonlyArray<Language> | null>(null);
  const connections = useKept<BrowserConnections>({
    secureDns: { _tag: "automatic" },
  });
  const defaultBrowser = (links: boolean) =>
    ({ isDefault: "no", how: "system-settings", openLinks: links }) as const;
  const app = {
    server: { address: "https://j3.example.test", forget: () => Promise.resolve(false) },
    browserImport: {
      bridge: {
        sources: () =>
          Promise.resolve([
            { id: ImportSourceId.make("chrome"), browser: "chrome", profile: "Ana" } as const,
            { id: ImportSourceId.make("firefox"), browser: "firefox", profile: "" } as const,
          ]),
        preview: () =>
          Promise.resolve({
            _tag: "read",
            bookmarks: 128,
            history: 4210,
            signIns: "ask",
            addresses: 2,
            cards: 1,
            cardsReach: "ask",
          } as const),
        signIns: () => Promise.resolve(null),
        run: () => Promise.resolve(null),
      },
      defaultBrowser: {
        state: defaultBrowser(openLinks),
        refresh: nothing,
        make: () => Promise.resolve(defaultBrowser(openLinks)),
        setOpenLinks: (on: boolean) => {
          setOpenLinks(on);
          return Promise.resolve(defaultBrowser(on));
        },
      },
      bookmarks: null,
    },
    browserSearch: browser,
    browserDownloads: browser,
    browserExtensions: { extensions, browser },
    home: { home: home.value, change: home.change },
    startup: {
      chosen: startup.value,
      change: startup.change,
      currentPages: () => Promise.resolve(["https://bakery.example/orders"]),
    },
    spelling: {
      chosen: spelling,
      change: (chosen: ReadonlyArray<Language> | null) => {
        setSpelling(chosen);
        return Promise.resolve({ chosen });
      },
    },
    connections: { chosen: connections.value, change: connections.change },
    openSiteSettings: nothing,
  };
  const subPages = [
    "defaultBrowser",
    "import",
    "privacy",
    "searchEngine",
    "startup",
    "languages",
    "downloads",
    "extensions",
  ] as const;
  return (
    <>
      <SettingsFrame
        label="Wide, the desktop app: J3 Browser, a row for each part with how it stands"
        wide
        at={{ page: "browser", sub: null }}
        app={app}
      />
      {subPages.map((sub) => (
        <SettingsFrame
          key={sub}
          label={`Wide, the desktop app: J3 Browser, ${sub}`}
          wide
          at={{ page: "browser", sub: { _tag: sub } }}
          app={app}
        />
      ))}
      <SettingsFrame
        label="Wide, the desktop app: searching, by a word on none of the pages"
        wide
        query="cookies"
        app={app}
      />
    </>
  );
}

function SettingsPagesSection() {
  return (
    <Section title="Settings: its pages">
      <div className="flex flex-wrap gap-4">
        <SettingsFrame label="Wide: the list beside the first page" wide />
        <SettingsFrame
          label="Wide: devices, with signing out ruled off"
          wide
          at={{ page: "devices", sub: null }}
        />
        <ThisComputerFrames />
        <BrowserSettingsFrames />
        <SettingsFrame label="Wide: searching" wide query="dark" />
        <SettingsFrame label="Wide: nothing found" wide query="kitchen sink" />
        <SettingsFrame label="Phone: searching" wide={false} query="voice" />
        <SettingsFrame label="Phone: the list, an update waiting" wide={false} />
        <SettingsFrame
          label="Phone: a page, with Back"
          wide={false}
          at={{ page: "appearance", sub: null }}
        />
        <SettingsFrame
          label="Wide: AI accounts, one level down"
          wide
          at={{ page: "accounts", sub: { _tag: "advanced" } }}
        />
        <SettingsFrame
          label="Wide: voice, dictation's settings"
          wide
          at={{ page: "voice", sub: null }}
          height={900}
        />
        <Frame padded label="Voice, not set up yet: what it needs, first" width={480} height={760}>
          <VoicePage
            settings={{ ...team.settings, voice: { ...sampleVoiceSettings, provider: null } }}
            save={{ _tag: "idle" }}
            connected
            onSave={settingSaved}
            voice={sampleVoiceWith({ openai: false, xai: false, openrouter: false })}
            onOpen={nothing}
          />
        </Frame>
        <Frame
          padded
          label="Voice with xAI chosen and no key yet: paste it, or get one"
          width={480}
          height={760}
        >
          <VoicePage
            settings={{ ...team.settings, voice: { ...sampleVoiceSettings, provider: "xai" } }}
            save={{ _tag: "idle" }}
            connected
            onSave={settingSaved}
            voice={sampleVoiceWith({ openai: false, xai: false, openrouter: false })}
            onOpen={nothing}
          />
        </Frame>
        <Frame
          padded
          label="Voice with OpenRouter: its key saved, a model to choose, and phones always using it"
          width={480}
          height={820}
        >
          <VoicePage
            settings={{
              ...team.settings,
              voice: {
                ...sampleVoiceSettings,
                place: "openrouter",
                provider: "openrouter",
                language: "pt",
                openRouterModel: CloudVoiceModelId.make("mistralai/voxtral-small"),
              },
            }}
            save={{ _tag: "idle" }}
            connected
            onSave={settingSaved}
            voice={sampleVoice}
            onOpen={nothing}
          />
        </Frame>
        <Frame
          padded
          label="Browser → Security in the desktop app: secure DNS through the computer's own service"
          width={480}
          height={300}
        >
          <ConnectionsSection
            connections={{
              chosen: { secureDns: { _tag: "automatic" } },
              change: (chosen) => Promise.resolve(chosen),
            }}
          />
        </Frame>
        <Frame
          padded
          label="Browser → Security: another DNS service, by its address"
          width={480}
          height={340}
        >
          <ConnectionsSection
            connections={{
              chosen: {
                secureDns: { _tag: "service", template: "https://dns.example/dns-query" },
              },
              change: (chosen) => Promise.resolve(chosen),
            }}
          />
        </Frame>
        <Frame padded label="Voice: the test, step by step" width={480} height={260}>
          <div className="flex flex-col gap-4">
            {(
              [
                { _tag: "listening" },
                { _tag: "writing" },
                { _tag: "heard", text: "Book the venue for Friday" },
                { _tag: "nothing" },
              ] as const
            ).map((run) => (
              <VoiceTest key={run._tag} voice={sampleVoice} connected initial={run} />
            ))}
          </div>
        </Frame>
      </div>
    </Section>
  );
}

function EngineSettingsSection() {
  return (
    <Section title="Settings: the engine">
      <div className="flex flex-wrap gap-4">
        <Frame padded label="Downloading, on the first start" width={420} height={320}>
          <EngineSection
            engine={engines.downloading}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame padded label="Downloading, with no size known" width={420} height={320}>
          <EngineSection
            engine={engines.downloadingNoTotal}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame padded label="Starting, once downloaded" width={420} height={320}>
          <EngineSection
            engine={engines.engineStarting}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame padded label="The download failed" width={420} height={320}>
          <EngineSection
            engine={{ ...engines.installFailed, providers: [] }}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame
          padded
          label="The download failed: another program held the engine's files"
          width={420}
          height={340}
        >
          <EngineSection
            engine={{ ...engines.installFailedInUse, providers: [] }}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame
          padded
          label="An account that failed to start, the engine's words under Details, and one not downloaded"
          width={420}
          height={460}
        >
          <EngineSection
            engine={engines.failed}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
            connect={{ _tag: "here", setup: localSetup(harnessesFound.claudeOnly) }}
          />
        </Frame>
        <Frame padded label="A newer version to update, and one updating" width={420} height={360}>
          <EngineSection
            engine={withVersions(behindUpdatable, {
              version: { installed: "0.170.0", latest: "0.171.0", canUpdate: true },
              update: { state: "running" },
            })}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame
          padded
          label="An update that failed, and a version the engine cannot update"
          width={420}
          height={300}
        >
          <EngineSection
            engine={withVersions(
              { ...behindUpdatable, update: { state: "failed", detail: "npm exited with code 1" } },
              { version: { installed: "0.170.0", latest: "0.171.0", canUpdate: false } },
            )}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame padded label="Accounts turned off on the server" width={420} height={260}>
          <EngineSection
            engine={engines.disabled}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame padded label="On a server: each account with its command" width={420} height={560}>
          <EngineSection
            engine={engines.connect}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame padded label="Offline: what the server last said, muted" width={420} height={260}>
          <EngineSection
            engine={engines.connect}
            stale
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame
          padded
          label="The server's own copies: one with a newer version out, one downloading"
          width={420}
          height={480}
        >
          <EngineSection
            engine={engines.ownCopies}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
        <Frame
          padded
          label="An update waiting for its bots, and an install whose download did not check"
          width={420}
          height={320}
        >
          <EngineSection
            engine={engines.copyWaitingAndFailed}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
          />
        </Frame>
      </div>
    </Section>
  );
}

function SecretsGallerySection() {
  const now = () => SAMPLE_NOW;
  const saved = useSampleSecrets({ state: "ready", now, secrets: variants.savedSecrets });
  const offline = useSampleSecrets({
    state: "ready",
    now,
    secrets: variants.savedSecrets,
    stale: true,
  });
  const empty = useSampleSecrets({ state: "ready", now });
  const unreadable = useSampleSecrets({ state: "unreadable", now });
  const newer = useSampleSecrets({ state: "newer", now });
  const at: SettingsPlace = { page: "secrets", sub: null };
  return (
    <Section title="Settings: secrets">
      <div className="flex flex-wrap gap-4">
        <SettingsFrame
          label="Wide: Password Checkup, one level under Passwords and secrets"
          wide
          at={{ page: "secrets", sub: { _tag: "checkup" } }}
        />
        <SettingsFrame
          label="Saved: two logins and a value; open one for its page"
          wide={false}
          at={at}
          height={520}
          secrets={saved}
        />
        <SettingsFrame
          label="Out of reach: a secret's page says why who may use it, and Delete, wait"
          wide={false}
          at={at}
          height={520}
          secrets={offline}
        />
        <SettingsFrame
          label="None saved yet; Add a secret opens the form"
          wide={false}
          at={at}
          height={640}
          secrets={empty}
        />
        <SettingsFrame
          label="The key file is missing"
          wide={false}
          at={at}
          height={240}
          secrets={unreadable}
        />
        <SettingsFrame
          label="Changed by a newer release"
          wide={false}
          at={at}
          height={240}
          secrets={newer}
        />
      </div>
    </Section>
  );
}

/** A diagnostics zip that never arrives: the gallery has no server to make one. */
const sampleDiagnostics: DiagnosticsIntents = { save: () => Promise.resolve(false) };

/** Settings' privacy group, on a server whose `telemetry` is `setting` and which makes a diagnostics zip. */
function PrivacyFrame({
  label,
  setting,
}: {
  label: string;
  setting: { readonly enabled: boolean; readonly heldOff: boolean };
}) {
  const { data } = useSampleSource();
  return (
    <Frame label={label} width={390} height={340} padded>
      <Privacy
        data={{ ...data, connected: true, settings: { ...team.settings, telemetry: setting } }}
        intents={{
          updateSettings: settingSaved,
          usageData: { sent: () => Promise.resolve(sampleSentEvents), record: nothing },
          diagnostics: sampleDiagnostics,
        }}
      />
    </Frame>
  );
}

/** The sheet before Download diagnostics saves, as its popup shows it, in `state`. */
function DiagnosticsSheetFrame({ label, state }: { label: string; state: DiagnosticsSheetState }) {
  return (
    <Frame label={label} width={390} height={460}>
      <div className="flex h-full items-center bg-scrim p-4">
        <div className="w-full rounded-xl border border-border bg-surface p-5 shadow-overlay">
          <DiagnosticsSheet
            titleId={`diagnostics-${state}`}
            state={state}
            onSave={nothing}
            onCancel={nothing}
          />
        </div>
      </div>
    </Frame>
  );
}

function PrivacyGallerySection() {
  return (
    <Section title="Settings → About: privacy (usage data and diagnostics)">
      <div className="flex flex-wrap gap-4">
        <PrivacyFrame
          label="On, as a new install starts"
          setting={{ enabled: true, heldOff: false }}
        />
        <PrivacyFrame label="Usage data turned off" setting={{ enabled: false, heldOff: false }} />
        <PrivacyFrame
          label="Held off on the server's computer (DO_NOT_TRACK, CI, or J3_TELEMETRY_ENABLED)"
          setting={{ enabled: true, heldOff: true }}
        />
        <Frame label="See what is sent" width={448} height={640}>
          <SentPanel
            titleId="gallery-usage-sent"
            sent={{ _tag: "read", events: sampleSentEvents }}
            onRetry={nothing}
            onClose={nothing}
          />
        </Frame>
        <Frame label="See what is sent: nothing yet" width={448} height={260}>
          <SentPanel
            titleId="gallery-usage-sent-empty"
            sent={{ _tag: "read", events: [] }}
            onRetry={nothing}
            onClose={nothing}
          />
        </Frame>
        <Frame label="See what is sent: the read failed" width={448} height={260}>
          <SentPanel
            titleId="gallery-usage-sent-failed"
            sent={{ _tag: "failed" }}
            onRetry={nothing}
            onClose={nothing}
          />
        </Frame>
        <DiagnosticsSheetFrame label="Diagnostics: what is in it, and Save" state="ready" />
        <DiagnosticsSheetFrame label="Diagnostics: the server makes the file" state="preparing" />
        <DiagnosticsSheetFrame label="Diagnostics: the file did not arrive" state="failed" />
      </div>
    </Section>
  );
}

function UsageGallerySection() {
  const usage = (
    engine: EngineStatus | null,
    recent: RecentTurnsState,
    { engineStale = false, roster = team.roster } = {},
  ) => (
    <UsageSection
      engine={engine}
      engineStale={engineStale}
      recent={recent}
      roster={roster}
      onLoadMore={nothing}
      onRetry={nothing}
    />
  );
  return (
    <Section title="Usage">
      <div className="flex flex-wrap gap-4">
        <Frame
          padded
          label="Limits and the day's turns, by provider and bot"
          width={420}
          height={640}
        >
          {usage(team.engine, turnsRead(team.recentTurns))}
        </Frame>
        <Frame
          padded
          label="More turns than one read: the latest, and the oldest shown"
          width={420}
          height={520}
        >
          {usage(team.engine, turnsRead(firstPage))}
        </Frame>
        <Frame padded label="Loading earlier turns" width={420} height={520}>
          {usage(team.engine, turnsRead(firstPage, { loadingMore: true }))}
        </Frame>
        <Frame padded label="The most turns shown" width={420} height={520}>
          {usage(team.engine, turnsRead({ ...firstPage, canLoadMore: false }))}
        </Frame>
        <Frame
          padded
          label="A provider at its limit; another reports none"
          width={420}
          height={640}
        >
          {usage(usageEngines.atLimit, turnsRead(team.recentTurns))}
        </Frame>
        <Frame padded label="One model at its weekly limit" width={420} height={640}>
          {usage(usageEngines.modelAtLimit, turnsRead(team.recentTurns))}
        </Frame>
        <Frame padded label="A reset passed since the last check" width={420} height={640}>
          {usage(usageEngines.resetPassed, turnsRead(team.recentTurns))}
        </Frame>
        <Frame
          padded
          label="No provider reports limits, as through a provider connection"
          width={420}
          height={520}
        >
          {usage(usageEngines.noWindows, turnsRead(team.recentTurns))}
        </Frame>
        <Frame padded label="Offline: limits and turns last known" width={420} height={640}>
          {usage(team.engine, turnsRead(team.recentTurns, { stale: true }), { engineStale: true })}
        </Frame>
        <Frame padded label="Turns loading" width={420} height={320}>
          {usage(team.engine, turnsNotRead)}
        </Frame>
        <Frame padded label="The turns couldn't be read" width={420} height={320}>
          {usage(team.engine, { ...turnsNotRead, failed: true })}
        </Frame>
        <Frame padded label="Earlier turns couldn't be read" width={420} height={520}>
          {usage(team.engine, turnsRead(firstPage, { failed: true }))}
        </Frame>
        <Frame padded label="Long names on a phone" width={320} height={640}>
          {usage(team.engine, turnsRead(longNames.turns), { roster: longNames.roster })}
        </Frame>
        <Frame padded label="The engine isn't running" width={420} height={120}>
          {usage(engines.down, turnsRead(team.recentTurns))}
        </Frame>
        <Frame padded label="No provider can run bots yet" width={420} height={200}>
          {usage(usageEngines.signedOut, turnsRead({ ...team.recentTurns, turns: [] }))}
        </Frame>
      </div>
    </Section>
  );
}

/** A bot whose AI the person has to sign in to again. */
const signedOut = {
  ...team.bots.ledger,
  state: { _tag: "blocked", failure: "permission-error", retryAt: null },
} satisfies Bot;

/** A bot just created: its first turn has started and nothing is in its conversation yet. */
const speakingFirst = {
  ...team.bots.moss,
  state: {
    _tag: "thinking",
    since: SAMPLE_NOW,
    stalled: false,
    typing: false,
    retrying: false,
  },
  opening: true,
  openingStarted: true,
} as const;

/** A bot just created on a provider not connected yet: its hello waits for it. */
const waitingFirst = { ...team.bots.moss, opening: true } as const;

/** The first run at `step`, as a phone shows it, with the engine `engine`. */
function FirstRunAt({
  step,
  engine = team.engine,
  providerSetup,
  starting = false,
  inDesktopApp = false,
}: {
  step: OnboardingStep;
  engine?: EngineStatus | null;
  providerSetup?: LocalProviderSetup;
  /** The server on this computer has not answered yet. */
  starting?: boolean;
  /** Seen from a device that reaches the desktop app's server. */
  inDesktopApp?: boolean;
}) {
  return (
    <Onboarding
      engine={engine}
      initialStep={step}
      initialName="Maya"
      providerSetup={providerSetup}
      starting={starting}
      serverUpdate={inDesktopApp ? said(serverStatuses.desktopManaged) : undefined}
      onCreate={() => Promise.resolve({ _tag: "done", value: ids.scout })}
      onArrived={arrived}
      providerActions={providerActions}
    />
  );
}

/**
 * The first run on this computer while its harnesses arrive, which they do
 * after a moment: the quiet line says the computer is ready, once, and goes.
 */
function FirstRunGettingReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const done = window.setTimeout(() => setReady(true), 3200);
    return () => window.clearTimeout(done);
  }, []);
  return (
    <FirstRunAt
      step="mind"
      engine={ready ? team.engine : engines.harnessesArriving}
      providerSetup={localSetup(harnessesFound.both)}
    />
  );
}

const arrived = () => {};
/** The engine takes every request to check a provider again. */
const providerActions = sampleProviderActions;

function FirstRunSection() {
  return (
    <Section title="First run">
      <div className="flex flex-wrap gap-4">
        <Frame label="Welcome: what J3 Bots is" width={390} height={760} replay>
          <FirstRunAt step="welcome" />
        </Frame>
        <Frame
          label="What the bots do: the light goes round, a line each"
          width={390}
          height={760}
          replay
        >
          <FirstRunAt step="work" />
        </Frame>
        <Frame label="What they think with: the lights down" width={390} height={760} replay>
          <FirstRunAt step="mind" />
        </Frame>
        <Frame label="The first bot's name, with a default" width={390} height={760} replay>
          <FirstRunAt step="name" />
        </Frame>
        <Frame label="Its look" width={390} height={760} replay>
          <FirstRunAt step="look" />
        </Frame>
        <Frame
          label="The AI, on a server: one row each, How to connect beside Not connected"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.connect} />
        </Frame>
        <Frame
          label="From a device that reaches the desktop app: How to connect says where"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.connect} inDesktopApp />
        </Frame>
        <Frame label="Claude still being checked" width={390} height={760}>
          <FirstRunAt step="connect" engine={engines.checking} />
        </Frame>
        <Frame
          label="Claude downloading: calm progress, and Create works meanwhile"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.gettingClaude} />
        </Frame>
        <Frame
          label="The download did not finish: why, Try again, and the rest under Details"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.gettingFailed} />
        </Frame>
        <Frame
          label="A machine J3 Bots downloads nothing for: its maker's page, and Look again"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.cannotGet} />
        </Frame>
        <Frame
          label="Claude found but not starting: Try again, the engine's words under Details"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.failed} />
        </Frame>
        <Frame label="Claude turned off on the server" width={390} height={760}>
          <FirstRunAt step="connect" engine={engines.disabled} />
        </Frame>
        <Frame label="Claude connected, at its usage limit" width={390} height={760}>
          <FirstRunAt step="connect" engine={engines.unusable} />
        </Frame>
        <Frame
          label="As the server starts: Claude downloading by itself, with the engine's “not found” kept off"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.bothInstalling} />
        </Frame>
        <Frame
          label="Claude's download refused while another program held it: the true reason, Try again"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.copyInUse} />
        </Frame>
        <Frame label="J3 Bots still starting: Create waits, and says so" width={390} height={760}>
          <FirstRunAt step="connect" engine={engines.downloading} />
        </Frame>
        <Frame
          label="Still starting, a download that does not say its size"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={engines.downloadingNoTotal} />
        </Frame>
        <Frame
          label="Still starting, the account already downloading beside it, as the server reports from its start"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={{
              ...engines.downloading,
              harnesses: {
                "claude-code": {
                  ...noCopy,
                  task: { _tag: "downloading", receivedBytes: 61_000_000, totalBytes: 230_000_000 },
                },
                codex: noCopy,
              },
            }}
          />
        </Frame>
        <Frame
          label="J3 Bots could not finish getting ready: a full disk, said so it can be acted on"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={{
              ...engines.installFailed,
              state: { _tag: "unavailable", reason: "install-failed", installFailure: "storage" },
              providers: [],
            }}
          />
        </Frame>
        <Frame label="J3 Bots restarting: said plainly, nothing to choose" width={390} height={760}>
          {/* As the server sends it: no provider is reported while the engine is out. */}
          <FirstRunAt step="connect" engine={{ ...engines.down, providers: [] }} />
        </Frame>
        <Frame
          label="J3 Bots cannot run bots: said plainly, its own account under Details"
          width={390}
          height={760}
        >
          <FirstRunAt step="connect" engine={{ ...engines.portInUse, providers: [] }} />
        </Frame>
        <Frame label="Connected: unmistakable" width={390} height={760}>
          <FirstRunAt step="connect" />
        </Frame>
        <Frame
          label="Its look, with a provider: create it to see it arrive"
          width={390}
          height={760}
          replay
        >
          <Onboarding
            engine={team.engine}
            initialStep="look"
            initialName="Maya"
            providerSetup={undefined}
            onCreate={() =>
              new Promise((resolve) =>
                window.setTimeout(() => resolve({ _tag: "done", value: ids.scout }), 400),
              )
            }
            onArrived={arrived}
            providerActions={providerActions}
          />
        </Frame>
        <Frame label="The arrival, saying hello" width={390} height={760} replay>
          <FirstRunAt step="arrival" />
        </Frame>
        <Frame label="The arrival, before a provider is connected" width={390} height={760}>
          <FirstRunAt step="arrival" engine={engines.connect} />
        </Frame>
        <Frame label="The whole first run, live, with a provider" width={390} height={760} replay>
          <ShellFrame initial={null} firstRun />
        </Frame>
        <Frame label="The whole first run, live, with no provider" width={390} height={760}>
          <ShellFrame initial={null} firstRun engine={engines.connect} />
        </Frame>
      </div>
    </Section>
  );
}

/** Where the sample server finds each harness. */
const harnessesFound = {
  both: [
    { harness: "claude-code", path: "/usr/local/bin/claude" },
    { harness: "codex", path: "/usr/local/bin/codex" },
  ],
  claudeOnly: [
    { harness: "claude-code", path: "/usr/local/bin/claude" },
    { harness: "codex", path: null },
  ],
  none: [
    { harness: "claude-code", path: null },
    { harness: "codex", path: null },
  ],
} as const satisfies Record<string, ReadonlyArray<HarnessLocation>>;

/**
 * The providers set up from the app on this computer, with the harnesses
 * `found` and the sign-in of each harness's first account as `signIns`.
 */
const localSetup = (
  found: ReadonlyArray<HarnessLocation>,
  signIns: ReadonlyArray<readonly [SignInHarness, SignInView]> = [],
): LocalProviderSetup => ({
  signIns: new Map(
    signIns.map(([harness, view]) => [firstAccountOf(harness).providerId, view] as const),
  ),
  signIn: () => {},
  cancelSignIn: () => {},
  harnesses: () => Promise.resolve(found),
  connectEndpoint: () => Promise.resolve({ _tag: "work-running", bots: 2 } as const),
});

const signInPage = "https://example.com/oauth/authorize";

function LocalFirstRunSection() {
  return (
    <Section title="First run on this computer">
      <div className="flex flex-wrap gap-4">
        <Frame
          label="Preparing this computer, before its server answers"
          width={390}
          height={760}
          replay
        >
          <FirstRunAt
            step="welcome"
            engine={null}
            providerSetup={localSetup(harnessesFound.both)}
            starting
          />
        </Frame>
        <Frame
          label="Preparing: the engine and both harnesses downloading as the server starts"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="work"
            engine={engines.allArriving}
            providerSetup={localSetup(harnessesFound.both)}
          />
        </Frame>
        <Frame label="Preparing: a download that doesn't say its size" width={390} height={760}>
          <FirstRunAt
            step="name"
            engine={engines.downloadingNoTotal}
            providerSetup={localSetup(harnessesFound.both)}
          />
        </Frame>
        <Frame
          label="Preparing: the harnesses arriving, then ready, said once"
          width={390}
          height={760}
          replay
        >
          <FirstRunGettingReady />
        </Frame>
        <Frame label="Preparing a server elsewhere" width={390} height={760}>
          <FirstRunAt step="look" engine={engines.harnessesArriving} />
        </Frame>
        <Frame
          label="The AI, on a server: one row each, How to connect beside Not connected"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={engines.connect}
            providerSetup={localSetup(harnessesFound.both)}
          />
        </Frame>
        <Frame
          label="On this computer: Sign in with Claude beside Not connected"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={engines.connect}
            providerSetup={localSetup(harnessesFound.both)}
          />
        </Frame>
        <Frame label="Opening the sign-in page" width={390} height={760}>
          <FirstRunAt
            step="connect"
            engine={engines.connect}
            providerSetup={localSetup(harnessesFound.both, [["claude-code", { _tag: "starting" }]])}
          />
        </Frame>
        <Frame
          label="Signing in: the browser opened by itself, Cancel beside it, the page again if it did not"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={engines.connect}
            providerSetup={localSetup(harnessesFound.both, [
              ["claude-code", { _tag: "waiting-for-browser", url: signInPage, opened: false }],
            ])}
          />
        </Frame>
        <Frame label="Signed in, being checked" width={390} height={760}>
          <FirstRunAt
            step="connect"
            engine={engines.connect}
            providerSetup={localSetup(harnessesFound.both, [
              ["claude-code", { _tag: "succeeded", endpoint: null }],
            ])}
          />
        </Frame>
        <Frame label="Signed in, while an endpoint stays connected" width={390} height={760}>
          <FirstRunAt
            step="connect"
            engine={engines.connect}
            providerSetup={localSetup(harnessesFound.both, [
              ["claude-code", { _tag: "succeeded", endpoint: "https://proxy.example.com" }],
            ])}
          />
        </Frame>
        <Frame label="The sign-in timed out: why, Try again, Details" width={390} height={760}>
          <FirstRunAt
            step="connect"
            engine={engines.connect}
            providerSetup={localSetup(harnessesFound.both, [
              ["codex", { _tag: "failed", reason: "timed-out" }],
            ])}
          />
        </Frame>
        <Frame
          label="A sign-in that cannot run here: said plainly, the reason under Details"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={engines.connect}
            providerSetup={localSetup(harnessesFound.both, [
              ["claude-code", { _tag: "failed", reason: "needs-terminal" }],
            ])}
          />
        </Frame>
        <Frame
          label="Claude downloading: press Sign in now, the browser opens when it is done"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={engines.gettingClaude}
            providerSetup={localSetup(harnessesFound.none)}
          />
        </Frame>
        <Frame
          label="J3 Bots still starting, Claude already here: sign in meanwhile"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={engines.downloading}
            providerSetup={localSetup(harnessesFound.claudeOnly)}
          />
        </Frame>
        <Frame
          label="Claude found but not starting, with where the log is under Details"
          width={390}
          height={760}
        >
          <FirstRunAt
            step="connect"
            engine={engines.failed}
            providerSetup={localSetup(harnessesFound.claudeOnly)}
          />
        </Frame>
        <Frame padded label="Settings: both accounts to sign in" width={420} height={560}>
          <EngineSection
            engine={engines.connect}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
            connect={{ _tag: "here", setup: localSetup(harnessesFound.claudeOnly) }}
          />
        </Frame>
        <Frame
          padded
          label="Settings: Claude signed in and being checked, ChatGPT not connected"
          width={420}
          height={560}
        >
          <EngineSection
            engine={engines.connect}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
            connect={{
              _tag: "here",
              setup: localSetup(harnessesFound.both, [
                ["claude-code", { _tag: "succeeded", endpoint: null }],
              ]),
            }}
          />
        </Frame>
        <Frame
          padded
          label="Settings: a sign-in that did not finish, Try again beside why"
          width={420}
          height={560}
        >
          <EngineSection
            engine={engines.connect}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
            connect={{
              _tag: "here",
              setup: localSetup(harnessesFound.both, [
                ["codex", { _tag: "failed", reason: "timed-out" }],
              ]),
            }}
          />
        </Frame>
        <Frame
          padded
          label="Settings on another device: How to connect beside Not connected"
          width={420}
          height={560}
        >
          <EngineSection
            engine={engines.connect}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
            connect={{ _tag: "server" }}
          />
        </Frame>
        <Frame
          padded
          label="Settings: one account connected, the other signing in"
          width={420}
          height={560}
        >
          <EngineSection
            engine={team.engine}
            stale={false}
            actions={providerActions}
            onOpen={nothing}
            connect={{
              _tag: "here",
              setup: localSetup(harnessesFound.both, [
                ["codex", { _tag: "waiting-for-browser", url: signInPage, opened: false }],
              ]),
            }}
          />
        </Frame>
      </div>
    </Section>
  );
}

function FirstRunWideSection() {
  return (
    <Section title="First run on a wide window" stacked>
      <div className="flex flex-col gap-6">
        <Frame label="Wide, live, with a provider" width={1280} height={760} replay>
          <ShellFrame initial={null} firstRun />
        </Frame>
        <Frame label="Wide, live, with no provider" width={1280} height={760}>
          <ShellFrame initial={null} firstRun engine={engines.connect} />
        </Frame>
      </div>
    </Section>
  );
}

function EmptyStatesSection() {
  return (
    <Section title="Empty states">
      <div className="flex flex-wrap gap-4">
        <Frame label="Nothing selected" width={340} height={360}>
          <NoSelection nextShortcut={shortcuts.nextBot.label} />
        </Frame>
        <Frame label="A quiet conversation" width={340} height={360}>
          <QuietConversation
            bot={team.bots.moss}
            engine={team.engine}
            connect={{ _tag: "server" }}
            actions={providerActions}
          />
        </Frame>
        <Frame
          label="A new bot whose AI is not connected: its hello waits, with the way to connect one"
          width={340}
          height={560}
        >
          <QuietConversation
            bot={waitingFirst}
            engine={engines.connect}
            connect={{ _tag: "server" }}
            actions={providerActions}
          />
        </Frame>
        <Frame
          label="Its hello waits, on a server the desktop app runs, seen from another device"
          width={340}
          height={560}
        >
          <QuietConversation
            bot={waitingFirst}
            engine={engines.connect}
            connect={{ _tag: "desktop-app" }}
            actions={providerActions}
          />
        </Frame>
        <Frame
          label="Its hello waits, in the app on this computer: Claude signing in"
          width={340}
          height={560}
        >
          <QuietConversation
            bot={waitingFirst}
            engine={engines.connect}
            connect={{
              _tag: "here",
              setup: localSetup(harnessesFound.both, [
                ["claude-code", { _tag: "waiting-for-browser", url: signInPage, opened: false }],
              ]),
            }}
            actions={providerActions}
          />
        </Frame>
        <Frame label="A quiet room" width={340} height={360}>
          <QuietRoom room={team.room} />
        </Frame>
      </div>
    </Section>
  );
}

// Real times: the banner and the lockout count against the device's clock, not the gallery's.
const retryAt = DateTime.makeUnsafe(Date.now() + 30_000);
const lockedUntil = DateTime.makeUnsafe(Date.now() + 15 * 60_000);

const refused = (reason: PairingFailure) => () =>
  Promise.resolve({ _tag: "failed", reason } as const);

function ConnectionSection() {
  return (
    <Section title="Connection and pairing">
      <Labeled label="The connection line: offline, reconnecting, the connection lost with a retry waiting, the server not reached">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          <ConnectionBanner state={{ _tag: "offline" }} everConnected onRetryNow={nothing} />
          <ConnectionBanner
            state={{ _tag: "connecting", attempt: 2 }}
            everConnected
            onRetryNow={nothing}
          />
          <ConnectionBanner
            state={{ _tag: "waiting", reason: "dropped", attempt: 2, retryAt }}
            everConnected
            onRetryNow={nothing}
          />
          <ConnectionBanner
            state={{
              _tag: "waiting",
              reason: "unreachable",
              attempt: 1,
              retryAt,
            }}
            everConnected={false}
            onRetryNow={nothing}
          />
        </div>
      </Labeled>
      <div className="flex flex-wrap gap-4">
        <Frame label="A part of the app that broke" width={390} height={420}>
          <Broke again={nothing} />
        </Frame>
        <Frame label="What broke, in a window as low as a line" width={390} height={56}>
          <Broke again={nothing} room="line" />
        </Frame>
        <Frame label="The list of bots, folded, that broke" width={72} height={420}>
          <RailBroke again={nothing} />
        </Frame>
        <Frame
          label="Pairing: a new device (any code is refused as wrong)"
          width={390}
          height={760}
        >
          <Pairing
            reason="new"
            defaultName="Chrome on Android"
            address="http://192.0.2.10:3737"
            onPair={refused({ _tag: "invalid-code" })}
          />
        </Frame>
        <Frame
          label="Pairing: opened from a QR code, its code filled in (any code is refused as wrong)"
          width={390}
          height={760}
        >
          <Pairing
            reason="new"
            defaultName="Safari on iPhone"
            initialCode={PairingCode.make("7KQ2M9XH4D")}
            address="http://192.0.2.10:3737"
            onPair={refused({ _tag: "invalid-code" })}
          />
        </Frame>
        <Frame
          label="Pairing: signed out elsewhere (any code meets the lockout)"
          width={390}
          height={760}
        >
          <Pairing
            reason="signed-out"
            defaultName="Safari on iPhone"
            address="https://j3.example.test"
            onPair={refused({
              _tag: "rate-limited",
              retryAt: lockedUntil,
            })}
          />
        </Frame>
        <Frame
          label="Pairing: signed out here without reaching the server"
          width={390}
          height={760}
        >
          <Pairing
            reason="still-listed"
            defaultName="Firefox on Linux"
            address="http://192.0.2.10:3737"
            onPair={refused({ _tag: "invalid-code" })}
          />
        </Frame>
        <Frame label="The server speaks another protocol version" width={390} height={360}>
          <Incompatible />
        </Frame>
        <Frame label="The browser would not keep the sign-in" width={390} height={360}>
          <StorageFailed onRetry={nothing} />
        </Frame>
      </div>
    </Section>
  );
}

/** A server on this computer that did not start, as the app reports it: its words, its fix, its last lines. */
const notStarted: LocalServerState = {
  state: "failed",
  attempt: 3,
  reason: "J3 Bots stopped three times as it started.",
  fix: "Free some space on this computer's disk, then try again.",
  logTail: [
    "starting J3 Bots 0.3.0",
    "reading the bots kept on this computer",
    "error: no space left on the disk to write the bots' data",
    "stopped",
  ].join("\n"),
};

const localLine = (server: LocalServerState): LocalLine => ({
  server,
  restartAt: server.state === "restarting" ? retryAt : null,
  onRetry: nothing,
  onDetails: nothing,
  onRetryUpdate: nothing,
});

/** An update of the server on this computer that did not become ready, rolled back as the app reports it. */
const rolledBack = {
  _tag: "rolled-back",
  running: "0.3.0",
  failed: "0.3.1",
  reason: "it stopped with exit code 1: The engine could not be started: its runtime is damaged.",
  logTail: [
    "starting J3 Bots 0.3.1",
    "moving the bots' data to 0.3.1",
    "error: the engine could not be started: its runtime is damaged",
    "stopped",
  ].join("\n"),
} satisfies ServerUpdate;

/** What "Use this computer" answers when the folder where the bots keep their data is open to others. */
const homeRefused = {
  _tag: "home-refused",
  reason:
    "Other users on this computer can open C:\\Users\\ana\\AppData\\Roaming\\J3 Bots\\server\\home, where this computer's bots keep their data and their keys.",
  fix: "In PowerShell, run `icacls 'C:\\Users\\ana\\AppData\\Roaming\\J3 Bots\\server\\home' /inheritance:r /remove:d '*S-1-5-21-1004336348-1177238915-682003330-1001' '*S-1-5-18' '*S-1-5-32-544' /grant:r '*S-1-5-21-1004336348-1177238915-682003330-1001:(OI)(CI)F' /grant:r '*S-1-5-18:(OI)(CI)F' /grant:r '*S-1-5-32-544:(OI)(CI)F' /remove '*S-1-5-32-545'`, then try again.",
} satisfies UseThisComputerResult;

/** The first screen and, on its second choice, the server address screen with a way back. */
function WhereFlow({ notice = null }: { notice?: string | null }) {
  const [where, setWhere] = useState<"choice" | "address">("choice");
  return where === "choice" ? (
    <WhereBotsLive
      notice={notice}
      onUseThisComputer={() => Promise.resolve("failed")}
      onConnectToServer={() => setWhere("address")}
    />
  ) : (
    <ServerAddress
      onConnect={() => Promise.resolve({ _tag: "refused", reason: "unreachable" })}
      onBack={() => setWhere("choice")}
    />
  );
}

const PHONE_OFF: PhoneAccess = { on: false, origins: [] };
const LAN_ORIGIN = ServerOrigin.make("http://192.168.1.20:3747");
const WIRED_ORIGIN = ServerOrigin.make("http://10.0.0.8:3747");
const PHONE_ON: PhoneAccess = { on: true, origins: [LAN_ORIGIN] };

/**
 * Phone access as the gallery fakes it: it starts at `access`; turning it on
 * or off asks first, as `bots` bots have work running (`null`: the server
 * could not say), then holds at once.
 */
const galleryPhone = (
  access: PhoneAccess,
  system: DesktopSystem,
  pairingLink: DesktopPhone["pairingLink"] = () => Promise.resolve({ _tag: "unavailable" }),
  bots: number | null = 2,
): DesktopPhone => ({
  access,
  follow: () => () => {},
  system,
  set: (on, stopWork) =>
    Promise.resolve(
      stopWork
        ? { _tag: "changed", access: on ? PHONE_ON : PHONE_OFF }
        : { _tag: "work-running", bots },
    ),
  pairingLink,
});

const grantedLink: Extract<LocalPairingLink, { readonly _tag: "granted" }> = {
  _tag: "granted",
  code: PairingCode.make("7KQ2M9XH4D"),
  expiresAt: DateTime.add(SAMPLE_NOW, { minutes: 4, seconds: 32 }),
  origins: [LAN_ORIGIN, WIRED_ORIGIN],
};

/**
 * Bots that moved from this computer the day before the sample's now,
 * leaving out their secrets, whose key was missing, and two files.
 */
const movedAway = {
  file: "/exports/j3-bots-export-2026-11-19.tar.gz",
  at: DateTime.subtract(SAMPLE_NOW, { days: 1 }),
  leftOut: {
    secrets: "unreadable",
    links: 0,
    names: 2,
    firstNames: ["bots/ana/files/report\\draft.md", "shared/memory/notes\\old.md"],
    attachmentsMissing: 0,
  },
} as const;

/** The bots on this computer, as the desktop app that runs them gives Settings. */
function useGalleryLocal(): DesktopLocal {
  const [startWithSystem, setStartWithSystem] = useState(false);
  return {
    stopUsing: () => Promise.resolve(false),
    moveAway: () =>
      Promise.resolve({ _tag: "failed", reason: "There is no room left on the disk." }),
    serverUpdate: undefined,
    retryServerUpdate: nothing,
    showUpdateDetails: nothing,
    startWithSystem,
    setStartWithSystem: (on) => {
      setStartWithSystem(on);
      return Promise.resolve(on);
    },
    phone: galleryPhone(PHONE_OFF, "linux"),
  };
}

/**
 * Settings' section for where the bots live, alone: the rest of Settings is
 * in the shell's. `leftHere`: on a server, with the data of bots that moved
 * from this computer still here.
 */
function WhereSettings({ local, leftHere = false }: { local: boolean; leftHere?: boolean }) {
  const here = useGalleryLocal();
  return (
    <div className="flex flex-col gap-4 p-4">
      <WherePage
        server={
          local
            ? undefined
            : {
                address: "https://j3.example.test",
                forget: () => Promise.resolve(false),
                chooseThisComputer: () => Promise.resolve("failed"),
                ...(leftHere
                  ? { leftHere: { moved: movedAway, deleteData: () => Promise.resolve(false) } }
                  : {}),
              }
        }
        local={local ? here : undefined}
      />
    </div>
  );
}

function WhereBotsLiveSection() {
  const { t } = useI18n();
  return (
    <Section title="Where the bots live (desktop app)">
      <Labeled label="The connection line on this computer: starting, stopped, restarting with a retry waiting, failed; updating, an update rolled back, a server newer than the app">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          {(
            [
              { state: "starting" },
              { state: "stopped" },
              { state: "restarting", attempt: 2, retryInSeconds: 30 },
              notStarted,
              { state: "starting", update: { _tag: "updating", from: "0.3.0", to: "0.3.1" } },
              { state: "ready", update: rolledBack },
              { state: "ready", update: { _tag: "older-app", running: "0.3.1", app: "0.3.0" } },
            ] satisfies ReadonlyArray<LocalServerState>
          ).map((server) => (
            <ConnectionBanner
              key={`${server.state}-${server.update?._tag ?? "none"}`}
              state={{ _tag: "connected" }}
              local={localLine(server)}
              everConnected
              onRetryNow={nothing}
            />
          ))}
        </div>
      </Labeled>
      <div className="flex flex-wrap gap-4">
        <Frame
          label="The first screen; Use this computer is refused here, to show how; Connect to a server leads to the address, with a way back"
          width={390}
          height={760}
        >
          <WhereFlow />
        </Frame>
        <Frame
          label="The first screen; Use this computer finds the bots' folder open to others here, with how to close it"
          width={390}
          height={760}
        >
          <WhereBotsLive
            onUseThisComputer={() => Promise.resolve(homeRefused)}
            onConnectToServer={nothing}
          />
        </Frame>
        <Frame label="The first screen, opened from a pairing link" width={390} height={760}>
          <WhereFlow notice={t("links.chooseFirst")} />
        </Frame>
        <Frame
          label="The first run while the bots start, with a way to a server instead"
          width={390}
          height={760}
        >
          <Onboarding
            engine={null}
            footer={<ConnectInstead onConnect={nothing} />}
            providerSetup={localSetup(harnessesFound.both)}
            starting
            onCreate={() => Promise.resolve({ _tag: "done", value: ids.scout })}
            onArrived={arrived}
            providerActions={providerActions}
          />
        </Frame>
        <Frame
          label="The first bot asked for before the bots run: create it to see it wait"
          width={390}
          height={760}
        >
          <Onboarding
            engine={team.engine}
            initialStep="look"
            initialName="Maya"
            providerSetup={localSetup(harnessesFound.both)}
            starting
            onCreate={() => new Promise(() => {})}
            onArrived={arrived}
            providerActions={providerActions}
          />
        </Frame>
        <Frame label="The bots did not start, before the first bot" width={390} height={760}>
          <LocalServerFailed
            server={notStarted}
            onRetry={nothing}
            footer={<ConnectInstead onConnect={nothing} />}
          />
        </Frame>
        <Frame
          label="The bots did not start, from the connection line once there are bots"
          width={448}
          height={420}
        >
          <div className="flex flex-col gap-3 p-5">
            <p className="text-lg font-semibold">{t("local.failed.title")}</p>
            <LocalServerFailedBody server={notStarted} onRetry={nothing} />
          </div>
        </Frame>
        <Frame
          label="An update rolled back, from the connection line: why, and Try again"
          width={448}
          height={460}
        >
          <div className="flex flex-col gap-3 p-5">
            <p className="text-lg font-semibold">
              {t("local.update.title", { failed: rolledBack.failed })}
            </p>
            <p className="text-sm text-pretty text-muted-foreground">
              {t("local.update.body", { running: rolledBack.running })}
            </p>
            <LocalServerFailedBody server={rolledBack} onRetry={nothing} />
          </div>
        </Frame>
        <Frame label="This computer was signed out (signing in fails)" width={390} height={560}>
          <LocalSignIn
            reason="signed-out"
            onSignIn={() => Promise.resolve(false)}
            footer={<StopUsingComputer quiet onStop={() => Promise.resolve(false)} />}
          />
        </Frame>
        <Frame label="This computer could not sign in" width={390} height={560}>
          <LocalSignIn
            reason="failed"
            onSignIn={() => Promise.resolve(false)}
            footer={<StopUsingComputer quiet onStop={() => Promise.resolve(false)} />}
          />
        </Frame>
        <Frame
          label="This computer's sign-in can't be read, as while a keyring is locked"
          width={390}
          height={420}
        >
          <StorageFailed
            onRetry={nothing}
            desktop={{
              _tag: "local",
              restart: nothing,
              leave: <StopUsingComputer quiet onStop={() => Promise.resolve(false)} />,
            }}
          />
        </Frame>
        <Frame label="Stopping the bots on this computer" width={390} height={360}>
          <StoppingLocal />
        </Frame>
        <Frame
          label="Settings, on this computer: Move to another server asks for the passphrase twice (and fails here); Stop using this computer asks first (and fails here)"
          width={420}
          height={300}
        >
          <WhereSettings local />
        </Frame>
        <Frame
          label="Settings, on a server: Use this computer asks first (and fails here)"
          width={420}
          height={220}
        >
          <WhereSettings local={false} />
        </Frame>
        <Frame
          label="The bots moved to another server: the file, what's next there, and the ways on (each fails here)"
          width={390}
          height={820}
        >
          <MovedAwayScreen
            moved={movedAway}
            onConnect={() => Promise.resolve(false)}
            onRunHere={() => Promise.resolve(false)}
            onDelete={() => Promise.resolve(false)}
          />
        </Frame>
        <Frame
          label="Settings, on the new server: the data the bots left on this computer, and deleting it (fails here)"
          width={420}
          height={300}
        >
          <WhereSettings local={false} leftHere />
        </Frame>
      </div>
    </Section>
  );
}

/** "Use from your phone" alone, starting at `access`, as Settings shows it on this computer. */
function PhoneSetting({
  access,
  system = "linux",
  pairingLink,
  bots,
}: {
  access: PhoneAccess;
  system?: DesktopSystem;
  pairingLink?: DesktopPhone["pairingLink"];
  bots?: number | null;
}) {
  return (
    <div className="p-4">
      <PhoneAccessSetting phone={galleryPhone(access, system, pairingLink, bots)} />
    </div>
  );
}

/** Every step and state of "Use your bots from anywhere", as Settings → Devices shows it. */
function TailscaleGallerySection() {
  const origin = ServerOrigin.make("https://pc.example-tailnet.ts.net");
  const intents: Pick<TailscaleIntents, "turnOn" | "turnOff"> = {
    turnOn: () => Promise.resolve(null),
    turnOff: () => Promise.resolve(null),
  };
  const pairing = {
    _tag: "started",
    code: PairingCode.make("7Q2MVK9XDA"),
    expiresAt: DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) + 5 * 60_000),
    origins: [origin],
  } as const;
  const card = (
    state: TailscaleState,
    options: {
      readonly system?: TailscaleSystem;
      readonly here?: boolean;
      readonly command?: string;
      readonly paired?: boolean;
    } = {},
  ) => (
    <div className="p-5">
      <TailscaleReach
        tailscale={intents}
        reading={{
          status: { system: options.system ?? "windows", state },
          read: () => Promise.resolve(null),
          keep: () => undefined,
        }}
        here={options.here ?? true}
        connected
        onStartPairing={() => Promise.resolve(pairing)}
        initial={{
          ...(options.command === undefined
            ? {}
            : { awaited: { command: options.command, until: "on" } }),
          ...(options.paired === true ? { pairing } : {}),
        }}
      />
    </div>
  );
  const frames: ReadonlyArray<readonly [string, number, ReactNode]> = [
    ["Not installed", 300, card({ _tag: "not-installed" })],
    [
      "Not installed, on the computer the bots run on",
      300,
      card({ _tag: "not-installed" }, { here: false, system: "linux" }),
    ],
    ["Turned off", 260, card({ _tag: "not-running", daemon: true })],
    ["Turned off, on Linux", 300, card({ _tag: "not-running", daemon: true }, { system: "linux" })],
    [
      "On Linux, its service not running",
      300,
      card({ _tag: "not-running", daemon: false }, { system: "linux" }),
    ],
    [
      "Signed out: Tailscale's sign-in page",
      280,
      card({ _tag: "signed-out", signInUrl: "https://login.tailscale.com/a/0example0" }),
    ],
    [
      "Signed out on Linux, with no page yet: the command",
      340,
      card({ _tag: "signed-out", signInUrl: null }, { system: "linux" }),
    ],
    ["Waiting for the tailnet's admin", 260, card({ _tag: "needs-approval" })],
    ["Too old a Tailscale", 320, card({ _tag: "outdated", version: "1.98.1" })],
    [
      "Too old a Tailscale, on Linux",
      360,
      card({ _tag: "outdated", version: "1.98.1" }, { system: "linux" }),
    ],
    ["HTTPS off for the tailnet", 320, card({ _tag: "https-off" })],
    ["Ready to connect", 340, card({ _tag: "off", origin, machine: "pc" })],
    [
      "Connecting needs an administrator, on Linux",
      400,
      card(
        { _tag: "off", origin, machine: "pc" },
        { system: "linux", command: "sudo tailscale serve --bg --https=443 http://127.0.0.1:3747" },
      ),
    ],
    [
      "Connecting needs an administrator, on Windows",
      400,
      card(
        { _tag: "off", origin, machine: "pc" },
        { command: "tailscale serve --bg --https=443 http://127.0.0.1:3747" },
      ),
    ],
    ["Tailscale's HTTPS ports taken", 260, card({ _tag: "ports-taken" })],
    [
      "Tailscale did not answer",
      280,
      card({ _tag: "failed", detail: "failed to connect to local tailscaled" }),
    ],
    ["On", 220, card({ _tag: "on", origin, account: "person@example.com", public: false })],
    [
      "On, with a phone's code",
      460,
      card({ _tag: "on", origin, account: "person@example.com", public: false }, { paired: true }),
    ],
    [
      "Made public by Funnel",
      240,
      card({ _tag: "on", origin, account: "person@example.com", public: true }),
    ],
    [
      "A server that serves HTTPS itself",
      200,
      card({ _tag: "unsupported", reason: "serves-https" }, { here: false, system: "linux" }),
    ],
  ];
  return (
    <Section title="Use your bots from anywhere (Tailscale)">
      <div className="flex flex-wrap gap-4">
        {frames.map(([label, height, shown]) => (
          <Frame key={label} label={`Tailscale: ${label}`} width={520} height={height}>
            {shown}
          </Frame>
        ))}
      </div>
    </Section>
  );
}

function PhoneAccessSection() {
  const pairing = (initial: PhonePairing) => (
    <div className="p-4">
      <PairPhone initial={initial} pairingLink={() => Promise.resolve(grantedLink)} />
    </div>
  );
  return (
    <Section title="Use from your phone (desktop app, on this computer)">
      <div className="flex flex-wrap gap-4">
        <Frame
          label="Off: turning it on asks first here, as two bots are working, then holds"
          width={420}
          height={300}
        >
          <PhoneSetting access={PHONE_OFF} />
        </Frame>
        <Frame
          label="Off: turning it on asks first here, as the server could not say whether bots are working"
          width={420}
          height={300}
        >
          <PhoneSetting access={PHONE_OFF} bots={null} />
        </Frame>
        <Frame label="Turning on: the bots restart on the network" width={420} height={300}>
          <PhoneSetting access={{ on: true, origins: [] }} />
        </Frame>
        <Frame
          label="On, on Linux: the address, Pair a phone (which shows a code), and ufw"
          width={420}
          height={460}
        >
          <PhoneSetting access={PHONE_ON} pairingLink={() => Promise.resolve(grantedLink)} />
        </Frame>
        <Frame label="On, on Windows: the firewall may ask" width={420} height={380}>
          <PhoneSetting access={PHONE_ON} system="windows" />
        </Frame>
        <Frame label="On, on macOS" width={420} height={380}>
          <PhoneSetting access={PHONE_ON} system="mac" />
        </Frame>
        <Frame
          label="Refused: this network gives the computer a public address"
          width={420}
          height={360}
        >
          <PhoneSetting access={{ on: true, origins: [], refusedReason: "public-address" }} />
        </Frame>
        <Frame
          label="Unavailable: the bots did not start on the network, and run on this computer only"
          width={420}
          height={380}
        >
          <PhoneSetting
            access={{
              on: true,
              origins: [],
              refusedReason: "unavailable",
              detail: "Port 3747 is in use on 0.0.0.0.",
            }}
          />
        </Frame>
        <Frame label="On, with no local network" width={420} height={340}>
          <PhoneSetting access={{ on: true, origins: [], refusedReason: "no-network" }} />
        </Frame>
        <Frame label="On, while the bots on this computer have stopped" width={420} height={340}>
          <PhoneSetting access={{ on: true, origins: [], refusedReason: "not-running" }} />
        </Frame>
        <Frame
          label="A code for a phone: QR, address and code typed out, the time left; two addresses to pick from"
          width={420}
          height={340}
        >
          {pairing({ _tag: "answered", link: grantedLink })}
        </Frame>
        <Frame label="A code that expired" width={420} height={140}>
          {pairing({
            _tag: "answered",
            link: { ...grantedLink, expiresAt: DateTime.subtract(SAMPLE_NOW, { seconds: 1 }) },
          })}
        </Frame>
        <Frame label="Pairing locked by wrong codes: unlock from here" width={420} height={180}>
          {pairing({
            _tag: "answered",
            link: { _tag: "locked", until: DateTime.add(SAMPLE_NOW, { minutes: 12 }) },
          })}
        </Frame>
      </div>
    </Section>
  );
}

const rowKey = (item: RosterItem): RosterItemKey =>
  item._tag === "bot"
    ? { _tag: "bot", botId: item.bot.id }
    : { _tag: "room", roomId: item.room.id };

/** In a frame there is no router: a roster row is a button that selects. */
const rowButton = (onClick: () => void) => <button type="button" onClick={onClick} />;

/** What Settings says of the server's version, or the app's, alone on a phone's width. */
function UpdatesFrame({
  label,
  server,
  app,
  local,
  height = 420,
}: {
  label: string;
  server?: RemoteServerUpdate;
  app?: DesktopUpdate;
  local?: DesktopLocal;
  height?: number;
}) {
  const { data, intents } = useSampleSource();
  return (
    <Frame label={label} width={390} height={height} padded>
      <div className="flex flex-col gap-8">
        {server !== undefined && (
          <ServerVersion update={server} onUpdate={nothing} data={data} intents={intents} />
        )}
        {app !== undefined && <AppVersion update={app} local={local} />}
      </div>
    </Frame>
  );
}

/** The update channel's page in Settings; `waitingForStable`, a nightly build still running on the stable channel. */
function ChannelFrame({
  label,
  waitingForStable = null,
}: {
  label: string;
  waitingForStable?: string | null;
}) {
  const [channel, setChannel] = useState<UpdateChannel>("stable");
  return (
    <Frame label={label} width={390} height={200} padded>
      <ChannelPage
        setting={{
          channel,
          setChannel: (next) => {
            setChannel(next);
            return Promise.resolve(next);
          },
          disabled: false,
          waitingForStable,
        }}
      />
    </Frame>
  );
}

/** The bots on this computer, the app having done `serverUpdate` to them. */
const localBots = (serverUpdate?: ServerUpdate): DesktopLocal => ({
  stopUsing: () => Promise.resolve(false),
  moveAway: () => Promise.resolve(null),
  serverUpdate,
  retryServerUpdate: nothing,
  showUpdateDetails: nothing,
  startWithSystem: false,
  setStartWithSystem: (on) => Promise.resolve(on),
  phone: galleryPhone(PHONE_OFF, "linux"),
});

const desktopServer = {
  address: "https://j3.example.test",
  forget: () => Promise.resolve(false),
} as const;

/** The update prompt's dialog in one state, as it shows in front of the app. */
function PromptFrame({ label, view }: { label: string; view: UpdatePromptView }) {
  return (
    <Frame label={label} width={448} height={520}>
      <div className="h-full overflow-y-auto bg-surface">
        <UpdatePromptPanel view={view} />
      </div>
    </Frame>
  );
}

function UpdatesGallerySection() {
  const s = serverStatuses;
  const source = useSampleSource();
  return (
    <Section title="Updating the server and the app" stacked>
      <div className="flex flex-wrap gap-4">
        <PromptFrame label="The prompt: the server and this app" view={promptViews.desktop} />
        <PromptFrame label="The prompt in a browser" view={promptViews.browser} />
        <PromptFrame label="The prompt: only the app, in local mode" view={promptViews.appLocal} />
        <PromptFrame label="Updating: the server" view={promptViews.updatingServer} />
        <PromptFrame label="Updating: the app, after the server" view={promptViews.updatingApp} />
        <PromptFrame
          label="Updating: the app's restart waits for a save"
          view={promptViews.appWaitingForSave}
        />
        <PromptFrame label="Bots at work on the server" view={promptViews.workRunning} />
        <PromptFrame label="The server's update rolled back" view={promptViews.serverFailed} />
        <PromptFrame
          label="The server's update by itself rolled back: the dialog asks, with Try again"
          view={promptViews.stuckAutomatic}
        />
        <PromptFrame label="The server updated, the app did not" view={promptViews.appFailed} />
        <PromptFrame label="Done: the app was current" view={promptViews.done} />
      </div>
      <Labeled label="The roster's footer after Later">
        <div className="w-72 rounded-md border border-border">
          <SettingsButton
            data={source.data}
            intents={{
              ...source.intents,
              serverUpdate: serverUpdate(said(s.available)),
              updatePrompt: { entry: laterEntry, reopen: nothing, open: false },
            }}
          />
        </div>
      </Labeled>
      <Labeled label="The roster's footer after an update: a quiet line, which opens What's new">
        <div className="w-72 rounded-md border border-border">
          <SettingsButton
            data={source.data}
            intents={{
              ...source.intents,
              whatsNew: {
                view: whatsNewViews.quiet,
                open: nothing,
                openedItself: nothing,
                setOpenAfterUpdate: nothing,
              },
            }}
          />
        </div>
      </Labeled>
      <Labeled label="The roster's footer once What's new was opened: no row until the next release">
        <div className="w-72 rounded-md border border-border">
          <SettingsButton
            data={source.data}
            intents={{
              ...source.intents,
              whatsNew: {
                view: whatsNewViews.opened,
                open: nothing,
                openedItself: nothing,
                setOpenAfterUpdate: nothing,
              },
            }}
          />
        </div>
      </Labeled>
      <Labeled label="Settings → About: What's new is always there, with whether it opens by itself after an update">
        <div className="max-w-xl">
          <WhatsNew
            whatsNew={{
              view: whatsNewViews.opened,
              open: nothing,
              openedItself: nothing,
              setOpenAfterUpdate: nothing,
            }}
          />
        </div>
      </Labeled>
      <Frame
        label="What's new, as it opens by itself after an update: the release, its highlights, each area's features with their pictures, then Updating and Known limits, closed"
        width={768}
        height={900}
      >
        <div className="flex h-full flex-col bg-surface">
          <ReleaseNotesPage view={whatsNewViews.marked} onOpenAfterUpdate={nothing} />
        </div>
      </Frame>
      <Labeled label="The connection line while an update restarts the server">
        <div className="flex max-w-(--layout-text-column) flex-col gap-2">
          <ConnectionBanner
            state={{ _tag: "waiting", reason: "dropped", attempt: 3, retryAt }}
            updatingTo={SAMPLE_NEXT}
            everConnected
            onRetryNow={nothing}
          />
        </div>
      </Labeled>
      <div className="flex flex-wrap gap-4">
        <UpdatesFrame label="In a browser: up to date" server={serverUpdate(said(s.upToDate))} />
        <UpdatesFrame
          label="On the desktop: the server has an update, the app's is ready"
          server={serverUpdate(said(s.available))}
          app={appUpdate(appPhases.ready)}
          height={640}
        />
        <UpdatesFrame label="Checking the feed" server={serverUpdate(said(s.checking))} />
        <UpdatesFrame
          label="The feed could not be checked"
          server={serverUpdate(said(s.checkFailed))}
        />
        <UpdatesFrame label="Downloading" server={serverUpdate(said(s.downloading))} />
        <UpdatesFrame label="Verifying the signature" server={serverUpdate(said(s.verifying))} />
        <UpdatesFrame label="Installing" server={serverUpdate(said(s.installing))} />
        <UpdatesFrame
          label="Restarting: the server does not answer"
          server={serverUpdate(serverViews.restarting)}
        />
        <UpdatesFrame label="No answer for ten minutes" server={serverUpdate(serverViews.lost)} />
        <UpdatesFrame
          label="Done, as this device saw it end"
          server={serverUpdate(said(s.done), endedDone)}
        />
        <UpdatesFrame label="Done, a day later" server={serverUpdate(said(s.done))} />
        <UpdatesFrame
          label="Rolled back, with details"
          server={serverUpdate(said(s.rolledBack))}
          height={520}
        />
        <UpdatesFrame
          label="Failed, the rollback unfinished"
          server={serverUpdate(said(s.failed))}
          height={560}
        />
        <UpdatesFrame
          label="Cannot update from here: started by hand"
          server={serverUpdate(said(s.startedByHand))}
        />
        <UpdatesFrame
          label="Cannot update from here: inside the desktop app elsewhere"
          server={serverUpdate(said(s.desktopManaged))}
        />
        <UpdatesFrame
          label="Nightly, a newer one on offer"
          server={serverUpdate(said(s.nightly))}
        />
        <UpdatesFrame
          label="Moved to stable, waiting for a newer stable"
          server={serverUpdate(said(s.waitingForStable))}
        />
        <ChannelFrame label="Update channel" />
        <ChannelFrame
          label="Update channel: on stable while a nightly build still runs"
          waitingForStable={SAMPLE_NIGHTLY}
        />
        <UpdatesFrame
          label="A release whose signature failed"
          server={serverUpdate(said(s.refused))}
        />
        <UpdatesFrame
          label="The app: downloading"
          app={appUpdate(appPhases.downloading)}
          height={300}
        />
        <UpdatesFrame
          label="The app: checking its download's signature"
          app={appUpdate(appPhases.verifying)}
          height={300}
        />
        <UpdatesFrame
          label="The app: the download did not match"
          app={appUpdate(appPhases.verifyFailed)}
          height={300}
        />
        <UpdatesFrame
          label="The app: its restart waits for a save"
          app={appUpdate(appPhases.waitingForSave)}
          height={300}
        />
        <UpdatesFrame
          label="The app: the install failed"
          app={appUpdate(appPhases.installFailed)}
          height={300}
        />
        <UpdatesFrame
          label="The app on nightly"
          app={appUpdate(appPhases.upToDate, { current: SAMPLE_NIGHTLY, channel: "nightly" })}
          height={300}
        />
        <UpdatesFrame
          label="The app moved to stable, waiting for a newer stable"
          app={appUpdate(appPhases.upToDate, { current: SAMPLE_NIGHTLY })}
          height={300}
        />
        <UpdatesFrame
          label="Local mode: the app updates the server it runs"
          app={appUpdate(appPhases.ready)}
          local={localBots()}
          height={320}
        />
        <UpdatesFrame
          label="Local mode: the app's update of its server was rolled back"
          app={appUpdate(appPhases.upToDate, { current: "0.3.1" })}
          local={localBots(rolledBack)}
          height={360}
        />
        <UpdatesFrame
          label="A deb or Mac build: the release to download"
          app={appUpdate(appPhases.released)}
          height={300}
        />
        <UpdatesFrame
          label="The app, not updating by itself: the restart is the operator's"
          app={appUpdate(appPhases.ready, { automatic: false })}
          height={340}
        />
      </div>
      <div className="flex flex-wrap gap-4">
        <Frame label="Mismatch: the server is behind, one tap updates it" width={390} height={560}>
          <Incompatible
            server={desktopServer}
            mismatch={{ behind: "server", serverVersion: "0.3.1" }}
            serverUpdate={serverUpdate(said(s.available))}
          />
        </Frame>
        <Frame
          label="Mismatch: the server is behind, asked to check for the release"
          width={390}
          height={560}
        >
          <Incompatible
            server={desktopServer}
            mismatch={{ behind: "server", serverVersion: "0.3.1" }}
            serverUpdate={serverUpdate(said(s.upToDate), null, false)}
          />
        </Frame>
        <Frame
          label="Mismatch: the server is behind, nothing newer on its channel"
          width={390}
          height={560}
        >
          <Incompatible
            server={desktopServer}
            mismatch={{ behind: "server", serverVersion: "0.3.1" }}
            serverUpdate={serverUpdate(said(s.upToDate))}
          />
        </Frame>
        <Frame label="Mismatch: the server is behind, updating" width={390} height={560}>
          <Incompatible
            server={desktopServer}
            mismatch={{ behind: "server", serverVersion: "0.3.1" }}
            serverUpdate={serverUpdate(serverViews.restarting)}
          />
        </Frame>
        <Frame
          label="Mismatch: the server is behind and cannot update itself"
          width={390}
          height={560}
        >
          <Incompatible
            server={desktopServer}
            mismatch={{ behind: "server", serverVersion: "0.3.1" }}
            serverUpdate={serverUpdate(said(s.startedByHand))}
          />
        </Frame>
        <Frame
          label="Mismatch: the server is behind, cannot update itself, and has nothing on offer"
          width={390}
          height={560}
        >
          <Incompatible
            server={desktopServer}
            mismatch={{ behind: "server", serverVersion: "0.3.1" }}
            serverUpdate={serverUpdate(said({ ...s.startedByHand, available: null }))}
          />
        </Frame>
        <Frame label="Mismatch: the app is behind, it updates in place" width={390} height={560}>
          <Incompatible
            server={desktopServer}
            mismatch={{ behind: "client", serverVersion: "0.5.0" }}
            update={appUpdate(appPhases.ready)}
          />
        </Frame>
        <Frame label="Mismatch in a browser: a stale page" width={390} height={360}>
          <Incompatible />
        </Frame>
      </div>
    </Section>
  );
}

/**
 * Quick access as the desktop app's small window shows it, on the sample team,
 * whose bots it goes between as the live one does. Where the window is
 * see-through, a wallpaper stands in for the desktop behind its corners and
 * its shadow. "Shortcut" does what the global shortcut does.
 */
/** A picture of a window, as quick access takes one: a sample drawn for the gallery. */
const WINDOW_PICTURE = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
    <rect width="640" height="400" rx="10" fill="#f6f7f9"/>
    <rect width="640" height="40" rx="10" fill="#e3e6eb"/>
    <rect y="30" width="640" height="10" fill="#e3e6eb"/>
    <circle cx="22" cy="20" r="6" fill="#c9ced6"/><circle cx="42" cy="20" r="6" fill="#c9ced6"/>
    <rect x="80" y="12" width="360" height="16" rx="8" fill="#fff"/>
    <rect x="40" y="72" width="260" height="22" rx="4" fill="#3b4252"/>
    <rect x="40" y="112" width="540" height="10" rx="5" fill="#c9ced6"/>
    <rect x="40" y="132" width="500" height="10" rx="5" fill="#c9ced6"/>
    <rect x="40" y="152" width="420" height="10" rx="5" fill="#c9ced6"/>
    <rect x="40" y="196" width="560" height="160" rx="8" fill="#fff" stroke="#e3e6eb"/>
    <rect x="64" y="222" width="120" height="12" rx="6" fill="#7aa874"/>
    <rect x="64" y="250" width="480" height="10" rx="5" fill="#dfe3e8"/>
    <rect x="64" y="270" width="440" height="10" rx="5" fill="#dfe3e8"/>
  </svg>`,
)}`;

const GALLERY_WINDOW = { app: "Example Browser", title: "Invoice 2026-031 · Paid" } as const;

/** What the chips of a frame show, which a tap changes as quick access would. */
function useGalleryWindow(initial: WindowChipsView | null) {
  const [view, setView] = useState(initial);
  const picture = (next: PictureChip) =>
    setView((before) => (before === null ? null : { ...before, picture: next }));
  return view === null
    ? null
    : {
        view,
        intents: {
          removeWindow: () => setView(null),
          turnPictureOn: () => picture({ _tag: "on", url: WINDOW_PICTURE }),
          turnPictureOff: () => picture({ _tag: "off" }),
          allowScreen: () => picture({ _tag: "on", url: WINDOW_PICTURE }),
          notNow: () => picture({ _tag: "off" }),
        },
      };
}

function QuickAccessFrame({
  label,
  botId,
  bot,
  team: size = "sample",
  state,
  solid = false,
  window: seen = null,
  preview,
}: {
  label: string;
  /** The bot it opens on. */
  botId: BotId;
  /** That bot as the frame shows it, in place of the sample's. */
  bot?: Bot;
  /** With no other bot in the team, with one other, as many as the sample has, or with more beside them. */
  team?: "alone" | "pair" | "sample" | "many";
  /**
   * How it stands with the server: `loading` while a bot's conversation was
   * never read, `incompatible` when it runs another version.
   */
  state?: "loading" | "offline" | "incompatible";
  solid?: boolean;
  /** The window the shortcut was pressed over, as its chips start. */
  window?: WindowChipsView | null;
  preview?: "window" | "picture";
}) {
  const source = useSampleSource();
  const [shown, setShown] = useState(true);
  const [asked, setAsked] = useState(0);
  const [chosenId, setChosen] = useState(botId);
  const { t } = useI18n();
  const chips = useGalleryWindow(seen);
  const listed = listedBots(source.data.roster ?? [], null, null).map((item) =>
    bot !== undefined && item.bot.id === botId ? { ...item, bot } : item,
  );
  const bots =
    size === "alone"
      ? listed.filter((item) => item.bot.id === botId)
      : size === "pair"
        ? listed.filter((item) => item.bot.id === botId || item.bot.id === ids.wren)
        : size === "many"
          ? [...listed, ...moreBots(listed)]
          : listed;
  const chosen = bots.find((item) => item.bot.id === chosenId);
  if (only.frame !== null && only.frame !== label) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      <Frame label={label} width={solid ? 380 : 436} height={solid ? 580 : 612} replay>
        {!solid && (
          <div
            aria-hidden
            className="absolute inset-0 bg-[linear-gradient(160deg,#dfe9f7,#f3e9f5_55%,#fbeedd)] dark:bg-[radial-gradient(120%_90%_at_20%_10%,#23304f,#141824_55%,#0a0b10)]"
          />
        )}
        {chosen !== undefined && (
          <QuickAccess
            bots={bots}
            chosen={chosen}
            onChoose={setChosen}
            data={{
              ...source.data,
              ...(size === "many" ? { roster: bots } : {}),
              ...(state === "loading" ? { conversation: () => stillLoading } : {}),
              connected: state === undefined || state === "loading",
              connectionLine:
                state === "offline"
                  ? { text: t("connection.offline"), inMain: false }
                  : state === "incompatible"
                    ? { text: t("quickAccess.unreachable"), inMain: true }
                    : null,
            }}
            intents={{
              ...source.intents,
              botApps: { ...source.intents.botApps, show: nothing },
              openBotSettings: nothing,
            }}
            card={sampleCardIntents(source)}
            solid={solid}
            shown={shown}
            asked={asked}
            onOpenConversation={() => {}}
            onOpenPair={() => {}}
            onOpenRoom={() => {}}
            onClose={() => setShown(false)}
            onLeft={() => {}}
            window={
              chips === null
                ? null
                : { ...chips, ...(preview === undefined ? {} : { initialPreview: preview }) }
            }
          />
        )}
      </Frame>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setShown(!shown);
          if (!shown) setAsked(asked + 1);
        }}
      >
        Shortcut
      </Button>
    </div>
  );
}

/** The view of a conversation the device has nothing of yet. */
const stillLoading: ConversationView = {
  phase: "loading",
  answered: false,
  stale: false,
  items: [],
  hasOlder: false,
  loadingOlder: false,
};

/** More bots than the strip has room for: `bots` again, under names of their own. */
const moreBots = (bots: ReadonlyArray<BotItem>): ReadonlyArray<BotItem> =>
  bots.map((item) => ({
    ...item,
    unread: false,
    bot: {
      ...item.bot,
      id: BotId.make(`${item.bot.id}-more`),
      primary: false,
      profile: { ...item.bot.profile, name: `${item.bot.profile.name} II` },
    },
  }));

/** Quick access's head in each of the bots' colors, with the faces of others on it. */
function BotHeadsFrame({ label }: { label: string }) {
  const source = useSampleSource();
  const [writing, setWriting] = useState(false);
  const [offline, setOffline] = useState(false);
  const nowhere = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const listed = listedBots(source.data.roster ?? [], null, null);
  const bots = botColors.flatMap((color, index): ReadonlyArray<BotItem> => {
    const item = listed[index % listed.length];
    if (item === undefined) return [];
    const profile = { ...item.bot.profile, avatar: { ...item.bot.profile.avatar, color } };
    return [{ ...item, bot: { ...item.bot, id: BotId.make(`head-${color}`), profile } }];
  });
  if (only.frame !== null && only.frame !== label) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      <Frame label={label} width={414} height={1360}>
        <AvatarsAsleep value={offline}>
          <div className="grid gap-4 p-4">
            {bots.map((item, index) => (
              <div key={item.bot.id} className={cn("overflow-hidden", floats)}>
                <BotHead
                  item={item}
                  shown
                  leaving={leaving}
                  writing={writing}
                  onOpenConversation={nothing}
                  onClose={nothing}
                >
                  <div className="flex px-2 pb-2">
                    <BotStrip
                      bots={[...bots.slice(index), ...bots.slice(0, index)].slice(0, 9)}
                      roster={[]}
                      chosen={item.bot.id}
                      onChoose={nothing}
                      shown
                      within={nowhere}
                      controls=""
                      composer={nowhere}
                    />
                  </div>
                </BotHead>
              </div>
            ))}
          </div>
        </AvatarsAsleep>
      </Frame>
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" onClick={() => setWriting(!writing)}>
          Write to it
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOffline(!offline)}>
          Out of reach
        </Button>
      </div>
    </div>
  );
}

/** What quick access reads, changed in place as the app would. */
function useGalleryLookingAt(initial: LookingAtSettings): DesktopLookingAt {
  const [settings, setSettings] = useState(initial);
  const answer = (next: LookingAtSettings) => {
    setSettings(next);
    return Promise.resolve(next);
  };
  return {
    settings,
    change: (change) => answer({ ...settings, ...change }),
    askScreenAccess: () => answer({ ...settings, screen: "granted" }),
  };
}

function LookingAtFrame({ label, initial }: { label: string; initial: LookingAtSettings }) {
  const lookingAt = useGalleryLookingAt(initial);
  return (
    <Frame label={label} width={420} height={300}>
      <div className="p-4">
        <WindowReading lookingAt={lookingAt} />
      </div>
    </Frame>
  );
}

function QuickAccessSection() {
  return (
    <Section title="Quick access (desktop app)">
      <div className="flex flex-wrap gap-6">
        <QuickAccessFrame
          label="Open on a bot while it works: every bot by its face, its conversation, the composer with the cursor"
          botId={ids.scout}
        />
        <QuickAccessFrame
          label="More bots than fit: the rest behind one button, with a field to find one"
          botId={ids.atlas}
          team="many"
        />
        <QuickAccessFrame
          label="One bot alone: nobody else to turn to"
          botId={ids.scout}
          team="alone"
        />
        <QuickAccessFrame label="Two bots" botId={ids.scout} team="pair" />
        <QuickAccessFrame
          label="A conversation this device has nothing of yet: its shape, after a moment"
          botId={ids.wren}
          state="loading"
        />
        <QuickAccessFrame
          label="The server out of reach: what the device keeps, and why"
          botId={ids.wren}
          state="offline"
        />
        <QuickAccessFrame
          label="A server only the main window says what to do about: the way there"
          botId={ids.wren}
          state="incompatible"
        />
        <QuickAccessFrame
          label="A bot waiting on an approval: the card is the conversation's own"
          botId={ids.atlas}
        />
        <QuickAccessFrame
          label="A bot stopped by what only the person can fix: its head says it whole"
          botId={ids.ledger}
          bot={signedOut}
        />
        <QuickAccessFrame label="A bot at rest, with nothing said yet" botId={ids.moss} />
        <QuickAccessFrame
          label="A new bot writing its first message: the composer waits for it"
          botId={ids.moss}
          bot={speakingFirst}
        />
        <QuickAccessFrame
          label="Opened over another app: its name and window title above the composer, the picture off"
          botId={ids.moss}
          window={{ lookingAt: GALLERY_WINDOW, picture: { _tag: "off" } }}
        />
        <QuickAccessFrame
          label="The window chip tapped: what the bot gets, whole"
          botId={ids.moss}
          window={{ lookingAt: GALLERY_WINDOW, picture: { _tag: "off" } }}
          preview="window"
        />
        <QuickAccessFrame
          label="The picture turned on, tapped: what goes with the message"
          botId={ids.moss}
          window={{ lookingAt: GALLERY_WINDOW, picture: { _tag: "on", url: WINDOW_PICTURE } }}
          preview="picture"
        />
        <QuickAccessFrame
          label="Taking the picture"
          botId={ids.moss}
          window={{ lookingAt: GALLERY_WINDOW, picture: { _tag: "taking" } }}
        />
        <QuickAccessFrame
          label="No picture could be taken: a tap tries again"
          botId={ids.moss}
          window={{ lookingAt: GALLERY_WINDOW, picture: { _tag: "failed" } }}
        />
        <QuickAccessFrame
          label="macOS: the picture needs Screen Recording, asked as the operator turns it on; the title too, so the app shows alone"
          botId={ids.moss}
          window={{ lookingAt: { app: "Example Browser" }, picture: { _tag: "asking" } }}
        />
        <QuickAccessFrame
          label="Where no picture can be taken (Linux without a compositor): the app and title alone"
          botId={ids.moss}
          window={{ lookingAt: GALLERY_WINDOW, picture: { _tag: "none" } }}
        />
        <QuickAccessFrame
          label="Where the window is not see-through (Linux without a compositor): the card fills it, square"
          botId={ids.scout}
          solid
        />
        <BotHeadsFrame label="The head in every bot's color, with the others on it" />
      </div>
      <div className="mt-6 flex flex-wrap gap-4">
        <LookingAtFrame
          label="Settings: what quick access reads of the window in front, the title on and the picture off"
          initial={{ reach: "window", title: true, pictureByDefault: false, screen: "not-needed" }}
        />
        <LookingAtFrame
          label="Settings on macOS, before Screen Recording is allowed"
          initial={{ reach: "window", title: true, pictureByDefault: false, screen: "needed" }}
        />
        <LookingAtFrame
          label="Settings on Wayland, where no app sees another's window"
          initial={{ reach: "none", title: true, pictureByDefault: false, screen: "not-needed" }}
        />
      </div>
    </Section>
  );
}

/** Juniper on Telegram as the sample team has it, and the history's message it is quoted from. */
const juniperTelegram = (() => {
  const item = team.roster.find((each) => each._tag === "bot" && each.bot.id === ids.juniper);
  const summary = item?._tag === "bot" ? item.telegram : undefined;
  if (summary === undefined) throw new Error("The sample team has Juniper on Telegram.");
  const said = team.entries[`telegram:${ids.juniper}`]?.findLast(
    (entry) => entry._tag === "message" && entry.author._tag === "bot",
  );
  if (said?._tag !== "message" || !isQuotable(said)) {
    throw new Error("Juniper's Telegram conversation has a message of Juniper's.");
  }
  return { summary, said };
})();

/** Each place a bot can stand with Telegram, as the sample's status would be there. */
const telegramPlaces = (() => {
  const status = team.telegram;
  const hub = status.hub;
  const bot = status.bots[0];
  if (hub === null || bot === undefined) throw new Error("The sample team has a hub and a bot.");
  const own = { ...hub, canManageBots: false };
  return [
    ["Telegram not set up: the way to Settings", { ...status, hub: null, account: null, bots: [] }],
    [
      "Set up, the account not linked: Link Telegram, then a button that opens the link",
      { ...status, account: null, bots: [] },
    ],
    ["Linked, Juniper not there yet: the hub creates its bot", { ...status, bots: [] }],
    [
      "Linked, a hub that cannot create bots: the token of one the person made",
      { ...status, hub: own, bots: [] },
    ],
    [
      "Waiting for the person to confirm the new bot in Telegram",
      { ...status, bots: [], creating: ids.juniper },
    ],
    ["On Telegram", status],
    [
      "Token revoked, a bot the hub made: Reconnect",
      { ...status, bots: [{ ...bot, state: "token-revoked" }] },
    ],
    [
      "Token revoked, a bot the person made: a new token",
      { ...status, bots: [{ ...bot, managed: false, state: "token-revoked" }] },
    ],
    ["Blocked by the person in Telegram", { ...status, bots: [{ ...bot, blocked: true }] }],
    ["Something else reads its messages", { ...status, bots: [{ ...bot, state: "conflict" }] }],
    ["Telegram not answering", { ...status, bots: [{ ...bot, state: "unreachable" }] }],
  ] as const satisfies ReadonlyArray<readonly [string, TelegramStatus]>;
})();

/** A bot's Telegram section in its details, at one place, its actions changing the frame's status. */
function TelegramDetailsFrame({ label, initial }: { label: string; initial: TelegramStatus }) {
  const [status, setStatus] = useState(initial);
  const intents = useMemo(
    () =>
      sampleTelegramIntents(
        () => status,
        (change) => setStatus(change),
      ),
    [status],
  );
  return (
    <Labeled label={label} className="w-80">
      <div className="rounded-md border border-border p-4">
        <TelegramDetails
          bot={team.bots.juniper}
          status={status}
          intents={intents}
          onSetUp={nothing}
          onSee={nothing}
        />
      </div>
    </Labeled>
  );
}

/** Juniper's Telegram history on its own, as its pane shows it: with entries, or none yet. */
function TelegramHistoryFrame({
  label,
  summary,
  empty = false,
}: {
  label: string;
  summary: TelegramSummary;
  empty?: boolean;
}) {
  const source = useSampleSource();
  const view = source.data.conversation({ _tag: "telegram", botId: ids.juniper });
  return (
    <Frame label={label} width={420} height={640}>
      <TelegramHistory
        bot={team.bots.juniper}
        summary={summary}
        view={empty ? { ...view, items: [] } : view}
        workSteps={source.data.workSteps}
        submitting={source.data.submitting}
        intents={{
          ...timelineIntents,
          markRead: source.intents.markRead,
          loadOlder: source.intents.loadOlder,
          revealEntry: source.intents.revealEntry,
          telegram: source.intents.telegram,
        }}
        secrets={{ view: source.data.secrets, intents: source.intents.secrets }}
        onReplyInApp={nothing}
        onOpenPair={nothing}
        onOpenRoom={nothing}
        onOpenBot={nothing}
        onClose={nothing}
      />
    </Frame>
  );
}

/** A bot's panel as the Telegram Mini App shows it (decision 0136), from the sample team. */
function MiniAppFrame({
  label,
  bot,
  cards,
}: {
  label: string;
  bot: Bot;
  cards: MiniAppCardIntents;
}) {
  const waiting = (team.entries[`bot:${bot.id}`] ?? []).filter(
    (entry): entry is MiniAppCard =>
      (entry._tag === "secret-request" ||
        entry._tag === "secret-ask" ||
        entry._tag === "browser-help") &&
      entry.status === "pending",
  );
  const panel: MiniAppPanelData = {
    bot: {
      id: bot.id,
      profile: { name: bot.profile.name, title: bot.profile.title, avatar: bot.profile.avatar },
      state: bot.state,
      temperament: bot.temperament,
      moment: bot.moment,
      stoppable: bot.state._tag === "working",
      stopping: bot.stopping,
      browser: bot.browser,
    },
    waiting,
    routines: team.routines[bot.id] ?? [],
    apps: sampleBotApps.filter((app) => app.madeBy === bot.id && !app.archived),
  };
  return (
    <Frame label={label} width={390} height={760}>
      <MiniAppPanel
        panel={panel}
        stale={false}
        intents={{ stop: nothing, setRoutine: nothing, setBrowser: nothing, openApp: nothing }}
        cards={cards}
      />
    </Frame>
  );
}

function MiniAppSection() {
  const secrets = askAccessOf(useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW }));
  const cards: MiniAppCardIntents = {
    provideSecret: nothing,
    declineSecret: nothing,
    secrets: { ...secrets, view: null, sharing: false },
    declineSecretAsk: nothing,
    openBrowserHelp: nothing,
    answerBrowserHelp: nothing,
    submitting: () => false,
  };
  return (
    <Section title="Telegram Mini App">
      <div className="flex flex-wrap gap-4">
        <MiniAppFrame
          label="Scout's panel while it works: Stop, its routines, its browser and its apps"
          bot={team.bots.scout}
          cards={cards}
        />
        <MiniAppFrame
          label="Iris's panel with a key it waits on"
          bot={team.bots.iris}
          cards={cards}
        />
      </div>
    </Section>
  );
}

function TelegramSection() {
  const juniper = { _tag: "bot", botId: ids.juniper } as const;
  const { summary, said } = juniperTelegram;
  const quiet: TelegramSummary = { ...summary, waiting: false };
  const buttonStates: ReadonlyArray<readonly [string, TelegramSummary]> = [
    ["quiet", quiet],
    ["unread", { ...quiet, unread: true }],
    ["live", { ...quiet, live: true }],
    ["waiting", summary],
    ["stopped", { ...quiet, state: "token-revoked" }],
  ];
  return (
    <>
      <Section title="Telegram">
        <Labeled label="The header's button: its dot for what is there, the waiting color for a card waiting; icon only on a phone">
          <div className="flex flex-wrap items-center gap-3">
            {buttonStates.map(([state, shown]) => (
              <TelegramButton
                key={state}
                name="Juniper"
                summary={shown}
                open={false}
                onToggle={nothing}
              />
            ))}
            {/* A phone's width, where the button is its icon. */}
            <div className="flex w-24 items-center gap-1 @container">
              <TelegramButton name="Juniper" summary={summary} open={false} onToggle={nothing} />
              <TelegramButton name="Juniper" summary={quiet} open onToggle={nothing} />
            </div>
          </div>
        </Labeled>
        <Labeled label="A reply brought over from Telegram, in Juniper's conversation in the app">
          <MessageBubble
            message={{
              ...said,
              author: { _tag: "operator" },
              text: "Should I take two?",
              quotes: [replyInApp(said)],
            }}
            position="single"
            onOpenAttachment={nothing}
            onRetry={nothing}
          />
        </Labeled>
        <div className="flex flex-wrap gap-4">
          {telegramPlaces.map(([label, status]) => (
            <TelegramDetailsFrame key={label} label={label} initial={status} />
          ))}
        </div>
        <div className="flex flex-wrap gap-4">
          <TelegramHistoryFrame
            label="The history: read only, a question still waiting there, and a stretch the server did not read"
            summary={summary}
          />
          <TelegramHistoryFrame label="Nothing said there yet" summary={quiet} empty />
          <TelegramHistoryFrame
            label="Its token revoked: the history stays readable"
            summary={{ ...quiet, state: "token-revoked" }}
          />
          <TelegramHistoryFrame
            label="Blocked by the person in Telegram"
            summary={{ ...quiet, blocked: true }}
          />
        </div>
        <SettingsFrame
          label="Settings → Telegram"
          wide
          at={{ page: "telegram", sub: null }}
          height={760}
        />
        <SettingsFrame
          label="Settings → Telegram on a phone"
          wide={false}
          at={{ page: "telegram", sub: null }}
          height={760}
        />
      </Section>
      <Section title="Telegram in the shell" stacked>
        <Frame
          label="Desktop, 1280 px: Juniper's Telegram history beside its conversation; Reply in app puts a message in the conversation's composer"
          width={1280}
          height={760}
        >
          <ShellFrame initial={juniper} telegram />
        </Frame>
        <div className="flex flex-wrap gap-6">
          <Frame
            label="Tablet, 900 px: the Telegram button opens the history over the conversation"
            width={900}
            height={640}
          >
            {/* Closed at first: a dialog open on load would hold the whole gallery's focus. */}
            <ShellFrame initial={juniper} />
          </Frame>
          <Frame
            label="Phone: the Telegram button is its icon alone; the history takes the screen"
            width={390}
            height={760}
          >
            <ShellFrame initial={juniper} />
          </Frame>
        </div>
      </Section>
    </>
  );
}

/** A tab whose computer disconnected, for the person to open here. */
const leftOnComputer = { kind: "parked", opens: "asked", device: SAMPLE_COMPUTER.id } as const;
/** A tab the server's browser had no room for when the person asked. */
const notOpened = { kind: "parked", opens: "asked", problem: "browser-full" } as const;

/** A whole shell in a frame, with its own selection and its own copy of the sample team. */
function ShellFrame({
  initial,
  initialPair = null,
  initialApps = null,
  details = false,
  telegram = false,
  browser = false,
  sharedBrowser = false,
  pausedTab,
  firstRun = false,
  engine,
}: {
  initial: RosterItemKey | null;
  /** A teammate conversation shown in place of a conversation. */
  initialPair?: PairBotIds | null;
  /** The Apps screen shown in place of a conversation. */
  initialApps?: AppsPlace | null;
  details?: boolean;
  /** The bot's Telegram conversation's history open. */
  telegram?: boolean;
  /** The bot's browser open on its front tab. */
  browser?: boolean;
  /** The server shares its tabs, so every tab is listed and the person may open and close them. */
  sharedBrowser?: boolean;
  /** Scout's tab is open in no browser. */
  pausedTab?: Extract<BrowserTabWhere, { readonly kind: "parked" }>;
  firstRun?: boolean;
  engine?: EngineStatus;
}) {
  const source = useSampleSource(
    engine === undefined
      ? { firstRun, sharedBrowser, pausedTab }
      : { firstRun, sharedBrowser, pausedTab, engine },
  );
  const [selected, setSelected] = useState(initial);
  const [pair, setPair] = useState<{ botIds: PairBotIds; at: EntryId | null } | null>(
    initialPair === null ? null : { botIds: initialPair, at: null },
  );
  const [apps, setApps] = useState(initialApps);
  const openPair = (botIds: PairBotIds, at: EntryId | null) => {
    setSelected(null);
    setApps(null);
    setPair({ botIds, at });
  };
  const showApps = (place: AppsPlace) => {
    setSelected(null);
    setPair(null);
    setApps(place);
  };
  const [detailsOpen, setDetailsOpen] = useState(details);
  const [detailsPage, setDetailsPage] = useState<BotDetailsPage>("main");
  const [telegramOpen, setTelegramOpen] = useState(telegram);
  const [browserTarget, setBrowserTarget] = useState<BrowserTabRef | "front" | null>(
    browser ? "front" : null,
  );
  const [at, setAt] = useState<EntryId | null>(null);
  return (
    // One app, one memory of a sign-in asked for: the first run's carries into the conversation.
    <AiSessionProvider>
      <Shell
        data={source.data}
        intents={source.intents}
        browser={source.browser}
        keyboard={false}
        navigation={{
          selected,
          detailsOpen: detailsOpen && selected !== null,
          select: (key) => {
            setSelected(key);
            setPair(null);
            setApps(null);
            setBrowserTarget(null);
            setTelegramOpen(false);
            setAt(null);
          },
          detailsPage,
          setDetailsOpen: (open) => {
            setDetailsOpen(open);
            setDetailsPage("main");
            if (open) {
              setBrowserTarget(null);
              setTelegramOpen(false);
            }
          },
          showDetailsPage: (page) => {
            setDetailsOpen(true);
            setDetailsPage(page);
            setBrowserTarget(null);
            setTelegramOpen(false);
          },
          telegramOpen: telegramOpen && selected?._tag === "bot",
          setTelegramOpen: (open) => {
            setTelegramOpen(open);
            if (open) {
              setBrowserTarget(null);
              setDetailsOpen(false);
            }
          },
          browser: browserTarget,
          keepBrowser: setBrowserTarget,
          setBrowser: (target) => {
            setBrowserTarget(target);
            if (target !== null) {
              setDetailsOpen(false);
              setTelegramOpen(false);
            }
          },
          openBrowserOf: (botId, tab) => {
            setSelected({ _tag: "bot", botId });
            setPair(null);
            setApps(null);
            setDetailsOpen(false);
            setTelegramOpen(false);
            setBrowserTarget(tab);
          },
          rowLink: (item) =>
            rowButton(() => {
              setSelected(rowKey(item));
              setPair(null);
              setApps(null);
            }),
          at,
          openMessage: (target, entryId) => {
            setSelected(
              target._tag === "room"
                ? { _tag: "room", roomId: target.roomId }
                : { _tag: "bot", botId: target.botId },
            );
            setPair(null);
            setApps(null);
            setDetailsOpen(false);
            setBrowserTarget(null);
            setTelegramOpen(target._tag === "telegram");
            setAt(entryId);
          },
          pair,
          openPair,
          pairLink: (botIds) => rowButton(() => openPair(botIds, null)),
          apps,
          showApps,
          appsLink: (place) => rowButton(() => showApps(place)),
        }}
      />
    </AiSessionProvider>
  );
}

/** The bot on each of `onTabs`, as the badge on the tab's icon shows it. */
const samplePresence = (onTabs: ReadonlyMap<BrowserTabRef, TabFace>): BarPresence => ({
  face: (ref) => onTabs.get(ref) ?? null,
  faces: (ref) => {
    const face = onTabs.get(ref);
    return face === undefined ? [] : [face];
  },
  names: () => [],
  hold: (ref) => {
    const face = onTabs.get(ref);
    return face === undefined
      ? null
      : { line: { _tag: "on-it", bots: [face.botId] }, onWait: nothing, onGiveBack: nothing };
  },
});

/**
 * The desktop app's own browser, as `state` is, its page in front drawn.
 * `menu`: a menu open over a tab; `logins`: the person's logins.
 */
function DesktopBrowserFrame({
  state,
  onTabs,
  menu,
  logins,
  extensions: held,
}: {
  readonly state: DesktopBrowserState;
  /** The bot on each tab, whose badge is on its icon. */
  readonly onTabs?: ReadonlyMap<BrowserTabRef, TabFace>;
  readonly menu?: BrowserContextMenu;
  readonly logins?: BrowserLogins;
  /** The extensions the browser runs, none by default. */
  readonly extensions?: DesktopExtensions;
}) {
  const [bridge] = useState(() => sampleDesktopBrowser(state, menu));
  const [extensions] = useState(() => sampleDesktopExtensions(held));
  const [bookmarks] = useState(() => sampleBookmarks(ids.scout));
  // Clearing a site's data from its info or the site settings, answered at once.
  const [source] = useState(() => sampleBrowser([]));
  return (
    <BrowserProvider source={source}>
      <DesktopBrowser
        bridge={bridge}
        extensions={extensions}
        bookmarks={bookmarks}
        readingList={source.readingList}
        tabGroups={source.tabGroups}
        presence={onTabs === undefined ? undefined : samplePresence(onTabs)}
        logins={logins}
        held
        onSignIns={nothing}
      />
    </BrowserProvider>
  );
}

/** Two extensions the browser runs, as the extensions page lists them: fictional, with no icon. */
const sampleExtensionsPage: DesktopExtensions = (() => {
  const extension = (
    id: string,
    name: string,
    description: string,
    source: DesktopExtension["source"],
  ): DesktopExtension => ({
    id: BrowserExtensionId.make(id),
    name,
    version: "2.4.1",
    description,
    source,
    on: true,
    running: true,
    failed: null,
    pinned: true,
    icon: null,
    options: true,
    permissions: ["storage", "tabs"],
    hosts: ["<all_urls>"],
    missing: [],
    onServer: [],
    button: true,
    errors: 0,
    commands: [],
    siteAccess: { _tag: "all" },
    siteAccessFixed: false,
  });
  return {
    unavailable: null,
    extensions: [
      extension(
        "kgcnbmplodafpbbhmhnhcjnaphhdaeoh",
        "Reading Ruler",
        "A line under the sentence you read.",
        { _tag: "store", withdrawn: null, update: null },
      ),
      extension(
        "bmhcfdmpjolkkfonaeijdpiaahdcekfn",
        "Page Tint",
        "Tints every page a little warmer at night.",
        { _tag: "unpacked", path: "/home/ana/extensions/page-tint" },
      ),
    ],
    blockedSites: [],
    review: null,
    adding: null,
  };
})();

/** A link's menu, as the app opens it at the person's right-click on the page in front. */
function PageMenuFrame() {
  const { t } = useI18n();
  const item = (label: string) => ({ _tag: "item", label, enabled: true }) as const;
  return (
    <DesktopBrowserFrame
      state={desktopBrowserAt([sampleDesktopTab("orders")])}
      menu={{
        id: "menu-gallery",
        tab: sampleTabRef("orders"),
        at: { x: 220, y: 230 },
        fills: false,
        rows: [
          item(t("desktopBrowser.inPage.openLink")),
          item(t("desktopBrowser.inPage.openLinkWindow")),
          item(t("desktopBrowser.inPage.openLinkPrivate")),
          { _tag: "separator" },
          item(t("desktopBrowser.inPage.saveLinkAs")),
          item(t("desktopBrowser.inPage.copyLink")),
          item(t("desktopBrowser.inPage.askLink", { name: "Scout" })),
        ],
      }}
    />
  );
}

/** The offer to save the login just sent on the bakery's page: a new one, or a new password. */
function LoginOfferFrame({ found }: { readonly found: "new" | "changed" }) {
  const secrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const [logins] = useState((): BrowserLogins => ({
    saved: [],
    match: () => Promise.resolve({ _tag: "done", value: found }),
    save: secrets.intents.saveFromTab,
    accounts: secrets.intents.accountsForTab,
    fill: secrets.intents.fillTab,
    signIn: secrets.intents.signInTab,
    checkLeak: null,
  }));
  return (
    <DesktopBrowserFrame
      logins={logins}
      state={desktopBrowserAt([
        sampleDesktopTab("orders", {
          loginOffer: {
            id: BrowserLoginOffer.make(`offer-${found}`),
            origin: "https://bakery.example",
            username: "sam@bakery.example",
          },
        }),
      ])}
    />
  );
}

/**
 * A site asks for a user name and password over HTTP: over HTTPS with a
 * login of the person's saved for it, or over plain HTTP, whose connection
 * is not private.
 */
function SiteSignInFrame({ secure }: { readonly secure: boolean }) {
  const secrets = useSampleSecrets({ state: "ready", now: () => SAMPLE_NOW });
  const origin = secure ? "https://files.bakery.example" : "http://printer.bakery.example";
  const [logins] = useState((): BrowserLogins => {
    const at = SAMPLE_NOW;
    const saved: ReadonlyArray<Secret> = secure
      ? [
          {
            id: SecretId.make("sec_samplefileshare00001"),
            name: SecretName.make("bakery-file-share"),
            kind: {
              _tag: "login",
              origins: [SiteOrigin.make("https://files.bakery.example")],
              hasTotp: false,
            },
            access: { _tag: "bots", botIds: [] },
            forYou: true,
            createdAt: at,
            updatedAt: at,
            lastUse: null,
            lastReveal: null,
          },
        ]
      : [];
    return {
      saved,
      match: secrets.intents.matchOffer,
      save: secrets.intents.saveFromTab,
      accounts: secrets.intents.accountsForTab,
      fill: secrets.intents.fillTab,
      signIn: secrets.intents.signInTab,
      checkLeak: null,
    };
  });
  return (
    <DesktopBrowserFrame
      logins={logins}
      state={desktopBrowserAt([
        sampleDesktopTab("orders", {
          signIn: { _tag: "site", id: `sign-in-${String(secure)}`, origin },
        }),
      ])}
    />
  );
}

/** The gallery's browser with `tabs`, the first in front unless `front` names another, in a window of `kind`. */
const desktopBrowserAt = (
  tabs: ReadonlyArray<DesktopBrowserTab>,
  {
    front = tabs[0]?.ref ?? null,
    kind = "shared",
    groups = [],
    popup = false,
    ...rest
  }: Partial<Omit<DesktopBrowserState, "tabs" | "windows" | "here">> & {
    readonly front?: BrowserTabRef | null;
    readonly kind?: BrowserWindowKind;
    /** The window's groups of tabs. */
    readonly groups?: ReadonlyArray<DesktopTabGroup>;
    /** The window is one a page opened at a size of its own. */
    readonly popup?: boolean;
  } = {},
): DesktopBrowserState => {
  const state = sampleBrowserState(tabs, front, rest, kind);
  return { ...state, windows: state.windows.map((window) => ({ ...window, groups, popup })) };
};

/** A group of tabs in the gallery's window. */
const sampleGroup = (
  id: string,
  title: string,
  color: DesktopTabGroup["color"],
  collapsed = false,
): DesktopTabGroup => ({ id: TabGroupId.make(id), title, color, collapsed, saved: null });

/**
 * The person's tabs and their bots', in groups: the person's "Kitchen reno"
 * and a group with no name; Scout's "Stand mixers", Scout acting on the tab
 * in front; Iris's "Lisbon flights", Iris waiting for the person; and the
 * person's "Taxes 2026", with Wren on one of its tabs. `collapsed` names the
 * groups drawn collapsed.
 */
const groupedTabs = (collapsed: ReadonlyArray<string> = []) => {
  const group = (id: string, title: string, color: DesktopTabGroup["color"]) =>
    sampleGroup(id, title, color, collapsed.includes(id));
  const reno = group("reno", "Kitchen reno", "teal");
  const mixers = group("mixers", "Stand mixers", "tangerine");
  const flights = group("flights", "Lisbon flights", "sky");
  const taxes = group("taxes", "Taxes 2026", "honey");
  const loose = group("loose", "", "lime");
  const tab = (name: string, title: string, url: string, inGroup: DesktopTabGroup | null) =>
    sampleDesktopTab(name, { title, url, group: inGroup?.id ?? null });
  return {
    groups: [reno, mixers, flights, taxes, loose],
    tabs: [
      sampleDesktopTab("mail", {
        url: "https://mail.example/inbox",
        title: "Inbox · Mail",
        pinned: true,
      }),
      tab("reno-1", "Cabinet ideas · Home Board", "https://homeboard.example/cabinets", reno),
      tab("reno-2", "Backsplash · Tile Depot", "https://tiles.example/backsplash", reno),
      tab("mixers-1", "KitchenPro 5 qt · Appliance Hub", "https://appliances.example/kp5", mixers),
      tab("mixers-2", "Best stand mixers · Reviews", "https://reviews.example/mixers", mixers),
      tab("flights-1", "LIS round trip · SkyFares", "https://flights.example/lis", flights),
      tab("flights-2", "Alfama guesthouse · Stays", "https://stays.example/alfama", flights),
      tab("taxes-1", "Deductions · Revenue Service", "https://tax.example/deductions", taxes),
      tab("taxes-2", "Receipts · Drive", "https://drive.example/receipts", taxes),
      tab("loose-1", "Weather · This week", "https://weather.example/", loose),
    ],
    onTabs: new Map<BrowserTabRef, TabFace>([
      [sampleTabRef("mixers-1"), { botId: ids.scout, light: "acting" }],
      [sampleTabRef("mixers-2"), { botId: ids.scout, light: "still" }],
      [sampleTabRef("flights-1"), { botId: ids.iris, light: "waiting" }],
      [sampleTabRef("taxes-2"), { botId: ids.wren, light: "still" }],
    ]),
  };
};

/** The gallery's browser with `groupedTabs`, the tab Scout acts on in front. */
function GroupedBrowserFrame({ collapsed }: { readonly collapsed?: ReadonlyArray<string> }) {
  const { groups, tabs, onTabs } = groupedTabs(collapsed);
  return (
    <DesktopBrowserFrame
      state={desktopBrowserAt(tabs, { front: sampleTabRef("mixers-1"), groups })}
      onTabs={onTabs}
    />
  );
}

/**
 * `groupedTabs` as a phone lists them: each tab as the server shares it, its
 * group's name and color with it, and Iris waiting for the person. Lisbon
 * flights has three more tabs, so its card counts them.
 */
const phoneGroupedTabs = (): ReadonlyArray<ViewerTab> => {
  const { groups, tabs, onTabs } = groupedTabs();
  const extra = ["metro", "museums", "fado"].map((name) =>
    sampleDesktopTab(`flights-${name}`, {
      title: `${name} · Lisbon guide`,
      url: `https://${name}.example/`,
      group: "flights",
    }),
  );
  const flightsAt = tabs.findIndex((tab) => tab.ref === sampleTabRef("flights-2"));
  return [...tabs.slice(0, flightsAt + 1), ...extra, ...tabs.slice(flightsAt + 1)].map((tab) => {
    const group = groups.find((each) => each.id === tab.group);
    const face = onTabs.get(tab.ref);
    return {
      ref: tab.ref,
      url: tab.url,
      title: tab.title,
      loading: false,
      where: { kind: "server" },
      onIt: face === undefined ? [] : [face.botId],
      acting: face?.light === "acting" ? face.botId : null,
      holder: face?.light === "acting" ? { _tag: "bot", botId: face.botId } : { _tag: "nobody" },
      private: false,
      icon: null,
      group: group === undefined ? null : { id: group.id, title: group.title, color: group.color },
    };
  });
};

/** The phone's tabs sheet, drawn in place over a frame of a phone's width. */
function PhoneTabsFrame({
  label,
  title,
  cards,
  opened = false,
}: {
  readonly label: string;
  readonly title: string;
  readonly cards: ReadonlyArray<TabGridCard>;
  /** A group is opened: ‹ before its name goes back to every tab. */
  readonly opened?: boolean;
}) {
  const [browser] = useState(() => sampleBrowser([]));
  return (
    <Frame label={label} width={390} height={opened ? 420 : 900}>
      <BrowserProvider source={browser}>
        <div className="h-full overflow-hidden bg-scrim pt-6">
          <div className="h-full rounded-t-sheet border border-b-0 border-border bg-surface px-4">
            <p className="flex min-h-14 items-center gap-2 pt-2 text-base font-semibold">
              {opened && <Icon icon={ChevronLeftIcon} className="text-muted-foreground" />}
              {title}
            </p>
            <TabGridList
              cards={cards}
              open={false}
              shown={sampleTabRef("mixers-1")}
              canClose
              waitsForPerson={new Set([ids.iris])}
              onShow={nothing}
              onCloseTab={nothing}
              onOpenGroup={nothing}
            />
          </div>
        </div>
      </BrowserProvider>
    </Frame>
  );
}

/** A phone's tabs with groups: a card for each group, and one group opened. */
function PhoneTabGroupsSamples() {
  const cards = tabGridOf(phoneGroupedTabs());
  const mixers = cards.find(
    (card): card is Extract<TabGridCard, { readonly kind: "group" }> =>
      card.kind === "group" && card.group.id === "mixers",
  );
  return (
    <div className="flex flex-wrap gap-4">
      <PhoneTabsFrame
        label="A phone's tabs with groups: each group one card of its tabs' icons, each with the badge of a bot on it, over its chip and its count; Lisbon flights shows three and +2. The shown tab's group is edged"
        title="13 tabs"
        cards={cards}
      />
      {mixers !== undefined && (
        <PhoneTabsFrame
          label="A group opened, Stand mixers: its tabs alone, ‹ going back to them all"
          title={mixers.group.title}
          cards={mixers.tabs.map((tab) => ({ kind: "tab", tab }))}
          opened
        />
      )}
    </div>
  );
}

function DesktopBrowserSection() {
  return (
    <Section title="Desktop browser" stacked>
      <div className="flex flex-col gap-6">
        <Frame
          label="Two tabs, the page in front, an article, with reader mode in its address, and a download coming in"
          width={640}
          height={520}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt(
              [
                sampleDesktopTab("orders", { reader: "available" }),
                sampleDesktopTab("news", {
                  url: "https://news.example/today",
                  title: "Neighborhood News",
                }),
              ],
              {
                downloads: [
                  {
                    id: "receipt",
                    name: "order-receipt.pdf",
                    url: "https://orders.example/receipt.pdf",
                    received: 48_200,
                    total: 48_200,
                    speed: 0,
                    state: "completed",
                    danger: null,
                    resumable: false,
                    by: "person",
                    tab: sampleTabRef("orders"),
                    at: 0,
                    inDownloads: true,
                  },
                  {
                    id: "menu",
                    name: "saturday-menu.pdf",
                    url: "https://orders.example/menu.pdf",
                    received: 310_000,
                    total: 820_000,
                    speed: 120_000,
                    state: "progressing",
                    danger: null,
                    resumable: false,
                    by: "bot",
                    tab: sampleTabRef("orders"),
                    at: 0,
                    inDownloads: false,
                  },
                  {
                    id: "setup",
                    name: "order-tracker-setup.exe",
                    url: "https://orders.example/setup.exe",
                    received: 0,
                    total: 2_400_000,
                    speed: 0,
                    state: "paused",
                    danger: "file",
                    resumable: false,
                    by: "person",
                    tab: sampleTabRef("orders"),
                    at: 0,
                    inDownloads: true,
                  },
                ],
              },
            )}
          />
        </Frame>
        <Frame
          label="Bots on its tabs: the badge of the bot on each on its icon, amber while it waits for the person, and Wait for me at the end of the address of a tab a bot is on. In the page itself each bot's pointer shows as in a view of the tab"
          width={640}
          height={520}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt([
              sampleDesktopTab("orders"),
              sampleDesktopTab("tickets", {
                url: "https://tickets.example/",
                title: "City Tickets",
              }),
            ])}
            onTabs={
              new Map<BrowserTabRef, TabFace>([
                [sampleTabRef("orders"), { botId: ids.scout, light: "waiting" }],
                [sampleTabRef("tickets"), { botId: ids.wren, light: "acting" }],
              ])
            }
          />
        </Frame>
        <Frame
          label="Groups of tabs: each chip a dot of its color and its name, over a line under its tabs. A group a bot is on shows the bot's face in place of the dot, lit as on its tabs: Scout acting, Iris waiting for the person (amber), Wren on a tab of the person's own group"
          width={1280}
          height={160}
        >
          <GroupedBrowserFrame />
        </Frame>
        <Frame
          label="Groups collapsed: the person's, Iris's and the unnamed one, each its chip alone over a short line"
          width={1280}
          height={160}
        >
          <GroupedBrowserFrame collapsed={["reno", "flights", "loose"]} />
        </Frame>
        <Frame
          label="Protected video this computer cannot play: the icon that opens the page in Chrome"
          width={1100}
          height={640}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt([
              sampleDesktopTab("films", {
                url: "https://films.example/watch/harbor-lights",
                title: "Harbor Lights · Films",
                otherBrowser: "chrome",
              }),
            ])}
          />
        </Frame>
        <Frame
          label="Pop-ups the page was not let open: the icon that lists them, at the end of the address"
          width={1100}
          height={640}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt([
              sampleDesktopTab("deals", {
                url: "https://deals.example/today",
                title: "Today’s deals",
                site: {
                  origin: "https://deals.example",
                  site: "deals.example",
                  rules: [],
                  apps: [],
                },
                blockedPopups: [
                  { id: "popup_1", url: "https://prize.example/you-won?from=deals" },
                  { id: "popup_2", url: "https://deals.example/newsletter" },
                ],
              }),
            ])}
          />
        </Frame>
        <Frame
          label="A window a page opened at a size of its own, as a sign-in: its site and address, with no tabs"
          width={500}
          height={560}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt(
              [
                sampleDesktopTab("signin", {
                  url: "https://accounts.example/sign-in?for=bakery",
                  title: "Sign in",
                  canGoBack: false,
                }),
              ],
              { popup: true },
            )}
          />
        </Frame>
        <Frame
          label="A narrow window a page opened, at a site with no secure connection: the mark alone, for the address to have the room"
          width={240}
          height={320}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt(
              [
                sampleDesktopTab("signin", {
                  url: "http://old-accounts.example/sign-in",
                  title: "Sign in",
                  canGoBack: false,
                }),
              ],
              { popup: true },
            )}
          />
        </Frame>
        <Frame label="Tabs at the top, the page zoomed to 125 %" width={1100} height={640}>
          <DesktopBrowserFrame
            state={desktopBrowserAt(
              [
                sampleDesktopTab("orders", { zoom: 125 }),
                sampleDesktopTab("tickets", {
                  url: "https://tickets.example/",
                  title: "City Tickets",
                }),
                sampleDesktopTab("mail", {
                  url: "https://mail.example/inbox",
                  title: "Inbox · Mail",
                }),
              ],
              {
                closed: [
                  {
                    _tag: "tab",
                    id: "closed_weather",
                    tab: {
                      url: "https://weather.example/",
                      title: "Weather · This week",
                      icon: null,
                      internal: null,
                    },
                  },
                  {
                    _tag: "group",
                    id: "closed_trip",
                    title: "Trip",
                    color: "teal",
                    tabs: [
                      {
                        url: "https://flights.example/",
                        title: "Flights",
                        icon: null,
                        internal: null,
                      },
                      {
                        url: "https://hotels.example/",
                        title: "Hotels",
                        icon: null,
                        internal: null,
                      },
                    ],
                  },
                  {
                    _tag: "window",
                    id: "closed_window",
                    tabs: [
                      { url: "https://news.example/", title: "News", icon: null, internal: null },
                    ],
                  },
                ],
              },
            )}
          />
        </Frame>
        <Frame
          label="Many tabs: the pinned first, as their icons; one plays sound and one is muted, so the bar has the media button; the others share the width down to their icons, and then the strip scrolls"
          width={700}
          height={240}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt([
              sampleDesktopTab("mail", {
                url: "https://mail.example/inbox",
                title: "Inbox · Mail",
                pinned: true,
              }),
              sampleDesktopTab("radio", {
                url: "https://radio.example/live",
                title: "Live · Corner Radio",
                pinned: true,
                audible: true,
                media: {
                  playing: true,
                  video: false,
                  title: "Morning show",
                  artist: "Corner Radio",
                  artwork: null,
                  position: null,
                },
              }),
              sampleDesktopTab("orders"),
              sampleDesktopTab("video", {
                url: "https://videos.example/watch",
                title: "Bread at home · Videos",
                audible: true,
                muted: true,
                media: {
                  playing: true,
                  video: true,
                  title: "",
                  artist: "",
                  artwork: null,
                  position: { time: 312, duration: 1104, rate: 0, at: 0 },
                },
              }),
              ...[
                "news",
                "tickets",
                "weather",
                "maps",
                "recipes",
                "market",
                "library",
                "parks",
              ].map((site) =>
                sampleDesktopTab(site, {
                  url: `https://${site}.example/`,
                  title: `${site.charAt(0).toUpperCase()}${site.slice(1)} · Example`,
                }),
              ),
            ])}
          />
        </Frame>
        <div className="flex flex-wrap gap-6">
          <Frame label="A new tab, the sites used most" width={480} height={520}>
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("new", { url: "", title: "", canGoBack: false }),
              ])}
            />
          </Frame>
          <Frame
            label="A private window's new tab, dark in the stock theme, its mark before the menu"
            width={640}
            height={520}
          >
            {/* The app draws a private window dark whatever the person's theme (decision 0169). */}
            <div className="dark h-full bg-background text-foreground">
              <DesktopBrowserFrame
                state={desktopBrowserAt(
                  [
                    sampleDesktopTab("private", {
                      url: "",
                      title: "",
                      canGoBack: false,
                      private: true,
                    }),
                  ],
                  { kind: "private" },
                )}
              />
            </div>
          </Frame>
          <Frame
            label="A page that did not open: its cause in everyday words, Chromium's error under Details"
            width={480}
            height={520}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("failed", {
                  url: "https://bakery.example/orders",
                  failed: {
                    url: "https://bakery.example/orders",
                    code: -105,
                    error: "ERR_NAME_NOT_RESOLVED",
                    proceed: null,
                    unsecured: false,
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A site with no secure connection: what that means, the way back, and the way on, kept for the site"
            width={480}
            height={520}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("unsecured", {
                  url: "http://oldclub.example/",
                  failed: {
                    url: "http://oldclub.example/",
                    code: -20,
                    error: "ERR_BLOCKED_BY_CLIENT",
                    proceed: null,
                    unsecured: true,
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A certificate this browser cannot trust: Not secure, the way back, and Advanced, which offers the way past it"
            width={480}
            height={520}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("untrusted", {
                  url: "https://tickets.example/",
                  failed: {
                    url: "https://tickets.example/",
                    code: -202,
                    error: "ERR_CERT_AUTHORITY_INVALID",
                    proceed: "offered",
                    unsecured: false,
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A site the person went past a certificate error for: Not secure in red"
            width={480}
            height={520}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("unsafe", {
                  url: "https://tickets.example/",
                  title: "Tickets",
                  unsafe: true,
                }),
              ])}
            />
          </Frame>
          <Frame
            label="Leaving a page with work not saved: asked over the page alone, the tabs and the toolbar in reach"
            width={480}
            height={520}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("draft", {
                  url: "https://forum.example/new-topic",
                  title: "New topic · Forum",
                  dialog: {
                    id: "leave",
                    kind: "leave",
                    site: "forum.example",
                    embedded: false,
                    message: "",
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A page's own question, under the name of the site that asks"
            width={480}
            height={520}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("draft", {
                  url: "https://forum.example/new-topic",
                  title: "New topic · Forum",
                  dialog: {
                    id: "confirm",
                    kind: "confirm",
                    site: "forum.example",
                    embedded: false,
                    message: "Delete this topic and its 14 replies?",
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A page's message where the page has little height: it scrolls, and its answer stays in sight"
            width={480}
            height={330}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("draft", {
                  url: "https://forum.example/new-topic",
                  title: "New topic · Forum",
                  dialog: {
                    id: "alert",
                    kind: "alert",
                    site: "",
                    embedded: true,
                    message: Array(12).fill("Your session ends soon. Save your work.").join(" "),
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A page on its way: its address at once, with its port, the line under the bar, and a plain http site Not secure"
            width={480}
            height={520}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("loading", {
                  loading: true,
                  pending: "http://news.example:8080/today",
                }),
              ])}
            />
          </Frame>
        </div>
        <Frame
          label="The bookmark manager in a tab of its own, Ctrl+Shift+O: the folders, then what the bar holds, dragged to sort; a bot's own folder sits under the other bookmarks. The bookmarks bar under the toolbar, a folder as a menu"
          width={1100}
          height={600}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt(
              [
                sampleDesktopTab("orders"),
                sampleDesktopTab("bookmarks", { url: "", title: "", internal: "bookmarks" }),
              ],
              { front: sampleTabRef("bookmarks") },
            )}
          />
        </Frame>
        <Frame
          label="The history page, Ctrl+H: by day, searched by a word of a title or an address; each visit's menu removes it, or every visit to its site; Clear browsing data clears a span of the history and the cache, and the sign-ins stay"
          width={1100}
          height={600}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt([
              sampleDesktopTab("history", { url: "", title: "", internal: "history" }),
            ])}
          />
        </Frame>
        <Frame
          label="A site asks for the camera and the microphone: the strip under the toolbar, the page moved down for it; the other tab's red dot says its page uses the microphone; the sliders at the start of the address open the site's info"
          width={640}
          height={420}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt([
              sampleDesktopTab("call", {
                url: "https://meet.example/room/saturday",
                title: "Saturday orders · Meet",
                asking: {
                  id: "ask-call",
                  origin: "https://meet.example",
                  ask: { _tag: "use", permissions: ["camera", "microphone"] },
                },
                site: { origin: "https://meet.example", site: "meet.example", rules: [], apps: [] },
              }),
              sampleDesktopTab("radio", {
                url: "https://radio.example/live",
                title: "Neighborhood Radio",
                using: ["microphone"],
              }),
            ])}
          />
        </Frame>
        <Frame
          label="A slides site asks to manage windows on all the person's displays, to show the slides on one and the notes on another: the same strip, in a sentence of its own"
          width={640}
          height={260}
        >
          <DesktopBrowserFrame
            state={desktopBrowserAt([
              sampleDesktopTab("slides", {
                url: "https://slides.example/deck/spring",
                title: "Spring menu · Slides",
                asking: {
                  id: "ask-windows",
                  origin: "https://slides.example",
                  ask: { _tag: "use", permissions: ["windows"] },
                },
                site: {
                  origin: "https://slides.example",
                  site: "slides.example",
                  rules: [],
                  apps: [],
                },
              }),
            ])}
          />
        </Frame>
        <Frame
          label="The page's menu, at the person's right-click on a link: the app draws it in its own look, over a still of the page, and the app does what the row picked says"
          width={640}
          height={460}
        >
          <PageMenuFrame />
        </Frame>
        <div className="flex flex-wrap gap-6">
          <Frame
            label="After the person signs in: the strip offers to save the login, Not now and Save at its end"
            width={640}
            height={220}
          >
            <LoginOfferFrame found="new" />
          </Frame>
          <Frame
            label="A new password for a saved login: the strip offers to update it"
            width={640}
            height={220}
          >
            <LoginOfferFrame found="changed" />
          </Frame>
        </div>
        <div className="flex flex-wrap gap-6">
          <Frame
            label="A site asks to sign in over HTTPS: a login saved for it, or a user name and password typed, Cancel and Sign in"
            width={640}
            height={260}
          >
            <SiteSignInFrame secure />
          </Frame>
          <Frame
            label="A site asks to sign in over plain HTTP: the connection to it is not private"
            width={640}
            height={260}
          >
            <SiteSignInFrame secure={false} />
          </Frame>
        </div>
        <div className="flex flex-wrap gap-6">
          <Frame label="A site asks to see the screen: one to choose" width={640} height={460}>
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("share", {
                  url: "https://meet.example/room/saturday",
                  title: "Saturday orders · Meet",
                  asking: {
                    id: "ask-screen",
                    origin: "https://meet.example",
                    ask: {
                      _tag: "screen",
                      choices: [
                        { id: "screen:0", name: "Entire screen", kind: "screen" },
                        { id: "window:1", name: "Orders · Corner Bakery", kind: "window" },
                        { id: "window:2", name: "Notes", kind: "window" },
                      ],
                    },
                  },
                  site: {
                    origin: "https://meet.example",
                    site: "meet.example",
                    rules: [],
                    apps: [],
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A site asks for a USB device: one to choose, the arrows move along them"
            width={640}
            height={300}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("usb", {
                  url: "https://keys.example/setup",
                  title: "Keyboard setup",
                  asking: {
                    id: "ask-usb",
                    origin: "https://keys.example",
                    ask: {
                      _tag: "device",
                      device: "usb",
                      choices: [
                        { id: "usb:1", name: "Studio Keys 60" },
                        { id: "usb:2", name: "Desk lamp controller" },
                      ],
                    },
                  },
                  site: {
                    origin: "https://keys.example",
                    site: "keys.example",
                    rules: [],
                    apps: [],
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A site asks for a HID device, and none is plugged in"
            width={640}
            height={300}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("hid", {
                  url: "https://keys.example/setup",
                  title: "Keyboard setup",
                  asking: {
                    id: "ask-hid",
                    origin: "https://keys.example",
                    ask: {
                      _tag: "device",
                      device: "hid",
                      choices: [],
                    },
                  },
                  site: {
                    origin: "https://keys.example",
                    site: "keys.example",
                    rules: [],
                    apps: [],
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="A site asks for a certificate that identifies the person"
            width={640}
            height={300}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("certificate", {
                  url: "https://intranet.example/",
                  title: "Intranet",
                  asking: {
                    id: "ask-certificate",
                    origin: "https://intranet.example",
                    ask: {
                      _tag: "certificate",
                      choices: [
                        {
                          id: "sha256/one",
                          subject: "Ana Souza",
                          issuer: "Example Staff CA",
                          expires: DateTime.toEpochMillis(SAMPLE_NOW) + 200 * 86_400_000,
                        },
                        {
                          id: "sha256/two",
                          subject: "ana@lab.example",
                          issuer: "Lab Devices CA",
                          expires: DateTime.toEpochMillis(SAMPLE_NOW) + 30 * 86_400_000,
                        },
                      ],
                    },
                  },
                  site: {
                    origin: "https://intranet.example",
                    site: "intranet.example",
                    rules: [],
                    apps: [],
                  },
                }),
              ])}
            />
          </Frame>
          <Frame
            label="The extensions page: what each one runs on and asks for, to turn on or off; adding one from the store; the views of every extension's site permissions and shortcuts under the page's words, and loading one from a folder beside its name"
            width={760}
            height={720}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("extensions", { url: "", title: "", internal: "extensions" }),
              ])}
              extensions={sampleExtensionsPage}
            />
          </Frame>
          <Frame label="The extensions page at a narrow width" width={400} height={640}>
            <DesktopBrowserFrame
              state={desktopBrowserAt([
                sampleDesktopTab("extensions", { url: "", title: "", internal: "extensions" }),
              ])}
              extensions={sampleExtensionsPage}
            />
          </Frame>
          <Frame
            label="Site settings: what was allowed or blocked for each site, and the links of another app one opens without asking"
            width={640}
            height={460}
          >
            <DesktopBrowserFrame
              state={desktopBrowserAt(
                [sampleDesktopTab("sites", { url: "", title: "", internal: "sites" })],
                {
                  sites: [
                    {
                      origin: "https://meet.example",
                      site: "meet.example",
                      rules: [
                        { permission: "camera", decision: "allow" },
                        { permission: "microphone", decision: "allow" },
                      ],
                      apps: ["zoommtg"],
                    },
                    {
                      origin: "https://news.example",
                      site: "news.example",
                      rules: [{ permission: "notifications", decision: "block" }],
                      apps: [],
                    },
                  ],
                },
              )}
            />
          </Frame>
        </div>
      </div>
    </Section>
  );
}

function ShellSection() {
  const scout = { _tag: "bot", botId: ids.scout } as const;
  return (
    <Section title="App shell" stacked>
      <div className="flex flex-col gap-6">
        <Frame label="Desktop, 1280 px: roster, conversation and details" width={1280} height={760}>
          <ShellFrame initial={scout} details />
        </Frame>
        <Frame
          label="Desktop, 1280 px: a room of bots only with its details: no Edit, and it says only bots talk there"
          width={1280}
          height={760}
        >
          <ShellFrame initial={{ _tag: "room", roomId: ids.fairStands }} details />
        </Frame>
        <Frame
          label="Desktop, 1280 px: Scout's little ones; pressing one that opens shows what it did beside the conversation, read only: Checking the shop’s stock still works, the one it handed work to has ended with little ones of its own, and one of those cannot be shown. The turn's steps list every little one too"
          width={1280}
          height={760}
        >
          <ShellFrame initial={scout} />
        </Frame>
        <Frame
          label="Desktop, 1440 px: Scout's browser over the whole window; using the page makes Scout wait, and it carries on once the operator stops"
          width={1440}
          height={800}
        >
          <ShellFrame initial={scout} browser sharedBrowser />
        </Frame>
        <Frame
          label="Desktop, 1440 px: the page Scout was on, its computer gone: it says so, and Open the page opens it here"
          width={1440}
          height={800}
        >
          <ShellFrame initial={scout} browser sharedBrowser pausedTab={leftOnComputer} />
        </Frame>
        <Frame
          label="Tablet, 900 px: Scout's browser covers the window, with the way back to the conversation at the top; Back in the browser closes it too"
          width={900}
          height={640}
        >
          <ShellFrame initial={scout} browser sharedBrowser />
        </Frame>
        <Frame
          label="Tablet, 900 px: the name opens the details as a modal dialog over the conversation; Escape, the scrim or the close button returns to the title"
          width={900}
          height={640}
        >
          {/* Closed at first: a dialog open on load would hold the whole gallery's focus. */}
          <ShellFrame initial={{ _tag: "bot", botId: ids.atlas }} />
        </Frame>
        <div className="flex flex-wrap gap-6">
          <Frame label="Phone, 390 px: the roster" width={390} height={760}>
            <ShellFrame initial={null} />
          </Frame>
          <Frame label="Phone: a conversation" width={390} height={760}>
            <ShellFrame initial={{ _tag: "room", roomId: ids.newsletter }} />
          </Frame>
          <Frame
            label="Phone: a bot waiting on an approval; its name opens the details as a dialog"
            width={390}
            height={760}
          >
            <ShellFrame initial={{ _tag: "bot", botId: ids.atlas }} />
          </Frame>
          <Frame
            label="Phone: Scout's conversation ends with its page, live; scrolled up, See the browser shows over the top"
            width={390}
            height={760}
          >
            <ShellFrame initial={scout} sharedBrowser />
          </Frame>
          <Frame
            label="Phone: what one of Scout's little ones did takes the whole screen"
            width={390}
            height={760}
          >
            <ShellFrame initial={scout} />
          </Frame>
          <Frame
            label="Phone: Scout's browser over the whole screen, its bar at the bottom: the tabs button lists every tab, with Undo after a close, and a swipe on the bar goes to the next tab"
            width={390}
            height={760}
          >
            <ShellFrame initial={scout} browser sharedBrowser />
          </Frame>
          <Frame
            label="Phone: the page Scout was on, its computer gone: a card says so, and Open the page opens it here"
            width={390}
            height={760}
          >
            <ShellFrame initial={scout} browser sharedBrowser pausedTab={leftOnComputer} />
          </Frame>
          <Frame
            label="Phone: a page that no browser could open again, with the reason and Try again"
            width={390}
            height={760}
          >
            <ShellFrame initial={scout} browser sharedBrowser pausedTab={notOpened} />
          </Frame>
          <Frame
            label="Phone: a server from before shared tabs: only Scout's tabs, none opened or closed here"
            width={390}
            height={760}
          >
            <ShellFrame initial={scout} browser />
          </Frame>
          <Frame
            label="Phone: what Scout and Wren wrote each other, read-only"
            width={390}
            height={760}
          >
            <ShellFrame initial={null} initialPair={pairBotIds(ids.scout, ids.wren)} />
          </Frame>
          <Frame
            label="Phone: a room of bots only, read-only: the bots' reactions show, none to add, and it paused at its round limit"
            width={390}
            height={760}
          >
            <ShellFrame initial={{ _tag: "room", roomId: ids.fairStands }} />
          </Frame>
        </div>
      </div>
    </Section>
  );
}

/**
 * One dialog open over the whole window, as the app shows it, for what only
 * the window's size decides: a phone's sheet or page, a wider window's
 * panel. `?stage=<name>` picks it (`stagedDialogs`), and `&theme=dark` draws
 * it in the dark theme; `scripts/release-media.ts shot` takes it at any
 * viewport.
 */
function DialogStage({ name, dark }: { name: string; dark: boolean }) {
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  const stars = useSampleStars([onOpus]);
  const staged: Record<string, ReactNode> = {
    confirm: (
      <ConfirmDialog
        open
        onOpenChange={nothing}
        title="Delete Scout?"
        body="Scout's conversation, memory and routines go with it. Its files on this computer stay."
        cancel="Keep Scout"
        confirm="Delete"
        onConfirm={nothing}
      />
    ),
    "new-bot": (
      <NewBotDialog
        bots={bots}
        engine={twoProviders}
        stars={stars}
        open
        onOpenChange={nothing}
        onCreate={() => new Promise(() => {})}
        onUnsavedChange={nothing}
      />
    ),
    "edit-bot": (
      <EditBotDialog
        bot={team.bots.scout}
        at={null}
        engine={twoProviders}
        save={undefined}
        connected
        onSave={nothing}
        onClose={nothing}
        stars={null}
        unsaved={false}
        onUnsavedChange={nothing}
      />
    ),
    room: (
      <RoomDialog
        mode={{ _tag: "create" }}
        bots={bots}
        connected
        onSubmit={() => new Promise(() => {})}
        onClose={nothing}
        unsaved={false}
        onUnsavedChange={nothing}
      />
    ),
    "routine-runs": (
      <RoutineRunsDialog
        open
        name={trackRoutine.name}
        routine={trackRoutine}
        runs={{ _tag: "ready", value: { runs: trackRuns, hasOlder: false }, stale: false }}
        onClose={nothing}
        onClosed={nothing}
      />
    ),
    "share-template": (
      <ShareTemplateDialog share={{ _tag: "ready", template: scoutTemplate }} {...shareActions} />
    ),
    "update-prompt": <UpdatePromptDialog view={{ ...promptViews.desktop, open: true }} />,
  };
  return (
    <div className={cn("min-h-dvh bg-background p-6 text-foreground", dark && "dark")}>
      <p className="text-sm text-muted-foreground">
        {Object.keys(staged).includes(name)
          ? `The ${name} dialog, open over the window.`
          : `No staged dialog named ${name}: ${Object.keys(staged).join(", ")}.`}
      </p>
      {staged[name]}
    </div>
  );
}
