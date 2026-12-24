// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type { Bot, BotId, BrowserTabRef, Room, Routine } from "@j3-bots/contracts";
import {
  type QuickMessageState,
  type QuickSend,
  useQuickMessage,
} from "@j3-bots/client-runtime/react";
import {
  type CardLines,
  type CardStatus,
  cardLines,
  messageProblemText,
} from "@j3-bots/client-runtime/wording";
import { cardTiming } from "@j3-bots/design-tokens";
import type { I18n } from "@j3-bots/i18n";
import { ArrowUp, ChevronRight, Clock, Info, MessageCircle, Sparkles, Users } from "lucide-react";
import {
  createContext,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { useBot, useI18n, usePresentation, useRooms } from "../app/context";
import { cn } from "../lib/cn";
import { deferred } from "../lib/deferred";
import { AvatarMarks } from "./avatar/AvatarMarks";
import { LiveBotAvatar } from "./avatar/mood";
import { type Box, type Point, placeCard, type Size } from "./cardPlacement";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

/** The card's line of the tab its bot is on: only where a browser can be seen, and not in the first load. */
const CardBrowsing = deferred(() =>
  import("../browser/CardBrowsing").then((browsing) => browsing.CardBrowsing),
).Component;

/** What a bot's card does, and the routines it shows, from the shell. */
export interface BotCardIntents {
  readonly talk: (botId: BotId) => void;
  readonly startRoom: (botId: BotId) => void;
  readonly openRoutines: (botId: BotId) => void;
  readonly openDetails: (botId: BotId) => void;
  readonly send: QuickSend;
  /** The bot's routines while its card shows; null while they load. */
  readonly routines: (botId: BotId) => ReadonlyArray<Routine> | null;
  /** The bot whose card shows, or null: whose routines to keep live. */
  readonly showing: (botId: BotId | null) => void;
  /**
   * Opens the tab the bot is on, where there is a browser to open (inside a
   * `BrowserProvider`): the card then says the site it is on.
   */
  readonly openBrowser?: (botId: BotId, tab: BrowserTabRef) => void;
}

interface Shown {
  readonly botId: BotId;
  /** The bot's face the card grows from, else what opened it. */
  readonly anchor: HTMLElement;
  /** The control that opened it, or the one around what did: where focus comes back to. */
  readonly trigger: HTMLElement;
  /** A card the pointer opened goes when it leaves; one focus opened, when focus does. */
  readonly via: "hover" | "focus";
}

interface CardControl {
  readonly hoverEnter: (botId: BotId, event: PointerEvent<HTMLElement>) => void;
  readonly hoverMove: (botId: BotId, event: PointerEvent<HTMLElement>) => void;
  readonly hoverLeave: () => void;
  readonly press: (event: PointerEvent<HTMLElement>) => void;
  readonly focus: (botId: BotId, event: FocusEvent<HTMLElement>) => void;
  readonly blur: (event: FocusEvent<HTMLElement>) => void;
  readonly triggerKey: (event: KeyboardEvent<HTMLElement>) => void;
}

const CardContext = createContext<CardControl | null>(null);

/** What focus can reach by Tab, in document order. */
const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

const tabbables = (root: ParentNode): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (element) => element.tabIndex >= 0 && element.getClientRects().length > 0,
  );

/**
 * What a card belongs to: the nearest element that holds one bot's face and
 * name together, as a roster row, else the element itself.
 */
const regionOf = (element: HTMLElement): HTMLElement =>
  element.closest<HTMLElement>("[data-card-region]") ?? element;

/** Where focus goes back to from a card: the control the card opened from, or the one around it. */
const homeOf = (element: HTMLElement): HTMLElement =>
  element.closest<HTMLElement>(TABBABLE) ?? regionOf(element);

/** The face a card grows from: the one in what opened it, else that element itself. */
const faceOf = (element: HTMLElement): HTMLElement => {
  const region = regionOf(element);
  if (region.matches("[data-card-face]")) return region;
  return region.querySelector<HTMLElement>("[data-card-face]") ?? element;
};

const pageBox = (): Box => ({
  x: 0,
  y: 0,
  width: document.documentElement.clientWidth,
  height: document.documentElement.clientHeight,
});

const boxOf = (element: Element): Box => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};

/** Where the card's own face's center is, from its top-left corner, as laid out: before it grows. */
const ownFaceIn = (card: HTMLElement): Point => {
  const face = card.querySelector<HTMLElement>("[data-card-own-face]");
  if (face === null) return { x: 0, y: 0 };
  let x = face.offsetWidth / 2;
  let y = face.offsetHeight / 2;
  for (let at: Element | null = face; at instanceof HTMLElement && card.contains(at);) {
    x += at.offsetLeft;
    y += at.offsetTop;
    at = at.offsetParent;
  }
  return { x, y };
};

/** Stops a timer the card set, if it is still set. */
const clear = (timer: { current: number | null }) => {
  if (timer.current !== null) window.clearTimeout(timer.current);
  timer.current = null;
};

const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"]);

/** How far, in px, the pointer may drift and still count as resting: a hand on a mouse is never quite still. */
const REST_SLOP = 4;

/**
 * One bot's card at a time, for the window (decision 0102): it opens once the
 * pointer has stayed still on a bot's face or name for `cardTiming.rest`,
 * counted from when it stops, so sweeping across faces opens none, or once
 * keyboard focus has rested on it for `cardTiming.focus`. With a card open,
 * another bot's takes its place after `cardTiming.switch`. It goes when the
 * pointer leaves both it and the card,
 * or when focus leaves them, or on Escape. Opening never moves focus, and a
 * card the pointer opened goes as soon as the operator types elsewhere, so it
 * never stands in the way of typing. From a focused bot, Tab enters the card.
 */
export function BotCardProvider({
  intents,
  within,
  children,
}: {
  readonly intents: BotCardIntents;
  /** What the card stays whole in, where that is less than the window. */
  readonly within?: RefObject<HTMLElement | null>;
  readonly children: ReactNode;
}) {
  const [shown, setShownState] = useState<Shown | null>(null);
  // The card last shown, which stays where it was and says what it said as it goes.
  const [last, setLast] = useState<Shown | null>(null);
  // What the handlers read: the card as it is now, ahead of the next render.
  const shownRef = useRef<Shown | null>(null);
  const setShown = (next: Shown | null) => {
    shownRef.current = next;
    setShownState(next);
    if (next !== null) setLast(next);
  };
  const popup = useRef<HTMLDivElement>(null);
  const positioner = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  // Focus that comes back to a bot from its card reopens nothing.
  const returning = useRef<HTMLElement | null>(null);
  // A face clicked through the card opens nothing more until the pointer leaves it.
  const clicked = useRef<HTMLElement | null>(null);
  // Where the pointer last stopped on a bot: moving on from there starts its rest again.
  const rest = useRef<{ readonly x: number; readonly y: number } | null>(null);
  // A key pressed elsewhere put the card away: the pointer moving on the face brings none until it leaves.
  const keyed = useRef(false);

  const focusInside = () => popup.current?.contains(document.activeElement) === true;
  const close = () => {
    clear(openTimer);
    clear(closeTimer);
    setShown(null);
  };
  const openLater = (next: Shown) => {
    clear(openTimer);
    clear(closeTimer);
    const current = shownRef.current;
    if (current !== null && current.botId === next.botId && current.anchor === next.anchor) return;
    const wait =
      current !== null
        ? cardTiming.switch
        : next.via === "hover"
          ? cardTiming.rest
          : cardTiming.focus;
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null;
      setShown(next);
    }, wait);
  };
  const closeLater = () => {
    clear(openTimer);
    if (shownRef.current === null || focusInside()) return;
    clear(closeTimer);
    closeTimer.current = window.setTimeout(close, cardTiming.close);
  };
  /** Closes the card, and puts focus back on its bot when it was in the card. */
  const dismiss = () => {
    const current = shownRef.current;
    const back = current !== null && focusInside() ? current.trigger : null;
    close();
    if (back !== null && back.isConnected) {
      returning.current = back;
      back.focus();
    }
  };

  /** A card the pointer opened, or is about to, makes way. */
  const putAway = () => {
    clear(openTimer);
    if (shownRef.current?.via === "hover") close();
  };

  /** The pointer stopped, or came, on `botId`'s face or name: its card opens once it stays still there. */
  const restOn = (botId: BotId, event: PointerEvent<HTMLElement>) => {
    // A card the operator is working in, as typing its quick message, stays until they leave it.
    if (event.pointerType !== "mouse" || focusInside()) return;
    // A held button is a drag or a selection under way, not a rest: no card comes or stays in its way.
    if (event.buttons !== 0) {
      putAway();
      return;
    }
    const trigger = event.currentTarget;
    const anchor = faceOf(trigger);
    if (clicked.current === anchor) return;
    rest.current = { x: event.clientX, y: event.clientY };
    openLater({ botId, anchor, trigger: homeOf(trigger), via: "hover" });
  };

  const control: CardControl = {
    hoverEnter: (botId, event) => {
      keyed.current = false;
      restOn(botId, event);
    },
    hoverMove: (botId, event) => {
      if (keyed.current) return;
      const from = rest.current;
      if (from !== null && Math.hypot(event.clientX - from.x, event.clientY - from.y) <= REST_SLOP)
        return;
      restOn(botId, event);
    },
    hoverLeave: () => {
      clicked.current = null;
      rest.current = null;
      keyed.current = false;
      clear(openTimer);
      if (shownRef.current?.via === "hover") closeLater();
    },
    press: (event) => {
      if (event.pointerType === "mouse") putAway();
    },
    focus: (botId, event) => {
      const element = event.currentTarget;
      if (returning.current === element) {
        returning.current = null;
        return;
      }
      if (!element.matches(":focus-visible")) return;
      openLater({ botId, anchor: faceOf(element), trigger: element, via: "focus" });
    },
    blur: (event) => {
      clear(openTimer);
      const to = event.relatedTarget;
      if (to instanceof Node && popup.current?.contains(to) === true) return;
      if (shownRef.current?.via === "focus") close();
    },
    triggerKey: (event) => {
      const current = shownRef.current;
      if (event.key !== "Tab" || event.shiftKey || current === null) return;
      if (regionOf(current.trigger) !== regionOf(event.currentTarget) || popup.current === null)
        return;
      const first = tabbables(popup.current)[0];
      if (first === undefined) return;
      event.preventDefault();
      first.focus();
    },
  };

  // Typing elsewhere: a card the pointer opened, or is about to, makes way.
  const onKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (MODIFIERS.has(event.key)) return;
    if (event.target instanceof Node && popup.current?.contains(event.target) === true) return;
    clear(openTimer);
    keyed.current = true;
    if (shownRef.current?.via === "hover" && event.key !== "Escape") close();
  });
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => onKeyDown(event);
    document.addEventListener("keydown", listen, true);
    return () => document.removeEventListener("keydown", listen, true);
  }, []);
  useEffect(
    () => () => {
      clear(openTimer);
      clear(closeTimer);
    },
    [],
  );

  const botId = shown?.botId ?? null;
  const { showing } = intents;
  useEffect(() => {
    showing(botId);
  }, [botId, showing]);

  /** Tab off the card's ends goes back to its bot, or on past it. */
  const onPopupKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      // The card's own: what holds the window, as quick access, takes none of it.
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    if (event.key !== "Tab" || shown === null) return;
    const inside = tabbables(event.currentTarget);
    const first = inside[0];
    const last = inside.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      returning.current = shown.trigger;
      shown.trigger.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      const { trigger } = shown;
      const next = tabbables(document).find(
        (element) =>
          !event.currentTarget.contains(element) &&
          !trigger.contains(element) &&
          (trigger.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      );
      close();
      next?.focus();
    }
  };

  /**
   * Where the card stands over its face (`placeCard`), as the offsets from the
   * face's bottom-left corner, where the positioner puts it, and the point it
   * grows from, which the positioner cannot know.
   */
  const place = (data: { readonly positioner: Size }) => {
    const card = popup.current;
    if (last === null || card === null) return { side: 0, align: 0 };
    const room = within?.current ? boxOf(within.current) : pageBox();
    const inRoom = (element: HTMLElement): Box => {
      const box = boxOf(element);
      return { ...box, x: box.x - room.x, y: box.y - room.y };
    };
    const face = inRoom(last.anchor);
    // A card opened from the keyboard keeps clear of the control that has focus.
    const focused = last.via === "focus" ? inRoom(last.trigger) : null;
    const placed = placeCard(face, { ...data.positioner, face: ownFaceIn(card) }, room, focused);
    card.style.setProperty("--card-origin", `${placed.origin.x}px ${placed.origin.y}px`);
    return { side: placed.y - (face.y + face.height), align: placed.x - face.x };
  };

  /**
   * The card's face lies over the bot's face that opened it: a click there is
   * that face's, as it would have been without the card, which goes as an
   * outside press closes it.
   */
  const pressFace = (event: MouseEvent<HTMLElement>) => {
    const current = shownRef.current;
    const layer = positioner.current;
    if (current === null || layer === null) return;
    const beneath = document
      .elementsFromPoint(event.clientX, event.clientY)
      .find((element) => !layer.contains(element));
    if (beneath === undefined || !regionOf(current.trigger).contains(beneath)) return;
    close();
    clicked.current = current.anchor;
    beneath.dispatchEvent(
      new globalThis.MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        clientX: event.clientX,
        clientY: event.clientY,
      }),
    );
  };

  const open = shown !== null && shown.anchor.isConnected;
  return (
    <CardContext value={control}>
      {children}
      <Popover.Root
        open={open}
        onOpenChange={(next, details) => {
          if (next) return;
          // Escape belongs to whatever has focus outside the card, as well.
          if (details.reason === "escape-key" && !focusInside()) details.allowPropagation();
          dismiss();
        }}
      >
        <Popover.Portal>
          <Popover.Positioner
            ref={positioner}
            anchor={last?.anchor ?? null}
            side="bottom"
            align="start"
            sideOffset={(data) => place(data).side}
            alignOffset={(data) => place(data).align}
            // The card keeps itself whole in the window (`placeCard`): nothing flips or shifts it.
            collisionAvoidance={{ side: "none", align: "none", fallbackAxisSide: "none" }}
            className="z-50"
          >
            <Popover.Popup
              ref={popup}
              initialFocus={false}
              finalFocus={false}
              data-bot-card=""
              onPointerEnter={() => clear(closeTimer)}
              onPointerLeave={(event) => {
                if (event.pointerType === "mouse" && shown?.via === "hover") closeLater();
              }}
              onBlur={(event) => {
                const to = event.relatedTarget;
                if (
                  to instanceof Node &&
                  (event.currentTarget.contains(to) || shown?.trigger === to)
                )
                  return;
                if (to !== null) close();
              }}
              onKeyDown={onPopupKey}
              className="origin-(--card-origin) rounded-xl outline-none transition-[opacity,scale] duration-(--duration-pop) ease-pop data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-(--duration-fast) data-ending-style:ease-out motion-reduce:data-starting-style:scale-100 motion-reduce:data-ending-style:scale-100"
            >
              {last !== null && (
                <ShownCard
                  // Each bot's card starts afresh: its field empty, its answer its own.
                  key={last.botId}
                  botId={last.botId}
                  intents={intents}
                  onDone={close}
                  onFace={pressFace}
                />
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </CardContext>
  );
}

/** Marks the bot's face that its card grows from, in what opens the card (`useBotCard`). */
export const cardFace = { "data-card-face": "" } as const;

/** Marks an element holding one bot's face and name, as a row: either opens the card from the face. */
export const cardRegion = { "data-card-region": "" } as const;

const noCard = { hover: {}, focus: {} } as const;

/** A bot's face, among others, that opens its card under a resting pointer and is what it grows from. */
export function CardFace({
  botId,
  className,
  children,
}: {
  readonly botId: BotId;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const card = useBotCard(botId);
  return (
    <span {...card.hover} {...cardFace} className={className}>
      {children}
    </span>
  );
}

/**
 * What makes an element open `botId`'s card: `hover` on its face and name,
 * `focus` on the element keyboard focus reaches. The card grows from the
 * face (`cardFace`) in that element or in the nearest `cardRegion` around it,
 * else from the element itself. Nothing outside a `BotCardProvider`, or for no bot.
 */
export function useBotCard(botId: BotId | null) {
  const control = use(CardContext);
  if (control === null || botId === null) return noCard;
  return {
    hover: {
      onPointerEnter: (event: PointerEvent<HTMLElement>) => control.hoverEnter(botId, event),
      onPointerMove: (event: PointerEvent<HTMLElement>) => control.hoverMove(botId, event),
      onPointerLeave: () => control.hoverLeave(),
      onPointerDown: (event: PointerEvent<HTMLElement>) => control.press(event),
    },
    focus: {
      onFocus: (event: FocusEvent<HTMLElement>) => control.focus(botId, event),
      onBlur: (event: FocusEvent<HTMLElement>) => control.blur(event),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => control.triggerKey(event),
    },
  };
}

/** The card of a bot the roster still has; nothing once it is gone. */
function ShownCard({
  botId,
  intents,
  onDone,
  onFace,
}: {
  readonly botId: BotId;
  readonly intents: BotCardIntents;
  readonly onDone: () => void;
  readonly onFace: (event: MouseEvent<HTMLElement>) => void;
}) {
  const bot = useBot(botId);
  const rooms = useRooms();
  if (bot === null) return null;
  const { openBrowser } = intents;
  const act = (action: (botId: BotId) => void) => () => {
    onDone();
    action(botId);
  };
  return (
    <BotCard
      bot={bot}
      rooms={[...rooms.values()]}
      routines={intents.routines(botId)}
      send={intents.send}
      onFace={onFace}
      {...(openBrowser === undefined
        ? {}
        : {
            browsing: (
              <CardBrowsing
                bot={bot}
                onSee={(tab) => {
                  onDone();
                  openBrowser(botId, tab);
                }}
              />
            ),
          })}
      actions={{
        talk: act(intents.talk),
        startRoom: act(intents.startRoom),
        openRoutines: act(intents.openRoutines),
        openDetails: act(intents.openDetails),
      }}
    />
  );
}

/** The color of the line that says a bot's status on its card. */
const STATUS_TEXT: Record<CardStatus, string> = {
  working: "text-muted-foreground",
  waiting: "text-waiting",
  free: "text-muted-foreground",
  paused: "text-blocked",
  stuck: "text-blocked",
};

interface CardActions {
  readonly talk: () => void;
  readonly startRoom: () => void;
  readonly openRoutines: () => void;
  readonly openDetails: () => void;
}

/**
 * A bot's card: its face with its status, its name and title, what the
 * operator does with it, a quick message, what it does now while it works,
 * what it is for, and where it comes from (decision 0102). Nothing technical:
 * its model and the rest stay in its details.
 */
export function BotCard({
  bot,
  rooms,
  routines,
  send,
  actions,
  onFace,
  browsing,
}: {
  readonly bot: Bot;
  readonly rooms: ReadonlyArray<Room>;
  readonly routines: ReadonlyArray<Routine> | null;
  readonly send: QuickSend;
  readonly actions: CardActions;
  /** A click on its face, which stands over the bot's face that opened it. */
  readonly onFace?: (event: MouseEvent<HTMLElement>) => void;
  /** While it works, the tab it is on, under what it does now. */
  readonly browsing?: ReactNode;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const lines = cardLines(bot, rooms, routines, ctx);
  const { name, title } = bot.profile;
  return (
    <div
      role="group"
      aria-label={t("card.label", { name })}
      className="flex w-[min(20.5rem,calc(var(--page-width,100vw)-2rem))] flex-col gap-3 rounded-xl border border-border bg-surface p-4 text-sm text-foreground shadow-overlay"
    >
      <header className="flex items-center gap-3.5">
        <span
          data-card-own-face=""
          onClick={onFace}
          className="relative shrink-0 [--avatar-cutout:var(--surface)]"
        >
          <AvatarMarks status={lines.status} size={64}>
            <LiveBotAvatar bot={bot} size={64} />
          </AvatarMarks>
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate text-base font-semibold">{name}</h2>
          {/* Two lines at most, as in the roster: what it is for is not cut short. */}
          {title !== "" && <p className="line-clamp-2 text-xs text-muted-foreground">{title}</p>}
          {lines.status !== "working" && (
            <p className={cn("mt-0.5 text-xs", STATUS_TEXT[lines.status])}>{lines.statusText}</p>
          )}
          <div className="-ms-1.5 mt-1.5 flex gap-1">
            <CardAction label={t("card.talk", { name })} onClick={actions.talk}>
              <Icon icon={MessageCircle} />
            </CardAction>
            <CardAction label={t("card.startRoom", { name })} onClick={actions.startRoom}>
              <Icon icon={Users} />
            </CardAction>
            <CardAction label={t("card.routinesAction", { name })} onClick={actions.openRoutines}>
              <Icon icon={Clock} />
            </CardAction>
            <CardAction label={t("card.detailsAction", { name })} onClick={actions.openDetails}>
              <Icon icon={Info} />
            </CardAction>
          </div>
        </div>
      </header>
      <QuickMessage bot={bot} send={send} onOpen={actions.talk} />
      {lines.now !== null && (
        <NowBox status={lines.statusText} now={lines.now} browsing={browsing} />
      )}
      {lines.job !== null && (
        <section>
          <h3 className="mb-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
            {t("card.whatFor")}
          </h3>
          <p className="line-clamp-2 text-sm">{lines.job}</p>
        </section>
      )}
      <About lines={lines} />
      <button
        type="button"
        onClick={actions.openDetails}
        className="pressable -ms-1 inline-flex items-center gap-0.5 self-start rounded-md px-1 py-0.5 text-xs font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {t("card.seeDetails")}
        <Icon icon={ChevronRight} size="sm" />
      </button>
    </div>
  );
}

function CardAction({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Button size="icon-sm" variant="ghost-muted" aria-label={label} title={label} onClick={onClick}>
      {children}
    </Button>
  );
}

function NowBox({
  status,
  now,
  browsing,
}: {
  readonly status: string;
  readonly now: NonNullable<CardLines["now"]>;
  readonly browsing: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border px-3 py-2.5 text-sm">
      <p className="line-clamp-2">
        <span aria-hidden className="me-1.5 inline-block size-2 rounded-pill bg-success" />
        <span className="font-semibold">{status}</span> · {now.doing}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">{now.detail}</p>
      {browsing}
    </div>
  );
}

function About({ lines }: { readonly lines: CardLines }) {
  const { t } = useI18n();
  const rows: ReadonlyArray<{ readonly icon: ReactNode; readonly text: string }> = [
    { icon: <Icon icon={Sparkles} size="sm" />, text: lines.made },
    ...(lines.routines === null
      ? []
      : [{ icon: <Icon icon={Clock} size="sm" />, text: lines.routines }]),
    ...(lines.rooms === null
      ? []
      : [{ icon: <Icon icon={Users} size="sm" />, text: lines.rooms.text }]),
  ];
  return (
    <section>
      <h3 className="mb-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
        {t("card.about")}
      </h3>
      <ul className="flex flex-col gap-1">
        {rows.map((row) => (
          <li key={row.text} className="flex items-start gap-2 text-sm">
            <span
              aria-hidden
              className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-muted-foreground"
            >
              {row.icon}
            </span>
            <span className="min-w-0">{row.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function quickLine(state: QuickMessageState, name: string, i18n: I18n) {
  const { t } = i18n;
  switch (state._tag) {
    case "idle":
      return null;
    case "sending":
      return { text: t("card.quick.sending"), tone: "muted" as const };
    case "sent":
      return { text: t("card.quick.sent", { name }), tone: "muted" as const };
    case "invalid":
      return { text: messageProblemText(state.problem, i18n), tone: "blocked" as const };
    case "gone":
      return { text: t("card.quick.gone", { name }), tone: "blocked" as const };
    case "failed":
      return { text: t("card.quick.failed", { name }), tone: "blocked" as const };
  }
}

/**
 * A line that sends straight to the bot's conversation without opening it,
 * and says where what was sent stands, as the composer's messages do.
 */
function QuickMessage({
  bot,
  send,
  onOpen,
}: {
  readonly bot: Bot;
  readonly send: QuickSend;
  readonly onOpen: () => void;
}) {
  const quick = useQuickMessage(bot.id, send);
  return <QuickMessageField name={bot.profile.name} quick={quick} onOpen={onOpen} />;
}

/** The quick message's field and the line under it, for where it stands (`useQuickMessage`). */
export function QuickMessageField({
  name,
  quick,
  placeholder,
  onOpen,
}: {
  readonly name: string;
  /** What the empty field says; the card's own words unless given. */
  readonly placeholder?: string;
  readonly quick: {
    readonly text: string;
    readonly setText: (text: string) => void;
    readonly state: QuickMessageState;
    readonly submit: () => void;
  };
  readonly onOpen: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const line = quickLine(quick.state, name, i18n);
  return (
    <div className="flex flex-col gap-1">
      <form
        className="flex items-center gap-1 rounded-lg border border-input bg-surface ps-3 pe-1 focus-within:border-accent"
        onSubmit={(event) => {
          event.preventDefault();
          quick.submit();
        }}
      >
        <input
          value={quick.text}
          onChange={(event) => quick.setText(event.currentTarget.value)}
          aria-label={t("card.quick.label", { name })}
          placeholder={placeholder ?? t("card.quick.placeholder")}
          className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        <Button
          type="submit"
          size="icon-sm"
          variant="ghost-muted"
          aria-label={t("card.quick.send")}
          aria-disabled={quick.text.trim() === ""}
        >
          <Icon icon={ArrowUp} />
        </Button>
      </form>
      <p aria-live="polite" className="min-h-0 text-xs empty:hidden">
        {line !== null && (
          <span className={line.tone === "blocked" ? "text-blocked" : "text-muted-foreground"}>
            {line.text}
            {quick.state._tag === "sent" && (
              <>
                {" "}
                <button
                  type="button"
                  onClick={onOpen}
                  className="font-semibold text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {t("card.quick.open")}
                </button>
              </>
            )}
          </span>
        )}
      </p>
    </div>
  );
}
