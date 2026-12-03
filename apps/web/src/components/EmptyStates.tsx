// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, EngineStatus, EntryPreview, ProviderStatus, Room } from "@j3-bots/contracts";
import {
  botAccountState,
  openingHeld,
  providerDetail,
  providerFix,
} from "@j3-bots/client-runtime/presentation";
import { avatarEnsemble, springs } from "@j3-bots/design-tokens";
import { KeyRoundIcon, type LucideIcon, SearchXIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useBots, useI18n, usePresentation } from "../app/context";
import { AiConnect, type ConnectPlace, useWebAiConnect } from "./AiConnect";
import { cn } from "../lib/cn";
import { play } from "../lib/motion";
import {
  type ProviderPlace,
  providerLine,
  type ProviderTone,
  heldHelloText,
} from "@j3-bots/client-runtime/wording";
import { BotAvatar, RoomAvatar, roomAvatarMembers } from "./avatar/BotAvatar";
import { LiveBotAvatar } from "./avatar/mood";
import { useConnectionLineShown } from "./ConnectionBanner";
import { Button } from "./ui/button";
import { Kbd } from "./ui/kbd";
import type { ProviderActions } from "./ProviderFix";
import { Icon } from "./ui/icon";

/** Three idle bots: the picture for screens where the team is still to come. */
function Ensemble() {
  return (
    <span className="flex items-end gap-2" aria-hidden>
      {avatarEnsemble.map(({ avatar, size }) => (
        <BotAvatar
          key={avatar.shape}
          avatar={avatar}
          seed={`welcome-${avatar.shape}`}
          state="idle"
          size={size}
        />
      ))}
    </span>
  );
}

export function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-6 py-10 text-center">
      {children}
    </div>
  );
}

/**
 * A state's mark above its heading, where the screen is about something that
 * went wrong or is gone rather than about the bots: an icon in a quiet disc.
 */
export function StateMark({ icon }: { icon: LucideIcon }) {
  return (
    <span className="appear flex size-14 items-center justify-center rounded-pill bg-muted text-muted-foreground">
      <Icon icon={icon} size="xl" />
    </span>
  );
}

/** Three dots that pulse in turn: something is under way and will take a moment. */
export function Working() {
  return (
    <span aria-hidden className="flex items-center gap-1.5">
      {[0, 1, 2].map((dot) => (
        <span
          key={dot}
          className="size-1.5 animate-[dot-pulse_1.2s_ease-in-out_infinite] rounded-pill bg-muted-foreground motion-reduce:animate-none"
          style={{ animationDelay: `${dot * 160}ms` }}
        />
      ))}
    </span>
  );
}

export function Heading({ title, body }: { title: string; body: ReactNode }) {
  return (
    <div className="flex max-w-sm flex-col gap-1.5">
      <h1 className="display-type text-2xl">{title}</h1>
      <p className="text-sm text-muted-foreground">{body}</p>
    </div>
  );
}

/** How long a start may wait on the system's keyring before the screen says so. */
const KEYRING_NOTICE_AFTER_MS = 3000;

/**
 * While the client starts, before it knows whether this device is paired:
 * a calm screen from the first paint, never a blank window. Where the start
 * waits on the system's keyring to open the sign-in (`waitingForKeyring`),
 * it says so once that wait is long enough to notice.
 */
export function Starting({ waitingForKeyring }: { waitingForKeyring: boolean }) {
  const { t } = useI18n();
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!waitingForKeyring) return;
    const timer = setTimeout(() => setLong(true), KEYRING_NOTICE_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [waitingForKeyring]);
  return (
    <Centered>
      {waitingForKeyring && long ? (
        <>
          <StateMark icon={KeyRoundIcon} />
          <Heading title={t("gate.opening.title")} body={t("gate.opening.body")} />
        </>
      ) : null}
      <Working />
    </Centered>
  );
}

/** Before the first roster arrives: the server has not answered yet. */
export function Connecting() {
  const { t } = useI18n();
  // When the connection line says why the server is out of reach, saying it here again adds nothing.
  const explained = useConnectionLineShown();
  return (
    <Centered>
      <Ensemble />
      {!explained && (
        <Heading title={t("firstRun.connecting.title")} body={t("firstRun.connecting.body")} />
      )}
      <Working />
    </Centered>
  );
}

/** A conversation whose bot or room no longer exists, as an old link can open. */
export function ConversationGone({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();
  return (
    <Centered>
      <StateMark icon={SearchXIcon} />
      <Heading title={t("empty.gone.title")} body={t("empty.gone.body")} />
      <Button onClick={onBack}>{t("empty.gone.back")}</Button>
    </Centered>
  );
}

const providerToneClass = {
  ready: "text-success",
  waiting: "text-waiting",
  blocked: "text-blocked",
  muted: "text-muted-foreground",
} as const satisfies Record<ProviderTone, string>;

/**
 * A provider that is neither AI account, as the scripted agent of a
 * development server: its name, and its state in words. `stale` mutes a state
 * reported before a disconnection. One the engine cannot run also offers to
 * check it again, and keeps what the engine said of it under "Details";
 * unless stale.
 */
export function ProviderRow({
  provider,
  place,
  actions,
  stale = false,
}: {
  provider: ProviderStatus;
  place: ProviderPlace;
  actions: ProviderActions;
  stale?: boolean;
}) {
  const { t } = useI18n();
  const line = providerLine(provider, usePresentation(), place);
  const [asking, setAsking] = useState<"idle" | "asking" | "failed">("idle");
  const detail = providerDetail(provider);
  const fixable = providerFix(provider) !== null;
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span>{provider.name}</span>
        <span
          className={cn("text-xs", stale ? "text-muted-foreground" : providerToneClass[line.tone])}
        >
          {line.text}
        </span>
      </div>
      {!stale && fixable && (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          disabled={asking === "asking"}
          onClick={() => {
            setAsking("asking");
            void actions.recheck(provider.id).then((took) => setAsking(took ? "idle" : "failed"));
          }}
        >
          {t("ai.tryAgain")}
        </Button>
      )}
      {asking === "failed" && (
        <p role="alert" className="text-xs text-blocked">
          {t("ai.requestFailed")}
        </p>
      )}
      {!stale && detail !== null && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("ai.details")}</summary>
          <p className="pt-1 text-pretty break-words select-text">{detail}</p>
        </details>
      )}
    </li>
  );
}

/** Wide layouts with bots but none open. */
export function NoSelection({ nextShortcut }: { nextShortcut: string }) {
  const { t } = useI18n();
  return (
    <Centered>
      <Ensemble />
      <Heading title={t("empty.noSelection.title")} body={t("empty.noSelection.body")} />
      {/* A keyboard shortcut means nothing on a touch screen; only a coarse pointer hides it. */}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground pointer-coarse:hidden">
        <Kbd>{nextShortcut}</Kbd>
        {t("empty.noSelection.shortcut")}
      </p>
    </Centered>
  );
}

/**
 * Whom a bot's conversation is with, where it begins: its face, its name and
 * its role, when it has one, and what `children` add under them.
 */
function BotHead({
  bot,
  lastEntry = null,
  children,
}: {
  bot: Bot;
  /** The bot's latest entry, so its face speaks while a message of its own arrives. */
  lastEntry?: EntryPreview | null;
  children?: ReactNode;
}) {
  const { title } = bot.profile;
  return (
    <>
      <span className="pop-in">
        <LiveBotAvatar bot={bot} lastEntry={lastEntry} size={96} />
      </span>
      <div className="flex max-w-sm flex-col gap-0.5">
        <h1 className="display-type text-2xl">{bot.profile.name}</h1>
        {title !== "" && <p className="text-sm text-muted-foreground">{title}</p>}
        {children}
      </div>
    </>
  );
}

/**
 * Where a bot's timeline begins: the bot (`BotHead`), in the middle of what
 * the entries leave of the view, as the conversation showed it before
 * anything was said. As entries arrive under it and take that room, it
 * slides up to its new place rather than jumping there; when the view itself
 * changes size, it only stands at its new place.
 */
export function ConversationStart({
  bot,
  lastEntry,
}: {
  bot: Bot;
  lastEntry: EntryPreview | null;
}) {
  const room = useRef<HTMLDivElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = room.current;
    const anchor = place.current;
    const shown = head.current;
    const timeline = element?.parentElement ?? null;
    const view = timeline?.parentElement ?? null;
    if (
      element === null ||
      anchor === null ||
      shown === null ||
      timeline === null ||
      view === null
    ) {
      return;
    }
    // How far above the timeline's end the bot stands, as laid out: the end keeps its place on
    // screen as entries arrive, the timeline anchored to it, so this is where the bot is seen to
    // move. `anchor` never slides, and both move alike as the timeline scrolls.
    const fromEnd = () =>
      timeline.getBoundingClientRect().bottom - anchor.getBoundingClientRect().top;
    const viewSize = () => `${view.clientWidth}x${view.clientHeight}`;
    let last = fromEnd();
    let size = viewSize();
    // Called after layout and before paint, so the bot never shows at its new place first.
    const observer = new ResizeObserver(() => {
      const now = fromEnd();
      const resized = viewSize() !== size;
      if (now !== last && !resized) {
        // A slide under way goes on from where the bot is drawn now.
        const drawn = new DOMMatrixReadOnly(getComputedStyle(shown).transform).m42;
        for (const animation of shown.getAnimations()) animation.cancel();
        play(
          shown,
          [{ transform: `translateY(${now - last + drawn}px)` }, { transform: "none" }],
          springs.slide,
        );
      }
      last = now;
      size = viewSize();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={room} className="flex grow flex-col justify-center py-6">
      <div ref={place}>
        <div ref={head} className="flex flex-col items-center gap-4 text-center">
          <BotHead bot={bot} lastEntry={lastEntry} />
        </div>
      </div>
    </div>
  );
}

/**
 * A conversation with nothing in it yet, whose bot does not speak first: it
 * waits for the operator. One whose hello waits for its AI says so, with the
 * same way to connect one as the first run, where it connects (`connect`).
 * While the bot writes its first message, the conversation shows its
 * timeline instead, which begins with the bot (`BotHead`).
 */
export function QuietConversation({
  bot,
  engine,
  connect,
  actions,
}: {
  bot: Bot;
  engine: EngineStatus | null;
  connect: ConnectPlace;
  actions: ProviderActions;
}) {
  const ctx = usePresentation();
  const name = bot.profile.name;
  const held = openingHeld(bot, engine);
  return (
    <Centered>
      <BotHead bot={bot}>
        <p className="pt-1.5 text-sm text-muted-foreground">
          {held === null
            ? ctx.i18n.t("empty.quiet.body", { name })
            : heldHelloText(name, held, ctx)}
        </p>
      </BotHead>
      {/* A bot on an account removed or turned off says so above the composer instead. */}
      {held !== null && held._tag !== "limit" && botAccountState(engine, bot.model) === "ok" && (
        <WaitingForAi engine={engine} connect={connect} actions={actions} />
      )}
    </Centered>
  );
}

/** What connects the AI a bot's hello waits for, under the bot. */
function WaitingForAi({
  engine,
  connect,
  actions,
}: {
  engine: EngineStatus | null;
  connect: ConnectPlace;
  actions: ProviderActions;
}) {
  const ai = useWebAiConnect({ engine, connect, actions });
  return (
    <div className="flex w-full max-w-sm flex-col">
      <AiConnect ai={ai} />
    </div>
  );
}

/** A room nothing has been said in yet: its members, and that every one of them reads it. */
export function QuietRoom({ room }: { room: Extract<Room, { readonly status: "active" }> }) {
  const { t } = useI18n();
  const bots = useBots();
  return (
    <Centered>
      <span className="pop-in">
        <RoomAvatar size={96} members={roomAvatarMembers(room, bots)} />
      </span>
      <Heading title={room.name} body={t("empty.quiet.room")} />
    </Centered>
  );
}
