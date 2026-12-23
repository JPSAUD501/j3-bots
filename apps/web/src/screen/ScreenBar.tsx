// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_SCREEN_REQUEST_LENGTH } from "@j3-bots/contracts";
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
import { ArrowUpIcon, KeyboardIcon, MicIcon, MicOffIcon, SquareIcon, XIcon } from "lucide-react";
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
import { flushSync } from "react-dom";
import { useI18n } from "../app/context";
import { BotAvatar } from "../components/avatar/BotAvatar";
import { microphoneFailureWords } from "../components/microphoneFailure";
import { SwapText } from "../components/SwapText";
import { Button } from "../components/ui/button";
import { Icon, type IconGlyph } from "../components/ui/icon";
import { cn } from "../lib/cn";
import { LevelBars } from "../record/LevelBars";
import { hanging, noDrag, WIDTH } from "./barLook";
import { screenConsent } from "./consent";
import type { Deafness, EarsState } from "./ears";
import { standsBeside } from "./question";
import { Beak, NOTE_ROOM, noteLook } from "./Speech";
import { VoiceString } from "./VoiceString";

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

/** The space between the bar and what hangs under it, in px. */
const GAP = 6;
/** Where the beak of what the bot says stands along the bar, in px: at its face, clear of the note's corner. */
const FACE_AT = 28;

/** How long the bot works with nothing said before the line owns up to it, in ms. */
const STILL_LOOKING = 3000;

/**
 * How long a question shows before it can be answered, and Write and the bar's
 * last button before they take a press, in ms: they come up where another
 * button was, and a press meant for that must not say yes, open the field,
 * stop what was just sent, nor close the bar.
 */
const ARMS_AFTER = 350;

/** What stands between the bar's face and its buttons. */
type Mode = "asking" | "over" | "field" | "line";

type Phase<Tag extends ScreenBarState["phase"]["_tag"]> = Extract<
  ScreenBarState["phase"],
  { readonly _tag: Tag }
>;

/** The problems no other request gets past. */
const OVER: ReadonlySet<ScreenProblem> = new Set(["insecure", "update", "bot"]);

/** Whether the bot waits for a request. */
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

/** The field is there only while they write, or where nothing hears them. */
const modeOf = (bar: ScreenBarState, hears: boolean, writes: boolean): Mode => {
  if (bar.phase._tag === "asking" || bar.phase._tag === "yours") return "asking";
  if (bar.phase._tag === "problem" && OVER.has(bar.phase.problem)) return "over";
  return writes || (!hears && rests(bar)) ? "field" : "line";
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
      return ears._tag === "on" && ears.takes ? "listening" : "thinking";
    case "working":
      if (balloon?.writing === true) return "speaking";
      return phase.doing === null ? "thinking" : "working";
    case "ready":
    case "stopped":
      return ears._tag === "on" && ears.takes ? "listening" : "idle";
    case "consent":
    case "waiting":
      return "idle";
  }
};

/**
 * The bar of a bot on the person's screen (decision 0192): its face, what it
 * is at with the string it hears them through, and round buttons that keep
 * their places, with what it said hanging below. Everything it shows comes
 * from the app; what is the page's own is the microphone and the field's
 * text. While the microphone is on there is no field until they ask for it,
 * with its button or the shortcut, or begin to type.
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
  const hears = ears._tag === "on";
  const worded = hears ? ears.worded : 0;
  const resting = rests(bar);
  const atWork = !resting && phase._tag !== "stopped";
  const [text, setText] = useState("");
  const written = text.trim() !== "";
  // They asked for the field.
  const [writing, setWriting] = useState(false);
  // They took it, and the bot waits for what they write: until they speak instead.
  const [claim, setClaim] = useState<{ readonly worded: number } | null>(null);
  const claims = () => setClaim({ worded });
  const leaveField = () => {
    setWriting(false);
    setClaim(null);
  };
  // At rest their words may be ones from before, still on their way: only the bot's work ends the field there.
  if (claim !== null && !written && worded > claim.worded) {
    if (atWork) leaveField();
    else setClaim(null);
  }
  const [worked, setWorked] = useState(atWork);
  if (worked !== atWork) {
    setWorked(atWork);
    // The bot begins at what they said: the line shows what it does, unless they took the field since.
    if (atWork && !written && claim === null) leaveField();
  }
  // The field is to take the keys: as it first shows, and each time they ask for it.
  const [takes, setTakes] = useState(true);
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

  const mode = modeOf(bar, hears, writing);
  const armed = useArmed(busy(bar) ? "stop" : "close");
  const typed = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (phase._tag === "consent" || mode === "asking" || mode === "over") return;
    // Where something is written, the keys are its own.
    if (event.target instanceof Element && event.target.matches("input, textarea")) return;
    if (event.key === "Escape") {
      // One meant to stop the bot does not close the bar.
      if (!resting || !armed) return;
      // What they have half written is not lost with the bar.
      if (written) write();
      else said({ _tag: "close" });
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // The field has the keys before the letter is written, so it goes there. "Dead" begins an accent.
    if (event.key === "Dead" || event.key.trim().length === 1) flushSync(write);
  });
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => typed(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  const form = useId();

  const deaf = ears._tag === "off" ? ears.why : null;
  const ends = (what: ScreenBarSaid) => {
    // Stopped halfway through writing, they go on with it.
    if (written) setTakes(true);
    said(what);
  };
  const end = <EndButton bar={bar} armed={armed} said={ends} />;

  if (phase._tag === "consent") {
    return <screenConsent.Component bar={bar} phase={phase} end={end} said={said} />;
  }

  /** What the empty field says. */
  const invitation =
    phase._tag === "opening" && !hears
      ? t("screenBar.opening")
      : resting || phase._tag === "opening"
        ? t("screenBar.ask", { name: bot.name })
        : t("screenBar.askElse");
  /** What they can say in place of a press on an answer. */
  const aloud =
    hears && ears.takes
      ? t(phase._tag === "yours" ? "screenBar.sayDone" : "screenBar.sayYesNo")
      : null;
  const answer = (yes: boolean) =>
    said(phase._tag === "asking" ? { _tag: "answer", yes } : { _tag: yes ? "did" : "stop" });
  // Nothing does with no run there, unless one is on its way.
  const canHear = bar.hears !== null || ears._tag === "on";
  if (asks && standsBeside(bar)) {
    return (
      <QuestionBeside
        key={keyOf(phase)}
        bot={bot}
        phase={phase}
        beside={bar.beside}
        microphone={
          canHear && hears && <Microphone ears={ears} meter onNote onClick={onMicrophone} />
        }
        aloud={aloud}
        onAnswer={answer}
      />
    );
  }

  const microphone = canHear && (
    <Microphone
      ears={ears}
      meter={mode !== "line"}
      onClick={() => {
        // With nothing written, turned on it is to speak, and turned off to write.
        if (!written) leaveField();
        if (hears) setTakes(true);
        onMicrophone();
      }}
    />
  );
  const request = (sent: ScreenBarSaid) => {
    said(sent);
    onWrote();
  };
  const problem =
    phase._tag === "problem" ? t(`screenProblem.${phase.problem}`, { name: bot.name }) : null;

  return (
    <div className={cn("flex flex-col gap-1.5", WIDTH)}>
      <section
        aria-label={t("screenBar.label", { name: bot.name })}
        className="flex min-h-10 flex-wrap items-center gap-x-2 rounded-[20px] border border-border bg-surface ps-1.5 pe-1 text-sm text-foreground shadow-lift [-webkit-app-region:drag]"
      >
        <BotAvatar
          avatar={bot.avatar}
          seed={bot.id}
          state={faceOf(bar, ears)}
          size={28}
          className="my-1.25 self-start"
        />
        {asks ? (
          <Question key={keyOf(phase)} phase={phase} aloud={aloud} onAnswer={answer} />
        ) : mode === "field" ? (
          <Field
            id={form}
            text={text}
            takes={takes}
            onTaken={() => setTakes(false)}
            // With the microphone on, one who has written nothing may be speaking.
            holds={!hears || written || claim !== null}
            onPress={claims}
            placeholder={invitation}
            onText={(next) => {
              setText(next);
              // What is being written stays in sight, whatever the bot begins at meanwhile.
              if (next !== "") setWriting(true);
            }}
            onTyping={(on) => said({ _tag: "typing", on })}
            onLost={() => setClaim(null)}
            onSend={() => {
              request({ _tag: "write", text: text.trim() });
              setText("");
              leaveField();
            }}
            onLeave={() => {
              if (text !== "") {
                setText("");
                setClaim(null);
              } else if (resting && !hears) said({ _tag: "close" });
              else leaveField();
            }}
          />
        ) : mode === "over" ? (
          <p role="alert" className="min-w-0 flex-1 py-2 text-pretty">
            {problem}
          </p>
        ) : (
          <Line bar={bar} ears={ears} />
        )}
        {/* The same buttons in the same places whatever stands before them: none moves under a press. */}
        <span className={cn("flex h-9.5 shrink-0 items-center gap-0.5 self-start", noDrag)}>
          {mode === "field" && written ? (
            <Button
              type="submit"
              form={form}
              size="icon-sm"
              variant="primary"
              aria-label={t("screenBar.send")}
              title={t("screenBar.send")}
              className="size-7"
            >
              <Icon icon={ArrowUpIcon} size="sm" />
            </Button>
          ) : (
            (mode === "line" || (mode === "field" && (hears || !resting))) && (
              <WriteButton
                writing={mode === "field"}
                onClick={mode === "field" ? leaveField : write}
              />
            )
          )}
          {mode !== "over" && microphone}
          {end}
        </span>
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

/** The press that puts the field in the string's place, and takes it away again. */
function WriteButton({
  writing,
  onClick,
}: {
  readonly writing: boolean;
  readonly onClick: () => void;
}) {
  const { t } = useI18n();
  // It comes up where Send was.
  const seen = useSeen();
  return (
    <Button
      size="icon-sm"
      variant="ghost-muted"
      aria-pressed={writing}
      aria-label={t("screenBar.write")}
      title={t("screenBar.write")}
      className={cn("size-7", writing && "bg-muted text-foreground")}
      onClick={() => {
        if (seen) onClick();
      }}
    >
      <Icon icon={KeyboardIcon} size="sm" />
    </Button>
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

/** The microphone: the press that turns it on or off, and how loud it is where no string shows that. */
function Microphone({
  ears,
  meter,
  onNote = false,
  onClick,
}: {
  readonly ears: EarsState;
  /** Nothing else shows how loud it is. */
  readonly meter: boolean;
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
      className={cn("size-7", on && (ears.takes ? "text-accent" : "opacity-60"))}
      {...(onNote && { style: { color: speech.answer } })}
      onClick={onClick}
    >
      {!on ? (
        <Icon icon={MicOffIcon} size="sm" />
      ) : meter ? (
        <LevelBars level={ears.level} label={t("recorder.voice")} className="h-4 gap-0.5" />
      ) : (
        <Icon icon={MicIcon} size="sm" />
      )}
    </Button>
  );
}

/** What the bot is at, in one line that changes in place, and the string it hears the person through. */
function Line({ bar, ears }: { readonly bar: ScreenBarState; readonly ears: EarsState }) {
  const { t } = useI18n();
  const { bot, phase } = bar;
  const quiet = phase._tag === "working" && phase.doing === null;
  const [late, setLate] = useState(false);
  if (!quiet && late) setLate(false);
  useEffect(() => {
    if (!quiet) return;
    const timer = window.setTimeout(() => setLate(true), STILL_LOOKING);
    return () => window.clearTimeout(timer);
  }, [quiet]);
  const words = ((): { readonly text: string; readonly muted: boolean } | null => {
    if (phase._tag === "waiting")
      return { text: t("screenBar.waiting", { name: bot.name }), muted: false };
    if (phase._tag === "stopped") return { text: t("screenBar.stopped"), muted: true };
    // A request waits for the screen, which GNOME may still be asking about.
    if (phase._tag === "opening" && phase.asked)
      return { text: t("screenBar.opening"), muted: true };
    if (phase._tag === "working") {
      if (phase.doing !== null) return { text: phase.doing, muted: false };
      return { text: t(late ? "screenBar.stillLooking" : "screenBar.looking"), muted: true };
    }
    if (ears._tag === "off") return null;
    if (!ears.takes) return { text: t("screenBar.microphone.starting"), muted: true };
    // Until they have spoken once: what to do here.
    return ears.worded === 0 && phase._tag !== "problem"
      ? { text: t("screenBar.speak"), muted: true }
      : null;
  })();
  return (
    <div className="flex min-h-9.5 min-w-0 flex-1 items-center">
      <span
        role="status"
        // What drags the window shows no tooltip, and this one has the words whole.
        className={cn("flex min-w-0", words !== null && "me-2.5", noDrag)}
        {...(words !== null && { title: words.text })}
      >
        {words !== null ? (
          <SwapText
            text={words.text}
            className={cn("swap-in", words.muted && "text-muted-foreground")}
          />
        ) : (
          <span className="sr-only">{t("screenBar.hears", { name: bot.name })}</span>
        )}
      </span>
      {ears._tag === "on" && (
        <VoiceString
          level={ears.level}
          taut={ears.takes}
          color={`var(--bot-${resolveAvatar(bot.avatar).color})`}
        />
      )}
    </div>
  );
}

/**
 * Where the person writes. It says whether they do, while which the bot
 * presses no keys, and that they no longer do when it goes: they do when it
 * has the keys and `holds` for them.
 */
function Field({
  id,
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
}: {
  /** The form's, which the bar's Send submits. */
  readonly id: string;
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
}) {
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
    const field = input.current;
    field?.focus({ preventScroll: true });
    // What is there already is gone on with.
    field?.setSelectionRange(field.value.length, field.value.length);
    taken();
  }, [takes]);
  const empty = text.trim() === "";
  const writes = keys && holds;
  useEffect(() => tell(writes), [writes]);
  // Taken off the page with the keys still in it, a field tells no blur.
  useEffect(() => () => tell(false), []);
  return (
    <form
      id={id}
      className="swap-in flex min-w-0 flex-1 items-center"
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
  aloud,
  onAnswer,
}: {
  readonly phase: Asks;
  /** What they can say instead; null while nothing hears them. */
  readonly aloud: string | null;
  readonly onAnswer: (yes: boolean) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const { answer, onKeyDown } = useAnswer(onAnswer);
  // A step that says what to do needs no "Your turn" under it.
  const text =
    phase._tag === "asking" ? phase.text : phase.told === null ? t("screenBar.yours") : null;
  return (
    <>
      <p id={id} role="alert" className="min-w-0 flex-1 py-2 text-pretty break-words">
        {phase.told !== null && <span className="block">{phase.told}</span>}
        {text}
      </p>
      {/* Read before the bar's own buttons, and drawn under them. */}
      <div
        role="group"
        aria-labelledby={id}
        className={cn("order-last flex basis-full items-center gap-1 ps-9 pe-0.5 pb-1.5", noDrag)}
        onKeyDown={onKeyDown}
      >
        <span className="me-auto text-xs text-muted-foreground">{aloud}</span>
        {phase._tag === "asking" && (
          <Button size="sm" variant="ghost" className="h-7 px-2.5" onClick={() => answer(false)}>
            {t("screenBar.notNow")}
          </Button>
        )}
        <Button size="sm" variant="primary" className="h-7 px-3" onClick={() => answer(true)}>
          {t(phase._tag === "asking" ? "screenBar.yes" : "screenBar.did")}
        </Button>
      </div>
    </>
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
  aloud,
  onAnswer,
}: {
  readonly bot: ScreenBot;
  readonly phase: Asks;
  readonly beside: ScreenBeside | null;
  readonly microphone: ReactNode;
  /** What they can say instead; null while nothing hears them. */
  readonly aloud: string | null;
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
          <span className="flex flex-wrap items-center justify-end gap-1.5">
            {microphone}
            {aloud !== null && <span className="pe-1 text-[15px] font-normal">{aloud}</span>}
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
