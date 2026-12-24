// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  ScreenBar as ScreenBarState,
  ScreenBarSaid,
  ScreenProblem,
  ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import { botSkin, resolveAvatar } from "@j3-bots/design-tokens";
import { ArrowUpIcon, KeyboardIcon, MicIcon, MicOffIcon, SquareIcon, XIcon } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useI18n } from "../app/context";
import { microphoneFailureWords } from "../components/microphoneFailure";
import { SwapText } from "../components/SwapText";
import { Icon } from "../components/ui/icon";
import { cn } from "../lib/cn";
import { useAnswer, useArmed, useSeen } from "./arming";
import { Balloon } from "./Balloon";
import { BarBody, type BarSize, EYE_AT } from "./BarBody";
import { type BarButton, Buttons, Round, STEP, Worded } from "./BarButtons";
import { EYE, type Mood } from "./barEye";
import { BarField } from "./BarField";
import { AFTER_EYE, AFTER_EYE_PX, noDrag } from "./barLook";
import type { Pointed } from "./barPointer";
import { screenConsent } from "./consent";
import type { Deafness, EarsState } from "./ears";
import { questionBeside, standsBeside } from "./question";
import type { Asks } from "./QuestionBeside";
import { VoiceBars } from "./VoiceBars";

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
  /** What the app last saw of the pointer, anew each time: whether it is over the bar. */
  readonly pointed?: Pointed | null;
  /** The bar goes: its window is about to. */
  readonly leaves?: boolean;
  readonly said: (said: ScreenBarSaid) => void;
  /** The room it takes, before it grows into it. */
  readonly onSize?: (size: BarSize) => void;
}

/** How long the bot works with nothing said before the bar owns up to it, in ms. */
const STILL_LOOKING = 3000;
/** How long the microphone may take to open before the bar says that it does, in ms. */
const OPENS_WITHIN = 600;
/** How long the bot smiles once it is done, in ms. */
const SMILES = 1700;
/** The longest problem that leaves room for its button beside it, in characters. */
const SHORT = 30;

/** What the bar is for now. */
type Mode = "asking" | "over" | "field" | "line";

/**
 * What the bar says, between the eye and the round buttons its end carries:
 * it is uncovered as these make room for it. `coming` is the room of those
 * that come out before them; null where it has none that stay. The ring around
 * a button at its end keeps its 3 px.
 */
const uncovered = (coming: number | null): CSSProperties => {
  const end = coming === null ? "-99px" : `calc((0 - var(--bar-end) - ${coming}) * 1px - 3px)`;
  return {
    clipPath: `inset(-9px ${end} -9px calc(var(--bar-eye-at) - ${AFTER_EYE_PX - EYE / 2 - 5}px))`,
  };
};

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

/** The field is there only while they write, or where it `rests` on the bar. */
const modeOf = ({ phase }: ScreenBarState, writes: boolean, rests: boolean): Mode => {
  if (phase._tag === "asking" || phase._tag === "yours") return "asking";
  if (phase._tag === "problem" && OVER.has(phase.problem)) return "over";
  return writes || rests ? "field" : "line";
};

/** What the bot's eye says. */
const moodOf = (
  { phase, balloon }: ScreenBarState,
  ears: EarsState,
  mode: Mode,
  finished: boolean,
): Mood => {
  if (phase._tag === "problem") return "problem";
  if (phase._tag === "asking" || phase._tag === "yours") return phase._tag;
  if (mode === "field") return "typing";
  switch (phase._tag) {
    case "working":
      if (balloon?.writing === true) return "telling";
      return phase.doing === null ? "thinking" : "doing";
    case "opening":
      return ears._tag === "on" && ears.takes ? "listening" : "opening";
    case "ready":
      if (finished) return "done";
      if (ears._tag === "off") return "deaf";
      return ears.takes ? "listening" : "opening";
    case "stopped":
      return "resting";
    case "consent":
    case "waiting":
      return "listening";
  }
};

/** Whether the bot has just done what it was asked, for as long as it is glad of it. */
const useFinished = ({ phase }: ScreenBarState): boolean => {
  const [was, setWas] = useState({ tag: phase._tag, finished: false });
  if (was.tag !== phase._tag) {
    setWas({ tag: phase._tag, finished: was.tag === "working" && phase._tag === "ready" });
  }
  const { finished } = was;
  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(() => setWas((now) => ({ ...now, finished: false })), SMILES);
    return () => window.clearTimeout(timer);
  }, [finished]);
  return finished;
};

/** Whether `is` has been so for `after` ms. */
const useLate = (is: boolean, after: number): boolean => {
  const [late, setLate] = useState(false);
  if (!is && late) setLate(false);
  useEffect(() => {
    if (!is) return;
    const timer = window.setTimeout(() => setLate(true), after);
    return () => window.clearTimeout(timer);
  }, [is, after]);
  return late;
};

/**
 * The bar of a bot on the person's screen: the bot itself, hanging from the
 * top edge, its eye saying what it is at and its lower edge moved by the
 * person's voice. While it hears them it says so, with bars that their voice
 * moves; its other words are what the bot has to say, and at rest its buttons come out as the pointer or the keys come to it. Everything
 * it shows comes from the app; what is the page's own is the microphone and
 * the field's text. While the microphone is on there is no field until they
 * ask for it, with its button or the shortcut, or begin to type.
 */
export function ScreenBar({
  bar,
  ears,
  onMicrophone,
  onWrote,
  focus,
  tellsPointsOnly,
  pointed = null,
  leaves = false,
  said,
  onSize = () => {},
}: ScreenBarProps) {
  const { t } = useI18n();
  const { bot, phase } = bar;
  const asks = phase._tag === "asking" || phase._tag === "yours";
  const hears = ears._tag === "on";
  const worded = hears ? ears.worded : 0;
  const resting = rests(bar);
  const atWork = !resting && phase._tag !== "stopped";
  /** The words that did not fit as the pointer came to them: a tooltip has all of them. */
  const [cut, setCut] = useState<string | null>(null);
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
    // The bot begins at what they said: the bar shows what it does, unless they took the field since.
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

  // It heard them at some time since the bar came: that it no longer does is worth a word.
  const [heard, setHeard] = useState(hears);
  if (hears && !heard) setHeard(true);
  const why = ears._tag === "off" ? ears.why : null;
  // Nothing does with no run there, unless one is on its way.
  const canHear = bar.hears !== null || hears;
  // With nobody to hear them, turning it on would do nothing: there is the field.
  const deaf = !hears && canHear && (why === null ? heard : why !== "nobody");

  const finished = useFinished(bar);
  // Writing is all they can do: the field is what the bar is at rest, and nothing is behind it.
  const fieldRests = phase._tag === "ready" && !hears && !deaf;
  const mode = modeOf(bar, writing, fieldRests && !finished);
  // Write comes up where Send was.
  const settled = useSeen(mode);
  const working = busy(bar);
  /** Send is there. */
  const sends = mode === "field" && written;
  const armed = useArmed(sends ? "send" : working ? "stop" : "close");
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
  const late = useLate(phase._tag === "working" && phase.doing === null, STILL_LOOKING);
  /** What they say is heard; until then the microphone is on its way. */
  const listening = hears && ears.takes;
  const slow = useLate(hears && !ears.takes, OPENS_WITHIN);

  /** What they can say in place of a press on an answer. */
  const aloud =
    hears && ears.takes
      ? t(phase._tag === "yours" ? "screenBar.sayDone" : "screenBar.sayYesNo")
      : null;
  const answer = (yes: boolean) =>
    said(phase._tag === "asking" ? { _tag: "answer", yes } : { _tag: yes ? "did" : "stop" });
  if (asks && standsBeside(bar)) {
    return (
      <questionBeside.Component
        key={keyOf(phase)}
        bot={bot}
        phase={phase}
        beside={bar.beside}
        ears={ears}
        aloud={aloud}
        onMicrophone={onMicrophone}
        onAnswer={answer}
        onSize={(size) => onSize({ bar: { aside: 0, ...size }, under: null })}
      />
    );
  }

  const { color } = resolveAvatar(bot.avatar);
  const press = (what: ScreenBarSaid) => () => {
    if (!armed) return;
    // Stopped halfway through writing, they go on with it.
    if (written) setTakes(true);
    said(what);
  };
  const stop = (
    <Round
      icon={SquareIcon}
      filled
      solid
      label={t("screenBar.stop")}
      title={t(bar.escapeStops ? "screenBar.stop.escape" : "screenBar.stop")}
      onClick={press({ _tag: "stop" })}
    />
  );
  const close = (solid: boolean) => (
    <Round
      icon={XIcon}
      solid={solid}
      label={t("screenBar.close")}
      onClick={press({ _tag: "close" })}
    />
  );
  const body = {
    skin: botSkin(color),
    stand: bar.stand,
    level: hears ? ears.level : null,
    pointed,
    leaves,
    label: t("screenBar.label", { name: bot.name }),
    onDrag: (held: ScreenSpot | null) => said({ _tag: "drag", held }),
    onSize,
  };

  if (phase._tag === "consent") {
    return (
      <BarBody {...body} mood="listening" alone={false} reaches={0} under={null}>
        {() => <screenConsent.Component bar={bar} phase={phase} end={close(false)} said={said} />}
      </BarBody>
    );
  }

  const request = (sent: ScreenBarSaid) => {
    said(sent);
    onWrote();
  };
  /** Why nothing hears them, when they did not turn the microphone off. */
  const reason = why === null ? null : <WhyDeaf why={why} name={bot.name} />;
  const words = wordsOf();
  const problem =
    phase._tag === "problem" ? t(`screenProblem.${phase.problem}`, { name: bot.name }) : null;
  /** What J3 Bots itself has to say under the bar's own words, or under the field. */
  const aside =
    mode === "field"
      ? (problem ?? reason ?? notice())
      : (reason ?? (words?.whole === true ? null : notice()));
  const again =
    phase._tag === "problem" && phase.again ? (
      <Armed key={phase.problem} onClick={() => request({ _tag: "again" })}>
        {t("screenBar.again")}
      </Armed>
    ) : null;
  const beside = mode === "line" && problem !== null && problem.length <= SHORT;

  /** What the bar says, `whole` where it is not cut to one line; null for the eye alone. */
  function wordsOf(): { readonly text: string; readonly whole?: true } | null {
    switch (phase._tag) {
      case "problem":
        return { text: t(`screenProblem.${phase.problem}`, { name: bot.name }), whole: true };
      case "waiting":
        return { text: t("screenBar.waiting", { name: bot.name }) };
      case "stopped":
        return { text: t("screenBar.stopped") };
      case "working":
        if (phase.doing !== null) return { text: phase.doing };
        return late ? { text: t("screenBar.stillLooking") } : null;
      case "ready":
        if (finished) return bar.balloon === null ? { text: t("screenBar.finished") } : null;
        if (deaf) return { text: t("screenBar.deaf") };
        break;
    }
    const told = notice();
    if (told !== null) return { text: told, whole: true };
    if (listening) return { text: t("screenBar.listening") };
    return slow ? { text: t("screenBar.microphone.starting") } : null;
  }
  function notice(): string | null {
    if (phase._tag === "opening" && phase.asks) return t("screenBar.gnomeAsks");
    return tellsPointsOnly && resting && bar.balloon === null
      ? t("screenBar.pointsOnly", { name: bot.name })
      : null;
  }
  /** What the eye alone says, to those who do not see it. */
  const silent =
    phase._tag === "working"
      ? t("screenBar.looking")
      : phase._tag === "opening"
        ? t("screenBar.opening")
        : listening
          ? t("screenBar.listening")
          : hears
            ? t("screenBar.microphone.starting")
            : "";

  const deafAtRest = phase._tag === "ready" && deaf && !finished;
  const listens = deafAtRest && mode === "line";
  /** The bars that move with their voice, for as long as it is heard. */
  const voiced = listening && mode === "line" && phase._tag !== "problem" && !finished;
  const alone = mode === "line" && words === null && !voiced && !working;
  // Where the bar is at a loss, the ways out of it are in sight, and nothing moves as the pointer comes.
  const lost = mode !== "over" && !written && (phase._tag === "problem" || deafAtRest);
  const stays = lost || mode === "over" || mode === "field";
  const offered: ReadonlyArray<BarButton | false> = [
    mode !== "over" &&
      mode !== "asking" &&
      !(mode === "field" && fieldRests) && {
        key: "write",
        comes: !lost,
        button: (
          <Round
            icon={KeyboardIcon}
            label={t("screenBar.write")}
            pressed={mode === "field"}
            onClick={() => {
              if (settled) (mode === "field" ? leaveField : write)();
            }}
          />
        ),
      },
    mode !== "over" &&
      mode !== "asking" &&
      canHear &&
      !lost && {
        key: "microphone",
        comes: true,
        button: (
          <Round
            icon={hears ? MicIcon : MicOffIcon}
            label={t(hears ? "screenBar.microphone.off" : "screenBar.microphone.on")}
            {...(hears &&
              ears.by !== null && {
                title: t("screenBar.microphone.heardBy", { account: ears.by }),
              })}
            onClick={() => {
              // With nothing written, turned on it is to speak.
              if (!written) leaveField();
              if (hears) setTakes(true);
              onMicrophone();
            }}
          />
        ),
      },
    sends && {
      key: "send",
      comes: false,
      button: <Round icon={ArrowUpIcon} solid label={t("screenBar.send")} form={form} />,
    },
    working
      ? { key: "stop", comes: false, button: stop }
      : // Beside Send it would look as much the one to press: Escape is there.
        !sends && { key: "close", comes: !stays, button: close(true) },
  ];
  const buttons = offered.filter((each) => each !== false);
  /** The room of the buttons that come out. */
  const come = buttons.filter(({ comes }) => comes).length * STEP;
  const constant = buttons.some(({ comes }) => !comes);

  return (
    <BarBody
      {...body}
      mood={moodOf(bar, ears, mode, finished)}
      alone={alone}
      reaches={constant ? come : 0}
      under={
        bar.balloon !== null && (
          <Balloon
            name={bot.name}
            color={color}
            text={bar.balloon.text}
            writing={bar.balloon.writing}
            onDismiss={() => said({ _tag: "dismiss" })}
          />
        )
      }
    >
      {(out) => (
        <>
          <div
            className={cn("flex min-h-10 items-center pe-2", AFTER_EYE)}
            style={{ width: alone && !out ? 2 * EYE_AT.alone : undefined }}
          >
            <div
              className="flex flex-1 items-center"
              style={uncovered(constant ? (out ? come : 0) : null)}
            >
              {voiced && (
                <span className={cn("swap-in", words === null ? "pe-2" : "pe-2.5")}>
                  <VoiceBars />
                </span>
              )}
              {asks ? (
                <Question key={keyOf(phase)} phase={phase} />
              ) : mode === "field" ? (
                <BarField
                  id={form}
                  text={text}
                  takes={takes}
                  onTaken={() => setTakes(false)}
                  // With the microphone on, one who has written nothing may be speaking.
                  holds={!hears || written || claim !== null}
                  onPress={claims}
                  placeholder={
                    phase._tag === "opening" && !hears
                      ? t("screenBar.opening")
                      : resting || phase._tag === "opening"
                        ? t("screenBar.ask", { name: bot.name })
                        : t("screenBar.askElse")
                  }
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
                    } else if (fieldRests) said({ _tag: "close" });
                    else leaveField();
                  }}
                />
              ) : (
                <span
                  role={phase._tag === "problem" ? "alert" : "status"}
                  // Where the system drags the bar, its words show no tooltip unless they are left out of that.
                  className={cn("flex", noDrag, words === null && "sr-only")}
                  title={words !== null && words.text === cut ? cut : undefined}
                  onPointerOver={({ target }) => {
                    if (words === null || !(target instanceof Element)) return;
                    setCut(target.scrollWidth > target.clientWidth ? words.text : null);
                  }}
                >
                  {words === null ? (
                    silent
                  ) : words.whole ? (
                    <span className="swap-in max-w-[270px] py-2.5 text-pretty">{words.text}</span>
                  ) : (
                    <SwapText hugs text={words.text} className="swap-in max-w-[270px]" />
                  )}
                </span>
              )}
              {listens && (
                <span className="ps-2.5">
                  <Armed title={t("screenBar.microphone.on")} onClick={onMicrophone}>
                    <Icon icon={MicOffIcon} size="sm" />
                    {t("screenBar.listen")}
                  </Armed>
                </span>
              )}
              {beside && again !== null && <span className="ps-2.5">{again}</span>}
            </div>
            <Buttons out={out} alone={alone} buttons={buttons} />
          </div>
          {aside !== null && (
            <p
              role={reason === null && problem === null ? "status" : "alert"}
              className={cn(
                "-mt-1 w-0 min-w-[max(100%,17rem)] pe-3 pb-3 text-xs font-normal text-pretty",
                AFTER_EYE,
              )}
            >
              {aside}
            </p>
          )}
          {asks && <Answers key={keyOf(phase)} phase={phase} aloud={aloud} onAnswer={answer} />}
          {!beside && again !== null && <div className="flex justify-end pe-2 pb-2">{again}</div>}
        </>
      )}
    </BarBody>
  );
}

/** A button that comes up where another may have been pressed. */
function Armed({
  onClick,
  ...button
}: {
  readonly title?: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const seen = useSeen("button");
  return (
    <Worded
      {...button}
      onClick={() => {
        if (seen) onClick();
      }}
    />
  );
}

/** What one is known by: another is asked anew. */
const keyOf = (phase: Asks) => `${phase.told ?? ""} ${phase._tag === "asking" ? phase.text : ""}`;

/** What the bot asks before it goes on, or the step it waits for the person to do. */
function Question({ phase }: { readonly phase: Asks }) {
  const { t } = useI18n();
  // A step that says what to do needs no "Your turn" under it.
  const text =
    phase._tag === "asking" ? phase.text : phase.told === null ? t("screenBar.yours") : null;
  return (
    <p
      role="alert"
      className="swap-in min-w-40 max-w-[270px] flex-1 py-2.5 text-pretty break-words"
    >
      {phase.told !== null && <span className="block">{phase.told}</span>}
      {text}
    </p>
  );
}

function Answers({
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
  const { answer, onKeyDown } = useAnswer(onAnswer);
  const asking = phase._tag === "asking";
  return (
    <div
      role="group"
      aria-label={asking ? phase.text : (phase.told ?? t("screenBar.yours"))}
      className={cn("swap-in -mt-0.5 flex items-center gap-1.5 pe-2 pb-2", AFTER_EYE)}
      onKeyDown={onKeyDown}
    >
      <span className="me-auto flex items-center gap-2 pe-3 text-xs font-normal whitespace-nowrap">
        {aloud !== null && <VoiceBars />}
        {aloud}
      </span>
      {asking && <Worded onClick={() => answer(false)}>{t("screenBar.notNow")}</Worded>}
      <Worded solid onClick={() => answer(true)}>
        {t(asking ? "screenBar.yes" : "screenBar.did")}
      </Worded>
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
