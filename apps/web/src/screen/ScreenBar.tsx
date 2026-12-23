// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_SCREEN_REQUEST_LENGTH, type ScreenHearing } from "@j3-bots/contracts";
import {
  SCREEN_QUESTION_MARGIN,
  type ScreenBar as ScreenBarState,
  type ScreenBarSaid,
  type ScreenBeside,
  type ScreenBot,
  type ScreenProblem,
  type ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import {
  type AvatarState,
  type BotColor,
  resolveAvatar,
  speech,
  speechText,
} from "@j3-bots/design-tokens";
import {
  ArrowUpIcon,
  EyeIcon,
  MicIcon,
  MousePointerIcon,
  OctagonPauseIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../app/context";
import { BotAvatar } from "../components/avatar/BotAvatar";
import { microphoneFailureWords } from "../components/microphoneFailure";
import { SwapText } from "../components/SwapText";
import { Button } from "../components/ui/button";
import { Icon, type IconGlyph } from "../components/ui/icon";
import { cn } from "../lib/cn";
import { LevelBars } from "../record/LevelBars";
import type { Deafness, EarsState } from "./ears";
import { standsBeside } from "./question";
import { Beak, NOTE_ROOM, noteLook } from "./Speech";

export interface ScreenBarProps {
  readonly bar: ScreenBarState;
  readonly ears: EarsState;
  /** Turns the microphone on or off. */
  readonly onMicrophone: () => void;
  /** The person asked for something in writing: why the microphone is off is old news. */
  readonly onWrote: () => void;
  /** How many times the shortcut asked for the field, which takes the keys each time. */
  readonly focus: number;
  /** Whether to say that the bot can only point here: once, the first time it is so. */
  readonly tellsPointsOnly: boolean;
  readonly said: (said: ScreenBarSaid) => void;
}

const noDrag = "[-webkit-app-region:no-drag]";

/** Everything in the bar's window is this wide, so nothing in it ever moves sideways. */
const WIDTH = "w-95";

/** The space between the bar and what hangs under it, in px. */
const GAP = 6;
/** Where the beak of what the bot says stands along the bar, in px: at its face, clear of the note's corner. */
const FACE_AT = 28;

/** How long the bot works with nothing said before the line owns up to it, in ms. */
const STILL_LOOKING = 3000;

/**
 * How long a question shows before it can be answered, and the bar's line and
 * its last button before they take a press, in ms: they come up where another
 * button was, and a press meant for that must not say yes, open the field,
 * stop what was just sent, nor close the bar.
 */
const ARMS_AFTER = 350;

/** What the bar's one line is now. */
type Mode = "asking" | "over" | "field" | "line";

type Phase<Tag extends ScreenBarState["phase"]["_tag"]> = Extract<
  ScreenBarState["phase"],
  { readonly _tag: Tag }
>;

/** The problems no other request gets past. */
const OVER: ReadonlySet<ScreenProblem> = new Set(["insecure", "update", "bot"]);

/** Whether the phase itself is the field: the bot waits for a request. */
const rests = ({ phase }: ScreenBarState) =>
  phase._tag === "ready" ||
  (phase._tag === "opening" && !phase.asked) ||
  (phase._tag === "problem" && !OVER.has(phase.problem));

/** Whether there is a request to stop. */
const busy = ({ phase }: ScreenBarState) =>
  phase._tag === "working" ||
  phase._tag === "waiting" ||
  phase._tag === "yours" ||
  phase._tag === "asking" ||
  (phase._tag === "opening" && phase.asked);

const modeOf = (bar: ScreenBarState, writing: boolean): Mode => {
  if (bar.phase._tag === "asking" || bar.phase._tag === "yours") return "asking";
  if (bar.phase._tag === "problem" && OVER.has(bar.phase.problem)) return "over";
  return writing || rests(bar) ? "field" : "line";
};

/** What the bar's last button does. */
type Last = "stop" | "close";

/**
 * Whether the bar's last button takes a press: not at once where Close takes
 * Stop's place. Stop in the place of a Close that did is there at once.
 */
const useArmed = (last: Last): boolean => {
  const [shown, setShown] = useState({ last, armed: true });
  if (shown.last !== last) {
    setShown({ last, armed: last === "stop" && shown.armed });
  }
  useEffect(() => {
    if (shown.armed) return;
    const timer = window.setTimeout(() => setShown({ ...shown, armed: true }), ARMS_AFTER);
    return () => window.clearTimeout(timer);
  }, [shown]);
  return shown.armed;
};

/** The face carries the state: nothing else in the bar turns, counts or blinks. */
const faceOf = ({ phase, balloon }: ScreenBarState, ears: EarsState): AvatarState => {
  switch (phase._tag) {
    case "asking":
    case "yours":
      return "waiting";
    case "problem":
      return phase.problem === "offline" ? "offline" : "blocked";
    case "opening":
      return "thinking";
    case "working":
      if (balloon?.writing === true) return "speaking";
      return phase.doing === null ? "thinking" : "working";
    case "ready":
    case "stopped":
      return ears._tag === "on" && ears.by !== null ? "listening" : "idle";
    case "consent":
    case "waiting":
      return "idle";
  }
};

/**
 * The bar of a bot on the person's screen (decision 0192): its face, one
 * line, the microphone (decision 0195) and one round button, with what it
 * said hanging below. Everything it shows comes from the app; what is the
 * page's own is the field's text and the microphone. The line becomes the field when the person clicks it or
 * presses the shortcut, so they can ask for something else while the bot
 * works, and never by itself.
 */
export function ScreenBar({
  bar,
  ears,
  onMicrophone,
  onWrote,
  focus,
  tellsPointsOnly,
  said,
}: ScreenBarProps) {
  const { t } = useI18n();
  const { bot, phase } = bar;
  const asks = phase._tag === "asking" || phase._tag === "yours";
  // The person turned the line into the field.
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState(bar.goal ?? "");
  // The text is the person's own, and not what a bot offered.
  const [wrote, setWrote] = useState(false);
  const [goal, setGoal] = useState(bar.goal);
  if (bar.goal !== goal) {
    setGoal(bar.goal);
    if (bar.goal !== null) {
      setText(bar.goal);
      setWrote(false);
    }
  }
  const written = wrote && text.trim() !== "";
  // They took the field while the bot was at something, to write: until they speak instead.
  const [claim, setClaim] = useState<{ readonly worded: number } | null>(null);
  const worded = ears._tag === "on" ? ears.worded : 0;
  const resting = rests(bar);
  const atWork = !resting && phase._tag !== "stopped";
  if (claim !== null && !written && worded > claim.worded) {
    setClaim(null);
    if (atWork) setWriting(false);
  }
  const claims = () => {
    if (!resting) setClaim({ worded });
  };
  const [worked, setWorked] = useState(atWork);
  if (worked !== atWork) {
    setWorked(atWork);
    // The bot begins at what they said: the line shows what it does, with nothing of theirs in the field.
    if (atWork && !written) {
      setWriting(false);
      setClaim(null);
    }
  }
  // The field is to take the keys as it next shows: the person asked for it, here or with the shortcut.
  const [takes, setTakes] = useState(false);
  const write = () => {
    setWriting(true);
    setTakes(true);
    claims();
  };
  const [answered, setAnswered] = useState(0);
  if (focus !== answered) {
    setAnswered(focus);
    // What the person has to answer first keeps its place.
    if (!asks && phase._tag !== "consent") write();
  }

  const deaf = ears._tag === "off" ? ears.why : null;
  const armed = useArmed(busy(bar) ? "stop" : "close");
  const end = <EndButton bar={bar} armed={armed} said={said} />;

  if (phase._tag === "consent") {
    return (
      <Consent
        bar={bar}
        phase={phase}
        end={end}
        said={said}
        onAgree={() => {
          setTakes(true);
          said({ _tag: "agree" });
        }}
      />
    );
  }

  /** What the empty field says: to speak only once something hears them, which takes a moment as it opens. */
  const invitation = () => {
    if (phase._tag === "opening") return t("screenBar.opening");
    if (ears._tag === "on" && ears.by === null) return t("screenBar.microphone.starting");
    if (!resting) return t("screenBar.askElse");
    return t(ears._tag === "on" ? "screenBar.tell" : "screenBar.ask", { name: bot.name });
  };
  const answer = (yes: boolean) =>
    said(phase._tag === "asking" ? { _tag: "answer", yes } : { _tag: yes ? "did" : "stop" });
  // Nothing does with no run there.
  const canHear = bar.hears !== null;
  if (asks && standsBeside(bar)) {
    return (
      <QuestionBeside
        key={keyOf(phase)}
        bot={bot}
        phase={phase}
        beside={bar.beside}
        microphone={
          canHear && ears._tag === "on" && <Microphone ears={ears} onNote onClick={onMicrophone} />
        }
        onAnswer={answer}
      />
    );
  }

  const mode = modeOf(bar, writing);
  const microphone = canHear && <Microphone ears={ears} onClick={onMicrophone} />;
  /** Asks for something: the bar goes back to its line, which says what the bot is at. */
  const request = (sent: ScreenBarSaid) => {
    said(sent);
    onWrote();
    setWriting(false);
  };
  const problem =
    phase._tag === "problem" ? t(`screenProblem.${phase.problem}`, { name: bot.name }) : null;

  return (
    <div className={cn("flex flex-col gap-1.5", WIDTH)}>
      <section
        aria-label={t("screenBar.label", { name: bot.name })}
        className="flex min-h-10 items-center gap-2 rounded-[20px] border border-border bg-surface ps-1.5 pe-1 text-sm text-foreground shadow-lift [-webkit-app-region:drag]"
      >
        <BotAvatar avatar={bot.avatar} seed={bot.id} state={faceOf(bar, ears)} size={24} />
        {asks ? (
          <Question key={keyOf(phase)} phase={phase} onAnswer={answer}>
            {microphone}
            {end}
          </Question>
        ) : mode === "field" ? (
          <Field
            text={text}
            takes={takes}
            onTaken={() => setTakes(false)}
            // With the microphone on, one who has written nothing may be speaking.
            holds={ears._tag === "off" || written || claim !== null}
            onPress={claims}
            placeholder={invitation()}
            onText={(next) => {
              setText(next);
              setWrote(true);
              // What is being written stays in sight, whatever the bot begins at meanwhile.
              if (next !== "") setWriting(true);
            }}
            onTyping={(on) => said({ _tag: "typing", on })}
            onLost={() => setClaim(null)}
            onSend={() => {
              request({ _tag: "write", text: text.trim() });
              setText("");
            }}
            onLeave={() => {
              setClaim(null);
              if (text !== "") setText("");
              else if (resting) said({ _tag: "close" });
              else setWriting(false);
            }}
          >
            {microphone}
            {end}
          </Field>
        ) : mode === "over" ? (
          <>
            <p role="alert" className="min-w-0 flex-1 py-2 text-pretty">
              {problem}
            </p>
            <span className={cn("flex", noDrag)}>{end}</span>
          </>
        ) : (
          <>
            <LineButton onClick={write}>
              <span role="status" className="flex min-w-0 flex-1">
                <Line bar={bar} />
              </span>
            </LineButton>
            <span className={cn("flex shrink-0 items-center gap-0.5", noDrag)}>
              {microphone}
              {end}
            </span>
          </>
        )}
      </section>
      {deaf !== null && (
        <Aside alert>
          <WhyDeaf why={deaf} name={bot.name} />
        </Aside>
      )}
      {phase._tag === "problem" && mode !== "over" && (
        <Aside
          alert
          action={
            phase.again && (
              <Button size="sm" className="h-7 px-2.5" onClick={() => request({ _tag: "again" })}>
                {t("screenBar.again")}
              </Button>
            )
          }
        >
          {problem}
        </Aside>
      )}
      {bar.balloon !== null ? (
        <Balloon
          name={bot.name}
          color={resolveAvatar(bot.avatar).color}
          text={bar.balloon.text}
          writing={bar.balloon.writing}
          pointed={deaf === null && phase._tag !== "problem"}
          onDismiss={() => said({ _tag: "dismiss" })}
        />
      ) : phase._tag === "opening" && phase.asks ? (
        <Aside>{t("screenBar.gnomeAsks")}</Aside>
      ) : (
        tellsPointsOnly &&
        rests(bar) && <Aside>{t("screenBar.pointsOnly", { name: bot.name })}</Aside>
      )}
    </div>
  );
}

/** Whether what just came up has shown for long enough to be what a press was meant for. */
const useSeen = (shown = true): boolean => {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setSeen(true), ARMS_AFTER);
    return () => window.clearTimeout(timer);
  }, [shown]);
  return seen;
};

/** The bar's line where a press on it makes it the field. */
function LineButton({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const seen = useSeen();
  return (
    <button
      type="button"
      title={t("screenBar.askElse")}
      className={cn(
        "flex min-h-9 min-w-0 flex-1 cursor-text items-center rounded-sm py-2 text-start text-pretty focus-visible:outline-2 focus-visible:outline-accent",
        noDrag,
      )}
      onClick={() => {
        if (seen) onClick();
      }}
    >
      {children}
    </button>
  );
}

/** One round button of the bar. */
function Round({
  icon,
  label,
  title = label,
  variant,
  filled = false,
  onClick,
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly title?: string;
  readonly variant: "primary" | "ghost-muted";
  readonly filled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Button
      size="icon-sm"
      variant={variant}
      aria-label={label}
      title={title}
      className="size-7"
      onClick={onClick}
    >
      <Icon
        icon={icon}
        size={filled ? "xs" : "sm"}
        {...(filled && { className: "fill-current" })}
      />
    </Button>
  );
}

/** The bar's last button: a square that stops the bot while it is at something, a cross that closes the bar at rest. */
function EndButton({
  bar,
  armed,
  said,
}: {
  readonly bar: ScreenBarState;
  readonly armed: boolean;
  readonly said: (said: ScreenBarSaid) => void;
}) {
  const { t } = useI18n();
  const say = (what: ScreenBarSaid) => () => {
    if (armed) said(what);
  };
  return busy(bar) ? (
    <Round
      icon={SquareIcon}
      filled
      // Beside a question or a step, the button that stands out is Yes, or Done.
      variant={
        bar.phase._tag === "asking" || bar.phase._tag === "yours" ? "ghost-muted" : "primary"
      }
      label={t("screenBar.stop")}
      title={t(bar.escapeStops ? "screenBar.stop.escape" : "screenBar.stop")}
      onClick={say({ _tag: "stop" })}
    />
  ) : (
    <Round
      icon={XIcon}
      variant="ghost-muted"
      label={t("screenBar.close")}
      onClick={say({ _tag: "close" })}
    />
  );
}

/** The microphone: how loud it is while something hears it, and the press that turns it on or off. */
function Microphone({
  ears,
  onNote = false,
  onClick,
}: {
  readonly ears: EarsState;
  /** It stands on a note, whose colors are not the theme's. */
  readonly onNote?: boolean;
  readonly onClick: () => void;
}) {
  const { t } = useI18n();
  const on = ears._tag === "on";
  const label = t(on ? "screenBar.microphone.off" : "screenBar.microphone.on");
  return (
    <Button
      size="icon-sm"
      variant="ghost-muted"
      aria-label={label}
      title={
        on && ears.by !== null ? t("screenBar.microphone.heardBy", { account: ears.by }) : label
      }
      className={cn("size-7", on && (ears.by === null ? "opacity-60" : "text-accent"))}
      {...(onNote && { style: { color: speech.answer } })}
      onClick={onClick}
    >
      {on ? (
        <LevelBars level={ears.level} label={t("recorder.voice")} className="h-4 gap-0.5" />
      ) : (
        <Icon icon={MicIcon} size="sm" />
      )}
    </Button>
  );
}

/** What the bot is at, in one line that changes in place. */
function Line({ bar }: { readonly bar: ScreenBarState }) {
  const { t } = useI18n();
  const { phase } = bar;
  const quiet = phase._tag === "working" && phase.doing === null;
  const [late, setLate] = useState(false);
  if (!quiet && late) setLate(false);
  useEffect(() => {
    if (!quiet) return;
    const timer = window.setTimeout(() => setLate(true), STILL_LOOKING);
    return () => window.clearTimeout(timer);
  }, [quiet]);
  const { text, muted } = ((): { readonly text: string; readonly muted: boolean } => {
    if (phase._tag === "waiting")
      return { text: t("screenBar.waiting", { name: bar.bot.name }), muted: false };
    if (phase._tag === "stopped") return { text: t("screenBar.stopped"), muted: true };
    // A request waits for the screen, which GNOME may still be asking about.
    if (phase._tag === "opening") return { text: t("screenBar.opening"), muted: true };
    if (phase._tag === "working" && phase.doing !== null)
      return { text: phase.doing, muted: false };
    return { text: t(late ? "screenBar.stillLooking" : "screenBar.looking"), muted: true };
  })();
  return <SwapText text={text} {...(muted && { className: "text-muted-foreground" })} />;
}

/**
 * Where the person writes. It says whether they do, while which the bot
 * presses no keys, and that they no longer do when it goes: they do when it
 * has the keys and `holds` for them.
 */
function Field({
  text,
  holds,
  takes,
  onTaken,
  placeholder,
  onText,
  onTyping,
  onPress,
  onLost,
  onSend,
  onLeave,
  children,
}: {
  readonly text: string;
  readonly holds: boolean;
  /** It is to take the keys, which `onTaken` says it did. */
  readonly takes: boolean;
  readonly onTaken: () => void;
  readonly placeholder: string;
  readonly onText: (text: string) => void;
  readonly onTyping: (on: boolean) => void;
  readonly onPress: () => void;
  /** The keys went to another window, or elsewhere on the bar. */
  readonly onLost: () => void;
  readonly onSend: () => void;
  readonly onLeave: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [keys, setKeys] = useState(false);
  const typing = useRef(false);
  const tell = useEffectEvent((on: boolean) => {
    if (typing.current === on) return;
    typing.current = on;
    onTyping(on);
  });
  const taken = useEffectEvent(onTaken);
  useLayoutEffect(() => {
    if (!takes) return;
    input.current?.focus();
    input.current?.select();
    taken();
  }, [takes]);
  const empty = text.trim() === "";
  const writes = keys && holds;
  useEffect(() => tell(writes), [writes]);
  // Taken off the page with the keys still in it, a field tells no blur.
  useEffect(() => () => tell(false), []);
  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-0.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (empty) return;
        // The keys go back to the window they were in before.
        input.current?.blur();
        tell(false);
        onSend();
      }}
    >
      <input
        ref={input}
        value={text}
        maxLength={MAX_SCREEN_REQUEST_LENGTH}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        className={cn(
          "h-9 min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-placeholder",
          noDrag,
        )}
        onChange={(event) => onText(event.target.value)}
        onFocus={() => setKeys(true)}
        onPointerDown={onPress}
        onBlur={() => {
          setKeys(false);
          onLost();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onLeave();
        }}
      />
      <span className={cn("flex shrink-0 items-center gap-0.5", noDrag)}>
        {!empty && (
          <Button
            type="submit"
            size="icon-sm"
            variant="primary"
            aria-label={t("screenBar.send")}
            title={t("screenBar.send")}
            className="size-7"
          >
            <Icon icon={ArrowUpIcon} size="sm" />
          </Button>
        )}
        {children}
      </span>
    </form>
  );
}

/**
 * What answers a question: nothing, for the moment it takes to be seen. It
 * waits as long as it takes, and takes no keys by itself: only a press on a
 * button of its answers, or Escape once the person moved the keys there.
 */
const useAnswer = (onAnswer: (yes: boolean) => void, shown = true) => {
  const seen = useSeen(shown);
  const answer = (yes: boolean) => {
    if (seen) onAnswer(yes);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    answer(false);
  };
  return { answer, onKeyDown };
};

type Asks = Phase<"asking"> | Phase<"yours">;

/** What one is known by: another is asked anew. */
const keyOf = (phase: Asks) => `${phase.told ?? ""} ${phase._tag === "asking" ? phase.text : ""}`;

/** The bot asks before it goes on, or waits for a step of the person's, on the bar itself. */
function Question({
  phase,
  onAnswer,
  children,
}: {
  readonly phase: Asks;
  readonly onAnswer: (yes: boolean) => void;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const { answer, onKeyDown } = useAnswer(onAnswer);
  const text = phase._tag === "asking" ? phase.text : t("screenBar.yours");
  return (
    <div
      role="group"
      aria-labelledby={id}
      // A question that leaves the answers no room beside it has them on a line of their own.
      className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-2"
      onKeyDown={onKeyDown}
    >
      <p id={id} role="alert" className="min-w-0 grow py-2 text-pretty break-words">
        {phase.told !== null && <span className="block">{phase.told}</span>}
        {text}
      </p>
      <span className={cn("flex min-h-9 shrink-0 items-center gap-1", noDrag)}>
        {phase._tag === "asking" && (
          <Button size="sm" variant="ghost" className="h-7 px-2.5" onClick={() => answer(false)}>
            {t("screenBar.notNow")}
          </Button>
        )}
        <Button size="sm" variant="primary" className="h-7 px-3" onClick={() => answer(true)}>
          {t(phase._tag === "asking" ? "screenBar.yes" : "screenBar.did")}
        </Button>
        {children}
      </span>
    </div>
  );
}

/** Where the beak of a question `beside` something meets the question's edge, once that has this size. */
const beakAt = ({ side, beak }: ScreenBeside, size: { width: number; height: number }) => {
  const along = beak - SCREEN_QUESTION_MARGIN;
  return (
    {
      below: { x: along, y: 0 },
      above: { x: along, y: size.height },
      right: { x: 0, y: along },
      left: { x: size.width, y: along },
    } satisfies Record<ScreenBeside["side"], ScreenSpot>
  )[side];
};

/**
 * The bot asks about a part of the screen, or shows the person a step there,
 * beside the frame around it: the bar itself, which has left its place, with
 * what the bot had to say of that part. It is seen once the app put its
 * window there, which its size decides.
 */
function QuestionBeside({
  bot,
  phase,
  beside,
  microphone,
  onAnswer,
}: {
  readonly bot: ScreenBot;
  readonly phase: Asks;
  readonly beside: ScreenBeside | null;
  readonly microphone: ReactNode;
  readonly onAnswer: (yes: boolean) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const { answer, onKeyDown } = useAnswer(onAnswer, beside !== null);
  const { color } = resolveAvatar(bot.avatar);
  const screenHeight = window.screen.height;
  const card = useRef<HTMLDivElement>(null);
  const [beak, setBeak] = useState<ScreenSpot | null>(null);
  useLayoutEffect(() => {
    const element = card.current;
    if (element === null || beside === null) return;
    setBeak(beakAt(beside, { width: element.offsetWidth, height: element.offsetHeight }));
  }, [beside]);
  const question = phase._tag === "asking" ? phase.text : null;
  const words = phase.told ?? question ?? t("screenBar.yours");
  return (
    <div className="relative" style={{ visibility: beside === null ? "hidden" : "visible" }}>
      <div
        ref={card}
        role="group"
        aria-labelledby={id}
        className="w-max"
        style={{
          ...noteLook(color, screenHeight),
          maxWidth: speechText(screenHeight).answered,
          padding: `${NOTE_ROOM.top}px ${NOTE_ROOM.side - 6}px ${NOTE_ROOM.bottom}px`,
        }}
        onKeyDown={onKeyDown}
      >
        <div id={id} role="alert" className="flex gap-2 pe-1.5">
          <BotAvatar avatar={bot.avatar} seed={bot.id} state="waiting" size={24} />
          <p className="min-w-0 text-balance break-words">{words}</p>
        </div>
        {/* A question that leaves the answers no room beside it has them on a line of their own. */}
        <div className="ms-8 mt-2 flex flex-wrap items-center justify-end gap-1.5">
          {question !== null && question !== words && (
            <p role="alert" className="me-auto min-w-0 pe-2.5 break-words">
              {question}
            </p>
          )}
          <span className="flex items-center gap-1.5">
            {microphone}
            <AnswerButton onClick={() => answer(false)}>
              {t(question === null ? "screenBar.stop" : "screenBar.notNow")}
            </AnswerButton>
            <AnswerButton yes onClick={() => answer(true)}>
              {t(question === null ? "screenBar.did" : "screenBar.yes")}
            </AnswerButton>
          </span>
        </div>
      </div>
      {beside !== null && beak !== null && <Beak color={color} side={beside.side} at={beak} />}
    </div>
  );
}

/** One answer on a note, whose colors are not the theme's. */
function AnswerButton({
  yes = false,
  onClick,
  children,
}: {
  readonly yes?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="pressable h-9 shrink-0 rounded-pill px-4 text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{
        background: yes ? speech.answer : speech.light,
        color: yes ? speech.light : speech.answer,
        outlineColor: speech.answer,
      }}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** What hangs under the bar: a surface as wide as it. */
const hanging = "rounded-[20px] border border-border bg-surface text-sm shadow-lift";

/**
 * What the bot said about nothing on the screen, as it says it: a note as
 * wide as the bar, whose beak is at the bot's face. It opens with the first
 * word and grows only downward, and stays until the person dismisses it or
 * the bot says something else.
 */
function Balloon({
  name,
  color,
  text,
  writing,
  pointed,
  onDismiss,
}: {
  readonly name: string;
  readonly color: BotColor;
  readonly text: string;
  readonly writing: boolean;
  /** Whether it is right under the bar: its beak then touches it. */
  readonly pointed: boolean;
  readonly onDismiss: () => void;
}) {
  const { t } = useI18n();
  const words = useRef<HTMLDivElement>(null);
  // Something else said starts from its beginning, however far the last was scrolled.
  const before = useRef(text);
  useLayoutEffect(() => {
    if (!text.startsWith(before.current)) words.current?.scrollTo({ top: 0 });
    before.current = text;
  }, [text]);
  return (
    <div
      className="arrive-pop relative"
      style={{
        marginTop: pointed ? speech.reach - GAP : 0,
        transformOrigin: `${FACE_AT}px ${-speech.reach}px`,
      }}
    >
      <div
        ref={words}
        // A long answer is scrolled with the keys too.
        tabIndex={0}
        role="group"
        aria-label={t("screenBar.said", { name })}
        className="max-h-80 cursor-text overflow-y-auto overscroll-contain break-words whitespace-pre-wrap select-text outline-offset-2 focus-visible:outline-2"
        style={{
          ...noteLook(color, window.screen.height),
          padding: `${NOTE_ROOM.top}px 40px ${NOTE_ROOM.bottom}px ${NOTE_ROOM.side}px`,
          outlineColor: speech.answer,
        }}
      >
        {text}
      </div>
      {/* Read out once, whole: never word by word as it comes. */}
      <span role="status" className="sr-only">
        {writing ? "" : text}
      </span>
      {pointed && <Beak color={color} side="below" at={{ x: FACE_AT, y: 0 }} />}
      <button
        type="button"
        aria-label={t("screenBar.dismiss")}
        title={t("screenBar.dismiss")}
        className="pressable absolute end-2 top-2 flex size-7 items-center justify-center rounded-pill opacity-65 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2"
        style={{ color: speech.ink, outlineColor: speech.answer }}
        onClick={onDismiss}
      >
        <Icon icon={XIcon} size="sm" />
      </button>
    </div>
  );
}

/** A quiet word from J3 Bots itself under the bar, and what the person can do about it. */
function Aside({
  alert = false,
  action,
  children,
}: {
  readonly alert?: boolean;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "arrive-pop flex origin-top items-center gap-3 px-4 py-2.5 text-muted-foreground",
        hanging,
      )}
    >
      <p role={alert ? "alert" : "status"} className="min-w-0 flex-1 text-pretty">
        {children}
      </p>
      {action}
    </div>
  );
}

/** Why the microphone is off, when the person did not turn it off. */
function WhyDeaf({ why, name }: { readonly why: Deafness; readonly name: string }) {
  const i18n = useI18n();
  switch (why) {
    case "no-microphone":
    case "failed":
      return microphoneFailureWords(why, "desktop", i18n);
    case "denied":
    case "silence":
    case "limit":
    case "signed-out":
      return i18n.t(`screenBar.deaf.${why}`);
    case "nobody":
      return i18n.t("screenBar.deaf.nobody", { name });
    case "model":
    case "too-long":
    case "unavailable":
      return i18n.t("screenBar.deaf.unavailable", { name });
  }
}

/** That the microphone starts on, or will once something can hear, and where its sound goes. */
function WhatHears({
  hears,
  name,
}: {
  readonly hears: ScreenHearing | null;
  readonly name: string;
}) {
  const { t } = useI18n();
  if (hears === null) {
    return t("screenBar.consent.hears", { name, listener: t("screenBar.consent.listener") });
  }
  const { live, phrases } = hears;
  const listener = live ?? phrases;
  if (listener === null) return t("screenBar.consent.hears.later", { name });
  return t("screenBar.consent.hears", {
    name,
    listener:
      live === null || phrases === null || live === phrases
        ? listener
        : t("screenBar.consent.listeners", { live, phrases }),
  });
}

/**
 * The first time on this computer: what the bot sees and uses, where the
 * pictures go, how to stop it, and what macOS still has to allow.
 */
function Consent({
  bar,
  phase,
  end,
  said,
  onAgree,
}: {
  readonly bar: ScreenBarState;
  readonly phase: Phase<"consent">;
  readonly end: ReactNode;
  readonly said: (said: ScreenBarSaid) => void;
  readonly onAgree: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const { bot, acts } = bar;
  const { needs, hears } = phase;
  const ready = needs.length === 0;
  return (
    <section aria-labelledby={id} className={cn("text-foreground shadow-lift", hanging, WIDTH)}>
      <header className="flex h-10 items-center gap-2 ps-1.5 pe-1 [-webkit-app-region:drag]">
        <BotAvatar avatar={bot.avatar} seed={bot.id} state="idle" size={24} />
        <h1 id={id} className="min-w-0 flex-1 truncate font-semibold">
          {t("screenBar.label", { name: bot.name })}
        </h1>
        <span className={cn("flex", noDrag)}>{end}</span>
      </header>
      <ul className="flex flex-col gap-2.5 px-4 pt-1.5 pb-3">
        <Fact icon={EyeIcon}>
          {t("screenBar.consent.sees", {
            name: bot.name,
            account: bar.account ?? t("screenBar.consent.account"),
          })}
        </Fact>
        <Fact icon={MicIcon}>
          <WhatHears hears={hears} name={bot.name} />
        </Fact>
        <Fact icon={MousePointerIcon}>
          {t(acts ? "screenBar.consent.uses" : "screenBar.pointsOnly", { name: bot.name })}
        </Fact>
        <Fact icon={OctagonPauseIcon}>
          {t(
            !acts
              ? "screenBar.consent.stop.pointsOnly"
              : bar.escapeStops
                ? "screenBar.consent.stop.escape"
                : "screenBar.consent.stop",
          )}
        </Fact>
      </ul>
      {!ready && (
        <ul
          aria-label={t("recordSheet.access")}
          className="mx-4 flex flex-col border-t border-border py-1.5"
        >
          {needs.map((permission) => (
            <li key={permission} className="flex min-h-9 items-center gap-2">
              <span className="min-w-0 flex-1 text-xs text-pretty">
                {t(`screenBar.consent.${permission}`)}
              </span>
              <Button
                size="sm"
                className="h-7 px-2.5"
                onClick={() => said({ _tag: "allow", permission })}
              >
                {t("screenBar.consent.allow")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end px-3 pb-3">
        <Button
          size="sm"
          variant="primary"
          aria-disabled={!ready || undefined}
          onClick={() => {
            if (ready) onAgree();
          }}
        >
          {t("screenBar.consent.agree", { name: bot.name })}
        </Button>
      </div>
    </section>
  );
}

function Fact({ icon, children }: { readonly icon: IconGlyph; readonly children: ReactNode }) {
  return (
    <li className="flex gap-2.5 text-pretty">
      <span className="flex h-5 items-center text-muted-foreground">
        <Icon icon={icon} size="sm" />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </li>
  );
}
