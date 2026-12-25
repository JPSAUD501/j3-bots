// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  arrivalCounts,
  buildTimeline,
  liveTurn,
  type QuotableMessage,
  replyInApp,
  saidDuring,
  type TeammateRunPair,
  telegramChatUrl,
  withLiveTurn,
} from "@j3-bots/client-runtime/presentation";
import {
  useArrivals,
  useConversation,
  useConversationEnd,
  useJ3Client,
} from "@j3-bots/client-runtime/react";
import type {
  Bot,
  BotAppId,
  BotId,
  BrowserHelpEntry,
  ConversationMention,
  EntryId,
  EntryTarget,
  RosterItemKey,
  RoutineId,
  TelegramSummary,
} from "@j3-bots/contracts";
import { layout } from "@j3-bots/design-tokens";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import {
  Ban,
  CircleAlert,
  Copy,
  ExternalLink,
  type LucideIcon,
  Reply,
  Unlink,
} from "lucide-react-native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { Icon } from "../components/Icon.tsx";
import { AppStage } from "../conversation/AppStage.tsx";
import { StagedApp } from "../conversation/StagedApp.tsx";
import {
  Row,
  useConversationStage,
  useEntryWidths,
  useInView,
  useReadMark,
  useShowMessage,
} from "../conversation/ConversationView.tsx";
import { OpenMention } from "../conversation/MentionChip.tsx";
import { OpeningTimeline } from "../conversation/OpeningTimeline.tsx";
import { type MessageActions, MessageActionsContext } from "../conversation/messageActions.ts";
import { QuoteSources } from "../conversation/Quotes.tsx";
import { type MessageAction, Reactions } from "../conversation/Reactions.tsx";
import { ToLatest } from "../conversation/ToLatest.tsx";
import { conversationVisuals, ConversationVisualsContext } from "../conversation/visuals.ts";
import { EntryWidths } from "../conversation/widths.ts";
import { useReducedMotion } from "../motion.ts";
import { type Navigation, useComposeIn, useOpenConversation } from "../navigation.tsx";
import { usePresentation } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { useSay } from "../toast.tsx";
import { Button } from "../ui.tsx";
import { Banner, BannerAction } from "../components/Banner.tsx";
import { EmptyState } from "../components/States.tsx";
import { historyActions, notReached, type Stopped, stoppedBy, waitsForAnswer } from "./history.ts";
import { openInTelegram, useTelegram } from "./telegram.ts";

/**
 * A bot's Telegram conversation, which the app reads and never writes in: the
 * same messages, cards, notices, quotes and folded work as its conversation in
 * the app, oldest first. Over it, why nothing reaches the bot there while
 * nothing does, the history still readable under it; where the composer would
 * be, that the person writes to the bot in Telegram, and the way there. A long
 * press on a message takes it over to the app's conversation (Reply in app),
 * copies it, or opens the chat in Telegram; never a reaction, which would go
 * into Telegram in the person's name. A card waiting for the person answers
 * here too, which closes it in Telegram. Seen here, it is read. Opened `at` a
 * message, it reads back to it and shows it. Mount one per bot.
 */
export function TelegramHistory({
  bot,
  summary,
  at,
}: {
  readonly bot: Bot;
  /** The bot on Telegram; null once it is off it, whose history stays. */
  readonly summary: TelegramSummary | null;
  readonly at: EntryId | undefined;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const client = useJ3Client();
  const say = useSay();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Navigation>();
  const openConversation = useOpenConversation();
  const composeIn = useComposeIn();
  const name = bot.profile.name;
  const username = summary?.username ?? null;
  const chat = username === null ? null : telegramChatUrl(username);
  // Mounted per bot: the target stays the one it opened with.
  const [target] = useState(() => ({ _tag: "telegram", botId: bot.id }) satisfies EntryTarget);
  const { state, loadOlder, reveal, markRead } = useConversation(target);
  // What a row does reads the screen as it was last drawn, when it does it: the same functions
  // from one draw to the next, so the list draws again only the rows that changed.
  const latest = useRef({ navigation, openConversation });
  useLayoutEffect(() => {
    latest.current = { navigation, openConversation };
  }, [navigation, openConversation]);
  const [rowActs] = useState(() => ({
    open: (key: RosterItemKey) => latest.current.openConversation(key),
    openRoutine: (routineId: RoutineId) =>
      latest.current.navigation.navigate("routineRuns", { botId: target.botId, routineId }),
    openBrowser: (card: BrowserHelpEntry) =>
      latest.current.navigation.push("browser", { botId: card.author.botId, ref: card.tab }),
    openPair: (pair: TeammateRunPair) =>
      latest.current.navigation.push("pair", { botIds: pair.botIds, at: pair.first }),
    openAppVersions: (appId: BotAppId) =>
      latest.current.navigation.push("app", { appId, versions: true }),
    openSettings: (botId: BotId) =>
      latest.current.navigation.push("details", {
        item: { _tag: "bot", botId },
        page: "settings",
      }),
  }));
  const read = state !== null && state.phase !== "loading";
  // The bot's turn shows here while it answers in Telegram, once what it follows is read.
  const turn = useMemo(
    () => (read && summary?.live === true ? liveTurn(bot) : null),
    [read, summary, bot],
  );
  const rows = useMemo(
    () => withLiveTurn(buildTimeline(state?.items ?? []), turn),
    [state?.items, turn],
  );
  const turnBot = useMemo(
    () => (turn === null ? null : { bot, lastEntry: summary?.lastEntry ?? null }),
    [turn, bot, summary],
  );
  const ready = state?.phase === "ready";
  const inView = useInView();
  const pairs = useReadMark(target, rows, markRead, inView);
  const [scope] = useState(() => `telegram:${bot.id}`);
  const arrived = useArrivals(
    scope,
    rows.map((row) => row.key),
    ready,
  );
  const list = useRef<LegendListRef>(null);
  const reduced = useReducedMotion();
  const toEnd = useCallback(
    () => void list.current?.scrollToEnd({ animated: !reduced }),
    [reduced],
  );
  const end = useConversationEnd(scope, arrived, arrivalCounts(rows, arrived), toEnd);
  const [column, setColumn] = useState(0);
  const widths = useEntryWidths(column);
  const [visuals] = useState(conversationVisuals);
  useEffect(() => visuals.end, [visuals]);
  const stage = useConversationStage(rows);
  const [footer, setFooter] = useState(0);

  const { show, highlights } = useShowMessage(rows, reveal, list);
  const goToQuoted = useCallback(
    (quote: { readonly entryId: EntryId }) => show(quote.entryId),
    [show],
  );
  // The message it was opened at, once the history is read.
  const shown = useRef(false);
  useEffect(() => {
    if (at === undefined || !ready || shown.current) return;
    shown.current = true;
    void show(at);
  }, [at, ready, show]);

  const openMention = useCallback(
    (of: ConversationMention) =>
      rowActs.open(
        of._tag === "bot" ? { _tag: "bot", botId: of.botId } : { _tag: "room", roomId: of.roomId },
      ),
    [rowActs],
  );

  // What a long press offers here, and no swipe: a swipe replies where the conversation takes one.
  const actions = useMemo<MessageActions>(() => {
    const replyHere = (message: QuotableMessage) => {
      const added = client.quoteInDraft(
        { _tag: "conversation", botId: bot.id },
        replyInApp(message),
      );
      if (added === "added") composeIn({ _tag: "bot", botId: bot.id });
      else say(t(added === "full" ? "quote.full" : "telegram.failed"));
    };
    const copy = (message: QuotableMessage) =>
      void Clipboard.setStringAsync(message.text).then(
        (copied) => {
          if (!copied) say(t("telegram.copyFailed"));
        },
        () => say(t("telegram.copyFailed")),
      );
    const each: Record<
      ReturnType<typeof historyActions>[number],
      (message: QuotableMessage) => MessageAction
    > = {
      "reply-in-app": (message) => ({
        label: t("telegram.replyInApp"),
        icon: Reply,
        onPress: () => replyHere(message),
      }),
      copy: (message) => ({ label: t("telegram.copy"), icon: Copy, onPress: () => copy(message) }),
      "open-in-telegram": () => ({
        label: t("telegram.history.openInTelegram"),
        icon: ExternalLink,
        onPress: () => {
          if (chat !== null) openInTelegram(chat);
        },
      }),
    };
    return {
      menu: (message) => historyActions(message, username).map((action) => each[action](message)),
      swipe: null,
    };
  }, [client, bot.id, composeIn, say, t, username, chat]);

  const empty = ready && rows.length === 0;
  return (
    <View
      className="flex-1"
      onLayout={(event) => setColumn(Math.min(event.nativeEvent.layout.width, layout.textColumn))}
    >
      <StoppedLine bot={bot} stopped={stoppedBy(summary)} />
      <OpenMention value={openMention}>
        <AppStage value={stage}>
          <ConversationVisualsContext value={visuals}>
            <EntryWidths value={widths}>
              <QuoteSources goTo={goToQuoted} highlights={highlights}>
                <MessageActionsContext value={actions}>
                  <Reactions offered={false}>
                    <OpeningTimeline
                      read={ready}
                      rows={rows.length}
                      voices="bot"
                      bottom={footer + 8}
                    >
                      {empty ? (
                        <View className="flex-1" style={{ paddingBottom: footer }}>
                          <EmptyState
                            picture={
                              <BotAvatar
                                avatar={bot.profile.avatar}
                                seed={bot.id}
                                state="idle"
                                size={96}
                              />
                            }
                            title={t("telegram.history.empty")}
                            body={t("telegram.history.opening", { name })}
                            action={
                              chat === null ? undefined : (
                                <Button
                                  variant="outline"
                                  label={t("telegram.history.openInTelegram")}
                                  onPress={() => openInTelegram(chat)}
                                />
                              )
                            }
                          />
                        </View>
                      ) : (
                        <KeyboardAwareLegendList
                          ref={list}
                          data={rows}
                          keyExtractor={(row) => row.key}
                          getItemType={(row) => row.kind}
                          estimatedItemSize={64}
                          // Rows keep state of their own, such as an open fold: a row is never reused for another.
                          recycleItems={false}
                          renderItem={({ item: row, index }) => (
                            <View
                              className="w-full self-center"
                              style={{ maxWidth: layout.textColumn }}
                            >
                              <Row
                                item={row}
                                {...(row.kind === "work"
                                  ? { saidAt: saidDuring(rows, index) }
                                  : {})}
                                inRoom={null}
                                botId={null}
                                live={row.kind === "work" && row.live ? turnBot : null}
                                arriving={arrived.has(row.key)}
                                openingHold={null}
                                onOpen={rowActs.open}
                                onOpenRoutine={rowActs.openRoutine}
                                onOpenBrowser={rowActs.openBrowser}
                                onOpenPair={rowActs.openPair}
                                onOpenAppVersions={rowActs.openAppVersions}
                                onOpenSettings={rowActs.openSettings}
                              />
                              {waitsForAnswer(row) && (
                                <Text className="px-4 pt-1 text-2xs text-muted-foreground">
                                  {t("telegram.history.cardBoth")}
                                </Text>
                              )}
                              <NotReached botId={bot.id} entryId={notReached(row, summary)} />
                            </View>
                          )}
                          extraData={{ widths, arrived, turnBot, summary }}
                          onScroll={({
                            nativeEvent: { contentOffset, contentSize, layoutMeasurement },
                          }) => {
                            visuals.scrolled();
                            end.follow(
                              contentSize.height - layoutMeasurement.height - contentOffset.y,
                              layoutMeasurement.height,
                            );
                          }}
                          scrollEventThrottle={64}
                          alignItemsAtEnd
                          initialScrollAtEnd
                          maintainScrollAtEnd
                          maintainVisibleContentPosition
                          onStartReached={() => {
                            if (state?.hasOlder === true && !state.loadingOlder) loadOlder();
                          }}
                          ListHeaderComponent={
                            state?.loadingOlder === true || (!read && rows.length > 0) ? (
                              <Text className="py-3 text-center text-xs text-muted-foreground">
                                {t("timeline.loadingOlder")}
                              </Text>
                            ) : ready && !state.hasOlder ? (
                              <Opening bot={bot} />
                            ) : null
                          }
                          viewabilityConfigCallbackPairs={pairs}
                          keyboardDismissMode="interactive"
                          keyboardShouldPersistTaps="handled"
                          contentContainerStyle={{ paddingTop: 4, paddingBottom: footer + 8 }}
                        />
                      )}
                    </OpeningTimeline>
                  </Reactions>
                </MessageActionsContext>
              </QuoteSources>
            </EntryWidths>
          </ConversationVisualsContext>
          {/* An app shown full screen or pinned, over the list and under the footer. */}
          <StagedApp bottom={footer} />
        </AppStage>
      </OpenMention>
      {!empty && (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", start: 0, end: 0, bottom: footer + 8 }}
        >
          <ToLatest end={end} onPress={toEnd} waiting={null} />
        </View>
      )}
      {/* Where the composer would be: that the person writes to the bot in Telegram, and the way there. */}
      <View
        onLayout={(event) => setFooter(event.nativeEvent.layout.height)}
        className="absolute start-0 end-0 bottom-0 border-t border-border bg-background"
        style={{ paddingBottom: insets.bottom }}
      >
        <View
          className="w-full flex-row items-center gap-3 self-center px-4 py-2"
          style={{ maxWidth: layout.textColumn }}
        >
          <Text className="min-w-0 flex-1 text-sm text-muted-foreground">
            {t("telegram.history.readOnly", { name })}
          </Text>
          {chat !== null && (
            <Button
              variant="outline"
              label={t("telegram.history.openInTelegram")}
              onPress={() => openInTelegram(chat)}
            />
          )}
        </View>
      </View>
    </View>
  );
}

/**
 * Where the history begins: the bot's face, whose conversation this is, and
 * that it is apart from the one in the app.
 */
function Opening({ bot }: { readonly bot: Bot }) {
  const { t } = usePresentation().i18n;
  const name = bot.profile.name;
  return (
    <View className="items-center gap-2 px-6 pt-8 pb-4">
      <BotAvatar avatar={bot.profile.avatar} seed={bot.id} state="idle" size={56} />
      <Text className="text-center text-base font-semibold text-foreground">
        {t("telegram.history.title", { name })}
      </Text>
      <Text className="text-center text-sm text-muted-foreground">
        {t("telegram.history.opening", { name })}
      </Text>
    </View>
  );
}

/** Each stop's icon. */
const stopIcons: Record<Stopped, LucideIcon> = {
  blocked: Ban,
  "token-revoked": Unlink,
  conflict: Unlink,
  unreachable: Unlink,
};

/**
 * Over the history while nothing reaches the bot in Telegram: why, in the
 * blocked color, and, for a token its hub can renew, Reconnect. The history
 * stays readable under it: it is on the person's server.
 */
function StoppedLine({ bot, stopped }: { readonly bot: Bot; readonly stopped: Stopped | null }) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const say = useSay();
  const telegram = useTelegram();
  const [pending, setPending] = useState(false);
  if (stopped === null) return null;
  const name = bot.profile.name;
  const text = {
    blocked: t("telegram.history.blocked", { name }),
    "token-revoked": t("telegram.history.revoked"),
    conflict: t("telegram.details.conflict"),
    unreachable: t("telegram.details.unreachable"),
  }[stopped];
  // Only a bot the hub created gets a new token from it; the person pastes one of their own in the details.
  const managed =
    telegram?._tag === "ready" &&
    telegram.value.bots.some((each) => each.botId === bot.id && each.managed);
  const reconnect = stopped === "token-revoked" && managed;
  return (
    <Banner
      tone="blocked"
      icon={stopIcons[stopped]}
      actions={
        reconnect && (
          <BannerAction
            label={t("telegram.details.reconnect")}
            disabled={pending}
            onPress={() => {
              setPending(true);
              void client.telegram.reconnectBot(bot.id).then((result) => {
                setPending(false);
                if (result._tag === "failed") say(t("telegram.failed"));
              });
            }}
          />
        )
      }
    >
      {text}
    </Banner>
  );
}

/**
 * Under a bot's message Telegram refused: that it did not reach Telegram, and
 * Try again, which asks the server to send it once more. Nothing for a
 * message that reached it.
 */
function NotReached({
  botId,
  entryId,
}: {
  readonly botId: BotId;
  readonly entryId: EntryId | null;
}) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const say = useSay();
  const [asking, setAsking] = useState(false);
  if (entryId === null) return null;
  return (
    <View className="flex-row items-center gap-1.5 px-4 pt-1">
      <Icon icon={CircleAlert} size="sm" color="blocked" />
      <Text className="shrink text-xs text-blocked">{t("telegram.history.notReached")}</Text>
      <PressScale
        accessibilityRole="button"
        accessibilityState={{ busy: asking }}
        hitSlop={8}
        onPress={() => {
          if (asking) return;
          setAsking(true);
          void client.telegram.retryDelivery(botId, entryId).then((result) => {
            setAsking(false);
            if (result._tag === "failed") say(t("telegram.failed"));
          });
        }}
      >
        <Text className="text-xs font-medium text-foreground">
          {t("telegram.history.sendAgain")}
        </Text>
      </PressScale>
    </View>
  );
}
