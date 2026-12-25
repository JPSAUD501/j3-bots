// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotAppId,
  BotId,
  BrowserTabRef,
  ConnectorId,
  EntryId,
  EntryTarget,
  LittleOneId,
  MemoryPath,
  PairBotIds,
  RoomId,
  RosterItemKey,
  RoutineId,
  SecretId,
  SkillName,
  SkillScope,
  ThemeId,
} from "@j3-bots/contracts";
import { type BotDetailsPlace, rosterKeyText } from "@j3-bots/client-runtime/presentation";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import type { AndroidSettingId } from "@j3-bots/client-runtime/settings/android";
import {
  CommonActions,
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  type NavigationRoute,
  type Theme,
  useNavigation,
  useNavigationContainerRef,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationProp,
  type NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { type ReactElement, useState } from "react";
import { useColorScheme } from "react-native";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { Part } from "./Broke.tsx";
import { AppScreen } from "./apps/AppScreen.tsx";
import { AppsScreen } from "./apps/AppsScreen.tsx";
import { ConnectorScreen } from "./connectors/ConnectorScreen.tsx";
import { ConnectorsScreen } from "./connectors/ConnectorsScreen.tsx";
import { SkillScreen } from "./connectors/Skills.tsx";
import { conversationPressed } from "./reports/telling.ts";
import { useI18n } from "./i18n.ts";
import { useSideBySide } from "./layout.ts";
import { PresentationProvider } from "./presentation.tsx";
import { ConversationScreen } from "./screens/Conversation.tsx";
import { DetailsScreen } from "./screens/Details.tsx";
import { EditBotScreen } from "./screens/EditBot.tsx";
import { BackstageScreen } from "./screens/Backstage.tsx";
import { MemoryFileScreen } from "./screens/MemoryFile.tsx";
import { NewBotScreen } from "./screens/NewBot.tsx";
import { PairScreen } from "./screens/Pair.tsx";
import { TelegramScreen } from "./screens/Telegram.tsx";
import { RoomFormScreen } from "./screens/RoomForm.tsx";
import { RoutineRunsScreen } from "./screens/RoutineRuns.tsx";
import { LicensesScreen } from "./settings/Licenses.tsx";
import { SettingsScreen } from "./settings/Settings.tsx";
import { type ListedSetting, SettingListScreen } from "./settings/SettingList.tsx";
import { SettingsPageScreen } from "./settings/SettingsPage.tsx";
import { ThemeFormScreen } from "./settings/Themes.tsx";
import { UsageDataSentScreen } from "./settings/UsageData.tsx";
import { WhatsNewScreen } from "./update/WhatsNew.tsx";
import { RosterScreen } from "./screens/Roster.tsx";
import { NewFromTemplateScreen, ShareTemplateScreen, TemplateOpener } from "./template/screens.tsx";
import { LiveScreen } from "./browser/LiveScreen.tsx";
import { LittleOneScreen } from "./conversation/LittleOneScreen.tsx";
import { useColor } from "./theme.ts";
import { StackHeader } from "./components/ScreenHeader.tsx";
import { SecretFormScreen } from "./secrets/SecretFormScreen.tsx";
import { SecretScreen } from "./secrets/SecretScreen.tsx";
import { SecretsScreen } from "./secrets/SecretsScreen.tsx";
import { Toasts } from "./toast.tsx";
import { BotCardProvider } from "./components/BotCard.tsx";
import { FileOpenerProvider } from "./conversation/FileOpener.tsx";
import { FlightHost } from "./onboarding/handoff.tsx";
import { useAnswerPairLinks } from "./pairingLinks.ts";

/**
 * One route per screen. On a phone they stack: the roster, a bot's or room's
 * conversation, its details, a teammate conversation, and over those the
 * forms, a memory file and a routine's runs;
 * Settings and the bots and rooms behind the scenes open from the roster. From the
 * tablet width up the roster's route shows the conversation `item` names
 * beside the roster, and the conversation's route is not used. Each route after the roster names the
 * bot or room by its roster key, so it shows the roster's current name.
 * `shareTemplate` shows a bot as a template before it is shared, and
 * `newFromTemplate` the template file opened, before a bot is made from it.
 * A theme's form opens from Settings → Appearance.
 * The operator's secrets open from Settings and from a connector that cannot
 * read them, then one secret, then its form.
 * The connectors' screens open from Settings, a bot's details and a card:
 * their list, and one connector. The skills open from the same list.
 * The bot apps open from the roster's header (`apps`), and one app from
 * there, the Pinned strip, a bot's details and a line in a conversation.
 * A bot's Telegram conversation opens over its conversation, as its details do.
 * A little one's history opens from its bot's little ones, one over another.
 */
export type Screens = {
  /**
   * `compose` asks the conversation beside the roster for its composer
   * (`useComposeIn`), and `at` to show one of its messages (`useOpenMessage`).
   */
  roster:
    | {
        readonly item?: RosterItemKey | undefined;
        readonly compose?: true | undefined;
        readonly at?: EntryId | undefined;
      }
    | undefined;
  /**
   * `arriving` while the first bot travels in from the first run: the screen
   * fades in, holding still. `compose` asks for its composer (`useComposeIn`),
   * and `at` shows one of its messages (`useOpenMessage`).
   */
  conversation: {
    readonly item: RosterItemKey;
    readonly arriving?: true | undefined;
    readonly compose?: true | undefined;
    readonly at?: EntryId | undefined;
  };
  /**
   * A bot's or room's details. With `page`, one page of a bot's under their
   * first (decision 0186), a screen of its own over them: its settings, as
   * their Settings and a notice that names one open, or one of its lists in
   * full, as a See all and its card's Routines open; or a room's members in
   * full.
   */
  details: { readonly item: RosterItemKey; readonly page?: DetailsPlace };
  /**
   * The teammate conversation of two bots, read-only, opened at its latest
   * message or, with `at`, at the message one of whose cards that entry is.
   */
  pair: { readonly botIds: PairBotIds; readonly at?: EntryId };
  /**
   * A bot's Telegram conversation, read here and written in Telegram, opened
   * at its latest message or, with `at`, at a message of it a quote brought
   * over to the bot's conversation.
   */
  telegram: { readonly botId: BotId; readonly at?: EntryId };
  shareTemplate: { readonly botId: BotId };
  newFromTemplate: undefined;
  /**
   * The bot's form, opened with `at` at its title, as Give a title does, or
   * at its model, as a bot whose AI account went away offers.
   */
  editBot: { readonly botId: BotId; readonly at?: "title" | "model" };
  memoryFile: { readonly botId: BotId; readonly path: MemoryPath };
  routineRuns: { readonly botId: BotId; readonly routineId: RoutineId };
  /**
   * The live view of the browser, opened from `botId`'s conversation, on the
   * tab `ref` names or else that bot's tab.
   */
  browser: { readonly botId: BotId; readonly ref?: BrowserTabRef };
  /**
   * A little one's history, read only, opened from where its bot's little ones
   * stand or from the history of the little one that handed it work. `label`
   * is its title until the history arrives.
   */
  littleOne: {
    readonly littleOneId: LittleOneId;
    readonly botId: BotId;
    readonly label: string | null;
  };
  roomForm: { readonly form: RoomFormFor };
  newBot: undefined;
  settings: undefined;
  /** One page of Settings, or what opens under it; with `setting`, that one is brought into view. */
  settingsPage: SettingsPagePlace & { readonly setting?: AndroidSettingId };
  /** The options of a setting that has too many for its page. */
  settingList: { readonly setting: ListedSetting };
  /** A new theme from two colors with `themeId` null; otherwise the one whose colors change. */
  themeForm: { readonly themeId: ThemeId | null };
  whatsNew: undefined;
  usageDataSent: undefined;
  licenses: undefined;
  backstage: undefined;
  secrets: AtSetting;
  secret: { readonly id: SecretId };
  /** A new secret with `id` null; otherwise the one to change. */
  secretForm: { readonly id: SecretId | null };
  connectors: AtSetting;
  connector: {
    readonly connectorId: ConnectorId;
    /** Start its sign-in as the screen opens, as a card's Sign in asks. */
    readonly signIn: boolean;
  };
  /** One skill, by whose it is and its name. */
  skill: { readonly scope: SkillScope; readonly name: SkillName };
  /** Every bot app, by the bot that made it. */
  apps: undefined;
  /** One app on its own screen; with `versions`, its versions open over it. */
  app: { readonly appId: BotAppId; readonly versions?: true | undefined };
};

/** A screen that Settings' search opens at `setting`, brought into view, and anything else as it is. */
type AtSetting = { readonly setting?: AndroidSettingId | undefined } | undefined;

/**
 * What the room form is open for: a new room, with `members` picked already
 * when a teammate conversation starts one with its two bots, or one the
 * roster has, named by id, to edit or to give what it needs to take messages
 * again.
 */
type RoomFormFor =
  | { readonly _tag: "create"; readonly members?: ReadonlyArray<BotId> }
  | { readonly _tag: "edit" | "unarchive"; readonly roomId: RoomId };

type AboutPlace = Extract<SettingsPlace, { readonly page: "about" }>;

/** What `settingsPage` shows: every place of Settings but those that have screens of their own (`useOpenPlace`). */
export type SettingsPagePlace =
  | Exclude<SettingsPlace, { readonly page: "connectors" | "secrets" | "about" }>
  | {
      readonly page: "about";
      readonly sub: Exclude<AboutPlace["sub"], { readonly _tag: "licenses" }>;
    };

export type Navigation = NativeStackNavigationProp<Screens>;

/** A page of the details under their first: one of a bot's, or a room's members in full. */
export type DetailsPlace = BotDetailsPlace | "members";

/**
 * A route as `reset` takes it back, as it was: which screen and what it
 * shows. No screen holds a navigator of its own, so there is no state under it.
 */
export const asItWas = ({ key, name, params }: NavigationRoute<Screens, keyof Screens>) => ({
  key,
  name,
  params,
});

const Stack = createNativeStackNavigator<Screens>();

/**
 * Opens a bot's or room's conversation where this layout shows one: on its
 * own screen on a phone, over the one shown now unless that is it already,
 * or beside the roster. `arriving` is for the first bot coming from the
 * first run, whose screen fades in rather than slides, so the bot can travel
 * into its header (`sendOff`).
 */
export function useOpenConversation(): (item: RosterItemKey, arriving?: boolean) => void {
  const navigation = useNavigation<Navigation>();
  const sideBySide = useSideBySide();
  return (item, arriving = false) => {
    conversationPressed(item);
    if (sideBySide) {
      navigation.popTo("roster", { item });
      return;
    }
    const { routes, index } = navigation.getState();
    const shown = routes[index];
    // A route's params are not told apart by its name: the conversation's are those with an item.
    const params = shown?.name === "conversation" ? shown.params : undefined;
    const shownItem = params !== undefined && "item" in params ? params.item : undefined;
    if (shownItem === undefined || rosterKeyText(shownItem) !== rosterKeyText(item)) {
      navigation.push("conversation", arriving ? { item, arriving: true } : { item });
    }
  };
}

/**
 * Opens a message a search found (decision 0153) where it was said: a bot's
 * or room's conversation, as `useOpenConversation` opens it, or the bot's
 * Telegram conversation over what is shown, each read back to the message.
 */
export function useOpenMessage(): (target: EntryTarget, entryId: EntryId) => void {
  const navigation = useNavigation<Navigation>();
  const sideBySide = useSideBySide();
  return (target, entryId) => {
    if (target._tag === "telegram") {
      navigation.push("telegram", { botId: target.botId, at: entryId });
      return;
    }
    const item: RosterItemKey =
      target._tag === "room"
        ? { _tag: "room", roomId: target.roomId }
        : { _tag: "bot", botId: target.botId };
    if (sideBySide) navigation.popTo("roster", { item, at: entryId });
    else navigation.push("conversation", { item, at: entryId });
  };
}

/**
 * Opens a bot's or room's conversation in place of the screen that asks, as
 * a form does once it has created the bot or room.
 */
export function useReplaceWithConversation(): (item: RosterItemKey) => void {
  const navigation = useNavigation<Navigation>();
  const sideBySide = useSideBySide();
  return (item) =>
    sideBySide
      ? navigation.popTo("roster", { item })
      : navigation.replace("conversation", { item });
}

/**
 * Takes the operator to a bot's or room's conversation with its composer
 * taking the focus, as Reply in app does from the bot's Telegram
 * conversation once the quote is in the draft: beside the roster, back to it
 * where it is open under the screen that asks, closing what is over it, or
 * else in place of that screen.
 */
export function useComposeIn(): (item: RosterItemKey) => void {
  const navigation = useNavigation<Navigation>();
  const sideBySide = useSideBySide();
  return (item) => {
    if (sideBySide) {
      navigation.popTo("roster", { item, compose: true });
      return;
    }
    const { routes, index } = navigation.getState();
    const at = routes.findLastIndex((route) => {
      // A route's params are not told apart by its name: the conversation's are those with an item.
      const params = route.name === "conversation" ? route.params : undefined;
      const shown = params !== undefined && "item" in params ? params.item : undefined;
      return shown !== undefined && rosterKeyText(shown) === rosterKeyText(item);
    });
    const under = routes[at];
    if (under === undefined) {
      navigation.replace("conversation", { item, compose: true });
      return;
    }
    navigation.dispatch({ ...CommonActions.setParams({ compose: true }), source: under.key });
    if (index > at) navigation.pop(index - at);
  };
}

/** The navigation theme in the tokens' colors, over React Navigation's own for the system's scheme. */
function useNavigationTheme(): Theme {
  const base = useColorScheme() === "dark" ? DarkTheme : DefaultTheme;
  const background = useColor("accent-background");
  const foreground = useColor("accent-foreground");
  const border = useColor("accent-border");
  const accent = useColor("accent-accent");
  return {
    ...base,
    colors: {
      ...base.colors,
      background,
      card: background,
      text: foreground,
      border,
      primary: accent,
      notification: accent,
    },
  };
}

/**
 * Every screen's header is the one bar (`ScreenHeader`), 56 dp over a
 * hairline, the screens that draw their own included. A screen pushed from
 * another slides in over it as the one under it drifts back; one that is a
 * task of its own (a form, Settings, a routine's runs) rises from the bottom
 * like a sheet.
 */
const screenOptions = {
  header: StackHeader,
  animation: "ios_from_right",
} as const satisfies NativeStackNavigationOptions;

const sheet = { animation: "slide_from_bottom" } as const satisfies NativeStackNavigationOptions;

/**
 * Each screen holds its own bot card, which opens from where the operator is,
 * and breaks on its own: the ones under it stay, a step back.
 */
function screenLayout({
  children,
  navigation,
  route,
}: {
  readonly children: ReactElement;
  readonly navigation: Pick<Navigation, "goBack">;
  readonly route: { readonly name: keyof Screens };
}) {
  return (
    // The roster is under every other screen: there is nowhere to leave it for.
    <Part {...(route.name === "roster" ? {} : { leave: navigation.goBack })}>
      <BotCardProvider>{children}</BotCardProvider>
    </Part>
  );
}

/** What a paired device shows, of `server`. */
export function Main({ server }: { readonly server: URL }) {
  const { t } = useI18n();
  const theme = useNavigationTheme();
  const navigation = useNavigationContainerRef<Screens>();
  const [ready, setReady] = useState(false);
  return (
    <KeyboardProvider>
      <PresentationProvider>
        <Toasts>
          <PairLinksWhilePaired server={server} />
          <FileOpenerProvider>
            <NavigationContainer ref={navigation} onReady={() => setReady(true)} theme={theme}>
              <Stack.Navigator screenOptions={screenOptions} screenLayout={screenLayout}>
                {/* The roster and the conversation draw their own headers, which hold more than a title. */}
                <Stack.Screen
                  name="roster"
                  component={RosterScreen}
                  options={{ title: t("roster.label"), headerShown: false }}
                />
                <Stack.Screen
                  name="conversation"
                  component={ConversationScreen}
                  options={({ route }) => ({
                    headerShown: false,
                    ...(route.params.arriving === true ? { animation: "fade" } : {}),
                  })}
                />
                <Stack.Screen name="details" component={DetailsScreen} />
                {/* Draws its own header: the bot's name on Telegram, its @, and the way to Telegram. */}
                <Stack.Screen
                  name="telegram"
                  component={TelegramScreen}
                  options={{ headerShown: false }}
                />
                {/* Draws its own header: both bots' faces, their names and its menu. */}
                <Stack.Screen name="pair" component={PairScreen} options={{ headerShown: false }} />
                {/* Sets its own title. */}
                <Stack.Screen name="backstage" component={BackstageScreen} />
                {/* The live view draws its own bars: the site above the page, and its controls below. */}
                <Stack.Screen
                  name="browser"
                  component={LiveScreen}
                  options={{ ...sheet, headerShown: false }}
                />
                {/* Sets its own title: the little one's few words. */}
                <Stack.Screen name="littleOne" component={LittleOneScreen} />
                {/* The forms, the memory file and a routine's runs set their own titles. */}
                <Stack.Screen name="editBot" options={sheet} component={EditBotScreen} />
                <Stack.Screen name="memoryFile" options={sheet} component={MemoryFileScreen} />
                <Stack.Screen name="routineRuns" options={sheet} component={RoutineRunsScreen} />
                <Stack.Screen name="roomForm" options={sheet} component={RoomFormScreen} />
                <Stack.Screen
                  name="newBot"
                  component={NewBotScreen}
                  options={{ ...sheet, title: t("newBot.title") }}
                />
                <Stack.Screen
                  name="shareTemplate"
                  options={sheet}
                  component={ShareTemplateScreen}
                />
                <Stack.Screen
                  name="newFromTemplate"
                  component={NewFromTemplateScreen}
                  options={{ ...sheet, title: t("template.create.title") }}
                />
                <Stack.Screen
                  name="settings"
                  component={SettingsScreen}
                  options={{ ...sheet, title: t("settings.title") }}
                />
                {/* A page of Settings, or what opens under one, and a list each set their own titles. */}
                <Stack.Screen name="settingsPage" component={SettingsPageScreen} />
                <Stack.Screen name="settingList" component={SettingListScreen} />
                <Stack.Screen
                  name="whatsNew"
                  component={WhatsNewScreen}
                  options={{ title: t("whatsNew.title") }}
                />
                <Stack.Screen
                  name="usageDataSent"
                  component={UsageDataSentScreen}
                  options={{ title: t("usageData.sent.title") }}
                />
                <Stack.Screen
                  name="licenses"
                  component={LicensesScreen}
                  options={{ title: t("settings.sub.licenses") }}
                />
                {/* The secrets' screens set their own titles. */}
                <Stack.Screen name="secrets" component={SecretsScreen} />
                <Stack.Screen name="secret" component={SecretScreen} />
                <Stack.Screen name="secretForm" options={sheet} component={SecretFormScreen} />
                <Stack.Screen name="themeForm" options={sheet} component={ThemeFormScreen} />
                {/* The connectors' screens set their own titles. */}
                <Stack.Screen name="connectors" component={ConnectorsScreen} />
                <Stack.Screen name="connector" component={ConnectorScreen} />
                <Stack.Screen name="skill" component={SkillScreen} />
                <Stack.Screen
                  name="apps"
                  component={AppsScreen}
                  options={{ title: t("apps.title") }}
                />
                {/* Sets its own title: the app's name and who made it. */}
                <Stack.Screen name="app" component={AppScreen} />
              </Stack.Navigator>
            </NavigationContainer>
          </FileOpenerProvider>
          <FlightHost />
          <TemplateOpener navigation={navigation} ready={ready} />
        </Toasts>
      </PresentationProvider>
    </KeyboardProvider>
  );
}

/** Answers the pairing links a paired phone is opened at (`useAnswerPairLinks`). */
function PairLinksWhilePaired({ server }: { readonly server: URL }) {
  useAnswerPairLinks(server);
  return null;
}
