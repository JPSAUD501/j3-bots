// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import {
  READER_SIZES,
  type ReaderLook,
  type ReaderSpacing,
  type ReaderTheme,
} from "@j3-bots/desktop-bridge/reader";
import type { KeyWith } from "@j3-bots/i18n";
import { AArrowDownIcon, AArrowUpIcon, PauseIcon, PlayIcon, SquareIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Icon } from "../../../components/ui/icon";
import { Segmented } from "../../../components/ui/segmented";
import { Select } from "../../../components/ui/select";
import { type DesktopReaderBridge, desktopReader } from "../../../live/desktopReader";
import { setReaderLook, useReaderLook } from "./readerLook";

// Reader mode's controls in the side panel, as Chrome's reading mode has
// them: the article's typeface, size, spacing and colors, the same in every
// tab, and reading it aloud with the sentence being read marked in the
// article, and its word where the voice says which.

const THEMES: ReadonlyArray<{
  readonly theme: ReaderTheme;
  readonly label: KeyWith;
  /** The swatch: its paper and its ink; the default's half of each. */
  readonly swatch: string;
}> = [
  {
    theme: "default",
    label: "desktopBrowser.reader.default",
    swatch: "linear-gradient(135deg, #fbfaf7 50%, #1d1c1a 50%)",
  },
  { theme: "light", label: "desktopBrowser.reader.light", swatch: "#fbfaf7" },
  { theme: "dark", label: "desktopBrowser.reader.dark", swatch: "#1d1c1a" },
  { theme: "sepia", label: "desktopBrowser.reader.sepia", swatch: "#f4ecd8" },
];

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export function ReaderPanel({
  tab,
  command,
}: {
  readonly tab: DesktopBrowserTab | null;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  return desktopReader === null ? null : (
    <Controls bridge={desktopReader} tab={tab} command={command} />
  );
}

function Controls({
  bridge,
  tab,
  command,
}: {
  readonly bridge: DesktopReaderBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const look = useReaderLook();
  const reading = tab !== null && tab.reader === "on" && !tab.botOn ? tab.ref : null;

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {reading === null && (
          <div className="flex flex-col items-start gap-3 py-3">
            <p className="text-muted-foreground">
              {t(
                tab !== null && tab.reader === "available" && !tab.botOn
                  ? "desktopBrowser.reader.off"
                  : "desktopBrowser.reader.none",
              )}
            </p>
            {tab !== null && tab.reader === "available" && !tab.botOn && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => command({ _tag: "reader", tab: tab.ref, on: true })}
              >
                {t("desktopBrowser.reader.turnOn")}
              </Button>
            )}
          </div>
        )}
        {look !== null && <LookSettings look={look} />}
      </div>
      <ReadAloud bridge={bridge} reading={reading} />
    </>
  );
}

/** How the articles look, each part changed alone. */
function LookSettings({ look }: { readonly look: ReaderLook }) {
  const { t } = useI18n();
  const change = (next: Partial<ReaderLook>) => setReaderLook({ ...look, ...next });
  const spacing = (labels: Record<ReaderSpacing, KeyWith>) =>
    (["standard", "loose", "veryLoose"] as const).map((value) => ({
      value,
      label: t(labels[value]),
    }));
  return (
    <>
      <Setting label={t("desktopBrowser.reader.font")}>
        {(labelledBy) => (
          <Segmented
            value={look.font}
            onChange={(font) => change({ font })}
            labelledBy={labelledBy}
            options={[
              { value: "serif", label: t("desktopBrowser.reader.serif") },
              { value: "sans", label: t("desktopBrowser.reader.sans") },
            ]}
          />
        )}
      </Setting>
      <Setting label={t("desktopBrowser.reader.size")}>
        {(labelledBy) => (
          <div role="group" aria-labelledby={labelledBy} className="flex items-center gap-2">
            <StepButton
              icon={AArrowDownIcon}
              label={t("desktopBrowser.reader.smaller")}
              disabled={look.size === 0}
              onClick={() => change({ size: look.size - 1 })}
            />
            <output className="min-w-12 text-center tabular-nums">{READER_SIZES[look.size]}</output>
            <StepButton
              icon={AArrowUpIcon}
              label={t("desktopBrowser.reader.larger")}
              disabled={look.size === READER_SIZES.length - 1}
              onClick={() => change({ size: look.size + 1 })}
            />
          </div>
        )}
      </Setting>
      <Setting label={t("desktopBrowser.reader.lines")}>
        {(labelledBy) => (
          <Segmented
            value={look.lines}
            onChange={(lines) => change({ lines })}
            labelledBy={labelledBy}
            options={spacing({
              standard: "desktopBrowser.reader.standard",
              loose: "desktopBrowser.reader.loose",
              veryLoose: "desktopBrowser.reader.veryLoose",
            })}
          />
        )}
      </Setting>
      <Setting label={t("desktopBrowser.reader.letters")}>
        {(labelledBy) => (
          <Segmented
            value={look.letters}
            onChange={(letters) => change({ letters })}
            labelledBy={labelledBy}
            options={spacing({
              standard: "desktopBrowser.reader.standard",
              loose: "desktopBrowser.reader.wide",
              veryLoose: "desktopBrowser.reader.veryWide",
            })}
          />
        )}
      </Setting>
      <Setting label={t("desktopBrowser.reader.theme")}>
        {(labelledBy) => (
          <div role="radiogroup" aria-labelledby={labelledBy} className="flex gap-2">
            {THEMES.map((each) => (
              <button
                key={each.theme}
                type="button"
                role="radio"
                aria-checked={look.theme === each.theme}
                aria-label={t(each.label)}
                title={t(each.label)}
                onClick={() => change({ theme: each.theme })}
                className="pressable-round flex size-9 items-center justify-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-accent aria-checked:ring-2 aria-checked:ring-foreground"
              >
                <span
                  className="size-7 rounded-full border border-border"
                  style={{ background: each.swatch }}
                />
              </button>
            ))}
          </div>
        )}
      </Setting>
    </>
  );
}

/** A labelled control of the look. */
function Setting({
  label,
  children,
}: {
  readonly label: string;
  readonly children: (labelledBy: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2 pt-4">
      <span id={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </span>
      {children(id)}
    </div>
  );
}

function StepButton({
  icon,
  label,
  disabled,
  onClick,
}: {
  readonly icon: typeof PlayIcon;
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="pressable-round inline-flex size-8 items-center justify-center rounded-full bg-muted text-foreground outline-none hover:bg-muted-strong focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
    >
      <Icon icon={icon} />
    </button>
  );
}

type Speaking = "idle" | "playing" | "paused";

/**
 * Reading the article of the tab `reading` aloud, a sentence at a time, the
 * one being read marked in the article, and its word where the voice says
 * which: on Linux, speech-dispatcher's voices say none, so the sentence alone
 * is marked. Another tab in front, or the article gone, and it stops.
 */
function ReadAloud({
  bridge,
  reading,
}: {
  readonly bridge: DesktopReaderBridge;
  readonly reading: BrowserTabRef | null;
}) {
  const { t } = useI18n();
  const speedId = useId();
  const [speaking, setSpeaking] = useState<Speaking>("idle");
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [failed, setFailed] = useState(false);
  // Each reading anew: what an earlier one's voice says after it stopped is not heard.
  const run = useRef(0);
  // The speed now, for the next sentence of a reading under way.
  const speedNow = useRef(speed);
  useEffect(() => {
    speedNow.current = speed;
  }, [speed]);

  /** Stops reading `tab` aloud, and takes its mark away. */
  const stop = (tab: BrowserTabRef | null) => {
    run.current += 1;
    speechSynthesis.cancel();
    if (tab !== null) bridge.mark({ tab, at: null });
    setSpeaking("idle");
  };

  // Another tab in front, the article gone, or the panel closed: the reading ends.
  useEffect(() => {
    if (reading === null) return;
    return () => {
      run.current += 1;
      speechSynthesis.cancel();
      bridge.mark({ tab: reading, at: null });
      setSpeaking("idle");
    };
  }, [bridge, reading]);

  const play = async (tab: BrowserTabRef) => {
    if (speaking === "paused") {
      speechSynthesis.resume();
      setSpeaking("playing");
      return;
    }
    const mine = ++run.current;
    setFailed(false);
    setSpeaking("playing");
    const text = await bridge.text(tab);
    if (run.current !== mine) return;
    if (text === null || text.sentences.length === 0) return setSpeaking("idle");
    const say = (sentence: number) => {
      const words = text.sentences[sentence];
      if (words === undefined) return stop(tab);
      const utterance = new SpeechSynthesisUtterance(words);
      if (text.lang !== "") utterance.lang = text.lang;
      utterance.rate = speedNow.current;
      utterance.onstart = () => {
        if (run.current === mine) bridge.mark({ tab, at: { sentence, word: null } });
      };
      utterance.onboundary = (event) => {
        if (run.current !== mine || event.name !== "word") return;
        // A voice that does not say how long the word is: up to the next space.
        const rest = words.slice(event.charIndex).search(/\s/);
        const length = event.charLength || (rest === -1 ? words.length - event.charIndex : rest);
        bridge.mark({
          tab,
          at: { sentence, word: { start: event.charIndex, end: event.charIndex + length } },
        });
      };
      utterance.onend = () => {
        if (run.current === mine) say(sentence + 1);
      };
      utterance.onerror = (event) => {
        if (run.current !== mine || event.error === "interrupted" || event.error === "canceled")
          return;
        setFailed(true);
        stop(tab);
      };
      speechSynthesis.speak(utterance);
    };
    say(0);
  };

  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-border p-3">
      <div className="flex items-center gap-2">
        {speaking === "playing" ? (
          <Button
            className="flex-1"
            onClick={() => {
              speechSynthesis.pause();
              setSpeaking("paused");
            }}
          >
            <Icon icon={PauseIcon} />
            {t("desktopBrowser.reader.pause")}
          </Button>
        ) : (
          <Button
            className="flex-1"
            variant="primary"
            disabled={reading === null}
            onClick={() => {
              if (reading !== null) void play(reading);
            }}
          >
            <Icon icon={PlayIcon} />
            {t(
              speaking === "paused"
                ? "desktopBrowser.reader.resume"
                : "desktopBrowser.reader.readAloud",
            )}
          </Button>
        )}
        <button
          type="button"
          aria-label={t("desktopBrowser.reader.stop")}
          title={t("desktopBrowser.reader.stop")}
          disabled={speaking === "idle"}
          onClick={() => stop(reading)}
          className="pressable-round inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-foreground outline-none hover:bg-muted-strong focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
        >
          <Icon icon={SquareIcon} size="sm" />
        </button>
        <label htmlFor={speedId} className="sr-only">
          {t("desktopBrowser.reader.speed")}
        </label>
        <Select
          id={speedId}
          className="w-20 shrink-0"
          value={String(speed)}
          onChange={(event) => {
            const picked = SPEEDS.find((each) => String(each) === event.target.value);
            if (picked !== undefined) setSpeed(picked);
          }}
        >
          {SPEEDS.map((each) => (
            <option key={each} value={String(each)}>
              {`${each}×`}
            </option>
          ))}
        </Select>
      </div>
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          {t("desktopBrowser.reader.noVoice")}
        </p>
      )}
    </div>
  );
}
