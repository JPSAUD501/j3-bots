// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotItem } from "@j3-bots/client-runtime/presentation";
import type { BotId, EntryId, PairBotIds, RoomId } from "@j3-bots/contracts";
import type { ShellCommand } from "@j3-bots/desktop-bridge";
import { ArrowUpRightIcon, XIcon } from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { botStop, offeredReply } from "@j3-bots/client-runtime/presentation";
import { presenceLine } from "@j3-bots/client-runtime/wording";
import { RosterProvider, useI18n, usePresentation } from "../app/context";
import { AvatarConnection, LiveBotAvatar } from "../components/avatar/mood";
import { type BotCardIntents, BotCardProvider, cardFace, useBotCard } from "../components/BotCard";
import { DraftComposer } from "../components/DraftComposer";
import { addressingOf, mentionChoicesOf } from "../components/mentionChoices";
import { toneClass } from "../components/RosterRow";
import { SwapText } from "../components/SwapText";
import type { TimelineIntents } from "../components/Timeline";
import { Button } from "../components/ui/button";
import { tintOf } from "../lib/botTint";
import { cn } from "../lib/cn";
import { useCovered } from "../lib/covered";
import { reducedMotion } from "../lib/motion";
import { sprung, type Sprung } from "../lib/sprung";
import { useFirstMessage } from "../shell/firstMessage";
import type { ShellData, ShellIntents } from "../shell/data";
import { shellShortcuts } from "../shell/shortcuts";
import { botBeside } from "./bots";
import { BotStrip } from "./BotStrip";
import { QuickConversation } from "./QuickConversation";
import { WindowChips, type WindowChipsIntents, type WindowChipsView } from "./WindowChips";
import { Icon } from "../components/ui/icon";

/** What quick access shows: the shell's own data, as far as one conversation needs it. */
export type QuickAccessData = Pick<
  ShellData,
  | "roster"
  | "conversation"
  | "draft"
  | "offer"
  | "draftsLoading"
  | "draftsFailed"
  | "draftNotSaved"
  | "replyAside"
  | "conversationMentions"
  | "quotes"
  | "quoteComments"
  | "suggestReplies"
  | "freeAnswers"
  | "connectors"
  | "submitting"
  | "workSteps"
  | "secrets"
  | "engine"
  | "connected"
> & {
  /**
   * What it says while the server is out of reach, in the main window's words;
   * null while it is not. `inMain`: only the main window says what to do about
   * it, and the line leads there.
   */
  readonly connectionLine: { readonly text: string; readonly inMain: boolean } | null;
};

/** What the operator can ask for from quick access: the conversation's own intents. */
export type QuickAccessIntents = TimelineIntents &
  Pick<
    ShellIntents,
    | "setDraftText"
    | "attachFiles"
    | "detachFile"
    | "quoteInDraft"
    | "unquoteInDraft"
    | "unaskInDraft"
    | "sendDraft"
    | "retryDrafts"
    | "restoreDraft"
    | "dismissDraftOffer"
    | "setReplyAside"
    | "connectorPrompts"
    | "renderPrompt"
    | "dictation"
    | "loadOlder"
    | "revealEntry"
    | "markRead"
    | "setShown"
    | "stopBot"
    | "forceStopBot"
    | "secrets"
    | "recordScreen"
    | "openScreen"
    | "takeToScreen"
  >;

interface QuickAccessProps {
  /** Every bot it can talk to, in the order it keeps while it shows. */
  readonly bots: ReadonlyArray<BotItem>;
  /** The one of them it talks to. */
  readonly chosen: BotItem;
  /** The person chose another of their bots, in the strip, by the keys or through a mention of it. */
  readonly onChoose: (botId: BotId) => void;
  /** Follows the commands of the app's menu, which it takes while it has the cursor. */
  readonly onCommand?: (listener: (command: ShellCommand) => void) => () => void;
  readonly data: QuickAccessData;
  readonly intents: QuickAccessIntents;
  /** What the bot's card does from here: what needs the whole window opens the main one. */
  readonly card: BotCardIntents;
  /**
   * The window is not see-through: the card fills it, square. Otherwise the
   * window leaves room around the card for its rounded corners and its shadow.
   */
  readonly solid: boolean;
  /** Whether it shows. It comes in as this turns true and goes out as it turns false. */
  readonly shown: boolean;
  /** Changes each time the operator asks for it again: the cursor goes to the composer. */
  readonly asked: number;
  /** The main window, at this conversation. */
  readonly onOpenConversation: () => void;
  /** The main window, at the teammate conversation a line of the timeline leads to. */
  readonly onOpenPair: (botIds: PairBotIds, at: EntryId | null) => void;
  /** The main window, at the room a line of the timeline, or a mention, names. */
  readonly onOpenRoom: (roomId: RoomId) => void;
  /** The operator closed it, with its button or Escape. */
  readonly onClose: () => void;
  /** It has gone out: nothing of it is on screen. */
  readonly onLeft: () => void;
  /** What the page shows over the card, as its toast: drawn inside it, so it stays on the card. */
  readonly overlay?: ReactNode;
  /** The window the operator was in as they opened it, which goes with what they send. */
  readonly window?: {
    readonly view: WindowChipsView;
    readonly intents: WindowChipsIntents;
    readonly initialPreview?: "window" | "picture";
  } | null;
}

/** How far below its place the card starts from, in px. */
const RISE = 20;
/** The face's size, in px, beside the name. */
const FACE = 36;
/** What the face grows from as it pops in. */
const FACE_FROM = 0.6;
/** How long after the card sets off the face pops in, and the card after the face on the way out, in ms. */
const FACE_AFTER = 120;

/**
 * Quick access to the person's bots: a conversation in miniature. The bots by
 * their faces, with the name of the one it talks to and what that one is
 * doing, then its conversation and the composer, in a small card. The
 * conversation is the one the main window shows, drawn by the same components:
 * what is read here is read there, and the draft is the same draft.
 *
 * Another bot is a press on its face or Alt+↓ and Alt+↑ away, in place: only
 * the conversation is another, and the cursor is in the composer. What goes
 * with the next message stays, as the window the person was in, and so do the
 * card and its way in, which never replays.
 *
 * The card rises into place and the face pops in after it; it goes out the
 * way it came. Each travels on its spring from wherever it is, so asking for
 * it again mid-way turns it around. Under reduced motion it fades. The
 * composer has the cursor from the first frame.
 */
export function QuickAccess({
  bots,
  chosen,
  onChoose,
  onCommand,
  data,
  intents,
  card,
  solid,
  shown,
  asked,
  onOpenConversation,
  onOpenPair,
  onOpenRoom,
  onClose,
  onLeft,
  overlay,
  window: seenWindow = null,
}: QuickAccessProps) {
  const ctx = usePresentation();
  const { t } = useI18n();
  const { bot, lastEntry } = chosen;
  const name = bot.profile.name;
  const target = { _tag: "conversation", botId: bot.id } as const;
  const view = data.conversation(target);
  // `@` offers what it offers in the main window's composer of this conversation.
  const roster = data.roster ?? [];
  const mentionable = mentionChoicesOf(target, roster, data.conversationMentions);
  const addressing = addressingOf(target, data.draft(target), roster, mentionable);
  const composerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const faceRef = useRef<HTMLSpanElement>(null);
  // What the card holds of the conversation, apart from its header and from
  // the toast, whose live region no dialog hides: what tells whether
  // something covers the conversation follows this element.
  const [conversation, setConversation] = useState<HTMLElement | null>(null);
  const conversationId = useId();
  // A new bot's first message: the card shows the bot writing it, and the composer waits.
  const firstMessage = useFirstMessage(bot, view);

  // The conversation is on screen here while the card shows with nothing over it, as an
  // image opened from it would be: only then is what arrives read, and kept quiet.
  const covered = useCovered(conversation);
  const { setShown } = intents;
  const onScreen = shown && !covered;
  const botId = bot.id;
  useEffect(() => {
    setShown(onScreen ? { _tag: "conversation", botId } : null);
    return () => setShown(null);
  }, [setShown, onScreen, botId]);

  // The way in and out. `card` and `face` each go from 0, out of sight, to 1, in place.
  const left = useEffectEvent(onLeft);
  const motion = useRef<Sprung<"card" | "face"> | null>(null);
  const leaving = useRef(false);
  useLayoutEffect(() => {
    const draw = ({ card, face }: Readonly<Record<"card" | "face", number>>) => {
      const cardElement = cardRef.current;
      const faceElement = faceRef.current;
      if (cardElement === null || faceElement === null) return;
      cardElement.style.opacity = String(Math.max(0, Math.min(1, card * 1.6)));
      cardElement.style.translate = `0 ${(1 - card) * RISE}px`;
      faceElement.style.opacity = String(Math.max(0, Math.min(1, face * 1.6)));
      faceElement.style.scale = String(FACE_FROM + (1 - FACE_FROM) * Math.max(0, face));
      // Out of sight before the springs come to rest: a card that has left does not linger.
      if (leaving.current && card < 0.02 && face < 0.02) {
        leaving.current = false;
        left();
      }
    };
    const springs = sprung({ card: 0, face: 0 }, "slide", draw);
    springs.jump({ card: 0, face: 0 });
    motion.current = springs;
    return () => {
      springs.stop();
      motion.current = null;
    };
  }, []);
  useEffect(() => {
    const springs = motion.current;
    if (springs === null) return;
    if (reducedMotion()) {
      // No travel: it is in place at once, and the whole of it fades in and
      // out (index.css), which ends its way out.
      leaving.current = false;
      if (shown) springs.jump({ card: 1, face: 1 });
      return;
    }
    if (shown) {
      leaving.current = false;
      springs.to({ card: 1 }, { spring: "slide" });
      springs.to({ face: 1 }, { spring: "pop", delay: FACE_AFTER });
    } else {
      leaving.current = true;
      springs.to({ face: 0 }, { spring: "slide" });
      springs.to({ card: 0 }, { spring: "slide", delay: FACE_AFTER / 2 });
    }
  }, [shown]);

  // Each time it is asked for, and at each bot, the cursor is in the composer.
  const askedFor = shown ? asked : null;
  const cursorFor = shown ? `${asked} ${bot.id}` : null;
  useEffect(() => {
    if (cursorFor !== null) composerRef.current?.focus();
  }, [cursorFor]);

  const shortcuts = shellShortcuts();
  // Escape in the composer closes quick access before the composer takes it
  // to set a suggested reply aside, which it would nearly every time: the
  // suggestion is there whenever the bot has answered. A list open on the
  // composer, of members or of prompts, still takes its own Escape, and so
  // does a dictation under way, which it cancels.
  const onEscapeFirst = useEffectEvent((event: KeyboardEvent) => {
    const field = composerRef.current;
    if (!shown || event.key !== "Escape" || event.isComposing || event.target !== field) return;
    if (field?.getAttribute("aria-expanded") === "true" || field?.hasAttribute("data-dictating")) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onClose();
  });
  const stopBot = () => {
    // As from the conversation: Stop, or Force stop while the bot's AI ignores one.
    const stop = botStop(bot);
    if (stop === "force") intents.forceStopBot(bot);
    else if (stop === "offered") intents.stopBot(bot);
    return stop !== "hidden";
  };
  const choose = (next: BotId) => {
    if (next === bot.id) composerRef.current?.focus();
    else onChoose(next);
  };
  // The bot a card or a message leads to may be the one it already talks to.
  const cardIntents = { ...card, talk: choose };
  const conversationIntents = { ...intents, openConversation: choose };
  const chooseBeside = (by: 1 | -1) => {
    const beside = botBeside(bots, bot.id, by);
    if (beside !== undefined) choose(beside.bot.id);
  };
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    // A key an input method composes with is the input method's; one a menu or a picker took is its own.
    if (!shown || event.defaultPrevented || event.isComposing) return;
    if (event.key === "Escape") {
      // A dialog over the card, as an image opened from it, closes first.
      if (document.querySelector("[role=dialog], [role=alertdialog]") !== null) return;
      event.preventDefault();
      onClose();
    } else if (shortcuts.stop.matches(event)) {
      if (stopBot()) event.preventDefault();
    } else if (!covered && shortcuts.nextBot.matches(event)) {
      event.preventDefault();
      chooseBeside(1);
    } else if (!covered && shortcuts.previousBot.matches(event)) {
      event.preventDefault();
      chooseBeside(-1);
    }
  });
  // On a Mac those keys are the menu's, which hands them over as commands.
  const take = useEffectEvent((command: ShellCommand) => {
    if (!shown || covered) return;
    if (command._tag === "stop") stopBot();
    else if (command._tag === "next") chooseBeside(1);
    else if (command._tag === "previous") chooseBeside(-1);
  });
  useEffect(() => onCommand?.((command) => take(command)), [onCommand]);
  // A file pasted anywhere on it is attached, as one pasted in the composer is.
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const files = event.clipboardData?.files;
    if (!shown || event.defaultPrevented || files === undefined || files.length === 0) return;
    event.preventDefault();
    intents.attachFiles(target, [...files]);
  });
  useEffect(() => {
    const first = (event: KeyboardEvent) => onEscapeFirst(event);
    const key = (event: KeyboardEvent) => onKeyDown(event);
    const paste = (event: ClipboardEvent) => onPaste(event);
    window.addEventListener("keydown", first, { capture: true });
    window.addEventListener("keydown", key);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", first, { capture: true });
      window.removeEventListener("keydown", key);
      window.removeEventListener("paste", paste);
    };
  }, []);

  const presence = data.connected ? presenceLine(bot, ctx) : null;
  // What the bot is doing while it does something, as in the conversation's header, its title otherwise.
  const doing =
    presence !== null ? (
      <SwapText text={presence.text} className={cn("text-xs", toneClass[presence.tone])} />
    ) : (
      bot.profile.title !== "" && (
        <span className="truncate text-xs text-muted-foreground">{bot.profile.title}</span>
      )
    );
  const several = bots.length > 1;
  return (
    <RosterProvider roster={data.roster ?? []} engine={data.engine}>
      <BotCardProvider intents={cardIntents} within={cardRef}>
        <AvatarConnection connected={data.connected}>
          <div
            role="region"
            aria-label={t("quickAccess.label", { name })}
            inert={!shown}
            data-shown={shown}
            // Under reduced motion its way out is a fade of the whole of it, which ends here.
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget || shown) return;
              motion.current?.jump({ card: 0, face: 0 });
              onLeft();
            }}
            // A file dropped anywhere on it is attached; one dropped beside the card goes nowhere.
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes("Files")) event.preventDefault();
            }}
            onDrop={(event) => {
              if (event.defaultPrevented || event.dataTransfer.files.length === 0) return;
              event.preventDefault();
              if (
                event.target instanceof Node &&
                cardRef.current?.contains(event.target) === true
              ) {
                intents.attachFiles(target, [...event.dataTransfer.files]);
              }
            }}
            className={cn(
              "quick-access crossfade fixed inset-0 text-foreground",
              // Room around the card for its rounded corners and its shadow.
              !solid && "px-7 pt-4 pb-9",
              tintOf(bot.profile.avatar),
            )}
          >
            <section
              ref={cardRef}
              className={cn(
                "flex h-full flex-col overflow-hidden bg-surface [contain:layout_paint]",
                !solid && "rounded-[20px] border border-border shadow-overlay",
              )}
            >
              {/* The header is the window's handle: the system drags the window by it. */}
              <header className="flex min-h-14 shrink-0 items-center gap-2.5 ps-3 pe-1.5 [-webkit-app-region:drag]">
                {several ? (
                  <span ref={faceRef} className="flex min-w-0 flex-1 origin-left">
                    <BotStrip
                      bots={bots}
                      roster={roster}
                      chosen={bot.id}
                      onChoose={choose}
                      shown={shown}
                      within={cardRef}
                      controls={conversationId}
                      composer={composerRef}
                    />
                  </span>
                ) : (
                  <>
                    <QuickFace faceRef={faceRef} item={chosen} />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <h1 className="truncate text-base font-medium">{name}</h1>
                      {doing}
                    </div>
                  </>
                )}
                <span className="flex shrink-0 items-center [-webkit-app-region:no-drag]">
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    onClick={onOpenConversation}
                    aria-label={t("quickAccess.openConversation")}
                    title={t("quickAccess.openConversation")}
                  >
                    <Icon icon={ArrowUpRightIcon} />
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    onClick={onClose}
                    aria-label={t("quickAccess.close")}
                    title={t("quickAccess.close")}
                    aria-keyshortcuts="Escape"
                  >
                    <Icon icon={XIcon} />
                  </Button>
                </span>
              </header>
              {several && (
                <div className="flex shrink-0 flex-col px-3 pb-2 [-webkit-app-region:drag]">
                  <h1 className="truncate text-sm font-medium">{name}</h1>
                  {doing}
                </div>
              )}
              <ConnectionLine line={data.connectionLine} onOpenMain={onOpenConversation} />
              <div
                ref={setConversation}
                id={conversationId}
                {...(several ? { role: "tabpanel", "aria-label": name } : {})}
                // The header ends at its edge: the faces, the name and what is said of the connection.
                className="flex min-h-0 flex-1 flex-col border-t border-border"
              >
                <QuickConversation
                  key={bot.id}
                  item={chosen}
                  data={data}
                  intents={conversationIntents}
                  shown={shown}
                  askedFor={askedFor}
                  writingFirst={firstMessage.writing}
                  composer={composerRef}
                  onOpenPair={onOpenPair}
                  onOpenRoom={onOpenRoom}
                  onOpenBot={choose}
                />
                <div className="px-2.5 pt-1 pb-2.5">
                  {seenWindow !== null && (
                    <WindowChips
                      view={seenWindow.view}
                      intents={seenWindow.intents}
                      botName={name}
                      {...(seenWindow.initialPreview === undefined
                        ? {}
                        : { initialPreview: seenWindow.initialPreview })}
                    />
                  )}
                  <DraftComposer
                    target={target}
                    recipient={name}
                    data={data}
                    // Put away, it hears nothing: a dictation under way is cancelled.
                    intents={shown ? intents : { ...intents, dictation: undefined }}
                    addressing={addressing}
                    mentionable={mentionable}
                    suggestion={offeredReply({ _tag: "bot", bot, lastEntry }, view)}
                    paused={firstMessage.paused}
                    inputRef={composerRef}
                  />
                </div>
              </div>
              {overlay}
            </section>
          </div>
        </AvatarConnection>
      </BotCardProvider>
    </RosterProvider>
  );
}

/** What there is to say of the connection, in a line of its own, and the way to the main window when that says more. */
function ConnectionLine({
  line,
  onOpenMain,
}: {
  readonly line: QuickAccessData["connectionLine"];
  readonly onOpenMain: () => void;
}) {
  const { t } = useI18n();
  const text = line?.text ?? null;
  // It keeps its last words while it folds away.
  const [last, setLast] = useState(text);
  if (text !== null && text !== last) setLast(text);
  return (
    <div
      className={cn(
        "grid shrink-0 transition-[grid-template-rows] duration-(--duration-slide) ease-slide",
        line === null ? "grid-rows-[0fr]" : "grid-rows-[1fr]",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <span role="status" className="sr-only">
          {text}
        </span>
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground">
          <p aria-hidden className="min-w-0 flex-1 text-pretty">
            {text ?? last}
          </p>
          {line?.inMain === true && (
            <Button variant="secondary" size="sm" className="shrink-0" onClick={onOpenMain}>
              {t("quickAccess.openMain")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The header's face with one bot alone, which opens its card: the name beside
 * it is the window's handle, so the face alone does.
 */
function QuickFace({
  faceRef,
  item,
}: {
  readonly faceRef: Ref<HTMLSpanElement>;
  readonly item: BotItem;
}) {
  const card = useBotCard(item.bot.id);
  return (
    <span
      ref={faceRef}
      {...cardFace}
      {...card.hover}
      className="inline-flex [-webkit-app-region:no-drag]"
    >
      <LiveBotAvatar bot={item.bot} lastEntry={item.lastEntry} size={FACE} />
    </span>
  );
}
